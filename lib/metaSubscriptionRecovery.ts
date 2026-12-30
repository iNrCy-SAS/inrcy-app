import "server-only";

import { enqueueMetaConversionEvent } from "@/lib/metaConversionOutbox";
import { stripeGet } from "@/lib/stripeRest";
import {
  invoiceCustomerId,
  invoiceSubscriptionId,
  invoiceUserIdentity,
  stripeObjectId,
} from "@/lib/stripeWebhookPayload";
import { supabaseAdmin } from "@/lib/supabaseAdmin";

const WINDOW = 7 * 86_400_000;
const TICK = 5 * 60_000;
const BATCH_SIZE = 5;
const PAID_TYPES = ["invoice.paid", "invoice.payment_succeeded"];
type Receipt = { event_id: string; event_type: string; first_received_at: string };

// Read the original paid invoice. Never replay a billing webhook or infer a
// customer from an email address. Unclear matches stay in reconciliation.
async function recoverOne(row: Receipt, now: number, signal: AbortSignal) {
  if (!/^evt_[a-zA-Z0-9]+$/.test(row.event_id) || !PAID_TYPES.includes(row.event_type)) return false;
  const event = await stripeGet(`/events/${row.event_id}`, { signal });
  if (event?.id !== row.event_id || event.type !== row.event_type || event.livemode !== true) return false;
  const invoice = event.data?.object;
  if (invoice?.object !== "invoice" || invoice.livemode !== true ||
      typeof invoice.id !== "string" || !/^in_[a-zA-Z0-9]+$/.test(invoice.id) ||
      invoice.status !== "paid" || invoice.billing_reason !== "subscription_create" ||
      !Number.isSafeInteger(invoice.amount_paid) || invoice.amount_paid <= 0 ||
      typeof invoice.currency !== "string" || !/^[a-z]{3}$/i.test(invoice.currency)) return false;
  const seconds = invoice.status_transitions?.paid_at;
  if (!Number.isSafeInteger(seconds) || seconds <= 0) return false;
  const paidAt = seconds * 1000;
  // Leave time for the next outbox run. The worker checks the window again.
  if (paidAt > now || now - paidAt >= WINDOW - TICK) return false;

  const customer = invoiceCustomerId(invoice);
  const subscription = invoiceSubscriptionId(invoice);
  const parent = stripeObjectId(invoice.parent?.subscription_details?.subscription);
  const identity = invoiceUserIdentity(invoice);
  if (!customer || !/^cus_[a-zA-Z0-9]+$/.test(customer) ||
      !subscription || !/^sub_[a-zA-Z0-9]+$/.test(subscription) ||
      (parent && parent !== subscription) || identity.conflict) return false;

  const owners = await supabaseAdmin.from("subscriptions")
    .select("user_id,stripe_customer_id,stripe_subscription_id,billing_provider,status")
    .or(`stripe_customer_id.eq.${customer},stripe_subscription_id.eq.${subscription}`)
    .limit(2).abortSignal(signal);
  if (owners.error) throw owners.error;
  if (owners.data?.length !== 1) return false;
  const owner = owners.data[0];
  const userId = owner.user_id;
  if (!userId || owner.stripe_customer_id !== customer || owner.stripe_subscription_id !== subscription ||
      owner.billing_provider !== "stripe" || owner.status !== "active" ||
      (identity.userId && identity.userId !== userId)) return false;

  const accounts = await supabaseAdmin.from("inrcy_account_subscriptions")
    .select("account_id,auth_user_id,stripe_customer_id")
    .eq("stripe_subscription_id", subscription).limit(2).abortSignal(signal);
  if (accounts.error) throw accounts.error;
  if (!accounts.data || accounts.data.length > 1 || accounts.data.some(account =>
    account.account_id !== userId || account.auth_user_id !== userId || account.stripe_customer_id !== customer
  )) return false;

  const existing = await supabaseAdmin.from("meta_conversion_events").select("id")
    .eq("event_name", "Subscribe")
    .or(`user_id.eq.${userId},source_event_id.eq.${invoice.id}`).limit(1).abortSignal(signal);
  if (existing.error) throw existing.error;
  if (existing.data?.length !== 0) return false;

  const consent = await supabaseAdmin.from("signup_attributions")
    .select("marketing_consent,meta_consent_recorded_at,meta_consent_source")
    .eq("user_id", userId).abortSignal(signal).maybeSingle();
  if (consent.error) throw consent.error;
  const recordedAt = Date.parse(consent.data?.meta_consent_recorded_at || "");
  if (consent.data?.marketing_consent !== true || consent.data.meta_consent_source !== "complianz_marketing" ||
      !Number.isFinite(recordedAt) || recordedAt > paidAt) return false;

  // The shared unique key also covers concurrent webhooks and other workers.
  await enqueueMetaConversionEvent({
    userId, eventName: "Subscribe", source: "stripe_reconciliation",
    sourceEventId: invoice.id, occurredAt: new Date(paidAt).toISOString(),
    valueCents: invoice.amount_paid, currency: invoice.currency.toUpperCase(),
  }, signal);
  return true;
}

export async function recoverMetaSubscriptions() {
  const signal = AbortSignal.timeout(10_000);
  const now = Date.now();
  const { data, error } = await supabaseAdmin.from("stripe_webhook_events")
    .select("event_id,event_type,first_received_at")
    .eq("status", "needs_reconciliation")
    .eq("last_error", "stripe_webhook_reconciliation_required:local_subscription_not_found")
    .in("event_type", PAID_TYPES)
    .gte("first_received_at", new Date(now - WINDOW).toISOString())
    .order("first_received_at").order("event_id").limit(1000).abortSignal(signal);
  if (error) throw error;

  // Check recent misses each tick. Spread older ones across the hour, rotating
  // the start so one unmatchable invoice cannot block the rest of the batch.
  const tick = Math.floor(now / TICK);
  const candidates = (data || []).filter((row: Receipt) => {
    const received = Date.parse(row.first_received_at);
    return received <= now && now - received < WINDOW &&
      (now - received < 3_600_000 || Math.floor(received / TICK) % 12 === tick % 12);
  });
  const counts = { scanned: 0, submitted: 0, failed: 0 };
  const start = Math.floor(tick / 12) * BATCH_SIZE;
  for (let i = 0; i < Math.min(candidates.length, BATCH_SIZE); i++) {
    if (signal.aborted) break;
    counts.scanned++;
    try {
      if (await recoverOne(candidates[(start + i) % candidates.length], now, signal)) counts.submitted++;
    } catch {
      counts.failed++;
    }
  }
  return counts;
}
