import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";
import * as oauth from "../../lib/bluesky/oauth.ts";
import type { NodeSavedSession, NodeSavedSessionStore } from "@atproto/oauth-client-node";

const did = "did:plc:abcdefghijklmnopqrstuvwx";
const authData = (suffix: string) => ({
  authMethod: { method: "private_key_jwt", kid: "inrcy-bluesky-1" },
  dpopJwk: { kty: "EC", d: "proof-" + suffix, crv: "P-256", x: "example", y: "example" },
  tokenSet: {
    iss: "https://bsky.social", aud: "https://example.us-east.host.bsky.network",
    sub: did, scope: oauth.OAUTH_SCOPE, token_type: "DPoP",
    access_token: "access-" + suffix, refresh_token: "refresh-" + suffix,
  },
} satisfies NodeSavedSession);

function credentials(t: test.TestContext) {
  const values = {
    NODE_ENV: "test", BLUESKY_OAUTH_ORIGIN: "https://app.example.org", INRCY_CREDENTIALS_SECRET: randomBytes(32).toString("base64"),
  };
  for (const [name, value] of Object.entries(values)) {
    const old = process.env[name];
    process.env[name] = value;
    t.after(() => { if (old === undefined) delete process.env[name]; else process.env[name] = old; });
  }
}

test("login is bound to the actor and active establishment and the return path stays local", async t => {
  credentials(t);
  const origin = "https://app.example.org";
  const actor = { user: { id: "operator" }, scope: { activeUserId: "team-1" }, supabase: {} };
  let eligible = false;
  const connected: string[] = [];
  let exchanges = 0;
  const load = runtimeModules({
    "@/lib/multicompte/server": { getCurrentInrcyAccountScope: async () => actor },
    "@/lib/statsCache": { clearAllToolCaches: async () => {} },
    "@/lib/rateLimit": { enforceRateLimit: async () => null, getClientIp: () => "test" },
    "./store": {
      blueskyAllowed: async () => eligible,
      connectBluesky: async (accountId: string) => connected.push(accountId),
    },
    "./oauth": {
      ...oauth, isBlueskyConfigured: () => true, blueskyOrigin: () => origin,
      blueskyFetch: async () => Response.json({ did, handle: "example.bsky.social" }),
      createBlueskyOAuth: async (flow: oauth.OAuthFlow) => ({
        async authorize() {
          flow.pending = { id: "test-state", value: { iss: "https://bsky.social", verifier: "private-proof" } } as oauth.PendingState;
          return new URL("https://bsky.social/oauth/authorize");
        },
        async callback() {
          assert.equal(flow.pending?.value.verifier, "private-proof");
          exchanges++;
          flow.authorized = authData("one");
          return { session: { sub: did } };
        },
      }),
    },
  });
  const api = load<typeof import("../../lib/bluesky/http.ts")>("lib/bluesky/http.ts");
  const start = () => api.startBluesky(new Request(origin + "/api/integrations/bluesky/start?returnTo=//invalid.example"));
  assert.equal((await start()).status, 403);
  eligible = true;
  const response = await start();
  assert.equal(response.status, 307);
  const cookie = response.headers.get("set-cookie")!;
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /Secure/i);
  assert.ok(!cookie.includes("private-proof") && !cookie.includes("operator"));
  const callback = (extra = "") => api.callbackBluesky(new Request(origin + oauth.CALLBACK_PATH + "?code=fixture&state=test-state" + extra, {
    headers: { cookie: cookie.split(";")[0] },
  }));
  actor.scope.activeUserId = "team-2";
  assert.match((await callback()).headers.get("location")!, /bluesky=error/);
  actor.scope.activeUserId = "team-1";
  actor.user.id = "different-operator";
  assert.match((await callback()).headers.get("location")!, /bluesky=error/);
  actor.user.id = "operator";
  eligible = false;
  assert.match((await callback()).headers.get("location")!, /bluesky=error/);
  assert.equal(exchanges, 0);
  eligible = true;
  for (const extra of ["&code=twice", "&state=duplicate", "&iss=https://invalid.example", "&iss=https://bsky.social&iss=other", "&error=access_denied"]) {
    assert.match((await callback(extra)).headers.get("location")!, /bluesky=error/);
  }
  assert.equal(exchanges, 0);
  const success = await callback();
  const result = new URL(success.headers.get("location")!);
  assert.equal(result.origin, origin);
  assert.equal(result.pathname, "/dashboard");
  assert.equal(result.searchParams.get("bluesky"), "connected");
  assert.match(success.headers.get("set-cookie")!, /Max-Age=0/);
  assert.deepEqual(connected, ["team-1"]);
});

