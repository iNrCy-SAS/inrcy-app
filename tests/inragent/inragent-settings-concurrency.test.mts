import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { automationSettingsToDbRow, sanitizeInrAgentAutomationSettings } from "../../lib/inrAgentSettings.ts";
import { inrAgentAutomationRevisionFilters, inrAgentAutomationSnapshotMatches } from "../../lib/inrAgentAutomationSnapshot.ts";

type Row = Record<string, unknown>;
type Store = { row: Row | null };
const accountId = "11111111-1111-4111-8111-111111111111";
const clone = <T,>(value: T): T => structuredClone(value);
const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");

// Run production functions with an in-memory database boundary. The assertions
// exercise both timing windows: before the fresh read, and after it before SQL.
function actualFunctions(file: string, names: string[], globals: Row) {
  const ast = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true);
  const nodes = ast.statements.filter((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && names.includes(node.name?.text ?? ""));
  assert.equal(nodes.length, names.length);
  const source = nodes.map((node) => node.getText(ast).replace(/^export /, "")).join("\n");
  const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  return vm.runInNewContext(`${compiled}\n({${names.join(",")}});`, {
    Date, console, ...globals, inrAgentAutomationRevisionFilters, inrAgentAutomationSnapshotMatches,
  }) as Record<string, (...args: unknown[]) => Promise<unknown>>;
}

function database(store: Store, options: { beforeUpdate?: () => void; readError?: Error; updateError?: Error } = {}) {
  return {
    from(table: string) {
      assert.equal(table, "inr_agent_automation_settings");
      let patch: Row | null = null;
      const filters: Array<[string, unknown]> = [];
      const execute = async () => {
        if (!patch) return { data: clone(store.row), error: options.readError ?? null };
        options.beforeUpdate?.();
        if (options.updateError) return { data: null, error: options.updateError };
        const value = (column: string) => column === "metadata->>lastSettingsSavedAt"
          ? (store.row?.metadata as Row | null)?.lastSettingsSavedAt ?? null : store.row?.[column];
        if (!store.row || !filters.every(([column, expected]) => value(column) === expected)) return { data: null, error: null };
        Object.assign(store.row, clone(patch));
        return { data: { user_id: store.row.user_id }, error: null };
      };
      const builder = {
        update(value: Row) { patch = value; return this; },
        select() { return this; },
        eq(column: string, value: unknown) { filters.push([column, value]); return this; },
        is(column: string, value: null) { filters.push([column, value]); return this; },
        maybeSingle: execute,
        then(resolve: (result: unknown) => unknown, reject: (reason: unknown) => unknown) { return execute().then(resolve, reject); },
      };
      return builder;
    },
  };
}

function fixture(key: "publish" | "stats" = "publish") {
  const automation = sanitizeInrAgentAutomationSettings(key, {
    enabled: true, frequency: "weekly", time: "09:00", allowedChannels: ["site_web"],
    metadata: { planningHorizonDays: 7, studioMediaPreferencePercent: 60, lastSettingsSavedAt: "2026-11-28T12:00:00.000Z" },
  });
  return { ...automationSettingsToDbRow(accountId, key, automation), updated_at: "2026-11-28T12:00:00.000Z" } as Row;
}
function newerSave(row: Row) {
  return { ...clone(row), frequency: "three_times_weekly", time: "16:00", next_run_at: "2026-11-30T15:00:00.000Z",
    updated_at: "2026-11-28T12:01:00.000Z",
    metadata: { ...(clone(row.metadata) as Row), planningHorizonDays: 30, studioMediaPreferencePercent: 100,
      lastSettingsSavedAt: "2026-11-28T12:01:00.000Z" } };
}
function cron(store: Store, options: Parameters<typeof database>[1] = {}) {
  return actualFunctions("app/api/cron/inr-agent/route.ts", ["asRecord", "updateAutomationAfterRun"], {
    supabaseAdmin: database(store, options), AUTOMATION_SELECT: "enabled,frequency,time,next_run_at,metadata",
  }).updateAutomationAfterRun;
}
function activation(store: Store, options: Parameters<typeof database>[1] = {}) {
  const client = database(store, options);
  const fn = actualFunctions("lib/inrAgentEditorialPlanServer.ts", ["asRecord", "cleanText", "inrAgentAutomationFromEditorialRow", "pendingEditorialSettings", "activatePendingInrAgentEditorialSettings"], {
    sanitizeInrAgentAutomationSettings, automationSettingsToDbRow,
    canUseInrAgentPublicationSettings: async () => true,
    parkInrAgentAdminAutomaticPublications: async () => { throw new Error("Unexpected parking"); },
  }).activatePendingInrAgentEditorialSettings;
  return (row: Row) => fn({ supabase: client, userId: accountId, row, now: new Date("2026-11-28T12:05:00.000Z") });
}
function pendingFixture() {
  const row = fixture();
  const pending = sanitizeInrAgentAutomationSettings("publish", { enabled: true, frequency: "twice_weekly", time: "10:00", metadata: { planningHorizonDays: 15 } });
  row.metadata = { ...(row.metadata as Row), pendingEditorialSettings: pending, editorialSettingsEffectiveAt: "2026-11-28T00:00:00.000Z" };
  return row;
}

