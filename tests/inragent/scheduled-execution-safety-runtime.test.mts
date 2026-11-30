import assert from "node:assert/strict";
import test from "node:test";
import { runtimeModules } from "./runtime-module-loader.mts";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const account = "11111111-1111-4111-8111-111111111111";
const due = "2020-01-02T10:00:00.000Z";
const version = "2020-01-01T10:00:00.000Z";
const publication = (id = "33333333-3333-4333-8333-333333333333", patch: Row = {}): Row => ({
  id, user_id: account, automation_key: "publish", action_type: "publication", target_tool: "booster", source: "manual",
  title: "Isolated publication", status: "scheduled", attempt_count: 0, executed_at: null, scheduled_at: due, updated_at: version,
  channels: ["facebook"], payload: { kind: "manual_publish_schedule", publishPayload: { source: "booster_scheduled", channels: ["facebook"],
    postByChannel: { facebook: { content: "Selected revision" } }, mediaModeByChannel: { facebook: "none" } } }, ...patch,
});

function harness(initial: Row[], options: { edition?: (id: string) => string; active?: (id: string) => boolean;
  afterSelection?: (rows: Row[]) => void; authorize?: (row: Row, call: number) => boolean | Promise<boolean> } = {}) {
  const rows = structuredClone(initial), writes: Row[] = [], dispatched: Row[] = [], selections: Row[] = [];
  let authorizationCalls = 0;
  const valueAt = (row: Row, key: string): any => key.includes("->") ? key.split(/->>?/).reduce((v, k) => v?.[k], row) ?? null : row[key]; // eslint-disable-line @typescript-eslint/no-explicit-any
  const contains = (actual: unknown, expected: unknown): boolean => expected !== null && typeof expected === "object"
    ? actual != null && typeof actual === "object" && Object.entries(expected).every(([key, value]) => contains((actual as Row)[key], value)) : actual === expected;
  function from(table: string) {
    let patch: Row | null = null, max = Infinity;
    const filters: Array<(row: Row) => boolean> = [], orders: string[] = [];
    const query = {
      select() { return this; }, update(value: Row) { patch = value; return this; },
      eq(key: string, value: unknown) { filters.push(r => valueAt(r, key) === value); return this; },
      is(key: string, value: unknown) { filters.push(r => (valueAt(r, key) ?? null) === value); return this; },
      in(key: string, values: unknown[]) { filters.push(r => values.includes(valueAt(r, key))); return this; },
      lt(key: string, value: string) { filters.push(r => String(r[key]) < value); return this; },
      lte(key: string, value: string) { filters.push(r => Date.parse(r[key]) <= Date.parse(value)); return this; },
      contains(key: string, value: unknown) { filters.push(r => contains(valueAt(r, key), value)); return this; },
      not(key: string, operator: string, value: string) { assert.equal(operator, "cs"); filters.push(r => !contains(valueAt(r, key), JSON.parse(value))); return this; },
      order(key: string) { orders.push(key); return this; }, limit(value: number) { max = value; return this; },
      or(expression: string) {
        const match = /^scheduled_at\.gt\.(.+),and\(scheduled_at\.eq\.(.+),id\.gt\.(.+)\)$/.exec(expression);
        assert.ok(match, expression);
        filters.push(r => Date.parse(r.scheduled_at) > Date.parse(match[1]) || (Date.parse(r.scheduled_at) === Date.parse(match[2]) && r.id > match[3]));
        return this;
      },
      async maybeSingle() { return run(true); },
      then(resolve: (result: ReturnType<typeof run>) => unknown) { return Promise.resolve(run()).then(resolve); },
    };
    function run(single = false) {
      const source = table === "inr_agent_scheduled_actions" ? rows : [];
      const selected = source.filter(r => filters.every(f => f(r))).sort((a, b) => {
        for (const key of orders) { const result = String(a[key]).localeCompare(String(b[key])); if (result) return result; } return 0;
      }).slice(0, max);
      if (patch) { writes.push({ table, patch: structuredClone(patch), ids: selected.map(r => r.id) }); selected.forEach(r => Object.assign(r, structuredClone(patch))); }
      const snapshot = structuredClone(single ? selected[0] ?? null : selected);
      if (!patch && table === "inr_agent_scheduled_actions" && Number.isFinite(max)) {
        selections.push({ ids: selected.map(r => r.id) }); options.afterSelection?.(selected);
      }
      return { data: snapshot, error: null };
    }
    return query;
  }
  const load = runtimeModules({
    "next/server": { NextResponse: Response }, "@/lib/supabaseAdmin": { supabaseAdmin: { from } },
    "@/lib/cronAuth": { isAuthorizedCronRequest: () => true, getAppOriginFromRequest: () => "https://isolated.invalid", buildInternalCronHeaders: () => ({ "Content-Type": "application/json" }) },
    "@/lib/notificationWriter": { insertNotificationOnce: async () => ({ inserted: true }) },
    "@/lib/accountSubscriptionAccess": { getActiveSubscriptionAccountIds: async (ids: string[]) => new Set(ids.filter(id => options.active?.(id) ?? true)) },
    "@/lib/dashboardEditionServer": { getDashboardEditionsForAccountIds: async (ids: string[]) => new Map(ids.map(id => [id, options.edition?.(id) || "premium"])) },
    "@/lib/inrAgentRevisionExpiryServer": { markExpiredPublicationRevisions: async () => 0, recoverInterruptedPublicationRevisions: async () => 0 },
    "@/lib/inrAgentAdminPublishServer": { isInrAgentAdminScheduledPublicationAuthorized: async ({ row }: { row: Row }) => options.authorize?.(row, ++authorizationCalls) ?? true,
      parkInrAgentAdminAutomaticPublications: async () => {} },
  });
  const cron = load<typeof import("../../app/api/cron/inr-agent-scheduled-actions/route.ts")>("app/api/cron/inr-agent-scheduled-actions/route.ts");
  const run = async (suffix = "") => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (_url, init) => { dispatched.push(JSON.parse(String(init?.body))); return Response.json({ ok: true, queued: true, asyncDispatch: true, publicationId: "isolated-durable-publication" }, { status: 202 }); };
    try { const response = await cron.POST(new Request("https://isolated.invalid/api/cron/inr-agent-scheduled-actions" + suffix)); return { response, body: await response.json() }; }
    finally { globalThis.fetch = originalFetch; }
  };
  return { rows, writes, dispatched, selections, run };
}

