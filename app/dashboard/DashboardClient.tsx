"use client";
import { isChannelReleased } from "@/lib/socialChannelRelease";
import { isPremiumSocialChannel } from "@/lib/premiumSocialTypes";
import { useInrAssistantLocalInterface } from "./_hooks/useInrAssistantLocalInterface";
import { isInrDirectoryEnabled } from "@/lib/inrDirectorySettings";

import { clampDashboardChannelPowerForAccess, computeDashboardChannelPower } from "@/lib/dashboardChannelPower";
import { DASHBOARD_CACHE_KEYS } from "@/lib/dashboardCacheKeys";


import styles from "./dashboard.module.css";
import experienceStyles from "./_components/DashboardExperience.module.css";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState, useCallback, useMemo } from "react";
import { useTranslations } from "next-intl";
import SettingsDrawer from "./SettingsDrawer";
import HelpButton from "./_components/HelpButton";
import DashboardHelpModals from "./_components/DashboardHelpModals";
import DashboardHero from "./_components/DashboardHero";
import DashboardGeneratorHub from "./_components/DashboardGeneratorHub";
import { useDashboardGeneratorPublisher } from "./_components/DashboardGeneratorStateProvider";
import DashboardAccountTabs, { DASHBOARD_ACCOUNT_PANEL_ID, getDashboardAccountTabId, isDashboardAccountPanel } from "./_components/DashboardAccountTabs";
import DashboardBoutiqueTabs, { DASHBOARD_BOUTIQUE_PANEL_ID, getDashboardBoutiqueTabId, isDashboardBoutiquePanel, type DashboardBoutiqueTab } from "./_components/DashboardBoutiqueTabs";
import DrawerHeaderTabs from "./DrawerHeaderTabs";
import DashboardChannelWorkspace from "./_components/DashboardChannelWorkspace";
import GeneratorSettingsModal from "./_components/GeneratorSettingsModal";
import DashboardTopbar from "./_components/DashboardTopbar";
import DashboardGoogleReviewsOverlay from "./_components/DashboardGoogleReviewsOverlay";
import { useDashboardEdition } from "./_components/DashboardEditionProvider";
import { useDashboardUnsavedNavigation } from "./_components/DashboardUnsavedNavigationProvider";
import DashboardChannelsSection from "./_components/DashboardChannelsSection";
import DashboardBoosterModalLayer from "./_components/DashboardBoosterModalLayer";
import DashboardSettingsDrawerContent from "./_components/DashboardSettingsDrawerContent";
import { useDrawerMutationGuard } from "./_hooks/useDrawerMutationGuard";
import { useUnsavedExitGuard } from "./_hooks/useUnsavedExitGuard";
import { useInrAssistantRefresh } from "./_hooks/useInrAssistantRefresh";
import { useDashboardNotifications } from "./_hooks/useDashboardNotifications";
import { useReferralForm } from "./_hooks/useReferralForm";
import { useDashboardPanelRouting, type DashboardPanelName } from "./_hooks/useDashboardPanelRouting";
import { useDashboardCompletionChecks } from "./_hooks/useDashboardCompletionChecks";
import { useDashboardMenus } from "./_hooks/useDashboardMenus";
import { useDashboardI18n } from "./_hooks/useDashboardI18n";
import { useDashboardPreparationScores } from "./_hooks/useDashboardPreparationScores";
import { useFacebookChannel } from "./_hooks/channels/useFacebookChannel";
import { useDashboardViewerAccess } from "./_components/DashboardViewerAccessProvider";
import type { PremiumSocialChange, PremiumSocialState } from "./_components/PremiumSocialSettings";
import { useThreadsChannel } from "./_hooks/channels/useThreadsChannel";
import { useInstagramChannel } from "./_hooks/channels/useInstagramChannel";
import { useLinkedinChannel } from "./_hooks/channels/useLinkedinChannel";
import { useGoogleBusinessChannel } from "./_hooks/channels/useGoogleBusinessChannel";
import { useSiteWebChannel } from "./_hooks/channels/useSiteWebChannel";
import { useTiktokChannel } from "./_hooks/channels/useTiktokChannel";

// ✅ IMPORTANT : même client que ta page login
import { createClient } from "@/lib/supabaseClient";
import { beginBrowserSignOut, cancelBrowserSignOut } from "@/lib/browserSignOutState";
import {
  getActiveBrowserUserId,
  purgeAllBrowserAccountCaches,
  readAccountCacheValue,
  resolveActiveBrowserUserId,
  setActiveBrowserUserId,
  writeAccountCacheValue,
} from "@/lib/browserAccountCache";
import { expectedUiSnapshotDate, getLastChannelSyncAt, getOverviewSnapshotDate, hasFreshLocalGeneratorSnapshot, markChannelsSynced, mergeChannelBlockIntoCachedSnapshots, mergeGeneratorChannelBlockIntoCachedKpis, syncGeneratorOpportunitiesFromStatsSummary, readCachedChannelBlocks, readCachedChannelSyncAt, readCachedGeneratorChannelSyncAt, readCachedOppTotal, readGeneratorCache, readInrStatsPeriodSyncAt, statsCubeSessionKey, statsSummarySessionKey, type StatsWarmPeriod, writeUiCacheValue } from "./dashboard.client-cache";
import { markDailyStatsRefreshBootstrapChecked, markServerCacheSyncChecked, runDailyStatsRefreshBootstrap, wasDailyStatsRefreshBootstrapCheckedRecently, wasServerCacheSyncCheckedRecently, type DailyStatsRefreshBootstrapResponse } from "@/lib/dailyStatsRefreshClient";
import { buildBubbleAccessMap, isBubbleEnabled, type AppBubbleAccessMap } from "@/lib/bubbleAccess";
import { computeInertiaSnapshot } from "@/lib/loyalty/inertia";
import { PROFILE_VERSION_EVENT, type ProfileVersionChangeDetail } from "@/lib/profileVersioning";
import { resolveProfileLogoUrl } from "@/lib/profileLogo";
import { PUBLIC_PROFILE_DATA_SAVED_EVENT } from "@/lib/publicProfileRefreshClient";
import { getDrawerTitle, isDrawerPanel } from "./dashboard.utils";
import { inferChannelsFromSearchParams } from "./dashboard.shared";
import { normalizeDashboardConnectionPatch, projectDashboardConnectionCachePatch, projectDashboardConnectionBlock } from "./dashboard.connection-projection";
import { startDashboardChannelRealtime } from "./dashboard.channel-realtime";
import type { ActusFont, GoogleProduct, GoogleSource} from "./dashboard.types";
import { normalizeActusAccent, normalizeActusDesign, normalizeActusLayout, normalizeActusTheme } from "./dashboard.types";
import { DASHBOARD_CHANNEL_KEYS, type DashboardChannelKey } from "@/lib/dashboardChannels";
import { buildFluxBubbleItems } from "./dashboard.flux-bubbles";
import { normalizeNativeChannelStates, type NativeChannelSnapshot } from "./_components/native-channel-state";
import type { NativeChannelStates } from "@/lib/nativeChannelActivation";
import { collapseDashboardWebsiteChannels, isChannelConnectionEstablished, isChannelCounted } from "./_components/dashboard-channel-presentation";
import {
  getDashboardChannelPowerSetup,
  type DashboardSetupChannelKey,
} from "./dashboard.channel-setup";
import {
  isChannelSettingsPanel,
} from "./channel-settings";
import { createInrBadgePublicUrl, type InrBadgeProfileSummary } from "@/lib/inrBadge";
import { buildDashboardPanelProps } from "./dashboard.panel-props";
import { createEmptyChannelBlock, createEmptyChannelBlocks, type InrstatsChannelBlock, type InrstatsChannelBlocksByChannel } from "@/lib/inrstats/channelBlocks";
import type { ConnectionDisplayStatus } from "@/lib/connectionVersions";
import { reportHandledClientError } from "@/lib/clientExpectedErrors";
import { fetchSharedDashboardRefreshJson } from "@/lib/dashboardRefreshOrchestrator";
import {
  buildOfficialDashboardChannelState,
  readDashboardStaticSitePresence,
  projectDashboardStaticSitePresence,
  type DashboardStaticSitePresence,
  createLatestChannelResponseGate,
  hasCompleteOfficialDashboardChannelState,
  mergeDashboardHydrationState,
  resolveLinkedinPublicUrl,
} from "@/lib/dashboardChannelSync";
import {
  STANDARD_BONUS_CHANNEL_KEYS,
  STANDARD_PUBLICATION_CHANNEL_KEYS,
  isDashboardDestinationAllowedForEdition,
  isStandardDashboardEdition,
  hasAgentAutomationAccess,
} from "@/lib/dashboardEdition";
import { DASHBOARD_TOP_ANCHOR_ID } from "./dashboard.scroll";

import {
  AUTO_DAILY_REFRESH_DEDUP_MS,
  CHANNEL_REFRESH_DEDUP_MS,
  FORCED_SERVER_CACHE_CHECK_DEDUP_MS,
  GENERATOR_ACTIVE_CACHE_KEY,
  GENERATOR_POWER_CACHE_KEY,
  GENERATOR_POWER_SETTLE_MS,
  SITE_BUBBLE_PROGRESS_CACHE_KEY,
  createUnverifiedBubbleAccessMap,
  getRuntimeInrSearchOrigin,
  isConnectionStatus,

  mergeCachedDashboardChannelState,
  readCachedBubbleAccessMap,
  readCachedDashboardBoolean,
  readCachedDashboardChannelState,
  readCachedDashboardString,
  readCachedGeneratorIsActive,
  readCachedGeneratorPowerPercent,
  readCachedGeneratorPowerSnapshot,
  readCachedInrBadgeProfile,
  readCachedMailAccountsConnectedCount,
  readCachedSiteBubbleProgress,

  sanitizeCachedInrBadgeProfile,
  sanitizeGeneratorPowerSnapshot,
  sanitizeMailAccountsConnectedCount,
  writeCachedBubbleAccessMap,
  writeCachedDashboardChannelState,
  writeCachedGeneratorPowerSnapshot,
  type ChannelRefreshOptions,
  type ChannelStatsRefreshResult,
  type GeneratorChannelRefreshResult,
  type GeneratorPowerSnapshot,
  type SiteBubbleProgress,
  type SiteBubbleProgressCache,
} from "./dashboard.bootstrap-cache";

const useBrowserLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

const STANDARD_DASHBOARD_BUBBLE_KEYS = new Set<string>([
  ...STANDARD_PUBLICATION_CHANNEL_KEYS,
  ...STANDARD_BONUS_CHANNEL_KEYS,
  "mails",
  "bluesky",
  "x",
  "snapchat",
]);

type XDashboardConnection = {
  connected: boolean;
  requiresUpdate: boolean;
  connectionStatus: ConnectionDisplayStatus;
  username: string;
  displayName: string;
  profileUrl: string;
};

function normalizeXDashboardConnection(value: unknown): XDashboardConnection {
  const source = value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
  const requiresUpdate = Boolean(
    source.requiresUpdate ||
    source.expired ||
    source.connection_status === "needs_update" ||
    source.connectionStatus === "needs_update",
  );
  const connected = Boolean(source.connected ?? source.accountConnected) && !requiresUpdate;
  const username = String(source.username || "").trim().replace(/^@/, "");
  return {
    connected,
    requiresUpdate,
    connectionStatus: requiresUpdate ? "needs_update" : connected ? "connected" : "disconnected",
    username,
    displayName: String(source.display_name || source.displayName || "").trim(),
    profileUrl: String(source.profile_url || source.profileUrl || "").trim() ||
      (username ? `https://x.com/${encodeURIComponent(username)}` : ""),
  };
}

type DashboardClientProps = {
  siteAdminPilotIdentity?: { actorId: string; accountId: string } | null;
  isAdmin?: boolean;
  initialOfficialChannelStates?: unknown;
  initialOfficialChannelStatesUserId?: string | null;
};