test("cron preserves a newer user save made during generation", async () => {
  const snapshot = fixture(), store = { row: newerSave(snapshot) };
  const expected = clone(store.row);
  assert.equal(await cron(store)(snapshot, "2026-11-30T08:00:00.000Z", { lastCronStatus: "success" }), false);
  assert.deepEqual(store.row, expected);
});

test("cron CAS preserves a save committed between its fresh read and UPDATE", async () => {
  const snapshot = fixture(), store: Store = { row: clone(snapshot) }, saved = newerSave(snapshot);
  const update = cron(store, { beforeUpdate: () => { store.row = clone(saved); } });
  assert.equal(await update(snapshot, "2026-11-30T08:00:00.000Z", { lastCronStatus: "success" }), false);
  assert.deepEqual(store.row, saved);
});

test("cron bookkeeping works after its endpoint advances execution timestamps", async () => {
  const snapshot = fixture("stats"), store: Store = { row: { ...clone(snapshot), updated_at: "2026-11-28T12:02:00.000Z", last_executed_at: "2026-11-28T12:02:00.000Z" } };
  assert.equal(await cron(store)(snapshot, "2026-12-01T08:00:00.000Z", { lastCronStatus: "success" }), true);
  assert.equal(store.row?.next_run_at, "2026-12-01T08:00:00.000Z");
  assert.equal((store.row?.metadata as Row).lastCronStatus, "success");
  assert.equal((store.row?.metadata as Row).planningHorizonDays, 7);
});

test("cron reports read and update failures instead of swallowing them", async () => {
  const snapshot = fixture(), store = { row: clone(snapshot) }, failure = new Error("database unavailable");
  await assert.rejects(cron(store, { readError: failure })(snapshot, null, {}), /database unavailable/);
  await assert.rejects(cron(store, { updateError: failure })(snapshot, null, {}), /database unavailable/);
});

test("deferred activation preserves newer saved settings before its fresh read", async () => {
  const snapshot = pendingFixture(), store = { row: newerSave(snapshot) }, saved = clone(store.row);
  const result = await activation(store)(snapshot) as { activated: boolean; contended: boolean };
  assert.equal(result.activated, false);
  assert.equal(result.contended, true);
  assert.deepEqual(store.row, saved);
});

test("deferred activation CAS preserves a save between read and UPDATE", async () => {
  const snapshot = pendingFixture(), store: Store = { row: clone(snapshot) }, saved = newerSave(snapshot);
  const result = await activation(store, { beforeUpdate: () => { store.row = clone(saved); } })(snapshot) as { activated: boolean; contended: boolean };
  assert.equal(result.activated, false);
  assert.equal(result.contended, true);
  assert.deepEqual(store.row, saved);
});

test("unchanged deferred settings activate and remove deferred metadata", async () => {
  const snapshot = pendingFixture(), store = { row: clone(snapshot) };
  const result = await activation(store)(snapshot) as { activated: boolean; contended: boolean };
  assert.equal(result.activated, true);
  assert.equal(result.contended, false);
  assert.equal(store.row.frequency, "twice_weekly");
  assert.equal(store.row.time, "10:00");
  assert.equal((store.row.metadata as Row).pendingEditorialSettings, undefined);
});

test("deferred activation surfaces database failures", async () => {
  const snapshot = pendingFixture(), store = { row: clone(snapshot) }, failure = new Error("write denied");
  await assert.rejects(activation(store, { readError: failure })(snapshot), /write denied/);
  await assert.rejects(activation(store, { updateError: failure })(snapshot), /write denied/);
});

test("manual stats report cannot restore an outdated next run", async () => {
  const snapshot = fixture("stats"), store = { row: newerSave(snapshot) }, expected = clone(store.row);
  const update = actualFunctions("app/api/agent/actions/send-stats-report/route.ts", ["updateStatsAutomationAfterReport"], {
    supabaseAdmin: database(store), STATS_AUTOMATION_SELECT: "metadata,next_run_at,updated_at",
    computeNextScheduledRun: () => "2026-12-01T08:00:00.000Z",
  }).updateStatsAutomationAfterReport;
  const automation = sanitizeInrAgentAutomationSettings("stats", { enabled: true, nextRunAt: "2026-11-30T08:00:00.000Z" });
  assert.equal(await update({ userId: accountId, snapshot, automation, isCron: false, preparedAt: "2026-11-28T12:00:00.000Z", completedAt: "2026-11-28T12:02:00.000Z" }), false);
  assert.deepEqual(store.row, expected);
});

