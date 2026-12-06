import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

type RecordValue = Record<string, unknown>;
type QueryResult = { data?: unknown; error?: { code: string } | null };
type Port = "rpc" | "read" | "update";
const source = ts.createSourceFile("async.ts", readFileSync(new URL("../../lib/boosterAsyncPublication.ts", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
const functions = ["patchAsyncEvent", "updateAsyncChannelEvent"].map(name => {
  const found = source.statements.find((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === name);
  assert.ok(found, name); return found.getText(source).replace(/^export /, "");
}).join("\n");
const js = ts.transpileModule(`${functions};return updateAsyncChannelEvent;`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
}).outputText;

function fixture(results: Partial<Record<Port, () => QueryResult>> = {}) {
  const calls: { port: Port; signal?: AbortSignal; filters: RecordValue }[] = [];
  const signals: AbortSignal[] = [];
  function query(initialPort: Port) {
    let port = initialPort;
    let signal: AbortSignal | undefined;
    const filters: RecordValue = {};
    const builder = {
      select() { port = "read"; return builder; },
      update() { port = "update"; return builder; },
      eq(key: string, value: unknown) { filters[key] = value; return builder; },
      maybeSingle() { return builder; },
      abortSignal(value: AbortSignal) { signal = value; signals.push(value); return builder; },
      then(resolve: (result: QueryResult) => unknown, reject: (error: unknown) => unknown) {
        calls.push({ port, signal, filters });
        return Promise.resolve().then(() => results[port]?.() || {
          data: port === "read" ? { id: "event", payload: { retained: true } } : { attempt: 1 }, error: null,
        }).then(resolve, reject);
      },
    };
    return builder;
  }
  const supabaseAdmin = { rpc: () => query("rpc"), from: () => query("read") };
  const asRecord = (value: unknown) => value && typeof value === "object" ? value as RecordValue : {};
  const update = new Function("supabaseAdmin", "asRecord", "BOOSTER_ASYNC_CHANNEL_EVENT_TYPE", js)(
    supabaseAdmin, asRecord, "publish_async_channel",
  ) as (params: { userId: string; eventId: string; patch: RecordValue; signal?: AbortSignal }) => Promise<RecordValue>;
  return { calls, signals, update };
}
const input = { userId: "account", eventId: "event", patch: { attempt: 1 } };
const missingRpc = () => ({ error: { code: "PGRST202" } });

test("the actual event helper preserves existing callers without an abort signal", async () => {
  const f = fixture(); assert.deepEqual(await f.update(input), { attempt: 1 });
  assert.equal(f.calls.length, 1); assert.equal(f.signals.length, 0);
});

test("an already aborted operation performs no RPC or fallback access", async () => {
  const f = fixture(); const controller = new AbortController(); controller.abort(new Error("expired"));
  await assert.rejects(f.update({ ...input, signal: controller.signal }), /expired/);
  assert.equal(f.calls.length, 0); assert.equal(f.signals.length, 0);
});

test("one signal bounds the real RPC, compatibility read and compatibility update together", async () => {
  const f = fixture({ rpc: missingRpc }); const controller = new AbortController();
  const result = await f.update({ ...input, signal: controller.signal });
  assert.equal(result.retained, true); assert.equal(result.attempt, 1);
  assert.deepEqual(f.calls.map(call => call.port), ["rpc", "read", "update"]);
  assert.equal(f.signals.length, 3); assert.ok(f.signals.every(signal => signal === controller.signal));
  for (const call of f.calls.slice(1)) assert.deepEqual(call.filters, {
    id: "event", user_id: "account", type: "publish_async_channel",
  });
});

test("RPC expiry cannot trigger fallback even when its response advertises a missing function", async () => {
  const controller = new AbortController();
  const f = fixture({ rpc: () => { controller.abort(new Error("metadata expired")); return missingRpc(); } });
  await assert.rejects(f.update({ ...input, signal: controller.signal }), /metadata expired/);
  assert.deepEqual(f.calls.map(call => call.port), ["rpc"]);
});

test("a late successful RPC is also checked after await and cannot authorize later work", async () => {
  const controller = new AbortController();
  const f = fixture({ rpc: () => { controller.abort(new Error("late commit")); return { data: { attempt: 1 }, error: null }; } });
  await assert.rejects(f.update({ ...input, signal: controller.signal }), /late commit/);
  assert.deepEqual(f.calls.map(call => call.port), ["rpc"]);
});

test("expiry during fallback read prevents the fallback mutation", async () => {
  const controller = new AbortController();
  const f = fixture({ rpc: missingRpc, read: () => {
    controller.abort(new Error("read expired")); return { data: { id: "event", payload: {} }, error: null };
  } });
  await assert.rejects(f.update({ ...input, signal: controller.signal }), /read expired/);
  assert.deepEqual(f.calls.map(call => call.port), ["rpc", "read"]);
});

test("expiry during fallback mutation remains ambiguous and never performs a second write", async () => {
  const controller = new AbortController();
  const f = fixture({ rpc: missingRpc, update: () => {
    controller.abort(new Error("write expired")); return { error: null };
  } });
  await assert.rejects(f.update({ ...input, signal: controller.signal }), /write expired/);
  assert.deepEqual(f.calls.map(call => call.port), ["rpc", "read", "update"]);
});