export default function DashboardClient({
  isAdmin = false,
  siteAdminPilotIdentity = null,
  initialOfficialChannelStates = null,
  initialOfficialChannelStatesUserId = null,
}: DashboardClientProps) {
  const { metaPilotEnabled, premiumSocialAccess, xChannelAccess, snapchatAccess: snapchatGrant, activeAccountId, actorUserId, accountingAccess } = useDashboardViewerAccess();
  const snapchatAccess = premiumSocialAccess && isChannelReleased("snapchat", snapchatGrant);
  const publishGeneratorState = useDashboardGeneratorPublisher();
  const i18nT = useTranslations("shell");


  const notifyStatsRefresh = useCallback((at?: number, channels?: readonly DashboardChannelKey[]) => {
    if (typeof window === "undefined") return;
    const syncAt = Number.isFinite(Number(at)) ? Number(at) : Date.now();
    const normalizedChannels = Array.isArray(channels)
      ? Array.from(new Set(channels.filter((channel): channel is DashboardChannelKey => typeof channel === "string" && channel.length > 0)))
      : [];

    if (normalizedChannels.length) {
      markChannelsSynced(normalizedChannels, syncAt);
      for (const channel of normalizedChannels) {
        window.dispatchEvent(new CustomEvent("inrcy:channel-updated", { detail: { channel, at: syncAt } }));
      }
    } else {
      try {
        writeUiCacheValue(DASHBOARD_CACHE_KEYS.lastChannelSync, String(syncAt));
      } catch {
        // ignore
      }
    }

    window.dispatchEvent(new CustomEvent("inrcy:channels-updated", { detail: { at: syncAt, channels: normalizedChannels.length ? normalizedChannels : undefined } }));
  }, []);
  const settingsDrawerT = useTranslations("dashboard.settingsDrawer");
  const channelBubbleT = useTranslations("dashboard.channelBubble");
  const initialBrowserCacheAccountId = initialOfficialChannelStatesUserId ?? getActiveBrowserUserId();
  const [initialServerOfficialDashboardState] = useState(() => (
    buildOfficialDashboardChannelState(initialOfficialChannelStates, xChannelAccess, snapchatAccess)
  ));
  const [siteWebStaticPresence, setSiteWebStaticPresence] = useState<DashboardStaticSitePresence | null>(() =>
    projectDashboardStaticSitePresence(initialOfficialChannelStates, initialOfficialChannelStatesUserId));
  const [initialDashboardChannelState] = useState<Record<string, any> | null>(() => {
    // The server scope is authoritative on a hard refresh/OAuth return. Reading
    // that exact account cache avoids a first 0% paint while the browser cookie
    // and the active-account event are still catching up.
    const cached = readCachedDashboardChannelState(initialBrowserCacheAccountId);
    return mergeDashboardHydrationState(cached, initialServerOfficialDashboardState);
  });
  const [helpGeneratorOpen, setHelpGeneratorOpen] = useState(false);
  const [generatorSettingsOpen, setGeneratorSettingsOpen] = useState(false);
  const [helpCanauxOpen, setHelpCanauxOpen] = useState(false);

  const [helpSiteWebOpen, setHelpSiteWebOpen] = useState(false);
  const [helpInertieOpen, setHelpInertieOpen] = useState(false);
  const [helpInstagramOpen, setHelpInstagramOpen] = useState(false);
  const [helpFacebookOpen, setHelpFacebookOpen] = useState(false);
  const [channelConnectionsOpen, setChannelConnectionsOpen] = useState(false);
  const channelConnectionsOpenedFromRouteRef = useRef(false);
  const [dashboardBoosterModal, setDashboardBoosterModal] = useState<null | "publish" | "stats">(null);
  const [boosterPublishSession, setBoosterPublishSession] = useState(0);
  const [siteConnectionsReady, setSiteConnectionsReady] = useState(false);
  const [officialChannelStatesReady, setOfficialChannelStatesReady] = useState(() => (
    hasCompleteOfficialDashboardChannelState(initialDashboardChannelState)
  ));
  const [bubbleAccessReady, setBubbleAccessReady] = useState(false);

  const [mailAccountsConnectedCount, setMailAccountsConnectedCount] = useState(() => (
    Object.prototype.hasOwnProperty.call(initialDashboardChannelState ?? {}, "mailAccountsConnectedCount")
      ? sanitizeMailAccountsConnectedCount(initialDashboardChannelState?.mailAccountsConnectedCount)
      : readCachedMailAccountsConnectedCount() ?? 0
  ));
  const [mailAccountsRequireUpdate, setMailAccountsRequireUpdate] = useState(() => (
    typeof initialDashboardChannelState?.mailAccountsRequireUpdate === "boolean"
      ? initialDashboardChannelState.mailAccountsRequireUpdate
      : readCachedDashboardBoolean("mailAccountsRequireUpdate")
  ));
  const [youtubeShortsConnected, setYoutubeShortsConnected] = useState(() => (
    typeof initialDashboardChannelState?.youtubeShortsConnected === "boolean"
      ? initialDashboardChannelState.youtubeShortsConnected
      : readCachedDashboardBoolean("youtubeShortsConnected")
  ));
  const [youtubeShortsRequiresUpdate, setYoutubeShortsRequiresUpdate] = useState(() => (
    typeof initialDashboardChannelState?.youtubeShortsRequiresUpdate === "boolean"
      ? initialDashboardChannelState.youtubeShortsRequiresUpdate
      : readCachedDashboardBoolean("youtubeShortsRequiresUpdate")
  ));
  const [youtubeShortsUrl, setYoutubeShortsUrl] = useState(() => (
    typeof initialDashboardChannelState?.youtubeShortsUrl === "string"
      ? initialDashboardChannelState.youtubeShortsUrl
      : readCachedDashboardString("youtubeShortsUrl")
  ));
  const [pinterestConnected, setPinterestConnected] = useState(() => (
    typeof initialDashboardChannelState?.pinterestConnected === "boolean"
      ? initialDashboardChannelState.pinterestConnected
      : readCachedDashboardBoolean("pinterestConnected")
  ));
  const [pinterestRequiresUpdate, setPinterestRequiresUpdate] = useState(() => (
    typeof initialDashboardChannelState?.pinterestRequiresUpdate === "boolean"
      ? initialDashboardChannelState.pinterestRequiresUpdate
      : readCachedDashboardBoolean("pinterestRequiresUpdate")
  ));
  const [pinterestPublicUrl, setPinterestUrl] = useState(() => (
    typeof initialDashboardChannelState?.pinterestUrl === "string"
      ? initialDashboardChannelState.pinterestUrl
      : readCachedDashboardString("pinterestUrl")
  ));
  const [pinterestLiveProfile, setPinterestLiveProfile] = useState<{ accountId: string; url: string } | null>(null);
  const pinterestUrl = pinterestPublicUrl || (
    pinterestConnected && !pinterestRequiresUpdate && pinterestLiveProfile?.accountId === activeAccountId
      ? pinterestLiveProfile.url
      : ""
  );
  const [storedXConnected, setXConnected] = useState(() => initialDashboardChannelState?.xConnected === true);
  const [storedXRequiresUpdate, setXRequiresUpdate] = useState(() => initialDashboardChannelState?.xRequiresUpdate === true);
  const [storedXConnectionStatus, setXConnectionStatus] = useState<ConnectionDisplayStatus>(() => (
    isConnectionStatus(initialDashboardChannelState?.xConnectionStatus)
      ? initialDashboardChannelState.xConnectionStatus
      : initialDashboardChannelState?.xConnected
        ? "connected"
        : "disconnected"
  ));
  const [storedXProfileUrl, setXProfileUrl] = useState(() => String(initialDashboardChannelState?.xProfileUrl || initialDashboardChannelState?.xUrl || ""));
  // Appliquer les droits serveur dès le rendu, même si ce compte avait connecté X auparavant.
  const xConnected = xChannelAccess && storedXConnected;
  const xRequiresUpdate = xChannelAccess && storedXRequiresUpdate;
  const xConnectionStatus = xChannelAccess ? storedXConnectionStatus : "disconnected";
  const xProfileUrl = xChannelAccess ? storedXProfileUrl : "";
  const [tiktokRequiresUpdate, setTiktokRequiresUpdate] = useState(() => (
    typeof initialDashboardChannelState?.tiktokRequiresUpdate === "boolean"
      ? initialDashboardChannelState.tiktokRequiresUpdate
      : readCachedDashboardBoolean("tiktokRequiresUpdate")
  ));
  const [inrSearchConnected, setInrSearchConnected] = useState<boolean | null>(() => (
    typeof initialDashboardChannelState?.inrSearchConnected === "boolean"
      ? initialDashboardChannelState.inrSearchConnected
      : null
  ));
  const [inrSearchUrl, setInrSearchUrl] = useState(() => (
    typeof initialDashboardChannelState?.inrSearchUrl === "string"
      ? initialDashboardChannelState.inrSearchUrl
      : ""
  ));
  const [inrSearchDirectoryEnabled, setInrSearchDirectoryEnabled] = useState<boolean | null>(() => (
    typeof initialDashboardChannelState?.inrSearchDirectoryEnabled === "boolean"
      ? initialDashboardChannelState.inrSearchDirectoryEnabled
      : null
  ));
  const [inrBadgeProfile, setInrBadgeProfile] = useState<InrBadgeProfileSummary>(() => readCachedInrBadgeProfile());
  const [nativeChannelStates, setNativeChannelStates] = useState<NativeChannelStates | null>(() => normalizeNativeChannelStates(initialDashboardChannelState?.nativeChannels));
  const [storedGeneratorPower, setDisplayedGeneratorPower] = useState<number | null>(
    () => readCachedGeneratorPowerPercent(initialBrowserCacheAccountId)
      ?? readCachedGeneratorPowerSnapshot(initialBrowserCacheAccountId)?.power
      ?? null,
  );
  const [displayedGeneratorPowerSnapshot, setDisplayedGeneratorPowerSnapshot] = useState<GeneratorPowerSnapshot | null>(
    () => readCachedGeneratorPowerSnapshot(initialBrowserCacheAccountId),
  );
  const displayedGeneratorPowerAccountIdRef = useRef<string | null>(initialBrowserCacheAccountId);
  const [generatorPowerRevalidating, setGeneratorPowerRevalidating] = useState(false);
  const [displayedGeneratorIsActive, setDisplayedGeneratorIsActive] = useState<boolean | null>(() => readCachedGeneratorIsActive());
  const [displayedSiteBubbleProgress, setDisplayedSiteBubbleProgress] = useState<SiteBubbleProgressCache>(() => readCachedSiteBubbleProgress());
  const router = useRouter();
  const searchParams = useSearchParams();
  const dashboardEdition = useDashboardEdition();
  const isStandardEdition = isStandardDashboardEdition(dashboardEdition);
  const { requestNavigation } = useDashboardUnsavedNavigation();
  const dashboardCopy = useDashboardI18n();
  const topbarT = useTranslations("dashboard.topbar");
  const { panel, openPanel: openCurrentPanel, closePanel, goToModule } = useDashboardPanelRouting();
  const openPanel = useCallback((name: DashboardPanelName) => {
    if (name === "site_web" && siteAdminPilotIdentity
      && siteAdminPilotIdentity.actorId === actorUserId
      && siteAdminPilotIdentity.accountId === activeAccountId) {
      return requestNavigation(() => router.push("/dashboard/sites"));
    }
    return openCurrentPanel(name);
  }, [activeAccountId, actorUserId, openCurrentPanel, requestNavigation, router, siteAdminPilotIdentity]);
  useInrAssistantLocalInterface('inertia_help', { open: helpInertieOpen, panel }, {
    open: { invoke: () => { if (panel !== 'inertie' && !helpInertieOpen) throw new Error('Inertia help unavailable'); setHelpInertieOpen(true); }, matches: value => Boolean(value && typeof value === 'object' && 'open' in value && value.open === true) },
    close: { invoke: () => setHelpInertieOpen(false), matches: value => Boolean(value && typeof value === 'object' && 'open' in value && value.open === false) },
  }, panel === 'inertie' || helpInertieOpen);
  const {
    accountId: completionAccountId,
    profileIncomplete,
    activityIncomplete,
    profileCheckReady,
  } = useDashboardCompletionChecks();
  const { dnaScore, aiScore, personalizationScore, scoresKnown } = useDashboardPreparationScores({
    accountId: completionAccountId ?? initialOfficialChannelStatesUserId,
    edition: dashboardEdition,
  });
  const [settingsDrawerHasUnsavedChanges, setSettingsDrawerHasUnsavedChanges] = useState(false);
  const [boutiqueView, setBoutiqueView] = useState<"products" | "orders">("products");
  const settingsDrawerTabSwitchRef = useRef(false);
  const settingsDrawerGuardActive = panel === "preferences" || panel === "documents" || panel === "compte" || panel === "parrainage";
  const settingsDrawerRequiresExplicitClose = settingsDrawerGuardActive;

  useEffect(() => {
    setSettingsDrawerHasUnsavedChanges(false);
    if (!isDashboardBoutiquePanel(panel)) setBoutiqueView("products");
  }, [panel]);

  const closeSettingsDrawer = useCallback(async () => {
    closePanel();
  }, [
    closePanel,
  ]);

  const { confirmExit: confirmSettingsDrawerExit } = useUnsavedExitGuard({
    active: settingsDrawerGuardActive,
    shouldBlock: settingsDrawerHasUnsavedChanges,
    onConfirmExit: () => {
      setSettingsDrawerHasUnsavedChanges(false);
      if (!settingsDrawerTabSwitchRef.current) void closeSettingsDrawer();
    },
    eyebrow: settingsDrawerT("settings"),
    title: settingsDrawerT("exitWithoutSavingTitle"),
    message: settingsDrawerT("exitWithoutSavingMessage"),
    confirmLabel: settingsDrawerT("closeWithoutSaving"),
    cancelLabel: settingsDrawerT("continueEditing"),
    variant: "warning",
  });

  const requestCloseSettingsDrawer = useCallback(() => {
    if (!settingsDrawerGuardActive) {
      void closeSettingsDrawer();
      return;
    }
    void confirmSettingsDrawerExit();
  }, [
    closeSettingsDrawer,
    confirmSettingsDrawerExit,
    settingsDrawerGuardActive,
  ]);

  const handleSettingsDrawerUnsavedChange = useCallback((hasUnsavedChanges: boolean) => {
    setSettingsDrawerHasUnsavedChanges(hasUnsavedChanges);
  }, []);

  const selectSettingsTab = useCallback(async (nextPanel: DashboardPanelName) => {
    if (settingsDrawerTabSwitchRef.current) return false;
    if (nextPanel === panel) return true;
    settingsDrawerTabSwitchRef.current = true;
    try {
      return await openPanel(nextPanel);
    } finally {
      settingsDrawerTabSwitchRef.current = false;
    }
  }, [openPanel, panel]);

  const selectBoutiqueTab = useCallback(async (tab: DashboardBoutiqueTab) => {
    const selected = await selectSettingsTab(tab === "inertie" ? "inertie" : "boutique");
    if (selected) setBoutiqueView(tab === "orders" ? "orders" : "products");
  }, [selectSettingsTab]);

  const navigateDashboardCta = useCallback((ctaUrl: string, onApproved?: () => void) => {
    if (!isDashboardDestinationAllowedForEdition(ctaUrl, dashboardEdition, accountingAccess)) return;

    void requestNavigation(() => {
      onApproved?.();
      if (ctaUrl.startsWith("/")) {
        router.push(ctaUrl);
      } else {
        window.location.href = ctaUrl;
      }
    });
  }, [accountingAccess, dashboardEdition, requestNavigation, router]);

  const openBoosterPublish = useCallback((onApproved?: () => void) => {
    void requestNavigation(() => {
      onApproved?.();
      // Only an explicit new publication starts a fresh editor. Draft saves and
      // Studio returns keep their mounted session and their chosen mode.
      setBoosterPublishSession((current) => current + 1);
      // L'URL est aussi l'état partagé avec le bandeau mobile. Sans ce
      // paramètre, l'ouverture locale de la modale laisse le bouton « Publier »
      // actif sur le Dashboard.
      setDashboardBoosterModal("publish");
      router.replace("/dashboard?action=publish", { scroll: false });
    });
  }, [requestNavigation, router]);

  const openUsageGuide = useCallback(() => {
    setHelpGeneratorOpen(true);
  }, []);

  const closeUsageGuide = useCallback(() => {
    setHelpGeneratorOpen(false);
    if (searchParams.get("help") !== "1") return;
    const params = new URLSearchParams(searchParams.toString());
    params.delete("help");
    const query = params.toString();
    router.replace(query ? `/dashboard?${query}` : "/dashboard", { scroll: false });
  }, [router, searchParams]);

  useEffect(() => {
    setHelpGeneratorOpen(searchParams.get("help") === "1");
  }, [searchParams]);

  const closeGeneratorSettings = useCallback(() => {
    setGeneratorSettingsOpen(false);
    if (searchParams.get("generator") !== "1") return;
    const params = new URLSearchParams(searchParams.toString());
    params.delete("generator");
    const query = params.toString();
    router.replace(query ? `/dashboard?${query}` : "/dashboard", { scroll: false });
  }, [router, searchParams]);

  const generatorRequested = searchParams.get("generator") === "1";
  const generatorOpenedFromRoute = useRef(false);
  useEffect(() => {
    if (!generatorRequested) {
      if (generatorOpenedFromRoute.current) setGeneratorSettingsOpen(false);
      generatorOpenedFromRoute.current = false;
      return;
    }
    void requestNavigation(() => {
      generatorOpenedFromRoute.current = true;
      setGeneratorSettingsOpen(true);
    });
  }, [generatorRequested, requestNavigation]);

  const openBoosterStats = useCallback(() => {
    setDashboardBoosterModal("stats");
  }, []);

  const openStatsModule = useCallback(() => {
    void requestNavigation(() => {
      router.push("/dashboard/stats");

      window.setTimeout(() => {
        if (window.location.pathname !== "/dashboard/stats") {
          window.location.assign("/dashboard/stats");
        }
      }, 120);
    });
  }, [requestNavigation, router]);

  useEffect(() => {
    const action = searchParams.get("action");
    const stats = searchParams.get("stats");

    if (action === "channels") {
      channelConnectionsOpenedFromRouteRef.current = true;
      setChannelConnectionsOpen(true);
    } else if (channelConnectionsOpenedFromRouteRef.current) {
      channelConnectionsOpenedFromRouteRef.current = false;
      setChannelConnectionsOpen(false);
    }

    if (action === "publish") {
      setDashboardBoosterModal("publish");
    } else if (stats === "1") {
      setDashboardBoosterModal("stats");
    } else {
      setDashboardBoosterModal(null);
    }
  }, [searchParams]);

  const closeChannelConnections = useCallback(() => {
    channelConnectionsOpenedFromRouteRef.current = false;
    setChannelConnectionsOpen(false);
    if (isChannelSettingsPanel(panel)) { closePanel(); return; }
    if (searchParams.get("action") === "channels") {
      router.replace("/dashboard", { scroll: false });
    }
  }, [closePanel, panel, router, searchParams]);

  // Orientation: gérée globalement via <OrientationGuard />

  // ✅ Déconnexion Supabase + retour /login
  const handleLogout = async () => {
    const supabase = createClient();
    beginBrowserSignOut();
    setActiveBrowserUserId(null);
    const { error } = await (supabase.auth.signOut as any)({ scope: "local" }).catch(() => ({ error: null as { message?: string } | null }));
    if (error) {
      cancelBrowserSignOut();
      console.error("Erreur déconnexion:", error.message);
      return;
    }
    window.location.replace("/login");
  };

  const {
    notifications,
    notificationsLoading,
    notificationsError,
    unreadNotificationsCount,
    refreshNotifications,
    markNotificationRead,
    markAllNotificationsRead,
    deleteNotification,
  } = useDashboardNotifications();
  const kpisRequestSeqRef = useRef(0);
  const siteConfigRequestSeqRef = useRef(0);
  const officialChannelStatesRequestSeqRef = useRef(0);
  const inrSearchStatusRevisionRef = useRef(0);
  const confirmedChannelStateRef = useRef(initialServerOfficialDashboardState);
  const confirmedChannelAccountRef = useRef(initialBrowserCacheAccountId);
  // A server bootstrap is canonical immediately. A cached snapshot is only a
  // display continuity layer and must still be revalidated in the background.
  const canonicalChannelStatesReadyRef = useRef(Boolean(initialServerOfficialDashboardState));
  const inrSearchSettingsRequestRef = useRef<Promise<void> | null>(null);
  const activeUserIdRef = useRef<string | null>(null);
  const latestApplyBootstrapRefreshRef = useRef<((bootstrap: DailyStatsRefreshBootstrapResponse) => { syncAt: number; bootstrapSnapshotDate: string | null }) | null>(null);
  const latestSyncFromServerCacheIfNeededRef = useRef<((force?: boolean) => Promise<void>) | null>(null);
  const latestFallbackToServerSyncThenGlobalRef = useRef<(() => Promise<void>) | null>(null);
  const latestTriggerChannelsRefreshRef = useRef<((channelsInput: DashboardChannelKey[]) => Promise<void>) | null>(null);
  const initialGeneratorRefreshDoneRef = useRef(false);
  const lastAutoDailyRefreshAtRef = useRef(0);
  const dashboardChannelCacheLastWriteRef = useRef("");
  const [kpisLoading, setKpisLoading] = useState(false);
  const [dailyBootReady, setDailyBootReady] = useState(false);
  const [kpis, setKpis] = useState<null | {
    leads: { today: number; week: number; month: number };
    estimatedValue: number;
  }>(null);
  const [oppTotal, setOppTotal] = useState<number | null>(null);
  const [channelBlocks, setChannelBlocks] = useState<InrstatsChannelBlocksByChannel | null>(() => readCachedChannelBlocks());
  const channelBlocksRef = useRef<InrstatsChannelBlocksByChannel | null>(channelBlocks);

  useEffect(() => {
    channelBlocksRef.current = channelBlocks;
  }, [channelBlocks]);
  const { runDrawerMutation, isDrawerMutationPending } = useDrawerMutationGuard();

  useBrowserLayoutEffect(() => {
    try {
      const cached = readGeneratorCache();
      const payload = cached?.payload;
      if (payload?.leads) {
        setKpis(payload);
        const oppMonth = Number(payload?.details?.opportunities?.month);
        if (Number.isFinite(oppMonth)) {
          setOppTotal(oppMonth);
        }
      }
    } catch {
      // ignore
    }

    const cachedOppTotal = readCachedOppTotal();
    if (cachedOppTotal !== null) {
      setOppTotal((prev) => prev ?? cachedOppTotal);
    }

    const cachedBlocks = readCachedChannelBlocks();
    if (cachedBlocks) {
      setChannelBlocks(cachedBlocks);
    }
  }, []);

  const extractDomain = useCallback((input: string) => {
    const url = (input || "").trim();
    if (!url) return "";
    try {
      const withProto = /^https?:\/\//i.test(url) ? url : `https://${url}`;
      return new URL(withProto).hostname.toLowerCase().replace(/^www\./, "");
    } catch {
      return url
        .toLowerCase()
        .replace(/^https?:\/\//i, "")
        .replace(/^www\./i, "")
        .split("/")[0];
    }
  }, []);

  const normalizeSiteUrl = useCallback((input: string) => {
    const raw = (input || "").trim();
    if (!raw) return null;
    try {
      const withProto = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
      const parsed = new URL(withProto);
      const hostname = parsed.hostname.toLowerCase().replace(/^www\./, "");
      if (!hostname || !hostname.includes(".")) return null;
      if (!["http:", "https:"].includes(parsed.protocol)) return null;
      return {
        normalizedUrl: withProto,
        hostname,
      };
    } catch {
      return null;
    }
  }, []);

  const fetchWidgetToken = useCallback(async (domain: string, source: "site_web") => {
    if (!domain) return "";
    try {
      const res = await fetch(
        `/api/widgets/issue-token?domain=${encodeURIComponent(domain)}&source=${encodeURIComponent(source)}`,
        { method: "GET", credentials: "include" }
      );
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) return "";
      return String(json.token || "");
    } catch {
      // Une indisponibilité réseau ne doit pas faire échouer le dashboard.
      return "";
    }
  }, []);

  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [desktopLeftHost, setDesktopLeftHost] = useState<HTMLDivElement | null>(null);
  const [desktopRightHost, setDesktopRightHost] = useState<HTMLDivElement | null>(null);
  const [desktopNotificationsHost, setDesktopNotificationsHost] = useState<HTMLDivElement | null>(null);
  const {
    userMenuOpen,
    setUserMenuOpen,
    userMenuRef,
    notificationMenuOpen,
    setNotificationMenuOpen,
    desktopNotificationMenuRef,
    mobileNotificationMenuRef,
    userFirstLetter,
  } = useDashboardMenus(userEmail);

const {
  referralName,
  referralPhone,
  referralEmail,
  referralFrom,
  referralSubmitting,
  referralNotice,
  referralError,
  setReferralName,
  setReferralPhone,
  setReferralEmail,
  setReferralFrom,
  submitReferral,
} = useReferralForm();
const patchChannelConnectionLocallyRef = useRef<(
  channel: DashboardChannelKey,
  patch: Partial<InrstatsChannelBlock["connection"]>,
  options?: { clearData?: boolean; clearError?: boolean },
) => void>(() => {});
const triggerChannelRefreshRef = useRef<(channel: DashboardChannelKey) => Promise<void>>(async () => {});

const [bubbleAccessMap, setBubbleAccessMap] = useState<AppBubbleAccessMap>(() => readCachedBubbleAccessMap());

const canAccessInrAgent = hasAgentAutomationAccess(dashboardEdition) && isBubbleEnabled(bubbleAccessMap, "inr_agent");
const canAccessPinterest = isBubbleEnabled(bubbleAccessMap, "pinterest");
const canAccessX = isBubbleEnabled(bubbleAccessMap, "x") && xChannelAccess;
const canAccessInrSearch = isBubbleEnabled(bubbleAccessMap, "inr_search");

const applyXConnectionState = useCallback((value: unknown) => {
  const next = normalizeXDashboardConnection(value);
  setXConnected(next.connected);
  setXRequiresUpdate(next.requiresUpdate);
  setXConnectionStatus(next.connectionStatus);
  setXProfileUrl(next.profileUrl);
}, []);

useEffect(() => {
  if (!xChannelAccess) return;
  const onSettingsUpdated = (event: Event) => {
    const detail = (event as CustomEvent).detail;
    applyXConnectionState(detail);
    const next = normalizeXDashboardConnection(detail);
    mergeCachedDashboardChannelState({
      xConnected: next.connected,
      xRequiresUpdate: next.requiresUpdate,
      xConnectionStatus: next.connectionStatus,
      xUsername: next.username,
      xDisplayName: next.displayName,
      xProfileUrl: next.profileUrl,
    });
    patchChannelConnectionLocallyRef.current("x", {
      connected: next.connected, accountConnected: next.connected, configured: next.connected,
      requiresUpdate: next.requiresUpdate, connectionStatus: next.connectionStatus,
      resourceLabel: next.username || next.displayName || null, resourceUrl: next.profileUrl || null,
    }, { clearData: !next.connected });
    if (detail?.refresh === true) void triggerChannelRefreshRef.current("x").catch(() => {});
  };
  window.addEventListener("inrcy:x-settings-updated", onSettingsUpdated);

  return () => {
    window.removeEventListener("inrcy:x-settings-updated", onSettingsUpdated);
  };
}, [applyXConnectionState, xChannelAccess]);

const patchChannelConnectionLocallyProxy = useCallback((
  channel: DashboardChannelKey,
  patch: Partial<InrstatsChannelBlock["connection"]>,
  options?: { clearData?: boolean; clearError?: boolean },
) => patchChannelConnectionLocallyRef.current(channel, patch, options), []);

const triggerChannelRefreshProxy = useCallback(
  (channel: DashboardChannelKey) => triggerChannelRefreshRef.current(channel),
  []
);

const updateRootSettingsKey = useCallback(
  async (key: "gmb" | "facebook" | "instagram" | "linkedin", nextObj: any) => {
    const supabase = createClient();
    const { data: authData } = await supabase.auth.getUser();
    const user = authData?.user;
    if (!user) return;
    const scopedUserId = resolveActiveBrowserUserId(user.id);

    const { data: row, error: readErr } = await supabase
      .from("pro_tools_configs")
      .select("settings")
      .eq("user_id", scopedUserId)
      .maybeSingle();

    if (readErr) return;

    const current = (row as any)?.settings ?? {};
    const currentChannel =
      current?.[key] &&
      typeof current[key] === "object" &&
      !Array.isArray(current[key])
        ? current[key]
        : {};
    const nextChannel =
      nextObj && typeof nextObj === "object" && !Array.isArray(nextObj)
        ? nextObj
        : {};
    const preservedPublicationPreferences =
      (key === "instagram" || key === "facebook") &&
      currentChannel.publicationPreferences !== undefined &&
      nextChannel.publicationPreferences === undefined
        ? { publicationPreferences: currentChannel.publicationPreferences }
        : {};
    const merged = {
      ...(current ?? {}),
      [key]: { ...preservedPublicationPreferences, ...nextChannel },
    };

    await supabase.from("pro_tools_configs").upsert({ user_id: scopedUserId, settings: merged }, { onConflict: "user_id" });
  },
  []
);

const {
  siteWebUrl,
  setSiteWebUrl,
  siteWebSavedUrl,
  setSiteWebSavedUrl,
  siteWebSettingsText,
  setSiteWebSettingsText,
  siteWebSettingsError,
  setSiteWebSettingsError,
  siteWebGa4MeasurementId,
  setSiteWebGa4MeasurementId,
  siteWebGa4PropertyId,
  setSiteWebGa4PropertyId,
  siteWebGscProperty,
  setSiteWebGscProperty,
  siteWebGa4Notice,
  setSiteWebGa4Notice,
  siteWebGscNotice,
  setSiteWebGscNotice,
  siteWebUrlNotice,
  widgetTokenSiteWeb,
  requestSiteWebWidgetToken,
  siteWebActusLayout,
  setSiteWebActusLayout,
  siteWebActusLimit,
  setSiteWebActusLimit,
  siteWebActusFont,
  setSiteWebActusFont,
  siteWebActusDesign,
  setSiteWebActusDesign,
  siteWebActusTheme,
  setSiteWebActusTheme,
  siteWebActusAccent,
  setSiteWebActusAccent,
  showSiteWebWidgetCode,
  setShowSiteWebWidgetCode,
  siteWebGa4Connected,
  setSiteWebGa4Connected,
  siteWebGscConnected,
  setSiteWebGscConnected,
  applySiteWebPublicUrlSaved,
  saveSiteWebUrl,
  deleteSiteWebUrl,
  saveSiteWebActusWidgetSettings,
  resetSiteWebAll,
  connectSiteWebGa4,
  connectSiteWebGsc,
  disconnectSiteWebGa4,
  disconnectSiteWebGsc,
} = useSiteWebChannel({
  extractDomain,
  fetchWidgetToken,
  patchChannelConnectionLocally: patchChannelConnectionLocallyProxy,
  triggerChannelRefresh: triggerChannelRefreshProxy,
});

const {
  facebookUrl,
  setFacebookUrl,
  facebookAccountConnected,
  setFacebookAccountConnected,
  facebookPageConnected,
  setFacebookPageConnected,
  facebookConnectionStatus,
  setFacebookConnectionStatus,
  facebookAccountEmail,
  setFacebookAccountEmail,
  facebookUrlNotice,
  facebookUrlError,
  facebookPublicationPreferences,
  facebookPublicationPreferencesLoading,
  facebookPublicationPreferencesSaving,
  facebookPublicationPreferencesNotice,
  facebookPublicationPreferencesError,
  updateFacebookPublicationPreferences,
  saveFacebookPublicationPreferences,
  loadFacebookPublicationPreferences,
  fbPages,
  fbPagesLoading,
  fbPagesPhase,
  fbSelectedPageId,
  setFbSelectedPageId,
  fbSelectedPageName,
  setFbSelectedPageName,
  fbPagesError,
  connectFacebookAccount,
  connectFacebookBusinessAccount,
  disconnectFacebookAccount,
  disconnectFacebookPage,
  loadFacebookPages,
  saveFacebookPage,
  setPanelSuccess: setFacebookPanelSuccess,
  setPanelError: setFacebookPanelError,
} = useFacebookChannel({
  initialState: initialDashboardChannelState,
  panel,
  searchParams,
  patchChannelConnectionLocally: patchChannelConnectionLocallyProxy,
  triggerChannelRefresh: triggerChannelRefreshProxy,
  updateRootSettingsKey,
});

const {
  instagramAuthMode,
  setInstagramAuthMode,
  connectInstagramDirectAccount,
  instagramUrl,
  setInstagramUrl,
  instagramAccountConnected,
  setInstagramAccountConnected,
  instagramConnected,
  setInstagramConnected,
  instagramConnectionStatus,
  setInstagramConnectionStatus,
  instagramUsername,
  setInstagramUsername,
  instagramUrlNotice,
  instagramUrlError,
  instagramPublicationPreferences,
  instagramPublicationPreferencesLoading,
  instagramPublicationPreferencesSaving,
  instagramPublicationPreferencesNotice,
  instagramPublicationPreferencesError,
  updateInstagramPublicationPreferences,
  saveInstagramPublicationPreferences,
  loadInstagramPublicationPreferences,
  igAccounts,
  igAccountsLoading,
  igAccountsPhase,
  igSelectedPageId,
  setIgSelectedPageId,
  igAccountsError,
  connectInstagramAccount,
  connectInstagramBusinessAccount,
  disconnectInstagramAccount,
  disconnectInstagramProfile,
  loadInstagramAccounts,
  saveInstagramProfile,
  syncInstagramStateFromServer,
  setPanelSuccess: setInstagramPanelSuccess,
  setPanelError: setInstagramPanelError,
} = useInstagramChannel({
  initialState: initialDashboardChannelState,
  panel,
  searchParams,
  patchChannelConnectionLocally: patchChannelConnectionLocallyProxy,
  triggerChannelRefresh: triggerChannelRefreshProxy,
  updateRootSettingsKey,
});

const [storedSocialConnections, setSocialConnections] = useState<Record<"snapchat" | "bluesky" | "dailymotion", PremiumSocialState>>(() => ({
  snapchat: { connected: false, requiresUpdate: false, label: "", url: "" },
  bluesky: { connected: false, requiresUpdate: false, label: "", url: "" },
  dailymotion: { connected: false, requiresUpdate: false, label: "", url: "" },
}));
// Une réponse tardive de l’ancien établissement ne doit plus exposer son profil Snapchat.
const socialConnections = useMemo(() => snapchatAccess ? storedSocialConnections : {
  ...storedSocialConnections, snapchat: { connected: false, requiresUpdate: false, label: "", url: "" },
}, [snapchatAccess, storedSocialConnections]);
const applySocialConnections = useCallback((state: Record<string, unknown>) => {
  if (!premiumSocialAccess || (typeof state.snapchatConnected !== "boolean" && typeof state.blueskyConnected !== "boolean" && typeof state.dailymotionConnected !== "boolean")) return;
  setSocialConnections(previous => {
    const next = { ...previous };
    for (const key of ["snapchat", "bluesky", "dailymotion"] as const) {
      if (!isChannelReleased(key, snapchatAccess) || typeof state[`${key}Connected`] !== "boolean") continue;
      const requiresUpdate = Boolean(state[`${key}RequiresUpdate`]);
      const connected = state[`${key}Connected`] === true && !requiresUpdate;
      next[key] = { connected, requiresUpdate, label: connected ? String(state[`${key}Username`] || "") : "",
        url: connected ? String(state[`${key}Url`] || "") : "" };
    }
    return next;
  });
}, [premiumSocialAccess, snapchatAccess]);
const onPremiumSocialChange = useCallback<PremiumSocialChange>((channel, next) => {
  if (!premiumSocialAccess || !isChannelReleased(channel, snapchatAccess)) return;
  setSocialConnections(previous => ({ ...previous, [channel]: next }));
  patchChannelConnectionLocallyProxy(channel, { connected: next.connected, accountConnected: next.connected || next.requiresUpdate, configured: next.connected,
    requiresUpdate: next.requiresUpdate, resourceLabel: next.label || null, resourceUrl: next.url || null }, { clearData: !next.connected });
  void triggerChannelRefreshProxy(channel);
}, [patchChannelConnectionLocallyProxy, premiumSocialAccess, snapchatAccess, triggerChannelRefreshProxy]);

const onThreadsConnectionChange = useCallback((next: { connected: boolean; requiresUpdate: boolean; connectionStatus: ConnectionDisplayStatus; username: string; profileUrl: string }) => {
  patchChannelConnectionLocallyProxy("threads", { connected: next.connected, accountConnected: next.connected, configured: next.connected, requiresUpdate: next.requiresUpdate, connectionStatus: next.connectionStatus, resourceLabel: next.username || null, resourceUrl: next.profileUrl || null }, { clearData: !next.connected });
  void triggerChannelRefreshProxy("threads");
}, [patchChannelConnectionLocallyProxy, triggerChannelRefreshProxy]);
const threadsChannel = useThreadsChannel({ initialState: initialDashboardChannelState, panel, onConnectionChange: onThreadsConnectionChange });
const { applyThreadsState } = threadsChannel;
const threadsConnected = metaPilotEnabled && threadsChannel.connection.connected;
const threadsConnectionStatus = threadsChannel.connection.connectionStatus;
const threadsUrl = threadsChannel.connection.profileUrl;

const {
  linkedinUrl,
  setLinkedinUrl,
  linkedinProfileUrl,
  setLinkedinProfileUrl,
  linkedinOrganizationUrl,
  setLinkedinOrganizationUrl,
  linkedinAccountConnected,
  setLinkedinAccountConnected,
  linkedinConnected,
  setLinkedinConnected,
  linkedinConnectionStatus,
  setLinkedinConnectionStatus,
  linkedinDisplayName,
  setLinkedinDisplayName,
  linkedinUrlNotice,
  setLinkedinUrlNotice,
  linkedinUrlError,
  connectLinkedinAccount,
  connectLinkedinBusinessAccount,
  disconnectLinkedinAccount,
  saveLinkedinProfileUrl,
  saveLinkedinOrganizationUrl,
  linkedinOrganizations,
  linkedinOrganizationsLoading,
  linkedinOrganizationsPhase,
  linkedinOrganizationPickerOpen,
  linkedinSelectedOrganizationId,
  setLinkedinSelectedOrganizationId,
  linkedinSelectedOrganizationName,
  setLinkedinSelectedOrganizationName,
  linkedinShareToPersonalProfile,
  setLinkedinShareToPersonalProfile,
  linkedinShareToPersonalProfileBusy,
  updateLinkedinShareToPersonalProfile,
  loadLinkedinOrganizations,
  selectLinkedinOrganization,
  useLinkedinPersonalProfile,
  setPanelSuccess: setLinkedinPanelSuccess,
  setPanelError: setLinkedinPanelError,
} = useLinkedinChannel({
  initialState: initialDashboardChannelState,
  panel,
  searchParams,
  patchChannelConnectionLocally: patchChannelConnectionLocallyProxy,
  triggerChannelRefresh: triggerChannelRefreshProxy,
  updateRootSettingsKey,
});

const linkedinPreferredUrl = resolveLinkedinPublicUrl({
  connected: linkedinConnected && linkedinConnectionStatus === "connected",
  organizationId: linkedinSelectedOrganizationId,
  organizationUrl: linkedinOrganizationUrl,
  profileUrl: linkedinProfileUrl,
  legacyUrl: linkedinUrl,
});

const {
  gmbUrl,
  setGmbUrl,
  gmbConnected,
  setGmbConnected,
  gmbConnectionStatus,
  setGmbConnectionStatus,
  gmbAccountConnected,
  setGmbAccountConnected,
  gmbConfigured,
  setGmbConfigured,
  gmbAccountEmail,
  setGmbAccountEmail,
  gmbUrlNotice,
  gmbUrlError,
  gmbAccounts,
  gmbLocations,
  gmbAccountName,
  gmbLocationName,
  setGmbLocationName,
  gmbLocationLabel,
  setGmbLocationLabel,
  gmbLoadingList,
  gmbLocationsPhase,
  gmbListError,
  gmbLocationsComplete,
  gmbLocationUnavailable,
  gmbVerificationStatus,
  setGmbVerificationStatus,
  refreshGmbVerification,
  connectGmbAccount,
  disconnectGmbAccount,
  disconnectGmbBusiness,
  loadGmbAccountsAndLocations,
  saveGmbLocation,
  setPanelSuccess: setGmbPanelSuccess,
  setPanelError: setGmbPanelError,
} = useGoogleBusinessChannel({
  initialState: initialDashboardChannelState,
  panel,
  searchParams,
  patchChannelConnectionLocally: patchChannelConnectionLocallyProxy,
  triggerChannelRefresh: triggerChannelRefreshProxy,
  updateRootSettingsKey,
});

const {
  tiktokConnected,
  tiktokUsername,
  tiktokProfileUrl,
  setTiktokProfileUrl,
  tiktokProfileUrlNotice,
  tiktokProfileUrlError,
  tiktokSettingsNotice,
  tiktokSettingsError,
  tiktokLoading,
  connectTiktok,
  disconnectTiktok,
  saveTiktokProfileUrl,
  tiktokPreferredMedia,
  setTiktokPreferredMedia,
  tiktokAllowComments,
  setTiktokAllowComments,
  tiktokAllowDuo,
  setTiktokAllowDuo,
  tiktokAllowStitch,
  setTiktokAllowStitch,
  tiktokPhotoAutoMusic,
  setTiktokPhotoAutoMusic,
  tiktokCommercialContent,
  setTiktokCommercialContent,
  tiktokAiContent,
  setTiktokAiContent,
  saveTiktokDefaults,
  applyTiktokConnectionState,
} = useTiktokChannel({
  initialState: initialDashboardChannelState,
  panel,
  patchChannelConnectionLocally: patchChannelConnectionLocallyProxy,
  triggerChannelRefresh: triggerChannelRefreshProxy,
});

const applyDashboardChannelState = useCallback((state: Record<string, any> | null, options?: { markReady?: boolean }) => {
  if (!state) return false;

  // Les rafraîchissements canoniques ne contiennent que l'état des connexions.
  // Une couleur absente ne doit donc jamais effacer le réglage local du widget.

  if (typeof state.siteWebSettingsText === "string") setSiteWebSettingsText(state.siteWebSettingsText);
  if (typeof state.siteWebUrl === "string") setSiteWebUrl(state.siteWebUrl);
  if (typeof state.siteWebSavedUrl === "string") setSiteWebSavedUrl(state.siteWebSavedUrl);
  if (typeof state.siteWebGa4MeasurementId === "string") setSiteWebGa4MeasurementId(state.siteWebGa4MeasurementId);
  if (typeof state.siteWebGa4PropertyId === "string") setSiteWebGa4PropertyId(state.siteWebGa4PropertyId);
  if (typeof state.siteWebGscProperty === "string") setSiteWebGscProperty(state.siteWebGscProperty);
  if (["list", "carousel", "grid", "compact"].includes(String(state.siteWebActusLayout))) setSiteWebActusLayout(normalizeActusLayout(state.siteWebActusLayout));
  if ([3, 5, 10].includes(Number(state.siteWebActusLimit))) setSiteWebActusLimit(Number(state.siteWebActusLimit));
  if (["site", "inter", "poppins", "montserrat", "lora"].includes(String(state.siteWebActusFont))) setSiteWebActusFont(state.siteWebActusFont);
  if (["essential", "classic", "contemporary", "futuristic", "elegant"].includes(String(state.siteWebActusDesign))) setSiteWebActusDesign(normalizeActusDesign(state.siteWebActusDesign));
  if (["white", "dark", "gray", "nature", "sand", "blue", "terracotta", "anthracite", "custom"].includes(String(state.siteWebActusTheme))) setSiteWebActusTheme(normalizeActusTheme(state.siteWebActusTheme));
  if (typeof state.siteWebActusAccent === "string") {
    setSiteWebActusAccent(normalizeActusAccent(state.siteWebActusAccent));
  }

  if (state.instagramAuthMode === "instagram_login" || state.instagramAuthMode === "facebook_login") setInstagramAuthMode(state.instagramAuthMode);
  applySocialConnections(state);
  if (typeof state.threadsConnected === "boolean") applyThreadsState({ connected: state.threadsConnected, requiresUpdate: Boolean(state.threadsRequiresUpdate), connectionStatus: isConnectionStatus(state.threadsConnectionStatus) ? state.threadsConnectionStatus : "disconnected", username: String(state.threadsUsername || ""), profileUrl: String(state.threadsUrl || "") });
  if (typeof state.instagramUrl === "string") setInstagramUrl(state.instagramUrl);
  if (typeof state.instagramAccountConnected === "boolean") setInstagramAccountConnected(state.instagramAccountConnected);
  if (typeof state.instagramConnected === "boolean") setInstagramConnected(state.instagramConnected);
  if (isConnectionStatus(state.instagramConnectionStatus)) setInstagramConnectionStatus(state.instagramConnectionStatus);
  if (typeof state.instagramUsername === "string") setInstagramUsername(state.instagramUsername);

  if (typeof state.linkedinUrl === "string") setLinkedinUrl(state.linkedinUrl);
  if (typeof state.linkedinProfileUrl === "string") setLinkedinProfileUrl(state.linkedinProfileUrl);
  if (typeof state.linkedinOrganizationUrl === "string") setLinkedinOrganizationUrl(state.linkedinOrganizationUrl);
  if (typeof state.linkedinAccountConnected === "boolean") setLinkedinAccountConnected(state.linkedinAccountConnected);
  if (typeof state.linkedinConnected === "boolean") setLinkedinConnected(state.linkedinConnected);
  if (isConnectionStatus(state.linkedinConnectionStatus)) setLinkedinConnectionStatus(state.linkedinConnectionStatus);
  if (typeof state.linkedinDisplayName === "string") setLinkedinDisplayName(state.linkedinDisplayName);
  if (typeof state.linkedinSelectedOrganizationId === "string") setLinkedinSelectedOrganizationId(state.linkedinSelectedOrganizationId);
  if (typeof state.linkedinSelectedOrganizationName === "string") setLinkedinSelectedOrganizationName(state.linkedinSelectedOrganizationName);
  if (typeof state.linkedinShareToPersonalProfile === "boolean") setLinkedinShareToPersonalProfile(state.linkedinShareToPersonalProfile);

  if (typeof state.gmbUrl === "string") setGmbUrl(state.gmbUrl);
  if (typeof state.gmbAccountConnected === "boolean") setGmbAccountConnected(state.gmbAccountConnected);
  if (typeof state.gmbConfigured === "boolean") setGmbConfigured(state.gmbConfigured);
  if (typeof state.gmbConnected === "boolean") setGmbConnected(state.gmbConnected);
  if (isConnectionStatus(state.gmbConnectionStatus)) setGmbConnectionStatus(state.gmbConnectionStatus);
  if (typeof state.gmbAccountEmail === "string") setGmbAccountEmail(state.gmbAccountEmail);
  if (typeof state.gmbLocationName === "string") setGmbLocationName(state.gmbLocationName);
  setGmbVerificationStatus(["verified", "pending", "required", "restricted"].includes(state.gmbVerificationStatus) ? state.gmbVerificationStatus : "unknown");
  if (typeof state.gmbLocationLabel === "string") setGmbLocationLabel(state.gmbLocationLabel);

  if (typeof state.facebookUrl === "string") setFacebookUrl(state.facebookUrl);
  if (typeof state.facebookAccountConnected === "boolean") setFacebookAccountConnected(state.facebookAccountConnected);
  if (typeof state.facebookPageConnected === "boolean") setFacebookPageConnected(state.facebookPageConnected);
  if (isConnectionStatus(state.facebookConnectionStatus)) setFacebookConnectionStatus(state.facebookConnectionStatus as "connected" | "disconnected" | "needs_update");
  if (typeof state.facebookAccountEmail === "string") setFacebookAccountEmail(state.facebookAccountEmail);
  if (typeof state.fbSelectedPageId === "string") setFbSelectedPageId(state.fbSelectedPageId);
  if (typeof state.fbSelectedPageName === "string") setFbSelectedPageName(state.fbSelectedPageName);
  if (typeof state.youtubeShortsConnected === "boolean") setYoutubeShortsConnected(state.youtubeShortsConnected);
  if (typeof state.youtubeShortsRequiresUpdate === "boolean") setYoutubeShortsRequiresUpdate(state.youtubeShortsRequiresUpdate);
  if (typeof state.youtubeShortsUrl === "string") setYoutubeShortsUrl(state.youtubeShortsUrl);
  if (typeof state.tiktokConnected === "boolean") {
    applyTiktokConnectionState({
      connected: state.tiktokConnected,
      requiresUpdate: Boolean(state.tiktokRequiresUpdate),
      username: typeof state.tiktokUsername === "string" ? state.tiktokUsername : "",
      profileUrl: typeof state.tiktokProfileUrl === "string" ? state.tiktokProfileUrl : "",
    });
  }
  if (typeof state.pinterestConnected === "boolean") setPinterestConnected(state.pinterestConnected);
  if (typeof state.pinterestRequiresUpdate === "boolean") setPinterestRequiresUpdate(state.pinterestRequiresUpdate);
  if (typeof state.pinterestUrl === "string") setPinterestUrl(state.pinterestUrl);
  if (typeof state.xConnected === "boolean") {
    applyXConnectionState({
      connected: state.xConnected,
      requiresUpdate: Boolean(state.xRequiresUpdate),
      connectionStatus: state.xConnectionStatus,
      username: state.xUsername,
      displayName: state.xDisplayName,
      profileUrl: state.xProfileUrl || state.xUrl,
    });
  }
  if (typeof state.tiktokRequiresUpdate === "boolean") setTiktokRequiresUpdate(state.tiktokRequiresUpdate);
  if (typeof state.inrSearchConnected === "boolean") setInrSearchConnected(state.inrSearchConnected);
  if (typeof state.inrSearchUrl === "string") setInrSearchUrl(state.inrSearchUrl);
  if (typeof state.inrSearchDirectoryEnabled === "boolean") setInrSearchDirectoryEnabled(state.inrSearchDirectoryEnabled);

  if (typeof state.siteWebGa4Connected === "boolean") setSiteWebGa4Connected(state.siteWebGa4Connected);
  if (typeof state.siteWebGscConnected === "boolean") setSiteWebGscConnected(state.siteWebGscConnected);

  if (Object.prototype.hasOwnProperty.call(state, "mailAccountsConnectedCount")) {
    setMailAccountsConnectedCount(sanitizeMailAccountsConnectedCount(state.mailAccountsConnectedCount));
  }
  if (typeof state.mailAccountsRequireUpdate === "boolean") {
    setMailAccountsRequireUpdate(state.mailAccountsRequireUpdate);
  }

  if (state.inrBadgeProfile && typeof state.inrBadgeProfile === "object") {
    setInrBadgeProfile(sanitizeCachedInrBadgeProfile(state.inrBadgeProfile));
  }
  if (Object.prototype.hasOwnProperty.call(state, "nativeChannels")) setNativeChannelStates(normalizeNativeChannelStates(state.nativeChannels));

  setSiteWebSettingsError(null);
  if (options?.markReady) setSiteConnectionsReady(true);
  return true;
}, [
  setFacebookAccountEmail, setGmbAccountEmail, setLinkedinShareToPersonalProfile,
  setFacebookAccountConnected, setFacebookConnectionStatus, setFacebookPageConnected, setFacebookUrl,
  setFbSelectedPageId, setFbSelectedPageName,   setGmbAccountConnected,
  setGmbConfigured, setGmbConnected, setGmbConnectionStatus, setGmbLocationLabel, setGmbLocationName, setGmbVerificationStatus, setGmbUrl,
   applySocialConnections, applyThreadsState, setInstagramAuthMode, setInstagramAccountConnected, setInstagramConnected, setInstagramConnectionStatus, setInstagramUrl,
  setInstagramUsername, setLinkedinAccountConnected, setLinkedinConnected, setLinkedinConnectionStatus,
  setLinkedinDisplayName, setLinkedinSelectedOrganizationId, setLinkedinSelectedOrganizationName, setLinkedinUrl,
  setLinkedinProfileUrl, setLinkedinOrganizationUrl,

     setSiteWebActusFont, setSiteWebActusLayout,
  setSiteWebActusLimit, setSiteWebActusDesign, setSiteWebActusTheme, setSiteWebActusAccent, setSiteWebGa4Connected, setSiteWebGa4MeasurementId,
  setSiteWebGa4PropertyId, setSiteWebGscConnected, setSiteWebGscProperty, setSiteWebSavedUrl,
  setSiteWebSettingsError, setSiteWebSettingsText, setSiteWebUrl, setMailAccountsConnectedCount, setMailAccountsRequireUpdate,
  setYoutubeShortsConnected, setYoutubeShortsRequiresUpdate, setYoutubeShortsUrl, setPinterestConnected, setPinterestRequiresUpdate, setPinterestUrl, setTiktokRequiresUpdate, setInrSearchConnected, setInrSearchUrl, setInrSearchDirectoryEnabled, applyXConnectionState,
  applyTiktokConnectionState,
]);

const applyOfficialChannelStates = useCallback((payload: unknown) => {
  const officialState = buildOfficialDashboardChannelState(payload, xChannelAccess, snapchatAccess);
  if (!officialState) return false;
  setSiteWebStaticPresence(projectDashboardStaticSitePresence(payload, getActiveBrowserUserId()));

  canonicalChannelStatesReadyRef.current = true;
  confirmedChannelStateRef.current = officialState;
  confirmedChannelAccountRef.current = getActiveBrowserUserId();
  setOfficialChannelStatesReady(true);
  mergeCachedDashboardChannelState(officialState);
  applyDashboardChannelState(officialState);
  return true;
}, [applyDashboardChannelState, xChannelAccess, snapchatAccess]);

const refreshOfficialChannelStates = useCallback(async (canApply?: () => boolean) => {
  const requestSeq = ++officialChannelStatesRequestSeqRef.current;
  const accountScope = getActiveBrowserUserId();
  setGeneratorPowerRevalidating(true);

  const finishPowerRevalidation = () => {
    if (
      requestSeq === officialChannelStatesRequestSeqRef.current &&
      accountScope === getActiveBrowserUserId()
    ) {
      setGeneratorPowerRevalidating(false);
    }
  };

  try {
    const response = await fetch("/api/integrations/channel-states", {
      cache: "no-store",
      credentials: "include",
    });
    const payload = response.ok ? await response.json().catch(() => null) : null;
    if (
      requestSeq !== officialChannelStatesRequestSeqRef.current ||
      accountScope !== getActiveBrowserUserId() ||
      canApply?.() === false ||
      !response.ok ||
      !applyOfficialChannelStates(payload)
    ) {
      finishPowerRevalidation();
      return null;
    }
    finishPowerRevalidation();
    return payload as Record<string, any>;
  } catch {
    finishPowerRevalidation();
    return null;
  }
}, [applyOfficialChannelStates]);

useInrAssistantRefresh({ topics: ["channels", "business"], blocked: Boolean(panel) || settingsDrawerHasUnsavedChanges, refresh: async ({ accountId, canApply }) => {
  const refreshed = await refreshOfficialChannelStates(canApply);
  if (!refreshed || !canApply()) return false;
  window.dispatchEvent(new CustomEvent("inrcy:channel-connection-updated", { detail: { accountId } }));
  return true;
} });

useEffect(() => {
  const handleNativeUpdate = (event: Event) => {
    const detail = (event as CustomEvent<NativeChannelSnapshot>).detail;
    if (!detail || detail.accountId !== getActiveBrowserUserId()) return;
    const nativeChannels = normalizeNativeChannelStates(detail.states);
    if (!nativeChannels) return;
    const patch = { nativeChannels, inrBadgeProfileReady: nativeChannels.inrbadge.published, inrSearchConnected: nativeChannels.inr_search.published, inrSearchDirectoryEnabled: nativeChannels.inr_directory.published,
      inrSearchUrl: nativeChannels.inr_search.published && detail.searchSlug ? `${window.location.origin}/entreprises/${encodeURIComponent(detail.searchSlug)}` : "" };
    applyDashboardChannelState(patch);
    mergeCachedDashboardChannelState(patch);
    confirmedChannelStateRef.current = { ...(confirmedChannelStateRef.current ?? {}), ...patch };
    confirmedChannelAccountRef.current = detail.accountId;
  };
  window.addEventListener("inrcy:native-channels-settings-updated", handleNativeUpdate);
  return () => window.removeEventListener("inrcy:native-channels-settings-updated", handleNativeUpdate);
}, [applyDashboardChannelState]);

const resetAccountScopedDashboardState = useCallback(() => {
  applyDashboardChannelState({

    siteWebUrl: "",
    siteWebSavedUrl: "",
    siteWebActusAccent: "",
    siteWebGa4Connected: false,
    siteWebGscConnected: false,
    gmbConnected: false,
    gmbAccountConnected: false,
    gmbConfigured: false,
    gmbConnectionStatus: "disconnected",
    gmbUrl: "",
    gmbAccountEmail: "",
    gmbLocationName: "",
    gmbLocationLabel: "",
    facebookAccountConnected: false,
    facebookPageConnected: false,
    facebookConnectionStatus: "disconnected",
    facebookUrl: "",
    facebookAccountEmail: "",
    fbSelectedPageId: "",
    fbSelectedPageName: "",
    instagramAccountConnected: false,
    instagramConnected: false,
    instagramConnectionStatus: "disconnected",
    instagramUrl: "",
    instagramUsername: "",
    linkedinAccountConnected: false,
    linkedinConnected: false,
    linkedinConnectionStatus: "disconnected",
    linkedinUrl: "",
    linkedinProfileUrl: "",
    linkedinOrganizationUrl: "",
    linkedinDisplayName: "",
    linkedinSelectedOrganizationId: "",
    linkedinSelectedOrganizationName: "",
    tiktokConnected: false,
    tiktokRequiresUpdate: false,
    tiktokUsername: "",
    tiktokProfileUrl: "",
    youtubeShortsConnected: false,
    youtubeShortsRequiresUpdate: false,
    youtubeShortsUrl: "",
    pinterestConnected: false,
    pinterestRequiresUpdate: false,
    pinterestUrl: "",
    xConnected: false,
    xRequiresUpdate: false,
    xConnectionStatus: "disconnected",
    xUsername: "",
    xDisplayName: "",
    xProfileUrl: "",
    mailAccountsConnectedCount: 0,
    mailAccountsRequireUpdate: false,
  });
  setInrSearchConnected(null);
  setInrSearchUrl("");
  setInrSearchDirectoryEnabled(null);
  setNativeChannelStates(null);
  setDisplayedSiteBubbleProgress({});
  setChannelBlocks(createEmptyChannelBlocks());
}, [applyDashboardChannelState]);

useEffect(() => {
  const handlePinterestUpdate = (event: Event) => {
    const detail = (event as CustomEvent)?.detail ?? {};
    const accountId = getActiveBrowserUserId();
    if (!accountId || detail.accountId !== accountId || accountId !== activeAccountId) return;
    const requiresUpdate = Boolean(detail.requiresUpdate || detail.connectionStatus === "needs_update");
    const connected = Boolean(detail.connected && !requiresUpdate);
    const profileUrl = typeof detail.profileUrl === "string" ? detail.profileUrl : "";
    const publicProfileUrl = typeof detail.publicProfileUrl === "string" ? detail.publicProfileUrl : null;
    const accountName = typeof detail.accountName === "string" ? detail.accountName : "";
    setPinterestConnected(connected);
    setPinterestRequiresUpdate(requiresUpdate);
    if (publicProfileUrl !== null) setPinterestUrl(publicProfileUrl);
    if (!detail.accountConnected || requiresUpdate) {
      setPinterestLiveProfile(null);
    } else if (publicProfileUrl === "" && profileUrl) {
      setPinterestLiveProfile(current => current?.accountId === accountId && current.url === profileUrl ? current : { accountId, url: profileUrl });
    }
    patchChannelConnectionLocallyRef.current("pinterest", {
      connected,
      accountConnected: connected,
      configured: connected,
      statsConnected: connected,
      expired: requiresUpdate,
      requiresUpdate,
      connectionStatus: requiresUpdate ? "needs_update" : connected ? "connected" : "disconnected",
      resourceId: connected ? (accountName || profileUrl || null) : null,
      resourceLabel: connected ? (accountName || null) : null,
      ...(publicProfileUrl !== null ? { resourceUrl: publicProfileUrl || null } : {}),
    }, { clearData: !connected, clearError: true });
    if (detail.refresh !== false) void triggerChannelRefreshRef.current("pinterest").catch((error) => {
      console.warn("[pinterest] channel refresh failed", error);
    });
  };

  const handleInrSearchUpdate = (event: Event) => {
    const detail = (event as CustomEvent)?.detail ?? {};
    const connected = Boolean(detail.connected);
    const profileUrl = typeof detail.profileUrl === "string" ? detail.profileUrl : "";
    setInrSearchConnected(connected);
    setInrSearchUrl(profileUrl);
    const patch = { inrSearchConnected: connected, inrSearchUrl: profileUrl };
    inrSearchStatusRevisionRef.current += 1;
    officialChannelStatesRequestSeqRef.current += 1;
    setGeneratorPowerRevalidating(false);
    mergeCachedDashboardChannelState(patch);
    confirmedChannelStateRef.current = { ...(confirmedChannelStateRef.current ?? {}), ...patch };
    confirmedChannelAccountRef.current = getActiveBrowserUserId();
    if (detail.refresh !== false) {
      notifyStatsRefresh();
      window.dispatchEvent(new CustomEvent("inrcy:channel-connection-updated", { detail: { channel: "inr_search", accountId: getActiveBrowserUserId() } }));
    }
  };

  const handleDirectoryUpdate = (event: Event) => {
    const detail = (event as CustomEvent).detail || {};
    if (detail.accountId !== getActiveBrowserUserId()) return;
    const enabled = Boolean(detail.directoryEnabled);
    setInrSearchDirectoryEnabled(enabled);
    mergeCachedDashboardChannelState({ inrSearchDirectoryEnabled: enabled });
    inrSearchStatusRevisionRef.current += 1;
    officialChannelStatesRequestSeqRef.current += 1;
  };
  window.addEventListener("inrcy:inr-directory-settings-updated", handleDirectoryUpdate);
  window.addEventListener("inrcy:pinterest-settings-updated", handlePinterestUpdate);
  window.addEventListener("inrcy:inr-search-settings-updated", handleInrSearchUpdate);
  return () => {
    window.removeEventListener("inrcy:inr-directory-settings-updated", handleDirectoryUpdate);
    window.removeEventListener("inrcy:pinterest-settings-updated", handlePinterestUpdate);
    window.removeEventListener("inrcy:inr-search-settings-updated", handleInrSearchUpdate);
  };
}, [activeAccountId, notifyStatsRefresh]);

useEffect(() => {
  if (!activeAccountId || !canAccessPinterest || !pinterestConnected || pinterestRequiresUpdate || pinterestUrl) return;

  let cancelled = false;
  void fetch("/api/integrations/pinterest/status?live=1", { cache: "no-store" })
    .then(async (response) => {
      if (!response.ok) return null;
      return response.json().catch(() => null);
    })
    .then((status) => {
      if (cancelled || getActiveBrowserUserId() !== activeAccountId || !status?.ok || !status.connected) return;
      const publicProfileUrl = String(status.publicProfileUrl || "").trim();
      const liveProfileUrl = String(status.profileUrl || "").trim();
      if (publicProfileUrl) setPinterestUrl(current => current || publicProfileUrl);
      else if (liveProfileUrl) setPinterestLiveProfile({ accountId: activeAccountId, url: liveProfileUrl });
    })
    .catch(() => null);

  return () => {
    cancelled = true;
  };
}, [activeAccountId, canAccessPinterest, pinterestConnected, pinterestRequiresUpdate, pinterestUrl]);

useEffect(() => {
  let cancelled = false;

  if (!canAccessInrSearch) {
    setInrSearchConnected(false);
    setInrSearchUrl("");
    mergeCachedDashboardChannelState({ inrSearchConnected: false, inrSearchUrl: "" });
    return () => {
      cancelled = true;
    };
  }

  const syncInrSearch = () => {
    const existingRequest = inrSearchSettingsRequestRef.current;
    if (existingRequest) return existingRequest;

    const requestAccountId = getActiveBrowserUserId();
    const revision = inrSearchStatusRevisionRef.current;
    const job = (async () => {
      try {
        const response = await fetch("/api/inr-search/settings", { cache: "no-store", credentials: "include" });
        const payload = await response.json().catch(() => null);
        if (
          cancelled ||
          revision !== inrSearchStatusRevisionRef.current ||
          requestAccountId !== getActiveBrowserUserId() ||
          !response.ok ||
          !payload?.ok
        ) return;
        const config = payload.inrSearch && typeof payload.inrSearch === "object" ? payload.inrSearch : {};
        const publication = payload.publication && typeof payload.publication === "object" ? payload.publication : {};
        const slug = String(config.slug || "").trim();
        const connected = Boolean(config.enabled && slug && publication.allowed);
        const directoryEnabled = Boolean(payload.directoryEnabled);
        const profileUrl = slug ? `${getRuntimeInrSearchOrigin()}/entreprises/${slug}` : "";
        setInrSearchConnected(connected);
        setInrSearchUrl(profileUrl);
        setInrSearchDirectoryEnabled(directoryEnabled);
        mergeCachedDashboardChannelState({ inrSearchConnected: connected, inrSearchUrl: profileUrl, inrSearchDirectoryEnabled: directoryEnabled });
      } catch {
        // Le dernier état connu reste affiché si la synchronisation réseau échoue.
      }
    })();

    inrSearchSettingsRequestRef.current = job;
    void job.finally(() => {
      if (inrSearchSettingsRequestRef.current === job) {
        inrSearchSettingsRequestRef.current = null;
      }
    });
    return job;
  };

  let intervalId: number | null = null;
  const stopPolling = () => {
    if (intervalId == null) return;
    window.clearInterval(intervalId);
    intervalId = null;
  };
  const syncIfVisible = () => {
    if (cancelled || document.hidden) return;
    void syncInrSearch();
  };
  const startPolling = () => {
    if (intervalId != null || document.hidden) return;
    intervalId = window.setInterval(syncIfVisible, 30_000);
  };
  const handleFocus = () => syncIfVisible();
  const handleVisibility = () => {
    if (document.hidden) {
      stopPolling();
      return;
    }
    syncIfVisible();
    startPolling();
  };
  if (!document.hidden) {
    syncIfVisible();
    startPolling();
  }
  window.addEventListener("focus", handleFocus);
  document.addEventListener("visibilitychange", handleVisibility);
  return () => {
    cancelled = true;
    stopPolling();
    window.removeEventListener("focus", handleFocus);
    document.removeEventListener("visibilitychange", handleVisibility);
  };
}, [canAccessInrSearch]);

useEffect(() => {
  const handleYoutubeShortsUpdate = (event: Event) => {
    const detail = (event as CustomEvent)?.detail ?? {};
    const requiresUpdate = Boolean(detail.requiresUpdate || detail.connectionStatus === "needs_update");
    const connected = Boolean(detail.connected && !requiresUpdate);
    const channelUrl = typeof detail.channelUrl === "string" ? detail.channelUrl : "";
    const channelHandle = typeof detail.channelHandle === "string" ? detail.channelHandle : "";
    const channelName = typeof detail.channelName === "string" ? detail.channelName : "";
    const channelId = typeof detail.channelId === "string" ? detail.channelId : "";

    setYoutubeShortsConnected(connected);
    setYoutubeShortsRequiresUpdate(requiresUpdate);
    setYoutubeShortsUrl(channelUrl);
    mergeCachedDashboardChannelState({
      youtubeShortsConnected: connected,
      youtubeShortsRequiresUpdate: requiresUpdate,
      youtubeShortsUrl: channelUrl,
    });

    patchChannelConnectionLocallyRef.current("youtube_shorts", {
      connected,
      accountConnected: connected,
      configured: connected,
      statsConnected: connected,
      expired: requiresUpdate,
      requiresUpdate,
      connectionStatus: requiresUpdate ? "needs_update" : connected ? "connected" : "disconnected",
      resourceId: connected ? (channelId || channelHandle || channelUrl || null) : null,
      resourceLabel: connected ? (channelName || channelHandle || channelUrl || null) : null,
      resourceUrl: connected ? (channelUrl || null) : null,
    }, { clearData: !connected, clearError: true });

    if (detail.refresh !== false) void triggerChannelRefreshRef.current("youtube_shorts").catch((error) => {
      console.warn("[youtube-shorts] channel refresh failed", error);
    });
  };

  window.addEventListener("inrcy:youtube-shorts-settings-updated", handleYoutubeShortsUpdate);
  return () => window.removeEventListener("inrcy:youtube-shorts-settings-updated", handleYoutubeShortsUpdate);
}, []);

const initialChannelHydrationAppliedRef = useRef(false);
useBrowserLayoutEffect(() => {
  if (initialChannelHydrationAppliedRef.current) return;
  initialChannelHydrationAppliedRef.current = true;
  // ClientHydrationGate mounts DashboardClient only in the browser. Applying
  // this complete account-scoped snapshot in a layout effect guarantees the
  // last known colours are restored before the first dashboard paint.
  if (!initialDashboardChannelState) return;
  applyDashboardChannelState(initialDashboardChannelState);
  if (hasCompleteOfficialDashboardChannelState(initialDashboardChannelState)) {
    setOfficialChannelStatesReady(true);
    if (initialServerOfficialDashboardState) {
      canonicalChannelStatesReadyRef.current = true;
    }
  }
}, [applyDashboardChannelState, initialDashboardChannelState, initialServerOfficialDashboardState]);

const setPanelSuccess = useCallback((kind: "facebook" | "instagram" | "linkedin" | "gmb", message: string, timeout = 2200) => {
  if (kind === "facebook") { setFacebookPanelSuccess(message, timeout); return; }
  if (kind === "instagram") { setInstagramPanelSuccess(message, timeout); return; }
  if (kind === "linkedin") { setLinkedinPanelSuccess(message, timeout); return; }
  setGmbPanelSuccess(message, timeout);
}, [setFacebookPanelSuccess, setInstagramPanelSuccess, setLinkedinPanelSuccess, setGmbPanelSuccess]);

const setPanelError = useCallback((kind: "facebook" | "instagram" | "linkedin" | "gmb", input: unknown, fallback: string, timeout = 3200) => {
  if (kind === "facebook") { setFacebookPanelError(input, fallback, timeout); return; }
  if (kind === "instagram") { setInstagramPanelError(input, fallback, timeout); return; }
  if (kind === "linkedin") { setLinkedinPanelError(input, fallback, timeout); return; }
  setGmbPanelError(input, fallback, timeout);
}, [setFacebookPanelError, setInstagramPanelError, setLinkedinPanelError, setGmbPanelError]);

  // ✅ Unités d'Inertie : multiplicateur basé sur les 9 canaux connectés.
  // Calculé ici (dans le composant) pour être réutilisé dans le KPI + le drawer.
  const inertiaSnapshot = useMemo(
    () =>
      computeInertiaSnapshot(
        {

          site_web: Boolean(normalizeSiteUrl(siteWebSavedUrl) && (siteWebGa4Connected || siteWebGscConnected)),
          // IMPORTANT: on ne compte les réseaux sociaux que si le compte est réellement connecté (OAuth),
          // pas seulement si un lien est renseigné.
          // Google Business : compte + fiche (location) configurée.
          gmb: Boolean(gmbAccountConnected && gmbConfigured && gmbConnectionStatus !== "needs_update"),
          // Facebook : compte + page sélectionnée.
          facebook: Boolean(facebookAccountConnected && facebookPageConnected && facebookConnectionStatus !== "needs_update"),
          // Instagram : compte + page/profil (resource) sélectionné.
          instagram: Boolean(instagramAccountConnected && instagramConnected && instagramConnectionStatus !== "needs_update"),
          ...(premiumSocialAccess ? { snapchat: socialConnections.snapchat.connected, bluesky: socialConnections.bluesky.connected, dailymotion: socialConnections.dailymotion.connected } : {}),
          ...(metaPilotEnabled ? { threads: threadsConnected && threadsConnectionStatus !== "needs_update" } : {}),
          linkedin: Boolean(linkedinAccountConnected && linkedinConnectionStatus !== "needs_update"),
          x: Boolean(canAccessX && xConnected && xConnectionStatus !== "needs_update"),
          // TikTok est compté uniquement quand la vraie connexion OAuth est active.
          tiktok: Boolean(tiktokConnected),
          youtube_shorts: Boolean(youtubeShortsConnected),
        },
        { maxMultiplier: 7 }
      ),
    [
      normalizeSiteUrl,

      siteWebSavedUrl,
      siteWebGa4Connected,
      siteWebGscConnected,
      gmbAccountConnected,
      gmbConfigured,
      facebookAccountConnected,
      facebookPageConnected,
      facebookConnectionStatus,
      metaPilotEnabled, threadsConnected, threadsConnectionStatus, premiumSocialAccess, socialConnections,
      instagramAccountConnected,
      instagramConnected,
      instagramConnectionStatus,
      linkedinAccountConnected,
      linkedinConnectionStatus,
      canAccessX,
      xConnected,
      xConnectionStatus,
      tiktokConnected,
      youtubeShortsConnected,
      gmbConnectionStatus,
    ]
  );

  // ✅ Solde UI (Unités d'Inertie) pour l'affichage dans le Générateur
  // Objectif: éviter un « blink » (0 → vraie valeur) au retour de navigation / pendant un refresh.
  // On garde la dernière valeur connue en mémoire (sessionStorage) tant que la nouvelle n'est pas chargée.
  const [uiBalance, setUiBalance] = useState<number>(0);

  useEffect(() => {
    try {
      const raw = readAccountCacheValue("inrcy_ui_balance_v1");
      const n = raw ? Number(raw) : NaN;
      if (Number.isFinite(n)) setUiBalance(n);
    } catch {
      // ignore
    }
  }, []);

  const refreshUiBalance = useCallback(async () => {
    try {
      const supabase = createClient();
      const { data: auth } = await supabase.auth.getUser();
      const user = auth?.user;
      if (!user) {
        // Ne pas écraser l'affichage par 0 pendant un instant (retour navigation / auth async)
        return;
      }
      const res = await supabase
        .from("loyalty_balance")
        .select("balance")
        .eq("user_id", resolveActiveBrowserUserId(user.id))
        .maybeSingle();
      const bal = Number((res.data as any)?.balance ?? 0);
      const next = Number.isFinite(bal) ? bal : 0;
      setUiBalance(next);
      try {
        writeAccountCacheValue("inrcy_ui_balance_v1", String(next));
      } catch {
        // ignore
      }
    } catch {
      // silence (ex: tables non activées)
      // Ne pas forcer à 0 pour éviter un flash; on garde la dernière valeur connue.
    }
  }, []);

// OAuth credentials must be stored server-side (env vars), not in the UI.

  useEffect(() => {
    const supabase = createClient();
    let cancelled = false;

    const hydrateActiveAccountCaches = (activeAccountId: string) => {
      // Les useState initiaux peuvent s'exécuter avant que le compte actif soit
      // restauré après un retour OAuth. On relit alors immédiatement le cache
      // du bon compte pour conserver la dernière puissance confirmée.
      const cachedChannelState = readCachedDashboardChannelState();
      // Rehydration may run again after token refresh. Never replay the server
      // snapshot from page mount over a newer confirmed connection mutation.
      const scopedInitialServerState = confirmedChannelStateRef.current && (
        !confirmedChannelAccountRef.current || confirmedChannelAccountRef.current === activeAccountId
      )
        ? confirmedChannelStateRef.current
        : null;
      const hydrationState = mergeDashboardHydrationState(cachedChannelState, scopedInitialServerState);
      setNativeChannelStates(normalizeNativeChannelStates(hydrationState?.nativeChannels));
      const hasDisplaySnapshot = hasCompleteOfficialDashboardChannelState(hydrationState);
      canonicalChannelStatesReadyRef.current = Boolean(scopedInitialServerState);
      setOfficialChannelStatesReady(hasDisplaySnapshot);
      if (!applyDashboardChannelState(hydrationState)) {
        resetAccountScopedDashboardState();
      } else if (scopedInitialServerState && hydrationState) {
        // Persist the canonical projection in the newly resolved account scope.
        // A legacy/stale cache can enrich it, but can never override it.
        writeCachedDashboardChannelState(hydrationState);
      }
      const accountChanged = displayedGeneratorPowerAccountIdRef.current !== activeAccountId;
      const cachedPower = readCachedGeneratorPowerPercent();
      if (cachedPower !== null) {
        setDisplayedGeneratorPower(cachedPower);
      } else if (accountChanged) {
        // Never leak the previous establishment's gauge into a genuinely new
        // account. Same-account revalidations keep their last confirmed value.
        setDisplayedGeneratorPower(null);
      }
      const cachedPowerSnapshot = readCachedGeneratorPowerSnapshot();
      if (cachedPowerSnapshot) {
        setDisplayedGeneratorPowerSnapshot(cachedPowerSnapshot);
      } else if (accountChanged) {
        setDisplayedGeneratorPowerSnapshot(null);
      }
      if (cachedPower === null && cachedPowerSnapshot) {
        setDisplayedGeneratorPower(cachedPowerSnapshot.power);
      }
      displayedGeneratorPowerAccountIdRef.current = activeAccountId;
      const cachedGeneratorActive = readCachedGeneratorIsActive();
      if (cachedGeneratorActive !== null) setDisplayedGeneratorIsActive(cachedGeneratorActive);
      setDisplayedSiteBubbleProgress(readCachedSiteBubbleProgress());

    };

    const syncActiveAccountFromServer = async (authUserId: string) => {
      try {
        const response = await fetch("/api/multicompte/accounts", { cache: "no-store", credentials: "include" });
        const payload = await response.json().catch(() => null) as { ok?: boolean; activeUserId?: string | null } | null;
        if (cancelled) return;

        const activeUserId = response.ok && payload?.ok && typeof payload.activeUserId === "string" ? payload.activeUserId : null;
        if (activeUserId) {
          const currentUserId = getActiveBrowserUserId();
          if (currentUserId !== activeUserId) {
            purgeAllBrowserAccountCaches();
          }
          setActiveBrowserUserId(activeUserId);
          hydrateActiveAccountCaches(activeUserId);
          return;
        }
      } catch {
        // Scope API unavailable: keep the current browser scope if one already exists.
      }

      if (!cancelled && !getActiveBrowserUserId()) {
        const fallbackAccountId = initialOfficialChannelStatesUserId || authUserId;
        setActiveBrowserUserId(fallbackAccountId);
        hydrateActiveAccountCaches(fallbackAccountId);
      }
    };

    supabase.auth.getUser().then(({ data }) => {
      if (cancelled) return;
      const user = data.user ?? null;
      activeUserIdRef.current = user?.id ?? null;
      setUserEmail(user?.email ?? null);
      if (user?.id) {
        void syncActiveAccountFromServer(user.id);
      } else {
        setActiveBrowserUserId(null);
      }
    });

    const { data: authListener } = supabase.auth.onAuthStateChange((_event, session) => {
      const nextUser = session?.user ?? null;
      const previousUserId = activeUserIdRef.current;
      const nextUserId = nextUser?.id ?? null;
      if (previousUserId && nextUserId && previousUserId !== nextUserId) {
        purgeAllBrowserAccountCaches();
        setActiveBrowserUserId(null);
        window.location.replace("/dashboard");
        return;
      }
      activeUserIdRef.current = nextUserId;
      setUserEmail(nextUser?.email ?? null);
      if (!nextUserId) {
        setActiveBrowserUserId(null);
      } else {
        void syncActiveAccountFromServer(nextUserId);
      }
    });

    return () => {
      cancelled = true;
      authListener.subscription.unsubscribe();
    };
  }, [
    applyDashboardChannelState,
    initialOfficialChannelStatesUserId,
    initialServerOfficialDashboardState,
    resetAccountScopedDashboardState,
  ]);

  // =============================
  // UI (Unités iNrCy) — récompenses auto
  // - 50 UI à la 1ère ouverture du compte
  // - 50 UI d'ancienneté tous les 30 jours (1ère fois au 30e jour après création du compte)
  // =============================
  useEffect(() => {
    let cancelled = false;

    const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

    const award = async (actionKey: string, amount: number, sourceId?: string, label?: string) => {
      try {
        await fetch("/api/loyalty/award", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            actionKey,
            amount,
            sourceId: sourceId ?? null,
            label: label ?? null,
            meta: { origin: "dashboard" },
          }),
        });
      } catch {
        // ignore
      }
    };

    (async () => {
      // On laisse la RPC gérer l'idempotence via sourceId
      const supabase = createClient();
      const { data: authRes } = await supabase.auth.getUser();
      const userCreatedAt = authRes.user?.created_at ? new Date(authRes.user.created_at) : null;

      await award("account_open", 50, "once", "Ouverture du compte");

      if (userCreatedAt && !Number.isNaN(userCreatedAt.getTime())) {
        const elapsedMs = Date.now() - userCreatedAt.getTime();
        const seniorityCycles = Math.floor(elapsedMs / THIRTY_DAYS_MS);

        for (let cycle = 1; cycle <= seniorityCycles; cycle += 1) {
          if (cancelled) return;
          await award("monthly_seniority", 50, `seniority-${cycle}`, "Ancienneté");
        }
      }

      await refreshUiBalance();
      if (cancelled) return;
    })();

    return () => {
      cancelled = true;
    };
  }, [refreshUiBalance]);

  // (re)charge le solde UI au chargement
  useEffect(() => {
    void refreshUiBalance();
  }, [refreshUiBalance]);

  const fetchGoogleConnected = useCallback(async (source: GoogleSource, product: GoogleProduct) => {
    const url = `/api/integrations/google-stats/status?source=${encodeURIComponent(source)}&product=${encodeURIComponent(product)}`;
    const res = await fetch(url, { method: "GET" }).catch(() => null);
    if (!res || !res.ok) return null;
    const json = (await res.json().catch(() => null)) as any;
    return typeof json?.connected === "boolean" ? json.connected : null;
  }, []);

