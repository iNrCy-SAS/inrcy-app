import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { optionalEnv } from "@/lib/env";
import { sendTxMail } from "@/lib/txMailer";
import { buildAnnualRenewalReminderEmail, buildTrialReminderEmail, buildTrialScheduledSubscriptionReminderEmail } from "@/lib/txTemplates";
import { getAppUrl, stripeGet } from "@/lib/stripeRest";
import { sendAdminSubscriptionAlertForUser } from "@/lib/subscriptionAdmin";
import { computeTrialDatesFromStartDate, TRIAL_REMINDER_OFFSETS } from "@/lib/trialSubscription";
import { getInrcyBrandInlineAttachments } from "@/lib/txEmailAssets";
import { configuredCommercialAnnualPriceIds } from "@/lib/billingCatalog";
import { stripeSubscriptionPeriodEndUnix } from "@/lib/stripeSubscription";
import { stripeSubscriptionCadence } from "@/lib/subscriptionCancellation";
import { captureApiException } from "@/lib/observability/sentry";
import { deleteUserAccountEverywhere } from "@/lib/deleteUserAccount";
import { sendAdminTrialFollowupNotifications } from "@/lib/adminTrialFollowupNotifications";
import { adminTrialFollowupOffset, calendarDaysUntil } from "@/lib/trialFollowup";
import { createBillingMailFailureTracker, recipientDomainFailureKind } from "@/lib/billingMailFailures";
import { billingRecipientBackoff, type TrialReminderScope } from "@/lib/billingRecipientBackoff";
import { log } from "@/lib/observability/logger";

export const runtime = "nodejs";

function ymd(d: Date) {
  return d.toISOString().slice(0, 10);
}

type StripeSubscriptionSummary = { status?: string | null };
type StripeSubscriptionListResponse = { data?: StripeSubscriptionSummary[] };

const OPEN_TRIAL_STATUSES = new Set(["trialing", "trailing", "essai", "incomplete", "incomplete_expired", ""]);

function normalizeStatus(value: unknown) {
  return String(value || "").trim().toLowerCase();
}

function shouldExpireTrialStatus(value: unknown) {
  const status = normalizeStatus(value);
  return OPEN_TRIAL_STATUSES.has(status);
}

type TrialRow = {
  user_id: string;
  contact_email: string | null;
  start_date?: string | null;
  trial_start_at: string | null;
  trial_end_at: string | null;
  plan: string | null;
  stripe_subscription_id: string | null;
  stripe_customer_id?: string | null;
  stripe_price_id?: string | null;
  scheduled_plan?: string | null;
  status?: string | null;
  last_trial_reminder_day: number | null;
};

type ProfileEmailRow = {
  user_id: string;
  admin_email?: string | null;
  contact_email?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  company_legal_name?: string | null;
  phone?: string | null;
};

type AnnualSubscriptionRow = {
  user_id: string;
  contact_email: string | null;
  plan: string | null;
  status: string | null;
  monthly_price_eur: number | null;
  monthly_price_tax_behavior: "inclusive" | "exclusive" | null;
  billing_charge_net_eur?: number | null;
  stripe_subscription_id: string | null;
  stripe_price_id: string | null;
  next_renewal_date: string | null;
  cancel_requested_at: string | null;
  end_date: string | null;
  last_annual_reminder_marker: number | null;
};

function annualRenewalAmountLabel(subscription: AnnualSubscriptionRow): string | null {
  const charge = subscription.billing_charge_net_eur == null ? null : Number(subscription.billing_charge_net_eur);
  if (subscription.monthly_price_tax_behavior !== "exclusive" || charge == null || !Number.isFinite(charge) || charge < 0) return null;
  return `${charge.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} € HT`;
}

type CancelledRow = {
  user_id: string;
  status: string | null;
  stripe_subscription_id: string | null;
  end_date: string | null;
  cancel_requested_at: string | null;
};

