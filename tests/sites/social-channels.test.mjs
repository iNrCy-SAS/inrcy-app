import assert from 'node:assert/strict';
import test from 'node:test';
import { ACCOUNT, input, modules, project } from './static-renderer.fixture.mjs';
import { compositionProject } from './composition-renderer.fixture.mjs';

const load = modules({
  '@/lib/supabaseAdmin': {supabaseAdmin:{}},
  '@/lib/metaChannelRolloutServer': {},
  '@/lib/premiumSocialAccess': {},
});
const {resolveSiteSocialChannels,siteFooterChannelsChanged} = load('lib/sites/siteSocialChannels.ts');
const {buildStaticSiteBundle} = load('lib/sites/siteStaticBundle.ts');
const {renderStaticSiteBody} = load('lib/sites/siteStaticRenderer.ts');
const row = (key, extra) => ({provider:key, source:key, product:key, status:'connected', ...extra});

test('historical Canaux usernames and channel IDs identify real profiles; removed and unselected identities stay out',()=>{
  const rows=[row('instagram',{resource_label:'atelier_photo'}),row('x',{resource_label:'atelier_x'}),row('threads',{resource_label:'atelier_thread'}),
    row('youtube_shorts',{provider:'youtube',channelId:'UC0123456789012345678901'}),row('tiktok',{status:'disconnected',resource_label:'retire'})];
  const settings={tiktokHandle:'retire',linkedin:'https://linkedin.com/in/collaborateur',orgId:'183',pinterest:'https://pinterest.com/atelier/'};
  assert.deepEqual(resolveSiteSocialChannels(settings,rows,true).map(x=>x.url),[
    'https://www.instagram.com/atelier_photo','https://www.youtube.com/channel/UC0123456789012345678901',
    'https://pinterest.com/atelier','https://www.threads.com/@atelier_thread','https://x.com/atelier_x',
  ]);
  assert.deepEqual(resolveSiteSocialChannels({youtubeLegacyHandle:'@vraie_chaine',xHandle:'@vrai_compte'},[],false).map(x=>x.url),[
    'https://www.youtube.com/@vraie_chaine','https://x.com/vrai_compte',
  ]);
  assert.deepEqual(resolveSiteSocialChannels({},[row('instagram',{resource_label:'Nom à afficher'}),row('x',{resource_label:'pas/un/identifiant'})],false),[]);
});

test('a saved footer snapshot detects additions, URL changes and removal, including old and signed layouts',()=>{
  const before=[{channel:'instagram',url:'https://instagram.com/atelier'}], after=[{channel:'instagram',url:'https://instagram.com/atelier2'}];
  const signed=compositionProject('editorial',true);
  const recipe=load('lib/sites/siteCreationPrograms.ts').siteCreationProgram(4,2);
  signed.pages=recipe.pages.map(pg=>signed.pages.find(item=>item.id===pg.id));
  signed.artDirection.sections=recipe.pages.map(pg=>signed.artDirection.sections.find(item=>item.pageId===pg.id));
  signed.designIdentity='luxury';signed.designSystem='luxe-4';signed.creationProgram={version:2,id:recipe.id};
  for(const model of [project(),compositionProject('graphic',true),signed]){
    const empty=buildStaticSiteBundle(input({project:model})),saved=buildStaticSiteBundle(input({project:model,socialLinks:before}));
    assert.equal(siteFooterChannelsChanged(saved.files,before),false);
    for (const [bundle,current] of [[empty,before],[saved,after],[saved,[]]])assert.equal(siteFooterChannelsChanged(bundle.files,current),true);
    for(const file of saved.files.filter(f=>f.path.endsWith('.html'))){
      assert.equal((file.content.match(/id="inrcy-social"/gu)||[]).length,1);
      assert.match(file.content,/<footer[\s\S]*?<nav class="inrcy-social" id="inrcy-social"[\s\S]*?<svg aria-hidden="true"[\s\S]*?<span>Instagram<\/span>[\s\S]*?<\/footer>/u);
    }
  }
});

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
      in(key, products){
        assert.equal(key, 'product');
        assert.equal(products.includes('snapchat'), false);
        assert.equal(products.includes('bluesky'), true);
        return this;
      },order(){return this;},
      abortSignal(){return table==='integrations'?Promise.resolve({data:[],error:null}):this;},
      maybeSingle(){return Promise.resolve({data:{x:'https://x.com/atelier'},error:null});},
    };
    return chain;
  }};
  const reader = modules({'@/lib/premiumSocialAccess':{hasPremiumSocialAccess:async id=>{assert.equal(id, ACCOUNT);return false;}},'@/lib/supabaseAdmin':{supabaseAdmin:client},'@/lib/metaChannelRolloutServer':{isMetaChannelPilotEnabledForAccount:async(_,id)=>id===ACCOUNT}})('lib/sites/siteSocialChannels.ts');
  assert.deepEqual(await reader.readSiteSocialChannels(ACCOUNT,new AbortController().signal),[{channel:'x',url:'https://x.com/atelier'}]);
  assert.equal(calls.length,2);
  for(const {columns} of calls)assert.doesNotMatch(columns,/(?:^|,)(?:\*|meta|settings)(?:,|$)|token|secret|email/iu);
});

