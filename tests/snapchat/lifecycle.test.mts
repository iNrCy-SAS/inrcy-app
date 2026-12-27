import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";
import { tokenRefreshLockFixture } from "../helpers/tokenRefreshLockFixture.mts";

type Row = Record<string, unknown>;
type Routes = typeof import("../../lib/snapchat/routes.ts");
type Provider = typeof import("../../lib/snapchat/index.ts");
type Connection = typeof import("../../lib/snapchat/connection.ts");
const origin = "https://app.example.test";
const prefix = origin + "/api/integrations/snapchat/";
const own = "fedcb098-7654-4dc9-a758-000000000001";
const managed = "fedcb098-7654-4dc9-a758-000000000002";
const media = "fedcb098-7654-4dc9-a758-000000000003";
const config = {
  NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED: "true",
  SNAPCHAT_CLIENT_ID: "fixture-client", SNAPCHAT_CLIENT_SECRET: "fixture-secret",
  SNAPCHAT_REDIRECT_URI: prefix + "callback", INRCY_CREDENTIALS_SECRET: Buffer.alloc(32, 3).toString("base64"),
  SNAPCHAT_ORGANIZATION_DISCOVERY: "false",
};

// Small PostgREST fixture exercising the handlers' real account, phase and expiry predicates.
function database() {
  const tables = new Map<string, Row[]>();
  const rows = (name: string) => {
    if (!tables.has(name)) tables.set(name, []);
    return tables.get(name)!;
  };
  return {
    rows,
    from(name: string) {
      const match: ((row: Row) => boolean)[] = [];
      let remove = false, change: Row | null = null;
      const run = (single = false) => {
        const table = rows(name);
        const selected = table.filter(row => match.every(check => check(row)));
        for (const row of selected) {
          if (change) Object.assign(row, change);
          if (remove) table.splice(table.indexOf(row), 1);
        }
        return { data: single ? selected[0] || null : selected, error: null };
      };
      const query = {
        eq(key: string, value: unknown) { match.push(row => row[key] === value); return query; },
        gt(key: string, value: string) { match.push(row => String(row[key]) > value); return query; },
        lt(key: string, value: string) { match.push(row => String(row[key]) < value); return query; },
        match(fields: Row) { for (const [k,v] of Object.entries(fields)) query.eq(k,v); return query; },
        select() { return query; },
        update(fields: Row) { change = fields; return query; },
        delete() { remove = true; return query; },
        async upsert(fields: Row, { onConflict }: { onConflict: string }) {
          const table = rows(name);
          const old = table.find(row => onConflict.split(",").every(key => row[key] === fields[key]));
          if (old) Object.assign(old, fields);
          else table.push({ id: String(table.length + 1), ...fields });
          return { error: null };
        },
        async maybeSingle() { return run(true); },
        then(done: (result: ReturnType<typeof run>) => void) { done(run()); },
      };
      return query;
    },
  };
}

