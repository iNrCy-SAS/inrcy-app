import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

import {
  PREMIUM_SUBSCRIPTION_OFFER,
  PREMIUM_SUBSCRIPTION_OFFER_V2,
  STANDARD_SUBSCRIPTION_OFFER,
  STANDARD_SUBSCRIPTION_OFFER_V2,
  CURRENT_COMMERCIAL_PRICING_VERSION,
  currentSubscriptionOffer,
  annualSubscriptionSavingRate,
  pricingVersionForAccountCreatedAt,
} from "../../lib/subscriptionOffers.ts";
import {
  stripeSubscriptionPeriodEndIso,
  stripeSubscriptionPeriodEndUnix,
} from "../../lib/stripeSubscription.ts";
import {
  addStripeBillingIntervalUnix,
  stripeCancellationSchedule,
} from "../../lib/subscriptionCancellation.ts";

const source = (relativePath: string) =>
  readFileSync(new URL(relativePath, new URL("../../", import.meta.url)), "utf8");

test("les offres historiques restent intactes et les offres HT v2 sont versionnées", () => {
  assert.deepEqual(STANDARD_SUBSCRIPTION_OFFER, {
    edition: "standard",
    plan: "Standard",
    monthlyPriceEur: 69,
    yearlyPriceEur: 730,
    annualSavingPercent: 12,
    pricingVersion: "legacy_ttc_v1",
    taxBehavior: "inclusive",
  });
  assert.deepEqual(PREMIUM_SUBSCRIPTION_OFFER, {
    edition: "premium",
    plan: "Premium",
    monthlyPriceEur: 129,
    yearlyPriceEur: 1390,
    annualSavingPercent: 10,
    pricingVersion: "legacy_ttc_v1",
    taxBehavior: "inclusive",
  });
  assert.deepEqual(STANDARD_SUBSCRIPTION_OFFER_V2, {
    edition: "standard",
    plan: "Standard",
    monthlyPriceEur: 58,
    yearlyPriceEur: 628,
    annualSavingPercent: 10,
    pricingVersion: "international_ht_v2",
    taxBehavior: "exclusive",
  });
  assert.deepEqual(PREMIUM_SUBSCRIPTION_OFFER_V2, {
    edition: "premium",
    plan: "Premium",
    monthlyPriceEur: 108,
    yearlyPriceEur: 1168,
    annualSavingPercent: 10,
    pricingVersion: "international_ht_v2",
    taxBehavior: "exclusive",
  });

  assert.ok(1 - 730 / (69 * 12) > 0.118);
  assert.ok(1 - 1390 / (129 * 12) > 0.10);
  assert.equal(STANDARD_SUBSCRIPTION_OFFER_V2.yearlyPriceEur, 628);
  assert.equal(PREMIUM_SUBSCRIPTION_OFFER_V2.yearlyPriceEur, 1168);
});

test("la cohorte historique reste reconnaissable sans piloter les nouvelles offres", () => {
  const cutover = "2026-09-08T08:00:00.000Z";
  assert.equal(
    pricingVersionForAccountCreatedAt("2026-09-08T07:59:59.999Z", cutover),
    "legacy_ttc_v1",
  );
  assert.equal(
    pricingVersionForAccountCreatedAt("2026-09-08T08:00:00.000Z", cutover),
    "international_ht_v2",
  );
  assert.equal(pricingVersionForAccountCreatedAt(null, cutover), "legacy_ttc_v1");
  assert.equal(pricingVersionForAccountCreatedAt("2026-09-09T00:00:00Z", null), "legacy_ttc_v1");
});

