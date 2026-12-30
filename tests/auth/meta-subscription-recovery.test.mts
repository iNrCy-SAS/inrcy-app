import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import type { EnqueueMetaConversionInput } from "../../lib/metaConversionOutbox.ts";
import * as payload from "../../lib/stripeWebhookPayload.ts";

const code = ts.transpileModule(readFileSync("lib/metaSubscriptionRecovery.ts", "utf8"), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;
type Recovery = typeof import("../../lib/metaSubscriptionRecovery.ts");
type Row = Record<string, unknown>;
const userId = "00000000-0000-4000-8000-000000000001";
const otherId = "00000000-0000-4000-8000-000000000002";
const subscriptionId = "sub_Synthetic123";
const customerId = "cus_Synthetic123";
const iso = (seconds: number) => new Date(seconds * 1000).toISOString();

function fixture(type = "invoice.paid") {
  const paidAt = Math.floor(Date.now() / 1000) - 900;
  const invoice = {
    id: "in_Synthetic123", object: "invoice", status: "paid", livemode: true, paid: true,
    amount_paid: 4990, currency: "eur", billing_reason: "subscription_create",
    status_transitions: { paid_at: paidAt }, created: paidAt - 180,
    customer: customerId, metadata: {},
    parent: { subscription_details: { subscription: subscriptionId, metadata: { user_id: userId } } },
  };
  const event = {
    id: "evt_Synthetic123", type, object: "event", created: paidAt + 5,
    livemode: true, data: { object: invoice },
  };
  const webhook = {
    event_id: event.id, event_type: type, status: "needs_reconciliation",
    last_error: "stripe_webhook_reconciliation_required:local_subscription_not_found",
    first_received_at: iso(paidAt + 10),
  };
  const subscription = {
    user_id: userId, stripe_subscription_id: subscriptionId, stripe_customer_id: customerId,
    status: "active", billing_provider: "stripe",
  };
  const consent = {
    user_id: userId, marketing_consent: true, meta_consent_source: "complianz_marketing",
    meta_consent_recorded_at: iso(paidAt - 60),
  };
  const tables = {
    stripe_webhook_events: [webhook], subscriptions: [subscription], signup_attributions: [consent],
    inrcy_account_subscriptions: [] as Row[], meta_conversion_events: [] as Row[],
  };
  const events = new Map([[event.id, event]]);
  const reads: string[] = [];
  const queued: EnqueueMetaConversionInput[] = [];
  const db = {
    from(table: keyof typeof tables) {
      assert.ok(Object.hasOwn(tables, table));
      let rows: Row[] = tables[table];
      let single = false;
      const q = {
        select: () => q,
        eq: (key: string, value: unknown) => { rows = rows.filter(r => r[key] === value); return q; },
        in: (key: string, values: unknown[]) => { rows = rows.filter(r => values.includes(r[key])); return q; },
        or: (expression: string) => {
          const conditions = expression.split(",").map(clause => clause.split(".eq."));
          rows = rows.filter(row => conditions.some(([key, value]) => row[key] === value));
          return q;
        },
        gte: (key: string, value: string) => { rows = rows.filter(r => String(r[key]) >= value); return q; },
        order: () => q,
        limit: (n: number) => { rows = rows.slice(0, n); return q; },
        maybeSingle: () => { single = true; return q; },
        abortSignal: (signal: AbortSignal) => { signal.throwIfAborted(); return q; },
        then: (resolve: (result: unknown) => void) => resolve(single && rows.length > 1
          ? { data: null, error: { code: "PGRST116" } }
          : { data: single ? rows[0] ?? null : rows, error: null }),
      };
      return q;
    },
  };
  const deps: Record<string, unknown> = {
    "server-only": {},
    "@/lib/stripeWebhookPayload": payload,
    "@/lib/supabaseAdmin": { supabaseAdmin: db },
    "@/lib/stripeRest": { stripeGet: async (path: string, options: { signal: AbortSignal }) => {
      reads.push(path);
      options.signal.throwIfAborted();
      const response = events.get(path.replace(/^\/events\//, ""));
      if (!response) throw new Error("unavailable");
      return response;
    } },
    "@/lib/metaConversionOutbox": { enqueueMetaConversionEvent: async (input: EnqueueMetaConversionInput, signal: AbortSignal) => {
      signal.throwIfAborted();
      queued.push(input);
      tables.meta_conversion_events.push({
        user_id: input.userId, event_name: input.eventName, source_event_id: input.sourceEventId,
      });
    } },
  };
  const api = {} as Recovery;
  new Function("exports", "require", "process", "fetch", code)(
    api, (name: string) => { assert.ok(Object.hasOwn(deps, name)); return deps[name]; },
    { env: {} }, () => assert.fail("No network access in recovery tests"),
  );
  return { recover: api.recoverMetaSubscriptions, paidAt, webhook, event, events, invoice,
    subscription, consent, tables, reads, queued };
}

const skipped = { scanned: 1, submitted: 0, failed: 0 };
const recovered = { scanned: 1, submitted: 1, failed: 0 };

test("recovery queues the original live payment once with no billing or identity writes", async () => {
  for (const type of ["invoice.paid", "invoice.payment_succeeded"]) {
    const f = fixture(type);
    if (type === "invoice.payment_succeeded") {
      Object.assign(f.invoice, { parent: null, subscription: { id: subscriptionId } });
      f.tables.inrcy_account_subscriptions.push({
        account_id: userId, auth_user_id: userId, stripe_subscription_id: subscriptionId, stripe_customer_id: customerId,
      });
    }
    assert.deepEqual(await f.recover(), recovered);
    assert.deepEqual(f.reads, ["/events/" + f.event.id]);
    assert.deepEqual(f.queued, [{
      userId, eventName: "Subscribe", source: "stripe_reconciliation",
      sourceEventId: f.invoice.id, occurredAt: iso(f.paidAt), valueCents: 4990, currency: "EUR",
    }]);
    assert.deepEqual(await f.recover(), skipped);
    assert.equal(f.queued.length, 1);
  }
});

test("only recent unresolved paid invoice receipts are read from Stripe", async () => {
  for (const patch of [
    { status: "completed" }, { last_error: "other" }, { event_type: "checkout.session.completed" },
    { first_received_at: iso(Date.now() / 1000 - 8 * 86400) }, { first_received_at: iso(Date.now() / 1000 + 300) },
    { event_id: "evt_invalid/path" },
  ]) {
    const f = fixture();
    Object.assign(f.webhook, patch);
    const result = await f.recover();
    assert.equal(result.failed, 0);
    assert.deepEqual(f.reads, [], JSON.stringify(patch));
    assert.deepEqual(f.queued, []);
  }
});

test("recovery rejects unrelated, test, unpaid or renewed invoices and never guesses a payment time", async () => {
  const now = Math.floor(Date.now() / 1000);
  for (const patch of [{ id: "evt_Other" }, { type: "invoice.payment_succeeded" }, { livemode: false }]) {
    const f = fixture();
    Object.assign(f.event, patch);
    assert.deepEqual(await f.recover(), skipped, JSON.stringify(patch));
    assert.deepEqual(f.queued, []);
  }
  for (const patch of [
    { object: "charge" }, { livemode: false }, { status: "open" }, { billing_reason: "subscription_cycle" },
    { amount_paid: 0 }, { amount_paid: -20 }, { amount_paid: 1.23 }, { currency: null },
    { status_transitions: null }, { status_transitions: { paid_at: now + 60 } },
    { status_transitions: { paid_at: now - 7 * 86400 } },
    { status_transitions: { paid_at: now - 7 * 86400 + 120 } },
    { subscription: "sub_Other" }, { metadata: { user_id: otherId } },
    { parent: null, subscription: subscriptionId, metadata: { user_id: otherId } },
  ]) {
    const f = fixture();
    f.consent.meta_consent_recorded_at = iso(now - 8 * 86400);
    Object.assign(f.invoice, patch);
    assert.deepEqual(await f.recover(), skipped, JSON.stringify(patch));
    assert.deepEqual(f.queued, []);
  }
});

test("the active Stripe owner must be unique and match both IDs, excluding any secondary account", async () => {
  for (const patch of [
    { status: "trialing" }, { status: "canceled" }, { billing_provider: "manual" },
    { stripe_customer_id: "cus_Other" }, { stripe_subscription_id: "sub_Other" },
  ]) {
    const f = fixture();
    Object.assign(f.subscription, patch);
    assert.deepEqual(await f.recover(), skipped, JSON.stringify(patch));
    assert.deepEqual(f.queued, []);
  }
  for (const patch of [{ stripe_customer_id: "cus_Other" }, { stripe_subscription_id: "sub_Other" }]) {
    const f = fixture();
    f.tables.subscriptions.push({ ...f.subscription, ...patch, user_id: otherId });
    assert.deepEqual(await f.recover(), skipped);
    assert.deepEqual(f.queued, []);
  }
  for (const patch of [{ account_id: otherId }, { auth_user_id: otherId }, { stripe_customer_id: "cus_Other" }]) {
    const f = fixture();
    f.tables.inrcy_account_subscriptions.push({
      account_id: userId, auth_user_id: userId, stripe_subscription_id: subscriptionId, stripe_customer_id: customerId,
      ...patch,
    });
    assert.deepEqual(await f.recover(), skipped);
    assert.deepEqual(f.queued, []);
  }
});

test("recovery requires explicit Complianz marketing consent from the owner by payment time", async () => {
  for (const patch of [
    { user_id: otherId }, { marketing_consent: false }, { marketing_consent: "true" },
    { meta_consent_source: "other" }, { meta_consent_recorded_at: null },
    { meta_consent_recorded_at: "invalid" }, { meta_consent_recorded_at: iso(Date.now() / 1000 - 5) },
  ]) {
    const f = fixture();
    Object.assign(f.consent, patch);
    assert.deepEqual(await f.recover(), skipped, JSON.stringify(patch));
    assert.deepEqual(f.queued, []);
  }
});

test("duplicate invoice notifications and existing Subscribe records never requeue a conversion", async () => {
  const f = fixture();
  const other = { ...f.event, id: "evt_Second", type: "invoice.payment_succeeded" };
  f.events.set(other.id, other);
  f.tables.stripe_webhook_events.push({ ...f.webhook, event_id: other.id, event_type: other.type });
  assert.deepEqual(await f.recover(), { scanned: 2, submitted: 1, failed: 0 });
  assert.equal(f.queued.length, 1);
  for (const previous of [{ user_id: userId }, { source_event_id: f.invoice.id }]) {
    const prior = fixture();
    prior.tables.meta_conversion_events.push({ event_name: "Subscribe", ...previous });
    assert.deepEqual(await prior.recover(), skipped);
    assert.deepEqual(prior.queued, []);
  }
});

test("one failed Stripe lookup does not block the other invoice", async () => {
  const f = fixture();
  f.tables.stripe_webhook_events.unshift({ ...f.webhook, event_id: "evt_Missing" });
  assert.deepEqual(await f.recover(), { scanned: 2, submitted: 1, failed: 1 });
  assert.equal(f.queued.length, 1);
  assert.equal(f.queued[0].sourceEventId, f.invoice.id);
});
