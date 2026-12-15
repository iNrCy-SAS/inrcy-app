import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { expect as playwrightExpect } from '@playwright/test';
import ts from 'typescript';

const source = ts.transpileModule(readFileSync(new URL('../e2e/helpers/accounting.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const pages = ['/dashboard/devis', '/dashboard/devis/new', '/dashboard/factures', '/dashboard/factures/new'];

function fixture({ flag, hasGrant = false, status = 403, code = 'ACCOUNTING_ACCESS_REQUIRED' } = {}) {
  const calls = [];
  let url;
  const page = {
    async goto(path, options) {
      calls.push({ method: 'navigate', path, options });
      url = new URL(hasGrant ? path : '/dashboard', 'https://accounting.fixture.invalid');
    },
    request: { async get(path, options) {
      calls.push({ method: 'GET', path, options });
      return { status: () => status, json: async () => ({ code }) };
    } },
  };
  const expect = value => value === page ? {
    async toHaveURL(predicate) { assert.equal(predicate(url), true, 'the page must follow the configured permission'); },
  } : playwrightExpect(value);
  const record = { exports: {} };
  new Function('module', 'exports', 'require', 'process', source)(record, record.exports, name => {
    assert.equal(name, '@playwright/test');
    return { expect };
  }, { env: flag === undefined ? {} : { E2E_EXPECT_ACCOUNTING_ACCESS: flag } });
  return { ...record.exports, page, calls };
}

test('the accounting expectation defaults to denied and rejects ambiguous configuration', () => {
  const f = fixture();
  assert.equal(f.readExpectedAccountingAccess(undefined), false);
  assert.equal(f.readExpectedAccountingAccess('false'), false);
  assert.equal(f.readExpectedAccountingAccess('true'), true);
  for (const flag of ['', '1', 'yes', 'optional']) assert.throws(() => fixture({ flag }), /E2E_EXPECT_ACCOUNTING_ACCESS/);
});

test('all four restricted pages require a dashboard redirect and the exact read-only accounting API denial', async () => {
  for (const path of pages) for (const flag of [undefined, 'false']) {
    const f = fixture({ flag });
    assert.equal(await f.expectAccountingPageAccess(f.page, path), false);
    assert.deepEqual(f.calls, [
      { method: 'navigate', path, options: { waitUntil: 'domcontentloaded' } },
      { method: 'GET', path: '/api/documents/settings', options: { headers: { accept: 'application/json' }, failOnStatusCode: false } },
    ]);
  }
});

test('authorized configuration keeps the real editor route and its original positive field assertions reachable', async () => {
  for (const path of pages) {
    const f = fixture({ flag: 'true', hasGrant: true });
    assert.equal(await f.expectAccountingPageAccess(f.page, path), true);
    assert.deepEqual(f.calls, [{ method: 'navigate', path, options: { waitUntil: 'domcontentloaded' } }]);
  }
});

test('neither an unexpected authorization nor a missing configured grant can silently choose another scenario', async () => {
  for (const options of [{ flag: 'false', hasGrant: true }, { flag: 'true', hasGrant: false }]) {
    const f = fixture(options);
    await assert.rejects(f.expectAccountingPageAccess(f.page, pages[0]), /configured permission/);
    assert.equal(f.calls.length, 1);
  }
});

test('a successful response, backend failure or unrelated denial never satisfies the expected accounting refusal', async () => {
  for (const options of [{ status: 200 }, { status: 500 }, { status: 401 }, { code: 'PREMIUM_REQUIRED' }, { code: null }]) {
    const f = fixture(options);
    await assert.rejects(f.expectAccountingPageAccess(f.page, pages[0]));
  }
});
