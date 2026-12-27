import assert from "node:assert/strict";
import test from "node:test";
import { buildInrAgentEditorialPlan } from "../../lib/inrAgentEditorialPlanning.ts";
import { buildInrAgentEditorialFocusPlan } from "../../lib/inrAgentEditorialVariation.ts";
import { sanitizeInrAgentAutomationSettings } from "../../lib/inrAgentSettings.ts";
import { runtimeModules } from "./runtime-module-loader.mts";

test("reconciliation avoids account context reads only after every compatible focus is settled", async () => {
  const now = new Date("2031-02-01T00:00:00Z");
  const timezone = "Europe/Paris";
  const automation = sanitizeInrAgentAutomationSettings("publish", {
    enabled: true, frequency: "daily", planningHorizonDays: 7, allowedChannels: ["facebook"],
  });
  const slots = buildInrAgentEditorialFocusPlan({ slots: buildInrAgentEditorialPlan({ automation, timezone, now }) });
  assert.ok(slots.length > 1);
  const rows = slots.map(slot => ({
    id: slot.slotKey, status: "completed", scheduled_for: slot.scheduledFor,
    metadata: { editorialPlan: true }, payload: { editorialPlan: { ...slot, state: "ready" } },
  }));
  const reads: string[] = [];
  const load = runtimeModules({
    "@/lib/boosterGenerationContext": { async getBoosterGenerationContext() {
      reads.push("context"); return { business: {}, profile: {}, recentPublications: [] };
    } },
    "@/lib/inrAgentPublicationIdeaLifecycle": {
      async releaseAbandonedInrAgentPublicationIdeas() { reads.push("release"); },
      async loadInrAgentPublicationIdeas() { reads.push("ideas"); return []; },
    },
    "@/lib/inrAgentPublicationOptionAccessServer": { async canUseInrAgentPublicationSettings() { reads.push("rights"); return true; } },
    "@/lib/inrAgentAdminPublishServer": {}, "@/lib/inrAgentValidationEmailDelivery": {},
    "@/lib/notificationWriter": {}, "@/lib/inrAgentEditorialGenerationLease": {},
    "@/lib/dashboardEditionServer": {}, "@/lib/cronAuth": {}, "@/lib/userFacingErrors": {},
  });
  const planner = load<typeof import("../../lib/inrAgentEditorialPlanServer.ts")>("lib/inrAgentEditorialPlanServer.ts");
  const supabase = { from(table: string) {
    reads.push(table);
    return {
      select() { return this; }, eq() { return this; }, gte() { return this; }, order() { return this; },
      async limit() { return { data: table === "inr_agent_actions" ? rows : [], error: null }; },
    };
  } };
  const run = () => planner.reconcileInrAgentEditorialPlan({ now, timezone, automation, supabase, userId: "account" });
  const result = await run();
  assert.equal(result.kept, slots.length);
  assert.deepEqual(reads, ["rights", "inr_agent_actions", "release", "ideas"]);
  reads.length = 0;
  Reflect.deleteProperty(rows[0].payload.editorialPlan, "focus");
  await run();
  assert.deepEqual(reads, ["rights", "inr_agent_actions", "release", "ideas", "context", "publications"]);
});

test("optional context cache backs off on failure but never shares stale database data or blocks invalidation", async (t) => {
  const calls: string[] = [];
  class Redis {
    async get() { calls.push("get"); throw new Error("private cache command"); }
    async set() { calls.push("set"); }
    async del() { calls.push("del"); }
  }
  const load = runtimeModules({
    "@upstash/redis": { Redis }, "@/lib/env": { requireEnv: () => "fixture" },
    "@/lib/upstashMode": { shouldBypassUpstashInCurrentEnv: () => false },
    "@/lib/aiMemory": { normalizeAiMemory: () => ({}) }, "@/lib/dashboardEditionServer": {},
  });
  const context = load<typeof import("../../lib/boosterGenerationContext.ts")>("lib/boosterGenerationContext.ts");
  const key = "__inrcy_booster_context_redis";
  const prior = Object.getOwnPropertyDescriptor(globalThis, key);
  t.after(() => { if (prior) Object.defineProperty(globalThis, key, prior); else Reflect.deleteProperty(globalThis, key); });
  const warnings = t.mock.method(console, "warn", () => {});
  const clock = t.mock.method(Date, "now", () => 1_000);
  const supabase = { from(table: string) {
    let account = "";
    return { select() { return this; }, eq(_column: string, value: string) { account = value; return this; },
      order() { return this; }, limit() { return this; },
      async maybeSingle() { return { data: table === "profiles" ? { account } : {}, error: null }; } };
  } };
  const read = (userId: string) => context.getAiProfessionalGenerationContext({ supabase, userId, edition: "standard" });
  assert.equal((await read("one")).profile?.account, "one");
  assert.equal((await read("two")).profile?.account, "two");
  assert.deepEqual(calls, ["get"]);
  assert.doesNotMatch(JSON.stringify(warnings.mock.calls[0].arguments), /private cache command/);
  await context.invalidateBoosterGenerationContext("one");
  assert.deepEqual(calls, ["get", "del"]);
  clock.mock.mockImplementation(() => 32_000);
  await read("two");
  assert.deepEqual(calls, ["get", "del", "get"]);
});
