import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const helperSource = readFileSync(new URL('../e2e/helpers/sentryTelemetry.ts', import.meta.url), 'utf8');
const authSource = readFileSync(new URL('../e2e/helpers/auth.ts', import.meta.url), 'utf8');
const testDsn = 'https://synthetic-public-key@telemetry.example.test/12345';

function load(source, env, dependencies = {}) {
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const record = { exports: {} };
  new Function('module', 'exports', 'require', 'process', compiled)(
    record, record.exports,
    (id) => {
      assert.ok(Object.hasOwn(dependencies, id), `Unexpected test dependency: ${id}`);
      return dependencies[id];
    },
    { env },
  );
  return record.exports;
}

function pageHarness(registration = Promise.resolve()) {
  const routes = [];
  const calls = [];
  return {
    routes,
    calls,
    page: {
      route(matcher, handler) {
        routes.push({ matcher, handler });
        return registration;
      },
    },
    async request(url, method = 'POST', upstream = { status: 429, body: 'real upstream response' }) {
      const selected = routes.find(({ matcher }) => matcher(new URL(url)));
      let response = upstream;
      const forward = () => { calls.push({ kind: 'upstream', url, method }); };
      if (!selected) forward();
      else await selected.handler({
        request: () => ({ method: () => method }),
        fallback: async () => { forward(); },
        fulfill: async (value) => { calls.push({ kind: 'local', url, method }); response = value; },
      });
      return response;
    },
  };
}

test('only POST envelopes for the configured Sentry origin and project are answered locally', async () => {
  const { isolateSentryTelemetry } = load(helperSource, { NEXT_PUBLIC_SENTRY_DSN: testDsn });
  const h = pageHarness();
  await isolateSentryTelemetry(h.page);
  const result = await h.request('https://telemetry.example.test/api/12345/envelope/?sentry_key=synthetic-public-key');
  assert.equal(result.status, 204);
  assert.equal(result.headers['access-control-allow-origin'], '*');
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].kind, 'local');
});

test('application, auth and unrelated telemetry 429 responses remain untouched', async () => {
  const { isolateSentryTelemetry } = load(helperSource, { NEXT_PUBLIC_SENTRY_DSN: testDsn });
  const h = pageHarness();
  await isolateSentryTelemetry(h.page);
  const original = { status: 429, body: 'application-rate-limit', headers: { 'retry-after': '30' } };
  for (const url of [
    'https://app.example.test/api/booster/publish-now',
    'https://auth.example.test/auth/v1/token',
    'https://other.example.test/api/12345/envelope/',
    'https://telemetry.example.test/api/99999/envelope/',
    'https://telemetry.example.test/api/12345/store/',
    'https://telemetry.example.test/api/12345/envelope/extra',
    'https://telemetry.example.test:8443/api/12345/envelope/',
    'http://telemetry.example.test/api/12345/envelope/',
  ]) {
    assert.equal(await h.request(url, 'POST', original), original);
  }
  assert.equal(h.calls.length, 8);
  assert.ok(h.calls.every(({ kind }) => kind === 'upstream'));
});

test('GET, OPTIONS and other methods on the same endpoint remain untouched', async () => {
  const { isolateSentryTelemetry } = load(helperSource, { NEXT_PUBLIC_SENTRY_DSN: testDsn });
  const h = pageHarness();
  await isolateSentryTelemetry(h.page);
  const original = { status: 429, body: 'method-not-isolated' };
  for (const method of ['GET', 'OPTIONS', 'PUT', 'DELETE']) {
    assert.equal(await h.request('https://telemetry.example.test/api/12345/envelope/', method, original), original);
  }
  assert.ok(h.calls.every(({ kind }) => kind === 'upstream'));
});

test('missing or malformed DSNs do not register a route', async () => {
  for (const dsn of [undefined, '', 'not-a-url', 'ftp://key@telemetry.example.test/12345',
    'https://telemetry.example.test/12345', 'https://key@telemetry.example.test/not-a-project',
    'https://key@telemetry.example.test/12345?unexpected=query']) {
    const { isolateSentryTelemetry } = load(helperSource, { NEXT_PUBLIC_SENTRY_DSN: dsn });
    const h = pageHarness();
    await isolateSentryTelemetry(h.page);
    assert.equal(h.routes.length, 0);
  }
});

