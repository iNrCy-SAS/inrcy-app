"use client";

import { isChannelReleased } from "@/lib/socialChannelRelease";
import { useDashboardViewerAccess } from "@/app/dashboard/_components/DashboardViewerAccessProvider";
import { DASHBOARD_CACHE_KEYS } from "@/lib/dashboardCacheKeys";


import { useCallback, useEffect, useRef, type Dispatch, type SetStateAction } from "react";
import {
  getClientUserFacingApiError as getSimpleFrenchApiError,
  getClientUserFacingErrorMessage as getSimpleFrenchErrorMessage,
} from "@/lib/userFacingErrors";
import { PROFILE_VERSION_EVENT, type ProfileVersionChangeDetail } from "@/lib/profileVersioning";
import { fetchSharedDashboardRefreshJson } from "@/lib/dashboardRefreshOrchestrator";
import { type DashboardChannelKey, isDashboardChannelKey } from "@/lib/dashboardChannels";
import { getActiveBrowserUserId } from "@/lib/browserAccountCache";
import { subscribeToChannelConnectionUpdates } from "@/lib/channelConnectionUpdates";
import {
  markDailyStatsRefreshBootstrapChecked,
  markServerCacheSyncChecked,
  runDailyStatsRefreshBootstrap,
  wasDailyStatsRefreshBootstrapCheckedRecently,
  wasServerCacheSyncCheckedRecently,
  type DailyStatsRefreshBootstrapResponse,
} from "@/lib/dailyStatsRefreshClient";
import {
  markChannelsSynced,
  mergeChannelBlockIntoCachedSnapshots,
  readCachedChannelSyncAt,
  syncGeneratorOpportunitiesFromStatsSummary,
  type StatsWarmPeriod,
} from "../dashboard.client-cache";
import {
  cubeSessionKey,
  expectedUiSnapshotDate,
  getLocalPeriodSyncAt,
  getOverviewSnapshotDate,
  getStatsLastChannelSyncAt,
  hasCapturedLeadsBlocks,
  hasFreshLocalPeriodSnapshot,
  parseCachedCubeSnapshot,
  parseCachedSummarySnapshot,
  readUiCacheValue,
  safeNum,
  summarySessionKey,
  writeUiCacheValue,
  type BulkFetchResult,
  type ChannelRefreshResponse,
  type CubeKey,
  type CubeState,
  type Overview,
  type Period,
  type StatsBulkResponse,
} from "./stats.shared";
import {
  channelConnectionStatusesFromStates,
  channelConnectivityFromStates,
  cleanChannelIdentityHint,
  normalizeCapturedLeads,
  normalizeInrBadgeStatsSnapshot,
  normalizeInrSearchStatsSnapshot,
  normalizeMailStatsSnapshot,
  readCachedDashboardChannelConnectivity,
  readCachedDashboardChannelIdentityHints,
  readCachedMailStats,
  unavailableOfficialChannelConnectivity,
  unavailableOfficialChannelStatuses,
  writeCachedMailStats,
  type CachedChannelConnectivity,
  type ChannelIdentityHints,
  type InrBadgeStatsSnapshot,
  type InrSearchStatsSnapshot,
  type MailStatsSnapshot,
  type OfficialChannelConnectionStatuses,
} from "./stats.client-foundations";
import { hasCommittedStatsSnapshot, isLatestStatsRequest } from "./stats.client-stability";

type StateSetter<T> = Dispatch<SetStateAction<T>>;

type SummaryOpportunityState = {
  loading: boolean;
  total: number;
  byCube: Record<CubeKey, number>;
};

type SummaryProfileState = {
  lead_conversion_rate: number;
  avg_basket: number;
};

type RefValue<T> = { current: T };

const INR_SEARCH_ANALYTICS_POLL_MS = 120_000;
// Fallback léger uniquement pour l'état de connexion (aucun appel aux métriques
// Google/Meta). L'ouverture, le focus et Actualiser restent immédiats.
const CHANNEL_CONNECTION_STATE_POLL_MS = 60_000;

function isCurrentStatsResponse(
  requestSeq: number,
  latestRequestSeq: number,
  requestAccountScope: string | null,
) {
  return isLatestStatsRequest({
    requestSeq,
    latestRequestSeq,
    requestAccountScope,
    activeAccountScope: getActiveBrowserUserId(),
  });
}

type UseStatsChannelIdentitySyncArgs = {
  refreshNonce: number;
  setChannelIdentityHints: StateSetter<ChannelIdentityHints>;
  setCachedChannelConnectivity: StateSetter<CachedChannelConnectivity>;
  setOfficialChannelConnectionStatuses: StateSetter<OfficialChannelConnectionStatuses>;
};