type RenewalRepairRow = {
  user_id: string;
  stripe_subscription_id: string | null;
  next_renewal_date: string | null;
  billing_cycle: string | null;
};

function frDate(d: Date) {
  try {
    return d.toLocaleDateString("fr-FR");
  } catch {
    return ymd(d);
  }
}

async function stripeCustomerHasAnySubscription(stripeCustomerId: string) {
  try {
    const qs = new URLSearchParams({
      customer: stripeCustomerId,
      status: "all",
      limit: "10",
    });

    const json = (await stripeGet(`/subscriptions?${qs.toString()}`)) as StripeSubscriptionListResponse;
    const subs = Array.isArray(json?.data) ? json.data : [];
    return subs.some((subscription) => subscription?.status && subscription.status !== "incomplete_expired");
  } catch {
    return true;
  }
}

function annualReminderMarker(renewalDate: Date, daysUntilRenewal: number) {
  return Number(`${ymd(renewalDate).replace(/-/g, "")}${String(100 - daysUntilRenewal).padStart(2, "0")}`);
}

function dueReminderOffset(daysUntilDate: number, offsets: readonly number[]): number | null {
  if (!Number.isFinite(daysUntilDate) || daysUntilDate <= 0) return null;
  return [...offsets]
    .sort((a, b) => a - b)
    .find((offset) => daysUntilDate <= offset) ?? null;
}

async function loadProfileEmails(userIds: string[]) {
  const emails = new Map<string, ProfileEmailRow>();
  const uniqueUserIds = [...new Set(userIds.filter(Boolean))];
  if (uniqueUserIds.length === 0) return { emails, error: null };

  const { data, error } = await supabaseAdmin
    .from("profiles")
    .select("user_id, admin_email, contact_email, first_name, last_name, company_legal_name, phone")
    .in("user_id", uniqueUserIds);

  for (const profile of (data || []) as ProfileEmailRow[]) {
    emails.set(profile.user_id, profile);
  }

  return { emails, error };
}

function billingRecipient(profile: ProfileEmailRow | undefined, subscriptionEmail: string | null) {
  return profile?.admin_email?.trim() || profile?.contact_email?.trim() || subscriptionEmail?.trim() || null;
}