// Charge les réglages Site Web et les outils du compte.
const loadSiteWebSettings = useCallback(async () => {
  const requestSeq = ++siteConfigRequestSeqRef.current;
  setSiteConnectionsReady(false);
  setBubbleAccessReady(false);
  const supabase = createClient();
  const { data: authData } = await supabase.auth.getUser();
  const user = authData?.user;
  if (!user || requestSeq !== siteConfigRequestSeqRef.current) {
    if (!user) setSiteConnectionsReady(true);
    return;
  }

  const [profileRes, bubbleAccessEnsureRes, channelStates] = await Promise.all([
    supabase
      .from("profiles")
      .select("logo_url,logo_path,company_legal_name,first_name,last_name,phone,contact_email")
      .eq("user_id", resolveActiveBrowserUserId(user.id))
      .maybeSingle(),
    fetch("/api/bubble-access/ensure", { method: "GET", cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .catch(() => null),
    refreshOfficialChannelStates(),
  ]);
  if (requestSeq !== siteConfigRequestSeqRef.current) return;

  const bubbleAccessMapPayload =
    bubbleAccessEnsureRes?.bubbleAccessMap &&
    typeof bubbleAccessEnsureRes.bubbleAccessMap === "object" &&
    !Array.isArray(bubbleAccessEnsureRes.bubbleAccessMap)
      ? bubbleAccessEnsureRes.bubbleAccessMap as Record<string, unknown>
      : null;
  const hasAuthoritativeBubbleAccess = bubbleAccessMapPayload !== null;
  const nextBubbleAccessMap =
    bubbleAccessMapPayload
      ? buildBubbleAccessMap(Object.entries(bubbleAccessMapPayload).map(([bubble_key, enabled]) => ({
          bubble_key,
          enabled: Boolean(enabled),
        })))
      : createUnverifiedBubbleAccessMap();

  setBubbleAccessMap(nextBubbleAccessMap);
  if (hasAuthoritativeBubbleAccess) {
    setBubbleAccessReady(true);

    writeCachedBubbleAccessMap(nextBubbleAccessMap);
  }

  const profile = profileRes.data as any | null;
  const resolvedProfileLogo = await resolveProfileLogoUrl(supabase, {
    logo_path: profile?.logo_path ?? null,
    logo_url: profile?.logo_url ?? null,
  });
  if (requestSeq !== siteConfigRequestSeqRef.current) return;

  const nextInrBadgeProfile: InrBadgeProfileSummary = {
    userId: resolveActiveBrowserUserId(user.id),
    logoUrl: resolvedProfileLogo.logoUrl || "",
    companyLegalName: String(profile?.company_legal_name ?? ""),
    firstName: String(profile?.first_name ?? ""),
    lastName: String(profile?.last_name ?? ""),
    phone: String(profile?.phone ?? ""),
    contactEmail: String(profile?.contact_email ?? ""),
  };

  setInrBadgeProfile(nextInrBadgeProfile);
  mergeCachedDashboardChannelState({ inrBadgeProfile: nextInrBadgeProfile });

  const proRes = await supabase
      .from("pro_tools_configs")
      .select("settings")
      .eq("user_id", resolveActiveBrowserUserId(user.id))
      .maybeSingle();
  if (requestSeq !== siteConfigRequestSeqRef.current) return;

  const proCfg = (proRes.data as any | null) ?? null;
  type SettingsRow = { settings?: any | null } | null;
  const proSettingsObj = (proCfg as SettingsRow)?.settings ?? {};

  const siteWebObj = (proSettingsObj as any)?.site_web ?? {};
  let siteWebSettingsTextValue = "{}";
  try {
    siteWebSettingsTextValue = JSON.stringify(siteWebObj, null, 2);
  } catch {
    siteWebSettingsTextValue = "{}";
  }

  const liObj = ((proSettingsObj as any)?.linkedin ?? {}) as any;
  const inrSearchObj = ((proSettingsObj as any)?.inrSearch ?? {}) as any;
  const inrSearchSlug = String(inrSearchObj?.slug ?? "").trim();
  const inrSearchUrlValue = inrSearchObj?.enabled && inrSearchSlug
    ? `${getRuntimeInrSearchOrigin()}/entreprises/${inrSearchSlug}`
    : "";

  const nextState: Record<string, any> = {
    // A transient network failure must keep the last server-confirmed
    // connection state. A later successful read repairs this cache naturally.
    ...(readCachedDashboardChannelState() ?? {}),

    siteWebSettingsText: siteWebSettingsTextValue,
    siteWebUrl: (siteWebObj as any)?.url ?? "",
    siteWebSavedUrl: (siteWebObj as any)?.url ?? "",
    siteWebGa4MeasurementId: (siteWebObj as any)?.ga4?.measurement_id ?? "",
    siteWebGa4PropertyId: String((siteWebObj as any)?.ga4?.property_id ?? ""),
    siteWebGscProperty: (siteWebObj as any)?.gsc?.property ?? "",
    siteWebActusLayout: normalizeActusLayout((siteWebObj as any)?.actus_widget?.layout),
    siteWebActusLimit: [3, 5, 10].includes(Number((siteWebObj as any)?.actus_widget?.limit)) ? Number((siteWebObj as any)?.actus_widget?.limit) : 5,
    siteWebActusFont: (["site", "inter", "poppins", "montserrat", "lora"] as const).includes((siteWebObj as any)?.actus_widget?.font as never) ? (siteWebObj as any)?.actus_widget?.font as ActusFont : "site" as ActusFont,
    siteWebActusDesign: normalizeActusDesign((siteWebObj as any)?.actus_widget?.design),
    siteWebActusTheme: normalizeActusTheme((siteWebObj as any)?.actus_widget?.theme),
    siteWebActusAccent: normalizeActusAccent((siteWebObj as any)?.actus_widget?.accent),
    // Les miroirs OAuth ne fournissent plus ni état ni identité de canal.
    // Seule la préférence d'affichage LinkedIn reste locale.
    linkedinShareToPersonalProfile: liObj?.shareToPersonalProfile === true || liObj?.shareToPersonalProfile === "true",
    inrSearchConnected: Boolean(inrSearchObj?.enabled && inrSearchSlug),
    inrSearchUrl: inrSearchUrlValue,
    inrSearchDirectoryEnabled: isInrDirectoryEnabled(proSettingsObj),
    inrBadgeProfile: nextInrBadgeProfile,
  };

  try {
    const states = channelStates as any;
    if (states) {
      // The server state is the sole connection authority once loaded.
      // Saved IDs are configuration, not proof of a live Google binding.

      nextState.siteWebGa4Connected = states?.site_web?.ga4 === true;
      nextState.siteWebGscConnected = states?.site_web?.gsc === true;
      Object.assign(nextState, confirmedChannelStateRef.current ?? {});
    } else {
      const [webGa4, webGsc] = await Promise.all([
        fetchGoogleConnected("site_web", "ga4"),
        fetchGoogleConnected("site_web", "gsc"),
      ]);
      if (requestSeq !== siteConfigRequestSeqRef.current) return;
      if (typeof webGa4 === "boolean") nextState.siteWebGa4Connected = webGa4;
      if (typeof webGsc === "boolean") nextState.siteWebGscConnected = webGsc;
    }
  } catch {
    if (requestSeq !== siteConfigRequestSeqRef.current) return;
  }

  if (requestSeq !== siteConfigRequestSeqRef.current) return;
  // A newer confirmation wins over this settings request, including GA4/GSC.
  Object.assign(nextState, confirmedChannelStateRef.current ?? {});
  writeCachedDashboardChannelState(nextState);
  applyDashboardChannelState(nextState, { markReady: true });
}, [applyDashboardChannelState, fetchGoogleConnected, refreshOfficialChannelStates]);

useEffect(() => {
  loadSiteWebSettings();
}, [loadSiteWebSettings]);

useEffect(() => {
  const refreshCanonicalState = () => {
    if (document.visibilityState !== "hidden") void refreshOfficialChannelStates();
  };
  const retryIfNeeded = () => {
    if (!canonicalChannelStatesReadyRef.current) refreshCanonicalState();
  };
  const handleVisibility = () => {
    if (document.visibilityState === "visible") refreshCanonicalState();
  };
  const retryTimer = window.setInterval(retryIfNeeded, 8_000);
  const pollingTimer = window.setInterval(refreshCanonicalState, 30_000);
  window.addEventListener("online", refreshCanonicalState);
  window.addEventListener("focus", refreshCanonicalState);
  document.addEventListener("visibilitychange", handleVisibility);
  return () => {
    window.clearInterval(retryTimer);
    window.clearInterval(pollingTimer);
    window.removeEventListener("online", refreshCanonicalState);
    window.removeEventListener("focus", refreshCanonicalState);
    document.removeEventListener("visibilitychange", handleVisibility);
  };
}, [refreshOfficialChannelStates]);

useEffect(() => {
  const refreshProfileDependentChannels = () => {
    void loadSiteWebSettings();
  };

  window.addEventListener(PUBLIC_PROFILE_DATA_SAVED_EVENT, refreshProfileDependentChannels);
  return () => {
    window.removeEventListener(PUBLIC_PROFILE_DATA_SAVED_EVENT, refreshProfileDependentChannels);
  };
}, [loadSiteWebSettings]);

const savedSiteWebUrlMeta = normalizeSiteUrl(siteWebSavedUrl);

const draftSiteWebUrlMeta = normalizeSiteUrl(siteWebUrl);

// ✅ UX : Google ne devient connectable qu'une fois un vrai lien enregistré

const siteWebStaticPublicUrl = !savedSiteWebUrlMeta
  ? readDashboardStaticSitePresence(siteWebStaticPresence, activeAccountId)?.url || "" : "";
const hasSiteWebUrl = !!savedSiteWebUrlMeta || !!siteWebStaticPublicUrl;

const canConnectSiteWebGoogle = !!savedSiteWebUrlMeta;

const inrBadgeProfileCheckReady = nativeChannelStates !== null;
const inrBadgeProfileReady = nativeChannelStates?.inrbadge.published === true;

const siteWebProgressCount = (hasSiteWebUrl ? 1 : 0) + (savedSiteWebUrlMeta && siteWebGa4Connected ? 1 : 0) + (savedSiteWebUrlMeta && siteWebGscConnected ? 1 : 0);

const siteWebAllGreen = siteWebProgressCount === 3;

// Le Site Web représente la présence web du compte. Mails ne
// complète la jauge qu'avec le pack Premium, même si une ancienne connexion
// reste enregistrée après un retour au pack Standard.
const channelPowerConnected: Record<DashboardSetupChannelKey, boolean> = {
  inrbadge: inrBadgeProfileReady,
  inr_directory: nativeChannelStates?.inr_directory.published === true,
  site_web: hasSiteWebUrl,
  gmb: Boolean(gmbConnected && gmbConnectionStatus !== "needs_update"),
  inr_search: Boolean(canAccessInrSearch && nativeChannelStates?.inr_search.published),
  facebook: Boolean(facebookPageConnected && facebookConnectionStatus !== "needs_update"),
  instagram: Boolean(instagramConnected && instagramConnectionStatus !== "needs_update"),
  snapchat: snapchatAccess && socialConnections.snapchat.connected,
  bluesky: premiumSocialAccess && socialConnections.bluesky.connected,
  dailymotion: premiumSocialAccess && socialConnections.dailymotion.connected,
  threads: Boolean(metaPilotEnabled && threadsConnected && threadsConnectionStatus !== "needs_update"),
  linkedin: Boolean(linkedinConnected && linkedinConnectionStatus !== "needs_update"),
  tiktok: Boolean(tiktokConnected && !tiktokRequiresUpdate),
  youtube_shorts: Boolean(youtubeShortsConnected && !youtubeShortsRequiresUpdate),
  pinterest: Boolean(canAccessPinterest && pinterestConnected && !pinterestRequiresUpdate),
  x: Boolean(canAccessX && xConnected && xConnectionStatus !== "needs_update" && !xRequiresUpdate),
  mails: Boolean(!isStandardEdition && mailAccountsConnectedCount > 0 && !mailAccountsRequireUpdate),

};

const channelPowerSetup = getDashboardChannelPowerSetup(metaPilotEnabled, premiumSocialAccess, xChannelAccess, snapchatAccess);
const generatorPowerSteps = channelPowerSetup.map((channel) => ({
  key: channel.key,
  label: channel.key,
  shortLabel: channel.key,
  weight: channel.weight,
  completed: channelPowerConnected[channel.key],
}));

const computedGeneratorPower = computeDashboardChannelPower(channelPowerSetup.map((channel) => ({ weight: channel.weight, completed: channelPowerConnected[channel.key] })));
const availableGeneratorPowerMax = computeDashboardChannelPower(channelPowerSetup.map((channel) => ({
  weight: channel.weight,
  completed: channel.key !== "mails" || !isStandardEdition,
})));
const generatorPowerReady = siteConnectionsReady
  && profileCheckReady
  && officialChannelStatesReady
  && inrSearchConnected !== null
  && !generatorPowerRevalidating;

// La valeur visible est toujours la dernière puissance confirmée.
// Pendant un retour OAuth, une connexion ou une déconnexion, les états des
// canaux peuvent arriver en plusieurs vagues : on ne montre jamais ces valeurs
// transitoires et on ne les écrit jamais dans le cache.
const generatorPowerIsSettling = generatorPowerReady && storedGeneratorPower !== computedGeneratorPower;
// Recalculer les confirmations en cache avec les canaux et les poids actuels avant le premier affichage.
const cachedSteps = displayedGeneratorPowerSnapshot?.completedStepKeys;
const displayedGeneratorPower = (!generatorPowerReady || generatorPowerIsSettling) && cachedSteps && storedGeneratorPower === displayedGeneratorPowerSnapshot?.power
  ? computeDashboardChannelPower(channelPowerSetup.map(({ key, weight }) => ({
      weight, completed: (key !== "mails" || !isStandardEdition) && cachedSteps.includes(key),
    })))
  : storedGeneratorPower;
const generatorPower = clampDashboardChannelPowerForAccess(displayedGeneratorPower, availableGeneratorPowerMax);
const computedNextGeneratorPowerStep = generatorPowerSteps.find((step) => !step.completed) ?? null;
const computedRemainingGeneratorPowerSteps = generatorPowerSteps.filter((step) => !step.completed).length;
const computedGeneratorPowerSnapshot: GeneratorPowerSnapshot = {
  power: computedGeneratorPower,
  completedStepKeys: generatorPowerSteps.filter((step) => step.completed).map((step) => step.key),
  nextStepKey: computedNextGeneratorPowerStep?.key ?? null,
  remainingSteps: computedRemainingGeneratorPowerSteps,
};
const computedGeneratorPowerSnapshotSignature = JSON.stringify(computedGeneratorPowerSnapshot);
const displayedGeneratorPowerSnapshotSignature = displayedGeneratorPowerSnapshot
  ? JSON.stringify(displayedGeneratorPowerSnapshot)
  : "";
const confirmedGeneratorPowerSnapshot = displayedGeneratorPowerSnapshot?.power === storedGeneratorPower
  ? displayedGeneratorPowerSnapshot
  : null;
const displayedGeneratorPowerSteps = (!generatorPowerReady || generatorPowerIsSettling) && confirmedGeneratorPowerSnapshot
  ? generatorPowerSteps.map((step) => ({
      ...step,
      completed: (step.key !== "mails" || !isStandardEdition) && confirmedGeneratorPowerSnapshot.completedStepKeys.includes(step.key),
    }))
  : generatorPowerSteps;
useEffect(() => {
  if (!generatorPowerIsSettling) return;

  const settleTimer = window.setTimeout(() => {
    setDisplayedGeneratorPower(computedGeneratorPower);
    try {
      writeUiCacheValue(GENERATOR_POWER_CACHE_KEY, String(computedGeneratorPower));
    } catch {
      // ignore browser storage failures
    }
  }, GENERATOR_POWER_SETTLE_MS);

  return () => window.clearTimeout(settleTimer);
}, [computedGeneratorPower, generatorPowerIsSettling]);

useEffect(() => {
  if (!generatorPowerReady || generatorPowerIsSettling) return;
  if (displayedGeneratorPowerSnapshotSignature === computedGeneratorPowerSnapshotSignature) return;

  const nextSnapshot = sanitizeGeneratorPowerSnapshot(
    JSON.parse(computedGeneratorPowerSnapshotSignature),
  );
  if (!nextSnapshot) return;
  setDisplayedGeneratorPowerSnapshot(nextSnapshot);
  writeCachedGeneratorPowerSnapshot(nextSnapshot);
}, [
  computedGeneratorPowerSnapshotSignature,
  displayedGeneratorPowerSnapshotSignature,
  generatorPowerIsSettling,
  generatorPowerReady,
]);

const applyGeneratorCacheToState = useCallback(() => {
    const mergedPayload = readGeneratorCache()?.payload;
    if (!mergedPayload || typeof mergedPayload !== "object") return false;

    setKpis(mergedPayload as any);
    const oppMonth = Number((mergedPayload as any)?.details?.opportunities?.month);
    if (Number.isFinite(oppMonth)) {
      setOppTotal(oppMonth);
      try {
        writeUiCacheValue(DASHBOARD_CACHE_KEYS.opportunityTotal, String(oppMonth));
      } catch {
        // ignore
      }
    }

    return true;
  }, []);

  useEffect(() => {
    if (!channelBlocks) return;

    const hasActiveGeneratorSource = DASHBOARD_CHANNEL_KEYS.some((channel) => {
      const block = channelBlocks[channel];
      const connection = block?.connection;
      if (!connection) return false;
      if (connection.requiresUpdate || connection.connectionStatus === "needs_update") return false;
      if (channel === "site_web") {
        return Boolean(connection.statsConnected);
      }
      return Boolean(connection.connected);
    });

    if (hasActiveGeneratorSource) return;

    syncGeneratorOpportunitiesFromStatsSummary({
      byCube: {},
      estimatedByCube: {},
      syncedAt: Date.now(),
      snapshotDate: expectedUiSnapshotDate(),
      channelBlocks,
    });
    applyGeneratorCacheToState();
  }, [applyGeneratorCacheToState, channelBlocks]);

  const notifyGeneratorRefresh = useCallback((at?: number, channels?: readonly DashboardChannelKey[]) => {
    if (typeof window === "undefined") return;
    const syncAt = Number.isFinite(Number(at)) ? Number(at) : Date.now();
    const normalizedChannels = Array.isArray(channels)
      ? Array.from(new Set(channels.filter((channel): channel is DashboardChannelKey => typeof channel === "string" && channel.length > 0)))
      : [];

    if (normalizedChannels.length) {
      for (const channel of normalizedChannels) {
        window.dispatchEvent(new CustomEvent("inrcy:generator-channel-updated", { detail: { channel, at: syncAt } }));
      }
    }

    window.dispatchEvent(new CustomEvent("inrcy:generator-channels-updated", {
      detail: { at: syncAt, channels: normalizedChannels.length ? normalizedChannels : DASHBOARD_CHANNEL_KEYS },
    }));
  }, []);

const refreshKpis = useCallback(async (options?: { fresh?: boolean; syncedAt?: number; silent?: boolean }) => {
    const requestSeq = ++kpisRequestSeqRef.current;
    const fresh = options?.fresh === true;
    const silent = options?.silent === true;
    if (!silent || !kpis) setKpisLoading(true);
    try {
      const params = new URLSearchParams();
      const snapshotDate = expectedUiSnapshotDate();
      if (fresh) params.set("fresh", "1");
      if (snapshotDate) params.set("snapshotDate", snapshotDate);
      const url = `/api/metrics/summary${params.toString() ? `?${params.toString()}` : ""}`;
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) {
        if (res.status === 404) {
          if (requestSeq !== kpisRequestSeqRef.current) return;
          return;
        }
        throw new Error(`KPIs fetch failed: ${res.status}`);
      }
      const json = await res.json();
      if (requestSeq !== kpisRequestSeqRef.current) return;
      setKpis(json);
      const oppMonth = Number(json?.details?.opportunities?.month);
      if (Number.isFinite(oppMonth)) {
        setOppTotal(oppMonth);
        try {
          writeUiCacheValue(DASHBOARD_CACHE_KEYS.opportunityTotal, String(oppMonth));
        } catch {
          // ignore
        }
      }
      try {
        const syncedAt = Number.isFinite(Number(options?.syncedAt)) ? Number(options?.syncedAt) : Date.now();
        const responseSnapshotDate = typeof json?.meta?.snapshotDate === "string" ? json.meta.snapshotDate : null;
        writeUiCacheValue(DASHBOARD_CACHE_KEYS.generatorKpis, JSON.stringify({ syncedAt, snapshotDate: responseSnapshotDate || snapshotDate || null, payload: json }));
        notifyGeneratorRefresh(syncedAt, DASHBOARD_CHANNEL_KEYS);
      } catch {
        // ignore
      }
    } catch (err) {
      if (requestSeq !== kpisRequestSeqRef.current) return;
      reportHandledClientError(err, "dashboard-kpis");
      // Keep the last known KPIs to avoid a visual "blink".
      // If nothing exists yet, we'll display 0.
    } finally {
      if (requestSeq === kpisRequestSeqRef.current && (!silent || !kpis)) {
        setKpisLoading(false);
      }
    }
  }, [kpis, notifyGeneratorRefresh]);

  const warmInrStatsUi = useCallback(async (options?: {
    syncedAt?: number;
    fresh?: boolean;
    targetPeriods?: StatsWarmPeriod[];
    syncByPeriod?: Partial<Record<StatsWarmPeriod, number>>;
  }) => {
    if (typeof window === "undefined") return;

    const periods: StatsWarmPeriod[] = options?.targetPeriods?.length ? options.targetPeriods : [7, 30];
    const syncAt = Number.isFinite(Number(options?.syncedAt)) ? Number(options?.syncedAt) : Date.now();
    const fresh = options?.fresh === true;
    const syncByPeriod = options?.syncByPeriod || {};

    await Promise.allSettled(
      periods.map(async (days) => {
        const params = new URLSearchParams({ days: String(days) });
        const expectedSnapshotDate = expectedUiSnapshotDate();
        if (fresh) params.set("fresh", "1");
        if (expectedSnapshotDate) params.set("snapshotDate", expectedSnapshotDate);
        const res = await fetch(`/api/stats/dashboard-bulk?${params.toString()}`, {
          cache: "no-store",
          credentials: "include",
        });
        if (!res.ok) {
          throw new Error(`iNrStats warmup failed: ${res.status}`);
        }

        const json = await res.json().catch(() => null);
        const overviews = json?.overviews;
        const opportunities = json?.opportunities;
        const blocks = json?.blocks;
        const snapshotDate = typeof json?.meta?.snapshotDate === "string" ? json.meta.snapshotDate : getOverviewSnapshotDate(overviews) || expectedSnapshotDate;

        if (!overviews || typeof overviews !== "object") return;

        const normalizedBlocks = blocks && typeof blocks === "object" ? (blocks as InrstatsChannelBlocksByChannel) : null;

        try {
          writeUiCacheValue(
            statsCubeSessionKey(days),
            JSON.stringify({ syncedAt: Number.isFinite(Number(syncByPeriod[days])) ? Number(syncByPeriod[days]) : syncAt, snapshotDate, overviews, blocks: normalizedBlocks })
          );
        } catch {
          // ignore
        }

        if (normalizedBlocks) {
          setChannelBlocks(normalizedBlocks);
        }

        try {
          writeUiCacheValue(
            statsSummarySessionKey(days),
            JSON.stringify({
              syncedAt: Number.isFinite(Number(syncByPeriod[days])) ? Number(syncByPeriod[days]) : syncAt,
              snapshotDate,
              total: Number(opportunities?.total ?? 0),
              byCube: opportunities?.byCube ?? {},
              profile: json?.profile ?? {},
              estimatedByCube: json?.estimatedByCube ?? {},
            })
          );
        } catch {
          // ignore
        }

        if (days === 30) {
          syncGeneratorOpportunitiesFromStatsSummary({
            byCube: opportunities?.byCube ?? {},
            estimatedByCube: json?.estimatedByCube ?? {},
            profile: json?.profile ?? {},
            syncedAt: Number.isFinite(Number(syncByPeriod[days])) ? Number(syncByPeriod[days]) : syncAt,
            snapshotDate,
            channelBlocks: normalizedBlocks ?? undefined,
          });
          applyGeneratorCacheToState();
        }
      })
    );
  }, [applyGeneratorCacheToState]);

  const refreshTimersRef = useRef<number[]>([]);
  const lastGeneratorRefreshAtRef = useRef(0);
  const lastServerCacheCheckAtRef = useRef(0);
  const serverCacheCheckPromiseRef = useRef<Promise<void> | null>(null);
  const inFlightStatsChannelRefreshesRef = useRef<Partial<Record<DashboardChannelKey, Promise<ChannelStatsRefreshResult>>>>({});
  const lastStatsChannelRefreshAtRef = useRef<Partial<Record<DashboardChannelKey, number>>>({});
  const inFlightGeneratorChannelRefreshesRef = useRef<Partial<Record<DashboardChannelKey, Promise<GeneratorChannelRefreshResult>>>>({});
  const lastGeneratorChannelRefreshAtRef = useRef<Partial<Record<DashboardChannelKey, number>>>({});
  const channelResponseGateRef = useRef(createLatestChannelResponseGate<DashboardChannelKey>());

  const clearScheduledGeneratorRefreshes = useCallback(() => {
    refreshTimersRef.current.forEach((timerId) => window.clearTimeout(timerId));
    refreshTimersRef.current = [];
  }, []);

  const applyChannelRefreshPayload = useCallback((channel: DashboardChannelKey, payload: {
    periods?: Partial<Record<string, { block?: InrstatsChannelBlock; overview?: unknown; syncedAt?: number; snapshotDate?: string | null }>>;
  } | null | undefined, fallbackSyncAt?: number) => {
    const syncAt = Number.isFinite(Number(fallbackSyncAt)) ? Number(fallbackSyncAt) : Date.now();
    let preferredBlock: InrstatsChannelBlock | null = null;
    let latestSyncAt = syncAt;

    for (const period of [7, 30] as StatsWarmPeriod[]) {
      const periodPayload = payload?.periods?.[String(period)];
      const block = periodPayload?.block;
      if (!block || typeof block !== "object") continue;

      const periodSyncAt = Number.isFinite(Number(periodPayload?.syncedAt)) ? Number(periodPayload?.syncedAt) : (block.syncAt ?? syncAt);
      latestSyncAt = Math.max(latestSyncAt, periodSyncAt);

      mergeChannelBlockIntoCachedSnapshots({
        period,
        channel,
        block,
        overview: periodPayload?.overview,
        syncedAt: periodSyncAt,
        snapshotDate: typeof periodPayload?.snapshotDate === "string" ? periodPayload.snapshotDate : block.snapshotDate ?? null,
      });

      if (period === 30 || !preferredBlock) {
        preferredBlock = block;
      }
    }

    if (preferredBlock) {
      setChannelBlocks((previous) => ({
        ...(previous ?? createEmptyChannelBlocks()),
        [channel]: preferredBlock as InrstatsChannelBlock,
      }));
      markChannelsSynced([channel], latestSyncAt);
    }

    return { preferredBlock, syncAt: latestSyncAt };
  }, []);

  const updateChannelBlockLocally = useCallback((
    channel: DashboardChannelKey,
    updater: (current: InrstatsChannelBlock) => InrstatsChannelBlock,
  ) => {
    const currentBlocks = channelBlocksRef.current ?? createEmptyChannelBlocks();
    const currentBlock = currentBlocks[channel] ?? createEmptyChannelBlock(channel);
    const nextBlock = updater({
      ...currentBlock,
      capturedLeads: (currentBlock as Partial<InrstatsChannelBlock>).capturedLeads ?? { week: 0, month: 0 },
      connection: { ...currentBlock.connection },
    });
    const nextSyncAt = Number.isFinite(Number(nextBlock.syncAt)) ? Number(nextBlock.syncAt) : Date.now();
    const nextBlocks = { ...currentBlocks, [channel]: nextBlock };

    channelBlocksRef.current = nextBlocks;
    setChannelBlocks(nextBlocks);

    for (const period of [7, 30] as StatsWarmPeriod[]) {
      mergeChannelBlockIntoCachedSnapshots({
        period,
        channel,
        block: nextBlock,
        syncedAt: nextSyncAt,
        snapshotDate: nextBlock.snapshotDate ?? expectedUiSnapshotDate(),
      });
    }

    notifyStatsRefresh(nextSyncAt, [channel]);
    return nextBlock;
  }, [notifyStatsRefresh]);

  const patchChannelConnectionLocally = useCallback((
    channel: DashboardChannelKey,
    patch: Partial<InrstatsChannelBlock["connection"]>,
    options?: { clearData?: boolean; clearError?: boolean },
  ) => {
    // Supersede canonical/statistics reads started before this confirmed write.
    officialChannelStatesRequestSeqRef.current += 1;
    channelResponseGateRef.current.begin(channel);
    setGeneratorPowerRevalidating(false);
    const { normalizedPatch, requiresUpdate } = normalizeDashboardConnectionPatch(patch);

    if (typeof normalizedPatch.connected === "boolean") {
      if (channel === "gmb") setGmbConnected(normalizedPatch.connected);
      if (channel === "facebook") setFacebookPageConnected(normalizedPatch.connected);
      if (channel === "instagram") setInstagramConnected(normalizedPatch.connected);
      if (channel === "linkedin") setLinkedinConnected(normalizedPatch.connected);
      if (channel === "youtube_shorts") setYoutubeShortsConnected(normalizedPatch.connected);
      if (channel === "pinterest") setPinterestConnected(normalizedPatch.connected);
    }
    if (channel === "x" && typeof normalizedPatch.connected === "boolean") setXConnected(normalizedPatch.connected);
    if (typeof normalizedPatch.accountConnected === "boolean") {
      if (channel === "gmb") setGmbAccountConnected(normalizedPatch.accountConnected);
      if (channel === "facebook") setFacebookAccountConnected(normalizedPatch.accountConnected);
      if (channel === "instagram") setInstagramAccountConnected(normalizedPatch.accountConnected);
      if (channel === "linkedin") setLinkedinAccountConnected(normalizedPatch.accountConnected);
    }
    if (channel === "gmb" && typeof normalizedPatch.configured === "boolean") {
      setGmbConfigured(normalizedPatch.configured);
    }
    if (isConnectionStatus(normalizedPatch.connectionStatus)) {
      if (channel === "gmb") setGmbConnectionStatus(normalizedPatch.connectionStatus);
      if (channel === "facebook") setFacebookConnectionStatus(normalizedPatch.connectionStatus);
      if (channel === "instagram") setInstagramConnectionStatus(normalizedPatch.connectionStatus);
      if (channel === "linkedin") setLinkedinConnectionStatus(normalizedPatch.connectionStatus);
    }
    if (channel === "tiktok") setTiktokRequiresUpdate(requiresUpdate);
    if (channel === "youtube_shorts") setYoutubeShortsRequiresUpdate(requiresUpdate);
    if (channel === "pinterest") setPinterestRequiresUpdate(requiresUpdate);

    const cachePatch = projectDashboardConnectionCachePatch(
      channel, normalizedPatch, requiresUpdate,
      channel === "site_web" ? readCachedDashboardChannelState() : null,
    );
    if (Object.keys(cachePatch).length) {
      const previous = confirmedChannelStateRef.current ?? readCachedDashboardChannelState() ?? {};
      const changed = Object.keys(cachePatch).some(key => JSON.stringify(previous[key]) !== JSON.stringify(cachePatch[key]));
      mergeCachedDashboardChannelState(cachePatch);
      confirmedChannelStateRef.current = { ...(confirmedChannelStateRef.current ?? {}), ...cachePatch };
      confirmedChannelAccountRef.current = getActiveBrowserUserId();
      if (changed) window.dispatchEvent(new CustomEvent("inrcy:channel-connection-updated", { detail: { channel, accountId: getActiveBrowserUserId() } }));
    }

    return updateChannelBlockLocally(channel, (current) => projectDashboardConnectionBlock(
      current, normalizedPatch, options, Date.now(), expectedUiSnapshotDate(),
    ));
  }, [
    setFacebookConnectionStatus,
    setFacebookAccountConnected,
    setFacebookPageConnected,
    setGmbAccountConnected,
    setGmbConfigured,
    setGmbConnected,
    setGmbConnectionStatus,
    setInstagramAccountConnected,
    setInstagramConnected,
    setInstagramConnectionStatus,
    setLinkedinAccountConnected,
    setLinkedinConnected,
    setLinkedinConnectionStatus,
    setPinterestConnected,
    setPinterestRequiresUpdate,
    setTiktokRequiresUpdate,
    setYoutubeShortsConnected,
    setYoutubeShortsRequiresUpdate,
    updateChannelBlockLocally,
  ]);
  patchChannelConnectionLocallyRef.current = patchChannelConnectionLocally;

  const refreshChannelBlocksFromApi = useCallback(async (channel: DashboardChannelKey, fallbackSyncAt?: number, options?: ChannelRefreshOptions) => {
    const forceFresh = options?.forceFresh === true;
    const inFlight = inFlightStatsChannelRefreshesRef.current[channel];
    if (inFlight && !forceFresh) return inFlight;

    const responseToken = options?.responseToken ?? channelResponseGateRef.current.capture(channel);
    if (!channelResponseGateRef.current.isCurrent(channel, responseToken)) {
      return { preferredBlock: null, syncAt: Date.now() };
    }

    const now = Date.now();
    const dedupeMs = Number.isFinite(Number(options?.dedupeMs)) ? Number(options?.dedupeMs) : CHANNEL_REFRESH_DEDUP_MS;
    const lastRefreshAt = Number(lastStatsChannelRefreshAtRef.current[channel] ?? 0);

    if (!options?.force && lastRefreshAt > 0 && now - lastRefreshAt < dedupeMs) {
      return { preferredBlock: null, syncAt: lastRefreshAt };
    }

    const job = (async (): Promise<ChannelStatsRefreshResult> => {
      lastStatsChannelRefreshAtRef.current[channel] = Date.now();

      const json = await fetchSharedDashboardRefreshJson<{
        periods?: Partial<Record<string, { block?: InrstatsChannelBlock; overview?: unknown; syncedAt?: number; snapshotDate?: string | null }>>;
      } | null>(
        forceFresh
          ? `stats-channel:${channel}:fresh:${responseToken.scopeGeneration}:${responseToken.generation}`
          : `stats-channel:${channel}`,
        "/api/stats/channel-refresh",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ channel }),
          cache: "no-store",
          credentials: "include",
        },
        { reuseMs: forceFresh ? 0 : options?.force ? 1_500 : dedupeMs },
      );

      if (!channelResponseGateRef.current.isCurrent(channel, responseToken)) {
        return { preferredBlock: null, syncAt: Date.now() };
      }
      const applied = applyChannelRefreshPayload(channel, json, fallbackSyncAt);
      lastStatsChannelRefreshAtRef.current[channel] = Number.isFinite(Number(applied.syncAt)) ? Number(applied.syncAt) : Date.now();
      return applied;
    })();

    inFlightStatsChannelRefreshesRef.current[channel] = job;

    try {
      return await job;
    } finally {
      if (inFlightStatsChannelRefreshesRef.current[channel] === job) {
        delete inFlightStatsChannelRefreshesRef.current[channel];
      }
    }
  }, [applyChannelRefreshPayload]);

  const refreshAllChannelBlocksFromApi = useCallback(async (fallbackSyncAt?: number, options?: ChannelRefreshOptions) => {
    for (const channel of DASHBOARD_CHANNEL_KEYS) {
      await refreshChannelBlocksFromApi(channel, fallbackSyncAt, options);
    }
  }, [refreshChannelBlocksFromApi]);

  const applyGeneratorChannelRefreshPayload = useCallback((channel: DashboardChannelKey, payload: {
    syncAt?: number;
    generator?: {
      block?: {
        channel?: DashboardChannelKey;
        leads?: { today?: number; week?: number; month?: number };
        opportunities?: { month?: number };
        estimatedValue?: number;
        syncAt?: number | null;
        snapshotDate?: string | null;
        live?: boolean;
        error?: string | null;
      };
      details?: { profile?: unknown };
      meta?: { snapshotDate?: string | null; live?: boolean };
    };
  } | null | undefined, fallbackSyncAt?: number) => {
    const block = payload?.generator?.block;
    if (!block || typeof block !== "object") {
      return { block: null, syncAt: Number.isFinite(Number(fallbackSyncAt)) ? Number(fallbackSyncAt) : Date.now() };
    }

    const syncAt = Number.isFinite(Number(payload?.syncAt))
      ? Number(payload?.syncAt)
      : Number.isFinite(Number(fallbackSyncAt))
        ? Number(fallbackSyncAt)
        : Date.now();
    const resolvedSnapshotDate = typeof payload?.generator?.meta?.snapshotDate === "string"
      ? payload.generator.meta.snapshotDate
      : (typeof block.snapshotDate === "string" ? block.snapshotDate : expectedUiSnapshotDate());

    mergeGeneratorChannelBlockIntoCachedKpis({
      channel,
      block: {
        channel,
        leads: {
          today: Math.max(0, Math.round(Number(block.leads?.today ?? 0))),
          week: Math.max(0, Math.round(Number(block.leads?.week ?? 0))),
          month: Math.max(0, Math.round(Number(block.leads?.month ?? 0))),
        },
        opportunities: {
          month: Math.max(0, Math.round(Number(block.opportunities?.month ?? 0))),
        },
        estimatedValue: Math.max(0, Math.round(Number(block.estimatedValue ?? 0))),
        syncAt,
        snapshotDate: resolvedSnapshotDate ?? null,
        live: typeof payload?.generator?.meta?.live === "boolean" ? payload.generator.meta.live : Boolean(block.live),
        error: typeof block.error === "string" ? block.error : null,
      },
      syncedAt: syncAt,
      snapshotDate: resolvedSnapshotDate ?? null,
      live: typeof payload?.generator?.meta?.live === "boolean" ? payload.generator.meta.live : Boolean(block.live),
      profile: payload?.generator?.details?.profile,
    });

    applyGeneratorCacheToState();
    notifyGeneratorRefresh(syncAt, [channel]);

    return { block, syncAt };
  }, [applyGeneratorCacheToState, notifyGeneratorRefresh]);

  const refreshGeneratorChannelFromApi = useCallback(async (channel: DashboardChannelKey, fallbackSyncAt?: number, options?: ChannelRefreshOptions) => {
    const forceFresh = options?.forceFresh === true;
    const inFlight = inFlightGeneratorChannelRefreshesRef.current[channel];
    if (inFlight && !forceFresh) return inFlight;

    const responseToken = options?.responseToken ?? channelResponseGateRef.current.capture(channel);
    if (!channelResponseGateRef.current.isCurrent(channel, responseToken)) {
      return { block: null, syncAt: Date.now() };
    }

    const now = Date.now();
    const dedupeMs = Number.isFinite(Number(options?.dedupeMs)) ? Number(options?.dedupeMs) : CHANNEL_REFRESH_DEDUP_MS;
    const lastRefreshAt = Number(lastGeneratorChannelRefreshAtRef.current[channel] ?? 0);

    if (!options?.force && lastRefreshAt > 0 && now - lastRefreshAt < dedupeMs) {
      return { block: null, syncAt: lastRefreshAt };
    }

    const job = (async (): Promise<GeneratorChannelRefreshResult> => {
      lastGeneratorChannelRefreshAtRef.current[channel] = Date.now();

      const json = await fetchSharedDashboardRefreshJson<{
        syncAt?: number;
        generator?: {
          block?: {
            channel?: DashboardChannelKey;
            leads?: { today?: number; week?: number; month?: number };
            opportunities?: { month?: number };
            estimatedValue?: number;
            syncAt?: number | null;
            snapshotDate?: string | null;
            live?: boolean;
            error?: string | null;
          };
          details?: { profile?: unknown };
          meta?: { snapshotDate?: string | null; live?: boolean };
        };
      } | null>(
        forceFresh
          ? `metrics-channel:${channel}:fresh:${responseToken.scopeGeneration}:${responseToken.generation}`
          : `metrics-channel:${channel}`,
        "/api/metrics/channel-refresh",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ channel }),
          cache: "no-store",
          credentials: "include",
        },
        { reuseMs: forceFresh ? 0 : options?.force ? 1_500 : dedupeMs },
      );

      if (!channelResponseGateRef.current.isCurrent(channel, responseToken)) {
        return { block: null, syncAt: Date.now() };
      }
      const applied = applyGeneratorChannelRefreshPayload(channel, json, fallbackSyncAt);
      lastGeneratorChannelRefreshAtRef.current[channel] = Number.isFinite(Number(applied.syncAt)) ? Number(applied.syncAt) : Date.now();
      return applied;
    })();

    inFlightGeneratorChannelRefreshesRef.current[channel] = job;

    try {
      return await job;
    } finally {
      if (inFlightGeneratorChannelRefreshesRef.current[channel] === job) {
        delete inFlightGeneratorChannelRefreshesRef.current[channel];
      }
    }
  }, [applyGeneratorChannelRefreshPayload]);

  const refreshGeneratorChannelsFromApi = useCallback(async (channelsInput: readonly DashboardChannelKey[], fallbackSyncAt?: number, options?: ChannelRefreshOptions) => {
    const channels = Array.from(new Set(channelsInput.filter((channel): channel is DashboardChannelKey => typeof channel === "string" && channel.length > 0)));
    for (const channel of channels) {
      await refreshGeneratorChannelFromApi(channel, fallbackSyncAt, options);
    }
  }, [refreshGeneratorChannelFromApi]);

  const refreshAllGeneratorChannelsFromApi = useCallback(async (fallbackSyncAt?: number, options?: ChannelRefreshOptions) => {
    await refreshGeneratorChannelsFromApi(DASHBOARD_CHANNEL_KEYS, fallbackSyncAt, options);
  }, [refreshGeneratorChannelsFromApi]);

  const applyBootstrapRefresh = useCallback((bootstrap: DailyStatsRefreshBootstrapResponse) => {
    const syncAt = Number.isFinite(Number(bootstrap?.syncAt)) ? Number(bootstrap.syncAt) : Date.now();
    const bootstrapSnapshotDate = typeof bootstrap?.snapshotDate === "string"
      ? bootstrap.snapshotDate
      : expectedUiSnapshotDate();

    markDailyStatsRefreshBootstrapChecked({ snapshotDate: bootstrapSnapshotDate, checkedAt: Date.now(), syncAt });

    if (!bootstrap?.ran) {
      return { syncAt, bootstrapSnapshotDate };
    }

    const generator = bootstrap.generator;

    if (generator) {
      setKpis(generator);
      const oppMonth = Number(generator?.details?.opportunities?.month);
      if (Number.isFinite(oppMonth)) {
        setOppTotal(oppMonth);
        try {
          writeUiCacheValue(DASHBOARD_CACHE_KEYS.opportunityTotal, String(oppMonth));
        } catch {
          // ignore
        }
      }

      try {
        const generatorSnapshotDate = typeof generator?.meta?.snapshotDate === "string"
          ? generator.meta.snapshotDate
          : bootstrapSnapshotDate ?? null;
        writeUiCacheValue(
          DASHBOARD_CACHE_KEYS.generatorKpis,
          JSON.stringify({ syncedAt: syncAt, snapshotDate: generatorSnapshotDate, payload: generator })
        );
      } catch {
        // ignore
      }
    }

    for (const [periodKey, payload] of Object.entries(bootstrap.inrstats || {})) {
      const days = Number(periodKey) as StatsWarmPeriod;
      if (![7, 30].includes(days)) continue;
      const overviews = payload?.overviews;
      if (!overviews || typeof overviews !== "object") continue;
      const payloadSnapshotDate = typeof payload?.meta?.snapshotDate === "string"
        ? payload.meta.snapshotDate
        : getOverviewSnapshotDate(overviews) || bootstrapSnapshotDate || null;
      const payloadBlocks = payload?.blocks && typeof payload.blocks === "object"
        ? payload.blocks as InrstatsChannelBlocksByChannel
        : null;

      try {
        writeUiCacheValue(
          statsCubeSessionKey(days),
          JSON.stringify({ syncedAt: syncAt, snapshotDate: payloadSnapshotDate, overviews, blocks: payloadBlocks })
        );
        writeUiCacheValue(
          statsSummarySessionKey(days),
          JSON.stringify({
            syncedAt: syncAt,
            snapshotDate: payloadSnapshotDate,
            total: Number(payload?.opportunities?.total ?? 0),
            byCube: payload?.opportunities?.byCube ?? {},
            profile: payload?.profile ?? {},
            estimatedByCube: payload?.estimatedByCube ?? {},
          })
        );
      } catch {
        // ignore
      }

      if (payloadBlocks) {
        setChannelBlocks(payloadBlocks);
      }
    }

    notifyStatsRefresh(syncAt);
    return { syncAt, bootstrapSnapshotDate };
  }, [notifyStatsRefresh]);
  latestApplyBootstrapRefreshRef.current = applyBootstrapRefresh;

  const syncFromServerCacheIfNeeded = useCallback(async (force = false) => {
    if (typeof window === "undefined") return;
    const now = Date.now();
    const snapshotDate = expectedUiSnapshotDate();
    if (force) {
      if (now - lastServerCacheCheckAtRef.current < FORCED_SERVER_CACHE_CHECK_DEDUP_MS) return;
    } else {
      if (now - lastServerCacheCheckAtRef.current < 60_000) return;
      if (wasServerCacheSyncCheckedRecently("dashboard", { snapshotDate })) return;
    }
    if (serverCacheCheckPromiseRef.current) {
      await serverCacheCheckPromiseRef.current;
      return;
    }

    const job = (async () => {
      lastServerCacheCheckAtRef.current = now;
      try {
        const res = await fetch("/api/dashboard/cache-status", {
          cache: "no-store",
          credentials: "include",
        });
        if (!res.ok) return;
        const json = await res.json().catch(() => null);
        if (json?.connections?.needsRefresh === true) {
          if (now - lastAutoDailyRefreshAtRef.current < AUTO_DAILY_REFRESH_DEDUP_MS) {
            markServerCacheSyncChecked("dashboard", { snapshotDate, checkedAt: Date.now() });
            return;
          }

          lastAutoDailyRefreshAtRef.current = now;
          const bootstrap = await runDailyStatsRefreshBootstrap({ announce: false, force });
          applyBootstrapRefresh(bootstrap);
          markServerCacheSyncChecked("dashboard", { snapshotDate, checkedAt: Date.now(), syncAt: Number(bootstrap?.syncAt ?? Date.now()) });
          return;
        }

        const generatorSyncedAt = Number(json?.generator?.syncedAt ?? 0);
        const generatorChannelStatuses = json?.generator?.channels && typeof json.generator.channels === "object"
          ? json.generator.channels as Partial<Record<DashboardChannelKey, number>>
          : null;
        const localGeneratorSyncedAt = readGeneratorCache()?.syncedAt || 0;
        const staleGeneratorChannels = generatorChannelStatuses
          ? Object.entries(generatorChannelStatuses)
              .filter(([channel, serverTs]) => Number(serverTs ?? 0) > readCachedGeneratorChannelSyncAt(channel as DashboardChannelKey))
              .map(([channel]) => channel as DashboardChannelKey)
          : [];

        const periodStatuses: Partial<Record<StatsWarmPeriod, { syncedAt?: number; channels?: Partial<Record<DashboardChannelKey, number>> }>> = {
          7: json?.inrstats?.[7] ?? json?.inrstats?.["7"] ?? null,
          30: json?.inrstats?.[30] ?? json?.inrstats?.["30"] ?? null,
        };
        const periodSyncs: Partial<Record<StatsWarmPeriod, number>> = {
          7: Number(periodStatuses[7]?.syncedAt ?? 0),
          30: Number(periodStatuses[30]?.syncedAt ?? 0),
        };
        const staleChannelsByPeriod = ([7, 30] as StatsWarmPeriod[]).reduce((acc, days) => {
          const channels = periodStatuses[days]?.channels;
          acc[days] = !channels || typeof channels !== "object"
            ? []
            : Object.entries(channels)
                .filter(([channel, serverTs]) => Number(serverTs ?? 0) > readCachedChannelSyncAt(days, channel as DashboardChannelKey))
                .map(([channel]) => channel as DashboardChannelKey);
          return acc;
        }, {} as Partial<Record<StatsWarmPeriod, DashboardChannelKey[]>>);
        const stalePeriods = ([7, 30] as StatsWarmPeriod[]).filter((days) => {
          const serverTs = Number(periodSyncs[days] ?? 0);
          if (serverTs <= readInrStatsPeriodSyncAt(days)) return false;
          return readInrStatsPeriodSyncAt(days) === 0 || !(staleChannelsByPeriod[days]?.length);
        });
        const staleChannels = Array.from(new Set((([7, 30] as StatsWarmPeriod[])
          .filter((days) => !stalePeriods.includes(days))
          .flatMap((days) => staleChannelsByPeriod[days] || []))));

        const generatorChannelsToRefresh = Array.from(new Set([
          ...staleGeneratorChannels,
          ...staleChannels,
        ]));
        if (!generatorChannelsToRefresh.length && generatorSyncedAt > localGeneratorSyncedAt) {
          generatorChannelsToRefresh.push(...DASHBOARD_CHANNEL_KEYS);
        }

        await Promise.allSettled([
          generatorChannelsToRefresh.length
            ? refreshGeneratorChannelsFromApi(generatorChannelsToRefresh, generatorSyncedAt || undefined)
            : Promise.resolve(),
          stalePeriods.length
            ? warmInrStatsUi({ targetPeriods: stalePeriods, syncByPeriod: periodSyncs })
            : Promise.resolve(),
          ...staleChannels.map((channel) => refreshChannelBlocksFromApi(channel)),
        ]);
        markServerCacheSyncChecked("dashboard", { snapshotDate, checkedAt: Date.now() });
      } catch {
        // ignore lightweight sync errors
      }
    })();

    serverCacheCheckPromiseRef.current = job;
    try {
      await job;
    } finally {
      serverCacheCheckPromiseRef.current = null;
    }
  }, [applyBootstrapRefresh, refreshChannelBlocksFromApi, refreshGeneratorChannelsFromApi, warmInrStatsUi]);
  latestSyncFromServerCacheIfNeededRef.current = syncFromServerCacheIfNeeded;

  const triggerGeneratorRefresh = useCallback(async () => {
    const runSync = async () => {
      const syncAt = Date.now();
      lastGeneratorRefreshAtRef.current = syncAt;
      await Promise.allSettled([
        loadSiteWebSettings(),
        refreshAllGeneratorChannelsFromApi(syncAt, { force: true }),
        refreshAllChannelBlocksFromApi(syncAt, { force: true }),
      ]);
      notifyStatsRefresh(syncAt, DASHBOARD_CHANNEL_KEYS);
    };

    clearScheduledGeneratorRefreshes();
    await runSync();
  }, [clearScheduledGeneratorRefreshes, loadSiteWebSettings, notifyStatsRefresh, refreshAllChannelBlocksFromApi, refreshAllGeneratorChannelsFromApi]);

  const fallbackToServerSyncThenGlobal = useCallback(async () => {
    const beforeGeneratorSyncAt = Number(readGeneratorCache()?.syncedAt ?? 0);
    const beforeStatsSyncAt = Math.max(
      Number(readInrStatsPeriodSyncAt(7) ?? 0),
      Number(readInrStatsPeriodSyncAt(30) ?? 0),
      Number(getLastChannelSyncAt() ?? 0),
    );

    try {
      await syncFromServerCacheIfNeeded(true);
    } catch {
      // Le cache serveur est la voie douce. Le refresh complet ne sert qu'en vrai secours.
    }

    const afterGeneratorSyncAt = Number(readGeneratorCache()?.syncedAt ?? 0);
    const afterStatsSyncAt = Math.max(
      Number(readInrStatsPeriodSyncAt(7) ?? 0),
      Number(readInrStatsPeriodSyncAt(30) ?? 0),
      Number(getLastChannelSyncAt() ?? 0),
    );

    if (afterGeneratorSyncAt > beforeGeneratorSyncAt || afterStatsSyncAt > beforeStatsSyncAt) {
      return;
    }

    await triggerGeneratorRefresh();
  }, [syncFromServerCacheIfNeeded, triggerGeneratorRefresh]);
  latestFallbackToServerSyncThenGlobalRef.current = fallbackToServerSyncThenGlobal;

  const triggerChannelRefresh = useCallback(async (channel: DashboardChannelKey) => {
    const syncAt = Date.now();
    const responseToken = channelResponseGateRef.current.begin(channel);
    lastGeneratorRefreshAtRef.current = syncAt;

    try {
      clearScheduledGeneratorRefreshes();

      // First re-read the same canonical source used by Booster. The following
      // iNrStats requests are fresh and tied to this exact connection revision.
      await refreshOfficialChannelStates();
      if (!channelResponseGateRef.current.isCurrent(channel, responseToken)) return;

      const results = await Promise.allSettled([
        refreshGeneratorChannelFromApi(channel, syncAt, { force: true, forceFresh: true, responseToken }),
        refreshChannelBlocksFromApi(channel, syncAt, { force: true, forceFresh: true, responseToken }),
      ]);

      const rejected = results.find((result) => result.status === "rejected") as PromiseRejectedResult | undefined;
      if (rejected) throw rejected.reason;

      if (channel === "instagram") {
        await syncInstagramStateFromServer({ preserveSelection: true });
      }

      notifyStatsRefresh(syncAt, [channel]);
    } catch (error) {
      reportHandledClientError(error, "dashboard-channel-refresh");
      await fallbackToServerSyncThenGlobal();
    }
  }, [clearScheduledGeneratorRefreshes, fallbackToServerSyncThenGlobal, notifyStatsRefresh, refreshChannelBlocksFromApi, refreshGeneratorChannelFromApi, refreshOfficialChannelStates, syncInstagramStateFromServer]);
  triggerChannelRefreshRef.current = triggerChannelRefresh;

  const triggerChannelsRefresh = useCallback(async (channelsInput: DashboardChannelKey[]) => {
    const channels = Array.from(new Set(channelsInput.filter((channel): channel is DashboardChannelKey => typeof channel === "string" && channel.length > 0)));
    if (!channels.length) return;
    if (channels.length === 1) {
      await triggerChannelRefresh(channels[0]);
      return;
    }

    const syncAt = Date.now();
    const responseTokens = new Map(
      channels.map((channel) => [channel, channelResponseGateRef.current.begin(channel)] as const),
    );
    lastGeneratorRefreshAtRef.current = syncAt;

    try {
      clearScheduledGeneratorRefreshes();

      await refreshOfficialChannelStates();
      const results = await Promise.allSettled([
        ...channels.map((channel) => refreshGeneratorChannelFromApi(channel, syncAt, {
          force: true,
          forceFresh: true,
          responseToken: responseTokens.get(channel),
        })),
        ...channels.map((channel) => refreshChannelBlocksFromApi(channel, syncAt, {
          force: true,
          forceFresh: true,
          responseToken: responseTokens.get(channel),
        })),
      ]);

      const rejected = results.find((result) => result.status === "rejected") as PromiseRejectedResult | undefined;
      if (rejected) throw rejected.reason;

      if (channels.includes("instagram")) {
        await syncInstagramStateFromServer({ preserveSelection: true });
      }

      notifyStatsRefresh(syncAt, channels);
    } catch (error) {
      reportHandledClientError(error, "dashboard-channels-refresh");
      await fallbackToServerSyncThenGlobal();
    }
  }, [clearScheduledGeneratorRefreshes, fallbackToServerSyncThenGlobal, notifyStatsRefresh, refreshChannelBlocksFromApi, refreshGeneratorChannelFromApi, refreshOfficialChannelStates, triggerChannelRefresh, syncInstagramStateFromServer]);
  latestTriggerChannelsRefreshRef.current = triggerChannelsRefresh;

  const generatorRefreshInFlightRef = useRef(false);
  const handleSharedGeneratorRefresh = useCallback(async (): Promise<boolean> => {
    if (kpisLoading || generatorRefreshInFlightRef.current) return false;
    generatorRefreshInFlightRef.current = true;
    setKpisLoading(true);

    try {
      const bootstrap = await runDailyStatsRefreshBootstrap({ announce: true, force: true });
      applyBootstrapRefresh(bootstrap);
      await loadSiteWebSettings();

      if (!bootstrap?.ran) {
        await syncFromServerCacheIfNeeded(true);
      }
      return true;
    } catch (error) {
      reportHandledClientError(error, "dashboard-generator-refresh");
      return false;
    } finally {
      generatorRefreshInFlightRef.current = false;
      setKpisLoading(false);
    }
  }, [applyBootstrapRefresh, kpisLoading, loadSiteWebSettings, syncFromServerCacheIfNeeded]);

  useEffect(() => {
    const applyFromGeneratorCache = () => {
      applyGeneratorCacheToState();
    };

    const handleGeneratorChannelUpdated = () => {
      applyFromGeneratorCache();
    };

    const handleGeneratorChannelsUpdated = () => {
      applyFromGeneratorCache();
    };

    const handleStorage = (event: StorageEvent) => {
      if (!event.key || !event.key.includes(DASHBOARD_CACHE_KEYS.generatorKpis)) return;
      applyFromGeneratorCache();
    };

    window.addEventListener("inrcy:generator-channel-updated", handleGeneratorChannelUpdated as EventListener);
    window.addEventListener("inrcy:generator-channels-updated", handleGeneratorChannelsUpdated as EventListener);
    window.addEventListener("storage", handleStorage);

    return () => {
      window.removeEventListener("inrcy:generator-channel-updated", handleGeneratorChannelUpdated as EventListener);
      window.removeEventListener("inrcy:generator-channels-updated", handleGeneratorChannelsUpdated as EventListener);
      window.removeEventListener("storage", handleStorage);
    };
  }, [applyGeneratorCacheToState]);

  useEffect(() => {
    const handleProfileVersionChange = (event: Event) => {
      const detail = (event as CustomEvent<ProfileVersionChangeDetail>).detail;
      if (!detail) return;

      if (detail.field === "notifications_version") {
        void refreshNotifications();
        return;
      }

      if (detail.field === "loyalty_version") {
        void refreshUiBalance();
        return;
      }

      if (detail.field === "stats_version") {
        void latestSyncFromServerCacheIfNeededRef.current?.(true);
      }
    };

    window.addEventListener(PROFILE_VERSION_EVENT, handleProfileVersionChange as EventListener);
    return () => {
      window.removeEventListener(PROFILE_VERSION_EVENT, handleProfileVersionChange as EventListener);
    };
  }, [refreshNotifications, refreshUiBalance]);

  // ✅ Auto-refresh Générateur + statuts modules dès qu'un module se connecte / se déconnecte
  // On écoute les changements Postgres sur les tables qui impactent:
  // - integrations (OAuth/connecteurs)
  // - pro_tools_configs (mirrors/settings)
  // `profiles` reste centralise dans ProfileRealtimeBridge pour eviter une
  // seconde souscription sur la meme ligne dans chaque onglet.
  useEffect(() => startDashboardChannelRealtime({
    readLastRefreshAt: () => lastGeneratorRefreshAtRef.current,
    refreshChannels: (channels) => latestTriggerChannelsRefreshRef.current?.(channels),
    refreshFallback: () => latestFallbackToServerSyncThenGlobalRef.current?.(),
    onAccountChange: () => {
      channelResponseGateRef.current.changeScope();
      setPinterestLiveProfile(null);
      canonicalChannelStatesReadyRef.current = false;
      confirmedChannelStateRef.current = null;
      confirmedChannelAccountRef.current = getActiveBrowserUserId();
      siteConfigRequestSeqRef.current += 1;
      officialChannelStatesRequestSeqRef.current += 1;
      kpisRequestSeqRef.current += 1;
      const cachedChannelState = readCachedDashboardChannelState();
      setOfficialChannelStatesReady(hasCompleteOfficialDashboardChannelState(cachedChannelState));
      if (!applyDashboardChannelState(cachedChannelState)) {
        resetAccountScopedDashboardState();
      }
    },
    refreshSiteSettings: loadSiteWebSettings,
    clearScheduledRefreshes: clearScheduledGeneratorRefreshes,
  }), [applyDashboardChannelState, clearScheduledGeneratorRefreshes, loadSiteWebSettings, resetAccountScopedDashboardState]);

  useEffect(() => {
    const linked = searchParams.get("linked");
    const activated = searchParams.get("activated");
    const ok = searchParams.get("ok");
    const toast = searchParams.get("toast");
    const warning = searchParams.get("warning");
    const targetPanel = searchParams.get("panel");

    if (!linked && !activated && !ok && !toast && !warning) return;

    const impactedChannels = inferChannelsFromSearchParams(linked, targetPanel);
    if (ok === "1" && impactedChannels.length) {
      void triggerChannelsRefresh(impactedChannels);
      return;
    }

    void fallbackToServerSyncThenGlobal();
  }, [fallbackToServerSyncThenGlobal, searchParams, triggerChannelsRefresh]);

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      (async () => {
        try {
          const res = await fetch("/api/security/google/risc/status", { credentials: "include" });
          const json = await res.json().catch(() => null);
          if (!res.ok || cancelled) return;
          const reauth = (json as any)?.reauth || {};

          if (reauth?.site_web?.ga4) setSiteWebGa4Notice(i18nT("reconnexion_google_analytics_requise_securite_24425a0e"));
          if (reauth?.site_web?.gsc) setSiteWebGscNotice(i18nT("reconnexion_search_console_requise_securite_0e2310af"));
          if (reauth?.gmb) setPanelError("gmb", "Reconnexion Google Business requise (sécurité).", "Reconnexion Google Business requise (sécurité).", 5000);
        } catch {}
      })();
    }, 1200);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [i18nT, setPanelError, setSiteWebGa4Notice, setSiteWebGscNotice]);

  useEffect(() => {
    const linked = searchParams.get("linked");
    const ok = searchParams.get("ok");
    if (ok !== "1") return;

    if (linked === "facebook") {
      setPanelSuccess("facebook", "Compte Facebook connecté. Choisissez maintenant la page à utiliser.", 3200);
      return;
    }
    if (linked === "instagram") {
      if (searchParams.get("ig_login") !== "direct") {
        setPanelSuccess("instagram", "Compte Instagram connecté. Choisissez maintenant le profil à utiliser.", 3200);
      }
      void syncInstagramStateFromServer({ preserveSelection: true });
      return;
    }
    if (linked === "linkedin") {
      setPanelSuccess("linkedin", "Compte LinkedIn connecté.", 2600);
      return;
    }
    if (linked === "gmb") {
      setPanelSuccess("gmb", "Compte Google connecté. Choisissez maintenant votre établissement.", 3200);
    }
  }, [searchParams, setPanelSuccess, syncInstagramStateFromServer]);

  useEffect(() => {
    const linked = searchParams.get("linked");
    const ok = searchParams.get("ok");
    const skipped = searchParams.get("skipped");
    const targetPanel = searchParams.get("panel");
    if (ok !== "1" || skipped !== "1") return;

    if (targetPanel === "site_web" && linked === "ga4") {
      setSiteWebGa4Notice(i18nT("google_analytics_deja_connecte_pour_le_9d2187db"));
      window.setTimeout(() => setSiteWebGa4Notice(null), 2600);
      return;
    }
    if (targetPanel === "site_web" && linked === "gsc") {
      setSiteWebGscNotice(i18nT("search_console_deja_connecte_pour_le_9ff26595"));
      window.setTimeout(() => setSiteWebGscNotice(null), 2600);
    }
  }, [i18nT, searchParams, setSiteWebGa4Notice, setSiteWebGscNotice]);

  useEffect(() => {
    const linked = searchParams.get("linked");
    const ok = searchParams.get("ok");
    const error = searchParams.get("error");
    const message = searchParams.get("message");
    if (!linked || ok !== "0" || (!error && !message)) return;
    // Direct callback feedback is rendered persistently by the panel, outside the Facebook profile step.
    if (linked === "instagram" && searchParams.get("ig_login") === "direct") return;

    const byLinked = linked === "facebook" || linked === "instagram" || linked === "linkedin" || linked === "gmb" ? linked : null;
    const byPanel = panel === "facebook" || panel === "instagram" || panel === "linkedin" || panel === "gmb" ? panel : null;
    const target = byLinked || byPanel;
    if (!target) return;

    const fallbackByTarget = {
      facebook: "La connexion Facebook n'a pas pu aboutir.",
      instagram: "La connexion Instagram n'a pas pu aboutir.",
      linkedin: "La connexion LinkedIn n'a pas pu aboutir.",
      gmb: "La connexion Google Business n'a pas pu aboutir.",
    } as const;

    setPanelError(target, message || error, fallbackByTarget[target]);
  }, [panel, searchParams, setPanelError]);

