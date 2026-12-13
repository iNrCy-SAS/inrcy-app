import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import {modules as appModules} from './static-renderer.fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const BASE = process.env.INRCY_TEST_REPO ?? ROOT;
const require = createRequire(path.join(BASE, 'package.json'));
const ts = require('typescript');
const ACCOUNT = '10000000-0000-4000-8000-000000000001';
const SITE = '20000000-0000-4000-8000-000000000002';
const PUBLICATION = '30000000-0000-4000-8000-000000000003';
const URL = 'https://business.example/';
const MANUAL = 'https://existing-wordpress.example/';

function fixture({ manual = '', privateError = false, foreign = false } = {}) {
  const calls = { queries: [], schemas: [], writes: 0, network: 0, modules: [] };
  const settings = { site_web: { url: manual, ga4: { property_id: 'properties/123' }, gsc: { property: 'sc-domain:old-business.example' } } };
  const integrations = ['ga4', 'gsc'].map(product => ({ provider: 'google', source: 'site_web', product, status: 'connected', refresh_token_enc: 'local-synthetic-credential-not-a-token', meta: {}, settings: {}, updated_at: '2026-01-01T00:00:00Z' }));
  const site = { id: SITE, account_id: foreign ? PUBLICATION : ACCOUNT, provider: 'ovh_static', state: 'ready', domain_state: 'live', public_domain: 'business.example', public_url: URL, domain_proof_hash: 'a'.repeat(64), current_publication_id: PUBLICATION, version: 3 };
  const publication = { id: PUBLICATION, site_id: SITE, account_id: ACCOUNT, version: 3, status: 'applied', phase: 'applied', base_url: URL, indexable: true, manifest_hash: 'b'.repeat(64) };
  const forbidden = () => { calls.writes++; throw Error('DATABASE_WRITE_FORBIDDEN'); };
  function from(table, schema = 'public') {
    const query = { schema, table, filters: [], single: false, columns: null };
    calls.queries.push(query);
    function response() {
      if (schema === 'public' && ['inrcy_pro_site_static_sites','inrcy_pro_site_static_publications'].includes(table)) return { data: privateError ? null : [table === 'inrcy_pro_site_static_sites' ? site : publication], error: privateError ? { code: '42P01' } : null };
      if (table === 'pro_tools_configs') return { data: { settings }, error: null };
      if (table === 'integrations') return { data: integrations, error: null };
      if (table === 'profiles' && query.single) return { data: { company_legal_name: 'Local fixture', contact_email: 'local@example.invalid' }, error: null };
      if (table === 'business_profiles' && query.single) return { data: { sector: 'commerce' }, error: null };
      assert.ok(['profiles', 'business_profiles', 'app_bubble_access', 'inrcy_account_members', 'subscriptions'].includes(table), table);
      return { data: [], error: null };
    }
    const builder = {
      select(columns) { query.columns = columns; return proxy; },
      eq(name, value) { query.filters.push([name, value]); return proxy; },
      in(name, value) { query.filters.push([name, value]); return proxy; },
      order() { return proxy; },
      limit() { return proxy; },
      maybeSingle() { query.single = true; return Promise.resolve(response()); },
      abortSignal(signal) { signal.throwIfAborted(); return Promise.resolve(response()); },
      then(resolve, reject) { return Promise.resolve(response()).then(resolve, reject); },
    };
    const proxy = new Proxy(builder, { get(target, key) { return Object.hasOwn(target, key) ? target[key] : forbidden; } });
    return proxy;
  }
  const database = { from, rpc: forbidden, schema(name) { assert.equal(name, 'public'); calls.schemas.push(name); return { from: table => from(table, name), rpc: forbidden }; } };
  const cache = new Map();
  function load(relative) {
    const file = [ROOT, BASE].map(root => path.join(root, relative)).find(value => fs.existsSync(value));
    if (!file) throw Error('MISSING_REAL_MODULE:' + relative);
    if (cache.has(file)) return cache.get(file).exports;
    calls.modules.push(relative.replaceAll('\\', '/'));
    const fixtureModules = { exports: {} }; cache.set(file, fixtureModules);
    const compiled = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText;
    function localRequire(id) {
      if (id === 'server-only') return {};
      if (id === '@/lib/supabaseAdmin') return { supabaseAdmin: database };
      if (id === '@upstash/redis') return { Redis: class { constructor() { calls.network++; throw Error('REDIS_FORBIDDEN'); } } };
      if (id.startsWith('@/') || id.startsWith('.')) {
        const target = id.startsWith('@/') ? id.slice(2) : path.join(path.dirname(relative), id);
        return load(/\.[cm]?[jt]sx?$/u.test(target) ? target : target + '.ts');
      }
      assert.ok(['node:crypto', 'crypto', 'next/server', 'next/headers', '@supabase/ssr', 'node:async_hooks', 'node:util'].includes(id), 'UNEXPECTED_EXTERNAL_MODULE:' + id);
      return require(id);
    }
    vm.runInNewContext(compiled, { module: fixtureModules, exports: fixtureModules.exports, require: localRequire, URL: globalThis.URL, URLSearchParams, AbortSignal, Buffer, TextEncoder, TextDecoder, setTimeout, clearTimeout, process: { env: { NODE_ENV: 'test' }, cwd: () => BASE }, console: { log() {}, warn() {}, error() {} }, fetch() { calls.network++; throw Error('NETWORK_FORBIDDEN'); } }, { filename: file });
    return fixtureModules.exports;
  }
  return { calls, database, load };
}

