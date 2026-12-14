import "server-only";
import { randomUUID } from "node:crypto";
import { decryptToken, encryptToken } from "@/lib/oauthCrypto";
import { withIntegrationTokenRefreshLock } from "@/lib/integrationTokenRefreshLock";
import { persistIntegrationTokenRefresh } from "@/lib/integrationTokenRefreshPersistence";
import { isAppBubbleEnabledForUser } from "@/lib/appBubbleAccessServer";
import { hasSnapchatAccess } from "@/lib/premiumSocialAccess";
import type { PremiumSocialConnection } from "@/lib/premiumSocialTypes";
import { clearAllToolCaches } from "@/lib/statsCache";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { asRecord, asString } from "@/lib/tsSafe";
import {
  api, assertSnapchatReleased, exchangeToken, isSnapUuid, SnapError, snapConfig,
  type SnapProfile, type SnapRequest, type SnapTokens,
} from "./protocol";

const identity = { provider: "snapchat", source: "snapchat", product: "snapchat" } as const;

export async function assertPremium(accountId: string, actorAuthUserId?: string) {
  const snapchatAccess = Boolean(accountId) && await hasSnapchatAccess(accountId, actorAuthUserId);
  assertSnapchatReleased(snapchatAccess);
  if (!snapchatAccess) throw new SnapError("premium_required", 403);
  if (!await isAppBubbleEnabledForUser(supabaseAdmin, accountId, "snapchat", snapchatAccess)) throw new SnapError("bubble_access_disabled", 403);
  return snapchatAccess;
}

export function configuredSnap(snapchatAccess: boolean, origin?: string) {
  assertSnapchatReleased(snapchatAccess);
  const config = snapConfig();
  if (!config || (origin && config.origin !== origin)) throw new SnapError("snapchat_not_configured", 503);
  return config;
}

export const withConnectionLock = <T>(accountId: string, work: (assertOwned: () => Promise<void>) => Promise<T>) =>
  withIntegrationTokenRefreshLock({ ...identity, userId: accountId }, guard => work(() => guard.assertOwned()));

async function readRow(accountId: string) {
  const { data, error } = await supabaseAdmin.from("integrations")
    .select("id,status,resource_id,resource_label,meta,access_token_enc,refresh_token_enc,expires_at,scopes")
    .eq("user_id", accountId).match(identity).maybeSingle();
  if (error) throw new SnapError("snapchat_storage_unavailable", 503);
  return data;
}

export function profileUrl(username: unknown): string | null {
  return typeof username === "string" && /^[a-zA-Z0-9._-]{1,64}$/.test(username)
    ? "https://www.snapchat.com/add/" + username : null;
}

export async function getSnapchatConnection(accountId: string, actorAuthUserId?: string): Promise<PremiumSocialConnection> {
  const snapchatAccess = Boolean(accountId) && await hasSnapchatAccess(accountId, actorAuthUserId);
  if (!snapchatAccess || !await isAppBubbleEnabledForUser(supabaseAdmin, accountId, "snapchat", snapchatAccess))
    return { connected: false, configured: false };
  const configured = Boolean(snapConfig());
  const row = await readRow(accountId);
  if (!row || row.status !== "connected") return { connected: false, configured };
  const meta = asRecord(row.meta);
  const needsReconnect = Boolean(meta.needs_reconnect || !row.access_token_enc || !row.refresh_token_enc ||
    !isSnapUuid(row.resource_id) || !isSnapUuid(meta.connection_id));
  return { connected: configured && !needsReconnect, configured, needsReconnect,
    label: asString(row.resource_label), url: profileUrl(meta.username) };
}

// Caller holds the account lock and consumed a single-use OAuth session.
export async function saveProfile(accountId: string, profile: SnapProfile, tokens: SnapTokens, snapchatAccess: boolean) {
  assertSnapchatReleased(snapchatAccess);
  const now = new Date().toISOString();
  const { error } = await supabaseAdmin.from("integrations").upsert({
    ...identity, user_id: accountId, category: "social", display_name: "Snapchat", status: "connected",
    resource_id: profile.id, resource_label: profile.label,
    access_token_enc: encryptToken(tokens.access), refresh_token_enc: encryptToken(tokens.refresh),
    scopes: tokens.scopes.join(" "), expires_at: tokens.expiresAt, updated_at: now,
    meta: { connection_version: 1, connection_id: randomUUID(), username: profile.username,
      auth_mode: "snapchat_profile", token_issued_at: now },
  }, { onConflict: "user_id,provider,source,product" });
  if (error) throw new SnapError("snapchat_storage_unavailable", 503);
  await clearAllToolCaches(supabaseAdmin, accountId).catch(() => undefined);
}

