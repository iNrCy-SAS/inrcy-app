import type { SupabaseClient } from "@supabase/supabase-js";
import { encryptToken, tryDecryptToken } from "@/lib/oauthCrypto";
import { IntegrationTokenRefreshPersistenceError, persistIntegrationTokenRefresh } from "@/lib/integrationTokenRefreshPersistence";
import { INTEGRATION_TOKEN_REFRESH_REQUEST_TIMEOUT_MS, withIntegrationTokenRefreshLock } from "@/lib/integrationTokenRefreshLock";

type Row = Record<string, unknown>;
const text = (value: unknown) => typeof value === "string" ? value : "";
const record = (value: unknown): Row => value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};
function expiring(value: unknown) {
  const timestamp = Date.parse(text(value));
  return Number.isFinite(timestamp) && timestamp <= Date.now() + 60_000;
}

export class MicrosoftMailTokenRefreshError extends Error {
  readonly code = "mailbox_refresh_temporarily_unavailable";
  readonly status = 503;
  readonly retryable = true;

  constructor() {
    super("Le renouvellement Outlook est temporairement indisponible. Réessayez.");
    this.name = "MicrosoftMailTokenRefreshError";
  }
}

/** Inbox sends, campaign sends and bounce scans share an identity per mailbox.
 * Read after locking so a waiting request uses the newly stored pair instead
 * of rotating the stale snapshot supplied by its caller. */
export async function refreshMicrosoftMailToken({ supabase, userId, snapshot, refresh }: {
  supabase: Pick<SupabaseClient, "from">;
  userId: string;
  snapshot: Row;
  refresh: (refreshToken: string, scope: string, signal: AbortSignal) => Promise<{ ok: boolean; data: unknown }>;
}): Promise<string> {
  const id = text(snapshot.id);
  if (!id) throw new IntegrationTokenRefreshPersistenceError("connection_changed");
  return withIntegrationTokenRefreshLock({ userId, provider: "microsoft", source: "mail", product: id }, async (guard) => {
    const { data, error } = await supabase.from("integrations")
      .select("id,status,account_email,access_token_enc,refresh_token_enc,expires_at,settings")
      .eq("id", id).eq("user_id", userId).eq("provider", "microsoft").maybeSingle();
    if (error) throw new IntegrationTokenRefreshPersistenceError("storage_unavailable");
    const current = record(data);
    const expectedEmail = text(snapshot.account_email).trim().toLowerCase();
    if (!data || !["connected", "account_connected"].includes(text(current.status))
      || (expectedEmail && expectedEmail !== text(current.account_email).trim().toLowerCase())) {
      throw new IntegrationTokenRefreshPersistenceError("connection_changed");
    }
    const currentAccess = tryDecryptToken(text(current.access_token_enc)) || "";
    if (!currentAccess) throw new IntegrationTokenRefreshPersistenceError("connection_changed");
    if (!expiring(current.expires_at)) return currentAccess;
    const refreshToken = tryDecryptToken(text(current.refresh_token_enc)) || "";
    if (!refreshToken) return currentAccess;

    await guard.assertOwned();
    const fallbackIfStillValid = () => {
      const actualExpiry = Date.parse(text(current.expires_at));
      if (Number.isFinite(actualExpiry) && actualExpiry <= Date.now()) throw new MicrosoftMailTokenRefreshError();
      return currentAccess;
    };
    let response: { ok: boolean; data: unknown };
    try {
      response = await refresh(refreshToken, text(record(current.settings).scopes_raw), AbortSignal.timeout(INTEGRATION_TOKEN_REFRESH_REQUEST_TIMEOUT_MS));
    } catch {
      return fallbackIfStillValid();
    }
    const refreshed = record(response.data);
    const accessToken = text(refreshed.access_token).trim();
    if (!response.ok || !accessToken) return fallbackIfStillValid();
    const nextRefreshToken = text(refreshed.refresh_token).trim();
    const expiresIn = Number(refreshed.expires_in);
    await guard.assertOwned();
    await persistIntegrationTokenRefresh({
      supabase, userId, snapshot: current,
      patch: {
        access_token_enc: encryptToken(accessToken),
        ...(nextRefreshToken ? { refresh_token_enc: encryptToken(nextRefreshToken) } : {}),
        expires_at: Number.isFinite(expiresIn) && expiresIn > 0 ? new Date(Date.now() + expiresIn * 1_000).toISOString() : current.expires_at || null,
        status: current.status,
      },
    });
    return accessToken;
  });
}
