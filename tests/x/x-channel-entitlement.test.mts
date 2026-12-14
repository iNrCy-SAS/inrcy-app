import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";

const cutover = Date.parse("2026-12-14T15:46:16Z");
const before = new Date(cutover - 1).toISOString();
const after = new Date(cutover + 1).toISOString();

function service(createdAt: string, premium = false, lookupFails = false) {
  const calls: unknown[] = [];
  const query = {
    select() { return this; },
    eq(key: string, value: string) { calls.push([key, value]); return this; },
    lt(key: string, value: string) { calls.push([key, Date.parse(value)]); return this; },
    abortSignal() { return this; },
    async maybeSingle() {
      if (lookupFails) throw new Error("offline");
      return { data: { account_id: "office", auth_user_id: "owner", created_at: createdAt }, error: null };
    },
  };
  const load = runtimeModules({
    "@/lib/supabaseAdmin": { supabaseAdmin: { from(table: string) {
      assert.equal(table, "inrcy_account_members");
      return query;
    } } },
    "@/lib/premiumSocialAccess": {
      hasPremiumSocialAccess: async (accountId: string, channels: string[], actor?: string) =>
        accountId === "office" && channels.length === 0 && (!actor || actor === "owner") && premium,
    },
  });
  return { calls, ...load<typeof import("../../lib/xChannelAccess.ts")>("lib/xChannelAccess.ts") };
}

test("all pre-cutover professionals keep X without requiring an active plan or an existing token", async () => {
  const legacy = service(before);
  assert.equal(await legacy.hasXChannelAccess("office", "owner"), true);
  assert.deepEqual(legacy.calls, [["account_id", "office"], ["role", "owner"], ["created_at", cutover]]);
  assert.equal(await legacy.hasXChannelAccess("office"), true);
  assert.equal(await legacy.hasXChannelAccess("other", "owner"), false);
});

test("from the exact signup boundary, X requires the trusted current entitlement at every dispatch", async () => {
  for (const date of [new Date(cutover).toISOString(), after, "invalid"]) {
    assert.equal(await service(date).hasXChannelAccess("office", "owner"), false);
    assert.equal(await service(date).hasXChannelAccess("office"), false);
    assert.equal(await service(date, true).hasXChannelAccess("office", "owner"), true);
    assert.equal(await service(date, true).hasXChannelAccess("office"), true);
    assert.equal(await service(date, true).hasXChannelAccess("office", "other"), false);
  }
  assert.equal(await service(before, false, true).hasXChannelAccess("office"), false);
  assert.equal(await service(before, true).hasXChannelAccess(""), false);
});

test("OAuth and the shared worker enforce X before connecting, preparing or billing", () => {
  const source = (path: string) => readFileSync(new URL("../../" + path, import.meta.url), "utf8");
  for (const route of ["start", "callback"]) {
    const body = source("app/api/integrations/x/" + route + "/route.ts");
    assert.match(body, /hasXChannelAccess\((?:accountId|userId), (?:currentAccount|authData)\.user\.id\)/);
    assert.ok(body.indexOf("hasXChannelAccess") < body.indexOf("await enforceRateLimit"));
  }
  const route = source("app/api/booster/publish-now/route.ts");
  const guard = "hasXChannelAccess(userId, actorAuthUserId)";
  const first = route.indexOf(guard), last = route.lastIndexOf(guard);
  assert.ok(first > route.indexOf("const selected = normalizedChannels.channels"));
  assert.ok(first < route.indexOf("await getXAccessToken("));
  assert.match(route.slice(first, last), /clientPreflightFailuresByChannel\.x = denied/);
  assert.ok(last > route.indexOf("await uploadXVideoFromUrl("));
  assert.ok(last < route.indexOf("await createXPost("));
});