async function evaluate(options) {
  const f = fixture(options);
  const channel = f.load('lib/channelConnectionState.ts');
  const presence = f.load('lib/sitePresenceSync.ts');
  const state = await channel.getChannelConnectionStates(f.database, ACCOUNT, undefined, { metaPilotEnabled: false });
  const rows = await presence.computeSitePresenceRows(ACCOUNT);
  assert.equal(f.calls.writes, 0); assert.equal(f.calls.network, 0);
  assert.ok(f.calls.modules.includes('lib/googleStatsConnectionPolicy.ts'));
  const policy = f.load('lib/googleStatsConnectionPolicy.ts');
  assert.equal(policy.isGoogleStatsSiteBindingConnected({ row: { status: 'connected', refresh_token_enc: 'local-synthetic-credential' }, settingsConnected: true }), true);
  assert.equal(policy.isGoogleStatsSiteBindingConnected({ row: { status: 'connected' }, settingsConnected: true }), false);
  return { ...f, state, row: rows[0] };
}

test('real channel state and presence rows keep a manual site URL and its real Google bindings without private reads', async () => {
  const f = await evaluate({ manual: MANUAL, privateError: true });
  assert.equal(f.state.site_web.accountId, ACCOUNT); assert.equal(f.state.site_web.urlSource, 'manual');
  assert.equal(f.state.site_web.url, MANUAL); assert.equal(f.state.site_web.connected, true);
  assert.equal(f.state.site_web.ga4, true); assert.equal(f.state.site_web.gsc, true); assert.equal(f.state.site_web.statsConnected, true); assert.equal(f.state.site_web.score, 3);
  assert.equal(f.row.resource_id, MANUAL); assert.equal(f.row.meta.score, 3);
  assert.equal(f.calls.schemas.length, 0);
  assert.equal(f.calls.modules.includes('lib/sites/siteStaticPublicUrl.ts'), false);
});

test('real LIVE static fallback connects presence only and cannot adopt old GA4/GSC bindings', async () => {
  const f = await evaluate({});
  assert.equal(f.state.site_web.accountId, ACCOUNT); assert.equal(f.state.site_web.urlSource, 'ovh_static');
  assert.equal(f.state.site_web.connected, true); assert.equal(f.state.site_web.url, URL);
  assert.equal(f.state.site_web.ga4, false); assert.equal(f.state.site_web.gsc, false); assert.equal(f.state.site_web.statsConnected, false); assert.equal(f.state.site_web.score, 1);
  assert.equal(f.row.status, 'connected'); assert.equal(f.row.resource_id, URL); assert.equal(f.row.meta.score, 1); assert.equal(f.row.meta.ga4, false); assert.equal(f.row.meta.gsc, false);
  assert.ok(f.calls.modules.includes('lib/sites/siteStaticPublicUrl.ts'));
  const privateReads = f.calls.queries.filter(query => query.schema === 'public' && query.table.startsWith('inrcy_pro_site_static_'));
  assert.equal(privateReads.length, 4);
  assert.ok(privateReads.every(query => query.filters.some(([name, value]) => name === 'account_id' && value === ACCOUNT)));
});

test('private table failure or a foreign static site returns no presence and never revives orphan Google settings', async () => {
  for (const options of [{ privateError: true }, { foreign: true }]) {
    const f = await evaluate(options);
    assert.equal(f.state.site_web.accountId, ACCOUNT); assert.equal(f.state.site_web.urlSource, null);
    assert.equal(f.state.site_web.url, null); assert.equal(f.state.site_web.connected, false); assert.equal(f.state.site_web.statsConnected, false); assert.equal(f.state.site_web.ga4, false); assert.equal(f.state.site_web.gsc, false); assert.equal(f.state.site_web.score, 0);
    assert.equal(f.row.resource_id, null); assert.equal(f.row.status, 'disconnected'); assert.equal(f.row.meta.score, 0); assert.equal(f.row.meta.ga4, false); assert.equal(f.row.meta.gsc, false);
  }
});

test('the public iNrSearch contact card renders a crawlable website link only when visible',async()=>{
  const {state}=await evaluate({});
  const load=appModules({'next-intl':{useTranslations:()=>key=>key},'./InrSearchLogo':()=>null,'./InrSearchLeadForm':()=>null});
  const applyVisibility=load('lib/inrSearchDisplaySettings.ts').applyInrSearchPublicDisplaySettings;
  const Card=load('app/entreprises/[slug]/InrSearchContactOrbit.tsx').default;
  const React=require('react'), {renderToStaticMarkup}=require('react-dom/server');
  const props={slug:'atelier',companyName:'Atelier',logoUrl:'',profession:'',city:'',phone:'',phoneHref:'',email:'',emailHref:'',addressLine:'',directionsUrl:''};
  const projection={websiteUrl:state.site_web.url,socialLinks:[{key:'website',label:'Site internet',url:state.site_web.url}]};
  for(const visible of [true,false]){
    const data=applyVisibility(projection,{display:{website:visible}});
    const html=renderToStaticMarkup(React.createElement(Card,{...props,websiteUrl:data.websiteUrl}));
    const link=html.match(/<a\b[^>]*\bdata-inrsearch-action="website"[^>]*>/u)?.[0];
    if(visible){assert.ok(link?.includes('href="'+URL+'"'));assert.doesNotMatch(link,/\brole=/u);assert.match(html,/Visiter le site/u);}
    else {assert.equal(link,undefined);assert.equal(html.includes(URL),false);assert.equal(data.socialLinks.length,0);}
  }
});
