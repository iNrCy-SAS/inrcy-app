import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { ACCOUNT, modules } from './page-selection.fixture.mjs';

const origin = 'https://app.example', siteUrl = 'https://atelier.example/', actor = randomUUID();
const connectionId = randomUUID(), target = { connectionId, connectionVersion: 1 };
const ai = { mode: 'ai', title: 'Meubles en bois', instruction: 'Explique notre méthode.', locale: 'fr-FR' };
const manual = { mode: 'create', title: ai.title, content: 'Une introduction.\n\n## Tables & chaises\nNos tables.\nNos chaises.' };
const secret = randomBytes(12).toString('hex');
const field = raw => ({ raw, rendered: raw.replace(/<!--[\s\S]*?-->/gu, '') });
const initialSecret = process.env.INRCY_CREDENTIALS_SECRET;
test.before(() => { process.env.INRCY_CREDENTIALS_SECRET = randomBytes(32).toString('base64'); });
test.after(() => {
  if (initialSecret === undefined) delete process.env.INRCY_CREDENTIALS_SECRET;
  else process.env.INRCY_CREDENTIALS_SECRET = initialSecret;
});

// Exercise the actual access, tenant + connection checks, execution receipts,
// pricing, serialization, write/readback and replay. No external calls.
function fixture() {
  const state = {
    version: 1, path: 'connect', remaining: 205, canEdit: true, writes: [], reads: [], models: [], events: [],
    answer: { excerpt: 'Notre atelier dessine vos meubles en bois.', introduction: 'Nous partons de vos usages.',
      sections: [{ heading: 'Votre pièce', paragraph: 'Décrivez les dimensions de votre pièce.' },
        { heading: 'Le choix du bois', paragraph: 'Contactez notre atelier pour choisir une essence.' }] },
  };
  const rows = [], operations = new Map();
  function locks() {
    const where = [];
    let create, changes;
    const run = () => {
      if (create) {
        if (rows.some(row => row.user_id === create.user_id && row.scope === create.scope && row.idempotency_key === create.idempotency_key)) return { data: [] };
        const row = { id: randomUUID(), ...create };
        rows.push(row);
        return { data: [structuredClone(row)] };
      }
      const row = rows.find(row => where.every(filter => filter(row)));
      if (state.rejectSave && changes?.result?.[state.rejectSave]) return { error: { code: 'UNAVAILABLE' } };
      if (row && changes) Object.assign(row, changes);
      return { data: structuredClone(row ?? null) };
    };
    return {
      upsert(payload) { assert.equal(payload.user_id, ACCOUNT); create = payload; return this; },
      update(payload) { changes = payload; return this; }, select() { return this; },
      eq(key, value) { where.push(row => row[key] === value); return this; },
      in(key, values) { where.push(row => values.includes(row[key])); return this; },
      lt(key, value) { where.push(row => row[key] < value); return this; },
      maybeSingle: run, then(resolve) { resolve(run()); },
    };
  }
  const db = {
    schema() { return this; },
    from(table) {
      if (table === 'execution_idempotency_locks') return locks();
      return { select() { return this; }, eq(_key, value) { assert.equal(value, ACCOUNT); return this; },
        order() { return this; }, limit() { return this; }, maybeSingle: () => ({ data: { company_legal_name: 'Atelier Aulne' } }) };
    },
    rpc(name, args) {
      assert.equal(args.p_account_id, ACCOUNT);
      assert.equal(args.p_actor_id, actor);
      return { abortSignal() {
        if (name === 'inrcy_site_workspace_path') return { data: { ok: true, accountId: ACCOUNT, path: state.path, revision: 1 } };
        assert.equal(name, 'inrcy_site_workspace_edit_operation');
        const { p_key: key, p_event: event, p_cost: cost } = args;
        assert.equal(cost, 200);
        state.events.push(event);
        const previous = operations.get(key);
        if (event === 'reserve' && previous) return { data: { claimed: false, state: previous } };
        if (event === 'reserve' && state.remaining < cost) return { error: { message: 'SITE_EDIT_WINDOW_EXHAUSTED' } };
        if (event === 'reserve') state.remaining -= cost;
        if (event === 'release' && previous === 'reserved') state.remaining += cost;
        const next = { reserve: 'reserved', complete: 'completed', release: 'released' }[event];
        operations.set(key, next);
        if (event === 'complete' && state.lostSettlement) throw Error('lost response');
        return { data: { claimed: true, state: next } };
      } };
    },
  };
  const remote = {
    SitesRemoteHttpError: class extends Error {}, validatePublicHttpsUrl: input => new URL(input),
    createPublicHttpsJsonSession: () => ({ requestJson: remote.requestPublicHttpsJson, close() {} }),
    async requestPublicHttpsJson(input, options) {
      const url = new URL(input);
      assert.equal(url.origin + '/', siteUrl);
      assert.equal(options.authorization, 'Basic ' + Buffer.from('editor:' + secret).toString('base64'));
      const path = url.pathname.slice('/wp-json/'.length);
      if (!path) return { status: 200, data: { namespaces: ['wp/v2'] } };
      if (path === 'wp/v2/users/me') return { status: 200, data: { id: 1, inrcy_site_companion: '1.2.0', capabilities: { edit_pages: state.canEdit, publish_pages: state.publish === true } } };
      if (path === 'wp/v2/users/me/application-passwords/introspect') return { status: 200, data: { uuid: randomUUID() } };
      assert.equal(url.searchParams.get('context'), 'edit');
      if (options.method !== 'POST') {
        state.reads.push(path);
        if (state.lostRead) throw Error('readback unavailable');
        return { status: 200, data: structuredClone(state.page) };
      }
      assert.equal(url.searchParams.get('_fields'), 'id');
      const patch = options.json;
      state.writes.push({ path, patch });
      if (state.lostWrite) throw Error('unknown');
      if (state.denyWrite) return { status: 403 };
      if (path === 'wp/v2/pages/33') {
        if (!state.ignored) Object.assign(state.page, { status: patch.status, slug: 'meubles' });
        if (state.tampered) state.page.title = field('Autre titre');
        return { status: 200, data: { id: 33 } };
      }
      state.page = { id: 33, type: 'page', status: 'draft', slug: '', title: field(patch.title), excerpt: field(patch.excerpt), content: field(patch.content) };
      return { status: 201, data: { id: 33 } };
    },
  };
  const load = modules({
    'next/server': { NextResponse: { json: Response.json } },
    '@/lib/multicompte/server': { getCurrentInrcyAccountScope: async () => ({ user: { id: actor }, scope: { activeAccount: { id: ACCOUNT } } }) },
    './adminPilotAccess': { isSiteAdminPilotConfigured: () => true, isSiteAdminPilotIdentityAllowed: async () => !state.professional },
    './professionalAccess': { siteProfessionalAccess: async accountId => accountId === ACCOUNT && state.professional },
    './siteProfessionalCreation': {}, './siteProfessionalPublicationPolicy': {},
    './store': { readWordPressStoredConnection: async () => ({ id: connectionId, version: state.version, snapshot: { siteUrl }, credential_enc: 'encrypted' }) },
    './credentials': { decryptSiteCredentials: () => ({ siteUrl, username: 'editor', applicationPassword: secret }) },
    '@/lib/sites/remoteHttp': remote, '@/lib/rateLimit': { enforceRateLimit: async () => null },
    '@/lib/sites/wordpressPreview': { loadWordPressPublicPage: async document => {
      state.previews = (state.previews ?? 0) + 1;
      if (state.offline) throw Error('unavailable');
      return { html: 'theme', elements: [], revision: document.revision, scriptsDisabled: true };
    } },
    '@/lib/sites/siteWordPressStorage': { siteWordPressTable: () => ({ select() { return this; }, eq() { return this; },
      in() { return this; }, limit: () => ({ data: state.busy ? [{id: 'existing'}] : [] }) }) },
    '@/lib/supabaseAdmin': { supabaseAdmin: db },
    '@/lib/aiGatewayPolicy': { createAiOperationBudget: () => ({}), getAiFeaturePolicy: () => ({ maxOutputTokens: 4500 }) },
    '@/lib/aiGatewayClient': { aiGenerateJSON: async options => {
      state.models.push(options);
      if (state.changed) state.version++;
      if (state.unavailable) throw Error('unavailable');
      return state.answer;
    } },
  });
  const route = load('app/api/sites/wordpress/pages/route.ts');
  async function send(input, headers = {}) {
    const request = new Request(origin + '/api/sites/wordpress/pages', { method: 'POST',
      headers: { origin, 'content-type': 'application/json', 'X-Inrcy-Account-Id': ACCOUNT, ...headers },
      body: JSON.stringify({ ...target, ...input }) });
    return (await route.POST(request)).json();
  }
  const content = load('app/api/sites/wordpress/content/[kind]/[id]/route.ts');
  async function publish(revision, extra = {}, kind = 'pages') {
    const request = new Request(origin + '/api/sites/wordpress/content/' + kind + '/33', { method: 'POST',
      headers: { origin, 'content-type': 'application/json', 'X-Inrcy-Account-Id': ACCOUNT },
      body: JSON.stringify({ ...target, expectedRevision: revision, confirmPublish: true, ...extra }) });
    return (await content.POST(request, { params: Promise.resolve({kind, id:'33'}) })).json();
  }
  async function detail(includePreview = false) {
    const request = new Request(origin + '/api/sites/wordpress/content/pages/33?' + new URLSearchParams({ ...target, includePreview: includePreview ? '1' : '0' }),
      { headers: { 'X-Inrcy-Account-Id': ACCOUNT } });
    return (await content.GET(request, { params: Promise.resolve({kind: 'pages', id:'33'}) })).json();
  }
  return { state, rows, send, publish, detail };
}

