import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ACCOUNT, modules, REVISION } from './page-selection.fixture.mjs';

const pilot = '636340f6-2017-4b1c-b698-49b3e1c7c482';
const actor = randomUUID(), siteId = randomUUID(), nextEligibleAt = '2027-01-19T10:00:00.000Z';
const publication = {
  siteId, hostId: 'native-test', version: 3, technicalUrl: 'https://host.example/sites/' + siteId + '/current/',
  manifestHash: 'b'.repeat(64), publicationId: randomUUID(),
};
const intent = { projectId: 'site-one', version: REVISION, operationId: randomUUID(), confirm: true };
const origin = 'https://app.example';

function fixture({ accountId = ACCOUNT, published = false } = {}) {
  const state = {
    active: accountId, actor, pilot: accountId === pilot, owner: true, pro: true, creation: true, ready: true,
    publication: true, capable: true, actions: [], dispatches: [], limits: [], done: false,
    timing: { accountId, available: false, pending: false, nextEligibleAt },
    row: { accountId, projectId: intent.projectId, version: intent.version, operationId: null, deleted: false, allowed: true, reason: null, host: published ? publication : null },
  };
  const db = {
    from(table) {
      const row = table === 'profiles' ? { user_id: actor, role: 'admin' }
        : { account_id: accountId, auth_user_id: actor, role: state.owner ? 'owner' : 'member', is_default: true };
      const q = { select: () => q, eq: () => q, in: () => q, limit: () => q, abortSignal: async () => ({ data: [row] }) };
      return q;
    },
    rpc(name, args) {
      return { abortSignal: async signal => {
        signal.throwIfAborted();
        assert.equal(args.p_account_id, accountId);
        assert.equal(args.p_actor_id, actor);
        if (name === 'inrcy_site_workspace_generation_window') return { data: state.timing };
        assert.equal(name, 'inrcy_site_generated_deletion');
        state.actions.push(args);
        const { p_action: action, p_operation_id: op } = args;
        if (!state.owner) return { error: { message: 'SITE_ACCESS_DENIED' } };
        if (state.errors?.[action]) return { error: { message: state.errors[action] } };
        if (action === 'read') state.afterRead?.();
        if (action === 'begin') state.row = { ...state.row, operationId: op, ...state.begin };
        if (action === 'finish') {
          state.done = true;
          if (state.lostFinish) throw Error('private storage failure');
        }
        if (state.done && op === intent.operationId) return { data: {
          accountId, projectId: intent.projectId, version: intent.version, operationId: intent.operationId,
          deleted: true, allowed: false, reason: null, host: null, ...state.completed,
        } };
        return { data: { ...state.row } };
      } };
    },
  };
  class FixtureError extends Error {}
  const load = modules({
    'next/server': { NextResponse: { json: Response.json } },
    '@/lib/multicompte/server': { getCurrentInrcyAccountScope: async () => state.actor && ({ user: { id: state.actor }, scope: { activeAccount: { id: state.active } } }) },
    '@/lib/supabaseAdmin': { supabaseAdmin: db },
    '@/lib/rateLimit': { enforceRateLimit: async options => { state.limits.push(options); return state.limit ?? null; } },
    './adminPilotAccess': { isSiteAdminPilotConfigured: () => state.pilot, isSiteAdminPilotIdentityAllowed: async () => state.pilot },
    './professionalAccess': { siteProfessionalAccess: async () => state.pro, siteProfessionalRolloutEnabled: () => state.pro },
    './siteProfessionalCreation': { professionalSiteCreationEnabled: () => state.creation, professionalSiteCreationReady: async () => state.ready },
    './siteProfessionalPublicationPolicy': { siteProfessionalPublicationEnabled: () => state.publication },
    './siteEditAllowance': {}, './poolContracts': { WordPressPoolError: FixtureError }, './publishingContracts': { SitePublishError: FixtureError }, './wordpress': { WordPressConnectorError: FixtureError },
    './siteStaticHost': {
      canDeleteStaticSite: id => state.capable && id === publication.hostId,
      getStaticHost: () => ({ getTechnicalUrl: () => publication.technicalUrl }),
      deleteStaticSiteFiles: async (id, scope, signal) => {
        signal.throwIfAborted();
        state.dispatches.push({ id, scope });
        if (state.lostHost) throw Error('private host failure');
        return { deleted: true, siteId, accountId, operationId: scope.operationId, version: publication.version, ...state.receipt };
      },
    },
  });
  const api = load('app/api/sites/delete/route.ts');
  const req = (method, data, headers = {}, path = '/api/sites/delete') => new Request(origin + path, {
    method, headers: { origin, 'content-type': 'application/json', 'X-Inrcy-Account-Id': accountId, ...headers },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  const get = () => api.GET(req('GET'));
  const post = (body = intent, headers) => api.POST(req('POST', body, headers));
  return { state, get, post, gate: path => load('lib/sites/access.ts').requireSiteAccess(req('GET', undefined, {}, path)) };
}

async function refused(response, code) {
  const data = await response.json();
  assert.ok(response.status >= 400, JSON.stringify(data));
  assert.equal(data.ok, false);
  assert.equal(data.code, code);
  assert.doesNotMatch(JSON.stringify(data), /private |native-test|manifestHash/u);
}

test('Premium creation owns one exact route, flags, account header, identity and SQL ownership are mandatory', async () => {
  const { state, get, post, gate } = fixture();
  assert.deepEqual(await gate('/api/sites/delete'), { accountId: ACCOUNT, actorId: actor, canManageInfrastructure: false });
  for (const path of ['/api/sites/delete/other', '/api/sites/deleted', '/api/sites/admin/delete']) {
    await assert.rejects(gate(path), { code: 'SITE_ACCESS_DENIED' });
  }
  for (const prop of ['pro', 'creation', 'ready']) {
    state[prop] = false;
    await refused(await get(), 'SITE_ACCESS_DENIED');
    await refused(await post(), 'SITE_ACCESS_DENIED');
    state[prop] = true;
  }
  state.actor = null;
  await refused(await get(), 'SITE_AUTH_REQUIRED');
  state.actor = actor;
  await refused(await post(intent, { 'X-Inrcy-Account-Id': randomUUID() }), 'SITE_ACCOUNT_CHANGED');
  assert.equal(state.actions.length, 0);
  state.owner = false;
  await refused(await post(), 'SITE_ACCESS_DENIED');
  assert.deepEqual(state.actions.map(row => row.p_action), ['read']);
});

test('same-origin, JSON, rate limit, explicit confirmation and closed command schema are enforced before reservation', async () => {
  const { state, post } = fixture();
  await refused(await post(intent, { origin: 'https://other.example' }), 'SITE_ORIGIN_REJECTED');
  await refused(await post(intent, { 'sec-fetch-site': 'cross-site' }), 'SITE_ORIGIN_REJECTED');
  await refused(await post(intent, { 'content-type': 'text/plain' }), 'SITE_INVALID_REQUEST');
  await refused(await post({ ...intent, projectId: 'x'.repeat(2048) }), 'SITE_BODY_TOO_LARGE');
  for (const changes of [{ confirm: false }, { confirm: undefined }, { projectId: ' ' }, { projectId: 'a\nb' }, { projectId: 'x'.repeat(121) },
    { version: 1 }, { operationId: null }, { operationId: 'unknown' }, { accountId: ACCOUNT }, { host: publication }, { domain: true }, { receipt: {} }]) {
    await refused(await post({ ...intent, ...changes }), 'SITE_INVALID_REQUEST');
  }
  state.limit = Response.json({ ok: false, code: 'RATE_LIMITED' }, { status: 429 });
  assert.equal((await post()).status, 429);
  assert.equal(state.limits.at(-1).identifier, actor + ':' + ACCOUNT);
  assert.deepEqual(state.actions, []);
});

test('preview respects the 30 day window, returns no host internals and never mutates the selected draft', async () => {
  const { state, get, post } = fixture();
  state.publication = false;
  state.capable = false;
  const preview = await get();
  assert.equal(preview.headers.get('cache-control'), 'no-store, private');
  assert.deepEqual(await preview.json(), {
    ok: true, accountId: ACCOUNT, projectId: intent.projectId, version: REVISION, operationId: null, published: false,
    siteUrl: null, reason: null, allowed: true, nextEligibleAt,
  });
  assert.deepEqual(state.actions, [{ p_account_id: ACCOUNT, p_actor_id: actor, p_action: 'read', p_project_id: null, p_operation_id: null, p_version: null, p_receipt: null }]);
  assert.deepEqual(await (await post()).json(), { ok: true, accountId: ACCOUNT, deleted: true, projectId: intent.projectId, operationId: intent.operationId });
  assert.deepEqual(state.actions.map(row => row.p_action), ['read', 'read', 'begin', 'finish']);
  assert.ok(state.actions.slice(1).every(row => row.p_receipt === null && row.p_operation_id === intent.operationId && row.p_project_id === intent.projectId && row.p_version === REVISION));
  assert.deepEqual(state.dispatches, []);
});

test('domain, order, WordPress, workspace conflict, absent site and busy state all prevent a write', async () => {
  const { state, get, post } = fixture({ published: true });
  for (const reason of ['domain', 'billing', 'wordpress', 'conflict', 'no_site', 'busy']) {
    state.row = { ...state.row, host: null, projectId: reason === 'no_site' ? null : intent.projectId, allowed: false, reason, version: null };
    const preview = await (await get()).json();
    assert.equal(preview.allowed, false);
    assert.equal(preview.reason, reason);
    await refused(await post(), 'SITE_DELETE_' + (reason === 'no_site' ? 'CONFLICT' : reason.toUpperCase()));
  }
  assert.ok(state.actions.every(row => row.p_action === 'read'));
  assert.deepEqual(state.dispatches, []);
});

test('published sites require the rollout, exact technical URL and configured removal capability', async () => {
  const { state, get, post } = fixture({ published: true });
  state.publication = false;
  assert.equal((await (await get()).json()).reason, 'disabled');
  await refused(await post(), 'SITE_DELETE_DISABLED');
  state.publication = true;
  state.capable = false;
  assert.equal((await (await get()).json()).reason, 'host');
  await refused(await post(), 'SITE_DELETE_HOST');
  state.capable = true;
  state.row.host = { ...publication, technicalUrl: 'https://other.example/' };
  const invalid = await (await get()).json();
  assert.equal(invalid.siteUrl, null);
  await refused(await post(), 'SITE_DELETE_HOST');
  assert.ok(state.actions.every(row => row.p_action === 'read'));
  assert.deepEqual(state.dispatches, []);
});

test('pilot owner with verified role can remove a published technical site without granting infrastructure access to a member', async () => {
  const { state, get, post } = fixture({ published: true, accountId: pilot });
  state.publication = state.pro = state.creation = false;
  state.owner = false;
  await refused(await get(), 'SITE_ACCESS_DENIED');
  assert.deepEqual(state.actions, []);
  state.owner = true;
  state.timing = { accountId: pilot, available: true, pending: false, nextEligibleAt: null };
  const preview = await (await get()).json();
  assert.equal(preview.published, true);
  assert.equal(preview.siteUrl, publication.technicalUrl);
  assert.equal(preview.nextEligibleAt, null);
  assert.doesNotMatch(JSON.stringify(preview), /manifestHash|hostId|publicationId/u);
  state.receipt = { extra: 'not persisted' };
  const result = await (await post()).json();
  assert.deepEqual(result, { ok: true, accountId: pilot, deleted: true, projectId: intent.projectId, operationId: intent.operationId });
  assert.deepEqual(state.dispatches, [{ id: publication.hostId, scope: {
    accountId: pilot, siteId, operationId: intent.operationId, expectedVersion: publication.version,
    manifestHash: publication.manifestHash, publicationId: publication.publicationId,
  } }]);
  assert.deepEqual(state.actions.at(-1).p_receipt, { accountId: pilot, siteId, operationId: intent.operationId, version: publication.version, deleted: true });
});

test('stale versions, forged or stale scopes, concurrent activity and an account switch stop dispatch', async () => {
  const { state, post } = fixture({ published: true });
  for (const changes of [{ version: 'c'.repeat(64) }, { projectId: 'another-project' }, { operationId: publication.publicationId }]) {
    await refused(await post({ ...intent, ...changes }), 'SITE_DELETE_CONFLICT');
  }
  state.afterRead = () => { state.active = randomUUID(); };
  await refused(await post(), 'SITE_ACCOUNT_CHANGED');
  assert.ok(state.actions.every(row => row.p_action === 'read'));
  state.afterRead = null;
  state.active = ACCOUNT;
  for (const code of ['SITE_DELETE_BUSY', 'SITE_DELETE_CONFLICT', 'SITE_DELETE_DOMAIN_PROTECTED']) {
    state.errors = { begin: code };
    await refused(await post(), code.replace('_PROTECTED', ''));
  }
  state.errors = null;
  state.begin = { host: { ...publication, manifestHash: 'c'.repeat(64) } };
  await refused(await post(), 'SITE_DELETE_CONFLICT');
  assert.deepEqual(state.dispatches, []);
});

test('malformed storage and missing timing data fail closed and disclose no private exception', async () => {
  const { state, get, post } = fixture({ published: true });
  state.timing.pending = true;
  assert.equal((await (await get()).json()).reason, 'busy');
  state.timing.accountId = randomUUID();
  await refused(await get(), 'SITE_STORAGE_UNAVAILABLE');
  const correct = state.row;
  for (const patch of [{ accountId: randomUUID() }, { host: undefined }, { host: { ...publication, version: 0 } },
    { reason: 'unexpected' }, { allowed: false }, { version: null }, { deleted: true }]) {
    state.row = { ...correct, ...patch };
    await refused(await post(), 'SITE_STORAGE_UNAVAILABLE');
  }
  state.errors = { read: 'private storage error' };
  await refused(await post(), 'SITE_STORAGE_UNAVAILABLE');
  assert.deepEqual(state.dispatches, []);
});

test('missing or mismatched host proof never reaches finish and only the reserved operation may resume', async () => {
  const { state, get, post } = fixture({ published: true });
  state.lostHost = true;
  await refused(await post(), 'SITE_DELETE_UNCONFIRMED');
  state.lostHost = false;
  const retry = await (await get()).json();
  assert.equal(retry.operationId, intent.operationId);
  assert.equal(retry.allowed, true);
  await refused(await post({ ...intent, operationId: randomUUID() }), 'SITE_DELETE_CONFLICT');
  assert.equal(state.dispatches.length, 1);
  for (const receipt of [{ deleted: false }, { version: 4 }, { siteId: randomUUID() }, { accountId: randomUUID() }, { operationId: randomUUID() }]) {
    state.receipt = receipt;
    await refused(await post(), 'SITE_DELETE_UNCONFIRMED');
  }
  assert.ok(state.actions.every(row => ['read', 'begin'].includes(row.p_action)));
  state.receipt = null;
  assert.equal((await (await post()).json()).deleted, true);
  assert.ok(state.dispatches.every(call => call.scope.operationId === intent.operationId));
  assert.equal(state.actions.filter(row => row.p_action === 'finish').length, 1);
});

test('a lost finish is acknowledged by the exact durable proof after workspace reset without touching a new site', async () => {
  const { state, post } = fixture({ published: true });
  state.lostFinish = true;
  await refused(await post(), 'SITE_DELETE_UNCONFIRMED');
  state.capable = false;
  state.row = { ...state.row, host: null, projectId: 'new-site' };
  for (const completed of [{ projectId: 'new-site' }, { operationId: randomUUID() }, { version: 'f'.repeat(64) }, { accountId: randomUUID() }]) {
    state.completed = completed;
    await refused(await post(), 'SITE_STORAGE_UNAVAILABLE');
  }
  state.completed = null;
  assert.deepEqual(await (await post()).json(), { ok: true, deleted: true, accountId: ACCOUNT, projectId: intent.projectId, operationId: intent.operationId });
  assert.equal(state.dispatches.length, 1);
  assert.ok(state.actions.slice(3).every(row => row.p_action === 'read'));
});