test("stored tokens and proof keys are encrypted, refresh rotates both, and downgrade still permits disconnection", async t => {
  credentials(t);
  let premium = true;
  let active = true;
  let row: Record<string, unknown> | null = null;
  let revoked = 0;
  let guards = 0;
  const load = runtimeModules({
    "@/lib/premiumSocialAccess": { hasPremiumSocialAccess: async () => premium },
    "@/lib/appBubbleAccessServer": { isAppBubbleEnabledForUser: async () => active },
    "@/lib/integrationTokenRefreshLock": {
      withIntegrationTokenRefreshLock: async (identity: { userId: string }, run: (guard: unknown) => unknown) => {
        assert.equal(identity.userId, "team");
        return run({ assertOwned: async () => { guards++; } });
      },
    },
    "@/lib/supabaseAdmin": {
      supabaseAdmin: {
        from(table: string) {
          assert.equal(table, "integrations");
          let changes: Record<string, unknown> | undefined;
          let deleting = false;
          const query = {
            select() { return query; },
            update(payload: Record<string, unknown>) { changes = payload; return query; },
            delete() { deleting = true; return query; },
            match(fields: Record<string, unknown>) {
              assert.equal(fields.user_id, "team");
              assert.equal(fields.provider, "bluesky");
              assert.equal(fields.source, "bluesky");
              assert.equal(fields.product, "bluesky");
              if (changes) {
                assert.equal(fields.access_token_enc, row?.access_token_enc);
                assert.equal(fields.refresh_token_enc, row?.refresh_token_enc);
                assert.equal(fields.status, "connected");
              }
              if (deleting) row = null;
              return query;
            },
            async upsert(payload: Record<string, unknown>) { row = { ...payload, id: "id" }; return { error: null }; },
            async maybeSingle() {
              if (changes) row = { ...row, ...changes };
              return { data: row, error: null };
            },
          };
          return query;
        },
      },
    },
    "./oauth": {
      ...oauth, isBlueskyConfigured: () => true,
      createBlueskyOAuth: async (flow: oauth.OAuthFlow, store: NodeSavedSessionStore) => ({
        async restore(sub: string) {
          const value = await store.get(sub);
          assert.equal(value?.tokenSet.refresh_token, "refresh-one");
          await store.set(sub, authData("two"));
          return { sub };
        },
        async revoke() {
          assert.equal(flow.authorized?.tokenSet.refresh_token, "refresh-two");
          revoked++;
        },
      }),
    },
  });
  const store = load<typeof import("../../lib/bluesky/store.ts")>("lib/bluesky/store.ts");
  await store.connectBluesky("team", authData("one"), "example.bsky.social");
  assert.equal((await store.getBlueskyConnection("team")).connected, true);
  assert.doesNotMatch(JSON.stringify(row), /access-one|refresh-one|proof-one/);
  const sealed = JSON.stringify(row);
  process.env.BLUESKY_OAUTH_ORIGIN = "http://localhost:3000";
  assert.equal((await store.getBlueskyConnection("team")).needsReconnect, true);
  await assert.rejects(store.withBlueskySession("team", async () => {}), /reconnect_required/);
  process.env.BLUESKY_OAUTH_ORIGIN = "https://app.example.org";
  await store.withBlueskySession("team", async session => assert.equal(session.sub, did));
  assert.notEqual(JSON.stringify(row), sealed);
  assert.doesNotMatch(JSON.stringify(row), /access-two|refresh-two|proof-two/);
  const rotated = JSON.stringify(row);
  row = { ...JSON.parse(rotated), refresh_token_enc: JSON.parse(sealed).refresh_token_enc };
  assert.equal((await store.getBlueskyConnection("team")).needsReconnect, true);
  await assert.rejects(store.withBlueskySession("team", async () => {}), /reconnect_required/);
  row = JSON.parse(rotated);
  active = false;
  assert.equal((await store.getBlueskyConnection("team")).connected, false);
  await assert.rejects(store.connectedDid("team"), /access_denied/);
  active = true;
  premium = false;
  await assert.rejects(store.withBlueskySession("team", async () => null), /access_denied/);
  await store.disconnectBluesky("team");
  assert.equal(row, null);
  assert.equal(revoked, 1);
  assert.ok(guards >= 3);
});