export async function GET(req: Request) {
  const cronSecret = process.env.VERCEL_CRON_SECRET || process.env.CRON_SECRET || "";
  if (!cronSecret) {
    return NextResponse.json(
      { error: "Secret cron manquant côté serveur." },
      { status: 500 }
    );
  }

  const auth = req.headers.get("authorization") || "";
  const gotBearer = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  const gotHeader = req.headers.get("x-cron-secret") || "";
  if (gotBearer !== cronSecret && gotHeader !== cronSecret) {
    return NextResponse.json({ error: "Accès non autorisé." }, { status: 401 });
  }

  const now = new Date();
  const reminderOffsets = [...TRIAL_REMINDER_OFFSETS];
  const mailFailures = createBillingMailFailureTracker((error, context) => {
    captureApiException(req, error, { area: "billing", ...context, statusCode: 502 });
  });

  async function deliverReminderSafely(
    operation: "trial_reminder" | "annual_renewal_reminder",
    userId: string,
    to: string,
    marker: number,
    deliver: () => Promise<void>,
    trial?: TrialReminderScope,
  ) {
    const backoff = billingRecipientBackoff(userId, operation, marker, to, trial);
    if (await backoff.active()) {
      mailFailures.deferRecipient();
      return false;
    }
    try {
      await deliver();
      await backoff.clearAfterDelivery();
      return true;
    } catch (error) {
      const domainFailure = recipientDomainFailureKind(error);
      const alreadyReported = domainFailure
        ? (await Promise.all([backoff.wasDomainAlertReported(domainFailure), backoff.remember(domainFailure)]))[0]
        : false;
      mailFailures.record(error, { operation, userId }, alreadyReported);
      return false;
    }
  }

  const { data: trials, error: tErr } = await supabaseAdmin
    .from("subscriptions")
    .select(
      "user_id, contact_email, start_date, trial_start_at, trial_end_at, plan, stripe_subscription_id, stripe_customer_id, stripe_price_id, scheduled_plan, last_trial_reminder_day"
    )
    .eq("plan", "Trial");

  if (tErr) return NextResponse.json({ error: "Impossible de vérifier les essais en cours pour le moment." }, { status: 500 });

  const trialUserIds = ((trials || []) as TrialRow[]).map((row) => row.user_id);
  const { emails: profileEmails, error: profileError } = await loadProfileEmails(trialUserIds);
  if (profileError) return NextResponse.json({ error: "Impossible de récupérer les coordonnées des comptes concernés pour le moment." }, { status: 500 });

  let sent = 0;
  let repairedTrialDates = 0;
  let adminTrialNotifications = 0;
  let adminTrialEmails = 0;

  for (const s of (trials || []) as TrialRow[]) {
    let trialStartAt = s.trial_start_at;
    let trialEndAt = s.trial_end_at;

    if (!trialEndAt && s.start_date) {
      const repaired = computeTrialDatesFromStartDate(s.start_date);
      trialStartAt = trialStartAt ?? repaired.trialStartAt;
      trialEndAt = repaired.trialEndAt;

      const { error: repairError } = await supabaseAdmin
        .from("subscriptions")
        .update({
          trial_start_at: trialStartAt,
          trial_end_at: trialEndAt,
          updated_at: new Date().toISOString(),
        })
        .eq("user_id", s.user_id);

      if (repairError) {
        return NextResponse.json({ error: "Impossible de mettre à jour les dates d'essai pour le moment." }, { status: 500 });
      }

      repairedTrialDates++;
    }

    const end = trialEndAt ? new Date(trialEndAt) : null;
    if (!end || !Number.isFinite(end.getTime())) continue;

    const daysUntilEnd = calendarDaysUntil(end, now);
    if (daysUntilEnd === null) continue;
    const profile = profileEmails.get(s.user_id);
    const to = billingRecipient(profile, s.contact_email);
    const hasScheduledStripeSubscription = Boolean(s.stripe_subscription_id?.trim());
    const adminFollowupOffset = hasScheduledStripeSubscription
      ? null
      : adminTrialFollowupOffset(end, now);

    if (adminFollowupOffset !== null && trialEndAt) {
      try {
        const fullName = [profile?.first_name?.trim(), profile?.last_name?.trim()]
          .filter(Boolean)
          .join(" ") || null;
        const result = await sendAdminTrialFollowupNotifications({
          trialUserId: s.user_id,
          fullName,
          companyName: profile?.company_legal_name?.trim() || null,
          email: to,
          phone: profile?.phone?.trim() || null,
          trialStartAt,
          trialEndAt,
          daysBeforeEnd: adminFollowupOffset,
        });
        adminTrialNotifications += result.notificationsInserted;
        if (result.emailSent) adminTrialEmails += 1;
      } catch (error) {
        mailFailures.record(error, { operation: "admin_trial_followup", userId: s.user_id });
      }
    }

    const reminderOffset = dueReminderOffset(daysUntilEnd, reminderOffsets);
    if (reminderOffset === null) continue;

    const already = Number(s.last_trial_reminder_day || 0);
    const reminderMarker = 100 - reminderOffset;
    if (already >= reminderMarker) continue;

    if (!to) continue;

    const subject = hasScheduledStripeSubscription
      ? daysUntilEnd === 1
        ? "iNrCy — Votre abonnement démarre demain"
        : "iNrCy — Votre abonnement démarre bientôt"
      : daysUntilEnd === 1
        ? "iNrCy — Votre essai se termine demain"
        : "iNrCy — Votre essai se termine bientôt";
    const ctaUrl = `${getAppUrl(req)}/dashboard?panel=abonnement`;
    const { html, text } = hasScheduledStripeSubscription
      ? buildTrialScheduledSubscriptionReminderEmail({
          endDateFr: frDate(end),
          ctaUrl,
          daysBeforeEnd: daysUntilEnd,
        })
      : buildTrialReminderEmail({
          endDateFr: frDate(end),
          ctaUrl,
          daysBeforeEnd: daysUntilEnd,
        });

    const delivered = await deliverReminderSafely(
      "trial_reminder",
      s.user_id,
      to,
      reminderMarker,
      async () => {
        await sendTxMail({
          to,
          subject,
          text,
          html,
          idempotencyKey: `trial-reminder/${s.user_id}/${trialEndAt}/${reminderMarker}`,
          attachments: await getInrcyBrandInlineAttachments(),
        });
      },
      { endAt: end, isFinal: daysUntilEnd === 1 },
    );
    if (!delivered) continue;

    await supabaseAdmin
      .from("subscriptions")
      .update({
        contact_email: to,
        last_trial_reminder_day: reminderMarker,
        last_reminder_at: new Date().toISOString(),
      })
      .eq("user_id", s.user_id);

    sent++;
  }

  const { data: maybeExpired, error: eErr } = await supabaseAdmin
    .from("subscriptions")
    .select(
      "user_id, contact_email, trial_end_at, stripe_subscription_id, stripe_customer_id, scheduled_plan, stripe_price_id, plan, status"
    )
    .eq("plan", "Trial")
    .is("stripe_subscription_id", null);

  if (eErr) return NextResponse.json({ error: "Impossible de vérifier les comptes d'essai expirés pour le moment." }, { status: 500 });

  let expiredTrialAccounts = 0;

  for (const s of (maybeExpired || []) as TrialRow[]) {
    if (!shouldExpireTrialStatus(s.status)) continue;

    const accountEmail = billingRecipient(profileEmails.get(s.user_id), s.contact_email);

    const end = s.trial_end_at ? new Date(s.trial_end_at) : null;
    if (!end || !Number.isFinite(end.getTime())) continue;
    if (now < end) continue;

    if (s.stripe_customer_id) {
      const hasAnySub = await stripeCustomerHasAnySubscription(s.stripe_customer_id);
      if (hasAnySub) continue;
    }

    const { error: expireError } = await supabaseAdmin
      .from("subscriptions")
      .update({
        status: "trial_expired",
        updated_at: new Date().toISOString(),
      })
      .eq("user_id", s.user_id)
      .eq("plan", "Trial");

    if (expireError) continue;

    await sendAdminSubscriptionAlertForUser({
      type: "trial_account_expired",
      source: "cron.billing.trial-expiry",
      userId: s.user_id,
      accountEmail,
      plan: s.plan,
      status: "trial_expired",
      trialEndAt: s.trial_end_at,
      stripeCustomerId: s.stripe_customer_id ?? null,
      stripePriceId: s.stripe_price_id ?? null,
      scheduledPlan: s.scheduled_plan ?? null,
      note: "Essai terminé sans abonnement : le compte est bloqué, mais les données sont conservées.",
    }).catch(() => null);

    expiredTrialAccounts++;
  }

  // Filet de sécurité quotidien : un webhook Stripe peut être retardé ou avoir
  // utilisé un ancien format de payload. Toute échéance active manquante est
  // relue directement depuis Stripe, puis réparée dans Supabase.
  const { data: missingRenewalRows } = await supabaseAdmin
    .from("subscriptions")
    .select("user_id, stripe_subscription_id, next_renewal_date, billing_cycle")
    .in("status", ["active", "trialing", "past_due", "unpaid"])
    .not("stripe_subscription_id", "is", null)
    .limit(100);

  let repairedRenewalDates = 0;
  let repairedBillingCycles = 0;

  for (const row of (missingRenewalRows || []) as RenewalRepairRow[]) {
    if (row.next_renewal_date && row.billing_cycle) continue;
    const subscriptionId = row.stripe_subscription_id?.trim();
    if (!subscriptionId) continue;

    try {
      const stripeSubscription = await stripeGet(
        `/subscriptions/${encodeURIComponent(subscriptionId)}`
      );
      const currentPeriodEnd = stripeSubscriptionPeriodEndUnix(stripeSubscription);
      if (!currentPeriodEnd) continue;

      const nextRenewalDate = ymd(new Date(currentPeriodEnd * 1000));
      const cadence = stripeSubscriptionCadence(stripeSubscription);
      const billingCycle = cadence?.interval === "year"
        ? "yearly"
        : cadence?.interval === "month"
          ? "monthly"
          : null;
      const repairPatch: Record<string, string> = {
        updated_at: new Date().toISOString(),
      };
      if (!row.next_renewal_date) repairPatch.next_renewal_date = nextRenewalDate;
      if (!row.billing_cycle && billingCycle) repairPatch.billing_cycle = billingCycle;

      const { error: renewalRepairError } = await supabaseAdmin
        .from("subscriptions")
        .update(repairPatch)
        .eq("user_id", row.user_id)
        .eq("stripe_subscription_id", subscriptionId);

      if (!renewalRepairError) {
        if (!row.next_renewal_date) repairedRenewalDates++;
        if (!row.billing_cycle && billingCycle) repairedBillingCycles++;
      }
    } catch {
      // Un incident Stripe ponctuel ne doit pas empêcher les rappels et
      // expirations des autres comptes ; le cron réessaiera le lendemain.
    }
  }

  const annualReminderOffsets = [30, 7, 1] as const;
  const annualPriceIds = Array.from(new Set([
    optionalEnv("STRIPE_PRICE_YEARLY", ""),
    optionalEnv("STRIPE_PRICE_ACCEL_YEARLY_ID", ""),
    ...configuredCommercialAnnualPriceIds(),
  ].filter(Boolean)));
  let sentAnnualRenewalReminders = 0;

  if (annualPriceIds.length > 0) {
    const { data: annualSubscriptions, error: annualReminderErr } = await supabaseAdmin
      .from("subscriptions")
      .select(
        "user_id, contact_email, plan, status, monthly_price_eur, monthly_price_tax_behavior, billing_charge_net_eur, stripe_subscription_id, stripe_price_id, next_renewal_date, cancel_requested_at, end_date, last_annual_reminder_marker"
      )
      .neq("plan", "Trial")
      .eq("status", "active")
      .in("stripe_price_id", annualPriceIds)
      .not("stripe_subscription_id", "is", null)
      .not("next_renewal_date", "is", null);

    if (annualReminderErr) {
      return NextResponse.json({ error: "Impossible de vérifier les renouvellements annuels pour le moment." }, { status: 500 });
    }

    const annualRowsForReminder = ((annualSubscriptions || []) as AnnualSubscriptionRow[]).filter(
      (row) => !row.cancel_requested_at && !row.end_date
    );
    // Annual reminders can still use the subscription email if the profile lookup fails.
    const { emails: annualProfiles } = await loadProfileEmails(annualRowsForReminder.map((row) => row.user_id));

    for (const s of annualRowsForReminder) {
      if (!s.next_renewal_date) continue;
      const renewalDate = new Date(`${s.next_renewal_date}T00:00:00.000Z`);
      if (!Number.isFinite(renewalDate.getTime())) continue;

      const nowDay = new Date(`${ymd(now)}T00:00:00.000Z`);
      const renewalDay = new Date(`${ymd(renewalDate)}T00:00:00.000Z`);
      const daysUntilRenewal = Math.round((renewalDay.getTime() - nowDay.getTime()) / (24 * 3600 * 1000));
      const reminderOffset = dueReminderOffset(daysUntilRenewal, annualReminderOffsets);
      if (reminderOffset === null) continue;

      const reminderMarker = annualReminderMarker(renewalDate, reminderOffset);
      const already = Number(s.last_annual_reminder_marker || 0);
      if (already >= reminderMarker) continue;

      const to = billingRecipient(annualProfiles.get(s.user_id), s.contact_email);
      if (!to) continue;

      const subject =
        daysUntilRenewal === 1
          ? "iNrCy — Votre abonnement annuel se renouvelle demain"
          : "iNrCy — Votre abonnement annuel se renouvelle bientôt";
      const ctaUrl = `${getAppUrl(req)}/dashboard?panel=abonnement`;
      // Only a verified cadence-level charge can be announced as the annual renewal.
      const amountLabel = annualRenewalAmountLabel(s);
      const { html, text } = buildAnnualRenewalReminderEmail({
        renewalDateFr: frDate(renewalDate),
        ctaUrl,
        daysBeforeRenewal: daysUntilRenewal,
        amountLabel,
      });

      const delivered = await deliverReminderSafely(
        "annual_renewal_reminder",
        s.user_id,
        to,
        reminderMarker,
        async () => {
          await sendTxMail({
            to,
            subject,
            text,
            html,
            idempotencyKey: `annual-renewal/${s.user_id}/${ymd(renewalDate)}/${reminderMarker}`,
            attachments: await getInrcyBrandInlineAttachments(),
          });
        },
      );
      if (!delivered) continue;

      await supabaseAdmin
        .from("subscriptions")
        .update({
          contact_email: to,
          last_annual_reminder_marker: reminderMarker,
          last_reminder_at: new Date().toISOString(),
        })
        .eq("user_id", s.user_id);

      sentAnnualRenewalReminders++;
    }
  }

  const { data: cancelledRows, error: cErr } = await supabaseAdmin
    .from("subscriptions")
    .select(
      "user_id, status, stripe_subscription_id, end_date, cancel_requested_at"
    )
    .not("stripe_subscription_id", "is", null)
    .not("end_date", "is", null)
    .not("cancel_requested_at", "is", null);

  if (cErr) return NextResponse.json({ error: "Impossible de vérifier les résiliations arrivées à échéance pour le moment." }, { status: 500 });

  let expiredAnnualAccesses = 0;

  const { data: annualRows, error: annualErr } = await supabaseAdmin
    .from("subscriptions")
    .select("user_id, end_date")
    .neq("plan", "Trial")
    .eq("status", "active")
    .is("stripe_subscription_id", null)
    .not("end_date", "is", null);

  if (annualErr) return NextResponse.json({ error: "Impossible de vérifier les accès annuels arrivés à échéance pour le moment." }, { status: 500 });

  for (const s of (annualRows || []) as { user_id: string; end_date: string | null }[]) {
    if (!s.end_date) continue;
    const expireAt = new Date(`${s.end_date}T23:59:59.999Z`);
    if (now < expireAt) continue;
    await supabaseAdmin
      .from("subscriptions")
      .update({ status: "canceled", updated_at: new Date().toISOString() })
      .eq("user_id", s.user_id);
    expiredAnnualAccesses++;
  }

  let reconciledCancelledAccesses = 0;

  for (const s of (cancelledRows || []) as CancelledRow[]) {
    if (!s.end_date || !s.stripe_subscription_id) continue;
    const accessEnd = new Date(`${s.end_date}T23:59:59.999Z`);
    if (now < accessEnd || normalizeStatus(s.status) === "canceled") continue;

    try {
      const stripeSubscription = (await stripeGet(
        `/subscriptions/${encodeURIComponent(s.stripe_subscription_id)}`,
      )) as StripeSubscriptionSummary;
      if (normalizeStatus(stripeSubscription.status) !== "canceled") continue;

      const { error: reconcileError } = await supabaseAdmin
        .from("subscriptions")
        .update({ status: "canceled", updated_at: new Date().toISOString() })
        .eq("user_id", s.user_id)
        .eq("stripe_subscription_id", s.stripe_subscription_id);
      if (!reconcileError) reconciledCancelledAccesses++;
    } catch {
      // Le webhook reste prioritaire. En cas d'indisponibilité Stripe, le cron
      // réessaiera sans couper un accès sur une simple supposition locale.
    }
  }

  // Suppression autonome demandée par le titulaire : la résiliation de
  // l’abonnement et la suppression du compte sont volontairement séparées.
  // L’accès reste donc disponible jusqu’à scheduled_for, puis ce cron réalise
  // l’effacement complet sans intervention manuelle.
  type DueDeletionRow = {
    id: string;
    user_id: string;
    scheduled_for: string;
  };
  let deletedScheduledAccounts = 0;
  let failedScheduledDeletions = 0;
  let deletionWorkflowUnavailable = false;

  const { data: dueDeletions, error: dueDeletionError } = await supabaseAdmin
    .from("account_deletion_requests")
    .select("id,user_id,scheduled_for")
    .eq("status", "scheduled")
    .lte("scheduled_for", now.toISOString())
    .order("scheduled_for", { ascending: true })
    .limit(50);

  if (dueDeletionError) {
    const code = String((dueDeletionError as { code?: unknown }).code || "");
    const message = String(dueDeletionError.message || "");
    deletionWorkflowUnavailable = code === "PGRST205" || /account_deletion_requests|does not exist/i.test(message);
    if (!deletionWorkflowUnavailable) {
      captureApiException(req, dueDeletionError, {
        area: "billing",
        operation: "account_deletion_due_query",
        statusCode: 500,
      });
    }
  }

  for (const deletion of (dueDeletions || []) as DueDeletionRow[]) {
    const { data: claimed, error: claimError } = await supabaseAdmin
      .from("account_deletion_requests")
      .update({ status: "processing", updated_at: new Date().toISOString(), last_error: null })
      .eq("id", deletion.id)
      .eq("status", "scheduled")
      .select("id,user_id,scheduled_for")
      .maybeSingle();

    if (claimError || !claimed) continue;

    const result = await deleteUserAccountEverywhere(deletion.user_id).catch((error: unknown) => ({
      ok: false,
      details: { account: error instanceof Error ? error.message : String(error || "unknown") },
    }));

    if (result.ok) {
      const { error: completedError } = await supabaseAdmin
        .from("account_deletion_requests")
        .update({
          status: "completed",
          completed_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          last_error: null,
        })
        .eq("id", deletion.id);
      if (!completedError) deletedScheduledAccounts++;
      else failedScheduledDeletions++;
      continue;
    }

    failedScheduledDeletions++;
    await supabaseAdmin
      .from("account_deletion_requests")
      .update({
        status: "scheduled",
        updated_at: new Date().toISOString(),
        last_error: JSON.stringify(result.details).slice(0, 4000),
      })
      .eq("id", deletion.id);
  }

  const mailSummary = mailFailures.summary();
  if (mailSummary.mail_recipient_repeats) {
    log.warn("billing_recipient_domain_repeated", { area: "billing", count: mailSummary.mail_recipient_repeats });
  }
  if (mailSummary.smtp_auth_blocked) {
    log.warn("billing_mail_auth_blocked", { area: "billing", ...mailSummary });
  }

  return NextResponse.json({
    ok: true,
    sent,
    admin_trial_notifications: adminTrialNotifications,
    admin_trial_emails: adminTrialEmails,
    sent_annual_renewal_reminders: sentAnnualRenewalReminders,
    repaired_trial_dates: repairedTrialDates,
    repaired_renewal_dates: repairedRenewalDates,
    repaired_billing_cycles: repairedBillingCycles,
    expired_trial_accounts: expiredTrialAccounts,
    deleted_trial_accounts: 0,
    deleted_cancelled_accounts: deletedScheduledAccounts,
    reconciled_cancelled_accesses: reconciledCancelledAccesses,
    expired_annual_accesses: expiredAnnualAccesses,
    failed_scheduled_deletions: failedScheduledDeletions,
    deletion_workflow_unavailable: deletionWorkflowUnavailable,
    ...mailSummary,
  });
}
