import "server-only";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { enforceRateLimit } from "@/lib/rateLimit";
import { requireUser } from "@/lib/requireUser";
import { isChannelReleased } from "@/lib/socialChannelRelease";
import { getCookie } from "@/lib/security";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import {
  assertPremium, configuredDailymotion, disconnectAccount, getDailymotionConnection,
  OAUTH_TABLE, saveProfile, unavailable, withConnectionLock,
} from "./connection";
import { api, authorizationUrl, connectedProfile, dailymotionConfig, DailymotionError, exchangeToken } from "./protocol";

type Operation = "start" | "callback" | "status" | "disconnect";
type Principal = { account_id: string; actor_id: string };
const TTL = 600;
const cookieName = (url: URL) => url.protocol === "https:" ? "__Host-inrcy_dailymotion" : "inrcy_dailymotion_local";
const isNonce = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_-]{43}$/.test(v);
const digest = (state: string, origin: string) => createHash("sha256").update(origin + ":" + state).digest("hex");
const expired = () => new DailymotionError("dailymotion_session_expired", 409);

function setCookie(url: URL, response: NextResponse, value = "") {
  response.cookies.set(cookieName(url), value, {
    path: "/", httpOnly: true, secure: url.protocol === "https:", sameSite: "lax", maxAge: value ? TTL : 0,
  });
  return response;
}

function finish(url: URL, result: "connected" | "cancelled" | "error", reason?: string) {
  const dashboard = new URL("/dashboard?panel=dailymotion", url);
  dashboard.searchParams.set("dailymotion", result);
  if (reason) dashboard.searchParams.set("error", reason);
  return setCookie(url, NextResponse.redirect(dashboard, 303));
}

async function start(url: URL, who: Principal) {
  const config = configuredDailymotion(url.origin);
  const challenge = randomBytes(32).toString("base64url");
  const cleanup = await supabaseAdmin.from(OAUTH_TABLE).delete().lt("expires_at", new Date().toISOString());
  if (cleanup.error) throw unavailable();
  const created = await supabaseAdmin.from(OAUTH_TABLE).upsert({
    ...who, nonce_hash: digest(challenge, url.origin), expires_at: new Date(Date.now() + TTL * 1000).toISOString(),
  }, { onConflict: "account_id,actor_id" });
  if (created.error) throw unavailable();
  return setCookie(url, NextResponse.redirect(authorizationUrl(config, challenge)), challenge);
}

async function callback(req: Request, url: URL, who: Principal) {
  const config = configuredDailymotion(url.origin);
  const challenge = getCookie(req, cookieName(url));
  const state = url.searchParams.get("state");
  if (!isNonce(challenge) || !isNonce(state) || !timingSafeEqual(Buffer.from(state), Buffer.from(challenge))) throw expired();

  return withConnectionLock(who.account_id, async assertOwned => {
    const { data, error } = await supabaseAdmin.from(OAUTH_TABLE).delete()
      .match({ ...who, nonce_hash: digest(challenge, url.origin) })
      .gt("expires_at", new Date().toISOString()).select("nonce_hash").maybeSingle();
    if (error) throw unavailable();
    if (!data) throw expired();
    const code = url.searchParams.get("code");
    if (!code || url.searchParams.has("error")) return finish(url, "cancelled");

    await assertOwned();
    const tokens = await exchangeToken(config, { code });
    const profile = await connectedProfile(api(tokens.access));
    await assertPremium(who.account_id, who.actor_id);
    await assertOwned();
    await saveProfile(who.account_id, profile, tokens);
    return finish(url, "connected");
  });
}

async function execute(req: Request, url: URL, op: Operation) {
  if (op === "disconnect" && req.headers.get("origin") !== url.origin) throw new DailymotionError("invalid_origin", 403);
  const auth = await requireUser();
  if (auth.errorResponse) return auth.errorResponse;
  const who = { account_id: auth.activeUserId, actor_id: auth.authUserId };
  if (!who.account_id || !who.actor_id) throw new DailymotionError("auth_required", 401);
  if (op === "disconnect") {
    // Keep cleanup available to the primary owner during the private rollout.
    if (!isChannelReleased("dailymotion") && who.actor_id !== who.account_id) throw new DailymotionError("bubble_access_disabled", 403);
    const revoked = await disconnectAccount(who.account_id);
    return setCookie(url, NextResponse.json({ ok: true, connected: false, revoked }));
  }
  await assertPremium(who.account_id, who.actor_id);
  if (op === "status") {
    const state = await getDailymotionConnection(who.account_id, who.actor_id);
    const configured = state.configured && dailymotionConfig()?.origin === url.origin;
    return NextResponse.json({ ok: true, ...state, configured });
  }
  const blocked = await enforceRateLimit({ name: "dailymotion_" + op, identifier: who.actor_id, limit: 15, window: "1 m" });
  if (blocked) return blocked;
  return op === "start" ? start(url, who) : callback(req, url, who);
}

export async function dailymotionRoute(req: Request, op: Operation) {
  const url = new URL(req.url);
  let response: Response;
  try {
    response = await execute(req, url, op);
  } catch (error) {
    const failure = error instanceof DailymotionError ? error : unavailable();
    response = op === "callback"
      ? finish(url, "error", failure.code)
      : NextResponse.json({ ok: false, code: failure.code, error: failure.code }, { status: failure.status });
  }
  response.headers.set("Cache-Control", "private, no-store, max-age=0");
  response.headers.set("Referrer-Policy", "no-referrer");
  response.headers.set("Vary", "Cookie");
  return response;
}
