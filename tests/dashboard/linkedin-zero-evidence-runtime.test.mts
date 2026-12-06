import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";
import { hasMeasuredLinkedInMetric, readLinkedInMetricNumber } from "../../lib/linkedinMetricEvidence.ts";

type Analytics = typeof import("../../lib/linkedinAnalytics.ts");
const start = new Date("2026-11-01T00:00:00Z"), end = new Date("2026-12-01T00:00:00Z");
function zeroResponse(url: URL, value: unknown = 0): Response {
  if (url.pathname.endsWith("/memberFollowersCount")) return Response.json({ elements: [{ memberFollowersCount: value }] });
  if (url.pathname.endsWith("/memberCreatorPostAnalytics")) return Response.json({ elements: [{ metricType: url.searchParams.get("queryType"), count: value }] });
  if (url.pathname.endsWith("/organizationalEntityShareStatistics")) return Response.json({ elements: [{ totalShareStatistics: { impressionCount: value, clickCount: value } }] });
  if (url.pathname.endsWith("/organizationPageStatistics")) return Response.json({ elements: [{ totalPageStatistics: { views: { allPageViews: { pageViews: value } }, clicks: { customButtonClicks: { pageClicks: value } } } }] });
  if (url.pathname.endsWith("/organizationalEntityFollowerStatistics")) return Response.json({ elements: [{ followerGains: { organicFollowerGain: value, paidFollowerGain: value } }] });
  throw new Error("Unexpected synthetic request");
}
function runtime(t: TestContext, response: (url: URL) => Response) {
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    assert.equal(url.origin, "https://api.linkedin.com");
    assert.equal(init?.method ?? "GET", "GET");
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer synthetic-token");
    calls.push(url.pathname);
    return response(url);
  });
  const load = runtimeModules();
  return { analytics: load<Analytics>("lib/linkedinAnalytics.ts"), load, calls };
}

test("only finite explicitly supplied count values establish measurement evidence", () => {
  for (const value of [0, "0", " 0 ", 3, "3.5"]) assert.equal(readLinkedInMetricNumber(value), Number(value));
  for (const value of [null, undefined, "", "  ", false, true, [], {}, "NaN", NaN, Infinity, "Infinity", -1]) assert.equal(readLinkedInMetricNumber(value), null);
  assert.equal(hasMeasuredLinkedInMetric({ totals: { impressions: 0 } }, ["impressions"]), false);
  assert.equal(hasMeasuredLinkedInMetric({ totals: { impressions: null }, raw: { inrcyMeasurements: { version: 1, fields: ["impressions"] } } }, ["impressions"]), false);
});

for (const value of [0, "0"]) test(`member and organization preserve provider-supplied ${JSON.stringify(value)} without fabricating unknown fields`, async t => {
  const r = runtime(t, url => zeroResponse(url, value));
  const member = await r.analytics.liFetchMemberAnalytics("synthetic-token", "urn:li:person:synthetic", start, end);
  const org = await r.analytics.liFetchOrgAnalytics("synthetic-token", "urn:li:organization:synthetic", start, end);
  assert.equal(member.totals.impressions, 0); assert.equal(org.totals.impressions, 0);
  assert.equal(member.totals.followers, 0); assert.equal(org.totals.followers, 0);
  assert.equal(member.totals.pageViews, undefined); assert.equal(org.totals.likes, undefined);
  assert.equal(hasMeasuredLinkedInMetric(member, ["impressions"]), true);
  assert.equal(hasMeasuredLinkedInMetric(org, ["impressions"]), true);
  const aggregate = r.analytics.liAggregateAnalytics([{ label: "member", metrics: member }, { label: "organization", metrics: org }], start, end);
  assert.equal(aggregate.totals.impressions, 0);
  assert.equal(hasMeasuredLinkedInMetric(aggregate, ["impressions"]), true);
  assert.equal(r.calls.length, 11, "No new provider request or error-driven fallback is added");
});