test("les offres commerciales actuelles utilisent HT v2 sans modifier les constantes historiques", () => {
  assert.equal(CURRENT_COMMERCIAL_PRICING_VERSION, "international_ht_v2");
  assert.equal(currentSubscriptionOffer("Standard"), STANDARD_SUBSCRIPTION_OFFER_V2);
  assert.equal(currentSubscriptionOffer("Premium"), PREMIUM_SUBSCRIPTION_OFFER_V2);
  for (const plan of ["Standard", "Premium"] as const) {
    const offer = currentSubscriptionOffer(plan);
    assert.equal(offer.taxBehavior, "exclusive");
    assert.equal(offer.pricingVersion, CURRENT_COMMERCIAL_PRICING_VERSION);
    assert.equal(offer.monthlyPriceEur * 12 - offer.yearlyPriceEur, plan === "Standard" ? 68 : 128);
  }
  assert.equal(STANDARD_SUBSCRIPTION_OFFER.monthlyPriceEur, 69);
  assert.equal(PREMIUM_SUBSCRIPTION_OFFER.monthlyPriceEur, 129);
});

test("la remise annuelle arrondie provient des prix réellement facturés", () => {
  const standardRate = annualSubscriptionSavingRate(currentSubscriptionOffer("Standard"));
  const premiumRate = annualSubscriptionSavingRate(currentSubscriptionOffer("Premium"));
  assert.ok(Math.abs(standardRate - 68 / 696) < 1e-12);
  assert.ok(Math.abs(premiumRate - 128 / 1296) < 1e-12);
  const percentage = new Intl.NumberFormat("fr-FR", { style: "percent", maximumFractionDigits: 0 });
  assert.equal(percentage.format(standardRate), percentage.format(0.1));
  assert.equal(percentage.format(premiumRate), percentage.format(0.1));
  assert.equal(annualSubscriptionSavingRate({ ...STANDARD_SUBSCRIPTION_OFFER_V2, monthlyPriceEur: 0, yearlyPriceEur: 0 }), 0);
});

test("la date de renouvellement Stripe Basil vient des postes d'abonnement", () => {
  const basil = {
    current_period_end: null,
    items: {
      data: [
        { current_period_end: 1_786_294_800 },
        { current_period_end: 1_786_294_700 },
      ],
    },
  };
  assert.equal(stripeSubscriptionPeriodEndUnix(basil), 1_786_294_700);
  assert.equal(
    stripeSubscriptionPeriodEndIso(basil),
    new Date(1_786_294_700 * 1000).toISOString(),
  );
  assert.equal(
    stripeSubscriptionPeriodEndUnix({ current_period_end: 1_700_000_000 }),
    1_700_000_000,
  );
  assert.equal(
    stripeSubscriptionPeriodEndUnix({
      items: { has_more: true, data: [{ current_period_end: 1_786_294_700 }] },
    }),
    null,
  );
});

test("le mensuel conserve exactement un renouvellement complet après la demande", () => {
  const currentPeriodEnd = Date.UTC(2026, 7, 15, 10, 0, 0) / 1000;
  const monthlySubscription = {
    items: {
      data: [{ price: { recurring: { interval: "month", interval_count: 1 } } }],
    },
  };
  const schedule = stripeCancellationSchedule(monthlySubscription, currentPeriodEnd);
  assert.deepEqual(schedule, {
    mode: "custom",
    cancelAtUnix: Date.UTC(2026, 8, 15, 10, 0, 0) / 1000,
  });

  assert.equal(
    addStripeBillingIntervalUnix(Date.UTC(2027, 0, 31, 10, 0, 0) / 1000, {
      interval: "month",
      intervalCount: 1,
    }),
    Date.UTC(2027, 1, 28, 10, 0, 0) / 1000,
  );
});

test("l'annuel s'arrête à l'échéance sans préavis ni nouvelle année", () => {
  const currentPeriodEnd = Date.UTC(2027, 7, 15, 10, 0, 0) / 1000;
  const annualSubscription = {
    items: {
      data: [{ price: { recurring: { interval: "year", interval_count: 1 } } }],
    },
  };
  assert.deepEqual(stripeCancellationSchedule(annualSubscription, currentPeriodEnd), {
    mode: "period_end",
    cancelAtUnix: currentPeriodEnd,
  });
});

