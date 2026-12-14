import "server-only";
import { createHash } from "node:crypto";
import type { NodeSavedSession, OAuthSession } from "@atproto/oauth-client-node";
import { getConnectionDisplayStatus, withCurrentConnectionVersion } from "@/lib/connectionVersions";
import { isAppBubbleEnabledForUser } from "@/lib/appBubbleAccessServer";
import { withIntegrationTokenRefreshLock, type IntegrationTokenRefreshGuard } from "@/lib/integrationTokenRefreshLock";
import { encryptToken, decryptToken } from "@/lib/oauthCrypto";
import { hasPremiumSocialAccess } from "@/lib/premiumSocialAccess";
import type { PremiumSocialConnection } from "@/lib/premiumSocialTypes";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { blueskyClientId, createBlueskyOAuth, isBlueskyConfigured, validateGrant } from "./oauth";

const SOURCE = { provider: "bluesky", product: "bluesky", source: "bluesky" } as const;

export async function blueskyAllowed(accountId: string, actorAuthUserId?: string): Promise<boolean> {
  return await hasPremiumSocialAccess(accountId, ["bluesky"], actorAuthUserId)
    && await isAppBubbleEnabledForUser(supabaseAdmin, accountId, "bluesky");
}

export async function assertBlueskyAllowed(accountId: string) {
  if (!await blueskyAllowed(accountId)) throw new Error("bluesky_access_denied");
}

async function connection(accountId: string) {
  const { data, error } = await supabaseAdmin.from("integrations")
    .select("id,provider_account_id,resource_label,meta,status,access_token_enc,refresh_token_enc")
    .match({ ...SOURCE, user_id: accountId }).maybeSingle();
  if (error) throw new Error("bluesky_connection_read_failed");
  return data;
}

type Row = NonNullable<Awaited<ReturnType<typeof connection>>>;

const fingerprint = (sealed: string) => createHash("sha256").update(sealed).digest("base64url");

function encode(accountId: string, value: NodeSavedSession) {
  const { refresh_token, ...tokenSet } = value.tokenSet;
  if (!refresh_token) throw new Error("bluesky_grant_incomplete");
  const refresh = encryptToken(refresh_token);
  return {
    access_token_enc: encryptToken(JSON.stringify({
      accountId, clientId: blueskyClientId(), refreshHash: fingerprint(refresh), session: { ...value, tokenSet },
    })),
    refresh_token_enc: refresh,
    expires_at: tokenSet.expires_at ?? null,
    scopes: tokenSet.scope,
  };
}

function decode(accountId: string, row: Row): NodeSavedSession {
  const payload = JSON.parse(decryptToken(row.access_token_enc)) as {
    accountId: string; clientId: string; refreshHash: string; session: NodeSavedSession;
  };
  // Never send another installation's grant to a different OAuth client, or
  // combine an old refresh token with a newer DPoP key after a concurrent write.
  if (payload.accountId !== accountId || payload.clientId !== blueskyClientId()
    || payload.refreshHash !== fingerprint(row.refresh_token_enc)) throw new Error("bluesky_reconnect_required");
  payload.session.tokenSet.refresh_token = decryptToken(row.refresh_token_enc);
  validateGrant(payload.session, row.provider_account_id);
  return payload.session;
}

function usable(row: Row) {
  return row.status === "connected" && row.access_token_enc && row.refresh_token_enc && row.provider_account_id
    && getConnectionDisplayStatus(true, "channel:bluesky", row.meta) === "connected";
}

export async function getBlueskyConnection(accountId: string, actorAuthUserId?: string): Promise<PremiumSocialConnection> {
  const configured = isBlueskyConfigured();
  const off = { configured, connected: false };
  if (!await blueskyAllowed(accountId, actorAuthUserId)) return off;
  const row = await connection(accountId);
  if (!row) return off;
  if (!configured || !usable(row)) return { ...off, needsReconnect: configured };
  try { decode(accountId, row); }
  catch { return { ...off, needsReconnect: true }; }
  return {
    configured, connected: true, label: row.resource_label || row.provider_account_id,
    url: "https://bsky.app/profile/" + row.provider_account_id,
  };
}