test("positive counts and aliases survive member/organization aggregation without summing an alias twice", async t => {
  const r = runtime(t, url => zeroResponse(url, 2));
  const member = await r.analytics.liFetchMemberAnalytics("synthetic-token", "urn:li:person:synthetic", start, end);
  const org = await r.analytics.liFetchOrgAnalytics("synthetic-token", "urn:li:organization:synthetic", start, end);
  assert.equal(member.totals.impressions, 2); assert.equal(member.totals.impressionCount, 2);
  assert.equal(member.totals.newFollowers, 2); assert.equal(member.totals.profileViews, 2);
  assert.equal(org.totals.pageViews, 2); assert.equal(org.totals.clickCount, 4);
  assert.equal(org.totals.followers, 4); assert.equal(org.totals.newFollowers, 4);
  const aggregate = r.analytics.liAggregateAnalytics([{ label: "member", metrics: member }, { label: "organization", metrics: org }], start, end);
  assert.equal(aggregate.totals.impressions, 4); assert.equal(aggregate.totals.impressionCount, 4);
  assert.equal(aggregate.totals.clickCount, 6); assert.equal(aggregate.totals.clicks, 6);
  assert.equal(aggregate.totals.followers, 6); assert.equal(aggregate.totals.newFollowers, 6);
  assert.equal(aggregate.totals.profileViews, 2);
  const engagement = r.analytics.liAggregateAnalytics([{ label: "member", metrics: { totals: {
    likeCount: 2, commentCount: 3, shareCount: 4, postSaveCount: 5, postSendCount: 6,
  } } }], start, end);
  assert.equal(engagement.totals.engagements, 20, "Every provided positive engagement component is retained");
  const partial = r.analytics.liAggregateAnalytics([{ label: "member", metrics: { totals: { likeCount: 2 } } }], start, end);
  assert.equal(partial.totals.likes, 2);
  assert.equal(partial.totals.comments, undefined);
  assert.equal(partial.totals.engagements, undefined, "An incomplete set of core engagement measurements is unknown");
});

test("a zero-valued member and an unavailable organization remain partial after source aggregation", async t => {
  const r = runtime(t, url => /organization/i.test(url.pathname)
    ? Response.json({ message: "Synthetic organization HTTP403" }, { status: 403 })
    : zeroResponse(url));
  const result = await r.analytics.liFetchCombinedAnalytics("synthetic-token", "urn:li:person:synthetic", "urn:li:organization:synthetic", start, end);
  assert.equal(result.totals.impressions, 0); assert.equal(result.totals.pageViews, undefined);
  const shared = r.load<typeof import("../../lib/stats/buildOverview.shared.ts")>("lib/stats/buildOverview.shared.ts");
  assert.ok(shared.collectLinkedInMetricErrors(result).some(error => error.includes("organization HTTP403")));
});

for (const body of [{}, { elements: [] }, { elements: [{}] }, { elements: [{ count: null, memberFollowersCount: null, metricType: "IMPRESSION" }] }, { elements: [{ count: "", memberFollowersCount: "", metricType: "IMPRESSION" }] }, { elements: [{ count: false, memberFollowersCount: false, metricType: "IMPRESSION" }] }, { elements: [{ count: "not-a-number", memberFollowersCount: "not-a-number", metricType: "IMPRESSION" }] }, { elements: [{ count: 0, metricType: "UNKNOWN_METRIC" }] }]) {
  test(`empty or malformed payload ${JSON.stringify(body)} remains unavailable for member and organization`, async t => {
    const r = runtime(t, () => Response.json(body));
    await assert.rejects(r.analytics.liFetchMemberAnalytics("synthetic-token", "urn:li:person:synthetic", start, end), /exploitable/);
    await assert.rejects(r.analytics.liFetchOrgAnalytics("synthetic-token", "urn:li:organization:synthetic", start, end), /exploitable/);
  });
}

test("REST HTTP500 followed by legacy HTTP404 remains unavailable and cannot turn into zero", async t => {
  const r = runtime(t, url => Response.json({ message: url.pathname.startsWith("/rest/") ? "Synthetic upstream HTTP500" : "Synthetic legacy HTTP404" }, { status: url.pathname.startsWith("/rest/") ? 500 : 404 }));
  await assert.rejects(r.analytics.liFetchMemberAnalytics("synthetic-token", "urn:li:person:synthetic", start, end), /HTTP500/);
  assert.ok(r.calls.includes("/rest/memberCreatorPostAnalytics"));
  assert.ok(r.calls.includes("/v2/memberCreatorPostAnalytics"));
});