test('Snapchat is absent from public profiles until release, even with cached Premium links', t => {
  const previous = process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED;
  delete process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED;
  t.after(() => {
    if (previous !== undefined) process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED = previous;
  });
  const links = resolveSiteSocialChannels({}, [row('snapchat', { username: 'atelier' })], true, true);
  assert.deepEqual(links, []);
});

test('active Bluesky profiles reach previews, footers and structured data on all plans while Snapchat requires Premium', (t) => {
  const old = process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED;
  t.after(() => {
    if (old === undefined) delete process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED;
    else process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED = old;
  });
  process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED = 'true';
  const identity = 'did:plc:abcdefghijklmnopqrstuvwx';
  const profiles = [
    row('bluesky', { resource_id: identity, profile: 'https://bsky.app/profile/unrelated.example' }),
    row('snapchat', { username: 'atelier', resource_label: 'private label' }),
  ];
  const staleSettings = { bluesky: 'https://bsky.app/profile/old.example', snapchat: 'https://www.snapchat.com/add/old' };
  const expected = [
    { channel: 'bluesky', url: 'https://bsky.app/profile/' + identity },
    { channel: 'snapchat', url: 'https://www.snapchat.com/add/atelier' },
  ];
  assert.deepEqual(resolveSiteSocialChannels(staleSettings, profiles, true), [expected[0]]);
  assert.deepEqual(resolveSiteSocialChannels(staleSettings, profiles, true, false), [expected[0]]);
  const socialLinks = resolveSiteSocialChannels(staleSettings, profiles, false, true);
  assert.deepEqual(socialLinks, expected);
  for (const patch of [{status:'disconnected'}, {status:'account_connected'}, {reconnect:'true'}, {reconnect:true}, {source:'other'}]) {
    const stale = profiles.map(item=>({...item,...patch}));
    assert.deepEqual(resolveSiteSocialChannels(staleSettings, stale, true, true), []);
  }
  assert.deepEqual(resolveSiteSocialChannels(staleSettings, [
    row('bluesky',{resource_id:'user-controlled?payload=1'}), row('snapchat',{username:'account?token=bad'}),
  ], true, true), []);
  const model = project();
  const bundle = buildStaticSiteBundle(input({ project:model, socialLinks }));
  const html = bundle.files.find(file=>file.path==='index.html').content;
  for (const view of [html, renderStaticSiteBody({project:model,pageId:'home',socialLinks})]) {
    for (const {url} of expected) assert.ok(view.includes('href="'+url+'"'));
    assert.match(view, /<span>Bluesky<\/span>/u);
    assert.match(view, /<span>Snapchat<\/span>/u);
    assert.doesNotMatch(view,/private label|old\.example|unrelated\.example/u);
  }
  assert.ok(html.includes('"sameAs":'+JSON.stringify(expected.map(item=>item.url))));
  assert.equal(siteFooterChannelsChanged(bundle.files, []), true);
  assert.equal(siteFooterChannelsChanged(bundle.files, socialLinks), false);
});