test("un essai s'arrête sans prélèvement avant toute règle de préavis", () => {
  const trialEnd = Date.UTC(2026, 8, 1, 10, 0, 0) / 1000;
  const trialingMonthlySubscription = {
    status: "trialing",
    items: {
      data: [{ price: { recurring: { interval: "month", interval_count: 1 } } }],
    },
  };
  assert.deepEqual(
    stripeCancellationSchedule(trialingMonthlySubscription, trialEnd),
    { mode: "trial_end", cancelAtUnix: trialEnd },
  );
});

test("le Checkout propose Standard et Premium en libre-service sans accorder les droits avant le webhook", () => {
  const checkout = source("app/api/billing/checkout/route.ts");
  const subscriptionUi = source("app/dashboard/settings/_components/StandardSubscriptionContent.tsx");
  assert.match(checkout, /requestedCommercialPlan/);
  assert.match(checkout, /requestedPlan === "Premium" \? configuredPremiumPriceId : configuredStandardPriceId/);
  assert.match(checkout, /priceForCycle\("monthly", pricingVersion\)/);
  assert.match(checkout, /priceForCycle\("yearly", pricingVersion\)/);
  assert.match(checkout, /const pricingVersion = CURRENT_COMMERCIAL_PRICING_VERSION/);
  assert.match(checkout, /metadata\[pricing_version\]/);
  assert.doesNotMatch(checkout, /PREMIUM_CONTACT_REQUIRED/);
  assert.match(checkout, /automatic_tax\[enabled\]/);
  assert.match(checkout, /tax_id_collection\[enabled\]/);
  assert.match(checkout, /findLiveStripeSubscription/);
  assert.match(checkout, /withStripeCheckoutGuard\(userId/);
  assert.match(checkout, /guard\.resolveSession/);
  assert.match(checkout, /sessionParams\.set\("client_reference_id", userId\)/);
  assert.match(checkout, /async function updateSubscriptionOrThrow/);
  assert.match(checkout, /if \(error\) throw error/);
  assert.match(subscriptionUi, /startCheckout\("Premium"\)/);
  assert.match(subscriptionUi, /previewPremiumUpgrade/);
  assert.match(subscriptionUi, /changeDowngrade/);
  assert.doesNotMatch(checkout, /app_edition: requestedPlan\.toLowerCase\(\),\s*stripe_price_id/);
});

test("le catalogue Stripe reconnaît les huit Price IDs legacy et HT", () => {
  const catalog = source("lib/billingCatalog.ts");
  for (const key of [
    "STRIPE_PRICE_STANDARD_MONTHLY_ID",
    "STRIPE_PRICE_STANDARD_YEARLY_ID",
    "STRIPE_PRICE_PREMIUM_MONTHLY_ID",
    "STRIPE_PRICE_PREMIUM_YEARLY_ID",
    "STRIPE_PRICE_STANDARD_58HT_MONTHLY_ID",
    "STRIPE_PRICE_STANDARD_58HT_YEARLY_ID",
    "STRIPE_PRICE_PREMIUM_108HT_MONTHLY_ID",
    "STRIPE_PRICE_PREMIUM_108HT_YEARLY_ID",
  ]) {
    assert.match(catalog, new RegExp(key));
  }
  assert.match(catalog, /pricingVersion: offer\.pricingVersion/);
});

test("le rappel annuel utilise le montant HT exact du contrat et omet un montant non vérifié", () => {
  const billingCron = source("app/api/cron/billing/route.ts");
  assert.match(billingCron, /const amountLabel = annualRenewalAmountLabel\(s\)/);
  assert.match(billingCron, /subscription\.billing_charge_net_eur/);
  assert.doesNotMatch(billingCron, /commercialPrice\.chargeAmountEur|monthly_price_eur \|\| 690/);
});

test("le récapitulatif Premium suit la cohorte et ne force plus le libellé TTC", () => {
  const subscriptionUi = source(
    "app/dashboard/settings/_components/AbonnementContent.tsx",
  );
  assert.match(subscriptionUi, /sub\.billing_charge_net_eur/);
  assert.match(subscriptionUi, /pricePeriodLabel:/);
  assert.match(subscriptionUi, /standard_tax_exclusive_short/);
  assert.match(
    subscriptionUi,
    /annualCharge \?\? storedPrice/,
  );
  assert.doesNotMatch(
    subscriptionUi,
    /computed\.annualPayment\s*\?\s*i18nT\("ttc_an_7615e4f3"\)/,
  );
});

test("le webhook est idempotent, compatible Basil et applique les offres du catalogue", () => {
  const webhook = source("app/api/stripe/webhook/route.ts");
  assert.match(webhook, /claimStripeWebhookEvent/);
  assert.match(webhook, /completeStripeWebhookEvent/);
  assert.match(webhook, /failStripeWebhookEvent/);
  assert.match(webhook, /stripeSubscriptionPeriodEndIso\(sub\)/);
  assert.doesNotMatch(webhook, /founder/i);
  assert.match(webhook, /const inrcyPlan = planFromPriceId\(priceId\)/);
  assert.match(webhook, /commercialPrice \? \{ app_edition: commercialPrice\.edition \}/);
  assert.match(webhook, /const cancellationScheduled = cancelAtPeriodEnd \|\| Boolean\(cancelAt\)/);
  assert.match(webhook, /billing_cycle: billingCycle/);
  assert.match(webhook, /session\?\.client_reference_id/);
  assert.match(webhook, /consistentStripeWebhookUserId\(\[\s*metadataUserId,\s*clientReferenceId/);
  assert.match(webhook, /checkout_identity_conflict/);
  assert.match(webhook, /checkout_non_subscription_ignored/);
  assert.match(webhook, /checkout_subscription_validation_failed/);
  assert.match(webhook, /liveCheckoutIsCurrent/);
  assert.match(webhook, /eventSubscriptionId/);
  assert.match(webhook, /subscriptions\/\$\{encodeURIComponent\(eventSubscriptionId\)\}/);
  assert.match(webhook, /consistentStripeWebhookUserId/);
  assert.match(webhook, /strong_identity_conflict/);
});

test("les statuts Stripe en retard sont reconciliés automatiquement sans ecraser un webhook concurrent", () => {
  const sync = source("lib/stripeSubscriptionStatusSync.ts");
  const route = source("app/api/cron/stripe-subscription-sync/route.ts");
  const vercel = source("vercel.json");

  assert.match(sync, /listStripeAdminSubscriberSnapshots/);
  assert.match(sync, /matchAdminSubscribersToStripe/);
  assert.match(sync, /collectSupabaseKeysetPages/);
  assert.match(sync, /reconciledStripeSubscriptionStatus/);
  assert.match(sync, /\.eq\("status", row\.status\)/);
  assert.match(sync, /\.eq\("updated_at", row\.updated_at\)/);
  assert.match(sync, /billing_provider/);
  assert.match(sync, /\[stripe-subscription-sync\]\[reconciliation_pending\]/);
  assert.match(sync, /console\.info/);
  assert.doesNotMatch(sync, /\[stripe-subscription-sync\]\[reconciliation_anomalies\]/);
  assert.match(sync, /\[stripe-subscription-sync\]\[persistence_failed\]/);
  assert.match(route, /isAuthorizedCronRequest/);
  assert.match(vercel, /\/api\/cron\/stripe-subscription-sync/);
  assert.match(vercel, /\*\/10 \* \* \* \*/);
});

test("le webhook prend le montant Stripe contractuel même en mode test/staging", () => {
  const webhook = source("app/api/stripe/webhook/route.ts");
  assert.match(webhook, /stripeSubscriptionMonthlyTerms\(sub\)/);
  assert.match(webhook, /amount_eur: liveTerms\.amountEur/);
  assert.match(webhook, /await resolveStripeNetPrice\(sub, stripeGet\)/);
  assert.match(source("lib/stripeSubscriptionNetPrice.ts"), /Number\.isFinite\(amount\)/);
  assert.doesNotMatch(webhook, /Number\.isInteger\(liveTerms\.amountEur\)/);
  assert.doesNotMatch(webhook, /shouldAutofillPriceFromStripe/);
});

test("le prix des contrats historiques distingue HT et TTC selon la Price Stripe sans modifier le montant", () => {
  const migration = source("supabase/migrations/20261003185400_subscription_price_tax_behavior.sql");
  const webhook = source("app/api/stripe/webhook/route.ts");
  const sync = source("lib/stripeSubscriptionStatusSync.ts");
  const subscriptionUi = source("app/dashboard/settings/_components/AbonnementContent.tsx");

  assert.match(migration, /monthly_price_tax_behavior/);
  assert.match(migration, /price_1UDBoLAluLVg8J6jU2ZuAvnQ/);
  assert.match(migration, /price_1U308bAluLVg8J6jbtaQb1OQ/);
  assert.doesNotMatch(migration, /set\s+monthly_price_eur\s*=/i);
  assert.match(webhook, /stripeSubscriptionTaxBehavior\(sub\)/);
  assert.match(webhook, /stripeNetPricePatch\(/);
  assert.match(sync, /stripeNetPricePatch\(snapshot, row\)/);
  assert.match(sync, /monthly_price_tax_behavior/);
  assert.match(subscriptionUi, /sub\.monthly_price_tax_behavior/);
  assert.match(subscriptionUi, /const displayedTax = taxBehavior/);
});

test("le webhook ignore les événements d'un ancien abonnement sans écrire ni alerter", () => {
  const webhook = source("app/api/stripe/webhook/route.ts");
  assert.match(webhook, /stale_subscription_event_ignored/);
  assert.match(webhook, /existingRow\.stripe_subscription_id !== subscriptionId/);
  assert.match(webhook, /mayReplaceTerminalSubscription/);
  assert.match(webhook, /evt\.type === "checkout\.session\.completed"/);
  assert.match(webhook, /terminalStatuses\.has/);
  assert.match(webhook, /"unpaid"/);
  assert.doesNotMatch(
    webhook.slice(webhook.indexOf("const terminalStatuses"), webhook.indexOf("const mayReplaceTerminalSubscription")),
    /"past_due"/,
  );
  assert.match(webhook, /\.eq\("stripe_subscription_id", existingRow\.stripe_subscription_id\)/);
  assert.match(webhook, /\.eq\("status", existingRow\.status\)/);
  assert.match(webhook, /concurrent_subscription_update_ignored/);
  assert.match(webhook, /row\?\.stripe_subscription_id === subId/);
  const liveStatusLookup = webhook.slice(
    webhook.indexOf("async function getStripeSubscriptionStatus"),
    webhook.indexOf("type StripeWebhookEventRow"),
  );
  assert.match(liveStatusLookup, /stripe_subscription_status_unavailable/);
  assert.doesNotMatch(liveStatusLookup, /catch/);
});

test("la résiliation et sa réactivation couvrent les deux cadences commerciales", () => {
  const cancelRoute = source("app/api/billing/cancel/route.ts");
  const uncancelRoute = source("app/api/billing/uncancel/route.ts");
  const cancellationService = source("lib/scheduleSubscriptionCancellation.ts");
  assert.match(cancelRoute, /scheduleSubscriptionCancellationForUser/);
  assert.match(uncancelRoute, /restoreSubscriptionRenewalForUser/);
  assert.match(cancellationService, /stripeCancellationSchedule/);
  assert.match(cancellationService, /one_additional_monthly_renewal/);
  assert.match(cancellationService, /current_annual_period_end/);
  assert.match(cancellationService, /trial_end_without_charge/);
  assert.match(cancellationService, /proration_behavior", "none"/);
  assert.match(cancellationService, /cancel_at: ""/);
  assert.match(cancellationService, /cancel_at_period_end: "false"/);
});

test("Stripe reçoit un seul paramètre de résiliation, à la programmation comme à la réactivation", async () => {
  const periodEnd = Date.parse("2026-12-18T09:46:16Z") / 1000;
  const noticeEnd = Date.parse("2027-01-18T09:46:16Z") / 1000;
  const file = source("lib/scheduleSubscriptionCancellation.ts");
  const compiled = ts.transpileModule(file, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  for (const scenario of [
    { interval: "month", status: "active", policy: "one_additional_monthly_renewal", end: "2027-01-18", schedule: { cancel_at: String(noticeEnd), proration_behavior: "none" }, restore: { cancel_at: "", proration_behavior: "none" } },
    { interval: "year", status: "active", policy: "current_annual_period_end", end: "2026-12-18", schedule: { cancel_at_period_end: "true" }, restore: { cancel_at_period_end: "false", proration_behavior: "none" } },
    { interval: "month", status: "trialing", policy: "trial_end_without_charge", end: "2026-12-18", schedule: { cancel_at_period_end: "true" }, restore: { cancel_at_period_end: "false", proration_behavior: "none" } },
  ]) {
    const requests: Array<Record<string, string>> = [];
    const patches: Array<Record<string, unknown>> = [];
    const row = { stripe_subscription_id: "sub_fixture", billing_provider: "stripe" };
    const subscription = {
      id: row.stripe_subscription_id,
      status: scenario.status,
      cancel_at: null as number | null,
      cancel_at_period_end: false,
      items: { data: [{ current_period_end: periodEnd, price: { recurring: { interval: scenario.interval, interval_count: 1 } } }] },
    };
    const mocks: Record<string, unknown> = {
      "server-only": {},
      "@/lib/stripeSubscription": { stripeSubscriptionPeriodEndUnix },
      "@/lib/subscriptionCancellation": { stripeCancellationSchedule },
      "@/lib/accountBillingSubscriptionServer": { getApprovedAccountSubscription: async () => null },
      "@/lib/supabaseAdmin": { supabaseAdmin: { from: (table: string) => {
        assert.equal(table, "subscriptions");
        return {
          select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row }) }) }),
          update: (patch: Record<string, unknown>) => ({ eq: async () => { patches.push(patch); return {}; } }),
        };
      } } },
      "@/lib/stripeRest": {
        stripeGet: async () => ({ ...subscription }),
        stripePost: async (path: string, params: URLSearchParams) => {
          assert.equal(path, `/subscriptions/${row.stripe_subscription_id}`);
          assert.notEqual(params.has("cancel_at"), params.has("cancel_at_period_end"), "Stripe accepte un seul de ces paramètres");
          requests.push(Object.fromEntries(params));
          subscription.cancel_at_period_end = params.get("cancel_at_period_end") === "true";
          subscription.cancel_at = subscription.cancel_at_period_end ? periodEnd : Number(params.get("cancel_at")) || null;
          return { ...subscription };
        },
      },
    };
    const service = {} as {
      scheduleSubscriptionCancellationForUser: (id: string) => Promise<{ endDate: string; policy: string; nextRenewalDate: string }>;
      restoreSubscriptionRenewalForUser: (id: string) => Promise<unknown>;
    };
    new Function("exports", "require", compiled)(service, (name: string) => {
      assert.ok(name in mocks, name);
      return mocks[name];
    });

    const scheduled = await service.scheduleSubscriptionCancellationForUser("user-fixture");
    assert.equal(scheduled.policy, scenario.policy);
    assert.equal(scheduled.endDate, scenario.end);
    assert.equal(scheduled.nextRenewalDate, "2026-12-18");
    assert.equal(patches[0].end_date, scenario.end);
    await service.restoreSubscriptionRenewalForUser("user-fixture");
    assert.deepEqual(requests, [scenario.schedule, scenario.restore]);
    assert.equal(subscription.cancel_at, null);
    assert.equal(patches[1].cancel_requested_at, null);
    assert.equal(patches[1].end_date, null);
  }
});

