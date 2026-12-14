import "server-only";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { getCookie } from "@/lib/security";
import { requireUser } from "@/lib/requireUser";
import { isChannelReleased } from "../socialChannelRelease.ts";
import { encryptToken, decryptToken } from "@/lib/oauthCrypto";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { enforceRateLimit } from "@/lib/rateLimit";
import { asRecord } from "@/lib/tsSafe";
import {
  api, authorizationUrl, discoverProfiles, exchangeToken, isSnapUuid, SnapError, snapConfig,
  type SnapProfile, type SnapTokens,
} from "./protocol";
import {
  assertPremium, configuredSnap, disconnectAccount, getSnapchatConnection, saveProfile, withConnectionLock,
} from "./connection";

type Principal = { account_id: string; actor_id: string };
type Pending = { profiles: SnapProfile[]; tokens: SnapTokens };
type Operation = "start" | "callback" | "select-profile" | "status" | "disconnect";
const COOKIE = "__Host-inrcy_snapchat";
const TTL = 600;
const TABLE = "snapchat_oauth_sessions";
const expires = () => new Date(Date.now() + TTL * 1000).toISOString();
const nonce = () => randomBytes(32).toString("base64url");
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const isNonce = (value: unknown): value is string => typeof value === "string" && /^[a-zA-Z0-9_-]{43}$/.test(value);
const expired = () => new SnapError("snapchat_session_expired", 409);
const unavailable = () => new SnapError("snapchat_storage_unavailable", 503);
const json = (body: object, status = 200) => NextResponse.json(body, { status });

function sessionCookie(response: NextResponse, value = "") {
  response.cookies.set(COOKIE, value, { path: "/", httpOnly: true, secure: true, sameSite: "lax", maxAge: value ? TTL : 0 });
  return response;
}

function finish(req: Request, state: "connected" | "cancelled" | "error" | "select_profile", cookie = "", error?: string) {
  const dashboard = new URL("/dashboard?panel=snapchat", req.url);
  dashboard.searchParams.set("snapchat", state);
  if (error) dashboard.searchParams.set("error", error);
  const response = NextResponse.redirect(dashboard, 303);
  // A delayed callback from another tab must not discard a newer login or profile choice.
  return error === "snapchat_session_expired" ? response : sessionCookie(response, cookie);
}

async function start(req: Request, who: Principal, snapchatAccess: boolean) {
  const config = configuredSnap(snapchatAccess, new URL(req.url).origin);
  const challenge = nonce();
  // Only an opaque challenge goes to Snapchat. Bind it server-side to the actual
  // signed-in actor and active establishment, never to an account query parameter.
  const table = () => supabaseAdmin.from(TABLE);
  const cleanup = await table().delete().lt("expires_at", new Date().toISOString());
  if (cleanup.error) throw unavailable();
  const created = await table().upsert({
    ...who, nonce_hash: digest(challenge), phase: "authorize", pending_enc: null, expires_at: expires(),
  }, { onConflict: "account_id,actor_id" });
  if (created.error) throw unavailable();
  return sessionCookie(NextResponse.redirect(authorizationUrl(config, challenge)), challenge);
}

function activeRow(who: Principal, challenge: string, phase: string) {
  return { ...who, nonce_hash: digest(challenge), phase };
}

async function consume(who: Principal, challenge: string, phase: "choose" | "exchange") {
  const { data, error } = await supabaseAdmin.from(TABLE).delete().match(activeRow(who, challenge, phase))
    .gt("expires_at", new Date().toISOString()).select("nonce_hash").maybeSingle();
  if (error) throw unavailable();
  if (!data) throw expired();
}

async function connect(who: Principal, challenge: string, phase: "choose" | "exchange", profile: SnapProfile, tokens: SnapTokens) {
  await withConnectionLock(who.account_id, async assertOwned => {
    const snapchatAccess = await assertPremium(who.account_id, who.actor_id);
    await assertOwned();
    await consume(who, challenge, phase);
    await saveProfile(who.account_id, profile, tokens, snapchatAccess);
  });
}