export function useStatsChannelIdentitySync({
  refreshNonce,
  setChannelIdentityHints,
  setCachedChannelConnectivity,
  setOfficialChannelConnectionStatuses,
}: UseStatsChannelIdentitySyncArgs) {
  useEffect(() => {
    let cancelled = false;
    let channelStatesRequestSeq = 0;

    const cachedHints = readCachedDashboardChannelIdentityHints();
    if (Object.keys(cachedHints).length > 0) {
      setChannelIdentityHints((current) => ({ ...current, ...cachedHints }));
    }
    setCachedChannelConnectivity((current) => ({ ...current, ...readCachedDashboardChannelConnectivity() }));

    // Même source de connexion que les bulles du Dashboard. Pinterest est relu
    // en direct côté serveur afin de ne pas conserver durablement son profil.
    void fetch("/api/stats/channel-identities", {
      cache: "no-store",
      credentials: "include",
    })
      .then(async (response) => (response.ok ? response.json().catch(() => null) : null))
      .then((payload) => {
        if (cancelled || !payload?.ok || !payload?.identities) return;
        const freshHints = Object.fromEntries(
          Object.entries(payload.identities as Record<string, unknown>)
            .map(([key, value]) => [key, cleanChannelIdentityHint(value)])
            .filter(([, value]) => Boolean(value)),
        ) as ChannelIdentityHints;
        if (Object.keys(freshHints).length === 0) return;
        setChannelIdentityHints((current) => ({ ...current, ...freshHints }));
      })
      .catch(() => null);

    const isCurrentChannelStatesRequest = (requestSeq: number, accountScope: string | null) => (
      !cancelled &&
      requestSeq === channelStatesRequestSeq &&
      accountScope === getActiveBrowserUserId()
    );

    const markOfficialChannelStatesUnavailable = (requestSeq: number, accountScope: string | null) => {
      if (!isCurrentChannelStatesRequest(requestSeq, accountScope)) return;
      setCachedChannelConnectivity((current) => ({
        ...current,
        ...unavailableOfficialChannelConnectivity(),
      }));
      setOfficialChannelConnectionStatuses((current) => ({
        ...current,
        ...unavailableOfficialChannelStatuses(),
      }));
    };

    const refreshOfficialChannelStates = () => {
      const requestSeq = ++channelStatesRequestSeq;
      const accountScope = getActiveBrowserUserId();
      void fetch("/api/integrations/channel-states", {
        cache: "no-store",
        credentials: "include",
      })
        .then(async (response) => {
          if (!response.ok) {
            markOfficialChannelStatesUnavailable(requestSeq, accountScope);
            return null;
          }
          return response.json().catch(() => null);
        })
        .then((payload) => {
          if (!isCurrentChannelStatesRequest(requestSeq, accountScope)) return;
          if (!payload || typeof payload !== "object") {
            markOfficialChannelStatesUnavailable(requestSeq, accountScope);
            return;
          }
          setCachedChannelConnectivity((current) => ({ ...current, ...channelConnectivityFromStates(payload) }));
          setOfficialChannelConnectionStatuses((current) => ({ ...current, ...channelConnectionStatusesFromStates(payload) }));
        })
        .catch(() => markOfficialChannelStatesUnavailable(requestSeq, accountScope));
    };
    refreshOfficialChannelStates();

    const intervalId = window.setInterval(refreshOfficialChannelStates, CHANNEL_CONNECTION_STATE_POLL_MS);
    const onFocus = () => refreshOfficialChannelStates();
    const unsubscribeConnectionUpdates = subscribeToChannelConnectionUpdates(onFocus);
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") refreshOfficialChannelStates();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      cancelled = true;
      channelStatesRequestSeq += 1;
      window.clearInterval(intervalId);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      unsubscribeConnectionUpdates();
    };
  }, [
    refreshNonce, setCachedChannelConnectivity, setChannelIdentityHints, setOfficialChannelConnectionStatuses
  ]);
}

type UseStatsDataControllerArgs = {
  period: Period;
  refreshNonce: number;
  dailyBootReady: boolean;
  isRefreshing: boolean;
  periodCacheRef: RefValue<Map<number, Record<CubeKey, Overview>>>;
  hydratedPeriodsRef: RefValue<Set<number>>;
  lastAutoRefreshAtRef: RefValue<number>;
  refreshTimeoutRef: RefValue<number | null>;
  lastServerCacheCheckAtRef: RefValue<number>;
  serverCacheCheckPromiseRef: RefValue<Promise<void> | null>;
  setDataByCube: StateSetter<Record<CubeKey, CubeState>>;
  setSummaryHydrated: StateSetter<boolean>;
  setSummaryOpp: StateSetter<SummaryOpportunityState>;
  setSummaryProfile: StateSetter<SummaryProfileState>;
  setSummaryEstimatedByCube: StateSetter<Record<CubeKey, number>>;
  setLastRefreshAt: StateSetter<number | null>;
  setIsRefreshing: StateSetter<boolean>;
  setRefreshNonce: StateSetter<number>;
  setDailyBootReady: StateSetter<boolean>;
  setMailStats: StateSetter<MailStatsSnapshot>;
  setInrBadgeStats: StateSetter<InrBadgeStatsSnapshot>;
  setInrSearchStats: StateSetter<InrSearchStatsSnapshot>;
  includeMailStats: boolean;
};