test('manual creation writes an editable Gutenberg draft only, then reads it back and deduplicates across tabs', async () => {
  const { state, rows, send } = fixture();
  const results = await Promise.all([send(manual), send(manual)]);
  const { document } = results.find(reply => reply.ok);
  assert.equal(document.status, 'draft');
  assert.equal(document.editor.kind, 'gutenberg');
  assert.equal(document.permissions.publish, false);
  assert.ok(document.editableFields.includes('content'));
  assert.equal(document.title.raw, manual.title);
  assert.match(document.content.raw, /<h2 class="wp-block-heading">Tables &amp; chaises<\/h2>/u);
  assert.match(document.content.raw, /<p>Nos tables\.<br>Nos chaises\.<\/p>/u);
  const retry = await send({ ...manual, content: manual.content.replaceAll('\n', '\r\n') });
  assert.equal(retry.replayed, true);
  assert.equal(retry.document.id, document.id);
  assert.deepEqual(state.writes, [{ path: 'wp/v2/pages', patch: { title: manual.title, excerpt: '', content: document.content.raw, status: 'draft' } }]);
  assert.ok(state.reads.length >= 2 && state.reads.every(path => path === 'wp/v2/pages/33'));
  assert.deepEqual(rows[0].result, { remoteId: 33 });
  assert.deepEqual(state.events, []);
  assert.equal(state.models.length, 0);
});