function fixture(t: TestContext) {
  const db = database();
  const old = new Map(Object.keys(config).map(key => [key, process.env[key]]));
  Object.assign(process.env, config);
  t.after(() => {
    for (const [key, value] of old) {
      if (value == null) delete process.env[key]; else process.env[key] = value;
    }
  });
  const actor = { activeUserId: "account-a", authUserId: "user-a", errorResponse: null,
    premium: true, admin: false, enabled: true, multi: false, loseAccess: false, lostReceipt: false,
    spotlight: "SUBMITTED", storyError: "", revoked: false };
  const calls: string[] = [];
  const receipts = new Map<string, Row>();
  const load = runtimeModules({
    "@/lib/supabaseAdmin": { supabaseAdmin: db },
    "@/lib/requireUser": { requireUser: async () => actor },
    "@/lib/rateLimit": { enforceRateLimit: async () => null },
    "@/lib/statsCache": { clearAllToolCaches: async () => {} },
    "@/lib/premiumSocialAccess": {
      hasSnapchatAccess: async (accountId: string, actorId?: string) =>
        (actor.admin && accountId === "account-a" && (actorId === undefined || actorId === accountId)) ||
        (actor.premium && process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED === "true"),
    },
    "@/lib/appBubbleAccessServer": { isAppBubbleEnabledForUser: async (_db: unknown, _account: string, _key: string, access: boolean) => actor.enabled && access },
    "@/lib/integrationTokenRefreshLock": tokenRefreshLockFixture,
    "@/lib/executionIdempotency": {
      async acquireExecutionIdempotencyLock({ idempotencyKey: key }: { idempotencyKey: string }) {
        return receipts.has(key)
          ? { state: "completed", lock: { id: key, result: receipts.get(key) } }
          : { state: "acquired", lock: { id: key } };
      },
      async failExecutionIdempotencyLock({ lockId }: { lockId: string }) { receipts.delete(lockId); },
      async completeExecutionIdempotencyLockOrThrow({ lockId, result }: { lockId: string; result: Row }) {
        receipts.set(lockId, result);
      },
    },
    "./media": { prepareSnapMedia: async () => Buffer.from("photo-or-video") },
  });
  const { snapRoute } = load<Routes>("lib/snapchat/routes.ts");
  const provider = load<Provider>("lib/snapchat/index.ts");
  const connection = load<Connection>("lib/snapchat/connection.ts");
  const crypto = load<typeof import("../../lib/oauthCrypto.ts")>("lib/oauthCrypto.ts");
  t.mock.method(globalThis, "fetch", async (input: URL, init: RequestInit) => {
    const path = input.pathname;
    calls.push(init.method + " " + path);
    assert.equal(init.redirect, "error");
    const ok = (fields: Row = {}) => Response.json({ request_status: "SUCCESS", ...fields });
    if (path === "/login/oauth2/access_token" && init.body instanceof URLSearchParams) {
      assert.equal(input.origin, "https://accounts.snapchat.com");
      const refreshed = init.body.get("grant_type") === "refresh_token";
      if (refreshed && actor.revoked) return Response.json({ error: "invalid_grant" }, { status: 400 });
      if (refreshed) assert.equal(init.body.get("refresh_token"), "refresh-value");
      else assert.equal(init.body.get("redirect_uri"), prefix + "callback");
      return Response.json({ access_token: refreshed ? "access-2" : "access-1", refresh_token: "refresh-value",
        expires_in: 3600, scope: "snapchat-profile-api" });
    }
    assert.equal(input.origin, "https://businessapi.snapchat.com");
    assert.match(new Headers(init.headers).get("Authorization")!, /^Bearer access-[12]$/);
    if (path.endsWith("my_profile"))
      return ok({ public_profile: { id: own, snap_user_name: "owner", organization_id: actor.multi ? own : undefined } });
    if (path.includes("/organizations/")) return ok({ public_profiles: [
      { sub_request_status: "SUCCESS", public_profile: { id: managed, snap_user_name: "shop", display_name: "The Shop" } },
    ] });
    if (path.endsWith("/media")) {
      const upload = "/us" + path + "/" + media + "/multipart-upload";
      return ok({ media_id: media, add_path: upload, finalize_path: upload });
    }
    if (path.endsWith("/multipart-upload")) {
      if (actor.loseAccess && init.body instanceof FormData && init.body.get("action") === "FINALIZE") actor.premium = false;
      return ok();
    }
    if (path.endsWith("/stories")) {
      if (actor.lostReceipt) throw new Error("transport failed");
      if (actor.storyError) return Response.json({ request_status: "ERROR", error_code: actor.storyError }, { status: 400 });
      return ok({ request_id: media });
    }
    if (path.endsWith("/spotlights")) return ok({ spotlight_id: "s123" });
    if (path.endsWith("/spotlights/s123") && init.method === "DELETE") return ok();
    if (path.endsWith("/spotlights/s123") && init.method === "GET") return ok({ spotlights: [
      { sub_request_status: "SUCCESS", spotlight: { id: "s123", profile_id: own, status: actor.spotlight } },
    ] });
    throw new Error("Unexpected service call");
  });

  async function route(op: Parameters<Routes["snapRoute"]>[1], cookie = "", body?: Row, query = "", from = origin) {
    return snapRoute(new Request(prefix + op + query, {
      method: ["select-profile", "disconnect"].includes(op) ? "POST" : "GET",
      headers: { cookie, origin: from }, body: body && JSON.stringify(body),
    }), op);
  }
  async function begin() {
    const start = await route("start");
    assert.equal(start.status, 307);
    const url = new URL(start.headers.get("location")!);
    assert.equal(url.origin, "https://accounts.snapchat.com");
    assert.equal(url.searchParams.get("scope"), "snapchat-profile-api");
    const cookie = start.headers.get("set-cookie")!.split(";")[0];
    const query = "?code=fixture&state=" + url.searchParams.get("state");
    return { cookie, query, callback: () => route("callback", cookie, undefined, query) };
  }
  const authorize = async () => (await begin()).callback();
  const post = { accountId: "account-a", text: "Bonjour", mediaKind: "image" as const,
    mediaUrls: ["https://media.example.test/photo.jpg"], idempotencyKey: "post-a" };
  return { actor, db, calls, route, begin, authorize, provider, connection, crypto, post };
}