export function useStatsDataController({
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
  includeMailStats,
}: UseStatsDataControllerArgs) {
  const { metaPilotEnabled, snapchatAccess, premiumSocialAccess } = useDashboardViewerAccess();
  const inrBadgeStatsRequestSeqRef = useRef(0);
  const inrSearchStatsRequestSeqRef = useRef(0);
  const inrSearchStatsRequestRef = useRef<Promise<void> | null>(null);
  const mailStatsRequestSeqRef = useRef(0);

  useEffect(() => () => {
    inrBadgeStatsRequestSeqRef.current += 1;
    inrSearchStatsRequestSeqRef.current += 1;
    inrSearchStatsRequestRef.current = null;
    mailStatsRequestSeqRef.current += 1;
  }, []);

  const fetchBulkStats = useCallback(async (period: Period, forceFresh = false): Promise<BulkFetchResult> => {
    const params = new URLSearchParams({ days: String(period) });
    const expectedSnapshotDate = expectedUiSnapshotDate();
    if (forceFresh) params.set("fresh", "1");
    if (expectedSnapshotDate) params.set("snapshotDate", expectedSnapshotDate);
    const r = await fetch(`/api/stats/dashboard-bulk?${params.toString()}`, { cache: "no-store" });
    if (!r.ok) {
      throw new Error(await getSimpleFrenchApiError(r));
    }
    const json = (await r.json()) as StatsBulkResponse;
    const overviews = (json?.overviews || {}) as Partial<Record<CubeKey, Overview>>;
    const byCubePartial = json?.opportunities?.byCube || {};
    const snapshotDate = typeof json?.meta?.snapshotDate === "string" ? json.meta.snapshotDate : getOverviewSnapshotDate(overviews) || expectedSnapshotDate;
    return {
      overviews,
      summary: {
        total: safeNum(json?.opportunities?.total),
        byCube: {
          inrbadge: 0,
          inr_search: 0,

          site_web: safeNum(byCubePartial.site_web),
          gmb: safeNum(byCubePartial.gmb),
          facebook: safeNum(byCubePartial.facebook),
          instagram: safeNum(byCubePartial.instagram),
          threads: metaPilotEnabled ? safeNum(byCubePartial.threads) : 0,
          snapchat: premiumSocialAccess && isChannelReleased("snapchat", snapchatAccess) ? safeNum(byCubePartial.snapchat) : 0,
          bluesky: premiumSocialAccess ? safeNum(byCubePartial.bluesky) : 0,
          dailymotion: premiumSocialAccess && isChannelReleased("dailymotion") ? safeNum(byCubePartial.dailymotion) : 0,
          linkedin: safeNum(byCubePartial.linkedin),
          x: safeNum(byCubePartial.x),
          mails: 0,
          tiktok: safeNum(byCubePartial.tiktok),
          youtube_shorts: safeNum(byCubePartial.youtube_shorts),
          pinterest: safeNum(byCubePartial.pinterest),
        } as Record<CubeKey, number>,
      },
      profile: {
        lead_conversion_rate: safeNum(json?.profile?.lead_conversion_rate),
        avg_basket: safeNum(json?.profile?.avg_basket),
      },
      estimatedByCube: {
        inrbadge: 0,
        inr_search: 0,

        site_web: safeNum(json?.estimatedByCube?.site_web),
        gmb: safeNum(json?.estimatedByCube?.gmb),
        facebook: safeNum(json?.estimatedByCube?.facebook),
        instagram: safeNum(json?.estimatedByCube?.instagram),
        threads: metaPilotEnabled ? safeNum(json?.estimatedByCube?.threads) : 0,
        snapchat: premiumSocialAccess && isChannelReleased("snapchat", snapchatAccess) ? safeNum(json?.estimatedByCube?.snapchat) : 0,
        bluesky: premiumSocialAccess ? safeNum(json?.estimatedByCube?.bluesky) : 0,
        dailymotion: premiumSocialAccess && isChannelReleased("dailymotion") ? safeNum(json?.estimatedByCube?.dailymotion) : 0,
        linkedin: safeNum(json?.estimatedByCube?.linkedin),
        x: safeNum(json?.estimatedByCube?.x),
        mails: 0,
        tiktok: safeNum(json?.estimatedByCube?.tiktok),
        youtube_shorts: safeNum(json?.estimatedByCube?.youtube_shorts),
      } as Record<CubeKey, number>,
      blocks: json?.blocks as any,
      snapshotDate: snapshotDate ?? null,
    };
  }, [metaPilotEnabled, snapchatAccess, premiumSocialAccess]);

  const applyBulkPayload = useCallback((targetPeriod: Period, next: BulkFetchResult, syncedAt: number) => {
    const snap = next.overviews as Record<CubeKey, Overview>;
    periodCacheRef.current.set(targetPeriod, snap);
    try {
      writeUiCacheValue(cubeSessionKey(targetPeriod), JSON.stringify({ syncedAt, snapshotDate: next.snapshotDate, overviews: snap, blocks: next.blocks }));
      writeUiCacheValue(
        summarySessionKey(targetPeriod),
        JSON.stringify({
          syncedAt,
          snapshotDate: next.snapshotDate,
          ...next.summary,
          profile: next.profile,
          estimatedByCube: next.estimatedByCube,
        }),
      );
      if (targetPeriod === 30) {
        syncGeneratorOpportunitiesFromStatsSummary({
          byCube: next.summary.byCube,
          estimatedByCube: next.estimatedByCube,
          profile: next.profile,
          syncedAt,
          snapshotDate: next.snapshotDate,
          channelBlocks: next.blocks,
        });
      }
    } catch {
      // ignore
    }

    if (targetPeriod !== period) return;

    setDataByCube((prev) => {
      const updated: any = { ...prev };
      for (const k of Object.keys(snap) as CubeKey[]) {
        if (!isChannelReleased(k, snapchatAccess)) continue;
        const block = next.blocks?.[k];
        updated[k] = {
          ov: block ? ((block.overview as Overview | null | undefined) ?? null) : snap[k] ?? null,
          loading: false,
          error: block?.error ?? undefined,
          capturedLeads: normalizeCapturedLeads(block?.capturedLeads, prev[k]?.capturedLeads),
          connectionStatus: block?.connection?.connectionStatus,
        };
      }
      return updated;
    });
    setSummaryHydrated(true);
    setSummaryOpp({ loading: false, total: next.summary.total, byCube: next.summary.byCube });
    setSummaryProfile(next.profile);
    setSummaryEstimatedByCube(next.estimatedByCube);
    setLastRefreshAt(Date.now());
    setIsRefreshing(false);
  }, [
    period, snapchatAccess, periodCacheRef, setDataByCube, setIsRefreshing, setLastRefreshAt, setSummaryEstimatedByCube, setSummaryHydrated, setSummaryOpp, setSummaryProfile
  ]);

  const applyChannelRefreshPayload = useCallback((channel: DashboardChannelKey, payload: ChannelRefreshResponse | null | undefined, fallbackSyncAt?: number) => {
    if (!isChannelReleased(channel, snapchatAccess)) return 0;
    const syncAt = Number.isFinite(Number(fallbackSyncAt)) ? Number(fallbackSyncAt) : Date.now();
    let latestSyncAt = syncAt;

    for (const targetPeriod of [7, 30] as const) {
      const periodPayload = payload?.periods?.[String(targetPeriod)];
      const block = periodPayload?.block;
      if (!block || typeof block !== "object") continue;

      const periodSyncAt = Number.isFinite(Number(periodPayload?.syncedAt)) ? Number(periodPayload?.syncedAt) : (block.syncAt ?? syncAt);
      latestSyncAt = Math.max(latestSyncAt, periodSyncAt);

      mergeChannelBlockIntoCachedSnapshots({
        period: targetPeriod,
        channel,
        block,
        overview: periodPayload?.overview,
        syncedAt: periodSyncAt,
        snapshotDate: typeof periodPayload?.snapshotDate === "string" ? periodPayload.snapshotDate : block.snapshotDate ?? null,
      });

      if (targetPeriod !== period) continue;

      setDataByCube((prev) => ({
        ...prev,
        [channel]: {
          ov: (block.overview as Overview | null | undefined) ?? null,
          loading: false,
          error: block.error ?? undefined,
          capturedLeads: normalizeCapturedLeads(block.capturedLeads, prev[channel]?.capturedLeads),
          connectionStatus: block.connection?.connectionStatus,
        },
      }));

      const cachedSummary = parseCachedSummarySnapshot(readUiCacheValue(summarySessionKey(targetPeriod)));
      if (cachedSummary) {
        setSummaryHydrated(true);
        setSummaryOpp({
          loading: false,
          total: safeNum(cachedSummary.total),
          byCube: {
            inrbadge: 0,
            inr_search: 0,

            site_web: safeNum(cachedSummary.byCube?.site_web),
            gmb: safeNum(cachedSummary.byCube?.gmb),
            facebook: safeNum(cachedSummary.byCube?.facebook),
            instagram: safeNum(cachedSummary.byCube?.instagram),
            threads: metaPilotEnabled ? safeNum(cachedSummary.byCube?.threads) : 0,
            snapchat: premiumSocialAccess && isChannelReleased("snapchat", snapchatAccess) ? safeNum(cachedSummary.byCube?.snapchat) : 0,
            bluesky: premiumSocialAccess ? safeNum(cachedSummary.byCube?.bluesky) : 0,
            dailymotion: premiumSocialAccess && isChannelReleased("dailymotion") ? safeNum(cachedSummary.byCube?.dailymotion) : 0,
            linkedin: safeNum(cachedSummary.byCube?.linkedin),
            x: safeNum(cachedSummary.byCube?.x),
            mails: 0,
            tiktok: safeNum(cachedSummary.byCube?.tiktok),
            youtube_shorts: safeNum(cachedSummary.byCube?.youtube_shorts),
            pinterest: safeNum(cachedSummary.byCube?.pinterest),
          },
        });
        setSummaryProfile({
          lead_conversion_rate: safeNum(cachedSummary.profile?.lead_conversion_rate),
          avg_basket: safeNum(cachedSummary.profile?.avg_basket),
        });
        setSummaryEstimatedByCube({
          inrbadge: 0,
          inr_search: 0,

          site_web: safeNum(cachedSummary.estimatedByCube?.site_web),
          gmb: safeNum(cachedSummary.estimatedByCube?.gmb),
          facebook: safeNum(cachedSummary.estimatedByCube?.facebook),
          instagram: safeNum(cachedSummary.estimatedByCube?.instagram),
          threads: metaPilotEnabled ? safeNum(cachedSummary.estimatedByCube?.threads) : 0,
          snapchat: premiumSocialAccess && isChannelReleased("snapchat", snapchatAccess) ? safeNum(cachedSummary.estimatedByCube?.snapchat) : 0,
          bluesky: premiumSocialAccess ? safeNum(cachedSummary.estimatedByCube?.bluesky) : 0,
          dailymotion: premiumSocialAccess && isChannelReleased("dailymotion") ? safeNum(cachedSummary.estimatedByCube?.dailymotion) : 0,
          linkedin: safeNum(cachedSummary.estimatedByCube?.linkedin),
          x: safeNum(cachedSummary.estimatedByCube?.x),
          mails: 0,
          tiktok: safeNum(cachedSummary.estimatedByCube?.tiktok),
          youtube_shorts: safeNum(cachedSummary.estimatedByCube?.youtube_shorts),
          pinterest: safeNum(cachedSummary.estimatedByCube?.pinterest),
        });
      }

      if (targetPeriod === 30 && cachedSummary) {
        syncGeneratorOpportunitiesFromStatsSummary({
          byCube: {

            site_web: safeNum(cachedSummary.byCube?.site_web),
            gmb: safeNum(cachedSummary.byCube?.gmb),
            facebook: safeNum(cachedSummary.byCube?.facebook),
            instagram: safeNum(cachedSummary.byCube?.instagram),
            threads: metaPilotEnabled ? safeNum(cachedSummary.byCube?.threads) : 0,
            snapchat: premiumSocialAccess && isChannelReleased("snapchat", snapchatAccess) ? safeNum(cachedSummary.byCube?.snapchat) : 0,
            bluesky: premiumSocialAccess ? safeNum(cachedSummary.byCube?.bluesky) : 0,
            dailymotion: premiumSocialAccess && isChannelReleased("dailymotion") ? safeNum(cachedSummary.byCube?.dailymotion) : 0,
            linkedin: safeNum(cachedSummary.byCube?.linkedin),
            x: safeNum(cachedSummary.byCube?.x),
            tiktok: safeNum(cachedSummary.byCube?.tiktok),
            youtube_shorts: safeNum(cachedSummary.byCube?.youtube_shorts),
            pinterest: safeNum(cachedSummary.byCube?.pinterest),
          },
          estimatedByCube: {

            site_web: safeNum(cachedSummary.estimatedByCube?.site_web),
            gmb: safeNum(cachedSummary.estimatedByCube?.gmb),
            facebook: safeNum(cachedSummary.estimatedByCube?.facebook),
            instagram: safeNum(cachedSummary.estimatedByCube?.instagram),
            threads: metaPilotEnabled ? safeNum(cachedSummary.estimatedByCube?.threads) : 0,
            snapchat: premiumSocialAccess && isChannelReleased("snapchat", snapchatAccess) ? safeNum(cachedSummary.estimatedByCube?.snapchat) : 0,
            bluesky: premiumSocialAccess ? safeNum(cachedSummary.estimatedByCube?.bluesky) : 0,
            dailymotion: premiumSocialAccess && isChannelReleased("dailymotion") ? safeNum(cachedSummary.estimatedByCube?.dailymotion) : 0,
            linkedin: safeNum(cachedSummary.estimatedByCube?.linkedin),
            x: safeNum(cachedSummary.estimatedByCube?.x),
            tiktok: safeNum(cachedSummary.estimatedByCube?.tiktok),
            youtube_shorts: safeNum(cachedSummary.estimatedByCube?.youtube_shorts),
          pinterest: safeNum(cachedSummary.estimatedByCube?.pinterest),
          },
          profile: cachedSummary.profile,
          syncedAt: periodSyncAt,
          snapshotDate: typeof periodPayload?.snapshotDate === "string" ? periodPayload.snapshotDate : block.snapshotDate ?? null,
        });
      }
    }

    markChannelsSynced([channel], latestSyncAt);
    setLastRefreshAt(Date.now());
    setIsRefreshing(false);
    return latestSyncAt;
  }, [
    period, metaPilotEnabled, snapchatAccess, premiumSocialAccess, setDataByCube, setIsRefreshing, setLastRefreshAt, setSummaryEstimatedByCube, setSummaryHydrated, setSummaryOpp, setSummaryProfile
  ]);

  const refreshChannelFromApi = useCallback(async (channel: DashboardChannelKey, fallbackSyncAt?: number) => {
    if (!isChannelReleased(channel, snapchatAccess)) return 0;
    const json = await fetchSharedDashboardRefreshJson<ChannelRefreshResponse | null>(
      `stats-channel:${channel}`,
      "/api/stats/channel-refresh",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ channel }),
        cache: "no-store",
        credentials: "include",
      },
      { reuseMs: 15_000 },
    );
    return applyChannelRefreshPayload(channel, json, fallbackSyncAt);
  }, [applyChannelRefreshPayload, snapchatAccess]);

  const applyBootstrapPayload = useCallback((bootstrap: DailyStatsRefreshBootstrapResponse) => {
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
      const oppMonth = Number(generator?.details?.opportunities?.month);
      if (Number.isFinite(oppMonth)) {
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

    for (const [periodKey, rawPayload] of Object.entries(bootstrap.inrstats || {})) {
      const payload = rawPayload as any;
      const targetPeriod = Number(periodKey) as Period;
      const overviews = (payload?.overviews || {}) as Partial<Record<CubeKey, Overview>>;
      const payloadSnapshotDate = typeof payload?.meta?.snapshotDate === "string"
        ? payload.meta.snapshotDate
        : getOverviewSnapshotDate(overviews) || bootstrapSnapshotDate || null;
      const next: BulkFetchResult = {
        overviews,
        summary: {
          total: safeNum(payload?.opportunities?.total),
          byCube: {
            inrbadge: 0,
            inr_search: 0,

            site_web: safeNum(payload?.opportunities?.byCube?.site_web),
            gmb: safeNum(payload?.opportunities?.byCube?.gmb),
            facebook: safeNum(payload?.opportunities?.byCube?.facebook),
            instagram: safeNum(payload?.opportunities?.byCube?.instagram),
            threads: metaPilotEnabled ? safeNum(payload?.opportunities?.byCube?.threads) : 0,
            snapchat: premiumSocialAccess && isChannelReleased("snapchat", snapchatAccess) ? safeNum(payload?.opportunities?.byCube?.snapchat) : 0,
            bluesky: premiumSocialAccess ? safeNum(payload?.opportunities?.byCube?.bluesky) : 0,
            dailymotion: premiumSocialAccess && isChannelReleased("dailymotion") ? safeNum(payload?.opportunities?.byCube?.dailymotion) : 0,
            linkedin: safeNum(payload?.opportunities?.byCube?.linkedin),
            x: safeNum(payload?.opportunities?.byCube?.x),
            mails: 0,
            tiktok: safeNum(payload?.opportunities?.byCube?.tiktok),
            youtube_shorts: safeNum(payload?.opportunities?.byCube?.youtube_shorts),
            pinterest: safeNum(payload?.opportunities?.byCube?.pinterest),
          },
        },
        profile: {
          lead_conversion_rate: safeNum(payload?.profile?.lead_conversion_rate),
          avg_basket: safeNum(payload?.profile?.avg_basket),
        },
        estimatedByCube: {
          inrbadge: 0,
          inr_search: 0,

          site_web: safeNum(payload?.estimatedByCube?.site_web),
          gmb: safeNum(payload?.estimatedByCube?.gmb),
          facebook: safeNum(payload?.estimatedByCube?.facebook),
          instagram: safeNum(payload?.estimatedByCube?.instagram),
          threads: metaPilotEnabled ? safeNum(payload?.estimatedByCube?.threads) : 0,
          snapchat: premiumSocialAccess && isChannelReleased("snapchat", snapchatAccess) ? safeNum(payload?.estimatedByCube?.snapchat) : 0,
          bluesky: premiumSocialAccess ? safeNum(payload?.estimatedByCube?.bluesky) : 0,
          dailymotion: premiumSocialAccess && isChannelReleased("dailymotion") ? safeNum(payload?.estimatedByCube?.dailymotion) : 0,
          linkedin: safeNum(payload?.estimatedByCube?.linkedin),
          x: safeNum(payload?.estimatedByCube?.x),
          mails: 0,
          tiktok: safeNum(payload?.estimatedByCube?.tiktok),
          youtube_shorts: safeNum(payload?.estimatedByCube?.youtube_shorts),
          pinterest: safeNum(payload?.estimatedByCube?.pinterest),
        },
        blocks: payload?.blocks,
        snapshotDate: payloadSnapshotDate ?? null,
      };
      applyBulkPayload(targetPeriod, next, syncAt);
    }

    return { syncAt, bootstrapSnapshotDate };
  }, [applyBulkPayload, metaPilotEnabled, snapchatAccess, premiumSocialAccess]);

  const syncFromServerCacheIfNeeded = useCallback(async (force = false) => {
    if (typeof window === "undefined") return;
    const now = Date.now();
    const snapshotDate = expectedUiSnapshotDate();
    if (!force) {
      if (now - lastServerCacheCheckAtRef.current < 60_000) return;
      if (wasServerCacheSyncCheckedRecently("stats", { snapshotDate })) return;
    }
    if (serverCacheCheckPromiseRef.current) {
      await serverCacheCheckPromiseRef.current;
      return;
    }

    const job = (async () => {
      lastServerCacheCheckAtRef.current = now;
      try {
        const res = await fetch("/api/dashboard/cache-status", { cache: "no-store" });
        if (!res.ok) return;
        const json = await res.json().catch(() => null);
        if (json?.connections?.needsRefresh === true) {
          const bootstrap = await runDailyStatsRefreshBootstrap({ announce: true, force: true });
          applyBootstrapPayload(bootstrap);
          markServerCacheSyncChecked("stats", { snapshotDate, checkedAt: Date.now(), syncAt: Number(bootstrap?.syncAt ?? Date.now()) });
          return;
        }

        const periodStatuses: Partial<Record<Period, { syncedAt?: number; channels?: Partial<Record<DashboardChannelKey, number>> }>> = {
          7: json?.inrstats?.[7] ?? json?.inrstats?.["7"] ?? null,
          30: json?.inrstats?.[30] ?? json?.inrstats?.["30"] ?? null,
        };
        const staleChannelsByPeriod = ([7, 30] as Period[]).reduce((acc, days) => {
          const channels = periodStatuses[days]?.channels;
          acc[days] = !channels || typeof channels !== "object"
            ? []
            : Object.entries(channels)
                .filter(([channel, serverTs]) => isChannelReleased(channel, snapchatAccess) && Number(serverTs ?? 0) > readCachedChannelSyncAt(days as StatsWarmPeriod, channel as DashboardChannelKey))
                .map(([channel]) => channel as DashboardChannelKey);
          return acc;
        }, {} as Partial<Record<Period, DashboardChannelKey[]>>);
        const periodsToRefresh = ([7, 30] as Period[])
          .map((days) => ({
            days,
            syncedAt: Number(periodStatuses[days]?.syncedAt ?? 0),
            staleChannels: staleChannelsByPeriod[days] || [],
          }))
          .filter((item) => item.syncedAt > getLocalPeriodSyncAt(item.days) && (getLocalPeriodSyncAt(item.days) === 0 || item.staleChannels.length === 0));
        const staleChannels = Array.from(new Set((([7, 30] as Period[])
          .filter((days) => !periodsToRefresh.some((item) => item.days === days))
          .flatMap((days) => staleChannelsByPeriod[days] || []))));

        for (const item of periodsToRefresh) {
          const next = await fetchBulkStats(item.days, false);
          applyBulkPayload(item.days, next, item.syncedAt);
        }

        for (const channel of staleChannels) {
          await refreshChannelFromApi(channel);
        }
        markServerCacheSyncChecked("stats", { snapshotDate, checkedAt: Date.now() });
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
  }, [
    snapchatAccess, applyBootstrapPayload, applyBulkPayload, fetchBulkStats, lastServerCacheCheckAtRef, refreshChannelFromApi, serverCacheCheckPromiseRef
  ]);

  const handleSharedStatsRefresh = useCallback(async () => {
    setIsRefreshing(true);
    setLastRefreshAt(Date.now());
    setRefreshNonce((prev) => prev + 1);

    try {
      const bootstrap = await runDailyStatsRefreshBootstrap({ announce: true, force: true });
      applyBootstrapPayload(bootstrap);

      if (!bootstrap?.ran) {
        await syncFromServerCacheIfNeeded(true);
      }
    } catch (error) {
      console.error(error);
    } finally {
      setIsRefreshing(false);
    }
  }, [
    applyBootstrapPayload, setIsRefreshing, setLastRefreshAt, setRefreshNonce, syncFromServerCacheIfNeeded
  ]);

  const refreshInrBadgeStats = useCallback(async () => {
    const requestSeq = ++inrBadgeStatsRequestSeqRef.current;
    const requestAccountScope = getActiveBrowserUserId();
    setInrBadgeStats((prev) => ({
      ...prev,
      loading: !hasCommittedStatsSnapshot(prev),
      error: undefined,
    }));
    try {
      const res = await fetch("/api/inrstats/inrbadge", { cache: "no-store", credentials: "include" });
      if (!res.ok) throw new Error(await getSimpleFrenchApiError(res));
      const json = await res.json().catch(() => ({}));
      if (!isCurrentStatsResponse(requestSeq, inrBadgeStatsRequestSeqRef.current, requestAccountScope)) return;
      const syncedAt = Number.isFinite(Number(json?.syncedAt)) ? Number(json.syncedAt) : Date.now();
      setInrBadgeStats(normalizeInrBadgeStatsSnapshot({ ...json, loading: false }, syncedAt));
    } catch (error) {
      if (!isCurrentStatsResponse(requestSeq, inrBadgeStatsRequestSeqRef.current, requestAccountScope)) return;
      setInrBadgeStats((prev) => ({
        ...prev,
        loading: false,
        error: getSimpleFrenchErrorMessage(error, "Impossible de charger les données iNrBadge pour le moment."),
      }));
    }
  }, [setInrBadgeStats]);

  const refreshInrSearchStats = useCallback(() => {
    const existingRequest = inrSearchStatsRequestRef.current;
    if (existingRequest) return existingRequest;

    const request = (async () => {
      const requestSeq = ++inrSearchStatsRequestSeqRef.current;
      const requestAccountScope = getActiveBrowserUserId();
      setInrSearchStats((prev) => ({
        ...prev,
        loading: !hasCommittedStatsSnapshot(prev),
        error: undefined,
      }));
      try {
        const res = await fetch("/api/inr-search/analytics", { cache: "no-store", credentials: "include" });
        if (!res.ok) throw new Error(await getSimpleFrenchApiError(res));
        const json = await res.json().catch(() => ({}));
        if (!isCurrentStatsResponse(requestSeq, inrSearchStatsRequestSeqRef.current, requestAccountScope)) return;
        setInrSearchStats(normalizeInrSearchStatsSnapshot(json));
      } catch (error) {
        if (!isCurrentStatsResponse(requestSeq, inrSearchStatsRequestSeqRef.current, requestAccountScope)) return;
        setInrSearchStats((prev) => ({
          ...prev,
          loading: false,
          error: getSimpleFrenchErrorMessage(error, "Impossible de charger les données iNr'Search pour le moment."),
        }));
      }
    })();
    inrSearchStatsRequestRef.current = request;
    void request.then(
      () => {
        if (inrSearchStatsRequestRef.current === request) {
          inrSearchStatsRequestRef.current = null;
        }
      },
      () => {
        if (inrSearchStatsRequestRef.current === request) {
          inrSearchStatsRequestRef.current = null;
        }
      },
    );
    return request;
  }, [setInrSearchStats]);

  const refreshMailStats = useCallback(async () => {
    if (!includeMailStats) return;
    const requestSeq = ++mailStatsRequestSeqRef.current;
    const requestAccountScope = getActiveBrowserUserId();
    setMailStats((prev) => ({
      ...prev,
      loading: !hasCommittedStatsSnapshot(prev),
      error: undefined,
    }));
    try {
      const res = await fetch("/api/inrstats/mails", { cache: "no-store", credentials: "include" });
      if (!res.ok) throw new Error(await getSimpleFrenchApiError(res));
      const json = await res.json().catch(() => ({}));
      if (!isCurrentStatsResponse(requestSeq, mailStatsRequestSeqRef.current, requestAccountScope)) return;

      const syncedAt = Number.isFinite(Number(json?.syncedAt)) ? Number(json.syncedAt) : Date.now();
      const nextMailStats = normalizeMailStatsSnapshot({
        ...json,
        loading: false,
      }, syncedAt);
      writeCachedMailStats(period, nextMailStats, syncedAt);
      setMailStats(nextMailStats);
    } catch (error) {
      if (!isCurrentStatsResponse(requestSeq, mailStatsRequestSeqRef.current, requestAccountScope)) return;
      const message = getSimpleFrenchErrorMessage(error, "Impossible de charger les données Mails pour le moment.");
      const cachedMail = readCachedMailStats(period);
      setMailStats((prev) => cachedMail && !hasCommittedStatsSnapshot(prev)
        ? { ...cachedMail.stats, loading: false, error: message, syncedAt: cachedMail.syncedAt }
        : { ...prev, loading: false, error: message });
    }
  }, [includeMailStats, period, setMailStats]);

  useEffect(() => {
    if (!includeMailStats) return;
    void refreshMailStats();
    const handler = () => void refreshMailStats();
    window.addEventListener("focus", handler);
    window.addEventListener("inrsend:mail-accounts-updated", handler);
    return () => {
      window.removeEventListener("focus", handler);
      window.removeEventListener("inrsend:mail-accounts-updated", handler);
    };
  }, [includeMailStats, refreshMailStats, refreshNonce]);

  useEffect(() => {
    void refreshInrBadgeStats();
    const handler = () => void refreshInrBadgeStats();
    window.addEventListener("focus", handler);
    return () => {
      window.removeEventListener("focus", handler);
    };
  }, [refreshInrBadgeStats, refreshNonce]);

  useEffect(() => {
    let intervalId: number | null = null;
    const handler = () => {
      if (document.hidden) return;
      void refreshInrSearchStats();
    };
    const settingsHandler = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail?.refresh === false) return;
      // A confirmed settings mutation makes any earlier analytics response
      // obsolete. The next fetch must not reuse that in-flight request.
      inrSearchStatsRequestSeqRef.current += 1;
      inrSearchStatsRequestRef.current = null;
      if (typeof detail?.connected === "boolean") {
        setInrSearchStats((previous) => ({
          ...previous,
          enabled: detail.connected,
          publicUrl: typeof detail.profileUrl === "string" ? detail.profileUrl : previous.publicUrl,
          loading: false,
        }));
      }
      handler();
    };
    const stopPolling = () => {
      if (intervalId == null) return;
      window.clearInterval(intervalId);
      intervalId = null;
    };
    const startPolling = () => {
      if (intervalId != null || document.hidden) return;
      intervalId = window.setInterval(handler, INR_SEARCH_ANALYTICS_POLL_MS);
    };
    const visibilityHandler = () => {
      if (document.hidden) {
        stopPolling();
        return;
      }
      handler();
      startPolling();
    };
    if (!document.hidden) {
      handler();
      startPolling();
    }
    window.addEventListener("focus", handler);
    window.addEventListener("inrcy:inr-search-settings-updated", settingsHandler);
    document.addEventListener("visibilitychange", visibilityHandler);
    return () => {
      stopPolling();
      window.removeEventListener("focus", handler);
      window.removeEventListener("inrcy:inr-search-settings-updated", settingsHandler);
      document.removeEventListener("visibilitychange", visibilityHandler);
    };
  }, [refreshInrSearchStats, refreshNonce, setInrSearchStats]);

  const hydrateFromSessionCache = useCallback((targetPeriod: Period) => {
    const lastChannelSyncAt = getStatsLastChannelSyncAt();
    const cachedCube = parseCachedCubeSnapshot(readUiCacheValue(cubeSessionKey(targetPeriod)));
    const cachedSummary = parseCachedSummarySnapshot(readUiCacheValue(summarySessionKey(targetPeriod)));
    const expectedSnapshotDate = expectedUiSnapshotDate();
    const cubeFresh = !!cachedCube?.overviews && cachedCube.syncedAt >= lastChannelSyncAt && cachedCube.snapshotDate === expectedSnapshotDate;
    const cubeBlocksFresh = hasCapturedLeadsBlocks(cachedCube?.blocks);
    const summaryFresh = !!cachedSummary && cachedSummary.syncedAt >= lastChannelSyncAt && cachedSummary.snapshotDate === expectedSnapshotDate;
    if (!cubeFresh || !cubeBlocksFresh || !summaryFresh) return false;

    periodCacheRef.current.set(targetPeriod, cachedCube.overviews);
    setDataByCube((prev) => {
      const next: any = { ...prev };
      for (const k of Object.keys(cachedCube.overviews) as CubeKey[]) {
        if (!isChannelReleased(k, snapchatAccess)) continue;
        const block = cachedCube.blocks?.[k];
        next[k] = {
          ov: block ? ((block.overview as Overview | null | undefined) ?? null) : (cachedCube.overviews as any)[k],
          loading: false,
          error: block?.error ?? undefined,
          capturedLeads: normalizeCapturedLeads(block?.capturedLeads, prev[k]?.capturedLeads),
          connectionStatus: block?.connection?.connectionStatus,
        };
      }
      return next;
    });

    const byCubePartial = cachedSummary?.byCube || {};
    const estimatedByCubePartial = cachedSummary?.estimatedByCube || {};
    setSummaryHydrated(true);
    setSummaryOpp({
      loading: false,
      total: safeNum(cachedSummary?.total),
      byCube: {
        inrbadge: 0,
        inr_search: 0,

        site_web: safeNum(byCubePartial.site_web),
        gmb: safeNum(byCubePartial.gmb),
        facebook: safeNum(byCubePartial.facebook),
        instagram: safeNum(byCubePartial.instagram),
        threads: metaPilotEnabled ? safeNum(byCubePartial.threads) : 0,
        snapchat: premiumSocialAccess && isChannelReleased("snapchat", snapchatAccess) ? safeNum(byCubePartial.snapchat) : 0,
        bluesky: premiumSocialAccess ? safeNum(byCubePartial.bluesky) : 0,
        dailymotion: premiumSocialAccess && isChannelReleased("dailymotion") ? safeNum(byCubePartial.dailymotion) : 0,
        linkedin: safeNum(byCubePartial.linkedin),
        x: safeNum(byCubePartial.x),
          mails: 0,
          tiktok: safeNum(byCubePartial.tiktok),
          youtube_shorts: safeNum(byCubePartial.youtube_shorts),
          pinterest: safeNum(byCubePartial.pinterest),
      },
    });
    setSummaryProfile({
      lead_conversion_rate: safeNum(cachedSummary?.profile?.lead_conversion_rate),
      avg_basket: safeNum(cachedSummary?.profile?.avg_basket),
    });
    setSummaryEstimatedByCube({
      inrbadge: 0,
      inr_search: 0,

      site_web: safeNum(estimatedByCubePartial.site_web),
      gmb: safeNum(estimatedByCubePartial.gmb),
      facebook: safeNum(estimatedByCubePartial.facebook),
      instagram: safeNum(estimatedByCubePartial.instagram),
      threads: metaPilotEnabled ? safeNum(estimatedByCubePartial.threads) : 0,
      snapchat: premiumSocialAccess && isChannelReleased("snapchat", snapchatAccess) ? safeNum(estimatedByCubePartial.snapchat) : 0,
      bluesky: premiumSocialAccess ? safeNum(estimatedByCubePartial.bluesky) : 0,
      dailymotion: premiumSocialAccess && isChannelReleased("dailymotion") ? safeNum(estimatedByCubePartial.dailymotion) : 0,
      linkedin: safeNum(estimatedByCubePartial.linkedin),
      x: safeNum(estimatedByCubePartial.x),
        mails: 0,
        tiktok: safeNum(estimatedByCubePartial.tiktok),
        youtube_shorts: safeNum(estimatedByCubePartial.youtube_shorts),
      pinterest: safeNum(estimatedByCubePartial.pinterest),
    });
    return true;
  }, [
    metaPilotEnabled, snapchatAccess, premiumSocialAccess, periodCacheRef, setDataByCube, setSummaryEstimatedByCube, setSummaryHydrated, setSummaryOpp, setSummaryProfile
  ]);


  useEffect(() => {
    const snapshotDate = expectedUiSnapshotDate();
    const hasFreshLocalStats = hasFreshLocalPeriodSnapshot(period);

    if (hasFreshLocalStats) {
      try {
        hydrateFromSessionCache(period);
      } catch {
        // ignore
      }
    }

    if (hasFreshLocalStats && wasDailyStatsRefreshBootstrapCheckedRecently({ snapshotDate })) {
      setDailyBootReady(true);
      return;
    }

    let cancelled = false;

    (async () => {
      try {
        const bootstrap = await runDailyStatsRefreshBootstrap();
        if (cancelled) return;

        applyBootstrapPayload(bootstrap);

        if (!bootstrap.ran && !hasFreshLocalStats) {
          await syncFromServerCacheIfNeeded(true);
        }
      } catch (error) {
        console.error(error);
      } finally {
        if (!cancelled) setDailyBootReady(true);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    applyBootstrapPayload, hydrateFromSessionCache, period, setDailyBootReady, syncFromServerCacheIfNeeded
  ]);

  useEffect(() => {
    if (!dailyBootReady) return;
    if (hydratedPeriodsRef.current.has(period)) return;
    hydratedPeriodsRef.current.add(period);

    try {
      hydrateFromSessionCache(period);
    } catch {
      // ignore
    }
  }, [
    dailyBootReady, hydratedPeriodsRef, hydrateFromSessionCache, period
  ]);

  useEffect(() => {
  if (!dailyBootReady) return;
  let cancelled = false;
  const keys: CubeKey[] = [ "site_web", "gmb", "facebook", "instagram", "threads", ...(premiumSocialAccess ? (["snapchat", "bluesky", "dailymotion"] as const).filter(key => isChannelReleased(key, snapchatAccess)) : []), "linkedin", "x", "tiktok", "youtube_shorts", "pinterest"];

  (async () => {
    // Only a complete snapshot for the current day may reach the UI. Older
    // storage entries are ignored so they cannot flash before the authoritative
    // bulk request answers.
    if (hydrateFromSessionCache(period)) return;

    setDataByCube((prev) => {
      const next: any = { ...prev };
      for (const k of keys) next[k] = { ...next[k], loading: true, error: undefined };
      return next;
    });

    try {
      const next = await fetchBulkStats(period, refreshNonce > 0);
      if (cancelled) return;
      try {
        const syncedAt = Date.now();
        applyBulkPayload(period, next, syncedAt);
      } catch {}
    } catch (e: any) {
      if (cancelled) return;

      const msg = getSimpleFrenchErrorMessage(e, "Impossible de charger les statistiques pour le moment.");
      setDataByCube((prev) => {
        const updated: any = { ...prev };
        for (const k of keys) {
          updated[k] = { ...updated[k], loading: false, error: updated[k]?.ov ? undefined : msg };
        }
        return updated;
      });
      setSummaryOpp((prev) => ({ ...prev, loading: false }));
    }
  })();

  return () => {
    cancelled = true;
  };
  }, [
    snapchatAccess, premiumSocialAccess, applyBulkPayload, dailyBootReady, fetchBulkStats, hydrateFromSessionCache, period, refreshNonce, setDataByCube, setSummaryOpp
  ]);

  useEffect(() => {
    if (!isRefreshing) return;
    if (refreshTimeoutRef.current) {
      window.clearTimeout(refreshTimeoutRef.current);
    }
    refreshTimeoutRef.current = window.setTimeout(() => {
      setIsRefreshing(false);
      refreshTimeoutRef.current = null;
    }, 900);

    return () => {
      if (refreshTimeoutRef.current) {
        window.clearTimeout(refreshTimeoutRef.current);
        refreshTimeoutRef.current = null;
      }
    };
  }, [
    isRefreshing, refreshNonce, refreshTimeoutRef, setIsRefreshing
  ]);

  useEffect(() => {
    const runSilentSync = async (force: boolean) => {
      const now = Date.now();
      // Evite les rafales quand plusieurs evenements arrivent au retour sur iNrStats.
      if (now - lastAutoRefreshAtRef.current < 1500) return;
      lastAutoRefreshAtRef.current = now;

      // Si le cache local est deja aligne, on ne montre rien et on ne force aucun recalcul.
      if (hydrateFromSessionCache(period)) {
        setIsRefreshing(false);
        return;
      }

      // Controle serveur silencieux : pas de label "Actualisation..." pour un simple check.
      await syncFromServerCacheIfNeeded(force);
    };

    const handleChannelUpdated = (event: Event) => {
      const detail = (event as CustomEvent<{ channel?: DashboardChannelKey }>).detail;
      void runSilentSync(isDashboardChannelKey(detail?.channel));
    };

    const handleChannelsUpdated = () => {
      void runSilentSync(true);
    };

    window.addEventListener("inrcy:channel-updated", handleChannelUpdated as EventListener);
    window.addEventListener("inrcy:channels-updated", handleChannelsUpdated as EventListener);
    return () => {
      window.removeEventListener("inrcy:channel-updated", handleChannelUpdated as EventListener);
      window.removeEventListener("inrcy:channels-updated", handleChannelsUpdated as EventListener);
    };
  }, [
    hydrateFromSessionCache, lastAutoRefreshAtRef, period, setIsRefreshing, syncFromServerCacheIfNeeded
  ]);

  useEffect(() => {
    const handleProfileVersionChange = (event: Event) => {
      const detail = (event as CustomEvent<ProfileVersionChangeDetail>).detail;
      if (detail?.field !== "stats_version") return;

      // Mise a jour inter-appareil silencieuse : on garde le systeme de synchro
      // sans afficher un refresh utilisateur a chaque retour sur la page.
      void syncFromServerCacheIfNeeded(true);
    };

    window.addEventListener(PROFILE_VERSION_EVENT, handleProfileVersionChange as EventListener);
    return () => {
      window.removeEventListener(PROFILE_VERSION_EVENT, handleProfileVersionChange as EventListener);
    };
  }, [syncFromServerCacheIfNeeded]);

  useEffect(() => {
    if (!dailyBootReady) return;
    // Le cache est vérifié une fois à l'ouverture. Les événements métier et le
    // bouton de rafraîchissement restent les seuls déclencheurs suivants.
    void syncFromServerCacheIfNeeded(false);
  }, [dailyBootReady, syncFromServerCacheIfNeeded]);

  const refreshAssistantSnapshot = async (canApply: () => boolean) => {
    const accountId = getActiveBrowserUserId();
    try {
      // Read the canonical server snapshot; the assistant already performed
      // the requested source operation. Do not start another provider sync.
      const next = await fetchBulkStats(period, false);
      if (!canApply() || accountId !== getActiveBrowserUserId()) return false;
      applyBulkPayload(period, next, Date.now());
      setRefreshNonce(value => value + 1);
      return true;
    } catch { return false; }
  };
  return { handleSharedStatsRefresh, refreshAssistantSnapshot };
}
