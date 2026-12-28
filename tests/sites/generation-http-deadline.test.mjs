import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { runtime } from './generation-pipeline.fixture.mjs';

const require = createRequire(process.env.INRCY_TEST_REPO
  ? path.join(process.env.INRCY_TEST_REPO, 'package.json') : import.meta.url);
const ts = require('typescript');
const transportCode = ts.transpileModule(
  readFileSync(new URL('../../lib/observability/fetch.ts', import.meta.url), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
).outputText;

function transport(fetch, now = Date.now, logError = () => {}) {
  const record = { exports: {} };
  class Clock extends Date { static now() { return now(); } }
  const dependencies = name => {
    assert.equal(name, '@/lib/observability/logger');
    return { log: { error: logError } };
  };
  new Function('module', 'exports', 'require', 'fetch', 'Date', transportCode)(
    record, record.exports, dependencies, fetch, Clock,
  );
  return record.exports;
}

test('a caller can report a transport failure once while preserving rejection and default logging', async () => {
  const events = [];
  const client = transport((_url, init) => {
    assert.ok(!('callerReportsFailure' in init));
    throw new Error('offline');
  }, Date.now, event => events.push(event));
  for (const callerReportsFailure of [true, false]) {
    await assert.rejects(client.fetchWithRetry('https://fixture.invalid', {
      retries: 0, callerReportsFailure,
    }), /offline/);
    assert.deepEqual(events, callerReportsFailure ? [] : ['fetch_error']);
  }
});

test('300 ms deadline expiring inside a 325 ms reservation settles without HTTP or retry', async () => {
  const settled = [];
  let sends = 0;
  const client = transport(() => { sends++; throw Error('unexpected dispatch'); });
  await assert.rejects(client.fetchWithRetry('https://fixture.invalid', {
    deadlineAt: Date.now() + 300, timeoutMs: 2000, retries: 2, bufferResponseBody: true,
    onAttempt: () => sleep(325), onAttemptSettled: result => settled.push(result),
  }), error => error.code === 'ai_operation_deadline_exceeded');
  assert.equal(sends, 0);
  assert.deepEqual(settled.map(row => [row.attempt, row.dispatched, row.willRetry]), [[0, false, false]]);
});

for (const status of [200, 400]) test('headers do not end the 300 ms deadline, HTTP ' + status, async () => {
  let sends = 0, signal;
  const settled = [];
  const client = transport((_url, init) => {
    sends++;
    signal = init.signal;
    return new Response(new ReadableStream({
      async start(controller) {
        await sleep(350);
        controller.enqueue(new TextEncoder().encode('{"ok":true}'));
        controller.close();
      },
    }), { status });
  });
  await assert.rejects(client.fetchWithRetry('https://fixture.invalid', {
    deadlineAt: Date.now() + 300, timeoutMs: 2000, retries: 1, bufferResponseBody: true,
    onAttemptSettled: result => settled.push(result),
  }), error => error.code === 'fetch_timeout');
  assert.equal(sends, 1);
  assert.equal(signal.aborted, true);
  assert.deepEqual(settled.map(row => [row.dispatched, row.response?.status, row.willRetry]), [[true, status, false]]);
});

test('a permanently non-cooperative body rejects immediately on upstream cancellation', { timeout: 2000 }, async () => {
  const abort = new AbortController();
  const reason = new Error('test cancellation');
  let started;
  const reading = new Promise(resolve => { started = resolve; });
  const client = transport(() => {
    const response = new Response('body');
    response.arrayBuffer = () => { started(); return new Promise(() => {}); };
    return response;
  });
  const operation = client.fetchWithRetry('https://fixture.invalid', {
    deadlineAt: Date.now() + 30000, bufferResponseBody: true, signal: abort.signal,
  });
  await reading;
  abort.abort(reason);
  await assert.rejects(operation, error => error === reason);
});

function gateway({ reserve, respond }) {
  const calls = [], receipts = [];
  let harness, elapsed = 0;
  const advance = ms => { elapsed += ms; };
  const http = transport((url, init) => {
    calls.push({ url, model: JSON.parse(init.body).model });
    return respond(advance);
  }, () => harness.now() + elapsed);
  const accounting = {
    async reserveAiGatewayAccountAttempt() {
      await reserve?.(advance);
      const receipt = { state: 'reserved' };
      receipts.push(receipt);
      return receipt;
    },
    async commitAiGatewayAccountAttempt({ reservation }) {
      assert.equal(reservation.state, 'reserved');
      reservation.state = 'committed';
    },
    async rollbackAiGatewayAccountAttempt(reservation) {
      if (!reservation) return;
      assert.equal(reservation.state, 'reserved');
      reservation.state = 'rolled_back';
    },
    async recordAiGatewayAccountFailure() {},
  };
  harness = runtime({ overrides: { 'lib/observability/fetch.ts': http, 'lib/aiGatewayAccountGuard.ts': accounting } });
  const client = harness.load('lib/aiGatewayClient.ts');
  const generate = (options = {}) => client.aiGenerateJSON({
    feature: 'sites.generate', model: 'anthropic/claude-sonnet-5.5', accountId: 'fixture',
    system: 'Return JSON', input: 'Fixture', retries: 0, allowProviderFallback: false,
    deadlineAt: harness.now() + 10000, ...options,
  });
  return { calls, receipts, generate, reason: client.getSiteAiNonDispatchReason };
}

for (const [code, reason] of [['ai_gateway_account_limit_reached', 'account_limit'],
  ['ai_gateway_guard_unavailable', 'guard_unavailable']]) {
  test('only a locally refused first attempt proves ' + reason, async () => {
    const error = Object.assign(new Error('synthetic refusal'), { code });
    const h = gateway({ reserve() { throw error; } });
    await assert.rejects(h.generate(), value => value === error && h.reason(value) === reason);
    assert.equal(h.reason(Object.assign(new Error('same text'), { code })), null);
    assert.deepEqual(h.calls, []);
    assert.deepEqual(h.receipts, []);
  });
}

test('a late cost reservation rolls back exactly once and proves zero dispatch', async () => {
  const h = gateway({ reserve: advance => advance(10001) });
  await assert.rejects(h.generate(), error => h.reason(error) === 'deadline');
  assert.deepEqual(h.calls, []);
  assert.deepEqual(h.receipts, [{ state: 'rolled_back' }]);
});

test('an ambiguous dispatched request cannot impersonate a local guard refusal', async () => {
  const error = Object.assign(new Error('connection lost'), { code: 'ai_gateway_account_limit_reached' });
  const h = gateway({ respond() { throw error; } });
  await assert.rejects(h.generate(), value => value === error && h.reason(value) === null);
  assert.equal(h.calls.length, 1);
  assert.deepEqual(h.receipts, [{ state: 'committed' }]);
});

for (const [status, state] of [[200, 'committed'], [400, 'rolled_back']]) {
  test('an interrupted body settles exactly one reservation for HTTP ' + status, async () => {
    const h = gateway({ respond() {
      const response = new Response('body fixture', { status });
      response.arrayBuffer = async () => { throw new Error('interrupted body'); };
      return response;
    } });
    await assert.rejects(h.generate(), error => h.reason(error) === null);
    assert.equal(h.calls.length, 1);
    assert.deepEqual(h.receipts, [{ state }]);
  });
}

test('an on-time complete body remains readable after the absolute deadline', async () => {
  let now = 1000;
  const client = transport(() => Response.json({ accepted: true }), () => now);
  const response = await client.fetchWithRetry('https://fixture.invalid', {
    deadlineAt: 2000, timeoutMs: 1000, bufferResponseBody: true, retries: 0,
    onAttemptSettled() { now = 3000; },
  });
  assert.deepEqual(await response.json(), { accepted: true });
});

test('ordinary Gateway retries still reserve and settle each real HTTP attempt once', async () => {
  let index = 0;
  const h = gateway({ respond() {
    if (index++ === 0) return new Response('busy', { status: 503, headers: { 'Retry-After': '0' } });
    return Response.json({ status: 'completed', output: [
      { type: 'message', content: [{ type: 'output_text', text: '{"ok":true}' }] },
    ], usage: { input_tokens: 32, output_tokens: 8, total_tokens: 40 } });
  } });
  assert.deepEqual(await h.generate({ retries: 1 }), { ok: true });
  assert.equal(h.calls.length, 2);
  assert.deepEqual(h.receipts, [{ state: 'rolled_back' }, { state: 'committed' }]);
});