test("the verified owner can authorize, refresh, publish and moderate before the public rollout", async t => {
  const { actor, authorize, provider, post, route, db, calls, connection } = fixture(t);
  delete process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED;
  actor.admin = true;
  actor.premium = false;
  actor.authUserId = actor.activeUserId;
  assert.match((await authorize()).headers.get("location")!, /snapchat=connected/);
  assert.equal((await (await route("status")).json()).connected, true);
  db.rows("integrations")[0].expires_at = new Date(0).toISOString();
  assert.equal((await provider.publishSnapchat(post)).status, "published");
  assert.equal(calls.filter(path => path.endsWith("/access_token")).length, 2);
  const spotlight = await provider.publishSnapchat({ ...post, format: "spotlight", mediaKind: "video", idempotencyKey: "admin-spotlight" });
  assert.equal(spotlight.status, "processing");
  await provider.getSnapchatPostStatus(post.accountId, spotlight.externalId);
  await provider.deleteSnapchatPost(post.accountId, spotlight.externalId);
  const previous = calls.length;
  actor.authUserId = "delegated-user";
  assert.equal((await route("status")).status, 403);
  assert.equal((await route("start")).status, 403);
  assert.equal((await route("disconnect")).status, 403);
  assert.equal(db.rows("integrations").length, 1);
  assert.equal((await connection.getSnapchatConnection(post.accountId, actor.authUserId)).connected, false);
  actor.authUserId = "account-a";
  actor.activeUserId = "other-account";
  assert.equal((await route("start")).status, 403);
  actor.admin = false;
  await assert.rejects(provider.publishSnapchat(post), /bubble_access_disabled/);
  assert.equal(calls.length, previous);
});

test("a paused release blocks an ordinary Premium owner and in-flight OAuth before any provider call", async t => {
  const { authorize, begin, actor, route, calls, db, connection, provider, post } = fixture(t);
  actor.authUserId = actor.activeUserId;
  await authorize();
  const pending = await begin();
  const initialCalls = calls.length;
  for (const flag of [undefined, "false", "TRUE", "1"]) {
    if (flag == null) delete process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED;
    else process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED = flag;
    for (const response of [await route("start"), await pending.callback(), await route("status"), await route("select-profile")]) {
      assert.equal(response.status, 403);
      assert.equal(response.headers.get("location"), null);
      assert.equal((await response.json()).code, "bubble_access_disabled");
    }
    assert.deepEqual(await connection.getSnapchatConnection(post.accountId), { connected: false, configured: false });
    await assert.rejects(provider.publishSnapchat(post), /bubble_access_disabled/);
    await assert.rejects(provider.getSnapchatPostStatus(post.accountId, "old"), /bubble_access_disabled/);
    await assert.rejects(provider.getSnapchatStats(post.accountId, "old"), /bubble_access_disabled/);
    await assert.rejects(provider.deleteSnapchatPost(post.accountId, "old"), /bubble_access_disabled/);
  }
  assert.equal(db.rows("integrations").length, 1);
  assert.equal((await route("disconnect")).status, 200);
  assert.equal(db.rows("integrations").length, 0);
  assert.equal(calls.length, initialCalls);
});

test("no OAuth, upload or publishing without credentials, Premium and Bubble Access", async t => {
  const { actor, route, provider, calls, post } = fixture(t);
  actor.premium = false;
  assert.equal((await route("start")).status, 403);
  await assert.rejects(provider.publishSnapchat(post), /premium_required/);
  actor.premium = true;
  actor.enabled = false;
  assert.equal((await route("start")).status, 403);
  await assert.rejects(provider.publishSnapchat(post), /bubble_access/);
  actor.enabled = true;
  delete process.env.SNAPCHAT_CLIENT_SECRET;
  assert.equal((await route("start")).status, 503);
  await assert.rejects(provider.publishSnapchat(post), /not_configured/);
  assert.deepEqual(calls, []);
});

