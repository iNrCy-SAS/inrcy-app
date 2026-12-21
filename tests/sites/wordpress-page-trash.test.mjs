import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { ACCOUNT, modules } from './page-selection.fixture.mjs';

const origin = 'https://app.example', siteUrl = 'https://atelier.example/';
const target = { connectionId: randomUUID(), connectionVersion: 3 };
const path = 'inrcy-elementor/v1/pages/12/trash', companionRevision = 'c'.repeat(64);
const post = { id: 12, type: 'page', status: 'publish', title: { raw: 'Atelier' }, excerpt: { raw: '' },
  content: { raw: '<p>Nos services</p>' }, slug: 'atelier', meta: {}, inrcy_site: '1.2.0' };

// Use real access, account, revision and route logic. All WordPress and
// Supabase calls terminate at the in-memory boundaries below.
async function fixture() {
  const data = { page: structuredClone(post), actor: randomUUID(), version: target.connectionVersion,
    rights: { edit_pages: true, delete_pages: true }, workspace: 'connect', reads: [], writes: [], events: [],
    state: { ok: true, id: 12, status: 'publish', revision: companionRevision, fingerprint: 'f'.repeat(64) } };
  const remote = {
    SitesRemoteHttpError: class extends Error {}, validatePublicHttpsUrl: input => new URL(input),
    createPublicHttpsJsonSession: () => ({ requestJson: remote.requestPublicHttpsJson, close() {} }),
    async requestPublicHttpsJson(input, options) {
      const url = new URL(input);
      assert.equal(url.origin + '/', siteUrl);
      const endpoint = url.pathname.slice('/wp-json/'.length);
      const reply = value => ({ status: 200, data: structuredClone(value) });
      if (options.method === 'POST' || options.method === 'DELETE') {
        data.events.push('write');
        data.writes.push({ method: options.method, endpoint, payload: options.json });
        if (options.method === 'DELETE') {
          assert.equal(url.searchParams.get('force'), 'false');
          data.page.status = 'trash';
          return reply(data.page);
        }
        assert.equal(endpoint, path);
        if (data.reject) return { status: data.reject, data: { code: data.refusalCode } };
        data.state.status = options.json.operation === 'trash' ? 'trash' : 'draft';
        data.state.revision = (data.state.status === 'trash' ? 'd' : 'e').repeat(64);
        if (!data.ignore) data.page.status = data.state.status;
        if (data.lost) throw Error('ack lost');
        return reply({ ...data.state, ...data.ack });
      }
      if (!endpoint) return reply({ namespaces: ['wp/v2'] });
      if (endpoint === 'wp/v2/users/me') return reply({ id: 1, inrcy_site_companion: '1.2.0', capabilities: data.rights });
      if (endpoint === 'wp/v2/users/me/application-passwords/introspect') return reply({ uuid: randomUUID() });
      data.reads.push(endpoint);
      data.events.push('read');
      if (endpoint === path) {
        if (data.unsupported) return { status: 404 };
        if (data.writes.length && data.readbackFailure) throw Error('readback unavailable');
        if (data.changeConnection) data.version++;
        return reply({ ...data.state, ...(data.writes.length ? data.readback : {}) });
      }
      assert.equal(endpoint, data.page.type === 'post' ? 'wp/v2/posts/12' : 'wp/v2/pages/12');
      assert.equal(url.searchParams.get('context'), 'edit');
      return reply(data.page);
    },
  };
  const load = modules({
    'next/server': { NextResponse: { json: Response.json } },
    '@/lib/multicompte/server': { getCurrentInrcyAccountScope: async () => ({ user: { id: data.actor }, scope: { activeAccount: { id: ACCOUNT } } }) },
    './adminPilotAccess': { isSiteAdminPilotConfigured: () => true, isSiteAdminPilotIdentityAllowed: async () => true },
    './professionalAccess': {}, './siteProfessionalCreation': {}, './siteProfessionalPublicationPolicy': {},
    './store': { readWordPressStoredConnection: async () => ({ id: target.connectionId, version: data.version, snapshot: { siteUrl }, credential_enc: 'encrypted' }) },
    './credentials': { decryptSiteCredentials: () => ({ siteUrl, username: 'editor', applicationPassword: 'a'.repeat(24) }) },
    '@/lib/sites/remoteHttp': remote, '@/lib/rateLimit': { enforceRateLimit: async () => null },
    '@/lib/sites/wordpressPageReceipt': {}, '@/lib/sites/wordpressPreview': {}, '@/lib/sites/wordpressSeoInspection': {},
    '@/lib/sites/siteWordPressStorage': { siteWordPressTable: (id, name) => {
      assert.equal(id, ACCOUNT); assert.equal(name, 'changes');
      const filters = {};
      return { select() { return this; }, eq(k, v) { filters[k] = v; return this; },
        in(k, v) { filters[k] = v; return this; }, limit: () => {
          assert.deepEqual(filters, { account_id: ACCOUNT, site_url: siteUrl, content_kind: data.page.type === 'page' ? 'pages' : 'posts',
            content_id: 12, status: ['applying', 'reconcile_required'] });
          data.events.push('guard');
          return { data: data.busy ? [{ id: 'existing' }] : [] };
        } };
    } },
    '@/lib/supabaseAdmin': { supabaseAdmin: { rpc: () => ({ abortSignal: () => ({ data: { ok: true, accountId: ACCOUNT, path: data.workspace, revision: 1 } }) }) } },
  });
  const trash = load('app/api/sites/wordpress/pages/trash/route.ts');
  const detail = load('app/api/sites/wordpress/content/[kind]/[id]/route.ts');
  function content(kind) { return { params: Promise.resolve({ kind, id: '12' }) }; }
  async function revision(kind = 'pages') {
    const request = new Request(origin + '/api/sites/wordpress/content/' + kind + '/12?' + new URLSearchParams(target),
      { headers: { 'X-Inrcy-Account-Id': ACCOUNT } });
    const response = await (await detail.GET(request, content(kind))).json();
    assert.equal(response.ok, true, JSON.stringify(response));
    return response.document.revision;
  }
  const expectedRevision = await revision();
  data.reads = []; data.events = [];
  function request(suffix, method, body, headers = {}) {
    return new Request(origin + '/api/sites/wordpress/' + suffix, { method,
      headers: { origin, 'content-type': 'application/json', 'X-Inrcy-Account-Id': ACCOUNT, ...headers },
      body: JSON.stringify({ ...target, ...body }) });
  }
  async function send(input = {}, headers) {
    return (await trash.POST(request('pages/trash', 'POST',
      { contentId: 12, operation: 'trash', confirm: true, expectedRevision, ...input }, headers))).json();
  }
  async function legacy(kind) {
    return (await detail.DELETE(request('content/' + kind + '/12', 'DELETE',
      { expectedRevision: await revision(kind) }), content(kind))).json();
  }
  return { data, expectedRevision, send, legacy, revision };
}

