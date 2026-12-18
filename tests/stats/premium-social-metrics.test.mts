import test from "node:test";
import assert from "node:assert/strict";
import { collectPremiumSocialMetrics } from "../../lib/stats/premiumSocialMetrics.ts";
import { withoutThreadsData } from "../../lib/stats/metaPilotData.ts";

const profile = "did:plc:user";
const post = (id: string, createdAtMs = 100) => ({ externalId: "at://" + profile + "/app.bsky.feed.post/" + id, createdAtMs });
const base = {
  accountId: "a", channel: "bluesky" as const, profile, connected: true, premiumSocialAccess: true,
  start: new Date(90), end: new Date(110), posts: [post("1"), post("2"), post("1"), post("3", 110), post("4", 89)],
};

test("Bluesky metrics remain available after downgrade without sharing accounts or inventing views", async () => {
  let calls = 0;
  const read = async () => { calls++; return { likes: 1, quotes: 0, shares: 2, replies: -1 }; };
  const [a, b] = await Promise.all([collectPremiumSocialMetrics({ ...base, read }), collectPremiumSocialMetrics({ ...base, read })]);
  assert.deepEqual(a, b);
  assert.deepEqual(a, { scope: "post_lifetime", totals: { likes: 2, shares: 4, quotes: 0, total_interactions: 6 },
    postsMeasured: 2, postsPublished: 2, partial: false });
  assert.equal(calls, 2);
  assert.deepEqual(await collectPremiumSocialMetrics({ ...base, read, premiumSocialAccess: false }), a);
  assert.equal(await collectPremiumSocialMetrics({ ...base, read, connected: false }), null);
  assert.equal(calls, 2);
  await collectPremiumSocialMetrics({ ...base, accountId: "other", read });
  assert.equal(calls, 4);
});

test("Snapchat skips Story receipts and mismatched profiles, never multiplying profile totals", async t => {
  const saved = process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED;
  t.after(() => {
    if (saved === undefined) delete process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED;
    else process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED = saved;
  });
  delete process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED;
  assert.equal(await collectPremiumSocialMetrics({ ...base, profile: "right", channel: "snapchat",
    posts: [{externalId:"snapchat:right:spotlight:c", createdAtMs:100}], read: async () => assert.fail("suspended") }), null);
  const privileged = await collectPremiumSocialMetrics({ ...base, profile: "right", accountId: "admin", channel: "snapchat", snapchatAccess:true,
    posts: [{externalId:"snapchat:right:spotlight:c", createdAtMs:100}], read: async () => ({views: 17}) });
  assert.deepEqual(privileged?.totals, {views: 17});
  assert.equal(await collectPremiumSocialMetrics({ ...base, profile: "right", accountId: "admin", channel: "snapchat",
    snapchatAccess: true, premiumSocialAccess: false, posts: [{externalId:"snapchat:right:spotlight:c", createdAtMs:100}],
    read: async () => assert.fail("Premium required") }), null);
  process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED = "true";
  const seen: string[] = [];
  const metrics = await collectPremiumSocialMetrics({ ...base, profile: "right", channel: "snapchat",
    posts: ["snapchat:right:receipt:a", "snapchat:wrong:spotlight:b", "snapchat:right:spotlight:c"]
      .map(externalId => ({ externalId, createdAtMs: 100 })),
    read: async (_account, id) => { seen.push(id); return { views: 10 }; } });
  assert.deepEqual(seen, ["snapchat:right:spotlight:c"]);
  assert.deepEqual(metrics?.totals, { views: 10 });
  assert.equal(metrics?.partial, true);
});

test("Provider work is bounded and pauses after a refusal", async () => {
  const posts = Array.from({ length: 20 }, (_, i) => post(String(i)));
  let calls = 0;
  const read = async () => { calls++; return { likes: 0 }; };
  const metrics = await collectPremiumSocialMetrics({ ...base, accountId: "quota", posts, read });
  assert.equal(metrics?.partial, true);
  assert.equal(metrics?.postsMeasured, 8);
  assert.equal(calls, 8);
  const refused = async () => { calls++; throw Error("quota"); };
  for (let i = 0; i < 2; i++) {
    const fallback = await collectPremiumSocialMetrics({ ...base, accountId: "failure", posts, read: refused });
    assert.equal(fallback?.postsMeasured, 0);
    assert.deepEqual(fallback?.totals, {});
  }
  assert.equal(calls, 9);
});

test("Premium and Threads gates are independent even on earlier cached data", () => {
  const cache = { sources: { bluesky: {}, snapchat: {}, threads: {}, x: {} },
    identities: { snapchatUrl: "private" }, rows: ["bluesky", { channel_key: "snapchat" }, { key: "x" }] };
  assert.deepEqual(withoutThreadsData(cache, true, false), { sources: { bluesky: {}, threads: {}, x: {} },
    identities: {}, rows: ["bluesky", { key: "x" }] });
  assert.ok(withoutThreadsData(cache, false, true, true, true).sources.snapchat);
  assert.equal(withoutThreadsData(cache, false, false, true, true).sources.snapchat, undefined);
  assert.deepEqual(withoutThreadsData(cache, false, true), { sources: { bluesky: {}, x: {} }, identities: {}, rows: ["bluesky", { key: "x" }] });
  assert.deepEqual(withoutThreadsData(cache, false, true, false), { sources: { bluesky: {} }, identities: {}, rows: ["bluesky"] });
  assert.deepEqual(withoutThreadsData({ xUsername: "private", x_profile_url:"private", x: 1, xyz:2 }, true, true, false), { xyz:2 });
});
