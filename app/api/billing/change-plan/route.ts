import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { commercialSubscriptionItems, subscriptionOptionItems } from "@/lib/subscriptionOptionItems";
import { commercialPriceFromId, configuredBasicPriceId, configuredPremiumPriceId, configuredStandardPriceId } from "@/lib/billingCatalog";
import { isCommercialDowngrade } from "@/lib/subscriptionPlanChangePolicy";
import { requireUser } from "@/lib/requireUser";
import { getApprovedAccountSubscription } from "@/lib/accountBillingSubscriptionServer";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { stripeGet, stripePost } from "@/lib/stripeRest";
import { beginPlanMutationReservation, reconcilePlanMutationReservation, SubscriptionMutationReservationError } from "@/lib/subscriptionMutationReservation";
import { stripeSubscriptionPeriodEndUnix } from "@/lib/stripeSubscription";
import { CURRENT_COMMERCIAL_PRICING_VERSION, hasUnsupportedBillingEdition, type BillingCycle } from "@/lib/subscriptionOffers";
import {
  downgradeScheduleParams,
  isInrcyDowngradeSchedule,
  parsePlanChangeQuote,
  previewRecurringPeriodEnd,
  scheduledStandardPriceId,
  singleCommercialItem,
  stripeObjectId,
} from "@/lib/subscriptionPlanChange";

export const runtime = "nodejs";

type Plan = "Basic" | "Standard" | "Premium";
type LooseObject = Record<string, unknown>;

type SubscriptionRow = {
  plan?: string | null;
  app_edition?: string | null;
  billing_provider?: string | null;
  stripe_customer_id?: string | null;
  stripe_subscription_id?: string | null;
};

class PlanChangeError extends Error {
  constructor(readonly code: string, message: string, readonly status = 409) {
    super(message);
  }
}

function record(value: unknown): LooseObject {
  return value && typeof value === "object" ? value as LooseObject : {};
}

