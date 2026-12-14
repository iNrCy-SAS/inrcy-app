"use client";

import { isChannelReleased } from "@/lib/socialChannelRelease";
import { useLocale, useTranslations } from "next-intl";
import { isStandardDashboardEdition } from "@/lib/dashboardEdition";
import { getLocalizedErrorMessage } from "@/lib/userFacingErrors";

import { useCallback, useMemo, useRef, useState } from "react";
import { planInrAssistantStatsViewPatch, isInrAssistantStatsViewPatchApplied, selectedStatsVisibilityIndexRange, type InrAssistantStatsIndexHistory } from "@/lib/inrAssistantStatsViewState";
import type { VisibilityIndexRange } from "@/lib/inrstats/visibilityIndexSnapshots";
import styles from "./stats.module.css";
import panorama from "./statsPanorama.module.css";
import StatsEvolution from "./StatsEvolution";
import StatsOverview, { StatsOverviewMetrics, type StatsOverviewChannel } from "./StatsOverview";
import { measuredStatsVisibility } from "./stats.visibility";
import { extractStatsTrend } from "./stats.trends";
import StatsViewNavigator, { ChartIcon } from "./StatsViewNavigator";
import { buildStatsNavigationPages, type StatsPanelKey } from "./stats.navigation";
import { useRouter } from "next/navigation";
import ResponsiveActionButton from "../_components/ResponsiveActionButton";
import HelpButton from "../_components/HelpButton";
import HelpModal from "../_components/HelpModal";
import DashboardToolHeading from "../_components/DashboardToolHeading";
import {
  applyStatsChannelAccessPolicy,
  applyStatsEditionActionPolicy,
  buildCubeModel,
  buildInrcyActivityStats,
  buildSummaryActionItems,
  emptyCubeState,
  fmtInt,
  safeNum,
  isPremiumStatsRecommendedTool,
  type CubeKey,
  type CubeModel,
  type CubeState,
  type Overview,
  type Period,
  type StatsTranslator,
} from "./stats.shared";
import {
  EMPTY_INRBADGE_STATS,
  EMPTY_INR_SEARCH_STATS,
  EMPTY_MAIL_STATS,
  buildInrBadgeCubeModel,
  buildInrSearchCubeModel,
  buildInrSearchOpportunity30,
  buildMailCubeModel,
  buildMailOpportunity30,
  cleanChannelIdentityHint,
  type CachedChannelConnectivity,
  type ChannelIdentityHints,
  type InrBadgeStatsSnapshot,
  type InrSearchStatsSnapshot,
  type MailStatsSnapshot,
  type OfficialChannelConnectionStatuses,
} from "./stats.client-foundations";
import { useStatsChannelIdentitySync, useStatsDataController } from "./stats.client-hooks";
import { formatStableStatsValue, hasCommittedStatsSnapshot } from "./stats.client-stability";
import { Cube } from "./stats.ui";
import { useDashboardViewerAccess } from "@/app/dashboard/_components/DashboardViewerAccessProvider";
import { useDashboardEdition } from "@/app/dashboard/_components/DashboardEditionProvider";
import { useInrAssistantRefresh } from "../_hooks/useInrAssistantRefresh";
import { useInrAssistantStatsCommands } from "../_hooks/useInrAssistantStatsCommands";

type StatsClientProps = {
  initialInrSearch?: {
    published: boolean;
    slug: string;
    publicUrl: string;
    pageTitle: string;
  };
};

const STATS_CHANNEL_ICON_SRC: Record<CubeKey, string> = {
  inrbadge: "/icons/inrbadge-dashboard.png",
  inr_search: "/icons/inr-search-bubble-128.png",

  site_web: "/icons/site-web.jpg",
  gmb: "/icons/google.jpg",
  facebook: "/icons/facebook.png",
  instagram: "/icons/instagram.jpg",
  threads: "/icons/threads.svg",
  snapchat: "/icons/snapchat.svg",
  bluesky: "/icons/bluesky.svg",
  dailymotion: "/icons/dailymotion.svg",
  linkedin: "/icons/linkedin.png",
  x: "/icons/x.svg",
  mails: "/icons/mails-inrcy-dashboard-v2.png",
  tiktok: "/icons/tiktok.png",
  youtube_shorts: "/icons/youtube-shorts.png",
  pinterest: "/icons/pinterest-logo-128.png",
};

function isStatsModelConnectionPending(model: CubeModel) {
  return model.connectionStatus === "unavailable" ||
    (model.key === "mails" && !!model.connectionPending) ||
    (model.key === "inr_search" && model.loading);
}

function isStatsModelConnected(model: CubeModel) {
  if (isStatsModelConnectionPending(model)) return false;
  const isSite = model.key === "site_web";
  return isSite
    ? !!model.connections.ga4 || !!model.connections.gsc
    : !!model.connections.main;
}

