import type { SupabaseClient } from "@supabase/supabase-js";
import { encryptToken, tryDecryptToken } from "@/lib/oauthCrypto";
import { refreshTiktokAccessToken } from "@/lib/tiktokOAuth";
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
  if (!snapshot.refresh_token_enc) return initialAccess;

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
    const refreshed = await refreshTiktokAccessToken(refreshToken, AbortSignal.timeout(INTEGRATION_TOKEN_REFRESH_REQUEST_TIMEOUT_MS));
    const accessToken = text(refreshed.access_token).trim();
    const nextRefreshToken = text(refreshed.refresh_token).trim() || refreshToken;
    if (!accessToken) throw new Error("TikTok n’a pas fourni de jeton d’accès renouvelé.");
    const expiresIn = Number(refreshed.expires_in);
    const refreshExpiresIn = Number(refreshed.refresh_expires_in);
    const now = Date.now();
    const nextMeta = {
      ...record(current.meta),
      refresh_expires_at: Number.isFinite(refreshExpiresIn) && refreshExpiresIn > 0
        ? new Date(now + refreshExpiresIn * 1_000).toISOString() : record(current.meta).refresh_expires_at || null,
      tiktok_token_refreshed_at: new Date(now).toISOString(),
    };
    for (const key of ["needs_reconnect", "tiktok_needs_reconnect", "tiktok_stats_needs_reconnect_at", "tiktok_token_invalid_at", "tiktok_stats_last_error"]) delete (nextMeta as Row)[key];
    await guard.assertOwned();
    const patch = {
      access_token_enc: encryptToken(accessToken),
      refresh_token_enc: encryptToken(nextRefreshToken),
      expires_at: Number.isFinite(expiresIn) && expiresIn > 0 ? new Date(now + expiresIn * 1_000).toISOString() : current.expires_at || null,
      meta: nextMeta, status: current.status, updated_at: new Date(now).toISOString(),
    };
    await persistIntegrationTokenRefresh({ supabase, userId, snapshot: current, patch });
    // Follow-up metadata maintenance in this request must use the durable pair
    // and expiry, not overwrite the refreshed metadata with its old snapshot.
    Object.assign(snapshot, current, patch);
    return accessToken;
  });
}
