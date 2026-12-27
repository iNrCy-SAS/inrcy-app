import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";
import { tokenRefreshLockFixture } from "../helpers/tokenRefreshLockFixture.mts";

type Row = Record<string, unknown>;
type Routes = typeof import("../../lib/dailymotion/routes.ts");
type Provider = typeof import("../../lib/dailymotion/index.ts");
const origin = "https://app.example.test";
const prefix = origin + "/api/integrations/dailymotion/";
const owner = "x123abc";
const ticket = "https://upload-test.dailymotion.com";
const profileRef = "dailymotion:x123abc:xvideo";
const config = {
  NEXT_PUBLIC_INRCY_DAILYMOTION_ENABLED: "true",
  DAILYMOTION_CLIENT_ID: "fixture-client", DAILYMOTION_CLIENT_SECRET: "fixture-secret",
  DAILYMOTION_REDIRECT_URI: prefix + "callback", INRCY_CREDENTIALS_SECRET: Buffer.alloc(32, 3).toString("base64"),
};

// Small PostgREST fixture exercising the handlers' real account, user and expiry predicates.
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
    premium: true, enabled: true, loseAccess: false, lostReceipt: false, owner, uploadHost: ticket, unauthorized: false,
    status: "ready", lostProfile: false, badGrant: false, connectionChanged: false };
  const calls: string[] = [];
  const checkedActors: Array<string | undefined> = [];
  const receipts = new Map<string, Row>();
  const load = runtimeModules({
    "@/lib/supabaseAdmin": { supabaseAdmin: db },
    "@/lib/requireUser": { requireUser: async () => actor },
    "@/lib/rateLimit": { enforceRateLimit: async () => null },
    "@/lib/statsCache": { clearAllToolCaches: async () => {} },
    "@/lib/premiumSocialAccess": { hasPremiumSocialAccess: async (_account: string, _channels: string[], actorId?: string) => {
      checkedActors.push(actorId);
      return actor.premium;
    } },
    "@/lib/appBubbleAccessServer": { isAppBubbleEnabledForUser: async () => actor.enabled },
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
    "./media": { withVideo: (_: string, work: (video: Blob, hash: string) => unknown) => work(new Blob(["video"]), "hash") },
  });
  const { dailymotionRoute } = load<Routes>("lib/dailymotion/routes.ts");
  const provider = load<Provider>("lib/dailymotion/index.ts");
  const crypto = load<typeof import("../../lib/oauthCrypto.ts")>("lib/oauthCrypto.ts");
  t.mock.method(globalThis, "fetch", async (input: URL, init: RequestInit) => {
    const path = input.pathname;
    calls.push(init.method + " " + path);
    assert.equal(init.redirect, "error");
    assert.equal(init.cache, "no-store");
    if (path === "/upload") {
      assert.equal(input.origin, ticket);
      assert.equal(new Headers(init.headers).get("authorization"), null);
      assert.ok(init.body instanceof FormData && init.body.get("file") instanceof Blob);
      if (actor.loseAccess) actor.premium = false;
      if (actor.connectionChanged) (db.rows("integrations")[0].meta as Row).connection_id = "other-connection";
      return Response.json({ url: ticket + "/files/file1" });
    }
    assert.equal(input.origin, "https://api.dailymotion.com");
    if (path === "/oauth/token") {
      assert.ok(init.body instanceof URLSearchParams);
      assert.equal(init.body.get("client_secret"), config.DAILYMOTION_CLIENT_SECRET);
      const refreshed = init.body.get("grant_type") === "refresh_token";
      if (refreshed) assert.equal(init.body.get("refresh_token"), "refresh-value");
      else assert.equal(init.body.get("redirect_uri"), prefix + "callback");
      if (actor.badGrant) return Response.json({ error: "invalid_grant" }, { status: 400 });
      return Response.json({ access_token: refreshed ? "access-2" : "access-1", refresh_token: refreshed ? "rotated" : "refresh-value",
        expires_in: 3600, scope: "manage_videos" });
    }
    assert.match(new Headers(init.headers).get("Authorization")!, /^Bearer access-[12]$/);
    if (actor.unauthorized) return Response.json({ error: "rejected" }, { status: 401 });
    if (path === "/me") return Response.json({ id: owner, status: actor.lostProfile ? "disabled" : "active",
      username: "my-business", screenname: "My Business" });
    if (path === "/file/upload") return Response.json({ upload_url: actor.uploadHost + "/upload?uuid=fixture" });
    if (path === "/user/" + owner + "/videos") {
      assert.equal(init.method, "POST");
      assert.ok(init.body instanceof URLSearchParams);
      assert.equal(init.body.get("url"), ticket + "/files/file1");
      assert.equal(init.body.get("language"), "tr");
      assert.equal(init.body.get("is_created_for_kids"), "false");
      assert.equal(init.body.get("private"), "false");
      assert.equal(init.body.get("published"), "true");
      assert.equal(init.body.get("title"), "İstanbul");
      if (actor.lostReceipt) throw new Error("transport failed");
      return Response.json({ id: "xvideo", owner: actor.owner, status: "processing", published: true, private: false });
    }
    if (path === "/video/xvideo") {
      if (init.method === "DELETE") return Response.json(true);
      assert.doesNotMatch(input.search, /views_total/);
      return Response.json({ id: "xvideo", owner: actor.owner, status: actor.status,
        private: false, published: true, likes_total: 11 });
    }
    if (path === "/logout") return Response.json(true);
    throw new Error("Unexpected service call");
  });

  async function route(op: Parameters<Routes["dailymotionRoute"]>[1], cookie = "", query = "", from = origin) {
    return dailymotionRoute(new Request(prefix + op + query, {
      method: op === "disconnect" ? "POST" : "GET",
      headers: { cookie, origin: from },
    }), op);
  }
  async function begin() {
    const start = await route("start");
    assert.equal(start.status, 307);
    const url = new URL(start.headers.get("location")!);
    assert.equal(url.origin, "https://api.dailymotion.com");
    assert.equal(url.pathname, "/oauth/authorize");
    assert.equal(url.searchParams.get("scope"), "manage_videos");
    assert.equal(url.searchParams.get("redirect_uri"), prefix + "callback");
    assert.ok(!url.href.includes(config.DAILYMOTION_CLIENT_SECRET));
    assert.match(start.headers.get("set-cookie")!, /HttpOnly/);
    const cookie = start.headers.get("set-cookie")!.split(";")[0];
    const query = "?code=fixture&state=" + url.searchParams.get("state");
    return { cookie, query, callback: () => route("callback", cookie, query) };
  }
  const authorize = async () => assert.match((await (await begin()).callback()).headers.get("location")!, /dailymotion=connected/);
  const post = { accountId: "account-a", text: "Bonjour", title: "İstanbul", mediaKind: "video" as const,
    dailymotionForKids: false, language: "tr", mediaUrls: ["https://media.example.test/video.mp4"], idempotencyKey: "post-a" };
  return { actor, db, calls, route, begin, authorize, provider, crypto, post, checkedActors };
}