export default function StatsClient({ initialInrSearch }: StatsClientProps) {
  const locale = useLocale();
  const i18nT = useTranslations("stats");
  const runtimeT = i18nT as unknown as StatsTranslator;
  const formatInt = (value: number) => fmtInt(value, locale);
  const router = useRouter();
  const dashboardEdition = useDashboardEdition();
  const { metaPilotEnabled, snapchatAccess, premiumSocialAccess, xChannelAccess, activeAccountId } = useDashboardViewerAccess();
  const standardMode = isStandardDashboardEdition(dashboardEdition);
  const [helpOpen, setHelpOpen] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isGeneratingReport, setIsGeneratingReport] = useState(false);
  const [reportNotice, setReportNotice] = useState<string | null>(null);
  const [lastRefreshAt, setLastRefreshAt] = useState<number | null>(null);

  // ✅ Période globale (7j / 30j) pour éviter un mix incohérent entre blocs.
  const period: Period = 30;

  const [dataByCube, setDataByCube] = useState<Record<CubeKey, CubeState>>(emptyCubeState);

  const [summaryOpp, setSummaryOpp] = useState<{ loading: boolean; total: number; byCube: Record<CubeKey, number> }>({
    loading: true,
    total: 0,
    byCube: { inrbadge: 0, inr_search: 0,  site_web: 0, gmb: 0, facebook: 0, instagram: 0, threads: 0, snapchat: 0, bluesky: 0, dailymotion: 0, linkedin: 0, x: 0, mails: 0, tiktok: 0, youtube_shorts: 0, pinterest: 0 },
  });
  const [summaryProfile, setSummaryProfile] = useState<{ lead_conversion_rate: number; avg_basket: number }>({ lead_conversion_rate: 0, avg_basket: 0 });
  const [summaryEstimatedByCube, setSummaryEstimatedByCube] = useState<Record<CubeKey, number>>({
    inrbadge: 0,
    inr_search: 0,

    site_web: 0,
    gmb: 0,
    facebook: 0,
    instagram: 0,
    threads: 0,
    snapchat: 0,
    bluesky: 0,
    dailymotion: 0,
    linkedin: 0,
    x: 0,
    mails: 0,
    tiktok: 0,
    youtube_shorts: 0,
    pinterest: 0,
  });
  const [summaryHydrated, setSummaryHydrated] = useState(false);
  const [activeStatsPanel, setActiveStatsPanel] = useState<StatsPanelKey>("all");
  const [statsEvolutionView, setStatsEvolutionView] = useState<"measured" | "index">("measured");
  const [statsMetric, setStatsMetric] = useState<"visibility" | "clicks">("visibility");
  const [statsChannel, setStatsChannel] = useState<CubeKey | "all">("all");
  const [statsIndexSelection, setStatsIndexSelection] = useState<{ accountId: string; channel: string; preferredRange: VisibilityIndexRange }>({ accountId: activeAccountId, channel: "all", preferredRange: 3 });
  const statsIndexChannel = statsIndexSelection.accountId === activeAccountId ? statsIndexSelection.channel : "all";
  const statsIndexRange = statsIndexSelection.accountId === activeAccountId ? statsIndexSelection.preferredRange : 3;
  const setStatsIndexChannel = (channel: string) => setStatsIndexSelection({ accountId: activeAccountId, channel, preferredRange: statsIndexRange });
  const setStatsIndexRange = (preferredRange: VisibilityIndexRange) => setStatsIndexSelection({ accountId: activeAccountId, channel: statsIndexChannel, preferredRange });
  const [statsIndexHistory, setStatsIndexHistory] = useState<InrAssistantStatsIndexHistory>({ accountId: "", channel: "all", range: null, availableRanges: [], ready: false });
  const onStatsIndexHistoryChange = useCallback((state: InrAssistantStatsIndexHistory) => {
    setStatsIndexHistory(previous => JSON.stringify(previous) === JSON.stringify(state) ? previous : state);
  }, []);
  const [statsMenuOpen, setStatsMenuOpen] = useState(false);
  const [dailyBootReady, setDailyBootReady] = useState(false);
  const [mailStats, setMailStats] = useState<MailStatsSnapshot>(EMPTY_MAIL_STATS);
  const [inrBadgeStats, setInrBadgeStats] = useState<InrBadgeStatsSnapshot>(EMPTY_INRBADGE_STATS);
  const [inrSearchStats, setInrSearchStats] = useState<InrSearchStatsSnapshot>(() => ({
    ...EMPTY_INR_SEARCH_STATS,
    enabled: Boolean(initialInrSearch?.published),
    slug: String(initialInrSearch?.slug || ""),
    publicUrl: String(initialInrSearch?.publicUrl || ""),
    pageTitle: String(initialInrSearch?.pageTitle || ""),
  }));
  const [channelIdentityHints, setChannelIdentityHints] = useState<ChannelIdentityHints>({});
  const [cachedChannelConnectivity, setCachedChannelConnectivity] = useState<CachedChannelConnectivity>({});
  const [officialChannelConnectionStatuses, setOfficialChannelConnectionStatuses] = useState<OfficialChannelConnectionStatuses>({});

  // In-memory cache to avoid duplicate fetch bursts (React strict-mode/dev & quick navigations)
  const periodCacheRef = useRef(new Map<number, Record<CubeKey, Overview>>());
  const [refreshNonce, setRefreshNonce] = useState(0);
  const hydratedPeriodsRef = useRef(new Set<number>());
  const lastAutoRefreshAtRef = useRef(0);
  const refreshTimeoutRef = useRef<number | null>(null);
  const lastServerCacheCheckAtRef = useRef(0);
  const serverCacheCheckPromiseRef = useRef<Promise<void> | null>(null);

  useStatsChannelIdentitySync({
    refreshNonce,
    setChannelIdentityHints,
    setCachedChannelConnectivity,
    setOfficialChannelConnectionStatuses,
  });

  const { handleSharedStatsRefresh, refreshAssistantSnapshot } = useStatsDataController({
    period,
    refreshNonce,
    dailyBootReady,
    isRefreshing,
    periodCacheRef,
    hydratedPeriodsRef,
    lastAutoRefreshAtRef,
    refreshTimeoutRef,
    lastServerCacheCheckAtRef,
    serverCacheCheckPromiseRef,
    setDataByCube,
    setSummaryHydrated,
    setSummaryOpp,
    setSummaryProfile,
    setSummaryEstimatedByCube,
    setLastRefreshAt,
    setIsRefreshing,
    setRefreshNonce,
    setDailyBootReady,
    setMailStats,
    setInrBadgeStats,
    setInrSearchStats,
    includeMailStats: !standardMode,
  });

  useInrAssistantRefresh({ topics: ["stats", "channels"], accountId: activeAccountId, blocked: isRefreshing || isGeneratingReport || !dailyBootReady, refresh: ({ canApply }) => refreshAssistantSnapshot(canApply) });

  const bulkStatsReady = summaryHydrated && !summaryOpp.loading;
  const inrBadgeStatsReady = hasCommittedStatsSnapshot(inrBadgeStats);
  const inrSearchStatsReady = hasCommittedStatsSnapshot(inrSearchStats);
  const mailStatsReady = standardMode || hasCommittedStatsSnapshot(mailStats);
  const opportunityReadyByCube = useMemo<Record<CubeKey, boolean>>(() => ({
    inrbadge: inrBadgeStatsReady,
    inr_search: inrSearchStatsReady,

    site_web: bulkStatsReady,
    gmb: bulkStatsReady,
    facebook: bulkStatsReady,
    instagram: bulkStatsReady,
    threads: bulkStatsReady,
    snapchat: bulkStatsReady,
    bluesky: bulkStatsReady,
    dailymotion: bulkStatsReady,
    linkedin: bulkStatsReady,
    x: bulkStatsReady,
    mails: mailStatsReady,
    tiktok: bulkStatsReady,
    youtube_shorts: bulkStatsReady,
    pinterest: bulkStatsReady,
  }), [bulkStatsReady, inrBadgeStatsReady, inrSearchStatsReady, mailStatsReady]);
  const allStatsNumbersReady = bulkStatsReady && inrBadgeStatsReady && inrSearchStatsReady && mailStatsReady;
  const stableCount = (value: number, ready: boolean) => formatStableStatsValue({
    ready,
    value: formatInt(value),
  });
  const stableOpportunity = (value: number, ready: boolean) => formatStableStatsValue({
    ready,
    value: formatInt(value),
    prefix: "+",
  });
  const stableRevenue = (value: number, ready: boolean) => formatStableStatsValue({
    ready,
    value: formatInt(value),
    prefix: "+",
    suffix: " €",
  });

  const mailOpportunity30 = useMemo(
    () => (standardMode || !mailStatsReady ? 0 : buildMailOpportunity30(mailStats)),
    [mailStats, mailStatsReady, standardMode],
  );
  const inrBadgeOpportunity30 = useMemo(
    () => inrBadgeStatsReady ? Math.max(0, Math.round(safeNum(inrBadgeStats.opportunity30))) : 0,
    [inrBadgeStats.opportunity30, inrBadgeStatsReady],
  );
  const inrSearchOpportunity30 = useMemo(
    () => inrSearchStatsReady ? buildInrSearchOpportunity30(inrSearchStats) : 0,
    [inrSearchStats, inrSearchStatsReady],
  );

  const centralByCube = useMemo<Record<CubeKey, number>>(() => {
    const next: Record<CubeKey, number> = {
      ...summaryOpp.byCube,
      threads: metaPilotEnabled ? safeNum(summaryOpp.byCube.threads) : 0,
      snapchat: premiumSocialAccess && isChannelReleased("snapchat", snapchatAccess) ? safeNum(summaryOpp.byCube.snapchat) : 0,
      bluesky: premiumSocialAccess ? safeNum(summaryOpp.byCube.bluesky) : 0,
      dailymotion: premiumSocialAccess && isChannelReleased("dailymotion") ? safeNum(summaryOpp.byCube.dailymotion) : 0,
      inrbadge: inrBadgeOpportunity30,
      inr_search: inrSearchOpportunity30,
      mails: standardMode ? 0 : mailOpportunity30,
    };

    // L'état officiel de connexion est prioritaire sur tout snapshot de statistiques.
    // Un canal déconnecté ou à reconnecter ne doit jamais conserver d'anciens chiffres.
    for (const [key, status] of Object.entries(officialChannelConnectionStatuses)) {
      if (status && status !== "connected" && key in next) next[key as CubeKey] = 0;
    }

    return next;
  }, [inrBadgeOpportunity30, inrSearchOpportunity30, mailOpportunity30, officialChannelConnectionStatuses, standardMode, summaryOpp.byCube, metaPilotEnabled, snapchatAccess, premiumSocialAccess]);

  const centralPotential30 = Math.max(
    0,
    Object.values(centralByCube).reduce((sum, value) => sum + safeNum(value), 0),
  );

  const models: CubeModel[] = useMemo(() => {
    const cachedOverviews = periodCacheRef.current.get(period);
    const sharedActivityOverview = (
      (cachedOverviews ? Object.values(cachedOverviews) : []).find((overview) => overview?.inrcyActivity) ||
      Object.values(dataByCube).map((state) => state?.ov).find((overview) => overview?.inrcyActivity) ||
      null
    ) as Overview | null;
    const inrSearchPublicationActivity = sharedActivityOverview
      ? buildInrcyActivityStats("inr_search", sharedActivityOverview)
      : null;
    const baseModels: CubeModel[] = [
      buildInrBadgeCubeModel(period, inrBadgeStats, { appointmentsEnabled: !standardMode }, locale, runtimeT),
      buildCubeModel("site_web", i18nT("site_web_c72c13ef"), i18nT("subtitle_your_image"), period, dataByCube.site_web, centralByCube, officialChannelConnectionStatuses.site_web, locale, runtimeT),
      buildCubeModel("gmb", i18nT("google_business_a605b655"), i18nT("visibilite_locale_afa9cdc9"), period, dataByCube.gmb, centralByCube, officialChannelConnectionStatuses.gmb, locale, runtimeT),
      buildInrSearchCubeModel(period, inrSearchStats, locale, runtimeT, inrSearchPublicationActivity),
      buildCubeModel("facebook", i18nT("facebook_82da67b2"), i18nT("subtitle_social_visibility"), period, dataByCube.facebook, centralByCube, officialChannelConnectionStatuses.facebook, locale, runtimeT),
      ...(metaPilotEnabled ? [buildCubeModel("threads", "Threads", i18nT("subtitle_social_visibility"), period, dataByCube.threads, centralByCube, officialChannelConnectionStatuses.threads, locale, runtimeT)] : []),
      ...(premiumSocialAccess && isChannelReleased("snapchat", snapchatAccess) ? [buildCubeModel("snapchat", "Snapchat", i18nT("subtitle_social_visibility"), period, dataByCube.snapchat, centralByCube, officialChannelConnectionStatuses.snapchat, locale, runtimeT)] : []),
      ...(premiumSocialAccess ? [buildCubeModel("bluesky", "Bluesky", i18nT("subtitle_social_visibility"), period, dataByCube.bluesky, centralByCube, officialChannelConnectionStatuses.bluesky, locale, runtimeT)] : []),
      ...(premiumSocialAccess && isChannelReleased("dailymotion") ? [buildCubeModel("dailymotion", "Dailymotion", i18nT("subtitle_social_visibility"), period, dataByCube.dailymotion, centralByCube, officialChannelConnectionStatuses.dailymotion, locale, runtimeT)] : []),
      buildCubeModel("instagram", i18nT("instagram_5721bbef"), i18nT("subtitle_brand_visibility"), period, dataByCube.instagram, centralByCube, officialChannelConnectionStatuses.instagram, locale, runtimeT),
      buildCubeModel("linkedin", i18nT("linkedin_6b6390a4"), i18nT("subtitle_professional_visibility"), period, dataByCube.linkedin, centralByCube, officialChannelConnectionStatuses.linkedin, locale, runtimeT),
      buildCubeModel("tiktok", i18nT("tiktok_fc49f156"), i18nT("subtitle_short_photos_videos"), period, dataByCube.tiktok, centralByCube, officialChannelConnectionStatuses.tiktok, locale, runtimeT),
      buildCubeModel("youtube_shorts", i18nT("youtube_558865a1"), i18nT("subtitle_short_long_videos"), period, dataByCube.youtube_shorts, centralByCube, officialChannelConnectionStatuses.youtube_shorts, locale, runtimeT),
      buildCubeModel("pinterest", i18nT("title_pinterest"), i18nT("subtitle_inspiration_ideas"), period, dataByCube.pinterest, centralByCube, officialChannelConnectionStatuses.pinterest, locale, runtimeT),
      buildCubeModel("x", "X", i18nT("subtitle_social_visibility"), period, dataByCube.x, centralByCube, officialChannelConnectionStatuses.x, locale, runtimeT),
      ...(!standardMode ? [buildMailCubeModel(mailStats, period, locale, runtimeT)] : []),
    ];

    return baseModels.map((model) => {
      const officialStatus = officialChannelConnectionStatuses[model.key];
      const cachedConnected = officialStatus
        ? officialStatus === "connected"
        : cachedChannelConnectivity[model.key] === true;
      const isSite = model.key === "site_web";
      const liveConnected = isSite
        ? Boolean(model.connections.ga4 || model.connections.gsc)
        : Boolean(model.connections.main);
      const forceUnavailable = Boolean(officialStatus && officialStatus !== "connected");
      const hydratedModel: CubeModel = forceUnavailable
        ? {
            ...model,
            connectionStatus: officialStatus,
            connectionPending: false,
            connections: isSite
              ? { ...model.connections, ga4: false, gsc: false }
              : { ...model.connections, main: false },
            opportunity30: 0,
            capturedLeads: { week: 0, month: 0 },
            action: {
              key: "connect",
              title: officialStatus === "needs_update" ? i18nT("reconnecter_value_d8079aa6", { value0: model.title }) : i18nT("connexion_a33c58f5"),
              detail: officialStatus === "needs_update"
                ? i18nT("stats_reconnect_expired_channel")
                : i18nT("stats_connect_channel_to_activate"),
              href: "/dashboard",
              pill: i18nT("connexion_a33c58f5"),
            },
          }
        : cachedConnected && !liveConnected
          ? {
            ...model,
            connectionPending: false,
            connectionStatus: "connected",
            connections: isSite
              ? { ...model.connections, ga4: true }
              : { ...model.connections, main: true },
          }
          : model;
      const availabilityAwareModel: CubeModel = officialStatus === "unavailable"
        ? {
            ...hydratedModel,
            connectionPending: true,
            action: {
              key: "loading",
              title: i18nT("synchronisation_indisponible_8d911564"),
              detail: i18nT("stats_old_data_neutralized"),
              href: "",
              pill: i18nT("connexion_a33c58f5"),
            },
          }
        : hydratedModel;
      const identityHint = cleanChannelIdentityHint(channelIdentityHints[model.key]);
      const identityAwareModel = identityHint
        ? {
            ...availabilityAwareModel,
            // La source fraîche est la même que celle des bulles du Dashboard.
            // Elle prend donc le dessus sur un éventuel snapshot iNrStats plus ancien.
            accountLabel: identityHint,
          }
        : availabilityAwareModel;

      return {
        ...identityAwareModel,
        action: applyStatsChannelAccessPolicy(
          applyStatsEditionActionPolicy(identityAwareModel.action, standardMode), model.key, xChannelAccess,
        ),
      };
    });
  }, [cachedChannelConnectivity, centralByCube, channelIdentityHints, dataByCube, i18nT, inrBadgeStats, inrSearchStats, locale, mailStats, officialChannelConnectionStatuses, period, runtimeT, standardMode, metaPilotEnabled, snapchatAccess, premiumSocialAccess, xChannelAccess]);

  const computedEstimatedByCube = useMemo<Record<CubeKey, number>>(() => {
    const rate = Math.max(0, safeNum(summaryProfile.lead_conversion_rate)) / 100;
    const basket = Math.max(0, safeNum(summaryProfile.avg_basket));
    const estimate = (opportunities: number) => Math.round(Math.max(0, safeNum(opportunities)) * rate * basket);

    return {
      inrbadge: estimate(centralByCube.inrbadge),
      inr_search: estimate(centralByCube.inr_search),

      site_web: estimate(centralByCube.site_web),
      gmb: estimate(centralByCube.gmb),
      facebook: estimate(centralByCube.facebook),
      instagram: estimate(centralByCube.instagram),
      threads: metaPilotEnabled ? estimate(centralByCube.threads) : 0,
      snapchat: premiumSocialAccess && isChannelReleased("snapchat", snapchatAccess) ? estimate(centralByCube.snapchat) : 0,
      bluesky: premiumSocialAccess ? estimate(centralByCube.bluesky) : 0,
      dailymotion: premiumSocialAccess && isChannelReleased("dailymotion") ? estimate(centralByCube.dailymotion) : 0,
      linkedin: estimate(centralByCube.linkedin),
      x: estimate(centralByCube.x),
      mails: standardMode ? 0 : estimate(centralByCube.mails),
      tiktok: estimate(centralByCube.tiktok),
      youtube_shorts: estimate(centralByCube.youtube_shorts),
      pinterest: estimate(centralByCube.pinterest),
    };
  }, [centralByCube, standardMode, metaPilotEnabled, snapchatAccess, premiumSocialAccess, summaryProfile.avg_basket, summaryProfile.lead_conversion_rate]);

  const summaryActionItems = useMemo(() => buildSummaryActionItems({
    centralByCube,
    computedEstimatedByCube,
    models,
    summaryEstimatedByCube,
    t: runtimeT,
  }), [centralByCube, computedEstimatedByCube, models, runtimeT, summaryEstimatedByCube]);

  const summaryActionByChannel = useMemo(() => {
    return new Map(summaryActionItems.map((item) => [item.key, item]));
  }, [summaryActionItems]);

  const connectedChannelsCount = useMemo(() => {
    return models.reduce((total, model) => total + (isStatsModelConnected(model) ? 1 : 0), 0);
  }, [models]);

  const totalCapturedLeads30 = useMemo(() => {
    return models.reduce((total, model) => total + safeNum(model.capturedLeads.month), 0);
  }, [models]);

  const activeModel = activeStatsPanel === "all" || activeStatsPanel === "evolution"
    ? null
    : models.find((model) => model.key === activeStatsPanel) ?? models[0] ?? null;
  const navigationPages = buildStatsNavigationPages(models, i18nT("vue_globale_08073c33"), STATS_CHANNEL_ICON_SRC, i18nT("panorama_evolution"));

  const overviewChannels: StatsOverviewChannel[] = models.map((model) => {
    const actionItem = summaryActionByChannel.get(model.key);
    const revenue = summaryEstimatedByCube[model.key] || computedEstimatedByCube[model.key] || actionItem?.revenue || 0;
    const opportunityReady = opportunityReadyByCube[model.key];
    const revenueReady = opportunityReady && bulkStatsReady;
    const connected = isStatsModelConnected(model);
    const displayedTool = actionItem?.badge ?? model.action.pill;
    const premiumLocked = model.action.premiumLocked === true ||
      (standardMode && connected && isPremiumStatsRecommendedTool(actionItem?.recommendedTool));
    const actionHref = model.action.historyOnly || premiumLocked ? "" : actionItem?.actionHref || model.action.href || "#";
    const actionTitle = premiumLocked
      ? i18nT("stats_premium_action_locked", { tool: displayedTool })
      : connected ? i18nT("stats_run_recommended_action") : i18nT("stats_configure_channel");

    return {
      key: model.key,
      title: model.title,
      accountLabel: model.accountLabel,
      subtitle: model.subtitle,
      iconSrc: STATS_CHANNEL_ICON_SRC[model.key],
      status: model.connectionStatus === "needs_update" ? "needs_update"
        : isStatsModelConnectionPending(model) ? "pending" : connected ? "connected" : "disconnected",
      trend: opportunityReady ? extractStatsTrend(model.key, dataByCube[model.key]?.ov, connected) : null,
      opportunities: stableOpportunity(model.opportunity30, opportunityReady),
      opportunityValue: opportunityReady ? Math.max(0, safeNum(model.opportunity30)) : null,
      visibilityValue: !opportunityReady || !connected ? null
        : model.key === "inrbadge" ? inrBadgeStats.error ? null : inrBadgeStats.views.month
        : model.key === "inr_search" ? inrSearchStats.error ? null : inrSearchStats.views.month
        : measuredStatsVisibility(model.key, dataByCube[model.key]?.ov),
      revenue: stableRevenue(revenue, revenueReady),
      actionLabel: model.action.historyOnly ? "" : displayedTool,
      actionTitle: model.action.historyOnly ? "" : actionTitle,
      actionHref,
      premiumLocked,
    };
  });

  const navigateFromStats = (href: string) => {
    if (/^https?:\/\//i.test(href)) window.open(href, "_blank", "noopener,noreferrer");
    else if (href.startsWith("/api/")) window.location.href = href;
    else router.push(href);
  };

  async function generateStatsReportNow() {
    if (dashboardEdition === "basic" || isGeneratingReport) return;

    setIsGeneratingReport(true);
    setReportNotice(i18nT("report_generation_progress"));

    try {
      const response = await fetch("/api/agent/actions/send-stats-report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ origin: "inrstats" }),
      });
      const payload = (await response.json().catch(() => null)) as {
        sent?: boolean;
        recipientEmail?: string;
        error?: string;
        detail?: string;
      } | null;

      if (!response.ok || !payload?.sent) {
        throw new Error(
          payload?.error ||
            payload?.detail ||
            i18nT("report_generation_failed"),
        );
      }

      setReportNotice(i18nT("report_sent", {
        hasEmail: payload.recipientEmail ? "yes" : "no",
        email: payload.recipientEmail || "",
      }));
      setTimeout(() => setReportNotice(null), 4500);
    } catch (error) {
      setReportNotice(getLocalizedErrorMessage(error, locale, i18nT("report_generation_failed")));
    } finally {
      setIsGeneratingReport(false);
    }
  }

  const selectStatsPanel = (panel: StatsPanelKey) => {
    setActiveStatsPanel(panel);
    setStatsMenuOpen(false);
  };

  const assistantStatsState = { accountId: activeAccountId, panel: activeStatsPanel, evolutionView: statsEvolutionView, metric: statsMetric, measuredChannel: statsChannel, indexChannel: statsIndexChannel,
    indexHistory: { ...statsIndexHistory, range: selectedStatsVisibilityIndexRange(statsIndexHistory.availableRanges, statsIndexRange) } };
  useInrAssistantStatsCommands({ accountId: activeAccountId,
    snapshot: { ...assistantStatsState, channels: models.map(model => model.key) },
    apply: patch => {
      const changes = planInrAssistantStatsViewPatch(assistantStatsState, patch, models.map(model => model.key));
      if (!changes) return false;
      if (changes.panel !== undefined) selectStatsPanel(changes.panel);
      if (changes.evolutionView !== undefined) setStatsEvolutionView(changes.evolutionView);
      if (changes.metric !== undefined) setStatsMetric(changes.metric);
      if (changes.measuredChannel !== undefined) setStatsChannel(changes.measuredChannel);
      if (changes.indexChannel !== undefined || changes.indexRangeMonths !== undefined) setStatsIndexSelection({ accountId: activeAccountId, channel: changes.indexChannel ?? statsIndexChannel, preferredRange: changes.indexRangeMonths ?? statsIndexRange });
      return true;
    },
    isApplied: patch => isInrAssistantStatsViewPatchApplied(assistantStatsState, patch),
  });

  return (
    <div className={styles.page} data-stats-layout="panorama">
      <div className={styles.header}>
        <div className={styles.headerTop}>
          <div className={styles.brand}>
            <DashboardToolHeading subtitle={i18nT("vos_donnees_analysees_en_mode_business_11b869ec")}>
            <img
              src="/inrstats-logo.png"
              alt={i18nT("inr_stats_323b32a2")}
              width={154}
              height={64}
              className={styles.headerLogo}
              loading="eager"
              decoding="sync"
              fetchPriority="high"
            />
            </DashboardToolHeading>
          </div>

          <div className={styles.headerActions}>
            <div className={styles.headerCloseControls}>
              <HelpButton onClick={() => setHelpOpen(true)} title={i18nT("aide_inr_stats_14d89e71")} size={34} />
              {dashboardEdition !== "basic" && <button
                type="button"
                className={panorama.reportButton}
                onClick={() => { void generateStatsReportNow(); }}
                disabled={isGeneratingReport}
                aria-label={i18nT("generer_un_bilan_inr_stats_manuel_30ea8535")}
                title={i18nT("creer_et_envoyer_un_bilan_manuel_f462a5fc")}
              >
                <ChartIcon />
                <span>{isGeneratingReport ? i18nT("generation_du_bilan_9b3321bd") : i18nT("panorama_report")}</span>
              </button>}
              <button
                type="button"
                className={styles.statsMobileNavButton}
                onClick={() => setStatsMenuOpen(true)}
                aria-label={i18nT("ouvrir_les_canaux_inr_stats_23157396")}
                title={i18nT("canaux_27cb4473")}
              >
                ☰
              </button>
              <ResponsiveActionButton
                desktopLabel={isRefreshing ? i18nT("refresh_in_progress") : i18nT("refresh_now")}
                mobileIcon="↻"
                onClick={() => {
                  void handleSharedStatsRefresh();
                }}
                ariaLabel={i18nT("actualiser_les_donnees_inr_stats_86d7bbef")}
                title={lastRefreshAt ? i18nT("stats_last_refresh", { time: new Date(lastRefreshAt).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", second: "2-digit" }) }) : i18nT("stats_refresh")}
              />
              <ResponsiveActionButton desktopLabel={i18nT("fermer_5ab4ec64")} mobileIcon="✕" onClick={() => router.push("/dashboard")} title={i18nT("retour_au_tableau_de_bord_72006dd2")} />
            </div>
          </div>
        </div>
        {reportNotice ? (
          <div className={styles.reportNotice} role="status">
            {reportNotice}
          </div>
        ) : null}
      </div>

      <HelpModal open={helpOpen} title={i18nT("inr_stats_323b32a2")} onClose={() => setHelpOpen(false)}>
        <p style={{ marginTop: 0 }}>
          {i18nT("inr_stats_analyse_les_donnees_recuperees_0a6b0cad")}{" "}</p>
        <ul style={{ margin: 0, paddingLeft: 18 }}>
          <li>{i18nT("comprenez_votre_potentiel_d_opportunites_sur_fa5e3aab")}</li>
          <li>{i18nT("identifiez_les_actions_a_mener_pour_09a3bade")}</li>
          <li>{i18nT("suivez_l_evolution_par_canal_et_c09ea54b")}</li>
        </ul>
      </HelpModal>

      {statsMenuOpen ? (
        <div className={styles.statsMobileDrawerOverlay} role="presentation" onClick={() => setStatsMenuOpen(false)}>
          <aside className={styles.statsMobileDrawer} aria-label={i18nT("choisir_une_vue_inr_stats_4a70e095")} onClick={(event) => event.stopPropagation()}>
            <div className={styles.statsMobileDrawerHead}>
              <strong>{i18nT("canaux_27cb4473")}</strong>
              <button type="button" onClick={() => setStatsMenuOpen(false)} aria-label={i18nT("fermer_le_menu_des_canaux_d436bbec")}>×</button>
            </div>

            <div className={styles.statsMobileDrawerList}>
              <button
                type="button"
                className={`${styles.statsMobileDrawerItem} ${styles.statsRailItemGlobal} ${connectedChannelsCount > 0 ? styles.statsRailItemConnected : styles.statsRailItemOff} ${activeStatsPanel === "all" ? styles.statsMobileDrawerItemActive : ""}`}
                onClick={() => selectStatsPanel("all")}
              >
                <span className={styles.statsRailDot} aria-hidden />
                <span className={styles.statsRailText}>
                  <b>{i18nT("tous_b97ae3b4")}</b>
                  <small>{i18nT("vue_globale_08073c33")}</small>
                </span>
                <span className={styles.statsRailValue}>{stableOpportunity(centralPotential30, allStatsNumbersReady)}</span>
              </button>

              {models.map((model) => {
                const connectionPending = isStatsModelConnectionPending(model);
                const connected = isStatsModelConnected(model);
                const reconnectRequired = model.connectionStatus === "needs_update";
                const isActive = activeStatsPanel === model.key;

                return (
                  <button
                    type="button"
                    key={model.key}
                    className={`${styles.statsMobileDrawerItem} ${isActive ? styles.statsMobileDrawerItemActive : ""} ${reconnectRequired ? styles.statsRailItemReconnect : connected ? styles.statsRailItemConnected : styles.statsRailItemOff}`}
                    onClick={() => selectStatsPanel(model.key)}
                  >
                    <span className={styles.statsRailDot} aria-hidden />
                    <span className={styles.statsRailText}>
                      <b>{model.title}</b>
                      <small>{reconnectRequired ? i18nT("a_reconnecter_bb56a9d2") : model.key === "inr_search" ? (connectionPending ? i18nT("synchronisation_cc8ad3ae") : connected ? i18nT("page_publiee_1916dffd") : i18nT("page_indisponible_1d78169a")) : connectionPending ? i18nT("verification_bb27abfb") : connected ? i18nT("connecte_ce09957c") : i18nT("deconnecte_3a67fd80")}</small>
                    </span>
                    <span className={styles.statsRailValue}>{stableOpportunity(model.opportunity30, opportunityReadyByCube[model.key])}</span>
                  </button>
                );
              })}
            </div>
          </aside>
        </div>
      ) : null}

      <div
        className={`${styles.statsWorkspace} ${activeStatsPanel === "all" || activeStatsPanel === "evolution" ? "" : styles.statsWorkspaceChannel}`}
        data-stats-view={activeStatsPanel === "all" ? "global" : activeStatsPanel === "evolution" ? "evolution" : "channel"}
      >
        <main className={styles.statsPanel}>
          <StatsViewNavigator
            pages={navigationPages}
            activeKey={activeStatsPanel === "evolution" ? "evolution" : activeModel?.key ?? "all"}
            onSelect={selectStatsPanel}
            summary={
              <StatsOverviewMetrics
                opportunities={activeModel
                  ? stableOpportunity(activeModel.opportunity30, opportunityReadyByCube[activeModel.key])
                  : stableOpportunity(centralPotential30, allStatsNumbersReady)}
                potentialRevenue={activeModel
                  ? stableRevenue(summaryEstimatedByCube[activeModel.key] || computedEstimatedByCube[activeModel.key] || 0, opportunityReadyByCube[activeModel.key] && bulkStatsReady)
                  : stableRevenue(summaryActionItems.reduce((total, item) => total + safeNum(item.revenue), 0), allStatsNumbersReady)}
                capturedLeads={activeModel
                  ? activeModel.capturedLeadsUnavailable || !opportunityReadyByCube[activeModel.key] ? "—" : `${formatInt(activeModel.capturedLeads.week)} / ${formatInt(activeModel.capturedLeads.month)}`
                  : stableCount(totalCapturedLeads30, allStatsNumbersReady)}
                capturedLabel={activeModel ? i18nT(activeModel.key === "mails"
                  ? "demandes_estimees_7j_30j_f40eb8d9"
                  : "demandes_captees_7j_30j_d1d1b0de") : undefined}
              />
            }
          />
          <StatsEvolution key={activeAccountId} snapchatAccess={snapchatAccess} enabled={activeStatsPanel === "evolution"} accountId={activeAccountId} refreshKey={refreshNonce} channels={models} ready={bulkStatsReady && !isRefreshing}
            view={statsEvolutionView} onViewChange={setStatsEvolutionView} metric={statsMetric} onMetricChange={setStatsMetric} channel={statsChannel} onChannelChange={setStatsChannel}
            indexChannel={statsIndexChannel} onIndexChannelChange={setStatsIndexChannel} indexRange={statsIndexRange} onIndexRangeChange={setStatsIndexRange} onIndexHistoryStateChange={onStatsIndexHistoryChange} />
          {activeStatsPanel === "all" ? (
            <StatsOverview
              channels={overviewChannels}
              ready={allStatsNumbersReady}
              connectedCount={allStatsNumbersReady ? `${connectedChannelsCount} / ${models.length}` : `— / ${models.length}`}
              onOpenChannel={selectStatsPanel}
              onRunAction={(channel) => {
                if (!channel.actionHref || channel.premiumLocked || channel.status === "pending") return;
                if (channel.actionHref && channel.actionHref !== "#") navigateFromStats(channel.actionHref);
                else selectStatsPanel(channel.key);
              }}
            />
          ) : activeModel ? (
            <section className={styles.channelStatsPanel} aria-label={i18nT("donnees_value_9d3b1503", { value0: activeModel.title })} aria-busy={!(opportunityReadyByCube[activeModel.key] && bulkStatsReady)}>
              <Cube
                model={activeModel}
                trend={overviewChannels.find((channel) => channel.key === activeModel.key)?.trend}
                onNavigate={navigateFromStats}
                forceOpen
                hideDetailsToggle
                estimatedRevenue={summaryEstimatedByCube[activeModel.key] || computedEstimatedByCube[activeModel.key] || 0}
                statsReady={opportunityReadyByCube[activeModel.key] && bulkStatsReady}
                channelIconSrc={STATS_CHANNEL_ICON_SRC[activeModel.key]}
              />
            </section>
          ) : null}
        </main>
      </div>
    </div>
  );
}
