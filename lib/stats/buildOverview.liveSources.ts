import "server-only";

import { getSimpleFrenchErrorMessage } from "@/lib/userFacingErrors";
import { getPinterestAccessToken } from "@/lib/pinterestOAuth";
import { fetchPinterestAnalyticsSnapshot } from "@/lib/pinterestAnalytics";
import { getChannelConnectionStates } from "@/lib/channelConnectionState";
import { markPublishChannelReconnectRequired } from "@/lib/channelPublishDiagnostics";
import {
  asRecord,
  isStatsActiveConnection,
  mergePinterestLocalPublicationStats,
  stripPinterestApiMetricsFromPayload,
} from "@/lib/stats/buildOverview.shared";
import type {
  LiveSourcesSnapshot,
  PinterestLocalPublicationStats,
} from "@/lib/stats/buildOverview.shared";

type ChannelStatesSnapshot = Awaited<ReturnType<typeof getChannelConnectionStates>>;

type BestIntegrationAny = (
  provider: string,
  source: string,
  product: string,
  hasToken: (row: Record<string, unknown>) => boolean,
) => Record<string, unknown>;

export function createOverviewLiveSourceTools({
  channelStatesPromise,
  bestIntegrationAny,
  hasFacebookStoredToken,
  hasActiveStoredIntegration,
  userId,
  attemptStartedAt = new Date().toISOString(),
  startDateYmd,
  endDateYmd,
  pinterestLocalPublicationStats,
  includeAll,
  includeSet,
}: {
  channelStatesPromise: Promise<ChannelStatesSnapshot>;
  bestIntegrationAny: BestIntegrationAny;
  hasFacebookStoredToken: (row: Record<string, unknown>) => boolean;
  hasActiveStoredIntegration: (row: Record<string, unknown>, hasToken: boolean) => boolean;
  userId: string;
  attemptStartedAt?: string;
  startDateYmd: string;
  endDateYmd: string;
  pinterestLocalPublicationStats: PinterestLocalPublicationStats;
  includeAll: boolean;
  includeSet: ReadonlySet<string>;
}) {
  async function fetchLiveSourcesStatus() {
    const states = await channelStatesPromise;
    const fbRow = bestIntegrationAny(
      "facebook",
      "facebook",
      "facebook",
      hasFacebookStoredToken,
    );
    const igRow = bestIntegrationAny(
      "instagram",
      "instagram",
      "instagram",
      (row) => Boolean(row["access_token_enc"]),
    );

    const facebookConnected = hasActiveStoredIntegration(
      fbRow,
      hasFacebookStoredToken(fbRow),
    );
    const instagramConnected = hasActiveStoredIntegration(
      igRow,
      Boolean(igRow["access_token_enc"]),
    );

    console.info("[META_CONNECTION_OVERVIEW]", {
      facebookConnected,
      instagramConnected,
      fbHasResource: Boolean(fbRow["resource_id"]),
      igHasResource: Boolean(igRow["resource_id"]),
      fbHasToken: hasFacebookStoredToken(fbRow),
      igHasToken: Boolean(igRow["access_token_enc"]),
      fbStatus: String(fbRow["status"] || ""),
      igStatus: String(igRow["status"] || ""),
    });

    return {
      site_web: {
        connected: { ga4: states.site_web.ga4, gsc: states.site_web.gsc },
      },
      gmb: { connected: isStatsActiveConnection(states.gmb), metrics: null },
      facebook: { connected: isStatsActiveConnection(states.facebook) && facebookConnected, metrics: null },
      instagram: { connected: isStatsActiveConnection(states.instagram) && instagramConnected, metrics: null },
      ...(states.bluesky?.premiumSocialAccess ? { bluesky: { connected: isStatsActiveConnection(states.bluesky), metrics: null } } : {}),
      ...(states.dailymotion?.premiumSocialAccess ? { dailymotion: { connected: isStatsActiveConnection(states.dailymotion), metrics: null } } : {}),
      ...(states.snapchat?.premiumSocialAccess ? { snapchat: { connected: isStatsActiveConnection(states.snapchat), metrics: null } } : {}),
      ...(states.threads.pilotEnabled ? { threads: { connected: isStatsActiveConnection(states.threads), metrics: null } } : {}),
      linkedin: {
        connected: isStatsActiveConnection(states.linkedin),
        metrics: null,
      },
      x: {
        connected: isStatsActiveConnection(states.x),
        metrics: null,
      },
      tiktok: {
        connected: isStatsActiveConnection(states.tiktok),
        metrics: null,
      },
      youtube_shorts: {
        connected: isStatsActiveConnection(states.youtube_shorts),
        metrics: null,
      },
      pinterest: {
        connected: isStatsActiveConnection({
          ...states.pinterest,
          connected: states.pinterest.accountConnected,
        }),
        metrics: null,
      },
    } satisfies LiveSourcesSnapshot;
  }

  async function fetchPinterestMetricsLive() {
    const states = await channelStatesPromise;
    const connected = isStatsActiveConnection(states.pinterest);
    if (!connected) return null;

    try {
      const accessToken = await getPinterestAccessToken(userId);
      if (!accessToken) {
        throw new Error("Connexion Pinterest expirée. Reconnecte Pinterest dans Canaux.");
      }
      const remote = await fetchPinterestAnalyticsSnapshot({
        accessToken,
        start: startDateYmd,
        end: endDateYmd,
      });
      const needsReconnect = await markPublishChannelReconnectRequired({
        channel: "pinterest", userId, error: remote, stage: "stats_provider_metrics", attemptStartedAt,
      });
      if (needsReconnect) return mergePinterestLocalPublicationStats({ ...asRecord(remote), needs_reconnect: true }, pinterestLocalPublicationStats);
      return mergePinterestLocalPublicationStats(remote, pinterestLocalPublicationStats);
    } catch (error) {
      const rawMessage = error instanceof Error ? error.message : String(error || "");
      const needsReconnect = await markPublishChannelReconnectRequired({
        channel: "pinterest", userId, error, stage: "stats_provider_metrics", attemptStartedAt,
      });
      return mergePinterestLocalPublicationStats(
        {
          error: needsReconnect
            ? "Pinterest doit être reconnecté pour récupérer les statistiques en direct."
            : getSimpleFrenchErrorMessage(
                error,
                "Impossible de récupérer les statistiques Pinterest pour le moment.",
              ),
          needs_reconnect: needsReconnect,
          raw_error: rawMessage,
        },
        pinterestLocalPublicationStats,
      );
    }
  }

  async function hydratePinterestMetricsOnPayload(payloadUnknown: unknown): Promise<Record<string, unknown>> {
    const payload: Record<string, unknown> = stripPinterestApiMetricsFromPayload(payloadUnknown);
    const shouldLoadPinterest = includeAll || includeSet.has("pinterest");
    if (!shouldLoadPinterest) return payload;

    const sources = asRecord(payload["sources"]);
    const pinterest = asRecord(sources["pinterest"]);
    const liveMetrics = await fetchPinterestMetricsLive();
    return {
      ...payload,
      sources: {
        ...sources,
        pinterest: {
          ...pinterest,
          ...(asRecord(liveMetrics).needs_reconnect === true ? { connected: false } : {}),
          metrics: liveMetrics,
        },
      },
    };
  }

  return {
    fetchLiveSourcesStatus,
    fetchPinterestMetricsLive,
    hydratePinterestMetricsOnPayload,
  };
}
