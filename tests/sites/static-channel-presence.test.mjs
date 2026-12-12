import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import {modules} from './static-renderer.fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const BASE = process.env.INRCY_TEST_REPO ?? ROOT;
const require = createRequire(path.join(BASE, 'package.json'));
const ts = require('typescript');
const sourceFile = [ROOT, BASE].map(root => path.join(root, 'lib/sites/siteStaticPublicUrl.ts')).find(file => fs.existsSync(file));
const compiled = ts.transpileModule(fs.readFileSync(sourceFile, 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
const siteModules=modules();
const A = siteModules('lib/sites/siteAdminPilotPrincipal.ts').SITE_ADMIN_PILOT_ACCOUNT_ID;
const B = '20000000-0000-4000-8000-000000000002';
const SITE = '30000000-0000-4000-8000-000000000003';
const PUB = '40000000-0000-4000-8000-000000000004';
const OLD = '50000000-0000-4000-8000-000000000005';
const PUBLIC_URL = 'https://business.example/';
const SITE_COLUMNS = 'id,account_id,provider,state,domain_state,public_domain,public_url,domain_proof_hash,current_publication_id,version';
const PUBLICATION_COLUMNS = 'id,site_id,account_id,version,status,phase,base_url,indexable,manifest_hash';

const site = (edits = {}) => ({ id: SITE, account_id: A, provider: 'ovh_static', state: 'ready', domain_state: 'live', public_domain: 'business.example', public_url: PUBLIC_URL, domain_proof_hash: 'a'.repeat(64), current_publication_id: PUB, version: 3, ...edits });
const publication = (edits = {}) => ({ id: PUB, site_id: SITE, account_id: A, version: 3, status: 'applied', phase: 'applied', base_url: PUBLIC_URL, indexable: true, manifest_hash: 'b'.repeat(64), ...edits });

function fixture(options = {}) {
  const calls = { schemas: [], queries: [], writes: 0, network: 0 };
  const rejectWrite = () => { calls.writes++; throw Error('UNEXPECTED_DATABASE_OPERATION'); };
  const database = new Proxy({
    from(storage,schema) {
      const table=storage.replace(/^inrcy_pro_/u,'');
      assert.ok(['site_static_sites', 'site_static_publications'].includes(table));
      assert.equal(storage,schema==='public'?'inrcy_pro_'+table:table);
      const query = { table, schema, storage, columns: null, filters: [], limit: null, signal: null };
      calls.queries.push(query);
      const builder = {
        select(columns) { query.columns = columns; assert.equal(columns, table === 'site_static_sites' ? SITE_COLUMNS : PUBLICATION_COLUMNS); return proxy; },
        eq(name, value) { query.filters.push([name, value]); return proxy; },
        limit(value) { query.limit = value; assert.equal(value, 2); return proxy; },
        abortSignal(signal) {
          query.signal = signal;
          assert.ok(signal instanceof AbortSignal);
          if (options.query) return Promise.resolve(options.query(query));
          if (options.throwTable === table) throw Error('LOCAL_DATABASE_UNAVAILABLE');
          return Promise.resolve(table === 'site_static_sites'
            ? { data: Object.hasOwn(options, 'sites') ? options.sites : [site()], error: options.siteError ?? null }
            : { data: Object.hasOwn(options, 'publications') ? options.publications : [publication()], error: options.publicationError ?? null });
        },
      };
      const proxy = new Proxy(builder, { get(target, key) { return Object.hasOwn(target, key) ? target[key] : rejectWrite; } });
      return proxy;
    },
  }, { get(target, key) { return Object.hasOwn(target, key) ? target[key] : rejectWrite; } });
  const supabaseAdmin = {
    schema(name) { calls.schemas.push(name); assert.ok(['site_admin_pilot','public'].includes(name)); if (options.schemaThrows) throw Error('SCHEMA_UNAVAILABLE'); return {from:table=>database.from(table,name)}; },
    from: rejectWrite,
    rpc: rejectWrite,
  };
  const fixtureModules = { exports: {} };
  vm.runInNewContext(compiled, {
    module: fixtureModules, exports: fixtureModules.exports, URL, AbortSignal,
    fetch() { calls.network++; throw Error('UNEXPECTED_NETWORK'); },
    require(id) {
      if (id === 'server-only') return {};
      if (id === '@/lib/supabaseAdmin') return { supabaseAdmin };
      if (id === './siteAdminPilotPrincipal' || id === './siteProfessionalPublicationPolicy') return siteModules('lib/sites/'+id.slice(2)+'.ts');
      throw Error('UNEXPECTED_IMPORT:' + id);
    },
  }, { filename: sourceFile });
  return { api: fixtureModules.exports, calls };
}

function safeReads(fixtureState, maximum = 2) {
  assert.ok(fixtureState.calls.queries.length <= maximum);
  assert.equal(fixtureState.calls.writes, 0);
  assert.equal(fixtureState.calls.network, 0);
  for (const query of fixtureState.calls.queries) {
    assert.equal(query.limit, 2);
    assert.doesNotMatch(query.columns ?? '', /project|credential|secret|receipt|payload|token|key/iu);
  }
}

test('a saved manual URL takes precedence without touching the database, including unavailable schema', async () => {
  const f = fixture({ schemaThrows: true });
  const result = await f.api.resolveSiteWebPresenceUrl(A, '  https://existing-wordpress.example/contact  ');
  assert.equal(result.url, 'https://existing-wordpress.example/contact');
  assert.equal(result.source, 'manual');
  assert.deepEqual(f.calls.schemas, []);
  safeReads(f, 0);
});

test('LIVE static presence reads only the exact account/current publication metadata', async () => {
  const f = fixture();
  const result = await f.api.resolveSiteWebPresenceUrl(A, '');
  assert.equal(result.url, PUBLIC_URL);
  assert.equal(result.source, 'ovh_static');
  assert.deepEqual(f.calls.schemas, ['site_admin_pilot']);
  assert.deepEqual(f.calls.queries[0].filters, [['account_id', A], ['provider', 'ovh_static'], ['state', 'ready'], ['domain_state', 'live']]);
  assert.deepEqual(f.calls.queries[1].filters, [['account_id', A], ['site_id', SITE], ['id', PUB]]);
  assert.equal(f.calls.queries[0].signal, f.calls.queries[1].signal);
  safeReads(f);
});

test('accounts A and B resolve independently; a foreign site or publication is never adopted', async () => {
  const f = fixture({ query(query) {
    const account = query.filters.find(([name]) => name === 'account_id')[1];
    const url = account === A ? PUBLIC_URL : 'https://second-business.example/';
    return { data: [query.table === 'site_static_sites' ? site({ account_id: account, public_domain: new URL(url).hostname, public_url: url }) : publication({ account_id: account, base_url: url })], error: null };
  } });
  assert.equal(await f.api.readLiveStaticSitePublicUrl(A), PUBLIC_URL);
  assert.equal(await f.api.readLiveStaticSitePublicUrl(B), 'https://second-business.example/');
  assert.deepEqual(f.calls.queries.map(q=>[q.schema,q.storage]),[
    ['site_admin_pilot','site_static_sites'],['site_admin_pilot','site_static_publications'],
    ['public','inrcy_pro_site_static_sites'],['public','inrcy_pro_site_static_publications'],
  ]);
  assert.deepEqual(f.calls.queries.map(query => query.filters[0]), [['account_id', A], ['account_id', A], ['account_id', B], ['account_id', B]]);
  safeReads(f, 4);
  for (const options of [{ sites: [site({ account_id: B })] }, { publications: [publication({ account_id: B })] }, { publications: [publication({ site_id: B })] }]) {
    const foreign = fixture(options);
    assert.equal(await foreign.api.readLiveStaticSitePublicUrl(A), null);
    safeReads(foreign);
  }
});

test('malformed accounts, cancelled reads, absent and ambiguous rows fail closed', async () => {
  for (const account of ['', 'not-a-uuid', A + "' OR TRUE", null, undefined]) {
    const f = fixture(); assert.equal(await f.api.readLiveStaticSitePublicUrl(account), null); safeReads(f, 0); assert.equal(f.calls.schemas.length, 0);
  }
  const cancelled = fixture(), controller = new AbortController(); controller.abort();
  assert.equal(await cancelled.api.readLiveStaticSitePublicUrl(A, controller.signal), null); safeReads(cancelled, 0);
  for (const options of [{ sites: [] }, { sites: [site(), site()] }, { sites: null }, { sites: {} }, { publications: [] }, { publications: [publication(), publication()] }, { publications: null }]) {
    const f = fixture(options); assert.equal(await f.api.readLiveStaticSitePublicUrl(A), null); safeReads(f);
  }
});

test('technical, pending, unproved, non-ready and non-static sites cannot become public presence', async () => {
  const cases = [
    { provider: 'wordpress' }, { state: 'provisioning' }, { domain_state: 'waiting_tls' },
    { public_url: `https://s-native-001.inrcy.fr/direct/sites/${SITE}/current/`, public_domain: 's-native-001.inrcy.fr' },
    { domain_proof_hash: null }, { domain_proof_hash: 'not-a-proof' }, { current_publication_id: null },
    { version: 0 }, { version: 3.5 }, { version: '3' }, { id: 'foreign-non-uuid' },
  ];
  for (const edits of cases) {
    const f = fixture({ sites: [site(edits)] });
    assert.equal(await f.api.readLiveStaticSitePublicUrl(A), null, JSON.stringify(edits));
    assert.equal(f.calls.queries.length, 1);
    safeReads(f);
  }
});

test('old, unindexed, unproved or not-applied publications cannot validate a current LIVE site', async () => {
  for (const edits of [{ id: OLD }, { version: 2 }, { version: '3' }, { status: 'pending' }, { phase: 'publishing' }, { indexable: false }, { indexable: 'true' }, { base_url: 'https://old-domain.example/' }, { manifest_hash: null }, { manifest_hash: 'b'.repeat(63) }]) {
    const f = fixture({ publications: [publication(edits)] });
    assert.equal(await f.api.readLiveStaticSitePublicUrl(A), null, JSON.stringify(edits));
    safeReads(f);
  }
});

test('the public URL must be exact canonical HTTPS root without credentials, redirects or suffixes', async () => {
  for (const url of ['http://business.example/', 'https://user:pass@business.example/', 'https://business.example:444/', 'https://business.example/path/', 'https://business.example/?source=old', 'https://business.example/#old', 'https://business.example', 'https://BUSINESS.example/', 'https://other.example/', 'not-a-url']) {
    const f = fixture({ sites: [site({ public_url: url })], publications: [publication({ base_url: url })] });
    assert.equal(await f.api.readLiveStaticSitePublicUrl(A), null, url);
    safeReads(f, 1);
  }
});

test('schema/table errors and malformed data return no presence, never a fallback query or write', async () => {
  for (const options of [{ schemaThrows: true }, { siteError: { code: '42P01' } }, { publicationError: { code: '42P01' } }, { throwTable: 'site_static_sites' }, { throwTable: 'site_static_publications' }, { sites: [null] }, { publications: [[]] }]) {
    const f = fixture(options);
    const result = await f.api.resolveSiteWebPresenceUrl(A, null);
    assert.equal(result.url, null); assert.equal(result.source, null); safeReads(f);
  }
});

test('aborting a delayed publication read cannot return a LIVE URL', async () => {
  const controller = new AbortController();
  const f = fixture({ query(query) {
    if (query.table === 'site_static_sites') return { data: [site()], error: null };
    assert.equal(query.signal.aborted, false);
    controller.abort();
    return { data: [publication()], error: null };
  } });
  assert.equal(await f.api.readLiveStaticSitePublicUrl(A, controller.signal), null);
  assert.equal(f.calls.queries[1].signal.aborted, true);
  safeReads(f);
});
