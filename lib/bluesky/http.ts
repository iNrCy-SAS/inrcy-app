import "server-only";
import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { getCurrentInrcyAccountScope } from "@/lib/multicompte/server";
import { decryptToken, encryptToken } from "@/lib/oauthCrypto";
import { enforceRateLimit, getClientIp } from "@/lib/rateLimit";
import { getCookie, safeInternalPath } from "@/lib/security";
import { clearAllToolCaches } from "@/lib/statsCache";
import {
  blueskyFetch, blueskyOrigin, blueskyRequestOrigin, CALLBACK_PATH, createBlueskyOAuth, isBlueskyConfigured, OAUTH_SCOPE,
  type OAuthFlow, type PendingState, validateGrant,
} from "./oauth";
import { BSKY_APPVIEW, BSKY_ISSUER, normalizeHandle } from "./protocol";
import { blueskyAllowed, connectBluesky, disconnectBluesky, getBlueskyConnection } from "./store";

const DASHBOARD = "/dashboard?panel=bluesky";
const TTL_SECONDS = 600;
type State = { accountId: string; actorId: string; origin: string; expiresAt: number; returnTo: string; pending: PendingState };
const stateCookie = (key: string) => "inrcy_bluesky_" + createHash("sha256").update(key).digest("hex").slice(0, 24);
const cookieOptions = () => ({
  httpOnly: true, secure: blueskyOrigin().startsWith("https:"), sameSite: "lax" as const, path: CALLBACK_PATH,
});

const error = (code: string, status: number) => NextResponse.json({ ok: false, error: code }, {
  status, headers: { "Cache-Control": "no-store" },
});

async function rateLimit(request: Request, accountId: string, action: string) {
  return await enforceRateLimit({ name: "oauth_bluesky_" + action, identifier: accountId, limit: 10, window: "10 m" })
    ?? await enforceRateLimit({ name: "oauth_bluesky_" + action + "_ip", identifier: getClientIp(request), limit: 30, window: "10 m" });
}

function returnPath(path: string | null) {
  const safe = safeInternalPath(path, DASHBOARD);
  if (safe.length > 640) return DASHBOARD;
  const { pathname } = new URL(safe, "https://internal.invalid");
  return /^\/dashboard(?:\/|$)/.test(pathname) ? safe : DASHBOARD;
}

function redirect(url: URL, status: 303 | 307 = 307) {
  const response = NextResponse.redirect(url, status);
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}

function callbackResponse(origin: string, stateId: string, returnTo: string, success: boolean) {
  const url = new URL(returnPath(returnTo), origin);
  url.searchParams.set("linked", "bluesky");
  url.searchParams.set("ok", success ? "1" : "0");
  url.searchParams.set("bluesky", success ? "connected" : "error");
  const response = redirect(url);
  response.cookies.set(stateCookie(stateId), "", { ...cookieOptions(), maxAge: 0 });
  return response;
}

export async function startBluesky(request: Request) {
  if (request.headers.get("sec-fetch-site") === "cross-site") return error("bluesky_origin_mismatch", 403);
  const scope = await getCurrentInrcyAccountScope();
  if (!scope) return error("unauthorized", 401);
  const accountId = scope.scope.activeUserId;
  if (!await blueskyAllowed(accountId, scope.user.id)) return error("bluesky_access_denied", 403);
  if (!isBlueskyConfigured()) return error("bluesky_unavailable", 503);
  const origin = blueskyRequestOrigin(request);
  if (!origin) return error("bluesky_origin_mismatch", 403);
  const limited = await rateLimit(request, accountId, "start");
  if (limited) return limited;
  const { searchParams } = new URL(request.url);
  const returnTo = returnPath(searchParams.get("returnTo"));
  try {
    const handle = normalizeHandle(searchParams.get("handle"));
    const flow: OAuthFlow = {};
    const client = await createBlueskyOAuth(flow);
    const auth = await client.authorize(handle || BSKY_ISSUER, {
      scope: OAUTH_SCOPE, signal: AbortSignal.timeout(20_000),
    });
    if (!flow.pending || auth.origin !== BSKY_ISSUER || flow.pending.value.iss !== BSKY_ISSUER) {
      return error("bluesky_invalid_authority", 400);
    }
    const state: State = {
      accountId, actorId: scope.user.id, origin, returnTo,
      expiresAt: Date.now() + TTL_SECONDS * 1000, pending: flow.pending,
    };
    // This holds the SDK verifier and proof key, never exposed to client JS.
    const sealed = encryptToken(JSON.stringify(state));
    if (encodeURIComponent(sealed).length > 3800) return error("bluesky_state_too_large", 400);
    const response = redirect(auth);
    response.cookies.set(stateCookie(flow.pending.id), sealed, { ...cookieOptions(), maxAge: TTL_SECONDS });
    return response;
  } catch {
    return callbackResponse(origin, "", returnTo, false);
  }
}

