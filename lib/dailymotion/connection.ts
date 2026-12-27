import "server-only";
import { randomUUID } from "node:crypto";
import { decryptToken, encryptToken } from "@/lib/oauthCrypto";
import { withIntegrationTokenRefreshLock } from "@/lib/integrationTokenRefreshLock";
import { persistIntegrationTokenRefresh } from "@/lib/integrationTokenRefreshPersistence";
import { isAppBubbleEnabledForUser } from "@/lib/appBubbleAccessServer";
import { hasPremiumSocialAccess } from "@/lib/premiumSocialAccess";
import type { PremiumSocialConnection } from "@/lib/premiumSocialTypes";
import { clearAllToolCaches } from "@/lib/statsCache";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { asRecord, asString } from "@/lib/tsSafe";
import {
  api, dailymotionConfig, DailymotionError, exchangeToken, isDailymotionId, profileUrl,
  type DailymotionTokens, type Profile, type RequestApi,
} from "./protocol";

const identity = { provider: "dailymotion", source: "dailymotion", product: "dailymotion" } as const;
export const OAUTH_TABLE = "dailymotion_oauth_sessions";
export const unavailable = () => new DailymotionError("dailymotion_storage_unavailable", 503);

export async function assertPremium(accountId: string, actorAuthUserId?: string) {
  if (!accountId || !await hasPremiumSocialAccess(accountId, ["dailymotion"], actorAuthUserId)) throw new DailymotionError("premium_required", 403);
  if (!await isAppBubbleEnabledForUser(supabaseAdmin, accountId, "dailymotion"))
    throw new DailymotionError("bubble_access_disabled", 403);
}

export function configuredDailymotion(origin?: string) {
  const config = dailymotionConfig();
  if (!config || (origin && config.origin !== origin)) throw new DailymotionError("dailymotion_not_configured", 503);
  return config;
}

export const withConnectionLock = <T>(accountId: string, work: (assertOwned: () => Promise<void>) => Promise<T>) =>
  withIntegrationTokenRefreshLock({ ...identity, userId: accountId }, guard => work(() => guard.assertOwned()));

async function readRow(accountId: string) {
  const { data, error } = await supabaseAdmin.from("integrations")
    .select("id,status,resource_id,resource_label,meta,access_token_enc,refresh_token_enc,expires_at,scopes")
    .eq("user_id", accountId).match(identity).maybeSingle();
  if (error) throw unavailable();
  return data;
}

export async function getDailymotionConnection(accountId: string, actorAuthUserId?: string): Promise<PremiumSocialConnection> {
  if (!await hasPremiumSocialAccess(accountId, ["dailymotion"], actorAuthUserId) || !await isAppBubbleEnabledForUser(supabaseAdmin, accountId, "dailymotion"))
    return { connected: false, configured: false };
  const configured = Boolean(dailymotionConfig());
  const row = await readRow(accountId);
  if (!row || row.status !== "connected") return { connected: false, configured };
  const meta = asRecord(row.meta);
  const needsReconnect = Boolean(meta.needs_reconnect || !row.access_token_enc || !row.refresh_token_enc ||
    !isDailymotionId(row.resource_id) || !meta.connection_id);
  return { connected: configured && !needsReconnect, configured, needsReconnect,
    label: asString(row.resource_label), url: profileUrl(meta.username) };
}

// The OAuth callback holds the lock from the one-use claim through the upsert.
export async function saveProfile(accountId: string, profile: Profile, tokens: DailymotionTokens) {
  const now = new Date().toISOString();
  const { error } = await supabaseAdmin.from("integrations").upsert({
    ...identity, user_id: accountId, category: "social", display_name: "Dailymotion", status: "connected",
    resource_id: profile.id, resource_label: profile.label,
    access_token_enc: encryptToken(tokens.access), refresh_token_enc: encryptToken(tokens.refresh),
    scopes: tokens.scope, expires_at: tokens.expiresAt, updated_at: now,
    meta: { connection_id: randomUUID(), username: profile.username, profile_url: profileUrl(profile.username),
      auth_mode: "dailymotion_oauth", token_issued_at: now },
  }, { onConflict: "user_id,provider,source,product" });
  if (error) throw unavailable();
  await clearAllToolCaches(supabaseAdmin, accountId).catch(() => undefined);
}

// Allow removal even after a downgrade, expired grant or lost provider config.
export async function disconnectAccount(accountId: string) {
  const revoked = await withConnectionLock(accountId, async assertOwned => {
    const row = await readRow(accountId);
    await assertOwned();
    const cancelled = await supabaseAdmin.from(OAUTH_TABLE).delete().eq("account_id", accountId);
    if (cancelled.error) throw unavailable();
    const removed = await supabaseAdmin.from("integrations").delete().eq("user_id", accountId).match(identity);
    if (removed.error) throw unavailable();
    if (!row?.access_token_enc) return true;
    try {
      await api(decryptToken(row.access_token_enc))("/logout");
      return true;
    } catch { return false; }
  });
  await clearAllToolCaches(supabaseAdmin, accountId).catch(() => undefined);
  return revoked;
}

export type Session = { request: RequestApi; profile: string; connectionId: string; assertOwned: () => Promise<void> };

export function withSession<T>(accountId: string, work: (session: Session) => Promise<T>, expectedId?: string) {
  return withConnectionLock(accountId, async assertOwned => {
    await assertPremium(accountId);
    const config = configuredDailymotion();
    const row = await readRow(accountId);
    const meta = asRecord(row?.meta);
    const connectionId = meta.connection_id;
    if (!row || row.status !== "connected" || meta.needs_reconnect || !isDailymotionId(row.resource_id) ||
        typeof connectionId !== "string" || !connectionId || !row.access_token_enc || !row.refresh_token_enc)
      throw new DailymotionError("dailymotion_reconnect", 409);
    if (expectedId && connectionId !== expectedId) throw new DailymotionError("dailymotion_connection_changed", 409);

    let snapshot = row;
    const save = async (patch: Record<string, unknown>) => {
      await assertOwned();
      await persistIntegrationTokenRefresh({ ...identity, supabase: supabaseAdmin, userId: accountId, snapshot, patch });
      snapshot = { ...snapshot, ...patch };
    };
    try {
      let access: string;
      const expires = Date.parse(row.expires_at);
      if (!Number.isFinite(expires) || expires <= Date.now() + 120_000) {
        await assertOwned();
        const tokens = await exchangeToken(config, { refresh: decryptToken(row.refresh_token_enc), scope: row.scopes });
        await save({ access_token_enc: encryptToken(tokens.access), refresh_token_enc: encryptToken(tokens.refresh),
          expires_at: tokens.expiresAt, scopes: tokens.scope, updated_at: new Date().toISOString() });
        access = tokens.access;
      } else {
        access = decryptToken(row.access_token_enc);
      }
      await assertOwned();
      return await work({ request: api(access), profile: row.resource_id, connectionId, assertOwned });
    } catch (error) {
      // A stale request must never mark a newer connection as invalid.
      if (error instanceof DailymotionError && error.code === "dailymotion_reconnect") {
        await save({ meta: { ...meta, needs_reconnect: true } }).catch(() => undefined);
      }
      throw error;
    }
  });
}