export async function connectedDid(accountId: string): Promise<string> {
  await assertBlueskyAllowed(accountId);
  const row = await connection(accountId);
  if (!row || !usable(row)) throw new Error("bluesky_reconnect_required");
  decode(accountId, row);
  return row.provider_account_id;
}

async function revoke(accountId: string, row: Row) {
  if (!row.refresh_token_enc || !row.access_token_enc) return;
  const client = await createBlueskyOAuth({ authorized: decode(accountId, row) });
  await client.revoke(row.provider_account_id);
}

export async function connectBluesky(accountId: string, session: NodeSavedSession, label: string) {
  const did = session.tokenSet.sub;
  validateGrant(session, did);
  await withIntegrationTokenRefreshLock({ ...SOURCE, userId: accountId }, async guard => {
    await assertBlueskyAllowed(accountId);
    const old = await connection(accountId);
    await guard.assertOwned();
    const { error } = await supabaseAdmin.from("integrations").upsert({
      ...SOURCE, user_id: accountId, category: "social", status: "connected",
      display_name: label, provider_account_id: did, resource_id: did, resource_label: label,
      ...encode(accountId, session),
      meta: withCurrentConnectionVersion("channel:bluesky", {
        username: label, profile_url: "https://bsky.app/profile/" + did,
        connected_at: new Date().toISOString(),
      }),
    }, { onConflict: "user_id,provider,source,product" });
    if (error) throw new Error("bluesky_connection_write_failed");
    // A previous grant is revoked only after the new, validated one is durable.
    if (old) await revoke(accountId, old).catch(() => undefined);
  });
}

export async function disconnectBluesky(accountId: string) {
  // Downgrades must not prevent people from revoking an existing connection.
  await withIntegrationTokenRefreshLock({ ...SOURCE, userId: accountId }, async guard => {
    const row = await connection(accountId);
    if (!row) return;
    await guard.assertOwned();
    const { error } = await supabaseAdmin.from("integrations").delete()
      .match({ ...SOURCE, user_id: accountId, id: row.id });
    if (error) throw new Error("bluesky_disconnect_failed");
    await revoke(accountId, row).catch(() => undefined);
  });
}

export async function withBlueskySession<T>(accountId: string, work: (session: OAuthSession, guard: IntegrationTokenRefreshGuard) => Promise<T>) {
  await assertBlueskyAllowed(accountId);
  return withIntegrationTokenRefreshLock({ ...SOURCE, userId: accountId }, async guard => {
    const row = await connection(accountId);
    if (!row || !usable(row)) throw new Error("bluesky_reconnect_required");
    const did = row.provider_account_id;
    let current: NodeSavedSession | undefined = decode(accountId, row);
    let tokens = { access_token_enc: row.access_token_enc, refresh_token_enc: row.refresh_token_enc };
    // Rotate atomically, never resurrect a removed or replaced channel.
    async function update(changes: Record<string, unknown>) {
      await guard.assertOwned();
      const { data, error } = await supabaseAdmin.from("integrations").update(changes)
        .match({ ...SOURCE, user_id: accountId, id: row!.id, provider_account_id: did, status: "connected", ...tokens })
        .select("id").maybeSingle();
      if (error || !data) throw new Error("bluesky_connection_changed");
    }
    const client = await createBlueskyOAuth({}, {
      async get(sub) { return sub === did ? current : undefined; },
      async set(sub, value) {
        if (sub !== did) throw new Error("bluesky_identity_mismatch");
        validateGrant(value, did);
        const next = encode(accountId, value);
        await update(next);
        tokens = { access_token_enc: next.access_token_enc, refresh_token_enc: next.refresh_token_enc };
        current = value;
      },
      async del(sub) {
        if (sub !== did || !current) return;
        await update({ access_token_enc: null, refresh_token_enc: null, expires_at: null,
          meta: { ...row.meta, needs_reconnect: true } });
        current = undefined;
      },
    });
    await guard.assertOwned();
    const session = await client.restore(did).catch(cause => {
      if (!current) throw new Error("bluesky_reconnect_required");
      throw cause;
    });
    if (session.sub !== did) throw new Error("bluesky_identity_mismatch");
    await guard.assertOwned();
    return work(session, guard);
  });
}