async function labelForDid(did: string) {
  try {
    const url = new URL("/xrpc/app.bsky.actor.getProfile", BSKY_APPVIEW);
    url.searchParams.set("actor", did);
    const response = await blueskyFetch(url, { signal: AbortSignal.timeout(5_000) });
    if (response.ok) {
      const profile = await response.json();
      if (profile.did === did && profile.handle && profile.handle !== "handle.invalid") return normalizeHandle(profile.handle);
    }
  } catch { /* The DID is the stable identity even if the public view is delayed. */ }
  return did;
}

export async function callbackBluesky(request: Request) {
  if (!isBlueskyConfigured()) return error("bluesky_unavailable", 503);
  const origin = blueskyRequestOrigin(request);
  if (!origin) return error("bluesky_origin_mismatch", 403);
  const { searchParams } = new URL(request.url);
  const id = searchParams.get("state") ?? "";
  let returnTo = DASHBOARD;
  const fail = () => callbackResponse(origin, id, returnTo, false);
  try {
    if (!id || id.length > 512 || searchParams.getAll("state").length !== 1) return fail();
    const code = searchParams.get("code");
    const issuer = searchParams.get("iss");
    const valid = !searchParams.has("error") && !searchParams.has("response")
      && code && code.length <= 2048 && searchParams.getAll("code").length === 1
      && (issuer === null || (issuer === BSKY_ISSUER && searchParams.getAll("iss").length === 1));
    const cookie = getCookie(request, stateCookie(id));
    // AT Protocol requires a numeric loopback redirect. The user's localhost
    // cookies are host-only. Go back there exactly once before reading the
    // signed session. Neither the host nor the port comes from query data.
    if (!cookie && origin.startsWith("http:") && origin === blueskyOrigin()) {
      const local = new URL(CALLBACK_PATH, origin);
      local.hostname = "localhost";
      local.searchParams.set("state", id);
      if (valid) {
        local.searchParams.set("code", code);
        if (issuer) local.searchParams.set("iss", issuer);
      } else {
        local.searchParams.set("error", "access_denied");
      }
      return redirect(local, 303);
    }
    if (!cookie) return fail();
    const state = JSON.parse(decryptToken(cookie)) as State;
    if (state.origin !== origin || state.pending.id !== id || state.pending.value.iss !== BSKY_ISSUER
      || !Number.isFinite(state.expiresAt) || state.expiresAt <= Date.now()) return fail();
    returnTo = returnPath(state.returnTo);
    if (!valid) return fail();
    const current = await getCurrentInrcyAccountScope();
    if (!current || current.user.id !== state.actorId || current.scope.activeUserId !== state.accountId
      || !await blueskyAllowed(state.accountId, current.user.id)) return fail();
    if (await rateLimit(request, state.accountId, "callback")) return fail();
    const flow: OAuthFlow = { pending: state.pending };
    const client = await createBlueskyOAuth(flow);
    const { session } = await client.callback(searchParams);
    try {
      if (!flow.authorized) throw new Error("bluesky_session_missing");
      validateGrant(flow.authorized, session.sub);
      await connectBluesky(state.accountId, flow.authorized, await labelForDid(session.sub));
    } catch {
      await client.revoke(session.sub).catch(() => undefined);
      return fail();
    }
    await clearAllToolCaches(current.supabase, state.accountId).catch(() => undefined);
    return callbackResponse(origin, id, returnTo, true);
  } catch {
    return fail();
  }
}

export async function statusBluesky() {
  const current = await getCurrentInrcyAccountScope();
  if (!current) return error("unauthorized", 401);
  try {
    const state = await getBlueskyConnection(current.scope.activeUserId, current.user.id);
    return NextResponse.json({
      ...state, accountConnected: state.connected, requiresUpdate: !!state.needsReconnect,
      connection_status: state.needsReconnect ? "needs_update" : state.connected ? "connected" : "disconnected",
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return error("bluesky_status_unavailable", 503);
  }
}

export async function removeBluesky(request: Request) {
  const current = await getCurrentInrcyAccountScope();
  if (!current) return error("unauthorized", 401);
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  const expected = isBlueskyConfigured() ? blueskyRequestOrigin(request) : new URL(request.url).origin;
  if (!expected || (site && site !== "same-origin") || (!origin && !site) || (origin && origin !== expected)) {
    return error("bluesky_origin_mismatch", 403);
  }
  try {
    await disconnectBluesky(current.scope.activeUserId);
    await clearAllToolCaches(current.supabase, current.scope.activeUserId).catch(() => undefined);
    return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return error("bluesky_disconnect_failed", 503);
  }
}
