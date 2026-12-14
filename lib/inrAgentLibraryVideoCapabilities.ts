import "server-only";

import { persistIntegrationTokenRefresh } from "@/lib/integrationTokenRefreshPersistence";
import { encryptToken, tryDecryptToken } from "@/lib/oauthCrypto";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { fetchTiktokCreatorInfo } from "@/lib/tiktokOAuth";
import { isTiktokIntegrationActive, readTiktokIntegration } from "@/lib/tiktokRouteStorage";
import { getOrganicTiktokAccessToken } from "@/lib/tiktokTokenRefresh";
import { normalizeYoutubeLongUploadsStatus, YOUTUBE_LONG_UPLOAD_THRESHOLD_SECONDS } from "@/lib/videoPublicationPolicy";
import {
  fetchYoutubeMineChannel,
  isYoutubeShortsIntegrationActive,
  readYoutubeShortsIntegration,
  refreshYoutubeShortsAccessToken,
} from "@/lib/youtubeShortsOAuth";

type LibraryVideoCapabilities = {
  tiktokMaxDurationSeconds?: number | null;
  tiktokAccountLimitVerified?: boolean;
  youtubeLongUploadsStatus?: string;
};

async function tiktokDurationLimit(userId: string): Promise<number | null> {
  const snapshot = await readTiktokIntegration(supabaseAdmin, userId);
  if (!snapshot || !isTiktokIntegrationActive(snapshot)) return null;
  const token = await getOrganicTiktokAccessToken({ supabase: supabaseAdmin, userId, snapshot, skewSeconds: 120 });
  if (!token) return null;
  const info = await fetchTiktokCreatorInfo(token);
  const raw = info.max_video_post_duration_sec;
  const limit = typeof raw === "number" || typeof raw === "string" ? Number(raw) : NaN;
  return Number.isFinite(limit) && limit > 0 ? limit : null;
}

async function youtubeLongUploads(userId: string) {
  const snapshot = await readYoutubeShortsIntegration(supabaseAdmin, userId);
  if (!snapshot || !isYoutubeShortsIntegrationActive(snapshot)) return "unknown";
  let token = tryDecryptToken(snapshot.access_token_enc || "");
  const expiresAt = Date.parse(snapshot.expires_at || "");
  if ((!token || expiresAt <= Date.now() + 120_000) && snapshot.refresh_token_enc) {
    const refresh = tryDecryptToken(snapshot.refresh_token_enc);
    if (!refresh) return "unknown";
    const updated = await refreshYoutubeShortsAccessToken(refresh);
    token = updated.access_token?.trim() || "";
    if (!token) return "unknown";
    const ttl = Number(updated.expires_in);
    // A concurrent reconnection must win. Keep account settings and metadata intact.
    await persistIntegrationTokenRefresh({
      supabase: supabaseAdmin, userId, snapshot, provider: "youtube", source: "youtube_shorts", product: "youtube_shorts",
      patch: {
        access_token_enc: encryptToken(token),
        expires_at: Number.isFinite(ttl) && ttl > 0 ? new Date(Date.now() + ttl * 1000).toISOString() : snapshot.expires_at || null,
      },
    });
  }
  if (!token) return "unknown";
  const channel = await fetchYoutubeMineChannel(token);
  return normalizeYoutubeLongUploadsStatus(channel?.longUploadsStatus);
}

/** A missing capability blocks only the affected destination, never the other channels. */
export async function loadInrAgentLibraryVideoCapabilities(
  userId: string, channels: readonly string[], durationSeconds: number,
): Promise<LibraryVideoCapabilities> {
  const checkTiktok = channels.includes("tiktok");
  const checkYoutube = (channels.includes("youtube_shorts") || channels.includes("youtube")) &&
    Number.isFinite(durationSeconds) && durationSeconds > YOUTUBE_LONG_UPLOAD_THRESHOLD_SECONDS;
  const [limit, status] = await Promise.all([
    checkTiktok ? tiktokDurationLimit(userId).catch(() => null) : null,
    checkYoutube ? youtubeLongUploads(userId).catch(() => "unknown") : "unknown",
  ]);
  return {
    ...(checkTiktok ? { tiktokMaxDurationSeconds: limit, tiktokAccountLimitVerified: limit !== null } : {}),
    ...(checkYoutube ? { youtubeLongUploadsStatus: status } : {}),
  };
}