test("OAuth checks the authenticated actor again after exchange and when reading status", async t => {
  const { actor, route, authorize, checkedActors } = fixture(t);
  await authorize();
  assert.deepEqual(checkedActors, Array(3).fill(actor.authUserId));
  assert.equal((await route("status")).status, 200);
  assert.deepEqual(checkedActors, Array(5).fill(actor.authUserId));
});

test("an unreleased connection can only be removed by its primary owner", async t => {
  const { actor, route, authorize, db, calls } = fixture(t);
  await authorize();
  delete process.env.NEXT_PUBLIC_INRCY_DAILYMOTION_ENABLED;
  actor.premium = false;
  assert.equal((await route("disconnect")).status, 403);
  assert.equal(db.rows("integrations").length, 1);
  assert.equal(calls.includes("GET /logout"), false);
  actor.authUserId = actor.activeUserId;
  assert.equal((await route("disconnect")).status, 200);
  assert.equal(db.rows("integrations").length, 0);
});

test("Premium, bubble and credentials are enforced before authorization and publishing", async t => {
  const { actor, route, provider, calls, post } = fixture(t);
  actor.premium = false;
  assert.equal((await route("start")).status, 403);
  await assert.rejects(provider.publishDailymotion(post), /premium_required/);
  actor.premium = true;
  actor.enabled = false;
  assert.equal((await route("start")).status, 403);
  await assert.rejects(provider.publishDailymotion(post), /bubble_access/);
  actor.enabled = true;
  delete process.env.DAILYMOTION_CLIENT_SECRET;
  assert.equal((await route("start")).status, 503);
  await assert.rejects(provider.publishDailymotion(post), /not_configured/);
  assert.deepEqual(calls, []);
});

test("OAuth is bound to the actor, active establishment, cookie and expiration", async t => {
  const { actor, db, route, begin, calls } = fixture(t);
  const started = await begin();
  actor.activeUserId = "other";
  assert.match((await started.callback()).headers.get("location")!, /session_expired/);
  actor.activeUserId = "account-a";
  actor.authUserId = "other-user";
  assert.match((await started.callback()).headers.get("location")!, /session_expired/);
  actor.authUserId = "user-a";
  assert.match((await route("callback", started.cookie, started.query + "a")).headers.get("location")!, /session_expired/);
  db.rows("dailymotion_oauth_sessions")[0].expires_at = new Date(0).toISOString();
  assert.match((await started.callback()).headers.get("location")!, /session_expired/);
  assert.deepEqual(calls, []);
});

