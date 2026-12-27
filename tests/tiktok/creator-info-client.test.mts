import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";
import { readTiktokCreatorInfo } from "../../app/dashboard/booster/publier/tiktokCreatorInfoClient.ts";

const creator = (limit: number | null, accountKey = "creator") => Response.json({
  ok: true, creatorInfo: { accountKey, maxVideoDurationSeconds: limit, privacyLevelOptions: ["SELF_ONLY"] },
});
const failure = (status: number, retryAfter?: string) =>
  new Response(null, { status, headers: retryAfter ? { "Retry-After": retryAfter } : {} });

function fixture(t: TestContext, response: (attempt: number) => Response | Promise<Response>) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.UTC(2026, 11, 27) });
  let attempts = 0;
  const controller = new AbortController();
  const requests: Array<[unknown, string | undefined, string | undefined]> = [];
  t.mock.method(globalThis, "fetch", async (input: unknown, init: RequestInit) => {
    requests.push([input, init.method, init.cache]);
    return response(++attempts);
  });
  const options = { accountId: t.name, actorId: "actor", signal: controller.signal, video: true, isCurrent: () => true };
  return { requests, controller, options, count: () => attempts };
}

for (const header of ["30", "Sun, 27 Dec 2026 00:00:30 GMT"]) {
  test("creator info respects Retry-After " + header + " and retries only the read", async t => {
    const h = fixture(t, n => n === 1 ? failure(503, header) : creator(90));
    const result = readTiktokCreatorInfo(h.options);
    await setImmediate();
    t.mock.timers.tick(29_999);
    await setImmediate();
    assert.equal(h.count(), 1);
    t.mock.timers.tick(1);
    assert.equal((await result).maxVideoDurationSeconds, 90);
    assert.deepEqual(h.requests, Array(2).fill(["/api/integrations/tiktok/creator-info", "GET", "no-store"]));
  });
}

test("no automatic retry for account denial, and a long provider cooldown never gets shortened", async t => {
  const h = fixture(t, n => failure([401, 403, 409, 429][n - 1], "300"));
  for (let i = 0; i < 5; i++) await assert.rejects(readTiktokCreatorInfo(h.options), /load_failed/);
  assert.equal(h.count(), 4);
});

test("stop after two transient failures and do not accept an unknown account limit", async t => {
  const h = fixture(t, n => n === 1 ? Promise.reject(new TypeError("network")) : creator(null));
  const result = assert.rejects(readTiktokCreatorInfo(h.options), /load_failed/);
  await setImmediate();
  t.mock.timers.tick(1_000);
  await result;
  t.mock.timers.tick(90_000);
  assert.equal(h.count(), 2);
  assert.equal((await readTiktokCreatorInfo({ ...h.options, video: false })).maxVideoDurationSeconds, null);
});

test("a changed identity invalidates both the in-flight response and retries", async t => {
  const h = fixture(t, n => n === 1 ? creator(null) : creator(90, "different"));
  const result = assert.rejects(readTiktokCreatorInfo(h.options), /load_failed/);
  await setImmediate();
  t.mock.timers.tick(1000);
  await result;
  let current = true;
  const inFlight = readTiktokCreatorInfo({ ...h.options, isCurrent: () => current });
  current = false;
  await assert.rejects(inFlight, { name: "AbortError" });
  await assert.rejects(readTiktokCreatorInfo({ ...h.options, actorId: "" }), { name: "AbortError" });
  assert.equal(h.count(), 3);
});

test("closing the review cancels a pending retry, independently of other accounts", async t => {
  const h = fixture(t, n => n === 1 ? failure(429, "60") : creator(120));
  const result = assert.rejects(readTiktokCreatorInfo(h.options), { name: "AbortError" });
  await setImmediate();
  h.controller.abort();
  await result;
  const other = await readTiktokCreatorInfo({ ...h.options, accountId: "other", signal: new AbortController().signal });
  assert.equal(other.maxVideoDurationSeconds, 120);
  t.mock.timers.tick(90_000);
  assert.equal(h.count(), 2);
});
