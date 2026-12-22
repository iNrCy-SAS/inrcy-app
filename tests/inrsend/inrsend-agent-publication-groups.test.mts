import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import * as workflow from "../../lib/inrcyWorkflow.ts";
import * as grouping from "../../lib/inrsend/agentPublicationGroups.ts";
import * as deletions from "../../lib/inrsend/instagramDeletionStatus.ts";
import * as storage from "../../lib/inrsend/historyStorageUrls.ts";

const id = (n: number) => "10000000-0000-f000-a000-" + String(n).padStart(12, "0");
const channels = ["site_web", "x", "youtube_shorts", "pinterest", "facebook", "inr_search", "gmb", "threads", "instagram"];
const actionId = id(1234);
const time = (second: number) => new Date(Date.UTC(2026, 11, 22, 17, 0, second)).toISOString();
const common = { automation_key: "publish", action_type: "publication", target_tool: "booster" };

function fixture(names = channels) {
  const schedules = names.map((channel, i) => ({
    ...common, id: id(100 + i), status: "done", source: "automatic", channels: [channel], scheduled_at: time(0),
    payload: { sourceActionId: actionId, publishPayload: { inrAgentActionId: actionId }, lastExecution: { publicationId: id(i) } },
  }));
  const action = { ...common, id: actionId, payload: { scheduledExecution: { scheduledActionIds: schedules.map(row => row.id) } } };
  const events = names.map((channel, i) => {
    const post = { title: "Titre " + channel, content: "Contenu " + channel };
    return { id: id(i), created_at: time(23 - i), module: "booster", type: "publish", payload: {
      publication_id: id(i), status: "completed", mediaType: "video", video: { mediaId: id(444) },
      origin: { source: "inr_agent", scheduledActionId: schedules[i].id, agentActionId: actionId },
      attemptedChannels: [channel], channels: [channel], post, postByChannel: { [channel]: post },
      results: { [channel]: { ok: true, external_id: "native-" + channel } },
    } };
  });
  const items = events.map(raw => ({ id: raw.id, source: "app_events", folder: "publications", channels: raw.payload.channels,
    created_at: raw.created_at, status: "sent", raw }));
  const group = () => {
    const registry = new grouping.AgentPublicationGroups();
    registry.addActions([action]);
    registry.addSchedules(schedules);
    return registry.group(items);
  };
  return { action, events, schedules, items, group };
}

test("one action can contain different delivery slots; identical videos and nearby timestamps do not bind them", () => {
  const f = fixture();
  for (const row of f.schedules.slice(3)) row.scheduled_at = time(1);
  const grouped = f.group();
  assert.deepEqual(grouped.map(item => item.channels), [channels.slice(0, 3), channels.slice(3)]);
  assert.equal(f.items[0].raw.payload.publication_id, id(0));
});

test("ambiguous channel, schedule, publication or action identity never merges unrelated entries", () => {
  for (const change of [
    (f: ReturnType<typeof fixture>) => { f.schedules[0].payload.sourceActionId = id(99); },
    (f: ReturnType<typeof fixture>) => { f.schedules[0].payload.lastExecution.publicationId = id(99); },
    (f: ReturnType<typeof fixture>) => { f.schedules[0].source = "manual"; },
    (f: ReturnType<typeof fixture>) => { f.events[0].payload.origin.source = "booster_scheduled"; },
    (f: ReturnType<typeof fixture>) => { f.events[0].payload.origin.scheduledActionId = id(99); },
    (f: ReturnType<typeof fixture>) => { f.action.payload.scheduledExecution.scheduledActionIds.pop(); },
    (f: ReturnType<typeof fixture>) => { f.events[0].payload.attemptedChannels.push("threads"); },
    (f: ReturnType<typeof fixture>) => { f.items[0].status = "draft"; },
  ]) {
    const f = fixture(["x", "facebook"]);
    change(f);
    assert.deepEqual(f.group(), f.items);
  }
  assert.equal(fixture(["facebook", "facebook", "x"]).group().length, 3);
});

test("missing records are read once by ID, and other time slots are not pulled onto this page", async () => {
  const f = fixture(["threads", "facebook", "x"]);
  f.schedules[2].scheduled_at = time(90);
  f.items[1].status = "failed";
  f.items[1].raw.payload.results.facebook.ok = false;
  const registry = new grouping.AgentPublicationGroups();
  const rows = [f.items[0]];
  const read = {
    actions: async (ids: string[]) => { assert.deepEqual(ids, [actionId]); return [f.action]; },
    schedules: async (ids: string[]) => { assert.deepEqual(ids, f.action.payload.scheduledExecution.scheduledActionIds); return f.schedules; },
    events: async (ids: string[]) => { assert.deepEqual(ids, [id(1)]); return [f.items[1]]; },
  };
  rows.push(...await registry.complete(rows, read));
  const unexpected = async () => assert.fail("records already loaded");
  assert.deepEqual(await registry.complete(rows, { actions: unexpected, schedules: unexpected, events: unexpected }), []);
  const [combined] = registry.group(rows);
  assert.equal(combined.status, "partial");
  assert.deepEqual(combined.channels, ["threads", "facebook"]);
  assert.equal(combined.raw.payload.results.facebook.ok, false);
});