test('trash and restore verify both the companion and the page, undo always restores a draft', async () => {
  const { data, send, revision } = await fixture();
  const response = await send();
  assert.equal(response.ok, true, JSON.stringify(response));
  assert.equal(response.accountId, ACCOUNT);
  const undo = response.result.revision;
  assert.match(undo, /^[a-f0-9]{64}$/u);
  assert.notEqual(undo, data.state.revision);
  assert.deepEqual(response.result, { id: 12, kind: 'pages', status: 'trash', previousStatus: 'publish', revision: undo, verified: true });
  assert.deepEqual(data.events, ['read', 'read', 'guard', 'write', 'read', 'read']);
  assert.deepEqual(data.writes, [{ method: 'POST', endpoint: path, payload: { operation: 'trash', revision: companionRevision, confirm: true } }]);
  assert.equal((await send()).code, 'SITE_CONTENT_CHANGED');
  assert.equal((await send({ operation: 'restore', expectedRevision: await revision() })).code, 'SITE_CONTENT_CHANGED');
  const actor = data.actor;
  data.actor = randomUUID();
  assert.equal((await send({ operation: 'restore', expectedRevision: undo })).code, 'SITE_CONTENT_CHANGED');
  data.actor = actor;
  const restored = await send({ operation: 'restore', expectedRevision: undo });
  assert.deepEqual(restored.result, { id: 12, kind: 'pages', status: 'draft', previousStatus: 'trash', revision: await revision(), verified: true });
  assert.equal((await send({ operation: 'restore', expectedRevision: undo })).code, 'SITE_CONTENT_CHANGED');
  assert.equal(data.writes.length, 2);
  assert.deepEqual(data.writes[1].payload, { operation: 'restore', revision: 'd'.repeat(64), confirm: true });
});

