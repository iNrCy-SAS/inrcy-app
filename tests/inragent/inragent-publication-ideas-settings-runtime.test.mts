import assert from "node:assert/strict";
import test from "node:test";
import { runtimeModules } from "./runtime-module-loader.mts";
import { normalizeInrAgentPublicationIdeas, sanitizeInrAgentAutomationSettings } from "../../lib/inrAgentSettings.ts";

type Row = Record<string, unknown>;
const accountId = "11111111-1111-4111-8111-111111111111";

function fixture(metadata: Row, contended = false) {
  const row: Row = { user_id: accountId, automation_key: "publish", enabled: true,
    frequency: "weekly", time: "09:00", updated_at: "2026-11-28T12:00:00.000Z", metadata: structuredClone(metadata) };
  const writes: Row[] = [];
  const reconciliations: Row[] = [];
  const client = {
    from(table: string) {
      const filters: Array<[string, unknown]> = [];
      let patch: Row | undefined;
      return {
        select() { return this; },
        eq(column: string, value: unknown) { filters.push([column, value]); return this; },
        update(value: Row) {
          patch = value;
          if (contended) row.updated_at = "2026-11-28T12:00:01.000Z";
          return this;
        },
        async maybeSingle() {
          assert.ok(filters.some(([column, value]) => column === "user_id" && value === accountId));
          if (table === "inr_agent_settings") return { data: { timezone: "Europe/Paris", tone: "professional" }, error: null };
          assert.equal(table, "inr_agent_automation_settings");
          assert.ok(filters.some(([column, value]) => column === "automation_key" && value === "publish"));
          if (patch) {
            assert.ok(filters.some(([column]) => column === "updated_at"), "the settings version must guard the UPDATE");
            if (!filters.every(([column, value]) => row[column] === value)) return { data: null, error: null };
            Object.assign(row, structuredClone(patch));
            writes.push(structuredClone(patch));
          }
          return { data: structuredClone(row), error: null };
        },
      };
    },
  };
  const load = runtimeModules({
    "next/server": { NextResponse: { json: (value: unknown, init?: ResponseInit) => Response.json(value, init) } },
    "@/lib/requireUser": { requireUser: async () => ({ errorResponse: null, activeUserId: accountId }) },
    "@/lib/supabaseAdmin": { supabaseAdmin: client },
    "@/lib/observability/withApi": { withApi: (handler: unknown) => handler },
    "@/lib/inrAgentPublicationIdeaLifecycle": { loadInrAgentPublicationIdeas: async ({ userId }: { userId: string }) => { assert.equal(userId, accountId); return []; } },
    "@/lib/inrAgentEditorialPlanServer": {
      inrAgentAutomationFromEditorialRow: (value: Row) => value,
      reconcileInrAgentEditorialPlan: async (value: Row) => { reconciliations.push(value); },
    },
  });
  const route = load<{ PATCH(request: Request): Promise<Response> }>("app/api/agent/publication-ideas/route.ts");
  return { row, writes, reconciliations, save: (ideas: string[]) => route.PATCH(new Request("http://isolated.test/api/agent/publication-ideas", {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ publicationIdeas: ideas }),
  })) };
}

test("saving ideas updates both current and deferred settings without changing the calendar or media preferences", async () => {
  const previous = { publicationIdeas: ["Ancienne idée"], editorialSettingsEffectiveAt: "2026-12-01T00:00:00.000Z",
    preferredMediaSource: "image_bank", pendingEditorialSettings: { enabled: true, frequency: "twice_weekly", time: "14:00",
      allowedChannels: ["facebook", "linkedin"], metadata: { publicationIdeas: ["Idée du prochain cycle"], planningHorizonDays: 30,
        preferredMediaSource: "ai_generation", scheduleSlots: [{ dayOfWeek: 1, time: "14:00" }, { dayOfWeek: 4, time: "17:00" }] } } };
  const h = fixture(previous), submitted = ["Nos nouvelles prestations", "Les coulisses"];
  const response = await h.save(submitted);
  assert.equal(response.status, 200);
  const ideas = normalizeInrAgentPublicationIdeas(submitted);
  const metadata = h.row.metadata as Row;
  assert.deepEqual(metadata, { ...previous, publicationIdeas: ideas, pendingEditorialSettings: {
    ...previous.pendingEditorialSettings, metadata: { ...previous.pendingEditorialSettings.metadata, publicationIdeas: ideas },
  } });
  const nextCycle = sanitizeInrAgentAutomationSettings("publish", metadata.pendingEditorialSettings as Parameters<typeof sanitizeInrAgentAutomationSettings>[1]);
  assert.deepEqual(nextCycle.metadata.publicationIdeas, ideas, "activation must keep the ideas just saved");
  assert.equal(nextCycle.preferredMediaSource, "ai_generation");
  assert.equal(h.writes.length, 1);
  assert.equal(h.reconciliations.length, 1);
});

test("saving ideas without a deferred cycle does not create one", async () => {
  for (const previous of [{ planningHorizonDays: 15 }, { pendingEditorialSettings: null }, { pendingEditorialSettings: [] }]) {
    const h = fixture(previous);
    assert.equal((await h.save(["Notre équipe"])).status, 200);
    assert.deepEqual(h.row.metadata, { ...previous, publicationIdeas: normalizeInrAgentPublicationIdeas(["Notre équipe"]) });
  }
});

test("a concurrent settings change rejects the ideas save instead of overwriting either cycle", async () => {
  const metadata = { publicationIdeas: ["Active"], pendingEditorialSettings: { frequency: "weekly", metadata: { publicationIdeas: ["Différée"] } } };
  const h = fixture(metadata, true), response = await h.save(["Nouvelle"]);
  assert.equal(response.status, 409);
  assert.equal((await response.json()).code, "INR_AGENT_IDEAS_STALE");
  assert.deepEqual(h.row.metadata, metadata);
  assert.equal(h.writes.length, 0);
  assert.equal(h.reconciliations.length, 0);
});
