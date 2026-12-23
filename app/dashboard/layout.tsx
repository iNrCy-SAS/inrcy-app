export const dynamic = "force-dynamic";
export const revalidate = 0;

import React from "react";
import { unstable_noStore as noStore } from "next/cache";
import { headers } from "next/headers";
import { getLocale } from "next-intl/server";
import styles from "./dashboard.module.css";
import { redirect } from "next/navigation";
import { createSupabaseServer } from "@/lib/supabaseServer";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { hasAccountAccountingAccess } from "@/lib/accountingAccess";
import { hasLegacyXChannelAccess } from "@/lib/xChannelAccess";
import { hasPremiumSocialAccess, hasSnapchatAccess } from "@/lib/premiumSocialAccess";
import { getApprovedAccountSubscription } from "@/lib/accountBillingSubscriptionServer";
import { getMaintenanceState, isAdminUser } from "@/lib/maintenance";
import ProfileRealtimeBridge from "./_components/ProfileRealtimeBridge";
import LastActiveTracker from "./_components/LastActiveTracker";
import { ensureProfileRow } from "@/lib/ensureProfileRow";
import { resolveInrcyAccountScopeForUser } from "@/lib/multicompte/server";
import ActiveAccountTabSync from "./_components/ActiveAccountTabSync";
import ResponsiveBottomNav from "./_components/ResponsiveBottomNav";
import DashboardScrollMemory from "./_components/DashboardScrollMemory";
import DashboardClipboard from "./_components/DashboardClipboard";
import DashboardUnsavedNavigationProvider from "./_components/DashboardUnsavedNavigationProvider";
import DashboardPullToRefresh from "./_components/DashboardPullToRefresh";
import SentryUserContext from "./_components/SentryUserContext";
import ClientAuthSessionGuard from "./_components/ClientAuthSessionGuard";
import DashboardToolWarmup from "./_components/DashboardToolWarmup";
import { DashboardCompletionBypassProvider } from "./_components/DashboardCompletionBypassProvider";
import { isDashboardCompletionE2EBypassEnabled } from "@/lib/e2eServerFlags";
import DashboardPersistentImageCache from "./_components/DashboardPersistentImageCache";
import DashboardEditionProvider from "./_components/DashboardEditionProvider";
import DashboardViewerAccessProvider from "./_components/DashboardViewerAccessProvider";
import DashboardGeneratorStateProvider from "./_components/DashboardGeneratorStateProvider";
import DashboardAssistantProvider from "./_components/DashboardAssistantProvider";
import TemporaryPasswordWelcomeGate from "./_components/TemporaryPasswordWelcomeGate";
import BasicSignupDashboardGate from "./_components/BasicSignupDashboardGate";
import { getTemporaryPasswordMetadata } from "@/lib/temporaryPasswordPolicy";
import { DIRECT_SIGNUP_ACTIVATION_PATH, directSignupCanDiscover, directSignupNeedsActivation } from "@/lib/directSignupPolicy";
import { ADMIN_USER_IDS, getMyRole, isAdminRole } from "@/lib/roles";
import { isMetaChannelPilotEnabled } from "@/lib/metaChannelRollout";
import { hasFullProductReviewerAccess } from "@/lib/reviewerAccess";
import DashboardIntlProvider from "./_components/DashboardIntlProvider";
import { resolveDashboardEdition, resolveDashboardEditionForRole } from "@/lib/dashboardEdition";
import { CHECKOUT_RETURN_HEADER, blockedCheckoutReturnUrl } from "@/lib/checkoutReturnRouting";
import {
  APP_LOCALE_REQUEST_HEADER,
  normalizeAppLocale,
  tryNormalizeAppLocale,
} from "@/i18n/config";
import { loadAppMessages } from "@/i18n/messages";


type SubscriptionGateRow = {
  stripe_subscription_id?: string | null;
  status?: string | null;
  trial_end_at?: string | null;
  start_date?: string | null;
  app_edition?: string | null;
  plan?: string | null;
};

const TRIAL_DURATION_DAYS = 21;
const DAY_MS = 24 * 60 * 60 * 1000;

function normalizeSubscriptionStatus(value: unknown) {
  return String(value || "").trim().toLowerCase();
}