test('no account, path, connection, revision, confirmation, ID or capability override', async () => {
  const { send, data } = await fixture();
  for (const body of [{ force: true }, { operation: 'delete' }, { kind: 'posts' }, { contentId: '../12' },
    { contentId: '12' }, { contentId: 0 }, { contentId: 1.5 }, { contentId: 1e15 }, { id: 12 }, { expectedRevision: 'x' }]) {
    assert.equal((await send(body)).code, 'SITE_INVALID_REQUEST');
  }
  assert.equal((await send({ confirm: false })).code, 'SITE_PUBLISHED_CONFIRMATION_REQUIRED');
  assert.equal((await send({}, { 'X-Inrcy-Account-Id': randomUUID() })).code, 'SITE_ACCOUNT_CHANGED');
  assert.equal((await send({}, { origin: 'https://elsewhere.example' })).code, 'SITE_ORIGIN_REJECTED');
  assert.equal((await send({ connectionVersion: 1 })).code, 'SITE_CONNECTION_CHANGED');
  data.workspace = 'create';
  assert.equal((await send()).code, 'SITE_WORKSPACE_PATH_CONFLICT');
  data.workspace = 'connect';
  data.rights.delete_pages = false;
  assert.equal((await send()).code, 'SITE_PERMISSION_DENIED');
  assert.equal(data.reads.length, 0);
  data.rights.delete_pages = true;
  data.unsupported = true;
  assert.equal((await send()).code, 'SITE_CONTENT_UNSUPPORTED');
  data.unsupported = false;
  data.page.inrcy_site = '1.1.0';
  assert.equal((await send()).code, 'SITE_CONTENT_UNSUPPORTED');
  data.page.inrcy_site = '1.2.0';
  assert.equal((await send({ expectedRevision: '1'.repeat(64) })).code, 'SITE_CONTENT_CHANGED');
  data.busy = true;
  assert.equal((await send()).code, 'SITE_RECONCILIATION_REQUIRED');
  data.busy = false; data.changeConnection = true;
  assert.equal((await send()).code, 'SITE_CONNECTION_CHANGED');
  assert.equal(data.writes.length, 0);
});

test('uncertain responses, wrong identities, altered content and stale readbacks never trigger an automatic retry', async () => {
  for (const patch of [{ lost: true }, { reject: 500 }, { reject: 409 }, { ignore: true }, { ack: { deleted: true } }, { ack: { id: 13 } },
    { ack: { revision: companionRevision } }, { ack: { status: 'publish' } }, { readbackFailure: true },
    { readback: { id: 13 } }, { readback: { revision: '2'.repeat(64) } }, { readback: { fingerprint: '2'.repeat(64) } }]) {
    const { send, data } = await fixture();
    Object.assign(data, patch);
    assert.equal((await send()).code, 'SITE_RECONCILIATION_REQUIRED', JSON.stringify(patch));
    assert.equal(data.writes.length, 1);
  }
});

test('known pre-write refusals never fall back to another endpoint', async () => {
  for (const [reject, refusalCode, reason] of [[403, 'inrcy_page_trash_forbidden', 'SITE_PERMISSION_DENIED'],
    [409, 'inrcy_page_trash_busy', 'SITE_CONTENT_CHANGED'], [422, 'inrcy_page_trash_protected', 'SITE_CONTENT_UNSUPPORTED']]) {
    const { send, data } = await fixture();
    Object.assign(data, { reject, refusalCode });
    assert.equal((await send()).code, reason);
    assert.deepEqual(data.writes.map(w => w.endpoint), [path]);
  }
});

test('the legacy endpoint cannot bypass page protections and still supports reversible post trash', async () => {
  const { data, legacy } = await fixture();
  assert.equal((await legacy('pages')).code, 'SITE_CONTENT_UNSUPPORTED');
  delete data.page.inrcy_site;
  assert.equal((await legacy('pages')).code, 'SITE_CONTENT_UNSUPPORTED');
  assert.equal(data.writes.length, 0);
  data.page.type = 'post'; data.rights.delete_posts = true;
  assert.equal((await legacy('posts')).result.verified, true);
  assert.deepEqual(data.writes.map(w => w.endpoint), ['wp/v2/posts/12']);
});

const php = process.env.INRCY_TEST_PHP_BINARY || process.env.INRCY_PHP_BIN || 'php';
const probe = spawnSync(php, ['--version'], { encoding: 'utf8' });
const file = fileURLToPath(new URL('./wordpress-page-trash.fixture.php', import.meta.url));
for (const scenario of ['protection', 'disabled', 'restore', 'concurrency', 'verification']) {
  test('Companion page trash – ' + scenario, { skip: probe.error?.code === 'ENOENT' ? 'Set INRCY_TEST_PHP_BINARY for PHP tests.' : false }, () => {
    assert.deepEqual(JSON.parse(execFileSync(php, [file, scenario], { encoding: 'utf8', timeout: 15000 })), { ok: true, scenario });
  });
}