test("the worker refuses a selected revision when another request postpones, edits or cancels it before claim", async () => {
  for (const concurrent of [{ scheduled_at: "2099-12-01T10:00:00Z", updated_at: "new-revision" }, { scheduled_at: "2099-12-01T10:00:00Z" },
    { updated_at: "new-content-revision", payload: { changed: true } }, { status: "cancelled", updated_at: "cancelled-revision" }]) {
    let changed = false;
    const h = harness([publication()], { afterSelection(rows) { if (!changed) { Object.assign(rows[0], concurrent); changed = true; } } });
    const { response, body } = await h.run();
    assert.equal(response.status, 200); assert.equal(h.dispatched.length, 0); assert.equal(body.results[0].detail, "already_claimed");
    for (const [key, value] of Object.entries(concurrent)) assert.deepEqual(h.rows[0][key], value);
  }
});

test("dry run performs no updates, including stale-claim recovery and subscription suspension", async () => {
  const h = harness([publication("stale", { status: "running" }), publication("inactive", { user_id: "expired" })], { active: id => id !== "expired" });
  const { response, body } = await h.run("?dryRun=1");
  assert.equal(response.status, 200); assert.equal(body.dryRun, true); assert.equal(h.writes.length, 0); assert.equal(h.dispatched.length, 0);
  assert.equal(h.rows[0].status, "running"); assert.equal(h.rows[1].status, "scheduled");
});

test("pagination reaches eligible work behind a full page of incompatible rows and suspends the prefix reversibly", async () => {
  const blocked = Array.from({ length: 20 }, (_, i) => publication("blocked-" + String(i).padStart(2, "0"), { user_id: "basic", source: "automatic", scheduled_at: "2020-01-01T10:00:00.000Z" }));
  const h = harness([...blocked, publication("eligible")], { edition: id => id === "basic" ? "basic" : "premium" });
  const first = await h.run("?max=1");
  assert.equal(first.response.status, 200); assert.equal(h.dispatched.length, 1); assert.equal(h.rows.at(-1)?.status, "done");
  assert.equal(h.selections.length, 2);
  for (const row of h.rows.slice(0, 20)) { assert.equal(row.status, "scheduled"); assert.equal(row.payload.scheduledEligibilityBlocked, true); assert.equal(row.payload.scheduledEligibilityReason, "standard_required"); }
  await h.run("?max=1"); assert.equal(h.dispatched.length, 1, "parked prefix and entrusted publication must not be sent again");
});

test("inactive and downgraded subscriptions retain their schedules and stable publication identity", async () => {
  const h = harness([publication("inactive", { user_id: "expired" }), publication("premium-feature", { user_id: "standard", action_type: "custom", target_tool: "agent" })],
    { active: id => id !== "expired", edition: id => id === "standard" ? "standard" : "premium" });
  await h.run(); assert.equal(h.dispatched.length, 0);
  assert.deepEqual(h.rows.map(r => r.status), ["scheduled", "scheduled"]);
  assert.deepEqual(h.rows.map(r => r.payload.scheduledEligibilityReason), ["subscription_inactive", "premium_required"]);
  assert.deepEqual(h.rows.map(r => r.id), ["inactive", "premium-feature"]);
});

test("an eligibility result cannot overwrite a concurrently edited future schedule", async () => {
  const h = harness([publication()], { active: () => false, afterSelection(rows) { rows[0].updated_at = "new-version"; rows[0].scheduled_at = "2099-01-01T10:00:00Z"; } });
  const { body } = await h.run(); assert.equal(body.results[0].detail, "revision_changed");
  assert.equal(h.rows[0].payload.scheduledEligibilityBlocked, undefined); assert.equal(h.rows[0].scheduled_at, "2099-01-01T10:00:00Z");
});

test("a failed authorization dependency after claim schedules a retry and allows the next publication to run", async () => {
  const h = harness([publication("first"), publication("second")], { authorize(_row, call) { if (call === 2) throw new Error("Temporary authorization outage"); return true; } });
  const { response, body } = await h.run();
  assert.equal(response.status, 200); assert.equal(h.dispatched.length, 1);
  assert.equal(body.results.find((r: Row) => r.scheduledActionId === "first").status, "retried");
  assert.equal(h.rows[0].status, "scheduled"); assert.equal(h.rows[1].status, "done");
  assert.equal(h.rows[1].payload.lastExecution.status, "processing", "durable handoff remains processing, never falsely confirms channel delivery");
});