// ✅ Configuration non bloquante : on affiche des alertes (badges / dots) mais
// on n'ouvre jamais un panneau automatiquement.
// (Sinon impossible de fermer un modal si le profil est incomplet.)

  useEffect(() => {
    const snapshotDate = expectedUiSnapshotDate();
    const hasFreshGenerator = hasFreshLocalGeneratorSnapshot();

    if (hasFreshGenerator) {
      try {
        const cached = readGeneratorCache();
        const payload = cached?.payload;
        if (payload?.leads) {
          setKpis(payload);
          const oppMonth = Number(payload?.details?.opportunities?.month);
          if (Number.isFinite(oppMonth)) {
            setOppTotal(oppMonth);
          }
        }
      } catch {
        // ignore
      }
    }

    if (hasFreshGenerator && wasDailyStatsRefreshBootstrapCheckedRecently({ snapshotDate })) {
      setDailyBootReady(true);
      return;
    }

    let cancelled = false;

    (async () => {
      try {
        const bootstrap = await runDailyStatsRefreshBootstrap();
        if (cancelled) return;

        latestApplyBootstrapRefreshRef.current?.(bootstrap);

        if (!bootstrap.ran && !hasFreshGenerator) {
          await latestSyncFromServerCacheIfNeededRef.current?.(true);
        }
      } catch (error) {
        reportHandledClientError(error, "dashboard-daily-bootstrap");
      } finally {
        if (!cancelled) setDailyBootReady(true);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!dailyBootReady) return;
    try {
      const cached = readGeneratorCache();
      const payload = cached?.payload;
      if (!payload?.leads) return;
      if (cached?.snapshotDate !== expectedUiSnapshotDate()) return;
      setKpis(payload);
      const oppMonth = Number(payload?.details?.opportunities?.month);
      if (Number.isFinite(oppMonth)) {
        setOppTotal(oppMonth);
      }
    } catch {
      // ignore
    }
  }, [dailyBootReady]);

  useEffect(() => {
    if (!dailyBootReady || initialGeneratorRefreshDoneRef.current) return;
    initialGeneratorRefreshDoneRef.current = true;

    const hasFreshDashboardCache = () => {
      const cached = readGeneratorCache();
      const lastChannelSyncAt = getLastChannelSyncAt();
      return Boolean(cached?.payload?.leads && cached.syncedAt >= lastChannelSyncAt && cached.snapshotDate === expectedUiSnapshotDate());
    };

    if (hasFreshDashboardCache()) {
      return;
    }

    void syncFromServerCacheIfNeeded(true)
      .then(() => {
        if (hasFreshDashboardCache()) {
          return;
        }

        return Promise.allSettled([
          refreshAllGeneratorChannelsFromApi(undefined, { force: false }),
          refreshAllChannelBlocksFromApi(undefined, { force: false }),
        ]).then((results) => {
          const failed = results.some((result) => result.status === "rejected");
          if (!failed) return;
          void refreshKpis();
        });
      })
      .catch(() => {
        void refreshKpis();
      });
  }, [dailyBootReady, refreshAllChannelBlocksFromApi, refreshAllGeneratorChannelsFromApi, refreshKpis, syncFromServerCacheIfNeeded]);

  useEffect(() => {
    if (!dailyBootReady) return;
    // Une seule vérification légère au démarrage. Les changements réels de
    // connexion et les événements temps réel déclenchent ensuite les refreshs
    // ciblés ; le focus et visibilitychange ne reconstruisent plus les stats.
    void latestSyncFromServerCacheIfNeededRef.current?.(false);
  }, [dailyBootReady]);

  const mailChannelStatusRevisionRef = useRef(0);
  const applyMailAccountsState = useCallback((accounts: any[]) => {
    const nextCount = sanitizeMailAccountsConnectedCount(
      accounts.filter((account: any) => account?.connection_status === "connected").length,
    );
    const nextRequiresUpdate = nextCount === 0 && accounts.some((account: any) => account?.connection_status === "needs_update");
    setMailAccountsConnectedCount(nextCount);
    setMailAccountsRequireUpdate(nextRequiresUpdate);
    const patch = { mailAccountsConnectedCount: nextCount, mailAccountsRequireUpdate: nextRequiresUpdate };
    mailChannelStatusRevisionRef.current += 1;
    officialChannelStatesRequestSeqRef.current += 1;
    setGeneratorPowerRevalidating(false);
    mergeCachedDashboardChannelState(patch);
    confirmedChannelStateRef.current = { ...(confirmedChannelStateRef.current ?? {}), ...patch };
    confirmedChannelAccountRef.current = getActiveBrowserUserId();
  }, []);

  const refreshMailChannelStatus = useCallback(async () => {
    const accountId = getActiveBrowserUserId();
    const token = ++mailChannelStatusRevisionRef.current;
    try {
      const res = await fetch("/api/integrations/status", { cache: "no-store" });
      const data = await res.json().catch(() => null);
      if (!res.ok || !Array.isArray(data?.mailAccounts) || accountId !== getActiveBrowserUserId() || token !== mailChannelStatusRevisionRef.current) return;
      applyMailAccountsState(data.mailAccounts);
    } catch {
      // Preserve the confirmed state during a transient network failure.
    }
  }, [applyMailAccountsState]);

  useEffect(() => {
    void refreshMailChannelStatus();
    const onAccountsUpdated = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (Array.isArray(detail?.mailAccounts)) applyMailAccountsState(detail.mailAccounts);
      else void refreshMailChannelStatus();
      if (detail?.refresh !== false) {
        notifyStatsRefresh();
        window.dispatchEvent(new CustomEvent("inrcy:channel-connection-updated", { detail: { channel: "mails", accountId: getActiveBrowserUserId() } }));
      }
    };
    const onFocus = () => void refreshMailChannelStatus();
    window.addEventListener("inrsend:mail-accounts-updated", onAccountsUpdated);
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener("inrsend:mail-accounts-updated", onAccountsUpdated);
      window.removeEventListener("focus", onFocus);
    };
  }, [applyMailAccountsState, notifyStatsRefresh, refreshMailChannelStatus]);

  const leadsWeek = typeof kpis?.leads?.week === "number" ? kpis.leads.week : null;
  const leadsMonth = typeof kpis?.leads?.month === "number" ? kpis.leads.month : null;
  const computedGeneratorIsActive = Boolean(

    hasSiteWebUrl ||
    gmbConnected ||
    facebookPageConnected ||
    instagramConnected ||
    linkedinConnected ||
    (canAccessPinterest && pinterestConnected) ||
    tiktokConnected ||
    youtubeShortsConnected ||
    mailAccountsConnectedCount > 0
  );
  const generatorIsActive = !siteConnectionsReady && displayedGeneratorIsActive !== null
    ? displayedGeneratorIsActive
    : computedGeneratorIsActive;

  useEffect(() => {
    if (!siteConnectionsReady || !officialChannelStatesReady) return;
    const sourceAccountId = initialOfficialChannelStatesUserId || activeAccountId;
    if (!sourceAccountId || sourceAccountId !== activeAccountId) return;
    publishGeneratorState({ accountId: sourceAccountId, isActive: generatorIsActive, inertiaSnapshot });
  }, [activeAccountId, generatorIsActive, inertiaSnapshot, initialOfficialChannelStatesUserId, officialChannelStatesReady, publishGeneratorState, siteConnectionsReady]);

  useEffect(() => {
    if (!siteConnectionsReady) return;
    setDisplayedGeneratorIsActive(computedGeneratorIsActive);
    try {
      writeUiCacheValue(GENERATOR_ACTIVE_CACHE_KEY, String(computedGeneratorIsActive));
    } catch {
      // ignore browser storage failures
    }
  }, [computedGeneratorIsActive, siteConnectionsReady]);

  const estimatedValue = typeof kpis?.estimatedValue === "number" ? kpis.estimatedValue : null;

  const computeSiteBubbleProgress = useCallback((_kind: "site_web"): SiteBubbleProgress => {
    const progress = siteWebProgressCount;
    const hasUrl = hasSiteWebUrl;
    return {
      status: hasUrl ? "connected" : "available",
      text: `${hasUrl ? dashboardCopy.status.connected : dashboardCopy.status.toConfigure} ${progress}/3`,
    };
  }, [ dashboardCopy,  hasSiteWebUrl,  siteWebProgressCount]);

  const siteBubbleProgressSnapshot = useMemo<SiteBubbleProgressCache>(() => ({

    site_web: computeSiteBubbleProgress("site_web"),
  }), [computeSiteBubbleProgress]);

  useEffect(() => {
    if (!siteConnectionsReady || !bubbleAccessReady) return;
    setDisplayedSiteBubbleProgress(siteBubbleProgressSnapshot);
    try {
      writeUiCacheValue(SITE_BUBBLE_PROGRESS_CACHE_KEY, JSON.stringify(siteBubbleProgressSnapshot));
    } catch {
      // ignore browser storage failures
    }
  }, [bubbleAccessReady, siteBubbleProgressSnapshot, siteConnectionsReady]);

  const getSiteBubbleProgress = useCallback((kind: "site_web") => {
    if (
      !siteConnectionsReady &&
      displayedSiteBubbleProgress[kind]
    ) {
      return displayedSiteBubbleProgress[kind] as SiteBubbleProgress;
    }
    return siteBubbleProgressSnapshot[kind] ?? computeSiteBubbleProgress(kind);
  }, [computeSiteBubbleProgress, displayedSiteBubbleProgress, siteBubbleProgressSnapshot, siteConnectionsReady]);

  useEffect(() => {
    if (!siteConnectionsReady) return;
    const state = {
      ...(readCachedDashboardChannelState() ?? {}),
      siteWebSettingsText,
      siteWebUrl,
      siteWebSavedUrl,
      siteWebGa4MeasurementId,
      siteWebGa4PropertyId,
      siteWebGscProperty,
      siteWebActusLayout,
      siteWebActusLimit,
      siteWebActusFont,
      siteWebActusDesign,
      siteWebActusTheme,
      siteWebActusAccent,
      instagramUrl,
      metaPilotEnabled, threadsConnected, threadsConnectionStatus,
      threadsAccountConnected: threadsChannel.connection.connected || threadsChannel.connection.requiresUpdate,
      threadsRequiresUpdate: threadsChannel.connection.requiresUpdate,
      ...(premiumSocialAccess ? {
        snapchatConnected: socialConnections.snapchat.connected,
        snapchatRequiresUpdate: socialConnections.snapchat.requiresUpdate,
        snapchatUsername: socialConnections.snapchat.label,
        snapchatUrl: socialConnections.snapchat.url,
        blueskyConnected: socialConnections.bluesky.connected,
        dailymotionConnected: socialConnections.dailymotion.connected,
        blueskyRequiresUpdate: socialConnections.bluesky.requiresUpdate,
        dailymotionRequiresUpdate: socialConnections.dailymotion.requiresUpdate,
        blueskyUsername: socialConnections.bluesky.label,
        dailymotionUsername: socialConnections.dailymotion.label,
        blueskyUrl: socialConnections.bluesky.url,
        dailymotionUrl: socialConnections.dailymotion.url,
      } : {}),
      threadsUsername: threadsChannel.connection.username,
      threadsUrl,
      instagramAuthMode,
      instagramAccountConnected,
      instagramConnected,
      instagramConnectionStatus,
      instagramUsername,
      linkedinUrl,
      linkedinProfileUrl,
      linkedinOrganizationUrl,
      linkedinAccountConnected,
      linkedinConnected,
      linkedinConnectionStatus,
      linkedinDisplayName,
      linkedinSelectedOrganizationId,
      linkedinSelectedOrganizationName,
      linkedinShareToPersonalProfile,
      tiktokConnected,
      tiktokRequiresUpdate,
      tiktokUsername,
      tiktokProfileUrl,
      tiktokPreferredMedia,
      youtubeShortsConnected,
      youtubeShortsRequiresUpdate,
      youtubeShortsUrl,
      pinterestConnected,
      pinterestRequiresUpdate,
      pinterestUrl,
      xConnected,
      xRequiresUpdate,
      xConnectionStatus,
      xProfileUrl,
      inrSearchConnected,
      inrSearchUrl,
      inrSearchDirectoryEnabled,
      gmbUrl,
      gmbAccountConnected,
      gmbConfigured,
      gmbConnected,
      gmbConnectionStatus,
      gmbAccountEmail,
      gmbLocationName,
      gmbLocationLabel,
      facebookUrl,
      facebookAccountConnected,
      facebookPageConnected,
      facebookConnectionStatus,
      facebookAccountEmail,
      fbSelectedPageId,
      fbSelectedPageName,
      mailAccountsConnectedCount,
      mailAccountsRequireUpdate,
      inrBadgeProfile,
      inrBadgeProfileReady,
      nativeChannels: nativeChannelStates,

      siteWebGa4Connected,
      siteWebGscConnected,
    };
    const serialized = JSON.stringify(state);
    if (serialized === dashboardChannelCacheLastWriteRef.current) return;
    dashboardChannelCacheLastWriteRef.current = serialized;
    writeCachedDashboardChannelState(state);
  });

  const inrBadgePublicUrl = useMemo(() => {
    if (!inrBadgeProfileReady) return "";
    return createInrBadgePublicUrl(inrBadgeProfile);
  }, [inrBadgeProfile, inrBadgeProfileReady]);

  const fluxBubbleItems = useMemo(() => buildFluxBubbleItems({
    nativeChannelStates,
    bubbleAccessMap,
    standardMode: isStandardEdition,
    xChannelAccess, snapchatAccess, premiumSocialAccess, socialConnections,
    metaPilotEnabled, threadsConnected, threadsConnectionStatus, threadsUrl,

    officialChannelStatesReady,
    channelBlocks,
    facebookPageConnected,
    facebookConnectionStatus,
    facebookUrl,
    getSiteBubbleProgress,
    gmbConnected,
    gmbConnectionStatus,
    gmbVerificationStatus,
    gmbVerificationLabels: { pending: channelBubbleT("googleVerificationPending"), required: channelBubbleT("googleVerificationRequired"), restricted: channelBubbleT("googleBusinessRestricted") },
    gmbUrl,
    instagramConnected,
    instagramConnectionStatus,
    instagramUrl,
    inrBadgeLogoUrl: inrBadgeProfile.logoUrl,
    inrBadgeProfileReady,
    inrBadgeProfileCheckReady,
    inrBadgePublicUrl,
    onOpenInrAgent: () => goToModule("/dashboard/agent"),
    linkedinConnected,
    linkedinConnectionStatus,
    linkedinUrl: linkedinPreferredUrl,
    xConnected,
    xConnectionStatus,
    xRequiresUpdate,
    xUrl: xProfileUrl,
    mailAccountsConnectedCount,
    mailAccountsRequireUpdate,
    tiktokConnected,
    tiktokRequiresUpdate,
    tiktokUrl: tiktokProfileUrl,
    canAccessPinterest,
    pinterestConnected,
    pinterestRequiresUpdate,
    pinterestUrl,
    inrDirectoryEnabled: inrSearchDirectoryEnabled,
    inrSearchConnected,
    inrSearchUrl,
    youtubeShortsConnected,
    youtubeShortsRequiresUpdate,
    youtubeShortsUrl,
    openPanel,
    savedSiteWebUrlMeta,


    siteWebSavedUrl,
    copy: dashboardCopy,
  }), [
    nativeChannelStates,
    bubbleAccessMap,
    metaPilotEnabled, threadsConnected, threadsConnectionStatus, threadsUrl, xChannelAccess, snapchatAccess, premiumSocialAccess, socialConnections,
    canAccessPinterest,

    officialChannelStatesReady,
    channelBlocks,
    dashboardCopy,
    channelBubbleT,
    gmbVerificationStatus,
    facebookPageConnected,
    facebookConnectionStatus,
    facebookUrl,
    getSiteBubbleProgress,
    goToModule,
    gmbConnected,
    gmbConnectionStatus,
    gmbUrl,
    instagramConnected,
    instagramConnectionStatus,
    instagramUrl,
    inrBadgeProfile.logoUrl,
    inrBadgeProfileCheckReady,
    inrBadgeProfileReady,
    isStandardEdition,
    inrBadgePublicUrl,
    linkedinConnected,
    linkedinConnectionStatus,
    linkedinPreferredUrl,
    xConnected,
    xConnectionStatus,
    xRequiresUpdate,
    xProfileUrl,
    mailAccountsConnectedCount,
    mailAccountsRequireUpdate,
    tiktokConnected,
    tiktokRequiresUpdate,
    tiktokProfileUrl,
    pinterestConnected,
    pinterestRequiresUpdate,
    pinterestUrl,
    inrSearchDirectoryEnabled,
    inrSearchConnected,
    inrSearchUrl,
    youtubeShortsConnected,
    youtubeShortsRequiresUpdate,
    youtubeShortsUrl,
    openPanel,
    savedSiteWebUrlMeta,

    siteWebSavedUrl,
  ]);

  const dashboardChannelItems = useMemo(() => {
    const channels = collapseDashboardWebsiteChannels(fluxBubbleItems, {
      connectedSite: hasSiteWebUrl ? "site_web" : null,
      connectedText: dashboardCopy.status.connected,
    });
    return isStandardEdition
      ? channels.filter((item) => (metaPilotEnabled && item.key === "threads") || (premiumSocialAccess && isPremiumSocialChannel(item.key)) || STANDARD_DASHBOARD_BUBBLE_KEYS.has(item.key))
      : channels;
  }, [ dashboardCopy.status.connected, fluxBubbleItems,  hasSiteWebUrl, isStandardEdition, metaPilotEnabled, premiumSocialAccess]);

  const connectedChannelCount = dashboardChannelItems.filter(isChannelConnectionEstablished).length;
  const eligibleChannelCount = dashboardChannelItems.filter(isChannelCounted).length;

  const inrBadgeSettingsProps = useMemo(() => ({
    profile: inrBadgeProfile,
    publicUrl: inrBadgePublicUrl,
    profileReady: inrBadgeProfileReady,
    channels: {
      inrSearch: {
        connected: Boolean(canAccessInrSearch && inrSearchConnected && inrSearchUrl),
        url: canAccessInrSearch ? inrSearchUrl : null,
      },

      siteWeb: {
        connected: Boolean(normalizeSiteUrl(siteWebSavedUrl)),
        url: siteWebSavedUrl,
      },
      googleBusiness: {
        connected: Boolean(gmbConnected && gmbUrl),
        url: gmbUrl,
      },
      facebook: {
        connected: Boolean(facebookPageConnected && facebookUrl),
        url: facebookUrl,
      },
      ...(premiumSocialAccess ? {
        snapchat: { connected: socialConnections.snapchat.connected, url: socialConnections.snapchat.url || null },
        bluesky: { connected: socialConnections.bluesky.connected, url: socialConnections.bluesky.url || null },
        dailymotion: { connected: socialConnections.dailymotion.connected, url: socialConnections.dailymotion.url || null },
      } : {}),
      threads: { connected: Boolean(metaPilotEnabled && threadsConnected && threadsUrl), url: metaPilotEnabled ? threadsUrl : null },
      instagram: {
        connected: Boolean(instagramConnected && instagramUrl),
        url: instagramUrl,
      },
      linkedin: {
        connected: Boolean(linkedinConnected && linkedinPreferredUrl),
        url: linkedinPreferredUrl,
      },
      x: {
        connected: Boolean(canAccessX && xConnected && xProfileUrl),
        url: canAccessX ? xProfileUrl : null,
      },
      pinterest: {
        connected: Boolean(canAccessPinterest && pinterestConnected),
        url: canAccessPinterest ? pinterestUrl : null,
      },
      mails: {
        connected: mailAccountsConnectedCount > 0,
        url: null,
      },
      tiktok: {
        connected: Boolean(tiktokConnected),
        url: tiktokProfileUrl,
      },
      youtubeShorts: {
        connected: Boolean(youtubeShortsConnected && youtubeShortsUrl),
        url: youtubeShortsUrl,
      },
    },
    onOpenProfile: () => openPanel("profil"),
    onOpenActivity: () => openPanel("activite"),
    onOpenCalendarSettings: () => openPanel("agenda"),
  }), [
    normalizeSiteUrl,
    premiumSocialAccess, socialConnections,
    metaPilotEnabled, threadsConnected, threadsUrl,
    inrBadgeProfile,
    inrBadgePublicUrl,
    canAccessInrSearch,
    inrSearchConnected,
    inrSearchUrl,
    canAccessPinterest,
    inrBadgeProfileReady,

    siteWebSavedUrl,
    gmbConnected,
    gmbUrl,
    facebookPageConnected,
    facebookUrl,
    instagramConnected,
    instagramUrl,
    linkedinConnected,
    linkedinPreferredUrl,
    canAccessX,
    xConnected,
    xProfileUrl,
    mailAccountsConnectedCount,
    tiktokConnected,
    tiktokProfileUrl,
    pinterestConnected,
    pinterestUrl,
    youtubeShortsConnected,
    youtubeShortsUrl,
    openPanel,
  ]);

  const saveSiteWebUrlFromDrawer = useCallback(() => runDrawerMutation("site_web:url:save", saveSiteWebUrl), [runDrawerMutation, saveSiteWebUrl]);
  const deleteSiteWebUrlFromDrawer = useCallback(() => runDrawerMutation("site_web:url:delete", deleteSiteWebUrl), [runDrawerMutation, deleteSiteWebUrl]);
  const disconnectSiteWebGa4FromDrawer = useCallback(() => runDrawerMutation("site_web:ga4:disconnect", disconnectSiteWebGa4), [runDrawerMutation, disconnectSiteWebGa4]);
  const disconnectSiteWebGscFromDrawer = useCallback(() => runDrawerMutation("site_web:gsc:disconnect", disconnectSiteWebGsc), [runDrawerMutation, disconnectSiteWebGsc]);

  const saveGmbLocationFromDrawer = useCallback((value?: string) => runDrawerMutation("gmb:location:save", () => saveGmbLocation(value)), [runDrawerMutation, saveGmbLocation]);
  const disconnectGmbAccountFromDrawer = useCallback(() => runDrawerMutation("gmb:account:disconnect", disconnectGmbAccount), [runDrawerMutation, disconnectGmbAccount]);
  const disconnectGmbBusinessFromDrawer = useCallback(() => runDrawerMutation("gmb:location:disconnect", disconnectGmbBusiness), [runDrawerMutation, disconnectGmbBusiness]);

  const saveFacebookPageFromDrawer = useCallback((value?: string) => runDrawerMutation("facebook:page:save", () => saveFacebookPage(value)), [runDrawerMutation, saveFacebookPage]);
  const disconnectFacebookAccountFromDrawer = useCallback(() => runDrawerMutation("facebook:account:disconnect", disconnectFacebookAccount), [runDrawerMutation, disconnectFacebookAccount]);
  const disconnectFacebookPageFromDrawer = useCallback(() => runDrawerMutation("facebook:page:disconnect", disconnectFacebookPage), [runDrawerMutation, disconnectFacebookPage]);

  const saveInstagramProfileFromDrawer = useCallback((value?: string) => runDrawerMutation("instagram:profile:save", () => saveInstagramProfile(value)), [runDrawerMutation, saveInstagramProfile]);
  const disconnectInstagramAccountFromDrawer = useCallback(() => runDrawerMutation("instagram:account:disconnect", disconnectInstagramAccount), [runDrawerMutation, disconnectInstagramAccount]);
  const disconnectInstagramProfileFromDrawer = useCallback(() => runDrawerMutation("instagram:profile:disconnect", disconnectInstagramProfile), [runDrawerMutation, disconnectInstagramProfile]);

  const saveLinkedinProfileUrlFromDrawer = useCallback(() => runDrawerMutation("linkedin:profile-url:save", saveLinkedinProfileUrl), [runDrawerMutation, saveLinkedinProfileUrl]);
  const saveLinkedinOrganizationUrlFromDrawer = useCallback(() => runDrawerMutation("linkedin:organization-url:save", saveLinkedinOrganizationUrl), [runDrawerMutation, saveLinkedinOrganizationUrl]);
  const disconnectLinkedinAccountFromDrawer = useCallback(() => runDrawerMutation("linkedin:account:disconnect", disconnectLinkedinAccount), [runDrawerMutation, disconnectLinkedinAccount]);
  const disconnectLinkedinOrganizationFromDrawer = useCallback(() => runDrawerMutation("linkedin:organization:disconnect", useLinkedinPersonalProfile), [runDrawerMutation, useLinkedinPersonalProfile]);

  const locals = {
    instagramAuthMode, connectInstagramDirectAccount,
     applySiteWebPublicUrlSaved,
      canConnectSiteWebGoogle,
    connectFacebookAccount, connectFacebookBusinessAccount, connectGmbAccount, connectInstagramAccount, connectInstagramBusinessAccount, connectLinkedinAccount, connectLinkedinBusinessAccount,
      connectSiteWebGa4, connectSiteWebGsc,
     deleteSiteWebUrlFromDrawer,
    disconnectFacebookAccountFromDrawer, disconnectFacebookPageFromDrawer, disconnectGmbAccountFromDrawer, disconnectGmbBusinessFromDrawer,
    disconnectInstagramAccountFromDrawer, disconnectInstagramProfileFromDrawer, disconnectLinkedinAccountFromDrawer, disconnectLinkedinOrganizationFromDrawer,
      disconnectSiteWebGa4FromDrawer, disconnectSiteWebGscFromDrawer,
     draftSiteWebUrlMeta,
    facebookAccountConnected, facebookAccountEmail, facebookConnectionStatus, facebookPageConnected, facebookUrl, facebookUrlError, facebookUrlNotice, setFacebookUrl,
    facebookPublicationPreferences, facebookPublicationPreferencesLoading, facebookPublicationPreferencesSaving,
    facebookPublicationPreferencesNotice, facebookPublicationPreferencesError,
    updateFacebookPublicationPreferences, saveFacebookPublicationPreferences, loadFacebookPublicationPreferences,
    fbPages, fbPagesError, fbPagesLoading, fbPagesPhase, fbSelectedPageId, fbSelectedPageName,

    gmbAccountConnected, gmbAccountEmail, gmbAccountName, gmbAccounts, gmbConfigured, gmbConnected, gmbConnectionStatus, gmbListError, gmbLoadingList, gmbLocationsPhase,
    gmbLocationLabel, gmbLocationName, gmbLocations, gmbLocationsComplete, gmbLocationUnavailable, gmbVerificationStatus, refreshGmbVerification, gmbUrl, gmbUrlError, gmbUrlNotice, setGmbUrl,

    igAccounts, igAccountsError, igAccountsLoading, igAccountsPhase, igSelectedPageId,
    instagramAccountConnected, instagramConnected, instagramConnectionStatus, instagramUrl, instagramUrlError, instagramUrlNotice, instagramUsername, setInstagramUrl,
    instagramPublicationPreferences, instagramPublicationPreferencesLoading, instagramPublicationPreferencesSaving,
    instagramPublicationPreferencesNotice, instagramPublicationPreferencesError,
    updateInstagramPublicationPreferences, saveInstagramPublicationPreferences, loadInstagramPublicationPreferences,
    isDrawerMutationPending,
    linkedinAccountConnected, linkedinConnected, linkedinConnectionStatus, linkedinDisplayName, linkedinUrl, linkedinProfileUrl, linkedinOrganizationUrl, linkedinUrlError, linkedinUrlNotice,
    linkedinOrganizations, linkedinOrganizationsLoading, linkedinOrganizationsPhase, linkedinOrganizationPickerOpen, linkedinSelectedOrganizationId, linkedinSelectedOrganizationName,
    linkedinShareToPersonalProfile, linkedinShareToPersonalProfileBusy, updateLinkedinShareToPersonalProfile,
    loadLinkedinOrganizations, selectLinkedinOrganization, useLinkedinPersonalProfile,
    loadFacebookPages, loadGmbAccountsAndLocations, loadInstagramAccounts,
     resetSiteWebAll, requestSiteWebWidgetToken,  saveSiteWebActusWidgetSettings,
    saveFacebookPageFromDrawer, saveGmbLocationFromDrawer, saveInstagramProfileFromDrawer, saveLinkedinProfileUrlFromDrawer, saveLinkedinOrganizationUrlFromDrawer,  saveSiteWebUrlFromDrawer,
    setFbSelectedPageId, setIgSelectedPageId, setGmbLocationName, setLinkedinUrl, setLinkedinProfileUrl, setLinkedinOrganizationUrl, setLinkedinUrlNotice,
     setShowSiteWebWidgetCode,

    setSiteWebActusFont, setSiteWebActusLayout, setSiteWebActusLimit, setSiteWebActusDesign, setSiteWebActusTheme, setSiteWebActusAccent, setSiteWebUrl, setSiteWebSavedUrl,
     showSiteWebWidgetCode,

    siteWebActusFont, siteWebActusLayout, siteWebActusLimit, siteWebActusDesign, siteWebActusTheme, siteWebActusAccent, siteWebAllGreen,
    siteWebGa4Connected, siteWebGa4MeasurementId, siteWebGa4Notice, siteWebGa4PropertyId, siteWebGscConnected, siteWebGscNotice, siteWebGscProperty,
    siteWebSavedUrl, siteWebSettingsError, siteWebUrl, siteWebUrlNotice,
     widgetTokenSiteWeb,  hasSiteWebUrl, siteWebStaticPublicUrl,
    tiktokConnected, tiktokUsername, tiktokProfileUrl, setTiktokProfileUrl, tiktokProfileUrlNotice, tiktokProfileUrlError, tiktokLoading,
    tiktokPreferredMedia, setTiktokPreferredMedia, tiktokAllowComments, setTiktokAllowComments,
    tiktokAllowDuo, setTiktokAllowDuo, tiktokAllowStitch, setTiktokAllowStitch,
    tiktokPhotoAutoMusic, setTiktokPhotoAutoMusic, tiktokCommercialContent, setTiktokCommercialContent,
    tiktokAiContent, setTiktokAiContent, tiktokSettingsNotice, tiktokSettingsError,
    connectTiktok, disconnectTiktok, saveTiktokProfileUrl, saveTiktokDefaults,
  };

  const navigateUsageGuide = useCallback((href: string) => {
    if (!isDashboardDestinationAllowedForEdition(href, dashboardEdition, accountingAccess)) return;
    const destination = new URL(href, "https://inrcy.local");
    const manualBasicPlanning = dashboardEdition === "basic" && (destination.pathname === "/dashboard/agent" || destination.pathname === "/dashboard/agent/publications");
    if (destination.pathname.startsWith("/dashboard/agent") && !canAccessInrAgent && !manualBasicPlanning) return;
    const targetPanel = destination.searchParams.get("panel");
    if (!isChannelReleased(targetPanel, snapchatAccess) || (isPremiumSocialChannel(targetPanel) && !premiumSocialAccess)) return;
    if (destination.searchParams.get("panel") === "threads" && !metaPilotEnabled) return;
    const helpAction = destination.pathname === "/dashboard" ? destination.searchParams.get("helpAction") : null;
    if (helpAction) {
      if (helpAction !== "channels" && helpAction !== "generator-settings") return;
      void requestNavigation(() => {
        setHelpGeneratorOpen(false);
        // The accepted exit may already have closed a dirty drawer. Remove
        // route-owned overlays rather than restoring its stale panel query.
        const params = new URLSearchParams(searchParams.toString());
        ["help", "helpAction", "panel", "action", "stats"].forEach((key) => params.delete(key));
        const query = params.toString();
        router.replace(query ? `/dashboard?${query}` : "/dashboard", { scroll: false });
        if (helpAction === "channels") setChannelConnectionsOpen(true);
        else setGeneratorSettingsOpen(true);
      });
      return;
    }
    const dismissGuide = () => setHelpGeneratorOpen(false);
    if (destination.pathname === "/dashboard" && destination.searchParams.get("action") === "publish") {
      openBoosterPublish(dismissGuide);
      return;
    }
    navigateDashboardCta(href, dismissGuide);
  }, [accountingAccess, canAccessInrAgent, dashboardEdition, metaPilotEnabled, premiumSocialAccess, snapchatAccess, navigateDashboardCta, openBoosterPublish, requestNavigation, router, searchParams]);

  const {
    siteWebPanelProps,
    gmbPanelProps,
    linkedinPanelProps,

    instagramPanelProps,
    facebookPanelProps,
    tiktokPanelProps,
  } = buildDashboardPanelProps(locals);

  const directGoogleReviews = searchParams.get("googleReviews") === "1" && searchParams.get("panel") !== "gmb";
  const closeDirectGoogleReviews = () => {
    const params = new URLSearchParams(searchParams.toString());
    params.delete("googleReviews");
    params.delete("googleReviewsFrom");
    const query = params.toString();
    router.replace(query ? `/dashboard?${query}` : "/dashboard", { scroll: false });
  };

  return (
    <main id={DASHBOARD_TOP_ANCHOR_ID} className={`${styles.page} ${experienceStyles.dashboard}`}>
      <DashboardTopbar
        inrBadgePublicUrl={activeAccountId && inrBadgeProfile.userId === activeAccountId ? inrBadgePublicUrl : ""}
        inrBadgeCompanyName={inrBadgeProfile.companyLegalName}
        desktopLeftHost={desktopLeftHost}
        desktopRightHost={desktopRightHost}
        desktopNotificationsHost={desktopNotificationsHost}
        desktopNotificationMenuRef={desktopNotificationMenuRef}
        mobileNotificationMenuRef={mobileNotificationMenuRef}
        userMenuRef={userMenuRef}
        notificationMenuOpen={notificationMenuOpen}
        setNotificationMenuOpen={setNotificationMenuOpen}
        unreadNotificationsCount={unreadNotificationsCount}
        refreshNotifications={refreshNotifications}
        notificationsLoading={notificationsLoading}
        notifications={notifications}
        notificationsError={notificationsError}
        markAllNotificationsRead={markAllNotificationsRead}
        markNotificationRead={markNotificationRead}
        deleteNotification={deleteNotification}
        onNavigateCta={navigateDashboardCta}
        openPanel={openPanel}
        inrAgentEnabled={canAccessInrAgent}
        showInrAgent={false}
        isAdmin={isAdmin}
        userEmail={userEmail}
        userFirstLetter={userFirstLetter}
        profileIncomplete={profileIncomplete}
        activityIncomplete={activityIncomplete}
        userMenuOpen={userMenuOpen}
        setUserMenuOpen={setUserMenuOpen}
        onOpenHelp={openUsageGuide}
        handleLogout={async () => { await requestNavigation(handleLogout); }}
      />

      {generatorSettingsOpen ? (
        <GeneratorSettingsModal
          opportunities={oppTotal}
          onClose={closeGeneratorSettings}
          onSaved={async () => { await handleSharedGeneratorRefresh(); }}
        />
      ) : null}

      {directGoogleReviews && activeAccountId ? <DashboardGoogleReviewsOverlay key={activeAccountId + ":" + gmbPanelProps.gmbLocationName} gmb={gmbPanelProps} onClose={closeDirectGoogleReviews} /> : null}

      <DashboardChannelsSection
        cockpit={(
          <DashboardHero
            generatorPower={generatorPower}
            dnaPower={dnaScore}
            aiPower={aiScore}
            personalizationScore={personalizationScore}
            personalizationKnown={scoresKnown}
            connectedChannels={connectedChannelCount}
            totalChannels={eligibleChannelCount}
            uiBalance={uiBalance}
            channelPowerSteps={displayedGeneratorPowerSteps.map((step) => ({
              ...step,
              label: fluxBubbleItems.find((item) => item.key === step.key)?.name ?? step.key,
            }))}
            onOpenChannels={() => setChannelConnectionsOpen(true)}
            onOpenPersonalization={() => {
              void requestNavigation(() => router.push("/dashboard/personnalisation"));
            }}
          />
        )}
        generator={(
          <DashboardGeneratorHub
            onDesktopLeftHost={setDesktopLeftHost}
            onDesktopRightHost={setDesktopRightHost}
            onDesktopNotificationsHost={setDesktopNotificationsHost}
            onOpenGeneratorHelp={openUsageGuide}
            onRefreshGenerator={handleSharedGeneratorRefresh}
            kpisLoading={kpisLoading}
            generatorIsActive={generatorIsActive}
          />
        )}
        overview={{ estimatedValue, oppTotal, leadsWeek, leadsMonth }}
        onOpenGeneratorSettings={() => setGeneratorSettingsOpen(true)}
        fluxBubbleItems={dashboardChannelItems}
        channelsOpen={channelConnectionsOpen || isChannelSettingsPanel(panel)}
        onCloseChannels={closeChannelConnections}
        initialSelectedKey={isChannelSettingsPanel(panel) ? panel : undefined}
        renderSelected={item => <DashboardChannelWorkspace socialConnections={socialConnections} onPremiumSocialChange={onPremiumSocialChange} key={completionAccountId + ":" + item.key} item={item} siteWebPanelProps={siteWebPanelProps} gmbPanelProps={gmbPanelProps} facebookPanelProps={facebookPanelProps} instagramPanelProps={instagramPanelProps} linkedinPanelProps={linkedinPanelProps} tiktokPanelProps={tiktokPanelProps} threadsChannel={threadsChannel} inrBadgeSettingsProps={inrBadgeSettingsProps} inrSearchConnected={inrSearchConnected} inrSearchUrl={inrSearchUrl} inrSearchDirectoryEnabled={inrSearchDirectoryEnabled} nativeChannelStates={nativeChannelStates} />}
        goToModule={goToModule}
        openPanel={openPanel}
        onOpenSites={siteAdminPilotIdentity && siteAdminPilotIdentity.actorId === actorUserId && siteAdminPilotIdentity.accountId === activeAccountId ? () => { void openPanel("site_web"); } : undefined}
        onOpenChannelsHelp={() => setHelpCanauxOpen(true)}
        onOpenStats={openStatsModule}
        onOpenBoosterPublish={openBoosterPublish}
        onOpenBoosterStats={openBoosterStats}
        standardMode={isStandardEdition}
        isAdmin={isAdmin}
        inrAgentEnabled={canAccessInrAgent}
      />

      <DashboardBoosterModalLayer
        key={boosterPublishSession}
        mode={dashboardBoosterModal}
        companyName={inrBadgeProfile.companyLegalName}
        initialChannelIdentity={{
          actorUserId,
          accountId: initialBrowserCacheAccountId,
          channelDetails: {
            site_web: { type: "url", label: siteWebSavedUrl, href: siteWebSavedUrl },
            inr_search: { type: "page", label: inrBadgeProfile.companyLegalName, href: inrSearchUrl },
            gmb: { type: "location", label: gmbLocationLabel, href: gmbUrl },
            facebook: { type: "page", label: fbSelectedPageName, href: facebookUrl },
            instagram: { type: "account", label: instagramUsername, href: instagramUrl },
            ...(premiumSocialAccess ? {
              snapchat: { type: "account", label: socialConnections.snapchat.label, href: socialConnections.snapchat.url },
              bluesky: { type: "account", label: socialConnections.bluesky.label, href: socialConnections.bluesky.url },
              dailymotion: { type: "account", label: socialConnections.dailymotion.label, href: socialConnections.dailymotion.url },
            } : {}),
            ...(metaPilotEnabled ? { threads: { type: "account", label: threadsChannel.connection.username, href: threadsUrl } } : {}),
            linkedin: { type: "profile", label: linkedinSelectedOrganizationId ? linkedinSelectedOrganizationName : linkedinDisplayName, href: linkedinPreferredUrl },
            x: { type: "account", label: xProfileUrl, href: xProfileUrl },
            tiktok: { type: "account", label: tiktokUsername, href: tiktokProfileUrl },
            youtube_shorts: { type: "channel", label: youtubeShortsUrl, href: youtubeShortsUrl },
            pinterest: { type: "account", label: pinterestUrl, href: pinterestUrl },
          },
        }}
        initialConnectedChannels={{

          site_web: Boolean(normalizeSiteUrl(siteWebSavedUrl)),
          inr_search: Boolean(canAccessInrSearch && inrSearchConnected),
          gmb: Boolean(gmbAccountConnected && gmbConfigured && gmbConnectionStatus !== "needs_update"),
          facebook: Boolean(facebookAccountConnected && facebookPageConnected && facebookConnectionStatus !== "needs_update"),
          instagram: Boolean(instagramAccountConnected && instagramConnected && instagramConnectionStatus !== "needs_update"),
          ...(premiumSocialAccess ? { snapchat: socialConnections.snapchat.connected, bluesky: socialConnections.bluesky.connected, dailymotion: socialConnections.dailymotion.connected } : {}),
          ...(metaPilotEnabled ? { threads: threadsConnected && threadsConnectionStatus !== "needs_update" } : {}),
          linkedin: Boolean(linkedinAccountConnected && linkedinConnectionStatus !== "needs_update"),
          x: Boolean(canAccessX && xConnected && xConnectionStatus !== "needs_update"),
          // TikTok suit maintenant le même état hydraté que les autres canaux.
          // Si l'OAuth réel est actif, la bulle Booster est allumée dès l'ouverture.
          tiktok: Boolean(tiktokConnected),
          // YouTube suit aussi l'état Dashboard déjà hydraté.
          // Ça évite que l'icône arrive après les autres dans Booster / Publier.
          youtube_shorts: Boolean(youtubeShortsConnected),
          pinterest: Boolean(canAccessPinterest && pinterestConnected),
        }}
        onClose={() => {
          setDashboardBoosterModal(null);
          if (searchParams.get("action") === "publish" || searchParams.get("stats") === "1" || searchParams.get("draftId")) {
            router.replace("/dashboard", { scroll: false });
          }
        }}
      />

      <SettingsDrawer
        basicAccountAccess={panel === "compte" || panel === "abonnement"}
        title={isDashboardAccountPanel(panel) ? topbarT("myAccount") : isDashboardBoutiquePanel(panel) ? dashboardCopy.userMenu.shop : getDrawerTitle(panel, dashboardCopy)}
        isOpen={isDrawerPanel(panel) && !isChannelSettingsPanel(panel)}
        onClose={requestCloseSettingsDrawer}
        closeOnBackdrop={!settingsDrawerRequiresExplicitClose}
        closeOnEscape={!settingsDrawerRequiresExplicitClose}
        headerActions={panel === "inertie" ? <HelpButton onClick={() => setHelpInertieOpen(true)} title={i18nT("aide_mon_inertie_beeca900")} /> : undefined}
      >
        {isDashboardAccountPanel(panel) ? <DrawerHeaderTabs><DashboardAccountTabs panel={panel} onSelect={selectSettingsTab} /></DrawerHeaderTabs> : null}
        {isDashboardBoutiquePanel(panel) ? <DrawerHeaderTabs><DashboardBoutiqueTabs panel={panel} view={boutiqueView} onSelect={selectBoutiqueTab} /></DrawerHeaderTabs> : null}
        <div
          id={isDashboardAccountPanel(panel) ? DASHBOARD_ACCOUNT_PANEL_ID : isDashboardBoutiquePanel(panel) ? DASHBOARD_BOUTIQUE_PANEL_ID : undefined}
          role={isDashboardAccountPanel(panel) || isDashboardBoutiquePanel(panel) ? "tabpanel" : undefined}
          aria-labelledby={isDashboardAccountPanel(panel) ? getDashboardAccountTabId(panel) : isDashboardBoutiquePanel(panel) ? getDashboardBoutiqueTabId(panel === "boutique" && boutiqueView === "orders" ? "orders" : panel) : undefined}
          tabIndex={isDashboardAccountPanel(panel) || isDashboardBoutiquePanel(panel) ? 0 : undefined}
        >
        <DashboardSettingsDrawerContent
            key={completionAccountId || "dashboard-channel-settings"}
            edition={dashboardEdition}
            panel={isChannelSettingsPanel(panel) ? null : panel}
            inlineShopNavigation={isDashboardBoutiquePanel(panel)}
            boutiqueView={boutiqueView}
            onBoutiqueViewChange={setBoutiqueView}
            onUnsavedChange={handleSettingsDrawerUnsavedChange}
            inertiaSnapshot={inertiaSnapshot}
            openPanel={openPanel}
            referralName={referralName}
            referralPhone={referralPhone}
            referralEmail={referralEmail}
            referralFrom={referralFrom}
            referralSubmitting={referralSubmitting}
            referralNotice={referralNotice}
            referralError={referralError}
            onReferralNameChange={setReferralName}
            onReferralPhoneChange={setReferralPhone}
            onReferralEmailChange={setReferralEmail}
            onReferralFromChange={setReferralFrom}
            submitReferral={submitReferral}

          />
        </div>
      </SettingsDrawer>

      <DashboardHelpModals
        edition={dashboardEdition}

        helpGeneratorOpen={helpGeneratorOpen}
        helpCanauxOpen={helpCanauxOpen}

        helpSiteWebOpen={helpSiteWebOpen}
        helpInertieOpen={helpInertieOpen}
        helpFacebookOpen={helpFacebookOpen}
        helpInstagramOpen={helpInstagramOpen}
        onCloseGenerator={closeUsageGuide}
        usageGuide={{
          edition: dashboardEdition,
          accountingAccess,
          metaPilotEnabled,
          inrAgentEnabled: canAccessInrAgent,
          progress: {
            channels: generatorPower,
            dna: dnaScore,
            ai: aiScore,
            connected: connectedChannelCount,
            total: eligibleChannelCount,
            uiBalance,
            isActive: generatorIsActive,
          },
          onNavigate: navigateUsageGuide,
        }}
        onCloseCanaux={() => setHelpCanauxOpen(false)}

        onCloseSiteWeb={() => setHelpSiteWebOpen(false)}
        onCloseInertie={() => setHelpInertieOpen(false)}
        onCloseFacebook={() => setHelpFacebookOpen(false)}
        onCloseInstagram={() => setHelpInstagramOpen(false)}
      />

      <footer className={`${styles.footer} ${experienceStyles.footer}`}>
        <div className={styles.footerLeft}>{i18nT("2026_inrcy_abae7872")}</div>
      </footer>
    </main>
  );
}
