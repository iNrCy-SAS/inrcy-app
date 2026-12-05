import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { Redis } from "@upstash/redis";
import ts from "typescript";
import type { IntegrationTokenRefreshGuard } from "../../lib/integrationTokenRefreshLock.ts";

type Runtime = typeof import("../../lib/integrationTokenRefreshLock.ts");
const compiled = ts.transpileModule(readFileSync(new URL("../../lib/integrationTokenRefreshLock.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const identity = { userId: "fixture-account", provider: "tiktok", source: "tiktok", product: "tiktok" };

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

function redisFixture() {
  const rows = new Map<string, { token: string; expiresAt: number }>();
  const calls: Array<{ operation: string; key?: string; args?: unknown[] }> = [];
  const configs: Array<{ retry?: unknown; signal?: () => AbortSignal }> = [];
  const state = { fail: false, failRelease: false, alwaysBusy: false, now: () => Date.now() };
  function current(key: string) {
    const row = rows.get(key);
    if (row && row.expiresAt <= state.now()) { rows.delete(key); return undefined; }
    return row;
  }
  class FakeRedis {
    constructor(config: { retry?: unknown; signal?: () => AbortSignal }) { configs.push(config); }
    async set(key: string, token: string, options: { nx: boolean; ex: number }) {
      calls.push({ operation: "set", key, args: [options.nx, options.ex] });
      if (state.fail) throw new Error("PRIVATE_REDIS_CREDENTIAL_FIXTURE");
      if (state.alwaysBusy || current(key)) return null;
      rows.set(key, { token, expiresAt: state.now() + options.ex * 1_000 });
      return "OK";
    }
    async eval(script: string, keys: string[], args: unknown[]) {
      const release = script.startsWith("-- integration-refresh-release");
      calls.push({ operation: release ? "release" : "renew", key: keys[0], args });
      if (state.fail || release && state.failRelease) throw new Error("PRIVATE_REDIS_CREDENTIAL_FIXTURE");
      if (current(keys[0])?.token !== args[0]) return 0;
      if (release) rows.delete(keys[0]);
      else rows.get(keys[0])!.expiresAt = state.now() + Number(args[1]) * 1_000;
      return 1;
    }
  }
  return { FakeRedis, rows, calls, configs, state };
}

function runtime(options: { redis?: ReturnType<typeof redisFixture>; redisClass?: typeof Redis; redisUrl?: string; abortSignal?: { timeout(ms: number): AbortSignal }; production?: boolean; missingKv?: boolean; bypass?: boolean; now?: () => number; timer?: (callback: () => void, ms: number) => unknown } = {}): Runtime {
  const fixture = options.redis ?? redisFixture();
  const env = { NODE_ENV: options.production === false ? "test" : "production", KV_REST_API_URL: options.missingKv ? "" : options.redisUrl ?? "https://kv.fixture.invalid", KV_REST_API_TOKEN: options.missingKv ? "" : "private-fixture" };
  const modules: Record<string, unknown> = {
    "server-only": {}, "node:crypto": crypto, "@upstash/redis": { Redis: options.redisClass ?? fixture.FakeRedis },
    "@/lib/upstashMode": { shouldBypassUpstashInCurrentEnv: () => Boolean(options.bypass) },
  };
  const record = { exports: {} as Runtime };
  new Function("require", "module", "exports", "process", "Date", "setTimeout", "AbortSignal", compiled)((name: string) => {
    assert.ok(Object.hasOwn(modules, name), `unexpected_dependency:${name}`);
    return modules[name];
  }, record, record.exports, { env }, { now: options.now ?? Date.now }, options.timer ?? setTimeout, options.abortSignal ?? AbortSignal);
  return record.exports;
}

test("two function instances serialize the provider refresh and the waiter reuses the saved token", async () => {
  const fixture = redisFixture(), first = runtime({ redis: fixture }), second = runtime({ redis: fixture });
  const started = deferred(), response = deferred();
  let accessToken = "expired", providerCalls = 0;
  const work = async (guard: IntegrationTokenRefreshGuard) => {
    if (accessToken !== "expired") return accessToken; // Re-read after acquiring the lease.
    await guard.assertOwned();
    providerCalls++;
    started.resolve();
    await response.promise;
    await guard.assertOwned();
    accessToken = "fresh-access";
    return accessToken;
  };
  const a = first.withIntegrationTokenRefreshLock(identity, work);
  await started.promise;
  const b = second.withIntegrationTokenRefreshLock(identity, work);
  assert.equal(providerCalls, 1);
  response.resolve();
  assert.deepEqual(await Promise.all([a, b]), ["fresh-access", "fresh-access"]);
  assert.equal(providerCalls, 1);
  assert.equal(fixture.rows.size, 0);
  assert.equal(fixture.configs.every(config => typeof config.signal === "function"), true);
  for (const config of fixture.configs) assert.deepEqual(config.retry, { retries: 0 });
  assert.ok(fixture.calls.filter(call => call.operation === "set").every(call => call.args?.[0] === true && call.args[1] === 120));
  assert.ok(fixture.calls.every(call => !call.key?.includes(identity.userId)));
});

test("the lock identity is canonical and independent accounts or products do not block each other", async () => {
  const fixture = redisFixture(), lock = runtime({ redis: fixture });
  await lock.withIntegrationTokenRefreshLock({ ...identity, provider: " TikTok ", source: "TIKTOK" }, async () => undefined);
  await lock.withIntegrationTokenRefreshLock(identity, async () => undefined);
  const keys = fixture.calls.filter(call => call.operation === "set").map(call => call.key);
  assert.equal(keys[0], keys[1]);
  const gate = deferred(), entered = deferred();
  const held = lock.withIntegrationTokenRefreshLock(identity, async () => { entered.resolve(); await gate.promise; });
  await entered.promise;
  await lock.withIntegrationTokenRefreshLock({ ...identity, userId: "other-account" }, async () => undefined);
  await lock.withIntegrationTokenRefreshLock({ ...identity, product: "different-product" }, async () => undefined);
  gate.resolve(); await held;
  assert.equal(fixture.rows.size, 0);
});

test("a lost lease cannot be renewed or released by the previous owner", async () => {
  const fixture = redisFixture(), lock = runtime({ redis: fixture });
  await lock.withIntegrationTokenRefreshLock(identity, async guard => {
    const key = [...fixture.rows.keys()][0];
    fixture.rows.set(key, { token: "successor-owner", expiresAt: Date.now() + 120_000 });
    await assert.rejects(guard.assertOwned(), { code: "refresh_lock_lost", retryable: true });
  });
  assert.equal([...fixture.rows.values()][0].token, "successor-owner");
});

test("busy acquisition is bounded and never starts unprotected work", async () => {
  let now = 0, executions = 0;
  const fixture = redisFixture(); fixture.state.alwaysBusy = true; fixture.state.now = () => now;
  const lock = runtime({ redis: fixture, now: () => now, timer: (callback, ms) => { now += ms; queueMicrotask(callback); } });
  await assert.rejects(lock.withIntegrationTokenRefreshLock(identity, async () => { executions++; }), { code: "refresh_in_progress", status: 503, retryable: true });
  assert.equal(executions, 0);
  assert.equal(now, 10_000);
  assert.equal(fixture.calls.some(call => call.operation === "release"), false);
});

test("production without KV and KV failures fail closed without credentials in errors", async () => {
  let executions = 0;
  const unavailable = runtime({ missingKv: true });
  await assert.rejects(unavailable.withIntegrationTokenRefreshLock(identity, async () => { executions++; }), { code: "refresh_guard_unavailable", retryable: true });
  const fixture = redisFixture(); fixture.state.fail = true;
  const broken = runtime({ redis: fixture });
  await assert.rejects(broken.withIntegrationTokenRefreshLock(identity, async () => { executions++; }), error => {
    assert.ok(error instanceof Error);
    assert.equal(error.message.includes("PRIVATE_REDIS"), false);
    assert.equal((error as Error & { code: string }).code, "refresh_guard_unavailable");
    return true;
  });
  assert.equal(executions, 0);
});

test("renewal checks extend the lease and a cleanup outage preserves a successful result", async () => {
  const fixture = redisFixture(), lock = runtime({ redis: fixture });
  const result = await lock.withIntegrationTokenRefreshLock(identity, async guard => {
    await guard.assertOwned();
    fixture.state.failRelease = true;
    return "saved-access-token";
  });
  assert.equal(result, "saved-access-token");
  assert.ok(fixture.calls.some(call => call.operation === "renew" && call.args?.[1] === 120));
  assert.equal(fixture.rows.size, 1);
});

test("callback failure releases its lease and keeps the original safe error", async () => {
  const fixture = redisFixture(), lock = runtime({ redis: fixture });
  const failure = new Error("synthetic_save_failure");
  await assert.rejects(lock.withIntegrationTokenRefreshLock(identity, async () => { throw failure; }), error => error === failure);
  assert.equal(fixture.rows.size, 0);
  assert.equal(await lock.withIntegrationTokenRefreshLock(identity, async () => "next-attempt"), "next-attempt");
});

test("development memory mode serializes callers and removes the lease after completion", async () => {
  const lock = runtime({ production: false, missingKv: true, bypass: true });
  const started = deferred(), release = deferred();
  let active = 0, maximum = 0;
  let retained: IntegrationTokenRefreshGuard | undefined;
  const first = lock.withIntegrationTokenRefreshLock(identity, async guard => {
    retained = guard; active++; maximum = Math.max(maximum, active); started.resolve();
    await release.promise; await guard.assertOwned(); active--; return 1;
  });
  await started.promise;
  const second = lock.withIntegrationTokenRefreshLock(identity, async guard => { await guard.assertOwned(); active++; maximum = Math.max(maximum, active); active--; return 2; });
  release.resolve();
  assert.deepEqual(await Promise.all([first, second]), [1, 2]);
  assert.equal(maximum, 1);
  assert.ok(retained);
  await assert.rejects(retained.assertOwned(), { code: "refresh_lock_lost" });
});

test("expired ownership cannot be used to call or save after an excessive pause", async () => {
  let now = 0;
  const lock = runtime({ production: false, missingKv: true, bypass: true, now: () => now });
  await lock.withIntegrationTokenRefreshLock(identity, async guard => {
    now = 120_000;
    await assert.rejects(guard.assertOwned(), { code: "refresh_lock_lost" });
  });
  assert.equal(lock.INTEGRATION_TOKEN_REFRESH_REQUEST_TIMEOUT_MS, 30_000);
});

test("the installed Upstash SDK uses atomic lease commands, bounded transport and owner-safe release against localhost only", { timeout: 15_000 }, async () => {
  const rows = new Map<string, { token: string; expiresAt: number }>();
  const commands: unknown[][] = [];
  const transport: Array<{ mode: string; path: string }> = [];
  const serverErrors: string[] = [];
  const sdkErrors: string[] = [];
  const timeoutBounds: number[] = [];
  let mode: "normal" | "drop" | "hang" = "normal";
  const execute = (command: unknown[]) => {
    commands.push(command);
    const operation = String(command[0]).toUpperCase();
    if (operation === "SET") {
      const key = String(command[1]), token = String(command[2]);
      const options = command.slice(3).map(value => String(value).toUpperCase());
      assert.ok(options.includes("NX"));
      assert.equal(Number(options[options.indexOf("EX") + 1]), 120);
      if (rows.has(key)) return { result: null };
      rows.set(key, { token, expiresAt: Date.now() + 120_000 });
      return { result: "OK" };
    }
    assert.equal(operation, "EVAL");
    const script = String(command[1]);
    assert.equal(Number(command[2]), 1);
    const key = String(command[3]), token = String(command[4]);
    if (rows.get(key)?.token !== token) return { result: 0 };
    if (script.startsWith("-- integration-refresh-release")) rows.delete(key);
    else {
      assert.ok(script.startsWith("-- integration-refresh-renew"));
      assert.equal(Number(command[5]), 120);
      rows.get(key)!.expiresAt = Date.now() + 120_000;
    }
    return { result: 1 };
  };
  const server = createServer(async (request, response) => {
    try {
      assert.equal(request.headers.authorization, "Bearer private-fixture");
      assert.equal(request.headers.host?.split(":")[0], "127.0.0.1");
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const input: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      transport.push({ mode, path: request.url || "/" });
      if (mode === "drop") { request.socket.destroy(); return; }
      if (mode === "hang") return;
      assert.ok(Array.isArray(input));
      const pipeline = Array.isArray(input[0]);
      const result = pipeline ? (input as unknown[][]).map(execute) : execute(input);
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify(result));
    } catch (error) {
      serverErrors.push(error instanceof Error ? error.message : "local_fixture_error");
      response.writeHead(500, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ error: error instanceof Error ? error.message : "local_fixture_error" }));
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  try {
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const observedRedis = new Proxy(Redis, { construct(target, args) {
      const client = Reflect.construct(target, args) as Redis;
      return new Proxy(client, { get(instance, property) {
        const value: unknown = Reflect.get(instance, property, instance);
        if (typeof value !== "function") return value;
        if (property !== "set") return value.bind(instance);
        return (...input: unknown[]) => (Reflect.apply(value, instance, input) as Promise<unknown>).catch((error: unknown) => {
          sdkErrors.push(error instanceof Error ? error.message : String(error));
          throw error;
        });
      } });
    } });
    const options = { redisClass: observedRedis, redisUrl: url, abortSignal: { timeout(ms: number) { timeoutBounds.push(ms); return AbortSignal.timeout(mode === "hang" ? Math.min(ms, 80) : ms); } } };
    const first = runtime(options), second = runtime(options);
    const started = deferred(), release = deferred();
    let token = "expired", providerCalls = 0;
    const work = async (guard: IntegrationTokenRefreshGuard) => {
      if (token !== "expired") return token;
      await guard.assertOwned(); providerCalls++; started.resolve();
      await release.promise; await guard.assertOwned(); token = "durable-new-token";
      return token;
    };
    const a = first.withIntegrationTokenRefreshLock(identity, work);
    await Promise.race([started.promise, a]);
    const b = second.withIntegrationTokenRefreshLock(identity, work);
    release.resolve();
    assert.deepEqual(await Promise.all([a, b]), ["durable-new-token", "durable-new-token"]);
    assert.equal(providerCalls, 1);
    assert.equal(rows.size, 0);

    await first.withIntegrationTokenRefreshLock(identity, async guard => {
      const key = [...rows.keys()][0];
      rows.set(key, { token: "successor-owner", expiresAt: Date.now() + 120_000 });
      await assert.rejects(guard.assertOwned(), { code: "refresh_lock_lost" });
    });
    assert.equal([...rows.values()][0].token, "successor-owner");
    rows.clear();

    let unprotectedWork = 0;
    mode = "drop";
    await assert.rejects(first.withIntegrationTokenRefreshLock(identity, async () => { unprotectedWork++; }), { code: "refresh_guard_unavailable" });
    assert.equal(transport.filter(call => call.mode === "drop").length, 1, "A network failure must not trigger an implicit retry");
    mode = "hang";
    await assert.rejects(first.withIntegrationTokenRefreshLock(identity, async () => { unprotectedWork++; }), { code: "refresh_guard_unavailable" });
    assert.equal(transport.filter(call => call.mode === "hang").length, 1);
    assert.equal(unprotectedWork, 0);
    assert.ok(timeoutBounds.length > 0 && timeoutBounds.every(ms => ms > 0 && ms <= 5_000));
    assert.ok(commands.some(command => String(command[0]).toUpperCase() === "SET"));
    assert.ok(commands.some(command => String(command[0]).toUpperCase() === "EVAL"));
  } catch (error) {
    if (serverErrors.length) throw new Error(`Local Upstash fixture rejected: ${serverErrors.join("; ")}`);
    if (sdkErrors.length) throw new Error(`Local Upstash transport: ${sdkErrors.join("; ")}; HTTP requests=${transport.length}`, { cause: error });
    throw error;
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
