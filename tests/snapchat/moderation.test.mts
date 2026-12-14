import test from "node:test";
import assert from "node:assert/strict";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";

type Row = Record<string, unknown>;
const externalId = "snapchat:fedcb098-7654-4dc9-a758-000000000001:spotlight:abc_xyz";
const pending = { pending: true, ok: true, status: "processing", external_id: externalId, snapchat_mode: "spotlight" };
const fixture = (status: "processing" | "failed" | "published" | "unavailable", dailymotion = false, conflict = false) => {
  const payload = {
    publication_id: "post", attemptedChannels: ["bluesky", "snapchat", "dailymotion"], results: {
      bluesky: { ok: true }, snapchat: pending,
      dailymotion: { pending: true, ok: true, status: "processing", external_id: "dailymotion:abc:def" },
    },
  };
  const writes: Row[] = [];
  const edits: Row[] = [];
  const checks: string[] = [];
  const load = runtimeModules({
    "@/lib/mediaWorkspaceConsumption": {},
    "@/lib/socialChannelRelease": { isChannelReleased: (channel: string, snapchatAccess: boolean) => channel === "snapchat" ? snapchatAccess === true : dailymotion },
    "@/lib/premiumSocialAccess": { hasSnapchatAccess: async (accountId: string, actorAuthUserId: string) => accountId === "account" && actorAuthUserId === "account" },
    "@/lib/snapchat": { getSnapchatPostStatus(accountId: string, receipt: string) {
      assert.equal(accountId, "account");
      assert.equal(receipt, externalId);
      checks.push("snapchat");
      if (status === "unavailable") throw new Error("offline");
      return status;
    } },
    "@/lib/dailymotion": { getDailymotionPostStatus() { checks.push("dailymotion"); return "published"; } },
    "@/lib/supabaseAdmin": { supabaseAdmin: {
      from(table: string) {
        const scope: Row = {};
        return {
          select() { return this; },
          eq(key: string, value: string) { scope[key] = value; return this; },
          maybeSingle() {
            assert.equal(table, "app_events");
            assert.deepEqual(scope, { user_id: "account", id: "event", module: "booster", type: "publish" });
            return { data: { payload } };
          },
          update(change: Row) {
            assert.equal(table, "publication_deliveries");
            edits.push({ scope, change });
            return this;
          },
        };
      },
      rpc(name: string, args: Row) {
        assert.equal(name, "inrsend_compare_and_swap_event_payload");
        assert.equal(args.p_expected_payload, payload);
        assert.equal(args.p_user_id, "account");
        assert.equal(args.p_event_id, "event");
        assert.equal(args.p_publication_id, "post");
        writes.push((args.p_next_payload as Row).results as Row);
        return { data: !conflict };
      },
    } },
  });
  const api = load<typeof import("../../lib/inrsend/premiumSocialStatus.ts")>("lib/inrsend/premiumSocialStatus.ts");
  return { ...api, writes, edits, checks };
};

test("a Story receipt, deletion, malformed asset or already settled post never enters moderation", () => {
  const { pendingSnapchatReceipt } = fixture("processing");
  for (const override of [{ snapchat_mode: "story" }, { external_id: externalId.replace("spotlight", "receipt") },
    { external_id: externalId + "/other" }, { deleted: true }, { cancelled: true }, { pending: false }, { ok: false }]) {
    assert.equal(pendingSnapchatReceipt({ results: { snapchat: { ...pending, ...override } } }), null);
  }
});

test("Snap moderation updates only the matching pending delivery, with no writes on uncertainty or conflicts", async () => {
  for (const state of ["published", "failed", "processing", "unavailable", "conflict"] as const) {
    const { reconcilePremiumSocialReceipts, writes, edits, checks } = fixture(state === "conflict" ? "published" : state, false, state === "conflict");
    await reconcilePremiumSocialReceipts("account", "event", "account");
    assert.deepEqual(checks, ["snapchat"]);
    assert.equal(writes.length, ["processing","unavailable"].includes(state) ? 0 : 1);
    if (state !== "published" && state !== "failed") {
      assert.equal(edits.length, 0);
      continue;
    }
    const result = writes[0].snapchat as Row;
    assert.equal(result.ok, state === "published");
    assert.equal(result.code, state === "failed" ? "snapchat_spotlight_rejected" : null);
    assert.equal(result.retryable, false);
    assert.equal(result.pending, false);
    assert.equal(result.external_id, externalId);
    assert.deepEqual(edits, [{ scope: { user_id: "account", publication_id: "post", channel: "snapchat", status: "processing" },
      change: { status: state === "failed" ? "failed" : "delivered", error: result.error } }]);
  }
});

test("one compare-and-swap resolves both videos without one provider blocking the other", async () => {
  for (const status of ["unavailable", "published"] as const) {
    const { reconcilePremiumSocialReceipts, writes, edits, checks } = fixture(status, true);
    await reconcilePremiumSocialReceipts("account", "event", "account");
    assert.deepEqual(checks.sort(), ["dailymotion", "snapchat"]);
    assert.equal(writes.length, 1);
    assert.equal((writes[0].dailymotion as Row).status, "delivered");
    assert.equal((writes[0].snapchat as Row).status, status === "published" ? "delivered" : "processing");
    assert.equal(edits.length, status === "published" ? 2 : 1);
  }
});

test("Receipt checks ignore Snapchat for a secondary session or a missing actor, preserving other channels", async () => {
  for (const actor of [undefined, "secondary"]) {
    for (const daily of [false, true]) {
      const { reconcilePremiumSocialReceipts, writes, edits, checks } = fixture("published", daily);
      await reconcilePremiumSocialReceipts("account", "event", actor);
      assert.deepEqual(checks, daily ? ["dailymotion"] : []);
      assert.equal(writes.length, daily ? 1 : 0);
      assert.equal(edits.length, daily ? 1 : 0);
      if (daily) assert.deepEqual(writes[0].snapchat, pending);
    }
  }
});