test("a valid zero measurement and a failed component remain visibly partial", async t => {
  const r = runtime(t, url => url.pathname.endsWith("/memberFollowersCount")
    ? Response.json({ message: "Synthetic forbidden HTTP403" }, { status: 403 })
    : zeroResponse(url));
  const result = await r.analytics.liFetchMemberAnalytics("synthetic-token", "urn:li:person:synthetic", start, end);
  assert.equal(result.totals.impressions, 0);
  assert.equal(result.totals.followers, undefined);
  const shared = r.load<typeof import("../../lib/stats/buildOverview.shared.ts")>("lib/stats/buildOverview.shared.ts");
  assert.equal(shared.hasUsableLinkedInMetrics(result), true);
  assert.equal(shared.hasLinkedInMetricErrors(result), true);
  assert.ok(shared.collectLinkedInMetricErrors(result).some(error => error.includes("HTTP403")));
});

test("an optional failed metric is unknown, with its provider failure retained", async t => {
  const r = runtime(t, url => url.searchParams.get("queryType") === "IMPRESSION"
    ? Response.json({ message: "Synthetic forbidden impressions HTTP403" }, { status: 403 })
    : zeroResponse(url));
  const result = await r.analytics.liFetchMemberAnalytics("synthetic-token", "urn:li:person:synthetic", start, end);
  assert.equal(result.totals.impressions, undefined);
  assert.equal(hasMeasuredLinkedInMetric(result, ["impressions"]), false);
  const shared = r.load<typeof import("../../lib/stats/buildOverview.shared.ts")>("lib/stats/buildOverview.shared.ts");
  assert.equal(shared.hasLinkedInMetricErrors(result), true);
});

test("legacy zero caches and evidence metadata names never masquerade as measured counts or errors", async t => {
  const r = runtime(t, url => zeroResponse(url));
  const shared = r.load<typeof import("../../lib/stats/buildOverview.shared.ts")>("lib/stats/buildOverview.shared.ts");
  const fallback = r.load<typeof import("../../lib/linkedinStatsFallback.ts")>("lib/linkedinStatsFallback.ts");
  const zero = await r.analytics.liFetchMemberAnalytics("synthetic-token", "urn:li:person:synthetic", start, end);
  const merged = r.analytics.liAggregateAnalytics([{ label: "member", metrics: zero }], start, end);
  assert.equal(shared.hasLinkedInMetricErrors(merged), false);
  assert.equal(shared.hasUsableLinkedInMetrics(merged), true);
  assert.equal(fallback.hasUsableLinkedInMetrics(merged), true);
  assert.equal(shared.hasUsableLinkedInMetrics({ totals: { impressions: 0 } }), false);
  assert.equal(fallback.hasUsableLinkedInMetrics({ totals: { impressions: 0 } }), false);
  assert.throws(() => r.analytics.liAggregateAnalytics([{ label: "legacy", metrics: { totals: { impressions: 0 } } }], start, end), /exploitable/);
});

test("fresh proven zero is usable, while a genuine provider error retains the existing last-good fallback", async t => {
  const r = runtime(t, url => zeroResponse(url));
  const zero = await r.analytics.liFetchMemberAnalytics("synthetic-token", "urn:li:person:synthetic", start, end);
  const cacheModule = r.load<typeof import("../../lib/stats/buildOverview.linkedinCache.ts")>("lib/stats/buildOverview.linkedinCache.ts");
  const previous = { totals: { impressions: 25 }, raw: { errors: [] } };
  let current: unknown = zero;
  const db = { from() {
    let source = "";
    const row = () => ({ payload: source === "linkedin_metrics" ? current : previous, expires_at: "2099-12-01T00:00:00Z", range_key: "synthetic-key" });
    const query = {
      select() { return query; }, eq(key: string, value: string) { if (key === "source") source = value; return query; },
      gt() { return query; }, like() { return query; }, order() { return query; }, limit() { return query; },
      maybeSingle: async () => ({ data: row(), error: null }),
      then(resolve: (result: unknown) => unknown) { return Promise.resolve(resolve({ data: [row()], error: null })); },
    }; return query;
  } };
  const cache = cacheModule.createLinkedInOverviewCache({ supabase: db as never, userId: "synthetic-user", days: 30, snapshotDate: null, getLinkedInNextUtcResetIso: () => "2099-12-01T00:00:00Z" });
  assert.equal(cache.isLastGoodLinkedInMetrics(zero), true);
  assert.equal((await cache.resolveLinkedInCachedMetrics("synthetic-key", "urn:li:person:synthetic", ""))?.metrics, zero);
  current = { error: "Synthetic upstream HTTP500" };
  const result = await cache.resolveLinkedInCachedMetrics("synthetic-key", "urn:li:person:synthetic", "");
  assert.equal(result?.metrics, previous);
  assert.equal(result?.mode, "last_good_over_partial_cache");
});
