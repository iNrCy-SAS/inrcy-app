import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import * as safe from "../../lib/tsSafe.ts";
import type { ExecutionIdempotencyLock } from "../../lib/executionIdempotency.ts";
import type { IntegrationTokenRefreshLockError } from "../../lib/integrationTokenRefreshLock.ts";

type Row = Record<string, unknown>;
const source = readFileSync("lib/boosterRefreshLockRetry.ts", "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const failure = { code: "refresh_guard_unavailable" } as IntegrationTokenRefreshLockError;

function fixture(channel: "x" | "bluesky" | "tiktok" = "x") {
  const request = { channels: [channel], _asyncChannelEventId: "child", _asyncPublicationId: "pub" };
  const parent = { id: "pub", user_id: "owner", type: "publish_async_job", payload: { status: "dispatching" } };
  const child = { id: "child", user_id: "owner", type: "publish_async_channel", payload: {
    status: "queued", channel, publication_id: "pub", attempt: 1, dispatchRequest: request,
  } as Row };
  const delivery = { id: "delivery", user_id: "owner", publication_id: "pub", channel, status: "queued" };
  const tables: Record<string, Row[]> = { app_events: [parent, child], publication_deliveries: [delivery] };
  const field = (row: Row, key: string) => {
    if (!key.startsWith("payload->>")) return row[key];
    const value = safe.asRecord(row.payload)[key.slice("payload->>".length)];
    return value == null ? null : String(value);
  };
  const db = { from(table: string) {
    assert.ok(Object.hasOwn(tables, table), "No changes to execution keys, history or sibling channels");
    const checks: Array<(row: Row) => boolean> = [];
    let change: Row | undefined;
    return {
      select() { return this; },
      update(patch: Row) { change = patch; return this; },
      eq(key: string, value: unknown) { checks.push(row => field(row, key) === value); return this; },
      is(key: string, value: unknown) { return this.eq(key, value); },
      in(key: string, values: unknown[]) { checks.push(row => values.includes(field(row, key))); return this; },
      maybeSingle() { return { data: structuredClone(tables[table].find(row => checks.every(check => check(row)))) }; },
      then(resolve: (result: { data: Row[] }) => void) {
        const rows = tables[table].filter(row => checks.every(check => check(row)));
        for (const row of rows) Object.assign(row, structuredClone(change));
        resolve({ data: rows });
      },
    };
  } };
  const modules: Row = {
    "@/lib/tsSafe": safe, "@/lib/supabaseAdmin": { supabaseAdmin: db },
    "@/lib/boosterAsyncPublication": {
      BOOSTER_ASYNC_JOB_EVENT_TYPE: parent.type, BOOSTER_ASYNC_CHANNEL_EVENT_TYPE: child.type,
    },
  };
  const api = {} as typeof import("../../lib/boosterRefreshLockRetry.ts");
  new Function("exports", "require", compiled)(api, (name: string) => modules[name]);
  const lock = { id: "key", status: "running", user_id: "owner",
    expires_at: new Date(Date.now() + 300_000).toISOString() } as ExecutionIdempotencyLock;
  const args = { userId: "owner", publicationId: "pub", eventId: "child", channel, lock };
  const claim = (tiktokCheckpoint?: unknown) => api.claimRefreshGuardedChannel({ ...args, tiktokCheckpoint });
  return { parent, child, delivery, claim, lock, request };
}

for (const channel of ["x", "bluesky", "tiktok"] as const) {
  test(channel + " retains a single pending delivery and stops after two guard deferrals", async () => {
    const { claim, parent, child, delivery, lock, request } = fixture(channel);
    for (let attempt = 1; attempt <= 2; attempt++) {
      const current = await claim();
      assert.ok(current?.defer);
      assert.equal(child.payload.status, "processing");
      assert.ok(await current.defer(failure));
      assert.equal(child.payload.status, "queued");
      assert.equal(child.payload.refreshLockDeferrals, attempt);
      assert.equal(child.payload.attempt, attempt);
      assert.deepEqual(child.payload.dispatchRequest, request);
      assert.ok(Date.parse(String(child.payload.dispatchDeferredUntil)) > Date.parse(String(lock.expires_at)));
      assert.equal(delivery.status, "processing");
      assert.equal(parent.payload.status, "dispatching");
      assert.equal(await current.defer(failure), null);
      assert.equal(await claim(), null);
      // The due cron increments attempt and clears dispatchDeferredUntil.
      Object.assign(child.payload, { attempt: attempt + 1, dispatchDeferredUntil: null });
    }
    const last = await claim();
    assert.ok(last);
    assert.equal(last.defer, null);
    assert.equal(await claim(), null);
  });
}

test("the claim rejects stale, ambiguous, terminal and cross-publication jobs", async () => {
  for (const patch of [
    { status: "completed" }, { status: "failed" }, { status: "processing" },
    { startedAt: "prior-worker" }, { requestMayHaveSucceeded: true }, { delivery_unknown: true },
    { result: { ok: false, outcome_unknown: true } }, { result: { ok: true } }, { external_id: "sent" },
    { publication_id: "elsewhere" }, { dispatchRequest: {} }, { channel: "bluesky" },
    { attempt: 4 }, { attempt: 0 }, { attempt: "invalid" },
  ]) {
    const { child, claim, delivery } = fixture();
    Object.assign(child.payload, patch);
    assert.equal(await claim(), null);
    assert.equal(delivery.status, "queued");
  }
  for (const mutate of [
    (f: ReturnType<typeof fixture>) => { f.parent.type = "publish"; },
    (f: ReturnType<typeof fixture>) => { f.parent.payload.status = "failed"; },
    (f: ReturnType<typeof fixture>) => { f.delivery.status = "delivered"; },
    (f: ReturnType<typeof fixture>) => { f.lock.status = "completed"; },
  ]) {
    const state = fixture();
    mutate(state);
    assert.equal(await state.claim(), null);
    assert.equal(state.child.payload.status, "queued");
  }
});

test("a concurrent cancellation, receipt or newer revision wins over deferral", async () => {
  for (const patch of [{ status: "failed" }, { result: { ok: true } }, { updatedAt: "newer" }]) {
    const { child, claim } = fixture();
    const worker = await claim();
    assert.ok(worker?.defer);
    Object.assign(child.payload, patch);
    const snapshot = structuredClone(child.payload);
    assert.equal(await worker.defer(failure), null);
    assert.deepEqual(child.payload, snapshot);
  }
});

test("a TikTok checkpoint can only continue the matching upload and cannot create a fresh retry", async () => {
  const { child, claim, delivery } = fixture("tiktok");
  delivery.status = "processing";
  Object.assign(child.payload, { status: "processing", tiktokUploadCheckpoint: { publishId: "existing" } });
  assert.equal(await claim(), null);
  assert.equal(await claim({ publishId: "other" }), null);
  const resume = await claim({ publishId: "existing" });
  assert.equal(resume?.resumingUpload, true);
  assert.equal(resume?.defer, null);
});