test("les relances et le blocage d'essai restent pilotés côté serveur", () => {
  const cron = source("app/api/cron/billing/route.ts");
  const gate = source("proxy.ts");
  const trialExpiry = cron.slice(
    cron.indexOf("const { data: maybeExpired"),
    cron.indexOf("// Filet de sécurité quotidien"),
  );
  assert.match(cron, /TRIAL_REMINDER_OFFSETS/);
  assert.match(cron, /dueReminderOffset/);
  assert.match(cron, /status: "trial_expired"/);
  assert.match(cron, /stripeSubscriptionPeriodEndUnix\(stripeSubscription\)/);
  assert.match(cron, /repaired_renewal_dates: repairedRenewalDates/);
  assert.match(cron, /repaired_billing_cycles: repairedBillingCycles/);
  assert.match(cron, /reconciled_cancelled_accesses: reconciledCancelledAccesses/);
  assert.doesNotMatch(trialExpiry, /deleteUserAccountEverywhere/);
  assert.match(cron, /account_deletion_requests/);
  assert.match(cron, /deleteUserAccountEverywhere\(deletion\.user_id\)/);
  assert.match(gate, /status === "active" \|\| isTrialStillValid\(subscription\)/);
  assert.match(gate, /url\.pathname = "\/compte-bloque"/);
});

