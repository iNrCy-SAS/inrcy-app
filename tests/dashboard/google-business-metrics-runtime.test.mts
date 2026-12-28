import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import type * as Google from "../../lib/googleBusiness.ts";

const code = ts.transpileModule(readFileSync("lib/googleBusiness.ts", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const start = new Date("2026-10-01T00:00:00Z");
const end = new Date("2026-10-07T00:00:00Z");

function metrics(responses: Response[], firstReadMs = 0) {
  let now = start.getTime();
  class Clock extends Date {
    static now() { return now; }
  }
  const calls: { url: string; init: RequestInit }[] = [];
  const delays: number[] = [];
  const timeouts: number[] = [];
  const google = {} as typeof Google;
  new Function("require", "exports", "fetch", "Date", "setTimeout", "AbortSignal", code)(
    () => ({}), google,
    async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      if (calls.length === 1) now += firstReadMs;
      const response = responses.shift();
      assert.ok(response, "unexpected call to Google");
      return response;
    },
    Clock,
    (done: () => void, ms: number) => { delays.push(ms); now += ms; done(); },
    { timeout(ms: number) { timeouts.push(ms); return new AbortController().signal; } },
  );
  const run = () => google.gmbFetchDailyMetricsNormalizedWithRecovery({
    accessToken: "fixture", locationName: "accounts/1/locations/123", preferredAccountName: "accounts/1", start, end,
  });
  return { run, calls, delays, timeouts };
}

function failure(status: number, retryAfter?: string) {
  return Response.json({ error: { message: "provider unavailable" } }, {
    status, headers: retryAfter ? { "Retry-After": retryAfter } : {},
  });
}

test("Google Business retries the identical metrics GET once and uses the returned values", async () => {
  for (const retryAfter of ["1", new Date(start.getTime() + 1_000).toUTCString()]) {
    const h = metrics([failure(503, retryAfter), Response.json({
      multiDailyMetricTimeSeries: [{ dailyMetricTimeSeries: [{
        dailyMetric: "CALL_CLICKS",
        timeSeries: { datedValues: [{ date: { year: 2026, month: 10, day: 2 }, value: "11" }] },
      }] }],
    })]);
    const result = await h.run();
    assert.equal(result.metrics.totals.callClicks, 11);
    assert.equal(result.locationName, "locations/123");
    assert.equal(result.accountName, "accounts/1");
    assert.equal(h.calls.length, 2);
    assert.equal(h.calls[0].init.method, "GET");
    assert.equal(new URL(h.calls[0].url).pathname, "/v1/locations/123:fetchMultiDailyMetricsTimeSeries");
    assert.deepEqual(h.calls[1], h.calls[0]);
    assert.equal(h.calls[1].init.signal, h.calls[0].init.signal);
    assert.deepEqual(h.timeouts, [8_000]);
    assert.deepEqual(h.delays, [1_000]);
  }
});

test("persistent Google outages and a subsequent permission error reach the caller with the final status", async () => {
  for (const [first, last] of [[503, 503], [502, 504], [504, 403]]) {
    const h = metrics([failure(first), failure(last)]);
    await assert.rejects(h.run(), { message: `Business Profile Performance API error (${last}): provider unavailable` });
    assert.equal(h.calls.length, 2);
    assert.equal(h.delays.length, 1);
    assert.ok(h.delays[0] > 0 && h.delays[0] < 1_000);
  }
});

test("no retry for access, selection or quota failures, long Retry-After or an exhausted read budget", async () => {
  for (const h of [
    ...[400, 401, 403, 404, 429].map(status => metrics([failure(status)])),
    metrics([failure(503, "60")]),
    metrics([failure(503, "2")], 6_500),
  ]) {
    await assert.rejects(h.run(), /Business Profile Performance API error .*provider unavailable/);
    assert.equal(h.calls.length, 1);
    assert.deepEqual(h.delays, []);
  }
});

test("a broken metrics response after the retry cannot turn into a successful report with zero activity", async () => {
  const unreadable = new Response(new ReadableStream({ start(controller) { controller.error(new Error("download failed")); } }));
  for (const response of [unreadable, new Response("<html>error</html>"), new Response("")]) {
    const h = metrics([failure(503), response]);
    await assert.rejects(h.run(), /download failed|invalid JSON/);
    assert.equal(h.calls.length, 2);
  }
});