test("OAuth session is actor, account, cookie and time-bound", async t => {
  const { actor, db, route, begin, calls } = fixture(t);
  const started = await begin();
  actor.activeUserId = "other";
  assert.match((await started.callback()).headers.get("location")!, /snapchat=error/);
  actor.activeUserId = "account-a";
  actor.authUserId = "other-user";
  assert.match((await started.callback()).headers.get("location")!, /snapchat=error/);
  actor.authUserId = "user-a";
  assert.match((await route("callback", started.cookie, undefined, started.query + "a")).headers.get("location")!, /snapchat=error/);
  db.rows("snapchat_oauth_sessions")[0].expires_at = new Date(0).toISOString();
  assert.match((await started.callback()).headers.get("location")!, /snapchat=error/);
  assert.deepEqual(calls, []);
});

test("multiple profiles require an explicit choice without exposing or storing plaintext tokens", async t => {
  const { actor, db, begin, calls, route, crypto } = fixture(t);
  actor.multi = true;
  const started = await begin();
  const response = await started.callback();
  const choice = response.headers.get("set-cookie")!.split(";")[0];
  assert.match(response.headers.get("location")!, /snapchat=select_profile/);
  assert.match((await started.callback()).headers.get("location")!, /snapchat=error/);
  assert.equal(calls.filter(s => s.endsWith("/access_token")).length, 1);
  assert.equal(db.rows("integrations").length, 0);
  assert.doesNotMatch(JSON.stringify(db.rows("snapchat_oauth_sessions")), /access-1|refresh-value/);
  const status = await (await route("status", choice)).json();
  assert.equal(status.profiles.length, 2);
  assert.doesNotMatch(JSON.stringify(status), /access-1|refresh-value/);
  assert.equal((await route("select-profile", choice, { profileId: media })).status, 403);
  assert.equal((await route("select-profile", choice, { profileId: managed }, "", "https://other.invalid")).status, 403);
  const selected = await route("select-profile", choice, { profileId: managed });
  assert.equal((await selected.json()).label, "The Shop");
  assert.equal((await route("select-profile", choice, { profileId: own })).status, 409);
  assert.equal(db.rows("snapchat_oauth_sessions").length, 0);
  const row = db.rows("integrations")[0];
  assert.equal(row.resource_id, managed);
  assert.equal(crypto.decryptToken(String(row.access_token_enc)), "access-1");
  assert.doesNotMatch(JSON.stringify(row), /access-1|refresh-value/);
});

test("renewal saves the rotated token, local disconnect still works after a downgrade", async t => {
  const { actor, db, authorize, connection, crypto, route } = fixture(t);
  assert.match((await authorize()).headers.get("location")!, /snapchat=connected/);
  const row = db.rows("integrations")[0];
  row.expires_at = new Date(0).toISOString();
  await connection.getSession("account-a");
  assert.equal(crypto.decryptToken(String(row.access_token_enc)), "access-2");
  actor.premium = false;
  assert.equal((await route("disconnect", "", undefined, "", "https://other.invalid")).status, 403);
  assert.equal((await route("disconnect")).status, 200);
  assert.equal(db.rows("integrations").length, 0);
});

test("recheck entitlement after media upload and before publication", async t => {
  const { actor, authorize, calls, provider, post } = fixture(t);
  await authorize();
  actor.loseAccess = true;
  await assert.rejects(provider.publishSnapchat(post), /premium_required/);
  assert.equal(calls.filter(path => path.endsWith("/stories")).length, 0);
});

test("no duplicate Story on replay and no false analytics or deletion from a Story receipt", async t => {
  const { authorize, calls, provider, post } = fixture(t);
  await authorize();
  const result = await provider.publishSnapchat(post);
  assert.deepEqual(await provider.publishSnapchat(post), result);
  await assert.rejects(provider.publishSnapchat({ ...post, text: "changed" }), /request_changed/);
  assert.equal(calls.filter(path => path.endsWith("/stories")).length, 1);
  assert.equal(calls.filter(path => path.endsWith("/media")).length, 1);
  assert.deepEqual(await provider.getSnapchatStats(post.accountId, result.externalId), {});
  await assert.rejects(provider.deleteSnapchatPost(post.accountId, result.externalId), /story_delete_unsupported/);
  assert.ok(calls.every(path => !path.startsWith("DELETE ")));
});