test('installation is idempotent per page and each new page gets its own route', async () => {
  const { isolateSentryTelemetry } = load(helperSource, { NEXT_PUBLIC_SENTRY_DSN: testDsn });
  const first = pageHarness();
  const second = pageHarness();
  await Promise.all([isolateSentryTelemetry(first.page), isolateSentryTelemetry(first.page)]);
  await isolateSentryTelemetry(first.page);
  await isolateSentryTelemetry(second.page);
  assert.equal(first.routes.length, 1);
  assert.equal(second.routes.length, 1);
});

test('the awaited login installs telemetry isolation before its preauthenticated navigation', async () => {
  let ready;
  const registration = new Promise((resolve) => { ready = resolve; });
  const h = pageHarness(registration);
  const env = { NEXT_PUBLIC_SENTRY_DSN: testDsn, E2E_EMAIL: 'synthetic@example.test', E2E_PASSWORD: 'synthetic' };
  const helper = load(helperSource, env);
  const { login } = load(authSource, env, {
    './sentryTelemetry': helper,
    '@playwright/test': { expect: () => assert.fail('the preauthenticated fast path must not assert login UI') },
  });
  const navigations = [];
  h.page.goto = async (url) => { navigations.push(url); };
  h.page.url = () => 'http://127.0.0.1:3000/dashboard';
  const loginPromise = login(h.page);
  await Promise.resolve();
  assert.equal(h.routes.length, 1);
  assert.deepEqual(navigations, []);
  ready();
  await loginPromise;
  assert.deepEqual(navigations, ['/dashboard']);
});

test('the real-form login also waits for telemetry isolation before navigation', async () => {
  let ready;
  const registration = new Promise((resolve) => { ready = resolve; });
  const h = pageHarness(registration);
  const env = { NEXT_PUBLIC_SENTRY_DSN: testDsn, E2E_EMAIL: 'synthetic@example.test', E2E_PASSWORD: 'synthetic' };
  const { login } = load(authSource, env, {
    './sentryTelemetry': load(helperSource, env),
    '@playwright/test': { expect: () => assert.fail('the synthetic login must reach its dashboard') },
  });
  const navigations = [];
  let currentUrl = 'http://127.0.0.1:3000/';
  h.page.goto = async (url) => { navigations.push(url); currentUrl = `http://127.0.0.1:3000${url}`; };
  h.page.url = () => currentUrl;
  h.page.on = () => {};
  h.page.off = () => {};
  h.page.getByTestId = () => ({
    fill: async () => {},
    click: async () => { currentUrl = 'http://127.0.0.1:3000/dashboard'; },
  });
  const loginPromise = login(h.page, { forceUi: true });
  await Promise.resolve();
  assert.deepEqual(navigations, []);
  ready();
  await loginPromise;
  assert.deepEqual(navigations, ['/login']);
});

test('a failed route installation cannot silently allow navigation and can be retried', async () => {
  const { isolateSentryTelemetry } = load(helperSource, { NEXT_PUBLIC_SENTRY_DSN: testDsn });
  let attempts = 0;
  const page = {
    route: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('synthetic-route-registration-failure');
    },
  };
  await assert.rejects(isolateSentryTelemetry(page), /synthetic-route-registration-failure/);
  await isolateSentryTelemetry(page);
  assert.equal(attempts, 2);
});

test('the runtime collector still reports HTTP 429 console errors', async () => {
  const runtimeSource = readFileSync(new URL('../e2e/helpers/runtime.ts', import.meta.url), 'utf8');
  const { attachRuntimeErrorTracking } = load(runtimeSource, {}, {
    '@playwright/test': { expect: (actual) => ({ toEqual: (expected) => assert.deepEqual(actual, expected) }) },
  });
  const listeners = new Map();
  const runtime = attachRuntimeErrorTracking({ on: (event, listener) => listeners.set(event, listener) });
  listeners.get('console')({
    type: () => 'error',
    text: () => 'Failed to load resource: the server responded with a status of 429 (Too Many Requests)',
  });
  await assert.rejects(runtime.expectNoErrors());
});
