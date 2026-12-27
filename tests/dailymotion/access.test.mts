import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";

function harness(t: TestContext, primaryAdmin = false) {
  const priorSnap = process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED;
  delete process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED;
  t.after(() => {
    if (priorSnap === undefined) delete process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED;
    else process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED = priorSnap;
  });
  const prior = process.env.NEXT_PUBLIC_INRCY_DAILYMOTION_ENABLED;
  delete process.env.NEXT_PUBLIC_INRCY_DAILYMOTION_ENABLED;
  t.after(() => {
    if (prior === undefined) delete process.env.NEXT_PUBLIC_INRCY_DAILYMOTION_ENABLED;
    else process.env.NEXT_PUBLIC_INRCY_DAILYMOTION_ENABLED = prior;
  });
  const calls = { account: 0, save: 0, stats: 0, premium: true };
  const actor = { authUserId: "member", activeUserId: "account", errorResponse: null };
  const load = runtimeModules({
    "@/lib/requireUser": { requireUser: async () => actor },
    "@/lib/rateLimit": { enforceRateLimit: async () => null },
    "@/lib/inrAgentAdminOptionsServer": { isInrAgentAdminAccount: async () => primaryAdmin },
    "@/lib/boosterCtaPreferences": {},
    "@/lib/inrAgentActions": {},
    "@/lib/inrAgentScheduledActions": {},
    "@/app/api/booster/publish-now/publishNow.foundations": {},
    "@/lib/oauthCrypto": {},
    "@/lib/integrationTokenRefreshLock": {},
    "@/lib/integrationTokenRefreshPersistence": {},
    "@/lib/statsCache": {},
    "@/lib/apiUserFacingErrors": {},
    "@/lib/appBubbleAccessServer": { isAppBubbleEnabledForUser: () => true },
    "@/lib/metaChannelRolloutServer": { isMetaChannelPilotEnabledForActorAndAccount: () => false },
    "@/lib/multicompte/server": { resolveActiveInrcyAccountId: () => "account" },
    "@/lib/supabaseServer": { createSupabaseServer: () => ({ auth: { getUser: () => ({ data: { user: { id: "owner" } } }) } }) },
    "@/lib/stats/buildOverview": { buildStatsOverview() { calls.stats++; return {}; } },
    "@/lib/supabaseAdmin": { supabaseAdmin: {
      from(table: string) {
        assert.equal(table, "inrcy_account_members");
        calls.account++;
        return {
          select() { return this; }, eq() { return this; }, abortSignal() { return this; },
          maybeSingle() { return { data: { auth_user_id: primaryAdmin ? "account" : "owner", account_id: "account", is_default: primaryAdmin } }; },
        };
      },
      rpc() { calls.save++; return { data: { outcome: "saved" } }; },
    } },
    "@/lib/accountBillingSubscriptionServer": {
      getApprovedAccountSubscription: () => ({ plan: calls.premium ? "Premium" : "Standard", status: "active" }),
    },
  });
  return { calls, load, actor };
}

test("a delegated member cannot borrow the primary administrator's Dailymotion entitlement", async t => {
  const { calls, load, actor } = harness(t, true);
  calls.premium = false;
  const { assertPremium, getDailymotionConnection } = load<typeof import("../../lib/dailymotion/connection.ts")>("lib/dailymotion/connection.ts");
  const { dailymotionRoute } = load<typeof import("../../lib/dailymotion/routes.ts")>("lib/dailymotion/routes.ts");
  const request = new Request("https://example.test/api/integrations/dailymotion/status?actor_id=account");
  await assert.rejects(assertPremium("account", "account"), /premium_required/);
  assert.equal((await dailymotionRoute(request, "status")).status, 403);
  assert.equal(calls.account, 0, "the release gate still applies to the primary admin");
  process.env.NEXT_PUBLIC_INRCY_DAILYMOTION_ENABLED = "true";
  await assertPremium("account", "account");
  await assert.rejects(assertPremium("account", actor.authUserId), /premium_required/);
  assert.deepEqual(await getDailymotionConnection("account", actor.authUserId), { connected: false, configured: false });
  for (const op of ["start", "status"] as const) {
    assert.equal((await dailymotionRoute(request, op)).status, 403);
  }
  const callback = await dailymotionRoute(request, "callback");
  assert.match(callback.headers.get("location")!, /error=premium_required/);
});

test("unreleased Dailymotion is rejected before billing lookup, an explicit release still requires Premium", async t => {
  const { calls, load } = harness(t);
  const { hasPremiumSocialAccess } = load<typeof import("../../lib/premiumSocialAccess.ts")>("lib/premiumSocialAccess.ts");
  for (const channels of [["dailymotion"], ["snapchat", " Dailymotion "], ["bluesky", "DAILYMOTION"]]) {
    assert.equal(await hasPremiumSocialAccess("account", channels), false);
  }
  assert.equal(calls.account, 0, "Dailymotion is suspended even for platform administrators");
  assert.equal(await hasPremiumSocialAccess("account", ["bluesky", "snapchat"]), false);
  assert.equal(calls.account, 1, "Snapchat checks the primary owner before applying the public release gate");
  assert.equal(await hasPremiumSocialAccess("account", ["bluesky"]), true);
  process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED = "true";
  assert.equal(await hasPremiumSocialAccess("account", ["bluesky", "snapchat"]), true);
  assert.equal(await hasPremiumSocialAccess("account"), true);
  process.env.NEXT_PUBLIC_INRCY_DAILYMOTION_ENABLED = "true";
  assert.equal(await hasPremiumSocialAccess("account", ["dailymotion"]), true);
  calls.premium = false;
  assert.equal(await hasPremiumSocialAccess("account", ["dailymotion"]), false);
});

test("a stale Dailymotion selection cannot save, load stats or open a connection until release", async t => {
  const { calls, load } = harness(t);
  const { saveAgentPublicationChannels } = load<typeof import("../../lib/inrAgentPublicationChannelSelectionServer.ts")>("lib/inrAgentPublicationChannelSelectionServer.ts");
  const { getDailymotionConnection, assertPremium } = load<typeof import("../../lib/dailymotion/connection.ts")>("lib/dailymotion/connection.ts");
  const { GET } = load<typeof import("../../app/api/stats/overview/route.ts")>("app/api/stats/overview/route.ts");
  const request = new Request("https://example.test/api/stats/overview?include=bluesky,%20dailymotion");
  const selection = { userId: "account", actorAuthUserId: "member", channels: ["bluesky", "dailymotion"], expectedUpdatedAt: new Date().toISOString() };
  assert.equal((await saveAgentPublicationChannels(selection)).status, 403);
  assert.equal((await GET(request)).status, 403);
  await assert.rejects(assertPremium("account"), /premium_required/);
  assert.deepEqual(await getDailymotionConnection("account"), { connected: false, configured: false });
  assert.deepEqual(calls, { account: 0, save: 0, stats: 0, premium: true });
  process.env.NEXT_PUBLIC_INRCY_DAILYMOTION_ENABLED = "true";
  assert.equal((await saveAgentPublicationChannels(selection)).status, 200);
  assert.equal((await GET(request)).status, 200);
  await assertPremium("account");
  assert.deepEqual(calls, { account: 3, save: 1, stats: 1, premium: true });
});
