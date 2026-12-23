import type { SupabaseClient } from "@supabase/supabase-js";
import { encryptToken, tryDecryptToken } from "@/lib/oauthCrypto";
import { refreshTiktokAccessToken } from "@/lib/tiktokOAuth";
import { persistTikTokRotation, readTikTokTokens } from "@/lib/tiktokTokenLifecycle";
import { IntegrationTokenRefreshPersistenceError, persistIntegrationTokenRefresh } from "@/lib/integrationTokenRefreshPersistence";
import { INTEGRATION_TOKEN_REFRESH_REQUEST_TIMEOUT_MS, withIntegrationTokenRefreshLock } from "@/lib/integrationTokenRefreshLock";

type Row = Record<string, unknown>;
const text = (value: unknown) => typeof value === "string" ? value : "";
const record = (value: unknown): Row => value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};
function expiring(value: unknown, skewSeconds: number) {
  const timestamp = Date.parse(text(value));
  return Number.isFinite(timestamp) && timestamp <= Date.now() + skewSeconds * 1_000;
}

/** All organic TikTok entry points share this lock and reread the same durable
 * connection before rotating its one-use refresh credential. */
export async function getOrganicTiktokAccessToken({ supabase, userId, snapshot, skewSeconds = 60 }: {
  supabase: Pick<SupabaseClient, "from">;
  userId: string;
  snapshot: Row;
  skewSeconds?: number;
}): Promise<string> {
  const initialAccess = tryDecryptToken(text(snapshot.access_token_enc)) || "";
  if (initialAccess && !expiring(snapshot.expires_at, skewSeconds)) return initialAccess;
  if (!snapshot.refresh_token_enc) return expiring(snapshot.expires_at, 0) ? "" : initialAccess;

  return withIntegrationTokenRefreshLock({ userId, provider: "tiktok", source: "tiktok", product: "tiktok" }, async (guard) => {
    let read = supabase.from("integrations")
      .select("id,status,resource_id,access_token_enc,refresh_token_enc,expires_at,meta")
      .eq("user_id", userId).eq("provider", "tiktok");
    if (text(snapshot.id)) read = read.eq("id", text(snapshot.id));
    else read = read.eq("source", "tiktok").eq("product", "tiktok");
    const { data, error } = await read.maybeSingle();
    if (error) throw new IntegrationTokenRefreshPersistenceError("storage_unavailable");
    const current = record(data);
    if (!data || !["connected", "account_connected"].includes(text(current.status))
      || (text(snapshot.resource_id) && text(snapshot.resource_id) !== text(current.resource_id))) {
      throw new IntegrationTokenRefreshPersistenceError("connection_changed");
    }
    const currentAccess = tryDecryptToken(text(current.access_token_enc)) || "";
    if (currentAccess && !expiring(current.expires_at, skewSeconds)) {
      Object.assign(snapshot, current);
      return currentAccess;
    }
    const refreshToken = tryDecryptToken(text(current.refresh_token_enc)) || "";
    if (!refreshToken) throw new IntegrationTokenRefreshPersistenceError("connection_changed");
    if (expiring(record(current.meta).refresh_expires_at, 0)) throw new IntegrationTokenRefreshPersistenceError("connection_changed");

    await guard.assertOwned();
    const now = Date.now();
    const refreshed = await refreshTiktokAccessToken(refreshToken, AbortSignal.timeout(INTEGRATION_TOKEN_REFRESH_REQUEST_TIMEOUT_MS));
    const { accessToken, refreshToken: nextRefreshToken, expiresAt, refreshExpiresAt, refreshExpiresIn } = readTikTokTokens(refreshed, now);
    if (refreshed.error || (!accessToken && !nextRefreshToken)) throw new Error("TikTok n’a pas fourni de jeton d’accès renouvelé.");
    const previousMeta = record(current.meta);
    const retained: Row = nextRefreshToken === refreshToken ? previousMeta : {};
    const usableAccess = Boolean(accessToken && expiresAt);
    const nextMeta = {
      ...previousMeta,
      refresh_expires_at: nextRefreshToken ? refreshExpiresAt ?? retained.refresh_expires_at ?? null : null,
      refresh_expires_in: nextRefreshToken ? refreshExpiresIn ?? retained.refresh_expires_in ?? null : null,
      tiktok_token_refreshed_at: new Date(now).toISOString(),
    };
    if (usableAccess) {
      for (const key of ["needs_reconnect", "tiktok_needs_reconnect", "tiktok_stats_needs_reconnect_at", "tiktok_token_invalid_at", "tiktok_stats_last_error"]) delete (nextMeta as Row)[key];
    }
    // Keep an explicitly returned refresh credential even if the access
    // token is unusable. Never silently replay an omitted social credential.
    const patch = {
      ...(usableAccess ? { access_token_enc: encryptToken(accessToken), expires_at: expiresAt } : {}),
      refresh_token_enc: nextRefreshToken ? encryptToken(nextRefreshToken) : null,
      meta: nextMeta, status: usableAccess || nextRefreshToken ? current.status : "needs_update", updated_at: new Date(now).toISOString(),
    };
    await persistTikTokRotation(guard, () => persistIntegrationTokenRefresh({ supabase, userId, snapshot: current, patch }));
    // Follow-up metadata maintenance in this request must use the durable pair
    // and expiry, not overwrite the refreshed metadata with its old snapshot.
    Object.assign(snapshot, current, patch);
    if (!usableAccess) throw new Error("TikTok n’a pas fourni de jeton d’accès et de durée valides.");
    return accessToken;
  });
}