function result(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

function failure(error: unknown) {
  if (error instanceof PlanChangeError || error instanceof SubscriptionMutationReservationError) {
    return result({ error: error.message, code: error.code }, error.status);
  }
  console.error("[billing-change-plan]", error instanceof Error ? error.message : "unknown_error");
  return result({ error: "Le changement de forfait est momentanément indisponible." }, 503);
}

async function loadContext(ownsReservation = false) {
  const { supabase, user, activeUserId, errorResponse } = await requireUser();
  if (errorResponse) return { errorResponse } as const;
  if (await getApprovedAccountSubscription(activeUserId || user.id, user.id)) {
    throw new PlanChangeError("MANAGED_SUBSCRIPTION", "Ce tarif personnalisé est géré avec l’équipe iNrCy.");
  }
  if (!process.env.STRIPE_SECRET_KEY) {
    throw new PlanChangeError("STRIPE_UNAVAILABLE", "La facturation est momentanément indisponible.", 503);
  }

  const { data, error } = await supabase
    .from("subscriptions")
    .select("plan,app_edition,billing_provider,stripe_customer_id,stripe_subscription_id")
    .eq("user_id", user.id)
    .maybeSingle();
  if (error) throw error;
  const row = data as SubscriptionRow | null;
  if (!row) throw new PlanChangeError("NO_SUBSCRIPTION", "Aucun abonnement n’a été trouvé pour ce compte.");
  if (hasUnsupportedBillingEdition(row)) {
    throw new PlanChangeError("MANAGED_SUBSCRIPTION", "Ce forfait est géré avec l’équipe iNrCy.");
  }
  const provider = String(row.billing_provider || "").toLowerCase();
  if (provider === "app_store" || provider === "play_store") {
    throw new PlanChangeError(
      "NATIVE_MANAGEMENT_REQUIRED",
      provider === "app_store"
        ? "Changez votre formule depuis les abonnements de l’App Store."
        : "Changez votre formule depuis les abonnements Google Play.",
    );
  }
  const subscriptionId = row.stripe_subscription_id?.trim();
  const customerId = row.stripe_customer_id?.trim();
  if (!subscriptionId || !customerId) {
    throw new PlanChangeError("NO_STRIPE_SUBSCRIPTION", "Choisissez un forfait pour commencer votre abonnement.");
  }

  const subscription = record(await stripeGet(`/subscriptions/${encodeURIComponent(subscriptionId)}`));
  if (stripeObjectId(subscription) !== subscriptionId || stripeObjectId(subscription.customer) !== customerId) {
    throw new PlanChangeError("STRIPE_IDENTITY_MISMATCH", "L’abonnement Stripe ne correspond pas à ce compte.");
  }
  const metadataUserId = record(subscription.metadata).user_id;
  if (typeof metadataUserId === "string" && metadataUserId && metadataUserId !== user.id) {
    throw new PlanChangeError("STRIPE_IDENTITY_MISMATCH", "L’abonnement Stripe ne correspond pas à ce compte.");
  }
  const optionReservation = ownsReservation ? {data:false,error:null} : await supabaseAdmin.rpc("inrcy_subscription_option_busy", { p_subscription_id: subscriptionId });
  if (optionReservation.error || typeof optionReservation.data !== "boolean") {
    throw new PlanChangeError("OPTION_VERIFICATION_UNAVAILABLE", "Les modifications d’options doivent être vérifiées avant de changer de forfait.", 503);
  }
  if (optionReservation.data) {
    if (!await reconcilePlanMutationReservation(user.id,subscriptionId,customerId)) throw new PlanChangeError("BILLING_RECONCILIATION_REQUIRED", "Une modification de facturation attend sa vérification avant toute nouvelle confirmation.");
  }
  if (subscription.status !== "active" && subscription.status !== "trialing") {
    throw new PlanChangeError("SUBSCRIPTION_NOT_ACTIVE", "Le changement de forfait sera disponible une fois l’abonnement actif.");
  }
  if (subscription.cancel_at || subscription.cancel_at_period_end === true || subscription.pending_update) {
    throw new PlanChangeError("SUBSCRIPTION_CHANGE_PENDING", "Une modification de facturation est déjà en cours.");
  }
  const trialEndUnix = subscription.status === "trialing" ? Number(subscription.trial_end) : null;
  if (trialEndUnix !== null && (!Number.isSafeInteger(trialEndUnix) || trialEndUnix <= Math.floor(Date.now() / 1000) + 60)) {
    throw new PlanChangeError("TRIAL_ENDING", "La période d’essai se termine. Actualisez votre abonnement avant de changer de forfait.");
  }
  const item = singleCommercialItem(subscription);
  const current = item ? commercialPriceFromId(item.priceId) : null;
  if (!item || !current || item.billingCycle !== current.billingCycle) {
    throw new PlanChangeError("CUSTOM_SUBSCRIPTION", "Ce tarif doit être modifié avec l’équipe iNrCy.");
  }
  const periodEndUnix = stripeSubscriptionPeriodEndUnix(subscription);
  if (!periodEndUnix || periodEndUnix <= Math.floor(Date.now() / 1000)) {
    throw new PlanChangeError("PERIOD_UNKNOWN", "La date de renouvellement n’est pas disponible.");
  }
  const scheduleId = stripeObjectId(subscription.schedule);
  const schedule = scheduleId
    ? record(await stripeGet(`/subscription_schedules/${encodeURIComponent(scheduleId)}`))
    : null;

  return {
    userId: user.id,
    subscriptionId,
    customerId,
    subscription,
    item,
    current,
    periodEndUnix,
    scheduleId,
    schedule,
    trialEndUnix,
  } as const;
}

function requestedBillingCycle(value: unknown, fallback: BillingCycle): BillingCycle {
  if (value === undefined || value === null) return fallback;
  if (value === "monthly" || value === "yearly") return value;
  throw new PlanChangeError("INVALID_BILLING_CYCLE", "Choisissez une facturation mensuelle ou annuelle.", 400);
}

type TrialActivation = "now" | "trial_end";

function requestedTrialActivation(value: unknown): TrialActivation {
  if (value === undefined || value === null || value === "trial_end") return "trial_end";
  if (value === "now") return "now";
  throw new PlanChangeError("INVALID_ACTIVATION", "Choisissez une date d’activation valide.", 400);
}

function targetPriceId(context: Exclude<Awaited<ReturnType<typeof loadContext>>, { errorResponse: NextResponse }>, target: Plan, billingCycle = context.item.billingCycle) {
  const configured = target === "Basic" ? configuredBasicPriceId : target === "Premium" ? configuredPremiumPriceId : configuredStandardPriceId;
  const priceId = configured(billingCycle, CURRENT_COMMERCIAL_PRICING_VERSION);
  if (!priceId) throw new PlanChangeError("TARGET_PRICE_UNAVAILABLE", "Ce tarif n’est pas disponible pour le moment.", 503);
  return priceId;
}

function assertCompatibleTax(context: Exclude<Awaited<ReturnType<typeof loadContext>>, { errorResponse: NextResponse }>) {
  // Pending updates cannot also enable Stripe Tax. Never move a contract to an
  // exclusive-tax offer while silently retaining disabled tax calculation.
  if (record(context.subscription.automatic_tax).enabled !== true) {
    throw new PlanChangeError("TAX_CONFIGURATION_REQUIRED", "La configuration fiscale de cet abonnement doit être vérifiée avec l’équipe iNrCy avant de passer au tarif HT.");
  }
}

function assertSchedulableTerms(context: Exclude<Awaited<ReturnType<typeof loadContext>>, { errorResponse: NextResponse }>) {
  const rawItems = commercialSubscriptionItems(context.subscription);
  const rawItem = rawItems?.length === 1 ? record(rawItems[0]) : {};
  if ([context.subscription.discounts, rawItem.discounts, context.subscription.default_tax_rates, rawItem.tax_rates]
    .some((value) => Array.isArray(value) && value.length > 0) || stripeObjectId(context.subscription.discount) || stripeObjectId(rawItem.discount)) {
    throw new PlanChangeError("SCHEDULE_UNSUPPORTED", "Les remises ou taxes spécifiques de ce contrat doivent être conservées avec l’équipe iNrCy.");
  }
}

async function previewChange(context: Exclude<Awaited<ReturnType<typeof loadContext>>, { errorResponse: NextResponse }>, target: Plan, billingCycle: BillingCycle, prorationDate: number) {
  const priceId = targetPriceId(context, target, billingCycle);
  const billingCycleChanged = billingCycle !== context.item.billingCycle;
  const params = new URLSearchParams();
  params.set("customer", context.customerId);
  params.set("subscription", context.subscriptionId);
  params.set("subscription_details[items][0][id]", context.item.id);
  params.set("subscription_details[items][0][price]", priceId);
  params.set("subscription_details[proration_behavior]", "always_invoice");
  params.set("subscription_details[proration_date]", String(prorationDate));
  params.set("automatic_tax[enabled]", "true");
  if (billingCycleChanged) params.set("subscription_details[billing_cycle_anchor]", "now");
  const invoice = await stripePost("/invoices/create_preview", params);
  const tax = record(record(invoice).automatic_tax);
  if (tax.enabled !== true || tax.status !== "complete") {
    throw new PlanChangeError("QUOTE_UNAVAILABLE", "Les taxes du nouveau devis n’ont pas pu être calculées.", 503);
  }
  const quote = parsePlanChangeQuote(invoice, prorationDate);
  if (!quote || quote.currency !== "eur") {
    throw new PlanChangeError("QUOTE_UNAVAILABLE", "Le montant du prorata n’a pas pu être calculé.", 503);
  }
  const renewal = billingCycleChanged
    ? previewRecurringPeriodEnd(invoice, priceId, prorationDate)
    : context.periodEndUnix;
  if (!renewal) throw new PlanChangeError("QUOTE_UNAVAILABLE", "La nouvelle date de renouvellement n’a pas pu être calculée.", 503);
  return { ...quote, targetPlan: target, billingCycle, targetPriceId: priceId,
    currentPriceId: context.item.priceId, billingCycleChanged,
    renewalAt: new Date(renewal * 1000).toISOString() };
}

async function assertLastInvoicePaid(context: Exclude<Awaited<ReturnType<typeof loadContext>>, { errorResponse: NextResponse }>) {
  const invoiceId = stripeObjectId(context.subscription.latest_invoice);
  if (!invoiceId) return;
  const invoice = record(await stripeGet(`/invoices/${encodeURIComponent(invoiceId)}`));
  if (invoice.status !== "paid") {
    throw new PlanChangeError("UNPAID_INVOICE", "Régularisez d’abord votre dernière facture avant de changer de forfait.");
  }
}

function ownDowngrade(context: Exclude<Awaited<ReturnType<typeof loadContext>>, { errorResponse: NextResponse }>) {
  if (!context.schedule || !isInrcyDowngradeSchedule(context.schedule, context.userId)) return false;
  const scheduled = commercialPriceFromId(scheduledStandardPriceId(context.schedule));
  return Boolean(scheduled && isCommercialDowngrade(context.current.plan, scheduled.plan));
}

function trialChangeQuote(context: Exclude<Awaited<ReturnType<typeof loadContext>>, { errorResponse: NextResponse }>, target: Plan, billingCycle: BillingCycle, quotedAt: number) {
  if (context.scheduleId) throw new PlanChangeError("SCHEDULE_MANAGED", "Une modification d’abonnement existe déjà dans Stripe.");
  if (context.subscription.collection_method !== "charge_automatically") {
    throw new PlanChangeError("MANUAL_COLLECTION", "Ce mode de paiement doit être modifié avec l’équipe iNrCy.");
  }
  assertCompatibleTax(context);
  if (context.trialEndUnix === null) throw new PlanChangeError("QUOTE_CHANGED", "La période d’essai a changé. Actualisez le devis.");
  // This is the amount payable now, not the upcoming invoice at trial end.
  // No invoice preview with an immediate billing anchor may shorten the trial.
  return { amountDue: 0, currency: "eur", prorationDate: quotedAt, targetPlan: target,
    billingCycle, targetPriceId: targetPriceId(context, target, billingCycle), currentPriceId: context.item.priceId,
    billingCycleChanged: billingCycle !== context.item.billingCycle,
    renewalAt: new Date(context.trialEndUnix * 1000).toISOString(), trialEndUnix: context.trialEndUnix, trialChange: true };
}

async function previewTrialImmediate(context: Exclude<Awaited<ReturnType<typeof loadContext>>, { errorResponse: NextResponse }>, billingCycle: BillingCycle, quotedAt: number) {
  if (context.scheduleId) throw new PlanChangeError("SCHEDULE_MANAGED", "Une modification d’abonnement existe déjà dans Stripe.");
  if (context.subscription.collection_method !== "charge_automatically") {
    throw new PlanChangeError("MANUAL_COLLECTION", "Ce mode de paiement doit être modifié avec l’équipe iNrCy.");
  }
  assertCompatibleTax(context);
  if (context.trialEndUnix === null) throw new PlanChangeError("QUOTE_CHANGED", "La période d’essai a changé. Actualisez le devis.");
  await assertLastInvoicePaid(context);
  const priceId = targetPriceId(context, "Premium", billingCycle);
  const params = new URLSearchParams();
  params.set("customer", context.customerId);
  params.set("subscription", context.subscriptionId);
  params.set("subscription_details[items][0][id]", context.item.id);
  params.set("subscription_details[items][0][price]", priceId);
  params.set("subscription_details[trial_end]", "now");
  params.set("subscription_details[proration_behavior]", "always_invoice");
  params.set("subscription_details[proration_date]", String(quotedAt));
  params.set("automatic_tax[enabled]", "true");
  const invoice = await stripePost("/invoices/create_preview", params);
  const tax = record(record(invoice).automatic_tax);
  if (tax.enabled !== true || tax.status !== "complete") {
    throw new PlanChangeError("QUOTE_UNAVAILABLE", "Les taxes du nouveau devis n’ont pas pu être calculées.", 503);
  }
  const amount = parsePlanChangeQuote(invoice, quotedAt);
  const renewal = previewRecurringPeriodEnd(invoice, priceId, quotedAt);
  if (!amount || amount.currency !== "eur" || !renewal) {
    throw new PlanChangeError("QUOTE_UNAVAILABLE", "Le montant ou la date de renouvellement n’a pas pu être calculé.", 503);
  }
  return { ...amount, targetPlan: "Premium" as const, billingCycle, targetPriceId: priceId,
    currentPriceId: context.item.priceId, billingCycleChanged: billingCycle !== context.item.billingCycle,
    renewalAt: new Date(renewal * 1000).toISOString(), trialEndUnix: context.trialEndUnix,
    trialChange: true, activation: "now" as const };
}

export async function GET(req: Request) {
  try {
    const context = await loadContext();
    if ("errorResponse" in context) return context.errorResponse;
    const query = new URL(req.url).searchParams;
    const target = query.get("target");
    if (target !== "Basic" && target !== "Standard" && target !== "Premium") {
      throw new PlanChangeError("INVALID_TARGET", "Forfait inconnu.", 400);
    }
    const pendingDowngrade = ownDowngrade(context);
    const scheduledPriceId = pendingDowngrade ? scheduledStandardPriceId(context.schedule) : null;
    const scheduledCycle = pendingDowngrade && commercialPriceFromId(scheduledPriceId)?.plan === target
      ? commercialPriceFromId(scheduledStandardPriceId(context.schedule))?.billingCycle
      : undefined;
    const billingCycle = requestedBillingCycle(query.get("billingCycle"), scheduledCycle ?? context.item.billingCycle);
    const activation = requestedTrialActivation(query.get("activation"));
    if (query.has("activation") && context.trialEndUnix === null) {
      throw new PlanChangeError("QUOTE_CHANGED", "La période d’essai est terminée. Actualisez votre abonnement avant de confirmer.");
    }
    if (activation === "now" && (target !== "Premium" || context.trialEndUnix === null)) {
      throw new PlanChangeError("INVALID_ACTIVATION", "L’activation immédiate est réservée à Premium pendant l’essai.", 400);
    }
    const unchanged = target === context.current.plan && billingCycle === context.item.billingCycle;
    // A status read must report the offer already agreed for a scheduled change,
    // including historical prices, rather than replace it with today's catalogue.
    const priceId = commercialPriceFromId(scheduledPriceId)?.plan === target && scheduledPriceId && !query.has("billingCycle")
      ? scheduledPriceId
      : unchanged ? context.item.priceId : targetPriceId(context, target, billingCycle);
    const common = { currentPlan: context.current.plan, currentBillingCycle: context.item.billingCycle, currentPriceId: context.item.priceId,
      targetPlan: target, billingCycle, targetPriceId: priceId };
    if (context.scheduleId && !pendingDowngrade) {
      throw new PlanChangeError("SCHEDULE_MANAGED", "Une modification d’abonnement existe déjà dans Stripe.");
    }
    if (unchanged && activation !== "now") {
      return result({ ...common, changeType: "unchanged", pendingDowngrade,
        renewalAt: new Date(context.periodEndUnix * 1000).toISOString() });
    }
    if (context.trialEndUnix !== null) {
      if (activation === "now") {
        const quote = await previewTrialImmediate(context, billingCycle, Math.floor(Date.now() / 1000));
        return result({ ...common, changeType: "trial_immediate", quote, renewalAt: quote.renewalAt });
      }
      const quote = trialChangeQuote(context, target, billingCycle, Math.floor(Date.now() / 1000));
      return result({ ...common, changeType: "trial", quote, renewalAt: quote.renewalAt });
    }
    if (isCommercialDowngrade(context.current.plan, target)) {
      if (pendingDowngrade && scheduledStandardPriceId(context.schedule) !== priceId) {
        throw new PlanChangeError("SCHEDULE_MANAGED", "Annulez le changement programmé avant de choisir une autre offre ou cadence.");
      }
      if (!pendingDowngrade) {
        assertCompatibleTax(context);
        assertSchedulableTerms(context);
      }
      return result({ ...common, changeType: "scheduled", pendingDowngrade,
        renewalAt: new Date(context.periodEndUnix * 1000).toISOString() });
    }
    if (context.scheduleId) throw new PlanChangeError("SCHEDULE_MANAGED", "Une modification d’abonnement existe déjà dans Stripe.");
    if (context.subscription.collection_method !== "charge_automatically") {
      throw new PlanChangeError("MANUAL_COLLECTION", "Ce mode de paiement doit être modifié avec l’équipe iNrCy.");
    }
    assertCompatibleTax(context);
    await assertLastInvoicePaid(context);
    const quote = await previewChange(context, target, billingCycle, Math.floor(Date.now() / 1000));
    return result({ ...common, changeType: "immediate", quote, renewalAt: quote.renewalAt });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(req: Request) {
  let reservation: Awaited<ReturnType<typeof beginPlanMutationReservation>> | null = null;
  try {
    const initial = await loadContext();
    if ("errorResponse" in initial) return initial.errorResponse;
    reservation = await beginPlanMutationReservation(initial.userId, initial.subscriptionId);
    const context = await loadContext(true);
    if ("errorResponse" in context) return context.errorResponse;
    if (context.userId!==initial.userId || context.subscriptionId!==initial.subscriptionId || context.customerId!==initial.customerId) throw new PlanChangeError('QUOTE_CHANGED','L’abonnement a changé. Vérifiez le nouveau devis.');
    const stripePost = reservation.post;
    const body = record(await req.json().catch(() => ({})));
    const target = body.targetPlan;
    if (target !== "Basic" && target !== "Standard" && target !== "Premium") {
      throw new PlanChangeError("INVALID_TARGET", "Forfait inconnu.", 400);
    }
    const billingCycle = requestedBillingCycle(body.billingCycle, context.item.billingCycle);
    const activation = requestedTrialActivation(body.activation);
    if (body.activation != null && context.trialEndUnix === null) {
      throw new PlanChangeError("QUOTE_CHANGED", "La période d’essai est terminée. Actualisez votre abonnement avant de confirmer.");
    }
    if (activation === "now" && (target !== "Premium" || context.trialEndUnix === null)) {
      throw new PlanChangeError("INVALID_ACTIVATION", "L’activation immédiate est réservée à Premium pendant l’essai.", 400);
    }
    if (context.trialEndUnix === null && (body.trialChange === true || body.expectedTrialEndUnix != null)) {
      throw new PlanChangeError("QUOTE_CHANGED", "La période d’essai a changé. Actualisez le devis avant de confirmer.");
    }
    if (target === context.current.plan && billingCycle === context.item.billingCycle && activation !== "now") {
      throw new PlanChangeError("ALREADY_ON_PLAN", `Vous êtes déjà sur l’offre ${target} avec cette cadence de facturation.`);
    }
    if (context.trialEndUnix === null && isCommercialDowngrade(context.current.plan, target) && ownDowngrade(context) && commercialPriceFromId(scheduledStandardPriceId(context.schedule))?.plan === target && body.billingCycle == null) {
      return result({ scheduled: true, renewalAt: new Date(context.periodEndUnix * 1000).toISOString() });
    }
    const priceId = targetPriceId(context, target, billingCycle);
    const pricingVersionChanged = context.current.pricingVersion !== CURRENT_COMMERCIAL_PRICING_VERSION;

    if (context.trialEndUnix !== null) {
      const quotedAt = Number(body.prorationDate);
      const now = Math.floor(Date.now() / 1000);
      if (!Number.isSafeInteger(quotedAt) || quotedAt > now || quotedAt < now - 600) {
        throw new PlanChangeError("QUOTE_EXPIRED", "Le devis a expiré. Actualisez le forfait et la date de fin d’essai.");
      }
      if (activation === "now") {
        const quote = await previewTrialImmediate(context, billingCycle, quotedAt);
        if (body.trialChange !== true || body.expectedAmountDue !== quote.amountDue ||
            body.expectedTrialEndUnix !== quote.trialEndUnix ||
            body.expectedTargetPriceId !== priceId || body.expectedCurrentPriceId !== context.item.priceId) {
          throw new PlanChangeError("QUOTE_CHANGED", "Le montant, le forfait ou la fin d’essai a changé. Vérifiez le nouveau devis avant de confirmer.");
        }
        const params = new URLSearchParams();
        params.set("items[0][id]", context.item.id);
        params.set("items[0][price]", priceId);
        params.set("trial_end", "now");
        params.set("proration_behavior", "always_invoice");
        params.set("proration_date", String(quotedAt));
        params.set("payment_behavior", "error_if_incomplete");
        params.set("expand[]", "latest_invoice");
        const updated = record(await stripePost(`/subscriptions/${encodeURIComponent(context.subscriptionId)}`, params, {
          idempotencyKey: `inrcy-trial-start-now-${context.subscriptionId}-${context.item.priceId}-${priceId}-${context.trialEndUnix}-${quotedAt}`,
        }));
        const applied = stripeObjectId(updated) === context.subscriptionId &&
          stripeObjectId(updated.customer) === context.customerId && updated.status === "active" &&
          !updated.pending_update && singleCommercialItem(updated)?.priceId === priceId;
        if (!applied) throw new PlanChangeError("TRIAL_CHANGE_UNCONFIRMED", "L’activation doit être vérifiée. Actualisez votre abonnement avant de réessayer.", 503);
        const invoice = record(updated.latest_invoice);
        const hostedInvoiceUrl = invoice.hosted_invoice_url;
        const paymentUrl = typeof hostedInvoiceUrl === "string" &&
          (() => { try { return new URL(hostedInvoiceUrl).protocol === "https:"; } catch { return false; } })()
            ? hostedInvoiceUrl : null;
        return result({ applied: true, pendingPayment: invoice.status === "open", paymentUrl,
          targetPlan: target, billingCycle, renewalAt: quote.renewalAt, trialChange: true, activation: "now" });
      }
      const quote = trialChangeQuote(context, target, billingCycle, quotedAt);
      if (body.trialChange !== true || body.expectedAmountDue !== 0 || body.expectedTrialEndUnix !== quote.trialEndUnix ||
          body.expectedTargetPriceId !== priceId || body.expectedCurrentPriceId !== context.item.priceId) {
        throw new PlanChangeError("QUOTE_CHANGED", "Le forfait, la cadence ou la fin d’essai a changé. Vérifiez le nouveau devis avant de confirmer.");
      }
      const params = new URLSearchParams();
      params.set("items[0][id]", context.item.id);
      params.set("items[0][price]", priceId);
      params.set("proration_behavior", "none");
      // Explicitly retain the first charge date even when the interval changes.
      // Never use `now`, always_invoice, or a second Checkout subscription here.
      params.set("trial_end", String(context.trialEndUnix));
      params.set("payment_behavior", "error_if_incomplete");
      const updated = record(await stripePost(`/subscriptions/${encodeURIComponent(context.subscriptionId)}`, params, {
        idempotencyKey: `inrcy-trial-change-${context.subscriptionId}-${context.item.priceId}-${priceId}-${context.trialEndUnix}-${quotedAt}`,
      }));
      const applied = stripeObjectId(updated) === context.subscriptionId &&
        stripeObjectId(updated.customer) === context.customerId && updated.status === "trialing" &&
        Number(updated.trial_end) === context.trialEndUnix && !updated.pending_update &&
        singleCommercialItem(updated)?.priceId === priceId;
      if (!applied) throw new PlanChangeError("TRIAL_CHANGE_UNCONFIRMED", "La modification doit être vérifiée. Actualisez votre abonnement avant de réessayer.", 503);
      return result({ applied: true, pendingPayment: false, paymentUrl: null, targetPlan: target,
        billingCycle, renewalAt: quote.renewalAt, trialEndUnix: quote.trialEndUnix, trialChange: true });
    }

    if (!isCommercialDowngrade(context.current.plan, target)) {
      if (context.scheduleId) {
        throw new PlanChangeError("SCHEDULE_MANAGED", "Une modification d’abonnement existe déjà dans Stripe.");
      }
      if (context.subscription.collection_method !== "charge_automatically") {
        throw new PlanChangeError("MANUAL_COLLECTION", "Ce mode de paiement doit être modifié avec l’équipe iNrCy.");
      }
      assertCompatibleTax(context);
      await assertLastInvoicePaid(context);
      // The explicit selector must confirm the exact quoted source and target prices.
      // Legacy clients may omit cadence only within the same pricing version;
      // an equal immediate credit must not authorize a different future tariff.
      if ((body.billingCycle != null || pricingVersionChanged) && (body.expectedTargetPriceId !== priceId || body.expectedCurrentPriceId !== context.item.priceId)) {
        throw new PlanChangeError("QUOTE_CHANGED", "Le forfait ou la cadence a changé. Vérifiez le nouveau devis avant de confirmer.");
      }
      const prorationDate = Number(body.prorationDate);
      const expectedAmountDue = Number(body.expectedAmountDue);
      const now = Math.floor(Date.now() / 1000);
      if (!Number.isSafeInteger(prorationDate) || prorationDate > now || prorationDate < now - 600 ||
          !Number.isSafeInteger(expectedAmountDue) || expectedAmountDue < 0) {
        throw new PlanChangeError("QUOTE_EXPIRED", "Le calcul du prorata a expiré. Actualisez le montant.");
      }
      const quote = await previewChange(context, target, billingCycle, prorationDate);
      if (quote.amountDue !== expectedAmountDue) {
        throw new PlanChangeError("QUOTE_CHANGED", "Le montant a changé. Vérifiez le nouveau prorata avant de confirmer.");
      }
      const params = new URLSearchParams();
      params.set("items[0][id]", context.item.id);
      params.set("items[0][price]", priceId);
      params.set("payment_behavior", "pending_if_incomplete");
      params.set("proration_behavior", "always_invoice");
      params.set("proration_date", String(prorationDate));
      if (billingCycle !== context.item.billingCycle) params.set("billing_cycle_anchor", "now");
      params.set("expand[]", "latest_invoice");
      const updated = record(await stripePost(
        `/subscriptions/${encodeURIComponent(context.subscriptionId)}`,
        params,
        { idempotencyKey: `inrcy-plan-change-${context.subscriptionId}-${context.item.priceId}-${priceId}-${billingCycle}-${prorationDate}` },
      ));
      const applied = !updated.pending_update &&
        singleCommercialItem(updated)?.priceId === priceId;
      const hostedInvoiceUrl = record(updated.latest_invoice).hosted_invoice_url;
      const paymentUrl = typeof hostedInvoiceUrl === "string" &&
        (() => { try { return new URL(hostedInvoiceUrl).protocol === "https:"; } catch { return false; } })()
          ? hostedInvoiceUrl
          : null;
      const renewal = applied ? stripeSubscriptionPeriodEndUnix(updated) : null;
      return result({ applied, pendingPayment: Boolean(updated.pending_update), paymentUrl,
        targetPlan: target, billingCycle, renewalAt: renewal ? new Date(renewal * 1000).toISOString() : null });
    }

    if (ownDowngrade(context)) {
      if (body.billingCycle != null && scheduledStandardPriceId(context.schedule) !== priceId) {
        throw new PlanChangeError("SCHEDULE_MANAGED", "Annulez le changement programmé avant de choisir une autre offre ou cadence.");
      }
      return result({ scheduled: true, renewalAt: new Date(context.periodEndUnix * 1000).toISOString() });
    }
    if (context.scheduleId) {
      throw new PlanChangeError("SCHEDULE_MANAGED", "Une modification d’abonnement existe déjà dans Stripe.");
    }
    if (pricingVersionChanged && (body.expectedTargetPriceId !== priceId || body.expectedCurrentPriceId !== context.item.priceId)) {
      throw new PlanChangeError("QUOTE_CHANGED", "Le tarif de destination a changé. Vérifiez la nouvelle offre avant de confirmer.");
    }
    assertCompatibleTax(context);
    assertSchedulableTerms(context);
    const createParams = new URLSearchParams({ from_subscription: context.subscriptionId });
    const created = record(await stripePost("/subscription_schedules", createParams, {
      // A released schedule cannot be reused: each new intention gets its own key.
      // Stripe permits only one attached schedule; competing creations fail closed.
      idempotencyKey: `inrcy-downgrade-schedule-${context.subscriptionId}-${priceId}-${billingCycle}-${randomUUID()}`,
    }));
    const createdId = stripeObjectId(created);
    if (!createdId || stripeObjectId(created.subscription) !== context.subscriptionId) {
      throw new PlanChangeError("SCHEDULE_CREATION_FAILED", "Le changement à échéance n’a pas pu être programmé.", 503);
    }
    const createdPhases = created.phases;
    const createdPhase = Array.isArray(createdPhases) ? record(createdPhases[0]) : {};
    const createdItems = createdPhase.items;
    const createdItem = Array.isArray(createdItems) ? record(createdItems[0]) : {};
    const scheduleParams = Array.isArray(createdItem.discounts) && createdItem.discounts.length > 0 ? null : downgradeScheduleParams({
      schedule: created,
      currentOptionPriceIds: (subscriptionOptionItems(context.subscription) ?? []).map(item => stripeObjectId(record(item).price) ?? ""),
      currentPriceId: context.item.priceId,
      nextPriceId: priceId,
      periodEndUnix: context.periodEndUnix,
      userId: context.userId,
      nextPlan: target,
    });
    if (!scheduleParams) {
      await stripePost(`/subscription_schedules/${encodeURIComponent(createdId)}/release`, new URLSearchParams());
      throw new PlanChangeError("SCHEDULE_UNSUPPORTED", "Ce contrat doit être modifié avec l’équipe iNrCy.");
    }
    // Preserve the already-enabled calculation on both the paid and next phase.
    scheduleParams.set("phases[0][automatic_tax][enabled]", "true");
    scheduleParams.set("phases[1][automatic_tax][enabled]", "true");
    try {
      await stripePost(`/subscription_schedules/${encodeURIComponent(createdId)}`, scheduleParams, {
        idempotencyKey: `inrcy-downgrade-update-${createdId}-${priceId}-${billingCycle}-${context.periodEndUnix}`,
      });
    } catch (error) {
      await stripePost(`/subscription_schedules/${encodeURIComponent(createdId)}/release`, new URLSearchParams())
        .catch(() => null);
      throw error;
    }
    return result({ scheduled: true, renewalAt: new Date(context.periodEndUnix * 1000).toISOString() });
  } catch (error) {
    return failure(error);
  } finally {
    try {await reservation?.finish();} catch (error) {return failure(error);}
  }
}

export async function DELETE() {
  let reservation: Awaited<ReturnType<typeof beginPlanMutationReservation>> | null = null;
  try {
    const initial = await loadContext();
    if ("errorResponse" in initial) return initial.errorResponse;
    reservation = await beginPlanMutationReservation(initial.userId, initial.subscriptionId);
    const context = await loadContext(true);
    if ("errorResponse" in context) return context.errorResponse;
    if (context.userId!==initial.userId || context.subscriptionId!==initial.subscriptionId || context.customerId!==initial.customerId) throw new PlanChangeError('QUOTE_CHANGED','L’abonnement a changé. Vérifiez le nouveau devis.');
    const stripePost = reservation.post;
    if (!context.scheduleId || !ownDowngrade(context)) {
      throw new PlanChangeError("NO_DOWNGRADE_SCHEDULED", "Aucun changement à échéance n’est programmé.");
    }
    await stripePost(`/subscription_schedules/${encodeURIComponent(context.scheduleId)}/release`,
      new URLSearchParams());
    return result({ canceled: true });
  } catch (error) {
    return failure(error);
  } finally {
    try {await reservation?.finish();} catch (error) {return failure(error);}
  }
}