// Local removal remains available after downgrade or loss of provider configuration.
export async function disconnectAccount(accountId: string) {
  await withConnectionLock(accountId, async assertOwned => {
    await assertOwned();
    const cancelled = await supabaseAdmin.from("snapchat_oauth_sessions").delete().eq("account_id", accountId);
    if (cancelled.error) throw new SnapError("snapchat_storage_unavailable", 503);
    const removed = await supabaseAdmin.from("integrations").delete().eq("user_id", accountId).match(identity);
    if (removed.error) throw new SnapError("snapchat_storage_unavailable", 503);
  });
  await clearAllToolCaches(supabaseAdmin, accountId).catch(() => undefined);
}

export type SnapSession = { request: SnapRequest; profile: string; connectionId: string; url: string | null };

async function currentSession(accountId: string, assertOwned: () => Promise<void>, expectedId?: string): Promise<SnapSession> {
  const snapchatAccess = await assertPremium(accountId);
  const config = configuredSnap(snapchatAccess);
  const row = await readRow(accountId);
  const meta = asRecord(row?.meta);
  const connectionId = meta.connection_id;
  if (!row || row.status !== "connected" || meta.needs_reconnect || !isSnapUuid(row.resource_id) ||
      !isSnapUuid(connectionId) || !row.access_token_enc || !row.refresh_token_enc)
    throw new SnapError("snapchat_reconnect", 409);
  if (expectedId && expectedId !== connectionId) throw new SnapError("snapchat_connection_changed", 409);

  let access: string;
  const snapshot = { supabase: supabaseAdmin, userId: accountId, snapshot: row, ...identity };
  let activeSnapshot = snapshot;
  const expires = Date.parse(row.expires_at);
  if (!Number.isFinite(expires) || expires <= Date.now() + 120_000) {
    await assertOwned();
    let next: SnapTokens;
    try {
      next = await exchangeToken(config, { refresh: decryptToken(row.refresh_token_enc),
        scopes: String(row.scopes || "").split(/\s+/) }, snapchatAccess);
    } catch (error) {
      if (error instanceof SnapError && error.code === "snapchat_reconnect") {
        await assertOwned();
        await persistIntegrationTokenRefresh({ ...snapshot, patch: { meta: { ...meta, needs_reconnect: true } } });
      }
      throw error;
    }
    await assertOwned();
    const patch = {
      access_token_enc: encryptToken(next.access), refresh_token_enc: encryptToken(next.refresh),
      expires_at: next.expiresAt, scopes: next.scopes.join(" "), updated_at: new Date().toISOString(),
    };
    await persistIntegrationTokenRefresh({ ...snapshot, patch });
    activeSnapshot = { ...snapshot, snapshot: { ...row, ...patch } };
    access = next.access;
  } else {
    access = decryptToken(row.access_token_enc);
  }
  await assertOwned();
  const send = api(access, snapchatAccess);
  const request: SnapRequest = async (...args) => {
    try { return await send(...args); }
    catch (error) {
      // A revoked token can fail before its declared expiry. Compare the encrypted
      // snapshot so stale background work cannot mark a newer connection invalid.
      if (error instanceof SnapError && error.code === "snapchat_reconnect") {
        await persistIntegrationTokenRefresh({ ...activeSnapshot, patch: { meta: { ...meta, needs_reconnect: true } } })
          .catch(() => undefined);
      }
      throw error;
    }
  };
  return { request, profile: row.resource_id, connectionId, url: profileUrl(meta.username) };
}

export async function getSession(accountId: string): Promise<SnapSession> {
  return withConnectionLock(accountId, guard => currentSession(accountId, guard));
}

// Recheck after the upload, immediately before the only externally visible mutation.
// A parallel disconnect or profile switch must never repoint the pending publication.
export async function withLiveSession<T>(accountId: string, expectedId: string, work: (session: SnapSession) => Promise<T>) {
  return withConnectionLock(accountId, async guard => work(await currentSession(accountId, guard, expectedId)));
}