test('one AI preview uses the active professional profile, costs 200 credits and does not create until reviewed', async () => {
  const { state, rows, send } = fixture();
  const results = await Promise.all([send(ai), send(ai)]);
  const { draft } = results.find(reply => reply.ok);
  assert.equal(draft.title, ai.title);
  assert.match(draft.content, /## Votre pièce/u);
  assert.equal(state.models[0].accountId, ACCOUNT);
  assert.equal(state.models[0].feature, 'sites.improve');
  assert.equal(JSON.parse(state.models[0].input).company, 'Atelier Aulne');
  assert.ok(!JSON.stringify(state.models).includes(secret));
  assert.ok(!JSON.stringify(rows).includes(ai.title));
  assert.deepEqual(state.writes, []);
  const replay = await send(ai);
  assert.deepEqual(replay.draft, draft);
  assert.equal(replay.replayed, true);
  assert.equal(state.models.length, 1);
  assert.equal(state.remaining, 5);
  const edited = await send({ ...draft, title: 'Mes meubles', mode: 'create' });
  assert.equal(edited.document.title.raw, 'Mes meubles');
  assert.match(edited.document.content.raw, /wp:heading/u);
  assert.equal(state.writes.length, 1);
  assert.equal(state.remaining, 5);
});

test('recover only reads the matching AI copy, including at zero balance, without leasing or billing', async () => {
  const { state, rows, send } = fixture();
  const recover = { ...ai, mode: 'recover' };
  state.professional = true;
  state.remaining = 200;
  assert.equal((await send(recover)).code, 'SITE_CHANGE_NOT_FOUND');
  assert.deepEqual(rows, []);
  assert.deepEqual(state.events, []);
  assert.equal(state.models.length, 0);
  const generated = await send(ai);
  assert.ok(generated.ok);
  assert.equal(state.remaining, 0);
  const before = structuredClone(rows);
  const restored = await send(recover);
  assert.deepEqual(restored.draft, generated.draft);
  assert.equal(restored.replayed, true);
  assert.equal((await send({ ...recover, instruction: 'Autre sujet' })).code, 'SITE_CHANGE_NOT_FOUND');
  assert.equal((await send({ ...recover, locale: 'de-DE' })).code, 'SITE_CHANGE_NOT_FOUND');
  assert.equal((await send({ ...recover, content: 'Autre texte' })).code, 'SITE_INVALID_REQUEST');
  assert.deepEqual(rows, before);
  rows[0].status = 'running';
  assert.equal((await send(recover)).code, 'SITE_CHANGE_STATE_CONFLICT');
  rows[0].status = 'failed';
  assert.equal((await send(recover)).code, 'SITE_CHANGE_NOT_FOUND');
  rows[0].status = 'completed';
  state.canEdit = false;
  assert.equal((await send(recover)).code, 'SITE_PERMISSION_DENIED');
  assert.deepEqual(rows, before);
  assert.equal(state.models.length, 1);
  assert.deepEqual(state.events, ['reserve', 'complete']);
  assert.deepEqual(state.writes, []);
});

test('a lost settlement acknowledgement restores the encrypted copy without billing or calling AI twice', async () => {
  const { state, send } = fixture();
  state.lostSettlement = true;
  assert.equal((await send(ai)).ok, false);
  state.lostSettlement = false;
  assert.equal((await send(ai)).replayed, true);
  assert.equal(state.models.length, 1);
  assert.equal(state.remaining, 5);
  assert.deepEqual(state.events, ['reserve', 'complete', 'complete']);
});

test('invalid or unsafe AI copy, model errors and a changed connection release credits and permit a clean retry', async () => {
  const { state, send } = fixture();
  const first = state.answer;
  for (const paragraph of ['[gallery ids="7"]', '<script>alert(1)</script>', 'Un devis gratuit sous 24 heures.']) {
    state.answer = { ...first, introduction: paragraph };
    assert.equal((await send(ai)).code, 'SITE_AI_INVALID_RESPONSE');
    assert.equal(state.remaining, 205);
  }
  state.answer = first;
  state.unavailable = true;
  assert.equal((await send(ai)).code, 'SITE_AI_UNAVAILABLE');
  state.unavailable = false;
  state.changed = true;
  assert.equal((await send(ai)).code, 'SITE_CONNECTION_CHANGED');
  assert.equal(state.remaining, 205);
  state.changed = false;
  state.version = 1;
  assert.equal((await send(ai)).ok, true);
  assert.equal(state.remaining, 5);
  assert.deepEqual(state.writes, []);
});

test('fail closed on connection, account, path, permission, origin and wallet mismatches', async () => {
  const { state, send } = fixture();
  assert.equal((await send(ai, { origin: 'https://wrong.example' })).code, 'SITE_ORIGIN_REJECTED');
  assert.equal((await send(ai, { 'X-Inrcy-Account-Id': randomUUID() })).code, 'SITE_ACCOUNT_CHANGED');
  assert.equal((await send({ ...ai, connectionVersion: 2 })).code, 'SITE_CONNECTION_CHANGED');
  state.path = 'create';
  assert.equal((await send(manual)).code, 'SITE_WORKSPACE_PATH_CONFLICT');
  state.path = 'connect';
  state.canEdit = false;
  assert.equal((await send(ai)).code, 'SITE_PERMISSION_DENIED');
  assert.equal((await send(manual)).code, 'SITE_PERMISSION_DENIED');
  state.canEdit = true;
  state.remaining = 0;
  assert.equal((await send(ai)).code, 'SITE_AI_EDITS_EXHAUSTED');
  assert.deepEqual(state.models, []);
  assert.deepEqual(state.writes, []);
  assert.equal((await send(manual)).ok, true);
});

test('no caller-controlled post status, article, URL, tariff, executable content or model-to-WordPress forwarding', async () => {
  const { state, send } = fixture();
  for (const changes of [{ status: 'publish' }, { kind: 'posts' }, { siteUrl: 'https://other.example' }, { cost: 0 },
    { content: '<iframe>' }, { content: '[gallery]' }, { content: ' ' }, { title: 'a\nb' }, { title: 'x'.repeat(181) },
    { content: 'x'.repeat(20001) }, { excerpt: 'x'.repeat(501) }, { content: secret }, { mode: 'ai' }]) {
    assert.equal((await send({ ...manual, ...changes })).code, 'SITE_INVALID_REQUEST');
  }
  assert.equal((await send({ ...ai, instruction: secret })).ok, false);
  assert.equal((await send({ ...ai, instruction: 'x'.repeat(2001) })).code, 'SITE_INVALID_REQUEST');
  assert.deepEqual(state.models, []);
  assert.deepEqual(state.writes, []);
  assert.deepEqual(state.events, []);
});

test('an uncertain POST is never resent, and a known WordPress ID can recover through independent readback', async () => {
  const { state, send } = fixture();
  state.lostWrite = true;
  assert.equal((await send(manual)).code, 'SITE_RECONCILIATION_REQUIRED');
  state.lostWrite = false;
  assert.equal((await send(manual)).code, 'SITE_RECONCILIATION_REQUIRED');
  assert.equal(state.writes.length, 1);
  const other = { ...manual, title: 'Autre page' };
  state.lostRead = true;
  assert.equal((await send(other)).code, 'SITE_RECONCILIATION_REQUIRED');
  state.lostRead = false;
  assert.equal((await send(other)).replayed, true);
  state.page.status = 'publish';
  assert.equal((await send(other)).code, 'SITE_RECONCILIATION_REQUIRED');
  assert.equal(state.writes.length, 2);
});

test('explicit publication checks the draft revision, capabilities and confirmation, with no arbitrary post fields', async () => {
  const { state, send, publish } = fixture();
  const { document } = await send(manual);
  assert.equal((await publish(document.revision)).code, 'SITE_PERMISSION_DENIED');
  state.publish = true;
  assert.equal((await publish(document.revision, { confirmPublish: false })).code, 'SITE_PUBLISHED_CONFIRMATION_REQUIRED');
  assert.equal((await publish(document.revision, {}, 'posts')).code, 'SITE_PUBLISHED_CONFIRMATION_REQUIRED');
  assert.equal((await publish(document.revision, { status: 'publish' })).code, 'SITE_INVALID_REQUEST');
  assert.equal((await publish(document.revision, { content: 'Autre texte' })).code, 'SITE_INVALID_REQUEST');
  assert.equal((await publish('a'.repeat(64))).code, 'SITE_CONTENT_CHANGED');
  state.busy = true;
  assert.equal((await publish(document.revision)).code, 'SITE_RECONCILIATION_REQUIRED');
  state.busy = false;
  assert.equal(state.writes.length, 1);
  state.denyWrite = true;
  assert.equal((await publish(document.revision)).code, 'SITE_PERMISSION_DENIED');
  state.denyWrite = false;
  assert.equal((await publish(document.revision)).document.status, 'publish');
});

test('a Premium account can publish once across simultaneous confirmations, verify the generated slug, then replay by reading', async () => {
  const { state, send, publish, rows } = fixture();
  state.professional = true;
  state.publish = true;
  const { document } = await send(manual);
  const attempts = await Promise.all([publish(document.revision), publish(document.revision)]);
  const page = attempts.find(reply => reply.ok).document;
  assert.equal(page.status, 'publish');
  assert.equal(page.slug, 'meubles');
  assert.equal(page.content.raw, document.content.raw);
  assert.notEqual(page.revision, document.revision);
  assert.equal((await publish(document.revision)).document.revision, page.revision);
  assert.deepEqual(state.writes.slice(1), [{ path: 'wp/v2/pages/33', patch: { status: 'publish' } }]);
  assert.deepEqual(rows[1].result, { remoteId: 33, revision: page.revision });
  assert.ok(state.reads.length >= 4);
  assert.deepEqual(state.events, []);
});

test('unknown, ignored or altered publications are flagged and never replay the status POST', async () => {
  for (const issue of ['lostWrite', 'ignored', 'tampered']) {
    const { state, send, publish } = fixture();
    state.publish = true;
    const { document } = await send(manual);
    state[issue] = true;
    assert.equal((await publish(document.revision)).code, 'SITE_RECONCILIATION_REQUIRED');
    state[issue] = false;
    assert.equal((await publish(document.revision)).code, 'SITE_RECONCILIATION_REQUIRED');
    assert.equal(state.writes.length, 2);
  }
});

test('a failed receipt save releases AI credits and blocks WordPress before dispatch, or requires verification after dispatch', async () => {
  const { state, send } = fixture();
  state.rejectSave = 'encrypted';
  assert.equal((await send(ai)).code, 'SITE_STORAGE_UNAVAILABLE');
  assert.equal(state.remaining, 205);
  assert.deepEqual(state.events, ['reserve', 'release']);
  state.rejectSave = 'pending';
  assert.equal((await send(manual)).code, 'SITE_STORAGE_UNAVAILABLE');
  assert.deepEqual(state.writes, []);
  state.rejectSave = 'remoteId';
  assert.equal((await send(manual)).code, 'SITE_RECONCILIATION_REQUIRED');
  state.rejectSave = null;
  assert.equal((await send(manual)).code, 'SITE_RECONCILIATION_REQUIRED');
  assert.equal(state.writes.length, 1);
  assert.equal((await send(ai)).ok, true);
  assert.equal(state.remaining, 5);
});

test('editor reads one authenticated document, includes only the matching public theme, never requests drafts, and tolerates a public outage', async () => {
  const { state, send, detail } = fixture();
  await send(manual);
  state.page.link = siteUrl + 'meubles/';
  assert.equal((await detail(true)).preview, undefined);
  state.page.status = 'publish';
  assert.equal((await detail()).preview, undefined);
  assert.equal(state.previews, undefined);
  state.reads.length = 0;
  const page = await detail(true);
  assert.equal(page.preview.revision, page.document.revision);
  assert.equal(page.preview.scriptsDisabled, true);
  assert.deepEqual(state.reads, ['wp/v2/pages/33']);
  assert.equal(state.previews, 1);
  state.offline = true;
  const fallback = await detail(true);
  assert.equal(fallback.preview, null);
  assert.equal(fallback.document.revision, page.document.revision);
});