test("a lost response never retries the same external post", async t => {
  const { actor, authorize, calls, provider, post } = fixture(t);
  await authorize();
  actor.lostReceipt = true;
  await assert.rejects(provider.publishSnapchat(post), /unconfirmed/);
  actor.lostReceipt = false;
  await assert.rejects(provider.publishSnapchat(post), /unconfirmed/);
  assert.equal(calls.filter(path => path.endsWith("/stories")).length, 1);
});

test("Spotlight deletion targets only the post on the connected profile", async t => {
  const { authorize, calls, provider, post } = fixture(t);
  await authorize();
  const result = await provider.publishSnapchat({ ...post, format: "spotlight", mediaKind: "video" });
  await assert.rejects(provider.deleteSnapchatPost(post.accountId, result.externalId.replace(own, managed)), /invalid_reference/);
  await provider.deleteSnapchatPost(post.accountId, result.externalId);
  assert.deepEqual(calls.filter(c => c.startsWith("DELETE ")), ["DELETE /v1/public_profiles/" + own + "/spotlights/s123"]);
});

test("replaying an old callback cannot clear the current browser session or consume a duplicate parameter", async t => {
  const { begin, route, calls } = fixture(t);
  const old = await begin();
  const current = await begin();
  for (const query of [old.query, current.query + "&state=extra", current.query + "&code=extra"]) {
    const invalid = await route("callback", current.cookie, undefined, query);
    assert.equal(invalid.headers.has("set-cookie"), false);
    assert.match(invalid.headers.get("location")!, /snapchat_session_expired/);
  }
  assert.equal(calls.length, 0);
  assert.match((await current.callback()).headers.get("location")!, /snapchat=connected/);
});

test("a revoked refresh marks this connection for renewal before any media upload", async t => {
  const { actor, db, authorize, connection, calls, post, provider } = fixture(t);
  await authorize();
  db.rows("integrations")[0].expires_at = new Date(0).toISOString();
  actor.revoked = true;
  await assert.rejects(provider.publishSnapchat(post), /snapchat_reconnect/);
  const connected = await connection.getSnapchatConnection(post.accountId);
  assert.equal(connected.connected, false);
  assert.equal(connected.needsReconnect, true);
  assert.ok(calls.every(path => !path.endsWith("/media")));
});

test("Snap explicit rejections allow a corrected post, an in-progress duplicate never authorises another", async t => {
  const { authorize, actor, provider, post, calls } = fixture(t);
  await authorize();
  actor.storyError = "VALIDATION_ERROR_LINK_NOT_ACCEPTED";
  await assert.rejects(provider.publishSnapchat({ ...post, link: "https://example.test/old" }), /snapchat_invalid_link/);
  actor.storyError = "";
  assert.equal((await provider.publishSnapchat({ ...post, link: "https://example.test/new" })).status, "published");
  actor.storyError = "MEDIA_POSTING_ALREADY_IN_PROGRESS";
  const duplicate = { ...post, idempotencyKey: "post-b" };
  await assert.rejects(provider.publishSnapchat(duplicate), /publication_unconfirmed/);
  actor.storyError = "";
  await assert.rejects(provider.publishSnapchat(duplicate), /publication_unconfirmed/);
  assert.equal(calls.filter(path => path.endsWith("/stories")).length, 3);
});

test("Spotlight starts in moderation, replays its receipt and checks only the matching profile", async t => {
  const { authorize, actor, provider, post, calls } = fixture(t);
  await authorize();
  const submission = { ...post, format: "spotlight" as const, mediaKind: "video" as const };
  const result = await provider.publishSnapchat(submission);
  assert.equal(result.status, "processing");
  assert.deepEqual(await provider.publishSnapchat(submission), result);
  await assert.rejects(provider.getSnapchatPostStatus(post.accountId, result.externalId.replace(own, managed)), /invalid_reference/);
  for (const [status, expected] of [["SUBMITTED","processing"], ["UNRECOGNIZED","processing"], ["LIVE","published"], ["REJECTED","failed"]]) {
    actor.spotlight = status;
    assert.equal(await provider.getSnapchatPostStatus(post.accountId, result.externalId), expected);
  }
  assert.equal(calls.filter(path => path.endsWith("/spotlights")).length, 1);
  assert.equal(calls.filter(path => path === "GET /v1/public_profiles/" + own + "/spotlights/s123").length, 4);
});