function parseDateMs(value?: string | null) {
  if (!value) return null;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : null;
}

function isTrialStillValid(subscription?: SubscriptionGateRow | null) {
  if (normalizeSubscriptionStatus(subscription?.status) !== "trialing") return false;

  const trialEndMs = parseDateMs(subscription?.trial_end_at);
  if (trialEndMs !== null) return trialEndMs > Date.now();

  const startMs = parseDateMs(subscription?.start_date);
  if (startMs !== null) return startMs + TRIAL_DURATION_DAYS * DAY_MS > Date.now();

  return false;
}

function hasDashboardAccess(subscription?: SubscriptionGateRow | null) {
  const status = normalizeSubscriptionStatus(subscription?.status);
  return status === "active" || isTrialStillValid(subscription);
}

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  noStore();

  const bypassCompletionChecks = isDashboardCompletionE2EBypassEnabled();

  const supabase = await createSupabaseServer();

  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    redirect("/login");
  }

  const accountScope = await resolveInrcyAccountScopeForUser(supabase, user);
  await ensureProfileRow(user, accountScope.activeUserId).catch(() => null);
  const { role: actorRole, isAdmin: actorIsAdmin } = await getMyRole();
  const actorIsApprovedReviewer = hasFullProductReviewerAccess(actorRole, user.id);
  const actorIsReviewingOwnAccount = actorIsApprovedReviewer && accountScope.activeUserId === user.id;
  let activeAccountIsAdmin = actorIsAdmin && accountScope.activeUserId === user.id;
  let activeAccountIsApprovedReviewer = actorIsReviewingOwnAccount;
  if ((actorIsAdmin || actorIsApprovedReviewer) && accountScope.activeUserId !== user.id) {
    if (ADMIN_USER_IDS.includes(accountScope.activeUserId as (typeof ADMIN_USER_IDS)[number])) {
      activeAccountIsAdmin = true;
    } else {
      const { data: activeAccountProfile, error: activeAccountRoleError } = await supabaseAdmin
        .from("profiles").select("role").eq("user_id", accountScope.activeUserId).maybeSingle();
      activeAccountIsAdmin = !activeAccountRoleError && isAdminRole(activeAccountProfile?.role);
      activeAccountIsApprovedReviewer = !activeAccountRoleError && hasFullProductReviewerAccess(activeAccountProfile?.role, accountScope.activeUserId);
    }
  }
  const viewerIsAdmin = actorIsAdmin && activeAccountIsAdmin;
  const viewerMetaPilotEnabled = isMetaChannelPilotEnabled(actorIsAdmin, actorIsReviewingOwnAccount)
    && isMetaChannelPilotEnabled(activeAccountIsAdmin, activeAccountIsApprovedReviewer);

  // The selected establishment's approved contract takes precedence even when
  // the payer's other subscription is inactive. Private lookup errors fail closed.
  let subscription = await getApprovedAccountSubscription(accountScope.activeUserId, user.id) as SubscriptionGateRow | null;
  if (!subscription) {
    const legacy = await supabaseAdmin
      .from("subscriptions")
      .select("status, trial_end_at, start_date, app_edition, plan, stripe_subscription_id")
      .eq("user_id", user.id)
      .maybeSingle();
    if (legacy.error) throw new Error("ACCOUNT_SUBSCRIPTION_READ_UNAVAILABLE");
    subscription = legacy.data as SubscriptionGateRow | null;
  }

  const paidActionsLocked = accountScope.activeUserId === user.id && directSignupCanDiscover(user.app_metadata, subscription);
  if (!paidActionsLocked && accountScope.activeUserId === user.id && directSignupNeedsActivation(user.app_metadata, subscription)) {
    redirect(DIRECT_SIGNUP_ACTIVATION_PATH);
  }
  if (!paidActionsLocked && !hasDashboardAccess(subscription)) {
    const requestHeaders = await headers();
    redirect(blockedCheckoutReturnUrl(requestHeaders.get(CHECKOUT_RETURN_HEADER) || ""));
  }

  const subscriptionEdition = resolveDashboardEdition({
    edition: subscription?.app_edition,
    plan: subscription?.plan,
    developmentOverride: process.env.INRCY_DEV_DASHBOARD_EDITION,
  });
  const [premiumSocialAccess, legacyXAccess, accountingAccess] = paidActionsLocked ? [false, false, false] : await Promise.all([
    hasPremiumSocialAccess(accountScope.activeUserId, [], user.id),
    hasLegacyXChannelAccess(accountScope.activeUserId),
    hasAccountAccountingAccess(accountScope.activeUserId),
  ]);
  const xChannelAccess = premiumSocialAccess || legacyXAccess;
  const snapchatAccess = premiumSocialAccess && await hasSnapchatAccess(accountScope.activeUserId, user.id);
  const dashboardEdition = resolveDashboardEditionForRole(subscriptionEdition, actorIsReviewingOwnAccount ? actorRole : null, accountScope.activeUserId);
  const { data: languageProfile } = await supabaseAdmin
    .from("business_profiles")
    .select("app_language")
    .eq("user_id", accountScope.activeUserId)
    .maybeSingle();
  const [requestLocale, requestHeaders] = await Promise.all([getLocale(), headers()]);
  const explicitlyRequestedLocale = tryNormalizeAppLocale(
    requestHeaders.get(APP_LOCALE_REQUEST_HEADER),
  );
  const dashboardLocale =
    explicitlyRequestedLocale ||
    tryNormalizeAppLocale(languageProfile?.app_language) ||
    normalizeAppLocale(requestLocale);
  const dashboardMessages = await loadAppMessages(dashboardLocale);
  // Vérifie l'état maintenance
  const maintenance = await getMaintenanceState();

  if (maintenance.enabled) {
    const admin = await isAdminUser(user.id);

    if (!admin) {
      redirect("/maintenance");
    }
  }

  return (
    <div className={`${styles.shell} inrcy-dashboard-shell`}>
      <DashboardIntlProvider locale={dashboardLocale} messages={dashboardMessages}>
      <DashboardEditionProvider edition={dashboardEdition} subscriptionEdition={subscriptionEdition}>
      <DashboardViewerAccessProvider accountingAccess={accountingAccess} premiumSocialAccess={premiumSocialAccess} xChannelAccess={xChannelAccess} snapchatAccess={snapchatAccess} viewerIsAdmin={viewerIsAdmin} viewerMetaPilotEnabled={viewerMetaPilotEnabled} actorUserId={user.id} activeAccountId={accountScope.activeUserId} paidActionsLocked={paidActionsLocked}>
      <DashboardGeneratorStateProvider key={accountScope.activeUserId} accountId={accountScope.activeUserId}>
        <DashboardPersistentImageCache />
        <div className={styles.bg} />
        <div className={styles.noise} />
        <ActiveAccountTabSync />
        <ProfileRealtimeBridge />
        <LastActiveTracker />
        <ClientAuthSessionGuard />
        <DashboardToolWarmup />
        <SentryUserContext userId={user.id} accountId={accountScope.activeUserId} />

        <DashboardCompletionBypassProvider enabled={bypassCompletionChecks}>
          <DashboardUnsavedNavigationProvider>
            <BasicSignupDashboardGate key={`${accountScope.activeUserId}:${paidActionsLocked}`} locked={paidActionsLocked} email={user.email ?? ""}>
            <TemporaryPasswordWelcomeGate actorUserId={user.id} temporaryPasswordWelcomeId={paidActionsLocked ? null : getTemporaryPasswordMetadata(user.app_metadata)?.welcome_id ?? null} email={user.email ?? ""}>
            <DashboardAssistantProvider>
            <DashboardScrollMemory />
            <DashboardClipboard />
            <DashboardPullToRefresh />
            <div className={styles.mobileViewport}>
              {children}
            </div>
            <ResponsiveBottomNav />
            </DashboardAssistantProvider>
            </TemporaryPasswordWelcomeGate>
            </BasicSignupDashboardGate>
          </DashboardUnsavedNavigationProvider>
        </DashboardCompletionBypassProvider>
      </DashboardGeneratorStateProvider>
      </DashboardViewerAccessProvider>
      </DashboardEditionProvider>
      </DashboardIntlProvider>
    </div>
  );
}
