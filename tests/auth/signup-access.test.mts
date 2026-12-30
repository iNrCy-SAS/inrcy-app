import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { NextResponse } from "next/server.js";
import * as policy from "../../lib/signupImmediateAccessPolicy.ts";
import * as temporary from "../../lib/temporaryPasswordPolicy.ts";
import * as directSignupPolicy from "../../lib/directSignupPolicy.ts";
import * as navigation from "../../lib/basicNavigation.ts";
import * as checks from "../../lib/passwordPolicy.ts";
import * as diagnostics from "../../lib/verifiedPasswordWrite.ts";

const secret = "synthetic-test-secret-32-characters-only";
const USER = "11111111-1111-4111-8111-111111111111";
const WELCOME = "22222222-2222-4222-8222-222222222222";
function claims(): policy.SignupAccessClaims {
  return { v: 1, userId: USER, email: "synthetic@example.invalid", welcomeId: WELCOME,
    tokenHash: "synthetic-provider-token-hash-12345", language: "fr",
    issuedAt: Date.now(), expiresAt: Date.now() + 3_500_000 };
}
function user(c: policy.SignupAccessClaims) {
  return { id: c.userId, email: c.email, app_metadata: { inrcy_temporary_password: { version: 1,
    welcome_id: c.welcomeId, issued_at: new Date(c.issuedAt).toISOString(), expires_at: new Date(c.issuedAt + 30 * 86400000).toISOString() } } };
}
function compile<T>(path: string, modules: Record<string, unknown>): T {
  const source = ts.transpileModule(readFileSync(path, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  const record = { exports: {} };
  new Function("module", "exports", "require", source)(record, record.exports, (name: string) => {
    if (Object.hasOwn(modules, name)) return modules[name];
    assert.fail(`Non-isolated dependency ${name}`);
  });
  return record.exports as T;
}
test("access ticket protects credentials, binds their purpose, rejects tampering, expiry and overlong grants", () => {
  const c = claims(), ticket = policy.sealSignupAccess(c, secret);
  const legacy = { ...c, password: "Synthetic-Password-123!" };
  assert.deepEqual(policy.openSignupAccess(policy.sealSignupAccess(legacy, secret), secret), c);
  assert.equal(ticket.includes(c.tokenHash), false);
  assert.equal(ticket.includes(c.email), false);
  assert.deepEqual(policy.openSignupAccess(ticket, secret), c);
  assert.equal(policy.openSignupAccess(ticket, secret + "wrong"), null);
  const bytes = Buffer.from(ticket, "base64url"); bytes[35] ^= 1;
  assert.equal(policy.openSignupAccess(bytes.toString("base64url"), secret), null);
  assert.equal(policy.openSignupAccess(ticket, secret, c.expiresAt), null);
  assert.equal(policy.openSignupAccess(policy.sealSignupAccess({ ...c, expiresAt: c.issuedAt + 7200000 }, secret), secret), null);
  assert.equal(policy.signupAccessMatchesUser(c, user(c)), true);
  assert.equal(policy.signupAccessMatchesUser(c, { ...user(c), id: WELCOME }), false);
  assert.equal(policy.signupAccessMatchesUser(c, { ...user(c), app_metadata: {} }), false);
});

function fixture() {
  const c = claims(), ticket = policy.sealSignupAccess(c, secret);
  let freshUser = user(c);
  let currentUser: ReturnType<typeof user> | null = null;
  let otpCalls = 0;
  let consumed = false;
  const writes: Array<{ name: string; value: string; options: Record<string, unknown> }> = [];
  const modules = {
    "next/headers": { cookies: async () => ({
      set: (name: string, value: string, options: Record<string, unknown>) => { writes.push({ name, value, options }); } }) },
    "next/server": { NextResponse },
    "@/lib/passwordPolicy": checks,
    "@/lib/verifiedPasswordWrite": diagnostics,
    "@/lib/supabaseServer": { createSupabaseServer: async () => ({ auth: {
      getUser: async () => ({ data: { user: currentUser }, error: null }),
      getClaims: async () => ({ data: { claims: { sub: c.userId, email: c.email, session_id: "otp-session",
        app_metadata: freshUser.app_metadata, aal: "aal1", amr: [{ method: "otp", timestamp: Math.floor(Date.now() / 1000) }] } } }),
      verifyOtp: async (value: unknown) => { assert.deepEqual(value, { type: "email", token_hash: c.tokenHash }); otpCalls++;
        if (consumed) return { error: new Error("already used"), data: {} }; consumed = true; currentUser = freshUser;
        return { error: null, data: { user: freshUser, session: { access_token: "synthetic-session-never-returned" } } };
      },
    } }) },
    "@/lib/supabaseAdmin": { supabaseAdmin: { auth: { admin: { getUserById: async (id: string) => { assert.equal(id, c.userId); return { data: { user: freshUser }, error: null }; } } } } },
    "@/lib/rateLimit": { getClientIp: () => "synthetic", enforceRateLimit: async () => null },
    "@/lib/signupImmediateAccessPolicy": policy,
    "@/lib/signupImmediateAccessServer": { signupAccessSecret: () => secret },
    "@/lib/multicompte/constants": { ACTIVE_INRCY_ACCOUNT_COOKIE: "active_account" },
    "@/lib/temporaryPasswordPolicy": temporary,
    "@/lib/directSignupPolicy": directSignupPolicy,
    "@/lib/basicNavigation": navigation,
  };
  const route = compile<{ POST: (r: Request) => Promise<NextResponse> }>("app/api/auth/signup-access/route.ts", modules);
  const passwordRoute = compile<{ GET: (r: Request) => Promise<NextResponse> }>("app/api/auth/signup-access/password/route.ts", modules);
  const request = (origin = "https://inrcy.com", rawTicket = ticket) => new Request("https://app.inrcy.com/api/auth/signup-access", {
    method: "POST", headers: { origin, "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ ticket: rawTicket }),
  });
  return { c, ticket, route, passwordRoute, request, writes, otpCalls: () => otpCalls,
    setFreshUser: (v: ReturnType<typeof user>) => { freshUser = v; }, setCurrentUser: (v: ReturnType<typeof user> | null) => { currentUser = v; } };
}
test("signup OTP can be used once but the session proof survives a reload without a credential cookie", async () => {
  const f = fixture(); const result = await f.route.POST(f.request());
  assert.equal(result.status, 303);
  assert.equal(result.headers.get("location"), "https://app.inrcy.com/dashboard?lang=fr");
  assert.match(result.headers.get("cache-control")!, /no-store/);
  assert.equal(result.headers.get("referrer-policy"), "no-referrer");
  assert.equal(f.otpCalls(), 1);
  assert.deepEqual(f.writes, []);
  assert.equal(result.headers.get("set-cookie")?.includes(f.ticket), false);
  for (let reload = 0; reload < 2; reload++) {
    const response = await f.passwordRoute.GET(new Request("https://app.inrcy.com/api/auth/signup-access/password"));
    assert.deepEqual(await response.json(), { required: true, canChange: true });
    assert.match(response.headers.get("cache-control")!, /no-store/);
  }
  assert.equal((await f.route.POST(f.request())).status, 400, "provider OTP cannot replay");
});
test("direct signup ticket opens discovery dashboard after authentication", async () => {
  const f = fixture();
  const fresh = user(f.c);
  const metadata = { ...fresh.app_metadata, [directSignupPolicy.DIRECT_SIGNUP_METADATA_KEY]: { version: 1, entry: "basique", created_at: "2026-11-19T12:00:00.000Z" } };
  f.setFreshUser({ ...fresh, app_metadata: metadata });
  const result = await f.route.POST(f.request());
  assert.equal(result.status, 303);
  assert.equal(result.headers.get("location"), "https://app.inrcy.com/dashboard?lang=fr");
});
test("an unexpired ticket issued before the rollout still signs in without exposing the old credential", async () => {
  const f = fixture();
  const legacy = { ...f.c, password: "Earlier-Password-123!" };
  const ticket = policy.sealSignupAccess(legacy, secret);
  const response = await f.route.POST(f.request("https://inrcy.com", ticket));
  assert.equal(response.status, 303);
  assert.equal(f.otpCalls(), 1);
  assert.equal(response.headers.get("location"), "https://app.inrcy.com/dashboard?lang=fr");
  assert.equal(response.headers.get("set-cookie")?.includes(ticket), false);
  assert.deepEqual(f.writes, []);
  const status = await f.passwordRoute.GET(new Request("https://app.inrcy.com/api/auth/signup-access/password"));
  assert.deepEqual(await status.json(), { required: true, canChange: true });
});
test("untrusted or absent origins and forged tickets cannot reach OTP verification", async () => {
  for (const origin of ["https://evil.invalid", "null", ""]) {
    const f = fixture(); assert.equal((await f.route.POST(f.request(origin))).status, 403); assert.equal(f.otpCalls(), 0);
  }
  const f = fixture(); assert.equal((await f.route.POST(f.request("https://inrcy.com", "invalid"))).status, 400); assert.equal(f.otpCalls(), 0);
});

test("an expired Basic receipt keeps a contextual login link without changing OTP eligibility or normal receipts", async () => {
  for (const entry of ["basique", "other", ""] as const) {
    const f = fixture(), request = f.request("https://inrcy.com", "expired");
    const url = new URL(request.url); if (entry) url.searchParams.set("entry", entry);
    const response = await f.route.POST(new Request(url, request));
    assert.equal(response.status, 400); assert.equal(f.otpCalls(), 0); assert.equal(f.writes.length, 0);
    const body = await response.text();
    assert.ok(body.includes(`href="/login${entry === "basique" ? "?entry=basique" : ""}"`));
    assert.equal(body.includes(f.c.tokenHash), false);
  }
});
test("changed password, expired metadata or an already connected different account never get replaced", async () => {
  for (const type of ["changed", "expired", "other"] as const) {
    const f = fixture();
    if (type === "changed") f.setFreshUser({ ...user(f.c), app_metadata: {} } as ReturnType<typeof user>);
    if (type === "expired") { const u = user(f.c); u.app_metadata.inrcy_temporary_password.expires_at = new Date(0).toISOString(); f.setFreshUser(u); }
    if (type === "other") f.setCurrentUser(user({ ...f.c, userId: WELCOME }));
    assert.ok((await f.route.POST(f.request())).status >= 400); assert.equal(f.otpCalls(), 0); assert.equal(f.writes.length, 0);
  }
});
test("password endpoint does not disclose to another user, an anonymous caller or a cross-site request", async () => {
  const f = fixture();
  assert.equal((await f.passwordRoute.GET(new Request("https://app.inrcy.com/api/auth/signup-access/password"))).status, 401);
  f.setCurrentUser(user({ ...f.c, userId: WELCOME }));
  const response = await f.passwordRoute.GET(new Request("https://app.inrcy.com/api/auth/signup-access/password"));
  assert.deepEqual(await response.json(), { required: true, code: "reauth_required" });
  assert.equal((await f.passwordRoute.GET(new Request("https://app.inrcy.com/api/auth/signup-access/password", { headers: { origin: "https://inrcy.com" } }))).status, 403);
});

const NEW_PASSWORD = "Another-Password-123!";
const endpoint = "https://app.inrcy.com/api/auth/signup-access/password";

function welcomeFixture(options: {
  claims?: Record<string, unknown>;
  authError?: boolean;
  claimsError?: boolean;
  permanent?: boolean;
  mfa?: boolean;
  limited?: boolean;
  rejected?: Record<string, unknown>;
  fresh?: "cleared" | "changed" | "other" | "error";
  clearFailed?: boolean;
  refreshFailed?: boolean;
  expired?: boolean;
} = {}) {
  const c = claims();
  c.issuedAt -= 86_400_000;
  const actor = user(c);
  if (options.expired) actor.app_metadata.inrcy_temporary_password.expires_at = new Date(Date.now() - 1000).toISOString();
  const current = {
    ...actor, app_metadata: options.permanent ? {} : actor.app_metadata,
    factors: options.mfa ? [{ status: "verified" }] : [],
  };
  const now = Math.floor(Date.now() / 1000);
  const claimsForSession = {
    session_id: "current-session", sub: USER, email: c.email, aal: "aal1", app_metadata: actor.app_metadata,
    iat: now, amr: [{ method: "password", timestamp: now - 60 }], ...options.claims,
  };
  const calls: string[] = [];
  const auth = {
    getUser: async () => ({ data: { user: options.authError ? null : current }, error: options.authError }),
    getClaims: async () => ({ data: { claims: claimsForSession }, error: options.claimsError }),
    updateUser: async (attributes: unknown) => {
      calls.push("update");
      assert.deepEqual(attributes, { password: NEW_PASSWORD });
      return { data: { user: current }, error: options.rejected };
    },
    refreshSession: async () => {
      calls.push("refresh");
      return { data: { session: options.refreshFailed ? null : { user: { id: USER } } }, error: options.refreshFailed };
    },
  };
  const admin = {
    getUserById: async (id: string) => {
      calls.push("confirm"); assert.equal(id, USER);
      const fresh = user(c);
      if (options.fresh === "changed") fresh.app_metadata.inrcy_temporary_password.welcome_id = "other-welcome";
      if (options.fresh === "other") fresh.id = WELCOME;
      return { data: { user: options.fresh === "cleared" ? { ...fresh, app_metadata: {} } : fresh }, error: options.fresh === "error" };
    },
    updateUserById: async (id: string, patch: unknown) => {
      calls.push("clear"); assert.equal(id, USER);
      assert.deepEqual(patch, { app_metadata: { inrcy_temporary_password: null } });
      return { data: { user: { id: USER, app_metadata: {} } }, error: options.clearFailed };
    },
  };
  const route = compile<{ GET: (r: Request) => Promise<Response>; POST: (r: Request) => Promise<Response> }>(
    "app/api/auth/signup-access/password/route.ts", {
      "next/server": { NextResponse },
      "@/lib/supabaseServer": { createSupabaseServer: async () => ({ auth }) },
      "@/lib/supabaseAdmin": { supabaseAdmin: { auth: { admin } } },
      "@/lib/temporaryPasswordPolicy": temporary,
      "@/lib/passwordPolicy": checks,
      "@/lib/verifiedPasswordWrite": diagnostics,
      "@/lib/rateLimit": { getClientIp: () => "synthetic", enforceRateLimit: async (config: unknown) => {
        assert.deepEqual(config, { name: "change_password", identifier: USER + ":synthetic", limit: 5, window: "10 m", failClosed: true });
        return options.limited ? NextResponse.json({ code: "limited" }, { status: 429 }) : null;
      } },
    });
  const post = (body: unknown = { password: NEW_PASSWORD, welcomeId: WELCOME }, origin = "https://app.inrcy.com") => route.POST(new Request(endpoint, {
    method: "POST", headers: { ...(origin ? { origin } : {}), "content-type": "application/json" }, body: JSON.stringify(body),
  }));
  return { calls, post, get: () => route.GET(new Request(endpoint)) };
}

test("a recent manual login or signup OTP authorizes precisely one account, with no password handoff", async () => {
  for (const method of ["password", "otp", "magiclink"]) {
    const f = welcomeFixture({ claims: { amr: [{ method, timestamp: Math.floor(Date.now() / 1000) - 5 }] } });
    assert.deepEqual(await (await f.get()).json(), { required: true, canChange: true });
    const result = await f.post({ welcomeId: WELCOME, password: NEW_PASSWORD, userId: "another-user", email: "someone@example.invalid" });
    assert.deepEqual(await result.json(), { ok: true, requires_login: false });
    assert.match(result.headers.get("cache-control")!, /no-store/);
    assert.deepEqual(f.calls, ["update", "confirm", "clear", "refresh"]);
  }
  const triggered = welcomeFixture({ fresh: "cleared", refreshFailed: true });
  assert.deepEqual(await (await triggered.post()).json(), { ok: true, requires_login: true });
  assert.deepEqual(triggered.calls, ["update", "confirm", "refresh"]);
});

test("only a recent, verified, timestamped proof for the same temporary account and session is accepted", async () => {
  const now = Math.floor(Date.now() / 1000);
  for (const options of [
    { expired: true }, { claimsError: true },
    ...[{ session_id: "" }, { sub: WELCOME }, { email: "wrong@example.invalid" }, { app_metadata: {} },
      { app_metadata: user({ ...claims(), welcomeId: USER }).app_metadata },
      { amr: ["password"] }, { amr: null }, { amr: [{ method: "password" }] },
      { amr: [{ method: "token_refresh", timestamp: now }] },
      { amr: [{ method: "password", timestamp: now - 900 }, { method: "token_refresh", timestamp: now }] },
      { amr: [{ method: "otp", timestamp: now + 600 }] },
      { amr: [{ method: "oauth", timestamp: now }] },
    ].map(claims => ({ claims })),
  ]) {
    const f = welcomeFixture(options);
    assert.deepEqual(await (await f.get()).json(), { required: true, code: "reauth_required" });
    assert.equal((await f.post()).status, 403);
    assert.deepEqual(f.calls, []);
  }
  const mfa = welcomeFixture({ mfa: true });
  assert.equal((await (await mfa.post()).json()).code, "mfa_required");
  assert.deepEqual(mfa.calls, []);
  const verified = welcomeFixture({ mfa: true, claims: { aal: "aal2" } });
  assert.equal((await verified.post()).status, 200);
});

test("permanent, unauthenticated, stale tabs, weak passwords, missing or foreign origins and limits never write", async () => {
  const normal = welcomeFixture({ permanent: true });
  assert.deepEqual(await (await normal.get()).json(), { required: false });
  assert.equal((await normal.post()).status, 409);
  const unauthenticated = welcomeFixture({ authError: true });
  assert.equal((await unauthenticated.post()).status, 401);
  const limited = welcomeFixture({ limited: true });
  assert.equal((await limited.post()).status, 429);
  const f = welcomeFixture();
  assert.equal((await f.post(null)).status, 409);
  assert.equal((await f.post({ welcomeId: USER, password: NEW_PASSWORD })).status, 409);
  assert.equal((await f.post({ welcomeId: WELCOME, password: "Weak1" })).status, 400);
  assert.equal((await f.post({ welcomeId: WELCOME, password: NEW_PASSWORD.repeat(10) })).status, 400);
  assert.equal((await f.post(undefined, "https://unrelated.invalid")).status, 403);
  assert.equal((await f.post(undefined, "")).status, 403);
  for (const scenario of [f, normal, unauthenticated, limited]) assert.deepEqual(scenario.calls, []);
});

test("Auth rejections never lead to a privileged password write, marker removal, or a credential in the response", async () => {
  for (const [rejected, expected] of [
    [{ code: "same_password" }, "same_password"],
    [{ code: "weak_password", reasons: ["pwned"] }, "password_compromised"],
    [{ code: "weak_password" }, "password_rejected"],
    [{ code: "reauthentication_needed" }, "reauth_required"],
    [{ code: "current_password_required" }, "reauth_required"],
    [{ code: "insufficient_aal" }, "mfa_required"],
    [{ code: "unknown" }, "password_update_failed"],
  ] as const) {
    const f = welcomeFixture({ rejected: { ...rejected, message: NEW_PASSWORD } });
    const result = await f.post();
    assert.equal(result.ok, false);
    assert.deepEqual(await result.json(), { code: expected });
    assert.deepEqual(f.calls, ["update"]);
  }
});

test("a different or unverified welcome must not be cleared and unsuccessful cleanup is never reported as success", async () => {
  for (const fresh of ["other", "changed", "error"] as const) {
    const f = welcomeFixture({ fresh });
    assert.equal((await f.post()).ok, false);
    assert.deepEqual(f.calls, ["update", "confirm"]);
  }
  const failed = welcomeFixture({ clearFailed: true });
  assert.deepEqual(await (await failed.post()).json(), { code: "reauth_required" });
  assert.deepEqual(failed.calls, ["update", "confirm", "clear"]);
});
