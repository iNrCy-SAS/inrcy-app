import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";

import {
  OVERVIEW_HISTORY_RETENTION_MS,
  canReuseTikTokOverview,
  overviewCacheTtlMs,
  overviewRangePrefix,
  overviewRangeSuffix,
  hasUsableGmbMetrics,
  isRecentOverviewCandidate,
} from "../../lib/stats/overviewPreservation.ts";

const shared = runtimeModules()<typeof import("../../lib/stats/buildOverview.shared.ts")>("lib/stats/buildOverview.shared.ts");

test("TikTok errors expire before the next hourly retry, including old 12-hour cache entries and partial reports", () => {
  const now = Date.parse("2026-12-27T12:00:00Z");
  const overview = (metrics: object, age: number) => ({
    meta: { generatedAt: new Date(now - age).toISOString() },
    sources: { tiktok: { connected: true, metrics } },
  });
  const good = overview({ totals: { views: 0 }, raw: { videoList: { error: null } } }, 60 * 60_000);
  assert.equal(overviewCacheTtlMs(good), 12 * 60 * 60_000);
  assert.equal(canReuseTikTokOverview(good, now), true);
  assert.equal(shared.cubeHasUsableData(good, "tiktok"), true);
  for (const metrics of [{ error: "temporary" }, { needs_reconnect: true }, { raw: { videoList: { error: "timeout" } } }]) {
    const failed = overview(metrics, 5 * 60_000);
    assert.equal(shared.cubeHasUsableData(failed, "tiktok"), false);
    assert.equal(overviewCacheTtlMs(failed), 5 * 60_000);
    assert.equal(canReuseTikTokOverview(failed, now), false);
    assert.equal(canReuseTikTokOverview(overview(metrics, 1_000), now), true);
    assert.equal(canReuseTikTokOverview({ ...failed, meta: {} }, now), false);
    assert.equal(canReuseTikTokOverview(overview(metrics, -1), now), false);
  }
});

test("the last healthy overview is scoped to the current account, connection and access; its date survives the fallback", async () => {
  const now = Date.now();
  const previous = new Date(now - 86_400_000).toISOString();
  const generatedAt = new Date(now).toISOString();
  const snapshotDate = previous.slice(0, 10);
  const scope = { metaPilotEnabled: false, connectionsKey: "schema:1|tiktok:current", socialSuffix: "|social=0xx" };
  const prefix = overviewRangePrefix(false, 30, "tiktok");
  assert.equal(prefix, "metaPilot=0|days=30|include=tiktok|snapshot=");
  assert.equal(overviewRangeSuffix("tiktok", scope.socialSuffix), "|social=0xx");
  assert.equal(overviewRangeSuffix("threads", scope.socialSuffix), "|providerRefusal=2|social=0xx");
  assert.equal(overviewRangeSuffix("", scope.socialSuffix), "|liDateRange=restli2|providerRefusal=2|social=0xx");
  const key = `${prefix}${snapshotDate}|conn=${scope.connectionsKey}${scope.socialSuffix}`;
  const healthy = { meta: { generatedAt: previous, snapshotDate }, sources: { tiktok: { connected: true, metrics: { totals: { views: 123 } } } } };
  const row = (range_key: string, payload: object) => ({ range_key, payload, expires_at: new Date(now + 3_600_000).toISOString() });
  const outdated = { ...healthy, meta: { snapshotDate, generatedAt: new Date(now - 8 * 86_400_000).toISOString() } };
  const preserved = { ...healthy, meta: { ...healthy.meta, preservedReason: "technical_refresh_failure" } };
  const unsafe = { ...healthy, sources: { tiktok: { connected: true, metrics: { totals: { views: 999 } } } } };
  const rows = [row(key.replace("metaPilot=0", "metaPilot=1"), unsafe), row(key.replace("current", "other"), unsafe),
    row(key.replace("social=0xx", "social=111"), unsafe), row(key.replace("|social=", "|old-version|social="), unsafe),
    row(key, outdated), row(key, preserved)];
  const filters: string[] = [];
  const query = {
    select() { return this; }, order() { return this; },
    eq(field: string, value: string) { filters.push(`${field}=${value}`); return this; },
    like(_: string, value: string) { filters.push(value); return this; },
    async limit() { return { data: rows }; },
  };
  const supabase = { from: () => query } as unknown as SupabaseClient;
  const failure = { meta: { generatedAt, snapshotDate: generatedAt.slice(0, 10) }, sources: { tiktok: { connected: true, metrics: { error: "temporary" } } } };
  const run = () => shared.stabilizeOverviewPayload({ supabase, userId: "account", cacheScope: scope, days: 30,
    includeRaw: "tiktok", includeAll: false, payload: failure });
  assert.deepEqual(await run(), failure);
  assert.deepEqual(filters.slice(0, 3), ["user_id=account", "source=overview_last_good", prefix + "%"]);
  rows.push(row(key, healthy));
  const result = await run();
  assert.deepEqual(result.sources, healthy.sources);
  assert.deepEqual(result.meta, { generatedAt: previous, snapshotDate, live: false, preservedCube: "tiktok",
    preservedReason: "technical_refresh_failure", preservedFromGeneratedAt: previous, preservedFromSnapshotDate: snapshotDate });
  assert.equal(shared.cubeHasUsableData(result, "tiktok"), false);
  assert.equal(failure.sources.tiktok.metrics.error, "temporary");
});

