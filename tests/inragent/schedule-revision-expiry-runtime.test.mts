import assert from "node:assert/strict";
import test from "node:test";
import { runtimeModules } from "./runtime-module-loader.mts";

type Row = Record<string, unknown>;
const nowIso = "2099-12-19T12:00:00.000Z";
const old = "2099-12-18T12:00:00.000Z";
const future = "2099-12-20T12:00:00.000Z";
function fixture({ dates = [{ channel: "facebook", scheduledAt: old }], summary = old, race = false,
  selection = {} as Row, targetChannels = ["facebook"] } = {}) {
  const row: Row = { id: "source", user_id: "account", automation_key: "publish", action_type: "publication", target_tool: "booster",
    status: "pending_validation", updated_at: "original-version", scheduled_for: summary, target_channels: targetChannels,
    metadata: { editorialPlan: false }, payload: { selectedChannels: targetChannels, ...selection,
      publicationRevisionReview: { required: true, scheduleSelections: dates } } };
  const writes: Row[] = [];
  const contains = (actual: unknown, expected: unknown): boolean => expected !== null && typeof expected === "object"
    ? actual !== null && typeof actual === "object" && Object.entries(expected).every(([key, value]) => contains((actual as Row)[key], value))
    : actual === expected;
  const db = { from(table: string) {
    assert.equal(table, "inr_agent_actions");
    const filters: Array<(value: Row) => boolean> = []; let patch: Row | undefined;
    const run = () => {
      const matches = filters.every(filter => filter(row));
      if (patch) { if (matches) { writes.push(patch); Object.assign(row, structuredClone(patch)); } return { data: matches ? structuredClone(row) : null, error: null }; }
      const data = matches ? [structuredClone(row)] : [];
      if (race) row.updated_at = "concurrent-new-content";
      return { data, error: null };
    };
    const query = {
      select() { return query; }, order() { return query; }, limit() { return query; },
      eq(key: string, value: unknown) { filters.push(candidate => candidate[key] === value); return query; },
      contains(key: string, value: unknown) { filters.push(candidate => contains(candidate[key], value)); return query; },
      not(key: string, operator: string, value: string) { assert.equal(operator, "cs"); filters.push(candidate => !contains(candidate[key], JSON.parse(value))); return query; },
      update(value: Row) { patch = value; return query; },
      async maybeSingle() { return run(); }, then(resolve: (result: ReturnType<typeof run>) => unknown) { return Promise.resolve(run()).then(resolve); },
    }; return query;
  } };
  const service = runtimeModules()<typeof import("../../lib/inrAgentRevisionExpiryServer.ts")>("lib/inrAgentRevisionExpiryServer.ts");
  return { row, writes, expire: (dryRun = false) => service.markExpiredPublicationRevisions({ supabase: db, nowIso, dryRun }) };
}

test("an expired revision outside the editorial plan stays pending and explicitly requires new dates", async () => {
  const h = fixture();
  assert.equal(await h.expire(), 1);
  assert.equal(h.row.status, "pending_validation");
  assert.match(String(h.row.last_error), /nouvelles dates/);
  assert.equal(((h.row.payload as Row).publicationRevisionReview as Row).needsReschedule, true);
  assert.equal(await h.expire(), 0, "already marked rows cannot starve the next batch");
  assert.equal(h.writes.length, 1);
});

test("a stale parent summary or expired excluded channel cannot expire the remaining valid schedule", async () => {
  for (const options of [
    { dates: [{ channel: "facebook", scheduledAt: future }] },
    { dates: [{ channel: "facebook", scheduledAt: future }, { channel: "instagram", scheduledAt: old }],
      targetChannels: ["facebook", "instagram"], selection: { publicationChannelSelection: { version: 1, excludedChannels: ["instagram"] } } },
  ]) {
    const h = fixture(options); assert.equal(await h.expire(), 0); assert.equal(h.writes.length, 0);
  }
});

test("expiry dry-run performs no writes and its CAS never overwrites a concurrent replacement", async () => {
  const h = fixture(); const before = structuredClone(h.row);
  assert.equal(await h.expire(true), 1); assert.deepEqual(h.row, before); assert.equal(h.writes.length, 0);
  const racing = fixture({ race: true });
  assert.equal(await racing.expire(), 0); assert.equal(racing.row.updated_at, "concurrent-new-content"); assert.equal(racing.writes.length, 0);
});