test("OAuth state is single-use, no plaintext and cancellation preserves the existing connection", async t => {
  const { db, begin, route, calls, crypto } = fixture(t);
  const grant = await begin();
  assert.match((await grant.callback()).headers.get("location")!, /dailymotion=connected/);
  assert.match((await grant.callback()).headers.get("location")!, /session_expired/);
  assert.equal(calls.filter(s => s.endsWith("/token")).length, 1);
  const second = await begin();
  assert.match((await route("callback", second.cookie, second.query + "&error=denied")).headers.get("location")!, /cancelled/);
  const status = await route("status");
  assert.match(status.headers.get("cache-control")!, /no-store/);
  assert.deepEqual(await status.json(), { ok: true, connected: true, configured: true, needsReconnect: false,
    label: "My Business", url: "https://www.dailymotion.com/my-business" });
  const row = db.rows("integrations")[0];
  assert.equal(crypto.decryptToken(String(row.access_token_enc)), "access-1");
  assert.doesNotMatch(JSON.stringify(row), /access-1|refresh-value/);
});

test("refresh saves rotation and disconnect revokes after a downgrade, only same origin", async t => {
  const { actor, calls, db, authorize, provider, crypto, route } = fixture(t);
  await authorize();
  const row = db.rows("integrations")[0];
  row.expires_at = new Date(0).toISOString();
  assert.deepEqual(await provider.getDailymotionStats("account-a", profileRef), { likes: 11 });
  assert.equal(crypto.decryptToken(String(row.refresh_token_enc)), "rotated");
  actor.premium = false;
  assert.equal((await route("disconnect", "", "", "https://other.invalid")).status, 403);
  assert.deepEqual(await (await route("disconnect")).json(), { ok: true, connected: false, revoked: true });
  assert.equal(db.rows("integrations").length, 0);
  assert.ok(calls.includes("GET /logout"));
});

test("invalid refresh grant requires reconnect and does not send media", async t => {
  const { actor, db, calls, authorize, provider, post, route } = fixture(t);
  await authorize();
  db.rows("integrations")[0].expires_at = new Date(0).toISOString();
  actor.badGrant = true;
  await assert.rejects(provider.publishDailymotion(post), /reconnect/);
  assert.equal((await (await route("status")).json()).needsReconnect, true);
  assert.ok(!calls.includes("GET /file/upload"));
});

test("the selected channel must still be entitled after the upload", async t => {
  const { actor, authorize, calls, provider, post } = fixture(t);
  await authorize();
  actor.loseAccess = true;
  await assert.rejects(provider.publishDailymotion(post), /premium_required/);
  assert.ok(!calls.some(path => path.endsWith("/videos")));
});

test("a profile switch during upload never publishes to either account", async t => {
  const { actor, authorize, calls, provider, post } = fixture(t);
  await authorize();
  actor.connectionChanged = true;
  await assert.rejects(provider.publishDailymotion(post), /connection_changed/);
  assert.ok(!calls.some(path => path.endsWith("/videos")));
});

test("only Dailymotion upload servers are allowed to receive a file", async t => {
  const { actor, authorize, calls, provider, post } = fixture(t);
  await authorize();
  actor.uploadHost = ticket + ".example.org";
  await assert.rejects(provider.publishDailymotion(post), /invalid_upload/);
  assert.ok(!calls.includes("POST /upload"));
});

test("single upload, durable receipt, live encoding status and owner-checked deletion", async t => {
  const { authorize, actor, calls, provider, post } = fixture(t);
  await authorize();
  const result = await provider.publishDailymotion(post);
  assert.deepEqual(result, { externalId: profileRef, status: "processing", url: "https://www.dailymotion.com/video/xvideo" });
  assert.deepEqual(await provider.publishDailymotion(post), result);
  await assert.rejects(provider.publishDailymotion({ ...post, text: "changed" }), /request_changed/);
  assert.equal(calls.filter(path => path.endsWith("/videos")).length, 1);
  assert.equal(calls.filter(path => path === "POST /upload").length, 1);
  assert.equal(await provider.getDailymotionPostStatus(post.accountId, profileRef), "published");
  actor.status = "encoding_error";
  assert.equal(await provider.getDailymotionPostStatus(post.accountId, profileRef), "failed");
  await assert.rejects(provider.deleteDailymotionPost(post.accountId, "dailymotion:other:xvideo"), /invalid_reference/);
  actor.owner = "other";
  await assert.rejects(provider.deleteDailymotionPost(post.accountId, profileRef), /owner_mismatch/);
  await assert.rejects(provider.getDailymotionStats(post.accountId, profileRef), /owner_mismatch/);
  actor.owner = owner;
  await provider.deleteDailymotionPost(post.accountId, profileRef);
  assert.equal(calls.filter(path => path === "DELETE /video/xvideo").length, 1);
});

test("lost publication response never authorizes a duplicate", async t => {
  const { actor, authorize, calls, provider, post } = fixture(t);
  await authorize();
  actor.lostReceipt = true;
  await assert.rejects(provider.publishDailymotion(post), /unconfirmed/);
  actor.lostReceipt = false;
  await assert.rejects(provider.publishDailymotion(post), /unconfirmed/);
  assert.equal(calls.filter(path => path.endsWith("/videos")).length, 1);
});