// Exercise the real history route with a read-only, account-scoped store.
function history(extra = 0) {
  const f = fixture();
  const manual = (i: number, when: number) => ({
    ...f.events[0], id: id(500 + i), created_at: time(when),
    payload: { ...f.events[0].payload, publication_id: id(500 + i), origin: { source: "manual" } },
  });
  const tables: Record<string, { id: string }[]> = {
    app_events: [...Array.from({ length: extra }, (_, i) => manual(i, 300 - i)), ...f.events, manual(200, 1)],
    inr_agent_actions: [f.action], inr_agent_scheduled_actions: f.schedules,
  };
  const loadedFiles: string[] = [];
  const supabase = { auth: { getUser: async () => ({ data: { user: { id: "actor" } } }) }, from(table: string) {
    let rows = tables[table] || [], account = "";
    const query = {
      select: () => query, order: () => query, neq: () => query, gte: () => query,
      eq(field: string, value: string) {
        if (field === "user_id") account = value;
        if (field === "type" && value === "publish_draft") rows = [];
        return query;
      },
      in(field: string, values: string[]) {
        if (field !== "id") return query;
        assert.equal(account, "active");
        return Promise.resolve({ data: rows.filter(row => values.includes(row.id)), error: null });
      },
      range(from: number, to: number) {
        assert.equal(account, "active");
        return Promise.resolve({ data: rows.slice(from, to + 1), error: null });
      },
    };
    return query;
  } };
  const modules: Record<string, unknown> = {
    "next/server": { NextResponse: Response, after: () => assert.fail("no provider reconciliation") },
    "@/lib/supabaseServer": { createSupabaseServer: async () => supabase },
    "@/lib/supabaseAdmin": { supabaseAdmin: supabase },
    "@/lib/multicompte/server": { resolveActiveInrcyAccountId: async () => "active" },
    "@/lib/inrsend/agentPublicationGroups": grouping, "@/lib/inrsend/instagramDeletionStatus": deletions,
    "@/lib/inrsend/historyStorageUrls": storage, "@/lib/inrcyWorkflow": workflow,
    "@/lib/inrsend/historyFiles": { fetchInrSendHistoryFiles: async (_db: unknown, _account: string, refs: {id:string}[]) => {
      loadedFiles.push(...refs.map(ref => ref.id)); return [];
    } },
    "@/lib/inrsend/commercialMailAccess": { hasActiveCommercialAccess: async () => true, isCommercialMail: () => false },
    "@/lib/inrsendRetention": { getInrSendRetentionCutoffIso: () => null, getOldestAutoRetentionCutoffIso: () => null, isInrSendItemRetained: () => true },
    "@/lib/supabaseTransientRetry": { runTransientPostgrestRead: (fn: () => unknown) => fn() },
    "@/lib/apiUserFacingErrors": { jsonUserFacingError: (error: unknown) => { throw error; } },
  };
  const file = readFileSync(new URL("../../app/api/inrsend/history/route.ts", import.meta.url), "utf8");
  const js = ts.transpileModule(file, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const route = {} as { GET: (request: Request) => Promise<Response> };
  new Function("exports", "require", js)(route, (name: string) => modules[name] ?? {});
  return { loadedFiles, get: async (params: string) => (await route.GET(new Request("https://test.invalid/api/inrsend/history?folder=publications&" + params))).json() };
}

test("the history route groups before paging and counts, keeps native receipts and searches all channel titles", async () => {
  const { get, loadedFiles } = history();
  const page = await get("includeCounts=1&pageSize=1");
  assert.equal(page.total, 2);
  assert.equal(page.folderCounts.publications, 2);
  assert.equal(page.hasMore, true);
  const [group] = page.items;
  assert.deepEqual(group.channels, channels);
  assert.equal(group.raw.payload.publication_id, undefined);
  assert.equal(group.raw.payload.summary.successCount, 9);
  assert.deepEqual(loadedFiles, channels.map((_, i) => id(i)));
  for (const [i, channel] of channels.entries()) {
    const payload = group.publicationMembers[i].raw.payload;
    assert.equal(payload.publication_id, id(i));
    assert.equal(payload.results[channel].external_id, "native-" + channel);
    assert.equal(group.raw.payload.postByChannel[channel].title, "Titre " + channel);
  }
  const searched = await get("q=Titre%20instagram&includeCounts=1");
  assert.equal(searched.total, 1);
  assert.deepEqual(searched.items[0].channels, channels);
  assert.equal((await get("page=2&pageSize=1")).items[0].id, id(700));
});

test("a group that crosses a 60-event source batch occupies a single row without losing the following publication", async () => {
  const { get } = history(58);
  const firstScan = await get("page=1&q=Titre%20instagram");
  assert.deepEqual(firstScan.items[0].channels, channels);
  const page = await get("page=3");
  assert.equal(page.items.length, 20);
  assert.deepEqual(page.items[18].channels, channels);
  assert.equal(page.items[19].id, id(700));
  assert.equal(page.total, 60);
  assert.equal(page.hasMore, false);
  assert.deepEqual((await get("page=4")).items, []);
});
