import assert from 'node:assert/strict';
import test from 'node:test';
import { ACCOUNT, input, modules, project } from './static-renderer.fixture.mjs';
import { compositionProject } from './composition-renderer.fixture.mjs';

const load = modules({
  '@/lib/supabaseAdmin': {supabaseAdmin:{}},
  '@/lib/metaChannelRolloutServer': {},
});
const {resolveSiteSocialChannels} = load('lib/sites/siteSocialChannels.ts');
const {buildStaticSiteBundle} = load('lib/sites/siteStaticBundle.ts');
const {renderStaticSiteBody} = load('lib/sites/siteStaticRenderer.ts');
const row = (key, extra) => ({provider:key, source:key, product:key, status:'connected', ...extra});

test('public channel destinations respect the selected identity, removal, rollout and profile URLs', () => {
  const settings = {facebook:'https://facebook.com/profile.php?id=4812&access_token=secret', instagram:'https://instagram.com/atelier?igsh=test',
    orgId:'123',org:'https://linkedin.com/company/atelier',profile:'https://linkedin.com/in/collaborateur',
    tiktok:'https://www.tiktok.com/@retire',pinterest:'https://example.test/unverified',threads:'https://threads.net/@atelier'};
  const rows = [row('tiktok',{status:'disconnected'}),row('threads',{}),row('instagram',{profile:'https://instagram.com/autre'})];
  assert.deepEqual(resolveSiteSocialChannels(settings,rows,false),[
    {channel:'instagram',url:'https://instagram.com/atelier'},
    {channel:'facebook',url:'https://facebook.com/profile.php?id=4812'},
    {channel:'linkedin',url:'https://linkedin.com/company/atelier'},
  ]);
  assert.equal(resolveSiteSocialChannels(settings,rows,true).at(-1).channel,'threads');
  assert.deepEqual(resolveSiteSocialChannels({},[],true),[]);
});

test('every page uses its publication snapshot; an empty set adds no footer or structured profile', () => {
  const links = [{channel:'instagram',url:'https://instagram.com/atelier?utm_medium=demo'},{channel:'x',url:'https://invalid.test/x'}];
  for (const model of [project(),compositionProject('graphic',true)]) {
    const snapshot = buildStaticSiteBundle(input({project:model,socialLinks:links}));
    for (const page of model.pages) {
      const preview = renderStaticSiteBody({project:model,pageId:page.id,socialLinks:links});
      const published = snapshot.files.find(file=>file.path === (page.id==='home'?'index.html':page.id+'/index.html')).content;
      for (const html of [preview,published]) {
        assert.ok(html.slice(html.indexOf('<footer')).includes('href="https://instagram.com/atelier"'));
        assert.doesNotMatch(html,/utm_medium|invalid\.test/u);
      }
      assert.match(published,/"sameAs":\["https:\/\/instagram\.com\/atelier"\]/u);
      assert.doesNotMatch(renderStaticSiteBody({project:model,pageId:page.id}),/class="inrcy-social"/u);
    }
  }
});

test('the public channel projection is scoped to the current account and avoids OAuth credentials', async () => {
  const calls = [];
  const client = {from(table) {
    const call = {table}; calls.push(call);
    const chain = {
      select(columns){call.columns=columns;return this;},
      eq(key,id){assert.equal(key,'user_id');assert.equal(id,ACCOUNT);return this;},
      in(){return this;},order(){return this;},
      abortSignal(){return table==='integrations'?Promise.resolve({data:[],error:null}):this;},
      maybeSingle(){return Promise.resolve({data:{x:'https://x.com/atelier'},error:null});},
    };
    return chain;
  }};
  const reader = modules({'@/lib/supabaseAdmin':{supabaseAdmin:client},'@/lib/metaChannelRolloutServer':{isMetaChannelPilotEnabledForAccount:async(_,id)=>id===ACCOUNT}})('lib/sites/siteSocialChannels.ts');
  assert.deepEqual(await reader.readSiteSocialChannels(ACCOUNT,new AbortController().signal),[{channel:'x',url:'https://x.com/atelier'}]);
  assert.equal(calls.length,2);
  for(const {columns} of calls)assert.doesNotMatch(columns,/(?:^|,)(?:\*|meta|settings)(?:,|$)|token|secret|email/iu);
});
