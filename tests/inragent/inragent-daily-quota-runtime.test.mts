import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import * as settings from "../../lib/inrAgentSettings.ts";
import { runtimeModules } from "./runtime-module-loader.mts";

const accountId = "11111111-1111-4111-8111-111111111111";
const actorAuthUserId = "22222222-2222-4222-8222-222222222222";
const source = ts.transpileModule(readFileSync(new URL("../../lib/aiUsageQuota.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

function quotaRuntime(monthlyLimit = 500, evaluate: () => unknown = () => [1]) {
  const calls: Array<{ script: string; keys: string[]; args: Array<string | number> }> = [];
  const logs: unknown[][] = [];
  const recordFailure = (...args: unknown[]) => logs.push(args);
  const context = vm.createContext({ console: { warn: recordFailure, error: recordFailure }, process: { env: { AI_QUOTA_CREDITS_MONTH: String(monthlyLimit) } },
    __inrcy_redis: { async eval(script: string, keys: string[], args: Array<string | number>) { calls.push({ script, keys, args }); return evaluate(); } } });
  const dependencies: Record<string, unknown> = {
    "server-only": {}, "node:crypto": { createHash }, "@upstash/redis": { Redis: class { constructor() { throw new Error("No live Redis access"); } } },
    "next/server": { NextResponse: Response }, "@/lib/env": { requireEnv: () => "isolated-fixture" },
    "@/lib/upstashMode": { shouldBypassUpstashInCurrentEnv: () => false }, "@/lib/roles": { ADMIN_USER_IDS: [] },
    "@/lib/inrAgentSettings": settings,
  };
  const record = { exports: {} as typeof import("../../lib/aiUsageQuota.ts") };
  vm.runInContext(`(function(require,module,exports){${source}\n})`, context)((id: string) => {
    assert.ok(Object.hasOwn(dependencies, id), "Unexpected quota dependency " + id);
    return dependencies[id];
  }, record, record.exports);
  return { api: record.exports, calls, logs };
}

function account() {
  const state = { storedCount: 2, premium: true, unavailable: false, storedUnavailable: false };
  const reads: string[] = [];
  const client = {
    from(table: string) {
      reads.push(table);
      return { select() { return this; }, eq(column: string, value: string) {
        if (column === "user_id") assert.ok(value === accountId || value === actorAuthUserId);
        return this;
      }, async maybeSingle() {
        return table === "profiles" ? { data: { role: "user" }, error: null }
          : { data: { metadata: { publicationsPerDay: state.storedCount } }, error: state.storedUnavailable ? {} : null };
      } };
    },
    async rpc(name: string, args: { p_user_id: string }) {
      assert.equal(name, "inrcy_inr_agent_publication_plan_rights"); assert.equal(args.p_user_id, accountId);
      reads.push("rights");
      return { data: [{ can_use_high_frequency: state.premium, can_publish_without_validation: true }], error: state.unavailable ? {} : null };
    },
  };
  const access = runtimeModules()<typeof import("../../lib/inrAgentPublicationOptionAccessServer.ts")>("lib/inrAgentPublicationOptionAccessServer.ts");
  const count = () => access.resolveInrAgentEditorialQuotaPublicationsPerDay(client as unknown as import("../../lib/inrAgentPublicationOptionAccessServer.ts").InrAgentEditorialQuotaClient, { accountId, actorAuthUserId });
  return { state, client, count, reads };
}

test("the shorter general reservation cannot reduce the lifetime of an active editorial counter", async () => {
  const { api, calls } = quotaRuntime();
  const args = { supabase: account().client, userId: accountId, credits: 2, horizonDays: 15, idempotencyKey: "test-slot" };
  await api.reserveInrAgentEditorialCredits(args);
  await api.reserveAiCredits({ ...args, action: "booster" });
  const [editorial, general] = calls;
  assert.equal(general.keys[3], editorial.keys[1]);
  assert.equal(general.keys[3], "inrcy_aiq:v2:reserved:month:" + accountId);
  assert.equal(general.args[1], 900);
  assert.equal(editorial.args[1], 1800);
  assert.match(general.script, /if i == 1 or redis\.call\('TTL', KEYS\[i\+2\]\) <= markerTtl then\s+redis\.call\('EXPIRE', KEYS\[i\+2\], markerTtl\)\s+end/);
});

test("quota transport and malformed replies block generation without logging Redis payloads", async () => {
  const args = { supabase: account().client, userId: accountId, credits: 2, horizonDays: 15, idempotencyKey: "test-slot" };
  for (const evaluate of [() => { throw new Error("ERR max requests " + accountId + " secret"); }, () => null, () => [false], () => ["unexpected"]]) {
    const { api, logs } = quotaRuntime(500, evaluate);
    for (const response of [await api.reserveInrAgentEditorialCredits(args), await api.reserveAiCredits({ ...args, action: "booster" })]) {
      assert.equal(response.reservation, null);
      assert.equal(response.errorResponse?.status, 503);
      assert.equal(response.errorResponse?.headers.get("Retry-After"), "5");
      const body = await response.errorResponse?.json();
      assert.equal(body.code, "ai_quota_unavailable");
      assert.equal(body.error_code, body.code);
      assert.equal(body.user_message, body.error);
    }
    assert.equal(logs.length, 2);
    assert.ok(!JSON.stringify(logs).includes(accountId));
    assert.doesNotMatch(JSON.stringify(logs), /secret/);
  }
  const { api } = quotaRuntime(500, () => [0, 2, 35, 1, 120]);
  const limited = await api.reserveInrAgentEditorialCredits(args);
  assert.equal(limited.errorResponse?.status, 429);
  assert.equal((await limited.errorResponse?.json()).code, "inr_agent_quota_reached");
});

test("technical horizon ceilings scale by an authorized count while the monthly and per-action quotas stay unchanged", () => {
  const { api } = quotaRuntime();
  for (const [horizon, original] of [[7, 18], [15, 36], [30, 72]]) for (const count of [1, 2, 3]) {
    const policy = api.getInrAgentQuotaPolicy(horizon, count);
    assert.equal(policy.limit, original * count);
    assert.equal(policy.monthlyLimit, 500);
    assert.equal(policy.cycleSeconds, horizon * 86_400);
    assert.equal(api.computeBoosterAiCredits({ imagesForAI: [{}] }), 2);
    assert.equal(api.computeBoosterAiCredits({ mediaType: "video", videoForAI: {} }), 3);
  }
  for (const count of [0, 4, "3", null, undefined]) assert.equal(api.getInrAgentQuotaPolicy(15, count).limit, 36);
  assert.equal(quotaRuntime(100).api.getInrAgentQuotaPolicy(30, 3).limit, 100, "the shared monthly limit always wins");
});

test("quota count comes from the current account's stored setting and fresh rights, never a request count", async () => {
  const f = account();
  assert.equal(await f.count(), 2);
  f.state.storedCount = 1; assert.equal(await f.count(), 1, "a paid-capable account still receives its actual configured count");
  f.state.storedCount = 3; assert.equal(await f.count(), 2, "Premium alone cannot grant the paid third publication");
  f.state.premium = false; assert.equal(await f.count(), 1, "revocation takes effect on the next reservation");
  f.state.premium = true; f.state.unavailable = true; assert.equal(await f.count(), 1);
  f.state.unavailable = false; f.state.storedUnavailable = true; assert.equal(await f.count(), 1);
  assert.ok(f.reads.filter(value => value === "rights").length >= 3);
});

test("reserving a larger authorized calendar preserves shared keys, debit, TTL and idempotent slot identity", async () => {
  const f = account(), { api, calls } = quotaRuntime();
  const args = { supabase: f.client, userId: accountId, credits: 2, horizonDays: 15, idempotencyKey: "same-editorial-slot",
    resolveAuthorizedPublicationsPerDay: f.count };
  const first = await api.reserveInrAgentEditorialCredits(args);
  assert.equal(first.errorResponse, null);
  assert.deepEqual(Array.from(calls[0].args).slice(0, 6), [2, 1800, 500, 72, 30 * 86_400, 15 * 86_400]);
  assert.ok(calls[0].keys.some(key => key === "inrcy_aiq:v2:used:month:" + accountId));
  f.state.premium = false;
  const second = await api.reserveInrAgentEditorialCredits(args);
  assert.equal(second.errorResponse, null);
  assert.equal(calls[1].args[3], 36, "a revoked entitlement restores the original technical ceiling");
  assert.equal(calls[1].args[0], calls[0].args[0]);
  assert.equal(first.reservation?.idempotencyDigest, second.reservation?.idempotencyDigest);
  assert.equal(first.reservation?.credits, second.reservation?.credits);
  await api.commitAiCredits(first.reservation);
  assert.equal(first.reservation?.state, "committed");
  assert.deepEqual(Array.from(calls[2].args).slice(0, 4), [2, 30 * 86_400, 15 * 86_400, 90 * 86_400]);
});
