import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";
import type * as Kling from "../../lib/aiVideoKlingApi.ts";

function fixture(t: TestContext) {
  const env = {
    KLING_API_KEY: "synthetic-provider", VERCEL_PROJECT_ID: "synthetic-project", VERCEL_ENV: "production",
    VERCEL_TARGET_ENV: "production", KV_REST_API_URL: "https://kv.invalid", KV_REST_API_TOKEN: "synthetic-token",
  };
  for (const [key, value] of Object.entries(env)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
  }
  const cache = new Map<string, number>();
  const calls: Array<{ key: string; args?: number[] }> = [];
  const signals: AbortSignal[] = [];
  const mode = { bypass: false, unavailable: false, hanging: false };
  class Redis {
    constructor(options: { signal: AbortSignal }) { signals.push(options.signal); }
    async get(key: string) {
      calls.push({ key });
      if (mode.unavailable) throw new Error("offline");
      if (mode.hanging) return new Promise(() => {});
      return cache.get(key);
    }
    async eval(_script: string, [key]: string[], args: number[]) {
      calls.push({ key, args });
      if (mode.unavailable) throw new Error("offline");
      if (mode.hanging) return new Promise(() => {});
      if (Math.abs(cache.get(key) ?? 0) <= Math.abs(args[0])) cache.set(key, args[0]);
      return cache.get(key);
    }
  }
  const worker = () => runtimeModules({
    "@upstash/redis": { Redis },
    "@/lib/upstashMode": { shouldBypassUpstashInCurrentEnv: () => mode.bypass },
  })<typeof Kling>("lib/aiVideoKlingApi.ts");
  let submissions = 0;
  const submit = async (api: typeof Kling, code: number, status = "submitted", apiKey = env.KLING_API_KEY) => {
    const client = api.createKlingApiClient({ apiKey, fetch: async () => {
      submissions++;
      return Response.json({ code, data: { id: "synthetic-clip", status } }, { status: code ? 429 : 200 });
    } });
    const promise = client.submitVideo({ contents: [], settings: { resolution: "720p", aspect_ratio: "9:16", duration: 8, audio: "native" },
      options: { external_task_id: "synthetic-request" } });
    if (code) await assert.rejects(promise, { upstreamCode: code, uncertain: false });
    else assert.equal((await promise).id, "synthetic-clip");
  };
  return { worker, submit, cache, mode, calls, signals, submissions: () => submissions };
}

test("Kling balance refusals and recoveries propagate across workers only for the same project, environment and provider key", async t => {
  const h = fixture(t), first = h.worker(), second = h.worker();
  await h.submit(first, 1302);
  await h.submit(first, 1101, "submitted", "other-key");
  assert.equal(h.calls.length, 0);
  await h.submit(first, 1102);
  assert.equal(await second.isKlingVideoBalanceUnavailable(), true);
  assert.match(h.calls[0].key, /^inrcy:kling:balance:v1:[0-9a-f]{64}$/);
  assert.equal(h.calls[0].args?.[1], 30 * 60_000);
  assert.doesNotMatch(JSON.stringify(h.calls), /synthetic|production|other-key/);
  for (const key of ["VERCEL_ENV", "VERCEL_TARGET_ENV", "VERCEL_PROJECT_ID", "KLING_API_KEY"]) {
    const previous = process.env[key]!;
    process.env[key] = "different";
    assert.equal(await first.isKlingVideoBalanceUnavailable(), false);
    process.env[key] = previous;
  }
  await h.submit(second, 0, "failed");
  assert.equal(await first.isKlingVideoBalanceUnavailable(), true);
  await h.submit(second, 0);
  assert.equal(await first.isKlingVideoBalanceUnavailable(), false);
  h.mode.unavailable = true;
  assert.equal(await first.isKlingVideoBalanceUnavailable(), false);
  assert.equal(h.submissions(), 5);
});

test("disabled or failing KV keeps a local expiry and a stale shared refusal cannot override a newer acceptance", async t => {
  const h = fixture(t), first = h.worker(), second = h.worker();
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  h.mode.bypass = true;
  await h.submit(first, 1101);
  assert.equal(await first.isKlingVideoBalanceUnavailable(), true);
  assert.equal(await second.isKlingVideoBalanceUnavailable(), false);
  assert.equal(h.calls.length, 0);
  h.mode.bypass = false;
  await h.submit(first, 1101);
  now += 1_000;
  h.mode.unavailable = true;
  await h.submit(second, 0);
  h.mode.unavailable = false;
  assert.equal(await second.isKlingVideoBalanceUnavailable(), false);
  assert.equal(await first.isKlingVideoBalanceUnavailable(), true);
  now += 30 * 60_000;
  assert.equal(await first.isKlingVideoBalanceUnavailable(), false);
  assert.equal(await h.worker().isKlingVideoBalanceUnavailable(), false);
});

test("a stalled Redis command is aborted without delaying indefinitely, losing a refusal or repeating a submission", { timeout: 5000 }, async t => {
  const h = fixture(t), first = h.worker();
  h.mode.hanging = true;
  await h.submit(first, 1102);
  assert.equal(await first.isKlingVideoBalanceUnavailable(), true);
  await h.submit(first, 0);
  assert.equal(h.submissions(), 2);
  assert.equal(h.signals.length, 3);
  assert.ok(h.signals.every(signal => signal.aborted));
});
