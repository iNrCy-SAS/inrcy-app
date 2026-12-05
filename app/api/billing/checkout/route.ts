import { NextResponse } from "next/server";
import { commercialPriceFromId, configuredBasicPriceId, configuredPremiumPriceId, configuredStandardPriceId } from "@/lib/billingCatalog";
import { resolveDashboardEdition } from "@/lib/dashboardEdition";
import { requireUser } from "@/lib/requireUser";
import { getAppUrl, stripeGet, stripePost } from "@/lib/stripeRest";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import {
  CURRENT_COMMERCIAL_PRICING_VERSION,
  type BillingCycle,
} from "@/lib/subscriptionOffers";
import { computeTrialDatesFromStartDate, getTrialDays } from "@/lib/trialSubscription";
import { getSimpleFrenchErrorMessage } from "@/lib/userFacingErrors";
import { canStartSubscriptionCheckout } from "@/lib/subscriptionCheckoutPolicy";
import { findLiveStripeSubscriptions, inspectComplimentaryCheckout } from "@/lib/stripeCheckoutPreflight";
import { CheckoutGuardError, withStripeCheckoutGuard } from "@/lib/stripeCheckoutSessionGuard";
import { getDirectSignupMetadata, isDirectSignupPaid } from "@/lib/directSignupPolicy";

export const runtime = "nodejs";

type SubscriptionRow = {
  stripe_customer_id?: string | null;
  stripe_subscription_id?: string | null;
  status?: string | null;
  app_edition?: string | null;
  plan?: string | null;
  start_date?: string | null;
  trial_start_at?: string | null;
  trial_end_at?: string | null;
  contact_email?: string | null;
  billing_provider?: string | null;
  native_product_id?: string | null;
};

type ProfileRow = {
  admin_email?: string | null;
  contact_email?: string | null;
};

const STRIPE_MIN_TRIAL_SECONDS = 2 * 24 * 60 * 60;
// Checkout requires trial_end at least 48 hours ahead; allow for network latency.
const STRIPE_TRIAL_MARGIN_SECONDS = 2 * 60;
const STRIPE_LIVE_SUBSCRIPTION_STATUSES = new Set([
  "active",
  "trialing",
  "past_due",
  "unpaid",
  "paused",
  "incomplete",
]);

function normalizeStatus(value: unknown): string {
  return String(value ?? "").trim().toLowerCase();
}

function normalizeBillingCycle(value: unknown): BillingCycle {
  return String(value ?? "").trim().toLowerCase() === "yearly" ? "yearly" : "monthly";
}

function trialHasExpired(row: SubscriptionRow): boolean {
  if (normalizeStatus(row.status) !== "trialing") return false;
  const explicitEnd = row.trial_end_at ? Date.parse(row.trial_end_at) : NaN;
  if (Number.isFinite(explicitEnd)) return explicitEnd <= Date.now();
  if (!row.start_date || !Number.isFinite(Date.parse(row.start_date))) return false;
  return Date.parse(computeTrialDatesFromStartDate(row.start_date, getTrialDays()).trialEndAt) <= Date.now();
}

function requestedCommercialPlan(value: unknown): "Basic" | "Standard" | "Premium" | null {
  const normalized = String(value ?? "Standard").trim().toLowerCase();
  if (["basic", "basique", "inrcy basique", "inrcy basic"].includes(normalized)) return "Basic";
  if (["standard", "inrcy standard", "inrcy-standard"].includes(normalized)) return "Standard";
  if (["premium", "inrcy premium", "inrcy-premium"].includes(normalized)) return "Premium";
  return null;
}

async function updateSubscriptionOrThrow(
  userId: string,
  patch: Record<string, unknown>,
  assertOwned: () => Promise<void>,
) {
  await assertOwned();
  const { error } = await supabaseAdmin
    .from("subscriptions")
    .update(patch)
    .eq("user_id", userId);
  if (error) throw error;
}

async function findLiveStripeSubscription(customerId: string) {
  const subscriptions = await findLiveStripeSubscriptions(customerId, stripeGet);
  if (subscriptions.length > 1) throw new Error("stripe_checkout_identity_ambiguous");
  return subscriptions[0] ?? null;
}

