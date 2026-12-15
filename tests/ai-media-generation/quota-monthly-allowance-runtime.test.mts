import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const ACCOUNT = "11111111-1111-4111-8111-111111111111";
const ACTOR = "22222222-2222-4222-8222-222222222222";
const source = ts.transpileModule(readFileSync(new URL("../../app/api/media-generation/quota/route.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

function harness(options: { allowance?: unknown; error?: boolean; reject?: boolean; shared?: number; unauthorized?: boolean } = {}) {
  const reads: unknown[] = [];
  const quota = { accountId: ACCOUNT, creditsReady: true, credits: { unit: "credit", limit: 5290, remaining: 2700, ...(options.shared === undefined ? {} : { sharedPool: { memberCount: 2, monthlyLimit: options.shared } }) } };
  const dependencies: Record<string, unknown> = {
    "next/server": { NextResponse: Response },
    "@/lib/dashboardEditionServer": { getDashboardEditionForAccountId: async (accountId: string) => { assert.equal(accountId, ACCOUNT); return "premium"; } },
    "@/lib/supabaseAdmin": { supabaseAdmin: { rpc: async (name: string, args: unknown) => {
      reads.push({ name, args });
      if (options.reject) throw new Error("Unavailable monthly allowance");
      return { data: [{ base_limit: options.allowance ?? 1390 }], error: options.error ? { code: "PGRST202" } : null };
    } } },
    "@/lib/aiMediaGenerationQuota": { AiMediaGenerationQuotaError: class extends Error {}, getAiMediaQuotaSnapshot: async (args: unknown) => { reads.push(args); return quota; } },
    "@/lib/aiMediaQuotaPresentation": { presentAiMediaQuota: (value: unknown) => value },
    "@/lib/aiMediaVideoEntitlementServer": { getAiMediaVideoEntitlement: async () => ({ maxDurationSeconds: 30 }) },
    "@/lib/aiUsageQuota": { isAdminUserForAi: async () => false },
    "@/lib/multicompte/server": { getCurrentInrcyAccountScope: async () => options.unauthorized ? null : ({ supabase: {}, scope: { authUserId: ACTOR, activeUserId: ACCOUNT } }) },
    "@/lib/aiMediaImageBrandContextServer": { loadAiMediaImageBrandContext: async () => ({ companyName: "Entreprise" }) },
  };
  const record = { exports: {} as { GET: () => Promise<Response> } };
  vm.runInNewContext(`(function(require,module,exports){${source}\n})`, { console })((name: string) => {
    assert.ok(name in dependencies, `Unexpected dependency ${name}`);
    return dependencies[name];
  }, record, record.exports);
  return { ...record.exports, reads };
}

test("monthly allowance uses the active establishment's retained contract independently of rollover and balance", async () => {
  const h = harness();
  const response = await h.GET();
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.quota.monthlyCredits, 1390);
  assert.equal(body.quota.credits.limit, 5290);
  assert.equal(body.quota.credits.remaining, 2700);
  assert.deepEqual(JSON.parse(JSON.stringify(h.reads)), [
    { accountId: ACCOUNT, actorAuthUserId: ACTOR, edition: "premium", includeSharedPoolContext: true },
    { name: "ai_media_credit_plan", args: { p_account_id: ACCOUNT, p_edition: "premium" } },
  ]);
  assert.match(response.headers.get("Cache-Control") ?? "", /private, no-store/);
});

test("a verified shared pool's monthly allowance takes precedence over an individual commercial default", async () => {
  const body = await (await harness({ allowance: 2530, shared: 415 }).GET()).json();
  assert.equal(body.quota.monthlyCredits, 415);
  assert.equal(body.quota.credits.sharedPool.memberCount, 2);
});

test("an unavailable or malformed optional allowance does not invent a catalogue quota or block the wallet", async () => {
  for (const options of [{ error: true }, { reject: true }, { allowance: -1 }, { allowance: "2530" }, { allowance: 1.5 }]) {
    const response = await harness(options).GET();
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.quota.monthlyCredits, null);
    assert.equal(body.quota.credits.remaining, 2700);
  }
  assert.equal((await (await harness({ allowance: 0 }).GET()).json()).quota.monthlyCredits, 0);
});

test("an unauthenticated allowance read never contacts account storage", async () => {
  const h = harness({ unauthorized: true });
  assert.equal((await h.GET()).status, 401);
  assert.equal(h.reads.length, 0);
});
