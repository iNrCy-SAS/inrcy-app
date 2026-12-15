"use client";
import { getClientUserFacingErrorMessage as getSafeClientErrorMessage } from "@/lib/userFacingErrors";
import { getClientUserFacingApiError } from "@/lib/userFacingErrors";

import { useLocale, useTranslations } from "next-intl";
import { useInrAssistantLocalInterface } from "../../_hooks/useInrAssistantLocalInterface";
import { useDashboardViewerAccess } from "../../_components/DashboardViewerAccessProvider";


import { useCallback, useEffect, useEffectEvent, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabaseClient";
import { readCurrentAccountSubscription } from "@/lib/accountBillingSubscriptionClient";
import { resolveActiveBrowserUserId } from "@/lib/browserAccountCache";
import { canStartSubscriptionCheckout } from "@/lib/subscriptionCheckoutPolicy";
import { isCheckoutReturnSynchronized, parseCheckoutReturnTarget } from "@/lib/subscriptionCheckoutReturn";
import { canPreviewSubscriptionPlanChange, currentSubscriptionBillingPlan } from "@/lib/subscriptionPlanChangePolicy";
import {
  currentSubscriptionOffer,
  annualSubscriptionSavingRate,
  type BillingCycle,
} from "@/lib/subscriptionOffers";
import {
  detectClientBillingPlatform,
  loadSubscriptionStorePrices,
  loadStandardSubscriptionStorePrices,
  startSubscriptionCheckout,
  type ClientBillingPlatform,
  type StandardSubscriptionStorePrices,
} from "@/lib/clientSubscriptionBilling";
import { openNativeSubscriptionManagement } from "@/lib/nativeBillingManagement";
import { getSubscriptionBillingPresentation } from "@/lib/subscriptionBillingPresentation";
import { chooseInrcy, confirmInrcy } from "@/lib/inrcyDialog";
import SubscriptionWorkspace, { SubscriptionDetails } from "./SubscriptionWorkspace";
import { SubscriptionPlanFeatures } from "./SubscriptionComparison";
import BasicSubscriptionCard from "./BasicSubscriptionCard";
import styles from "./settingsContentLayout.module.css";

type Props = {
  onOpenContact: () => void;
};

type SubscriptionData = {
  account_id?: string | null;
  app_edition?: string | null;
  plan?: string | null;
  scheduled_plan?: string | null;
  monthly_price_eur?: number | null;
  monthly_price_tax_behavior?: "inclusive" | "exclusive" | null;
  billing_charge_net_eur?: number | null;
  status?: string | null;
  trial_end_at?: string | null;
  next_renewal_date?: string | null;
  cancel_requested_at?: string | null;
  end_date?: string | null;
  stripe_customer_id?: string | null;
  stripe_subscription_id?: string | null;
  stripe_price_id?: string | null;
  billing_cycle?: string | null;
  billing_provider?: "stripe" | "app_store" | "play_store" | string | null;
  native_product_id?: string | null;
  native_will_renew?: boolean | null;
};

type BillingChangeQuote = {
  amountDue: number;
  currency: string;
  prorationDate: number;
  targetPlan: "Standard" | "Premium";
  billingCycle: BillingCycle;
  targetPriceId: string;
  currentPriceId: string;
  billingCycleChanged: boolean;
  trialChange?: boolean;
  activation?: "now" | "trial_end";
  trialEndUnix?: number;
  renewalAt?: number | string | null;
};




function normalizeStatus(value: unknown): string {
  return String(value ?? "").trim().toLowerCase();
}

function formatDate(value: string | null | undefined, locale: string): string | null {
  if (!value) return null;
  const date = new Date(value.length === 10 ? `${value}T12:00:00` : value);
  if (!Number.isFinite(date.getTime())) return null;
  return date.toLocaleDateString(locale, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

function formatEur(value: number, locale: string): string {
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(value);
}

function subscriptionContractPrice(subscription: SubscriptionData | null, locale: string, i18nT: (key: string) => string) {
  const monthly = subscription?.monthly_price_eur;
  const annual = subscription?.billing_charge_net_eur;
  const tax = subscription?.monthly_price_tax_behavior;
  const verifiedAnnual = subscription?.billing_cycle === "yearly" && tax === "exclusive" && typeof annual === "number" && Number.isFinite(annual) && annual >= 0;
  const amount = verifiedAnnual ? annual : monthly;
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0) return null;
  const taxLabel = tax === "exclusive" ? i18nT("standard_tax_exclusive_short") : tax === "inclusive" ? i18nT("standard_tax_inclusive_short") : "";
  return [
    `${formatEur(amount, locale)} €`, taxLabel,
    `/ ${i18nT(verifiedAnnual ? "standard_per_year" : "standard_per_month")}`,
  ].filter(Boolean).join(" ");
}

function statusPresentation(subscription: SubscriptionData | null, i18nT: (key: string) => string) {
  const status = normalizeStatus(subscription?.status);
  if (getSubscriptionBillingPresentation(subscription).cancellationScheduled) return { label: i18nT("resiliation_programmee_09802990"), color: "#ffd38f" };
  if (status === "trialing") return { label: i18nT("essai_21_jours_3095df3f"), color: "#8feaff" };
  if (status === "active") return { label: i18nT("actif_2eb75f84"), color: "#8ff7d0" };
  if (status === "past_due" || status === "unpaid") return { label: i18nT("a_regulariser_7046f900"), color: "#ffd38f" };
  if (status === "canceled" || status === "cancelled") return { label: i18nT("resilie_1ca48fe3"), color: "#ff9bbd" };
  if (status === "trial_expired") return { label: i18nT("essai_termine_be984f1c"), color: "#ffbd8f" };
  if (status === "paused") return { label: i18nT("suspendu_e9a8be4e"), color: "#ffbd8f" };
  return { label: i18nT("a_verifier_8f5f7255"), color: "#c8d3ef" };
}

async function responseError(response: Response, fallback: string): Promise<string> {
  return getClientUserFacingApiError(response, fallback);
}

export default function StandardSubscriptionContent({ onOpenContact }: Props) {
  const i18nT = useTranslations("settings");
  const directSignupT = useTranslations("auth.directSignup");
  const { paidActionsLocked, activeAccountId } = useDashboardViewerAccess();
  const locale = useLocale();
  const searchParams = useSearchParams();
  const checkoutState = searchParams.get("checkout");
  const checkoutPlan = searchParams.get("checkout_plan");
  const checkoutBilling = searchParams.get("billing");
  const accountScope = activeAccountId || "";
  const [subscriptionSnapshot, setSubscriptionSnapshot] = useState<{ accountId: string; row: SubscriptionData | null } | null>(null);
  const subscription = subscriptionSnapshot?.accountId === accountScope ? subscriptionSnapshot.row : null;
  const subscriptionRequest = useRef(0);
  const [monthlyAllowance, setMonthlyAllowance] = useState<{ accountId: string; credits: number | null; unlimited: boolean } | null>(null);

  useEffect(() => {
    if (!activeAccountId || paidActionsLocked) return;
    const controller = new AbortController();
    void fetch("/api/media-generation/quota", { cache: "no-store", signal: controller.signal })
      .then(async (response) => response.ok ? response.json() : null)
      .then((body) => {
        const quota = body?.quota;
        if (controller.signal.aborted || !body?.ok || quota?.accountId !== activeAccountId) return;
        const credits = Number.isSafeInteger(quota.monthlyCredits) && quota.monthlyCredits >= 0 ? quota.monthlyCredits : null;
        setMonthlyAllowance({ accountId: activeAccountId, credits, unlimited: quota.unlimited === true });
      }).catch(() => undefined);
    return () => controller.abort();
  }, [activeAccountId, paidActionsLocked]);
  const [billingCycles, setBillingCycles] = useState<Record<"Standard" | "Premium", BillingCycle>>({ Standard: "monthly", Premium: "monthly" });
  const billingCycleInitialized = useRef<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<"checkout" | "portal" | "cancel" | "uncancel" | "quote" | "change-plan" | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const basicOfferCard = useRef<HTMLElement>(null);
  const [clientBillingPlatform, setClientBillingPlatform] = useState<ClientBillingPlatform | null>(null);
  const [storePrices, setStorePrices] = useState<StandardSubscriptionStorePrices | null>(null);
  const [storePriceError, setStorePriceError] = useState("");
  const [premiumStorePrices, setPremiumStorePrices] = useState<StandardSubscriptionStorePrices | null>(null);
  const [premiumStorePriceError, setPremiumStorePriceError] = useState("");
  const [upgradeQuote, setUpgradeQuote] = useState<BillingChangeQuote | null>(null);
  const [downgradeScheduled, setDowngradeScheduled] = useState(false);
  const [scheduledDowngrade, setScheduledDowngrade] = useState<{ billingCycle: BillingCycle; renewalAt?: string | null } | null>(null);
  const [premiumActivationOpen, setPremiumActivationOpen] = useState(false);
  const premiumActivationTitleId = useId();
  const premiumActivationFirstChoice = useRef<HTMLButtonElement>(null);
  const premiumActivationOpener = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (premiumActivationOpen) premiumActivationFirstChoice.current?.focus();
  }, [premiumActivationOpen]);

  const loadSubscription = useCallback(async () => {
    const request = ++subscriptionRequest.current;
    const supabase = createClient();
    const { data: authData, error: authError } = await supabase.auth.getUser();
    if (authError) throw authError;
    if (!authData.user) return null;
    const expectedAccountId = accountScope || authData.user.id;
    if (resolveActiveBrowserUserId(authData.user.id) !== expectedAccountId) return null;
    const data = await readCurrentAccountSubscription<SubscriptionData>(authData.user.id);
    if (request !== subscriptionRequest.current || resolveActiveBrowserUserId(authData.user.id) !== expectedAccountId) return null;
    if (billingCycleInitialized.current !== accountScope && data) {
      const activePlan = currentSubscriptionBillingPlan(data) === "Premium" ? "Premium" : "Standard";
      setBillingCycles((cycles) => ({ ...cycles, [activePlan]: data.billing_cycle === "yearly" ? "yearly" : "monthly" }));
      billingCycleInitialized.current = accountScope;
    }
    setSubscriptionSnapshot({ accountId: accountScope, row: data });
    return data;
  }, [accountScope]);

  const onSubscriptionLoadFailed = useEffectEvent(() => {
    setError(i18nT("impossible_de_charger_votre_abonnement_01091210"));
  });
  const onCheckoutReturned = useEffectEvent(() => {
    setMessage(i18nT("paiement_enregistre_la_synchronisation_de_votre_d53f480e"));
  });

  useEffect(() => {
    let active = true;
    setLoading(true);
    setUpgradeQuote(null);
    setPremiumActivationOpen(false);
    setError("");
    setMessage("");
    loadSubscription()
      .catch(() => {
        if (active) onSubscriptionLoadFailed();
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [loadSubscription]);

  useEffect(() => {
    let active = true;
    const platform = detectClientBillingPlatform();
    setClientBillingPlatform(platform);
    setStorePrices(null);
    setStorePriceError("");
    setPremiumStorePrices(null);
    setPremiumStorePriceError("");

    if (platform === "web") {
      return () => {
        active = false;
      };
    }

    void loadStandardSubscriptionStorePrices()
      .then((prices) => {
        if (!active) return;
        if (!prices || prices.platform !== platform) {
          throw new Error(i18nT("premium_store_prices_unavailable"));
        }
        setStorePrices(prices);
      })
      .catch((caught) => {
        if (!active) return;
        setStorePriceError(
          getSafeClientErrorMessage(caught, i18nT("premium_store_prices_unavailable")),
        );
      });

    void loadSubscriptionStorePrices({ plan: "Premium" })
      .then((prices) => {
        if (!active) return;
        if (!prices || prices.platform !== platform) {
          throw new Error(i18nT("premium_store_prices_unavailable"));
        }
        setPremiumStorePrices(prices);
      })
      .catch((caught) => {
        if (!active) return;
        setPremiumStorePriceError(
          getSafeClientErrorMessage(caught, i18nT("premium_store_prices_unavailable")),
        );
      });

    return () => {
      active = false;
    };
  }, [i18nT]);

  useEffect(() => {
    if (checkoutState !== "success") return;
    onCheckoutReturned();
    const target = parseCheckoutReturnTarget(new URLSearchParams({
      checkout_plan: checkoutPlan ?? "", billing: checkoutBilling ?? "",
    }));
    let attempts = 0;
    let stopped = false;
    const timer = window.setInterval(() => {
      attempts += 1;
      void loadSubscription().then((row) => {
        if (stopped || !isCheckoutReturnSynchronized(row, target)) return;
        stopped = true;
        window.clearInterval(timer);
        const url = new URL(window.location.href);
        url.searchParams.delete("checkout");
        url.searchParams.delete("billing");
        url.searchParams.delete("checkout_plan");
        window.history.replaceState({}, "", url);
        window.location.reload();
      }).catch(() => null);
      if (attempts >= 20) window.clearInterval(timer);
    }, 1500);
    return () => { stopped = true; window.clearInterval(timer); };
  }, [checkoutState, checkoutPlan, checkoutBilling, loadSubscription]);

  const view = useMemo(() => {
    const status = normalizeStatus(subscription?.status);
    const reusableStatuses = ["trial_expired", "canceled", "cancelled", "incomplete_expired", ""];
    const billingProvider = normalizeStatus(subscription?.billing_provider);
    const hasNativeSubscription =
      (billingProvider === "app_store" || billingProvider === "play_store") &&
      Boolean(subscription?.native_product_id);
    const hasStripeSubscription =
      (billingProvider === "stripe" || !billingProvider) &&
      Boolean(subscription?.stripe_subscription_id) &&
      !reusableStatuses.includes(status);
    const billingPresentation = getSubscriptionBillingPresentation(subscription);
    const cancellationScheduled = billingPresentation.cancellationScheduled;
    const discovery = Boolean(paidActionsLocked && subscription);
    const newDiscoveryCheckout = discovery && status === "incomplete" && !subscription?.stripe_subscription_id && !subscription?.native_product_id;
    const canStartCheckout = newDiscoveryCheckout || canStartSubscriptionCheckout(subscription, "Standard");
    const canStartPremiumCheckout = newDiscoveryCheckout || canStartSubscriptionCheckout(subscription, "Premium");
    const needsBillingRecovery = !newDiscoveryCheckout && ["past_due", "unpaid", "incomplete"].includes(status);
    return {
      edition: currentSubscriptionBillingPlan(subscription)?.toLowerCase() ?? "standard",
      status,
      hasStripeSubscription,
      hasNativeSubscription,
      managedContract: Boolean(subscription?.account_id),
      billingProvider,
      cancellationScheduled,
      finalChargeBeforeEnd: billingPresentation.finalChargeBeforeEnd,
      noFurtherRenewal: billingPresentation.noFurtherRenewal,
      canStartCheckout,
      canStartPremiumCheckout,
      discovery,
      needsBillingRecovery,
      trialEndLabel: formatDate(subscription?.trial_end_at, locale),
      renewalLabel: formatDate(billingPresentation.nextChargeDate, locale),
      endLabel: formatDate(subscription?.end_date, locale),
      billingCycle: subscription?.billing_cycle,
      presentation: statusPresentation(subscription, i18nT),
    };
  }, [subscription, locale, i18nT, paidActionsLocked]);

  useEffect(() => {
    if (view.edition !== "premium" || !view.hasStripeSubscription || view.status !== "active" || view.managedContract) {
      setDowngradeScheduled(false);
      setScheduledDowngrade(null);
      return;
    }
    let active = true;
    void fetch("/api/billing/change-plan?target=Standard", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("downgrade_status_unavailable");
        return response.json() as Promise<{ pendingDowngrade?: boolean; billingCycle?: BillingCycle; renewalAt?: string }>;
      })
      .then((body) => {
        if (!active) return;
        setDowngradeScheduled(Boolean(body.pendingDowngrade));
        setScheduledDowngrade(body.pendingDowngrade && body.billingCycle
          ? { billingCycle: body.billingCycle, renewalAt: body.renewalAt } : null);
      })
      .catch(() => { if (active) { setDowngradeScheduled(false); setScheduledDowngrade(null); } });
    return () => { active = false; };
  }, [view.edition, view.hasStripeSubscription, view.status, view.managedContract]);

  const standardOffer = currentSubscriptionOffer("Standard");
  const premiumOffer = currentSubscriptionOffer("Premium");
  const standardTaxLabel = i18nT(
    standardOffer.taxBehavior === "exclusive"
      ? "standard_tax_exclusive_short"
      : "standard_tax_inclusive_short",
  );
  const premiumTaxLabel = i18nT(
    premiumOffer.taxBehavior === "exclusive"
      ? "standard_tax_exclusive_short"
      : "standard_tax_inclusive_short",
  );
  const isNativeBillingPlatform = clientBillingPlatform === "ios" || clientBillingPlatform === "android";
  const matchingStorePrices =
    isNativeBillingPlatform && storePrices?.platform === clientBillingPlatform ? storePrices : null;
  const storePricesReady =
    clientBillingPlatform === "web" || Boolean(matchingStorePrices);
  const matchingPremiumStorePrices =
    isNativeBillingPlatform && premiumStorePrices?.platform === clientBillingPlatform ? premiumStorePrices : null;
  const premiumStorePricesReady = clientBillingPlatform === "web" || Boolean(matchingPremiumStorePrices);
  const standardMonthlyLabel = clientBillingPlatform === "web"
    ? `${formatEur(standardOffer.monthlyPriceEur, locale)} € ${standardTaxLabel} / ${i18nT("standard_per_month")}`
    : matchingStorePrices
      ? `${matchingStorePrices.labels.monthly} / ${i18nT("standard_per_month")}`
      : "…";
  const standardYearlyLabel = clientBillingPlatform === "web"
    ? `${formatEur(standardOffer.yearlyPriceEur, locale)} € ${standardTaxLabel} / ${i18nT("standard_per_year")}`
    : matchingStorePrices
      ? `${matchingStorePrices.labels.yearly} / ${i18nT("standard_per_year")}`
      : "…";
  const premiumMonthlyLabel = clientBillingPlatform === "web"
    ? `${formatEur(premiumOffer.monthlyPriceEur, locale)} € ${premiumTaxLabel} / ${i18nT("standard_per_month")}`
    : matchingPremiumStorePrices
      ? `${matchingPremiumStorePrices.labels.monthly} / ${i18nT("standard_per_month")}`
      : "…";
  const premiumYearlyLabel = clientBillingPlatform === "web"
    ? `${formatEur(premiumOffer.yearlyPriceEur, locale)} € ${premiumTaxLabel} / ${i18nT("standard_per_year")}`
    : matchingPremiumStorePrices
      ? `${matchingPremiumStorePrices.labels.yearly} / ${i18nT("standard_per_year")}`
      : "…";

  async function openPortal() {
    setError("");
    setMessage("");
    setBusyAction("portal");
    try {
      if (view.hasNativeSubscription && (view.billingProvider === "app_store" || view.billingProvider === "play_store")) {
        await openNativeSubscriptionManagement(view.billingProvider);
        return;
      }
      const response = await fetch("/api/billing/portal", { method: "POST" });
      if (!response.ok) throw new Error(await responseError(response, i18nT("l_operation_n_a_pas_pu_2eda8de6")));
      const body = (await response.json()) as { url?: string };
      if (!body.url) throw new Error("Le portail de facturation n’a pas pu être ouvert.");
      window.location.assign(body.url);
    } catch (caught) {
      setError(getSafeClientErrorMessage(caught, i18nT("errors_billing_portal")));
    } finally {
      setBusyAction(null);
    }
  }

  async function startCheckout(plan: "Standard" | "Premium" = "Standard", premiumActivation?: "now" | "trial_end") {
    setError("");
    setMessage("");
    setBusyAction("checkout");
    try {
      const result = await startSubscriptionCheckout({
        plan,
        billingCycle: billingCycles[plan],
        premiumActivation,
        fallbackError: i18nT("l_operation_n_a_pas_pu_2eda8de6"),
        confirmTrialExtension: (trialEndAt) => window.confirm(i18nT("subscription_trial_extension_confirm", {
          date: new Date(trialEndAt).toLocaleString(locale, { dateStyle: "long", timeStyle: "short" }),
        })),
      });
      if (result.platform === "web" && result.recoveredSubscription) {
        await loadSubscription();
        if (result.nextAction === "change_plan") await previewPremiumUpgrade(plan);
        else window.location.reload();
        return;
      }
      if (result.platform !== "web") {
        setMessage(i18nT("native_purchase_confirmed"));
        await loadSubscription();
      }
    } catch (caught) {
      setError(getSafeClientErrorMessage(caught, i18nT("errors_billing_payment")));
    } finally {
      setBusyAction(null);
    }
  }

  async function previewPremiumUpgrade(targetPlan: "Standard" | "Premium" = "Premium", activation?: "now" | "trial_end") {
    const billingCycle = billingCycles[targetPlan];
    setError("");
    setMessage("");
    setUpgradeQuote(null);
    setBusyAction("quote");
    try {
      const response = await fetch(`/api/billing/change-plan?target=${targetPlan}&billingCycle=${billingCycle}${activation ? `&activation=${activation}` : ""}`, { cache: "no-store" });
      if (!response.ok) throw new Error(await responseError(response, i18nT("premium_quote_unavailable")));
      const body = await response.json() as { quote?: BillingChangeQuote };
      if (!body.quote || body.quote.currency !== "eur" || body.quote.targetPlan !== targetPlan
        || body.quote.billingCycle !== billingCycle || !body.quote.targetPriceId || !body.quote.currentPriceId) {
        throw new Error(i18nT("premium_quote_unavailable"));
      }
      if (body.quote.trialChange &&
        (!Number.isSafeInteger(body.quote.trialEndUnix) ||
          (body.quote.activation !== "now" && body.quote.amountDue !== 0) ||
          (activation === "now" && body.quote.activation !== "now"))) {
        throw new Error(i18nT("premium_quote_unavailable"));
      }
      setUpgradeQuote(body.quote);
    } catch (caught) {
      setError(getSafeClientErrorMessage(caught, i18nT("premium_plan_change_unavailable")));
    } finally {
      setBusyAction(null);
    }
  }

  async function confirmPremiumUpgrade() {
    if (!upgradeQuote) return;
    if (upgradeQuote.billingCycle !== billingCycles[upgradeQuote.targetPlan]) {
      setUpgradeQuote(null);
      return;
    }
    setError("");
    setMessage("");
    setBusyAction("change-plan");
    try {
      const response = await fetch("/api/billing/change-plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetPlan: upgradeQuote.targetPlan, billingCycle: upgradeQuote.billingCycle,
          prorationDate: upgradeQuote.prorationDate, expectedAmountDue: upgradeQuote.amountDue,
          ...(upgradeQuote.trialChange ? { trialChange: true, expectedTrialEndUnix: upgradeQuote.trialEndUnix } : {}),
          ...(upgradeQuote.activation === "now" ? { activation: "now" } : {}),
          expectedTargetPriceId: upgradeQuote.targetPriceId, expectedCurrentPriceId: upgradeQuote.currentPriceId }),
      });
      if (!response.ok) throw new Error(await responseError(response, i18nT("subscription_change_failed")));
      const body = await response.json() as { applied?: boolean; pendingPayment?: boolean; paymentUrl?: string | null };
      setUpgradeQuote(null);
      if (body.pendingPayment) {
        setMessage(i18nT("subscription_change_pending_payment"));
        if (body.paymentUrl) window.location.assign(body.paymentUrl);
        return;
      }
      if (!body.applied) throw new Error(i18nT("subscription_change_unconfirmed"));
      setMessage(i18nT("subscription_change_activating"));
      for (let attempt = 0; attempt < 8; attempt += 1) {
        const row = await loadSubscription();
        if (isCheckoutReturnSynchronized(row, { plan: upgradeQuote.targetPlan, billingCycle: upgradeQuote.billingCycle })
          && row?.stripe_price_id === upgradeQuote.targetPriceId) {
          window.location.reload();
          return;
        }
        await new Promise((resolve) => window.setTimeout(resolve, 1200));
      }
      setMessage(i18nT("subscription_change_reload"));
    } catch (caught) {
      setError(getSafeClientErrorMessage(caught, i18nT("premium_plan_change_unavailable")));
    } finally {
      setBusyAction(null);
    }
  }

  async function refreshBasicPlan(billingCycle: BillingCycle, priceId: string) {
    setMessage(i18nT("subscription_change_activating"));
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const row = await loadSubscription();
      if (isCheckoutReturnSynchronized(row, { plan: "Basic", billingCycle }) && row?.stripe_price_id === priceId) {
        window.location.reload();
        return;
      }
      await new Promise((resolve) => window.setTimeout(resolve, 1200));
    }
    setMessage(i18nT("subscription_change_reload"));
  }

  function openPremiumActivationChoice(event: React.MouseEvent<HTMLButtonElement>) {
    premiumActivationOpener.current = event.currentTarget;
    setUpgradeQuote(null);
    setPremiumActivationOpen(true);
  }

  function closePremiumActivationChoice() {
    setPremiumActivationOpen(false);
    premiumActivationOpener.current?.focus();
  }
  useInrAssistantLocalInterface("subscription_activation_choice", { open: premiumActivationOpen }, {
    close: { invoke: closePremiumActivationChoice, matches: snapshot => Boolean(snapshot && typeof snapshot === "object" && "open" in snapshot && snapshot.open === false) },
  }, true, !premiumActivationOpen);

  function selectPremiumActivation(activation: "now" | "trial_end") {
    closePremiumActivationChoice();
    if (view.canStartPremiumCheckout) void startCheckout("Premium", activation);
    else void previewPremiumUpgrade("Premium", activation);
  }

  async function changeDowngrade(action: "schedule" | "undo") {
    const billingCycle = billingCycles.Standard;
    setError("");
    setMessage("");
    setBusyAction("change-plan");
    try {
      let expectedTargetPriceId: string | undefined;
      let expectedCurrentPriceId: string | undefined;
      if (action === "schedule") {
        const previewResponse = await fetch(`/api/billing/change-plan?target=Standard&billingCycle=${billingCycle}`, { cache: "no-store" });
        if (!previewResponse.ok) throw new Error(await responseError(previewResponse, i18nT("premium_downgrade_failed")));
        const preview = await previewResponse.json() as { changeType?: string; targetPlan?: string; billingCycle?: BillingCycle; targetPriceId?: string; currentPriceId?: string; renewalAt?: string };
        if (preview.changeType !== "scheduled" || preview.targetPlan !== "Standard" || preview.billingCycle !== billingCycle
          || !preview.targetPriceId || !preview.currentPriceId || !formatDate(preview.renewalAt, locale)) {
          throw new Error(i18nT("premium_quote_unavailable"));
        }
        expectedTargetPriceId = preview.targetPriceId;
        expectedCurrentPriceId = preview.currentPriceId;
        if (!window.confirm(`${i18nT("premium_downgrade_confirm")} ${i18nT("subscription_downgrade_cycle_notice", {
          cycle: `${i18nT(billingCycle === "yearly" ? "subscription_yearly" : "subscription_monthly")} · ${billingCycle === "yearly" ? standardYearlyLabel : standardMonthlyLabel}`,
          date: formatDate(preview.renewalAt, locale)!,
        })}`)) return;
      }
      const response = await fetch("/api/billing/change-plan", {
        method: action === "schedule" ? "POST" : "DELETE",
        headers: action === "schedule" ? { "Content-Type": "application/json" } : undefined,
        body: action === "schedule" ? JSON.stringify({ targetPlan: "Standard", billingCycle, expectedTargetPriceId, expectedCurrentPriceId }) : undefined,
      });
      if (!response.ok) throw new Error(await responseError(response, i18nT("premium_downgrade_failed")));
      const body = await response.json() as { renewalAt?: string | null };
      setDowngradeScheduled(action === "schedule");
      setScheduledDowngrade(action === "schedule" ? { billingCycle, renewalAt: body.renewalAt } : null);
      setMessage(action === "schedule"
        ? i18nT("premium_downgrade_scheduled_message", {
            date: formatDate(body.renewalAt, locale) || view.renewalLabel || i18nT("premium_next_renewal_placeholder"),
          })
        : i18nT("premium_downgrade_canceled_message"));
    } catch (caught) {
      setError(getSafeClientErrorMessage(caught, i18nT("premium_plan_change_unavailable")));
    } finally {
      setBusyAction(null);
    }
  }

  async function updateCancellation(action: "cancel" | "uncancel", detailsDialog: HTMLDialogElement | null) {
    if (view.hasNativeSubscription && (view.billingProvider === "app_store" || view.billingProvider === "play_store")) {
      setError("");
      setMessage(i18nT("native_subscription_management_message"));
      setBusyAction("portal");
      try {
        await openNativeSubscriptionManagement(view.billingProvider);
      } catch (caught) {
        setError(getSafeClientErrorMessage(caught, i18nT("errors_billing_store")));
      } finally {
        setBusyAction(null);
      }
      return;
    }
    setError("");
    setMessage("");
    setBusyAction(action);
    try {
      if (action === "cancel") {
        const title = i18nT("confirmer_la_resiliation_893151df");
        const notice = i18nT(view.status === "trialing" ? "subscription_cancel_notice_trial"
          : view.billingCycle === "yearly" ? "subscription_cancel_notice_yearly" : "subscription_cancel_notice_monthly");
        const cancelLabel = i18nT("resilier_1b922dae");
        const canOfferBasic = clientBillingPlatform === "web"
          && (view.edition === "standard" || view.edition === "premium")
          && (view.status === "active" || view.status === "trialing")
          && !view.managedContract && !subscription?.native_product_id && !subscription?.cancel_requested_at;

        if (canOfferBasic) {
          const choice = await chooseInrcy({
            title,
            message: notice,
            choices: [
              { value: "basic", label: i18nT("subscription_cancel_view_basic") },
              { value: "cancel", label: cancelLabel, tone: "danger" },
            ],
          });
          if (choice === "basic") {
            detailsDialog?.close();
            window.requestAnimationFrame(() => {
              basicOfferCard.current?.scrollIntoView({ block: "start" });
              basicOfferCard.current?.focus({ preventScroll: true });
            });
          }
          if (choice !== "cancel") return;
        } else if (!await confirmInrcy({ title, message: notice, confirmLabel: cancelLabel, variant: "danger" })) {
          return;
        }
      }

      if (accountScope && resolveActiveBrowserUserId(accountScope) !== accountScope) return;
      const response = await fetch(`/api/billing/${action}`, { method: "POST" });
      if (!response.ok) throw new Error(await responseError(response, i18nT("l_operation_n_a_pas_pu_2eda8de6")));
      const body = (await response.json().catch(() => ({}))) as {
        end_date?: string;
        next_renewal_date?: string | null;
        cancellation_policy?: string;
      };
      if (accountScope && resolveActiveBrowserUserId(accountScope) !== accountScope) return;
      if (action === "cancel" && body.end_date) {
        setSubscriptionSnapshot((current) => current?.accountId === accountScope && current.row ? {
          ...current,
          row: {
            ...current.row,
            cancel_requested_at: current.row.cancel_requested_at || new Date().toISOString(),
            end_date: body.end_date,
            next_renewal_date: body.next_renewal_date,
          },
        } : current);
      }
      setMessage(
        action === "cancel"
          ? body.cancellation_policy === "one_additional_monthly_renewal"
            ? i18nT("subscription_cancel_notice_monthly")
            : body.cancellation_policy === "trial_end_without_charge"
              ? i18nT("subscription_cancel_notice_trial")
              : body.cancellation_policy === "current_annual_period_end"
                ? i18nT("subscription_cancel_notice_yearly")
                : i18nT("resiliation_programmee_09802990")
          : "Votre résiliation a été annulée.",
      );
      await loadSubscription().catch(() => null);
    } catch (caught) {
      setError(getSafeClientErrorMessage(caught, i18nT("errors_subscription_update")));
    } finally {
      setBusyAction(null);
    }
  }

  const primaryButton: React.CSSProperties = {
    minHeight: 44,
    border: "1px solid rgba(255,255,255,.18)",
    borderRadius: 14,
    color: "white",
    background: "linear-gradient(115deg, rgba(39, 154, 255, .9), rgba(133, 74, 239, .92), rgba(238, 72, 163, .82))",
    boxShadow: "0 12px 30px rgba(86, 65, 220, .22)",
    fontWeight: 900,
    cursor: busyAction ? "wait" : "pointer",
    padding: "10px 15px",
  };
  const currentAllowance = monthlyAllowance?.accountId === activeAccountId && !paidActionsLocked ? monthlyAllowance : null;
  const secondaryButton: React.CSSProperties = {
    ...primaryButton,
    background: "rgba(255,255,255,.06)",
    boxShadow: "none",
  };

  if (loading) return <div style={{ opacity: 0.78 }}>{i18nT("chargement_de_votre_forfait_0440bffc")}</div>;

  const currentStandardWithoutBilling = view.edition === "standard" && view.status === "active" && !view.hasStripeSubscription && !view.hasNativeSubscription;
  const cycleOptions = (plan: "Standard" | "Premium") => {
    const offer = plan === "Standard" ? standardOffer : premiumOffer;
    const savingRate = annualSubscriptionSavingRate(offer);
    const savingPercent = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 }).format(savingRate);
    return <div className={styles.planCycleSelector} role="group" aria-label={`iNrCy ${plan} · ${i18nT("choisissez_votre_rythme_de_facturation_aca0763d")}`}>
      {(["monthly", "yearly"] as const).map((cycle) => <button key={cycle} type="button" aria-pressed={billingCycles[plan] === cycle} onClick={() => {
        setBillingCycles((cycles) => ({ ...cycles, [plan]: cycle }));
        setUpgradeQuote((quote) => quote?.targetPlan === plan ? null : quote);
      }} disabled={busyAction !== null || view.managedContract && view.edition === plan.toLowerCase()}>
        <span>{i18nT(cycle === "monthly" ? "subscription_cycle_monthly" : "subscription_cycle_yearly")}</span>
        {cycle === "yearly" && clientBillingPlatform === "web" && savingRate > 0 ? <small className={styles.savingsPill}>≈ −{savingPercent}</small> : null}
      </button>)}
    </div>;
  };
  const management = <section className={styles.managementCard}>
    <h2>{i18nT("mon_abonnement_d248414d")}</h2>
    <strong>iNrCy {view.edition === "basic" ? i18nT("subscription_basic_name") : view.edition === "premium" ? "Premium" : "Standard"}</strong>
    <p style={{ color: view.presentation.color }}>{view.presentation.label}</p>
    {view.trialEndLabel && view.status === "trialing" ? <p>{i18nT("fin_de_votre_essai_f1bae9e9")} <strong>{view.trialEndLabel}</strong></p> : null}
    {view.renewalLabel && (!view.cancellationScheduled || view.billingCycle !== "monthly") ? <p>{i18nT("premium_next_renewal_label", { date: view.renewalLabel })}</p> : null}
    {view.cancellationScheduled && view.endLabel ? <p>{i18nT("acces_maintenu_jusqu_au_4270c8d3")} <strong>{view.endLabel}</strong>.</p> : null}
    {view.finalChargeBeforeEnd && view.billingCycle === "monthly" && view.renewalLabel ? <p>{i18nT("derniere_mensualite_prevue_le_f3d69894")} <strong>{view.renewalLabel}</strong>.</p> : null}
    {view.noFurtherRenewal ? <p>{i18nT("subscription_no_further_renewal")}</p> : null}
    {(view.hasStripeSubscription || view.hasNativeSubscription) ? <button type="button" onClick={openPortal} style={secondaryButton} disabled={busyAction !== null}>{view.needsBillingRecovery ? i18nT("regulariser_mon_paiement_00ae072e") : i18nT("gerer_ma_facturation_dc5027ac")}</button> : null}
    {view.hasNativeSubscription ? <p className={styles.finePrint}>{i18nT("native_subscription_managed_by_store", { store: view.billingProvider === "app_store" ? "App Store" : "Google Play" })}</p> : null}
    {view.hasStripeSubscription && !view.needsBillingRecovery ? <>
      <button type="button" onClick={(event) => updateCancellation(view.cancellationScheduled ? "uncancel" : "cancel", event.currentTarget.closest("dialog"))} style={secondaryButton} disabled={busyAction !== null}>{view.cancellationScheduled ? i18nT("annuler_ma_resiliation_902e43a0") : i18nT("programmer_ma_resiliation_d074ca2d")}</button>
      {!view.cancellationScheduled ? <p className={styles.finePrint}>{i18nT("essai_arret_sans_prelevement_mensuel_actif_32634c83")}</p> : null}
    </> : null}
    {view.edition === "premium" ? <div className={styles.managementActions}>
      <h3>iNrCy Standard</h3>
      <p className={styles.finePrint}>{i18nT("premium_standard_description")}</p>
      {!view.managedContract && !downgradeScheduled && view.hasStripeSubscription && view.status === "active" && !view.cancellationScheduled ? <>
        {cycleOptions("Standard")}
        <p className={styles.finePrint}>{i18nT("subscription_downgrade_cycle_notice", {
          cycle: i18nT(billingCycles.Standard === "yearly" ? "subscription_yearly" : "subscription_monthly"),
          date: view.renewalLabel || i18nT("premium_next_renewal_placeholder"),
        })}</p>
      </> : null}
      {downgradeScheduled ? <>
        <p>{i18nT("premium_downgrade_scheduled_label", { date: view.renewalLabel || i18nT("premium_next_renewal_placeholder") })}</p>
        {scheduledDowngrade ? <p className={styles.finePrint}>{i18nT("subscription_downgrade_cycle_notice", {
          cycle: i18nT(scheduledDowngrade.billingCycle === "yearly" ? "subscription_yearly" : "subscription_monthly"),
          date: formatDate(scheduledDowngrade.renewalAt, locale) || view.renewalLabel || i18nT("premium_next_renewal_placeholder"),
        })}</p> : null}
        <button type="button" onClick={() => changeDowngrade("undo")} style={secondaryButton} disabled={busyAction !== null}>{i18nT("premium_downgrade_cancel_button")}</button>
      </> : !view.managedContract && view.hasStripeSubscription && view.status === "active" && !view.cancellationScheduled ? <button type="button" onClick={() => changeDowngrade("schedule")} style={secondaryButton} disabled={busyAction !== null}>{i18nT("premium_downgrade_button")}</button>
      : view.hasNativeSubscription ? <button type="button" onClick={openPortal} style={secondaryButton} disabled={busyAction !== null}>{i18nT("premium_native_change_button")}</button>
      : <button type="button" onClick={onOpenContact} style={secondaryButton}>{i18nT("premium_contact_change_button")}</button>}
    </div> : null}
  </section>;

  const renderPlanChange = (targetPlan: "Standard" | "Premium", activateSelectedPremium = false) => {
    const quote = upgradeQuote?.targetPlan === targetPlan ? upgradeQuote : null;
    const isCurrentPlan = targetPlan.toLowerCase() === view.edition;
    return <>
      {!quote ? <button type="button" className={targetPlan === "Premium" ? styles.premiumCta : styles.standardCta} onClick={(event) => {
        if (activateSelectedPremium) void previewPremiumUpgrade("Premium", "now");
        else if (targetPlan === "Premium" && view.status === "trialing" && clientBillingPlatform === "web") openPremiumActivationChoice(event);
        else void previewPremiumUpgrade(targetPlan);
      }} disabled={busyAction !== null}>
        {busyAction === "quote" ? i18nT("premium_quote_loading") : activateSelectedPremium ? i18nT("premium_activation_now_title") : isCurrentPlan ? i18nT("subscription_change_cycle") : view.status === "trialing" ? i18nT("subscription_trial_choose_plan") : i18nT("subscription_upgrade")} <span aria-hidden="true">→</span>
      </button> : <div className={styles.quoteConfirmation}>
        <p>{i18nT("premium_quote_amount", { amount: new Intl.NumberFormat(locale, { style: "currency", currency: quote.currency }).format(quote.amountDue / 100) })}</p>
        {quote.trialChange ? <p>{quote.activation === "now"
          ? i18nT("premium_activation_now_quote_notice")
          : i18nT("subscription_trial_change_notice", { date: formatDate(String(quote.renewalAt), locale) || view.trialEndLabel || "—" })}</p> : <>
          <p>{i18nT(quote.billingCycleChanged ? "subscription_quote_cycle_changed" : "subscription_quote_cycle_preserved")}</p>
          {quote.renewalAt ? <p>{i18nT("premium_next_renewal_label", { date: formatDate(String(quote.renewalAt), locale) || "—" })}</p> : null}
        </>}
        <button type="button" className={targetPlan === "Premium" ? styles.premiumCta : styles.standardCta} onClick={confirmPremiumUpgrade} disabled={busyAction !== null}>{busyAction === "change-plan" ? i18nT("premium_confirming") : i18nT("subscription_confirm_change")}</button>
        <button type="button" className={styles.quoteRefresh} onClick={() => previewPremiumUpgrade(targetPlan, quote.activation)} disabled={busyAction !== null}>{i18nT("premium_refresh_quote")}</button>
      </div>}
      {!quote?.trialChange ? <p className={styles.finePrint}>{activateSelectedPremium
        ? i18nT("subscription_trial_change_notice", { date: view.trialEndLabel || "—" })
        : view.status === "trialing" && targetPlan === "Premium"
        ? i18nT("premium_activation_choice_hint")
        : view.status === "trialing"
        ? i18nT("subscription_trial_change_notice", { date: view.trialEndLabel || "—" })
        : i18nT("subscription_change_quote_notice")}</p> : null}
    </>;
  };
  const priceDetails = (plan: "Standard" | "Premium") => {
    const displayCycle = billingCycles[plan];
    const offer = plan === "Standard" ? standardOffer : premiumOffer;
    const monthlyLabel = plan === "Standard" ? standardMonthlyLabel : premiumMonthlyLabel;
    const yearlyLabel = plan === "Standard" ? standardYearlyLabel : premiumYearlyLabel;
    const currentContract = view.edition === plan.toLowerCase() && view.status !== "trialing" && displayCycle === (view.billingCycle === "yearly" ? "yearly" : "monthly");
    const contractPrice = currentContract ? subscriptionContractPrice(subscription, locale, i18nT) : null;
    return <div className={styles.priceBlock}>
      <div className={styles.planPrice}><span>{i18nT(currentContract ? "subscription_current_plan" : "subscription_offer_price")}</span><strong>{currentContract ? contractPrice ?? "—" : displayCycle === "yearly" ? yearlyLabel : monthlyLabel}</strong>
        {!currentContract && displayCycle === "yearly" && clientBillingPlatform === "web" ? <small>{i18nT("subscription_monthly_equivalent", { amount: `${formatEur(offer.yearlyPriceEur / 12, locale)} € ${plan === "Standard" ? standardTaxLabel : premiumTaxLabel}` })}</small> : null}
      </div>
      {cycleOptions(plan)}
    </div>;
  };
  const canPreviewPlanChange = (plan: "Standard" | "Premium") => !view.managedContract && canPreviewSubscriptionPlanChange(subscription, plan, billingCycles[plan]);
  const selectedCycleDiffers = (plan: "Standard" | "Premium") => billingCycles[plan] !== (view.billingCycle === "yearly" ? "yearly" : "monthly");

  return <><SubscriptionWorkspace layout="offers" notice={<div role="status" aria-live="polite">
    {view.discovery ? <p>{directSignupT("body")}</p> : null}
    {checkoutState === "cancel" ? <p style={{ color: "#ffd38f", margin: "0 0 12px" }}>{i18nT("paiement_annule_aucun_changement_n_a_c603ca12")}</p> : null}
    {message ? <p style={{ color: "#8ff7d0", margin: "0 0 12px" }}>{message}</p> : null}
    {error ? <p style={{ color: "#ff9bbd", margin: "0 0 12px" }}>{error}</p> : null}
  </div>}>


    <div className={styles.plansGrid}>
      <BasicSubscriptionCard subscription={subscription} platform={clientBillingPlatform} discovery={view.discovery}
        sectionRef={basicOfferCard}
        onRefresh={() => { void loadSubscription(); }} onManageBilling={() => { void openPortal(); }}
        onApplied={refreshBasicPlan}
        management={view.edition === "basic" && (view.hasStripeSubscription || view.hasNativeSubscription) ? management : undefined} />
      <section className={`${styles.planCard} ${styles.standardCard}`}>
        <header className={styles.planHeader}>
          <div><span className={styles.planEyebrow}>{i18nT("subscription_standard_eyebrow")}</span><h2>iNrCy Standard</h2></div>
          {view.edition === "standard" ? <span className={styles.currentBadge}>{i18nT(view.status === "trialing" && view.hasStripeSubscription ? "subscription_selected_plan" : "subscription_current_plan")}</span> : null}
        </header>
        <p className={styles.planDescription}><strong>{i18nT("subscription_standard_benefit")}</strong><span>{i18nT("subscription_standard_pitch")}</span></p>
        <SubscriptionPlanFeatures edition="standard" monthlyCredits={view.edition === "standard" ? currentAllowance?.credits ?? null : undefined} unlimited={view.edition === "standard" && currentAllowance?.unlimited === true} />
        <footer className={styles.planFooter}>
          {priceDetails("Standard")}
          {currentStandardWithoutBilling ? <p className={styles.accessNotice}>{i18nT("subscription_access_unchanged")}</p> : null}
          {view.canStartCheckout ? <>
            <button type="button" className={styles.standardCta} onClick={() => startCheckout("Standard")} disabled={busyAction !== null || !storePricesReady}>{busyAction === "checkout" ? i18nT("ouverture_du_paiement_147e6d80") : i18nT("standard_subscribe_price", { price: billingCycles.Standard === "yearly" ? standardYearlyLabel : standardMonthlyLabel })} <span aria-hidden="true">→</span></button>
            {view.status === "trialing" ? <p className={styles.finePrint}>{i18nT("pendant_l_essai_aucun_debit_avant_c17dea44")}</p> : null}
          </> : canPreviewPlanChange("Standard") ? renderPlanChange("Standard")
          : view.needsBillingRecovery && view.edition === "standard" ? <button type="button" className={styles.standardCta} onClick={openPortal} disabled={busyAction !== null}>{i18nT("regulariser_mon_paiement_00ae072e")}</button>
          : view.edition === "standard" && view.hasNativeSubscription && selectedCycleDiffers("Standard") ? <button type="button" className={styles.standardCta} onClick={openPortal} disabled={busyAction !== null}>{i18nT("premium_native_change_button")}</button>
          : view.edition === "premium" ? <p className={styles.includedNotice}>{i18nT("subscription_included_premium")}</p> : null}
          {isNativeBillingPlatform && storePriceError ? <p className={styles.finePrint} style={{ color: "#ffe1e8" }}>{storePriceError}</p> : null}
          {view.edition === "standard" && (view.hasStripeSubscription || view.hasNativeSubscription) ? <SubscriptionDetails title={i18nT("gerer_ma_facturation_dc5027ac")} assistantBilling>{management}</SubscriptionDetails> : null}
        </footer>
      </section>

      <section className={`${styles.planCard} ${styles.premiumCard}`}>
        <header className={styles.planHeader}>
          <div><span className={styles.planEyebrow}>{i18nT("subscription_premium_eyebrow")}</span><h2>iNrCy Premium</h2></div>
          {view.edition === "premium" ? <span className={styles.currentBadge}>{i18nT(view.status === "trialing" && view.hasStripeSubscription ? "subscription_selected_plan" : "subscription_current_plan")}</span> : null}
        </header>
        <p className={styles.planDescription}><strong>{i18nT("subscription_premium_benefit")}</strong><span className={styles.standardIncluded}>{i18nT("subscription_standard_plus")}</span></p>
        <SubscriptionPlanFeatures edition="premium" monthlyCredits={view.edition === "premium" ? currentAllowance?.credits ?? null : undefined} unlimited={view.edition === "premium" && currentAllowance?.unlimited === true} />
        <footer className={styles.planFooter}>
          {priceDetails("Premium")}
          {view.canStartPremiumCheckout ? <>
            <button type="button" className={styles.premiumCta} onClick={(event) => {
              if (view.status === "trialing" && clientBillingPlatform === "web") openPremiumActivationChoice(event);
              else void startCheckout("Premium");
            }} disabled={busyAction !== null || !premiumStorePricesReady}>{busyAction === "checkout" ? i18nT("ouverture_du_paiement_147e6d80") : i18nT("subscription_subscribe_premium")} <span aria-hidden="true">→</span></button>
            {view.status === "trialing" ? <p className={styles.finePrint}>{i18nT("premium_activation_choice_hint")}</p> : null}
            {isNativeBillingPlatform && premiumStorePriceError ? <p className={styles.finePrint} style={{ color: "#ffe1e8" }}>{premiumStorePriceError}</p> : null}
          </> : canPreviewPlanChange("Premium") ? renderPlanChange("Premium")
          : view.status === "trialing" && view.hasStripeSubscription && view.edition === "premium" && clientBillingPlatform === "web"
            ? renderPlanChange("Premium", true)
          : view.hasNativeSubscription && (view.edition !== "premium" || selectedCycleDiffers("Premium")) ? <button type="button" className={styles.premiumCta} onClick={openPortal} disabled={busyAction !== null}>{i18nT("premium_native_change_button")}</button>
          : view.needsBillingRecovery && view.edition === "premium" ? <button type="button" className={styles.premiumCta} onClick={openPortal} disabled={busyAction !== null}>{i18nT("regulariser_mon_paiement_00ae072e")}</button>
          : view.edition === "premium" ? null
          : <button type="button" className={styles.quoteRefresh} onClick={onOpenContact}>{i18nT("premium_contact_change_button")}</button>}
          {view.edition === "premium" && (view.hasStripeSubscription || view.hasNativeSubscription) ? <SubscriptionDetails title={i18nT("gerer_ma_facturation_dc5027ac")} assistantBilling>{management}</SubscriptionDetails> : null}
        </footer>
      </section>
    </div>
    <p className={styles.quotaNote}>{i18nT("subscription_quota_note")}{clientBillingPlatform === "web" && premiumOffer.taxBehavior === "exclusive" ? ` ${i18nT("standard_taxes_checkout")}` : ""}</p>
  </SubscriptionWorkspace>{premiumActivationOpen && typeof document !== "undefined" ? createPortal(
    <div className={styles.premiumActivationOverlay} onMouseDown={(event) => {
      if (event.target === event.currentTarget) closePremiumActivationChoice();
    }}>
      <section className={styles.premiumActivationDialog} role="dialog" aria-modal="true" aria-labelledby={premiumActivationTitleId}
        onKeyDown={(event) => {
          if (event.key === "Escape") closePremiumActivationChoice();
          if (event.key !== "Tab") return;
          const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not([disabled])"));
          const first = buttons[0];
          const last = buttons[buttons.length - 1];
          if ((event.shiftKey && document.activeElement === first) || (!event.shiftKey && document.activeElement === last)) {
            event.preventDefault();
            (event.shiftKey ? last : first)?.focus();
          }
        }}>
        <div className={styles.premiumActivationHeader}>
          <div><span>iNrCy Premium</span><h2 id={premiumActivationTitleId}>{i18nT("premium_activation_choice_title")}</h2></div>
          <button type="button" className={styles.premiumActivationClose} onClick={closePremiumActivationChoice} aria-label={i18nT("premium_activation_close")}>×</button>
        </div>
        <p className={styles.premiumActivationIntro}>{i18nT("premium_activation_choice_intro", { date: view.trialEndLabel || "—" })}</p>
        <p className={styles.premiumActivationPrice}>{billingCycles.Premium === "yearly" ? premiumYearlyLabel : premiumMonthlyLabel}</p>
        <div className={styles.premiumActivationOptions}>
          <button ref={premiumActivationFirstChoice} type="button" className={styles.premiumActivationOption} onClick={() => selectPremiumActivation("now")}>
            <strong>{i18nT("premium_activation_now_title")}</strong>
            <span>{i18nT("premium_activation_now_description")}</span>
          </button>
          <button type="button" className={styles.premiumActivationOption} onClick={() => selectPremiumActivation("trial_end")}>
            <strong>{i18nT("premium_activation_later_title")}</strong>
            <span>{i18nT("premium_activation_later_description", { date: view.trialEndLabel || "—" })}</span>
          </button>
        </div>
        <p className={styles.premiumActivationFootnote}>{i18nT("premium_activation_footnote")}</p>
      </section>
    </div>, document.body) : null}</>;
}