function read(path: string) {
  return readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
}

test("Google Business rejects normalized zero rows produced from an empty provider response", () => {
  assert.equal(hasUsableGmbMetrics({
    totals: {
      impressions: 0,
      websiteClicks: 0,
      callClicks: 0,
      directionRequests: 0,
      conversations: 0,
    },
    daily: [{ date: "2026-08-10", impressions: 0 }],
    raw: {},
  }), false);
});

test("Google Business accepts positive metrics and explicit provider series, including real zero series", () => {
  assert.equal(hasUsableGmbMetrics({ totals: { impressions: 41 }, raw: {} }), true);
  assert.equal(hasUsableGmbMetrics({
    totals: { impressions: 0 },
    raw: {
      multiDailyMetricTimeSeries: [
        { dailyMetricTimeSeries: [{ dailyMetric: "WEBSITE_CLICKS", timeSeries: { datedValues: [] } }] },
      ],
    },
  }), true);
  assert.equal(hasUsableGmbMetrics({ error: "provider unavailable" }), false);
});

test("overview fallback candidates are bounded to the seven-day recovery window", () => {
  const now = Date.parse("2026-08-11T20:00:00.000Z");
  assert.equal(isRecentOverviewCandidate(new Date(now - OVERVIEW_HISTORY_RETENTION_MS + 1).toISOString(), now), true);
  assert.equal(isRecentOverviewCandidate(new Date(now - OVERVIEW_HISTORY_RETENTION_MS - 1).toISOString(), now), false);
});

test("iNrStats keeps a durable last-good source and the cleanup cron retains overview history", () => {
  const overview = read("lib/stats/buildOverview.ts");
  const shared = read("lib/stats/buildOverview.shared.ts");
  const cleanup = read("app/api/cron/cleanup-stats-cache/route.ts");
  const invalidation = read("lib/statsCache.ts");

  assert.match(overview, /source:\s*OVERVIEW_LAST_GOOD_SOURCE/);
  assert.match(overview, /cubeHasUsableData\(payload, requestedCube\)/);
  assert.match(shared, /\[OVERVIEW_LAST_GOOD_SOURCE, OVERVIEW_CACHE_SOURCE\]/);
  assert.match(shared, /if \(cube === "gmb"\) return hasUsableGmbMetrics\(metricsRec\)/);
  assert.match(cleanup, /overviewRetentionCutoff/);
  assert.match(cleanup, /\.neq\("source", OVERVIEW_CACHE_SOURCE\)/);
  assert.match(invalidation, /\.not\("source", "like", "%last_good%"\)/);
});