export async function POST(req: Request) {
  try {
    const { supabase, user, errorResponse } = await requireUser();
    if (errorResponse) return errorResponse;
    const directSignup = Boolean(getDirectSignupMetadata(user.app_metadata));

    const body: unknown = await req.json().catch(() => ({}));
    const requestedPlan = requestedCommercialPlan((body as { plan?: unknown } | null)?.plan);
    if (!requestedPlan) {
      return NextResponse.json({ error: "Forfait inconnu." }, { status: 400 });
    }
    const premiumActivation = (body as { premiumActivation?: unknown } | null)?.premiumActivation;
    if (directSignup && premiumActivation !== undefined) {
      return NextResponse.json({ error: "Ce parcours commence sans période d’essai." }, { status: 400 });
    }
    if (premiumActivation !== undefined &&
      (requestedPlan !== "Premium" || (premiumActivation !== "now" && premiumActivation !== "trial_end"))) {
      return NextResponse.json({ error: "Choix d’activation Premium invalide." }, { status: 400 });
    }

    const pricingVersion = CURRENT_COMMERCIAL_PRICING_VERSION;
    const priceForCycle = requestedPlan === "Basic" ? configuredBasicPriceId : requestedPlan === "Premium" ? configuredPremiumPriceId : configuredStandardPriceId;
    const monthlyPriceId = priceForCycle("monthly", pricingVersion);
    const yearlyPriceId = priceForCycle("yearly", pricingVersion);
    if (!process.env.STRIPE_SECRET_KEY || !monthlyPriceId || !yearlyPriceId) {
      return NextResponse.json(
        { error: "Le paiement n’est pas disponible pour le moment." },
        { status: 503 },
      );
    }

    const billingCycle = normalizeBillingCycle(
      (body as { billingCycle?: unknown; billing?: unknown } | null)?.billingCycle ??
        (body as { billing?: unknown } | null)?.billing,
    );
    const priceId = billingCycle === "yearly" ? yearlyPriceId : monthlyPriceId;
    const userId = user.id;

    return await withStripeCheckoutGuard(userId, async (guard) => {
      const [{ data: subscriptionData, error: subscriptionError }, { data: profileData, error: profileError }] =
        await Promise.all([
          supabase
            .from("subscriptions")
            .select(
              "stripe_customer_id, stripe_subscription_id, status, app_edition, plan, start_date, trial_start_at, trial_end_at, contact_email, billing_provider, native_product_id",
            )
            .eq("user_id", userId)
            .maybeSingle(),
          supabase
            .from("profiles")
            .select("admin_email, contact_email")
            .eq("user_id", userId)
            .maybeSingle(),
        ]);

      if (subscriptionError) throw new Error(subscriptionError.message);
      if (profileError) throw new Error(profileError.message);

      const row = subscriptionData as SubscriptionRow | null;
      const profile = profileData as ProfileRow | null;
      if (directSignup && !isDirectSignupPaid(row) && requestedPlan !== "Basic") {
        return NextResponse.json({ error: "Activez votre compte avec l’abonnement Basique.", code: "BASIC_ACTIVATION_REQUIRED" }, { status: 400 });
      }
      if (!row) {
        return NextResponse.json(
          { error: "Votre abonnement n’a pas encore été initialisé." },
          { status: 409 },
        );
      }

      const edition = resolveDashboardEdition({
        edition: row.app_edition,
        plan: row.plan,
        developmentOverride: process.env.INRCY_DEV_DASHBOARD_EDITION,
      });
      if (edition === "founder") {
        return NextResponse.json(
          {
            error: "Votre forfait est géré avec l’équipe iNrCy.",
            code: "MANAGED_SUBSCRIPTION",
            redirectTo: "/dashboard?panel=contact",
          },
          { status: 403 },
        );
      }

      const currentStatus = normalizeStatus(row.status);
      if (premiumActivation !== undefined && currentStatus !== "trialing") {
        return NextResponse.json({ error: "Votre essai a changé. Rechargez la page avant de choisir la date d’activation Premium." }, { status: 409 });
      }
      const billingProvider = normalizeStatus(row.billing_provider);
      const nativeSubscriptionIsLive =
        (billingProvider === "app_store" || billingProvider === "play_store") &&
        STRIPE_LIVE_SUBSCRIPTION_STATUSES.has(currentStatus);
      if (nativeSubscriptionIsLive) {
        return NextResponse.json(
          {
            error: "Ce compte possède déjà un abonnement mobile actif. Il est utilisable sur la web app.",
            code: "NATIVE_SUBSCRIPTION_ALREADY_EXISTS",
          },
          { status: 409 },
        );
      }

      const localSubscriptionIsLive =
        STRIPE_LIVE_SUBSCRIPTION_STATUSES.has(currentStatus) &&
        !canStartSubscriptionCheckout(row, requestedPlan) &&
        !trialHasExpired(row) &&
        !["past_due", "unpaid", "paused", "incomplete"].includes(currentStatus);
      if (localSubscriptionIsLive) {
        return NextResponse.json(
          {
            error: "Un abonnement est déjà en cours pour ce compte.",
            code: "SUBSCRIPTION_ALREADY_EXISTS",
          },
          { status: 409 },
        );
      }

      const email =
        profile?.admin_email?.trim() ||
        profile?.contact_email?.trim() ||
        row.contact_email?.trim() ||
        user.email?.trim() ||
        null;
      if (!email) {
        return NextResponse.json({ error: "Adresse email manquante." }, { status: 400 });
      }

      let customerId = row.stripe_customer_id?.trim() || null;
      const complimentaryCheckout = currentStatus === "active" && canStartSubscriptionCheckout(row, requestedPlan);
      {
        let preflight;
        try {
          preflight = await inspectComplimentaryCheckout({
            userId,
            customerId,
            subscriptionId: row.stripe_subscription_id?.trim() || null,
            emails: [user.email, profile?.admin_email, profile?.contact_email, row.contact_email],
            get: stripeGet,
            hasOtherOwner: async (customerIds, subscriptionIds) => {
              const queries = [supabaseAdmin.from("subscriptions").select("user_id")
                .neq("user_id", userId).in("stripe_customer_id", customerIds).limit(1)];
              if (subscriptionIds.length) queries.push(supabaseAdmin.from("subscriptions").select("user_id")
                .neq("user_id", userId).in("stripe_subscription_id", subscriptionIds).limit(1));
              const results = await Promise.all(queries);
              for (const result of results) if (result.error) throw result.error;
              return results.some((result) => Boolean(result.data?.length));
            },
          });
        } catch {
          return NextResponse.json({
            error: "Votre facturation n’a pas pu être vérifiée. Aucun nouveau paiement n’a été créé. Réessayez dans quelques minutes.",
            code: "BILLING_VERIFICATION_REQUIRED",
          }, { status: 409 });
        }
        customerId = preflight.customerId;
        const recovered = preflight.existingSubscription;
        if (recovered) {
          if (!complimentaryCheckout && recovered.status !== "active") {
            // Collect an existing debt or manage the existing trial. Never create
            // a second subscription, extend access, or change its plan here.
            await guard.assertOwned();
            const recoveryPath = directSignup && ["incomplete", "incomplete_expired"].includes(currentStatus) ? "/dashboard" : "/compte-bloque";
            const params = new URLSearchParams({ customer: recovered.customerId, return_url: `${getAppUrl(req)}${recoveryPath}` });
            const portal = await stripePost("/billing_portal/sessions", params);
            if (!portal?.url) throw new Error("Le portail de facturation n’a pas pu être ouvert.");
            return NextResponse.json({ url: portal.url }, { headers: { "Cache-Control": "no-store" } });
          }
          // Only restore the missing billing link. Entitlements still belong to
          // Stripe webhooks, and a paid upgrade still requires its proration quote.
          await guard.assertOwned();
          let update = supabaseAdmin.from("subscriptions").update({
            stripe_customer_id: recovered.customerId,
            stripe_subscription_id: recovered.id,
            billing_provider: "stripe",
            // A pending direct purchase may recover its billing identity, but
            // only the signed webhook may activate its application access.
            status: directSignup && !isDirectSignupPaid(row) ? "incomplete" : recovered.status,
            updated_at: new Date().toISOString(),
          }).eq("user_id", userId).eq("status", row.status ?? "");
          update = row.stripe_subscription_id == null
            ? update.is("stripe_subscription_id", null) : update.eq("stripe_subscription_id", row.stripe_subscription_id);
          update = row.stripe_customer_id == null
            ? update.is("stripe_customer_id", null) : update.eq("stripe_customer_id", row.stripe_customer_id);
          update = row.billing_provider == null
            ? update.is("billing_provider", null) : update.eq("billing_provider", row.billing_provider);
          const { data: linked, error: linkError } = await update.select("user_id").maybeSingle();
          if (linkError) throw linkError;
          if (!linked) return NextResponse.json({ error: "Votre abonnement a changé. Rechargez la page avant de réessayer." }, { status: 409 });
          const recoveredOffer = commercialPriceFromId(recovered.priceId);
          const canPreviewRequestedChange = recovered.status === "active" && Boolean(recoveredOffer && (
            (recoveredOffer.plan === "Standard" && requestedPlan === "Premium") ||
            (recoveredOffer.plan === requestedPlan && recoveredOffer.billingCycle !== billingCycle)
          ));
          return NextResponse.json({
            recoveredSubscription: true,
            nextAction: canPreviewRequestedChange ? "change_plan" : "reload",
          });
        }
        if (customerId && customerId !== row.stripe_customer_id) {
          await updateSubscriptionOrThrow(userId, { stripe_customer_id: customerId, billing_provider: "stripe", updated_at: new Date().toISOString() }, guard.assertOwned);
        }
      }

      if (!customerId) {
        const customerParams = new URLSearchParams();
        customerParams.set("email", email);
        customerParams.set("metadata[user_id]", userId);
        await guard.assertOwned();
        const customer = await stripePost("/customers", customerParams, {
          idempotencyKey: `customer-create-${userId}`,
        });
        customerId = typeof customer?.id === "string" ? customer.id : null;
        if (!customerId) throw new Error("Le compte de facturation n’a pas pu être créé.");

        await updateSubscriptionOrThrow(userId, {
          stripe_customer_id: customerId,
          billing_provider: "stripe",
          contact_email: email,
          updated_at: new Date().toISOString(),
        }, guard.assertOwned);
      }

      const nowUnix = Math.floor(Date.now() / 1000);
      const trialStartAt = row.trial_start_at || null;
      let trialEndAt = row.trial_end_at || null;
      if (!directSignup && currentStatus === "trialing" && !trialEndAt) {
        const startYmd = row.start_date || trialStartAt?.slice(0, 10) || null;
        if (startYmd) {
          const computed = computeTrialDatesFromStartDate(startYmd, getTrialDays());
          trialEndAt = computed.trialEndAt;
        }
      }

      const rawTrialEndUnix = trialEndAt ? Math.floor(new Date(trialEndAt).getTime() / 1000) : NaN;
      if (!directSignup && currentStatus === "trialing" && !Number.isFinite(rawTrialEndUnix)) {
        return NextResponse.json({
          error: "La date de fin de votre essai doit être vérifiée avant de poursuivre. Aucun paiement n’a été créé.",
          code: "TRIAL_END_VERIFICATION_REQUIRED",
        }, { status: 409 });
      }
      const trialIsStillOpen =
        !directSignup && currentStatus === "trialing" &&
        Number.isFinite(rawTrialEndUnix) &&
        rawTrialEndUnix > nowUnix;
      const immediatePremiumFromTrial = requestedPlan === "Premium" && trialIsStillOpen && premiumActivation === "now";
      const effectiveTrialEndUnix = trialIsStillOpen && !immediatePremiumFromTrial
        ? Math.max(rawTrialEndUnix, nowUnix + STRIPE_MIN_TRIAL_SECONDS + STRIPE_TRIAL_MARGIN_SECONDS)
        : null;
      const technicalTrialExtension =
        effectiveTrialEndUnix !== null && effectiveTrialEndUnix > rawTrialEndUnix;

      // Creating or abandoning a Checkout must not prolong account access.
      // The subscription webhook persists Stripe's actual trial dates after completion.

      const appUrl = getAppUrl(req);
      const returnPath = directSignup ? "/dashboard" : "/dashboard?panel=abonnement";
      const returnSeparator = directSignup ? "?" : "&";
      const sessionParams = new URLSearchParams();
      sessionParams.set("mode", "subscription");
      sessionParams.set("customer", customerId);
      sessionParams.set("line_items[0][price]", priceId);
      sessionParams.set("line_items[0][quantity]", "1");
      sessionParams.set(
        "success_url",
        directSignup ? `${appUrl}/dashboard?checkout=success`
          : `${appUrl}${returnPath}${returnSeparator}checkout=success&billing=${billingCycle}&checkout_plan=${requestedPlan}`,
      );
      sessionParams.set("cancel_url", directSignup ? `${appUrl}/dashboard?checkout=cancel` : `${appUrl}/dashboard?panel=abonnement&checkout=cancel`);
      sessionParams.set("client_reference_id", userId);
      sessionParams.set("metadata[user_id]", userId);
      sessionParams.set("metadata[plan]", requestedPlan);
      sessionParams.set("metadata[app_edition]", requestedPlan.toLowerCase());
      sessionParams.set("metadata[billing_cycle]", billingCycle);
      sessionParams.set("metadata[pricing_version]", pricingVersion);
      sessionParams.set("subscription_data[metadata][user_id]", userId);
      sessionParams.set("subscription_data[metadata][plan]", requestedPlan);
      sessionParams.set("subscription_data[metadata][app_edition]", requestedPlan.toLowerCase());
      sessionParams.set("subscription_data[metadata][billing_cycle]", billingCycle);
      sessionParams.set("subscription_data[metadata][pricing_version]", pricingVersion);
      sessionParams.set(
        "subscription_data[metadata][trial_behavior]",
        immediatePremiumFromTrial
          ? "start_now_from_trial"
          : effectiveTrialEndUnix
          ? technicalTrialExtension
            ? "technical_minimum_extension"
            : "keep_trial_end"
          : "start_now_after_trial",
      );
      if (effectiveTrialEndUnix) {
        sessionParams.set("subscription_data[trial_end]", String(effectiveTrialEndUnix));
      }

      sessionParams.set("automatic_tax[enabled]", "true");
      sessionParams.set("billing_address_collection", "required");
      sessionParams.set("tax_id_collection[enabled]", "true");
      sessionParams.set("customer_update[address]", "auto");
      sessionParams.set("customer_update[name]", "auto");
      sessionParams.set("payment_method_collection", "always");
      const checkoutCustomerId = customerId;
      const session = await guard.resolveSession({
        customerId: checkoutCustomerId,
        params: sessionParams,
        trialSourceEndUnix: trialIsStillOpen && !immediatePremiumFromTrial ? rawTrialEndUnix : null,
        get: stripeGet,
        post: stripePost,
        isCommercialPrice: (candidate) => Boolean(commercialPriceFromId(candidate)),
        assertNoLiveSubscription: async () => {
          if (await findLiveStripeSubscription(checkoutCustomerId)) {
            throw new CheckoutGuardError("CHECKOUT_ALREADY_COMPLETED");
          }
        },
      });
      if (typeof session?.url !== "string" || !session.url) {
        throw new Error("La page de paiement n’a pas pu être créée.");
      }

      await updateSubscriptionOrThrow(userId, {
        // Le webhook Stripe attribue l'edition seulement lorsque l'abonnement
        // existe effectivement. Une session Checkout abandonnee ne donne aucun droit.
        stripe_price_id: priceId,
        billing_cycle: billingCycle,
        scheduled_plan: requestedPlan,
        contact_email: email,
        updated_at: new Date().toISOString(),
      }, guard.assertOwned);

      return NextResponse.json({
        url: session.url,
        ...(session.trialEndUnix ? {
          trialEndAt: new Date(session.trialEndUnix * 1000).toISOString(),
          trialExtended: session.trialEndUnix > rawTrialEndUnix,
        } : {}),
      });
    });
  } catch (error: unknown) {
    if (error instanceof CheckoutGuardError) {
      const message = error.code === "CHECKOUT_ALREADY_COMPLETED"
        ? "Un abonnement est déjà en cours. Rechargez la page pour afficher votre forfait."
        : error.code === "CHECKOUT_IN_PROGRESS"
          ? "Une ouverture du paiement est déjà en cours. Patientez quelques secondes puis réessayez."
          : "Le paiement n’a pas pu être vérifié. Aucun nouveau paiement n’a été lancé. Réessayez dans quelques minutes ou contactez iNrCy.";
      return NextResponse.json({ error: message, code: error.code }, { status: error.status });
    }
    const message = getSimpleFrenchErrorMessage(
      error,
      "Le service est momentanément indisponible. Merci de réessayer dans quelques minutes.",
    );
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