test("manual stats CAS protects a new schedule saved after its fresh read", async () => {
  const snapshot = fixture("stats"), store: Store = { row: clone(snapshot) }, saved = newerSave(snapshot);
  const update = actualFunctions("app/api/agent/actions/send-stats-report/route.ts", ["updateStatsAutomationAfterReport"], {
    supabaseAdmin: database(store, { beforeUpdate: () => { store.row = clone(saved); } }), STATS_AUTOMATION_SELECT: "metadata,next_run_at,updated_at",
    computeNextScheduledRun: () => "2026-12-01T08:00:00.000Z",
  }).updateStatsAutomationAfterReport;
  const automation = sanitizeInrAgentAutomationSettings("stats", { enabled: true });
  assert.equal(await update({ userId: accountId, snapshot, automation, isCron: false, preparedAt: "2026-11-28T12:00:00.000Z", completedAt: "2026-11-28T12:02:00.000Z" }), false);
  assert.deepEqual(store.row, saved);
});

async function actualGlobalSync(args: { hasEnabledAutomation: boolean; enabled: boolean; revision: string }) {
  const file = "app/api/cron/inr-agent-editorial-plan/route.ts";
  const ast = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true);
  let branch: ts.IfStatement | undefined;
  const find = (node: ts.Node) => {
    if (ts.isIfStatement(node) && node.expression.getText(ast) === "activation.activated") branch = node;
    ts.forEachChild(node, find);
  };
  find(ast); assert.ok(branch, "Actual post-activation global synchronization");
  const global = { user_id: accountId, global_enabled: args.enabled, updated_at: args.revision };
  let writes = 0;
  const client = {
    from(table: string) {
      let patch: Row | null = null;
      const filters: Array<[string, unknown]> = [];
      const execute = async () => {
        if (table === "inr_agent_automation_settings") return { data: args.hasEnabledAutomation ? [{ automation_key: "publish" }] : [], error: null };
        assert.equal(table, "inr_agent_settings");
        if (!patch || !filters.every(([key, value]) => global[key as keyof typeof global] === value)) return { data: null, error: null };
        Object.assign(global, clone(patch)); writes += 1;
        return { data: { user_id: accountId }, error: null };
      };
      return {
        select() { return this; }, update(value: Row) { patch = value; return this; },
        eq(key: string, value: unknown) { filters.push([key, value]); return this; }, limit() { return this; }, maybeSingle: execute,
        then(resolve: (result: unknown) => unknown, reject: (reason: unknown) => unknown) { return execute().then(resolve, reject); },
      };
    },
  };
  const source = `async function run(){ const reconciliations = []; for(const row of [{user_id: accountId}]){ const activation = {activated:true}; ${branch.getText(ast)} } return reconciliations; } run();`;
  const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const result = await vm.runInNewContext(compiled, { Date, accountId, supabaseAdmin: client, settingsRevisionByUser: new Map([[accountId, "2026-11-28T12:00:00.000Z"]]) });
  return { global, writes, result };
}

test("editorial activation never re-enables an account switched off by its user", async () => {
  const { global, writes } = await actualGlobalSync({ hasEnabledAutomation: true, enabled: false, revision: "2026-11-28T12:01:00.000Z" });
  assert.equal(global.global_enabled, false);
  assert.equal(writes, 0);
});

test("global OFF synchronization uses CAS and preserves a newer global save", async () => {
  const { global, writes, result } = await actualGlobalSync({ hasEnabledAutomation: false, enabled: true, revision: "2026-11-28T12:01:00.000Z" });
  assert.equal(global.global_enabled, true);
  assert.equal(writes, 0);
  assert.equal(result[0].reason, "settings_changed_during_activation");
  const unchanged = await actualGlobalSync({ hasEnabledAutomation: false, enabled: true, revision: "2026-11-28T12:00:00.000Z" });
  assert.equal(unchanged.global.global_enabled, false);
  assert.equal(unchanged.writes, 1);
});

test("snapshot comparison respects JSONB key order and revision filters stay small", () => {
  assert.equal(inrAgentAutomationSnapshotMatches({ metadata: { a: 1, nested: { c: 3, b: 2 } } }, { metadata: { nested: { b: 2, c: 3 }, a: 1 } }), true);
  const filters = inrAgentAutomationRevisionFilters({ updated_at: "2026-11-28T12:00:00.000Z", metadata: { publicationIdeas: Array(40).fill("x".repeat(2000)) } });
  assert.ok(JSON.stringify(filters).length < 200);
  assert.throws(() => inrAgentAutomationRevisionFilters({}), /REVISION_MISSING/);
});