test("une panne SMTP ne coupe plus les expirations et réconciliations du cron", () => {
  const cron = source("app/api/cron/billing/route.ts");
  assert.match(cron, /async function deliverReminderSafely/);
  assert.match(cron, /catch \(error\) \{/);
  assert.match(cron, /captureApiException\(req, error/);
  assert.match(cron, /if \(!delivered\) continue;/);
  assert.match(cron, /const alreadyReported = domainFailure\s+\? \(await Promise\.all\(\[backoff\.wasDomainAlertReported\(domainFailure\), backoff\.remember\(domainFailure\)\]\)\)\[0\]\s+: false;/);
  assert.match(cron, /mailFailures\.record\(error, \{ operation, userId \}, alreadyReported\)/);
  assert.match(cron, /mailSummary\.mail_recipient_repeats/);
  assert.match(cron, /const mailSummary = mailFailures\.summary\(\)/);
  assert.match(cron, /\.\.\.mailSummary/);
  assert.match(cron, /expired_trial_accounts: expiredTrialAccounts/);
  assert.match(cron, /reconciled_cancelled_accesses: reconciledCancelledAccesses/);
});

test("la migration reste atomique et conserve la colonne texte existante", () => {
  const migration = source(
    "ops/sql/2026-08-10_standard_premium_founder_and_stripe_webhook.sql",
  );
  assert.match(migration, /^begin;/m);
  assert.match(migration, /commit;\s*$/m);
  assert.match(migration, /set app_edition = 'founder'/);
  assert.match(
    migration,
    /check \(app_edition in \('standard', 'premium', 'founder'\)\)/,
  );
  assert.doesNotMatch(migration, /alter column app_edition type/i);
  assert.match(migration, /create table if not exists public\.stripe_webhook_events/);
  assert.match(migration, /add column if not exists billing_cycle text/);
  assert.match(migration, /billing_cycle in \('monthly', 'yearly'\)/);
  assert.match(migration, /testinrcy@gmail\.com/);
});

test("le schéma d'abonnement accepte les offres commerciales persistées par Stripe et RevenueCat", () => {
  const migration = source(
    "supabase/migrations/20260920121231_subscription_plan_commercial_values.sql",
  );
  const stripeWebhook = source("app/api/stripe/webhook/route.ts");
  const nativeWebhook = source("app/api/billing/native/webhook/route.ts");

  assert.match(migration, /alter type public\.subscription_plan add value if not exists 'Standard'/i);
  assert.match(migration, /alter type public\.subscription_plan add value if not exists 'Premium'/i);
  assert.match(stripeWebhook, /planFromPriceId/);
  assert.match(nativeWebhook, /plan: match\.plan/);
});