async function callback(req: Request, who: Principal, snapchatAccess: boolean) {
  const url = new URL(req.url);
  const config = configuredSnap(snapchatAccess, url.origin);
  const challenge = getCookie(req, COOKIE);
  const state = url.searchParams.get("state");
  if (url.searchParams.getAll("state").length !== 1 || url.searchParams.getAll("code").length > 1 ||
      !isNonce(challenge) || !isNonce(state) || !timingSafeEqual(Buffer.from(state), Buffer.from(challenge))) throw expired();

  // Atomic one-use transition before contacting Snap, including simultaneous callbacks.
  const { data, error } = await supabaseAdmin.from(TABLE).update({ phase: "exchange" })
    .match(activeRow(who, challenge, "authorize")).gt("expires_at", new Date().toISOString())
    .select("nonce_hash").maybeSingle();
  if (error) throw unavailable();
  if (!data) throw expired();
  const code = url.searchParams.get("code");
  if (!code || url.searchParams.has("error")) {
    await consume(who, challenge, "exchange");
    return finish(req, "cancelled");
  }
  const tokens = await exchangeToken(config, { code }, snapchatAccess);
  const profiles = await discoverProfiles(api(tokens.access, snapchatAccess), tokens.scopes);
  if (profiles.length === 1) {
    await connect(who, challenge, "exchange", profiles[0], tokens);
    return finish(req, "connected");
  }
  // Selection never overwrites a working integration before the operator chooses.
  const choice = nonce();
  const staged = await supabaseAdmin.from(TABLE).update({
    phase: "choose", pending_enc: encryptToken(JSON.stringify({ tokens, profiles } satisfies Pending)),
    nonce_hash: digest(choice), expires_at: expires(),
  }).match(activeRow(who, challenge, "exchange")).gt("expires_at", new Date().toISOString())
    .select("nonce_hash").maybeSingle();
  if (staged.error) throw unavailable();
  if (!staged.data) throw expired();
  return finish(req, "select_profile", choice);
}

async function pending(who: Principal, value: string | null) {
  if (!isNonce(value)) return null;
  const { data, error } = await supabaseAdmin.from(TABLE).select("pending_enc")
    .match(activeRow(who, value, "choose")).gt("expires_at", new Date().toISOString()).maybeSingle();
  if (error) throw unavailable();
  if (!data?.pending_enc) return null;
  return JSON.parse(decryptToken(data.pending_enc)) as Pending;
}

async function select(req: Request, who: Principal, snapchatAccess: boolean) {
  configuredSnap(snapchatAccess, new URL(req.url).origin);
  const choice = getCookie(req, COOKIE);
  if (!isNonce(choice)) throw expired();
  const profileId = asRecord(await req.json().catch(() => null)).profileId;
  if (!isSnapUuid(profileId)) throw new SnapError("snapchat_invalid_profile");
  const staged = await pending(who, choice);
  if (!staged) throw expired();
  const profile = staged.profiles.find(item => item.id === profileId);
  if (!profile) throw new SnapError("snapchat_invalid_profile", 403);
  await connect(who, choice, "choose", profile, staged.tokens);
  return sessionCookie(json({ ok: true, connected: true, configured: true, label: profile.label, url: profile.url }));
}

async function execute(req: Request, op: Operation) {
  if (op === "select-profile" || op === "disconnect") {
    const origin = req.headers.get("origin");
    if (origin !== new URL(req.url).origin) throw new SnapError("invalid_origin", 403);
  }
  const auth = await requireUser();
  if (auth.errorResponse) return auth.errorResponse;
  const who = { account_id: auth.activeUserId, actor_id: auth.authUserId };
  if (!who.account_id || !who.actor_id) throw new SnapError("auth_required", 401);
  if (op === "disconnect") {
    // Keep local cleanup for the owner after a downgrade, without letting a
    // delegated member detach the owner's private preview connection.
    if (!isChannelReleased("snapchat") && who.actor_id !== who.account_id) throw new SnapError("bubble_access_disabled", 403);
    await disconnectAccount(who.account_id);
    return sessionCookie(json({ ok: true, connected: false }));
  }
  const snapchatAccess = await assertPremium(who.account_id, who.actor_id);
  if (op === "status") {
    const state = await getSnapchatConnection(who.account_id, who.actor_id);
    const configured = state.configured && snapConfig()?.origin === new URL(req.url).origin;
    const staged = configured ? await pending(who, getCookie(req, COOKIE)) : null;
    const profiles = staged?.profiles.map(({ id, label, url }) => ({ id, label, url }));
    return json({ ok: true, ...state, configured, profiles });
  }
  const blocked = await enforceRateLimit({ name: "snapchat_" + op, identifier: who.actor_id, limit: 15, window: "1 m" });
  if (blocked) return blocked;
  if (op === "start") return start(req, who, snapchatAccess);
  if (op === "callback") return callback(req, who, snapchatAccess);
  return select(req, who, snapchatAccess);
}

export async function snapRoute(request: Request, op: Operation) {
  let response: Response;
  try {
    response = await execute(request, op);
  } catch (error) {
    const failure = error instanceof SnapError ? error : unavailable();
    response = op === "callback" && failure.code !== "bubble_access_disabled"
      ? finish(request, "error", "", failure.code)
      : json({ ok: false, code: failure.code, error: failure.code }, failure.status);
  }
  response.headers.set("Cache-Control", "private, no-store, max-age=0");
  response.headers.set("Referrer-Policy", "no-referrer");
  response.headers.set("Vary", "Cookie");
  return response;
}
