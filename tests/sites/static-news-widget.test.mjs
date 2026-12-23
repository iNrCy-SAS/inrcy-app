import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {modules,SITE,ACCOUNT,PUB} from './static-renderer.fixture.mjs';

const SECRET='unit-test-secret-only-not-a-real-credential';
const tokenApi=modules()('lib/sites/siteStaticNewsToken.ts');
const OTHER='90000000-0000-4000-8000-000000000009';
const secretRun=async fn=>{const before=process.env.INRCY_WIDGETS_SIGNING_SECRET;process.env.INRCY_WIDGETS_SIGNING_SECRET=SECRET;try{return await fn();}finally{if(before===undefined)delete process.env.INRCY_WIDGETS_SIGNING_SECRET;else process.env.INRCY_WIDGETS_SIGNING_SECRET=before;}};

test('immutable news capabilities are bound to site AND account, never the shared hosting hostname',()=>{
 const token=tokenApi.staticNewsToken(SITE,ACCOUNT,SECRET);
 assert.match(token,/^s2\.[\w-]{43}$/u);
 assert.equal(token,tokenApi.staticNewsToken(SITE.toUpperCase(),ACCOUNT.toUpperCase(),SECRET));
 assert.equal(tokenApi.verifyStaticNewsToken(token,SITE,ACCOUNT,SECRET),true);
 for(const [s,a,key,t]of [[OTHER,ACCOUNT,SECRET,token],[SITE,OTHER,SECRET,token],[SITE,ACCOUNT,'rotated',token],[SITE,ACCOUNT,SECRET,token+'x'],[SITE,ACCOUNT,SECRET,'s2.'+'A'.repeat(43)]])assert.equal(tokenApi.verifyStaticNewsToken(t,s,a,key),false);
 const url=tokenApi.staticNewsWidgetUrl({siteId:SITE,accountId:ACCOUNT,accent:'#D05130'},SECRET);
 const u=new URL(url);assert.equal(u.origin,'https://app.inrcy.com');assert.equal(u.pathname,'/embed/actus');assert.equal(u.searchParams.get('site'),SITE);assert.equal(u.searchParams.get('source'),'site_web');assert.equal(u.searchParams.get('accent'),'#D05130');assert.ok(!url.includes(ACCOUNT));assert.ok(!u.searchParams.has('domain'));assert.equal(url,tokenApi.staticNewsWidgetUrl({siteId:SITE,accountId:ACCOUNT,accent:'#D05130'},SECRET));
 assert.throws(()=>tokenApi.staticNewsToken('not-a-uuid',ACCOUNT,SECRET));
});

function db(rows){const calls=[];return{calls,from(table){const call={table,columns:'',filters:[]};calls.push(call);return{select(columns){call.columns=columns;return this;},eq(key,value){call.filters.push([key,value]);return this;},abortSignal(signal){assert.ok(signal instanceof AbortSignal);return this;},async maybeSingle(){return rows[table]??{data:null,error:null};}};}};}
const site=()=>({id:SITE,account_id:ACCOUNT,actor_id:ACCOUNT,provider:'ovh_static',state:'ready',current_publication_id:PUB});
const publication=()=>({id:PUB,site_id:SITE,account_id:ACCOUNT,status:'applied',phase:'applied'});
test('the preview compares its own applied footer and keeps account profiles when the widget or archive is unavailable',async()=>{
 const database=db({inrcy_pro_site_static_sites:{data:site(),error:null}});
 const links=[{channel:'instagram',url:'https://www.instagram.com/atelier'}];
 let archive=publication(), comparisons=0;
 const get=modules({
  '@/lib/sites/creationAccess':{requireSiteCreationAccess:async()=>({accountId:ACCOUNT,actorId:ACCOUNT})},
  '@/lib/sites/siteAdminDatabase':{siteAdminDatabase:database},
  '@/lib/sites/access':{SiteApiError:class SiteApiError extends Error{}},
  '@/lib/sites/siteSocialChannels':{readSiteSocialChannels:async id=>{assert.equal(id,ACCOUNT);return links;},
   siteFooterChannelsChanged(files,current){assert.deepEqual(current,links);comparisons++;return files==null;}},
  '@/lib/sites/siteStaticStore':{async readStaticState(access,_signal,id){
   assert.equal(access.accountId,ACCOUNT);assert.equal(id,PUB);if(!archive)throw Error('archive unavailable');return {publication:archive};
  }},
 })('app/api/sites/direct/news-widget/route.ts').GET;
 const saved=process.env.INRCY_WIDGETS_SIGNING_SECRET;
 delete process.env.INRCY_WIDGETS_SIGNING_SECRET;
 try {
  for(const [record,expected] of [[publication(),PUB],[{...publication(),bundle_files:[]},null],
   [{...publication(),account_id:OTHER},null],[{...publication(),status:'pending'},null],[null,null]]){
   archive=record;
   const response=await get(new Request('https://app.example/api/sites/direct/news-widget?profiles=compare'));
   assert.equal(response.status,200);
   assert.deepEqual(await response.json(),{ok:true,accountId:ACCOUNT,widget:null,socialLinks:links,refreshPublicationId:expected});
  }
  assert.equal(comparisons,2);
 } finally {if(saved!==undefined)process.env.INRCY_WIDGETS_SIGNING_SECRET=saved;}
});
test('the real resolver requires the exact current applied publication and denies disabled, foreign or unpublished sites',()=>secretRun(async()=>{
 const token=tokenApi.staticNewsToken(SITE,ACCOUNT,SECRET);
 for(const [row,pub,expected]of [[site(),publication(),ACCOUNT],[{...site(),state:'needs_attention'},publication(),null],[{...site(),account_id:OTHER},publication(),null],[{...site(),current_publication_id:null},publication(),null],[site(),{...publication(),account_id:OTHER},null],[site(),{...publication(),phase:'unknown',status:'pending'},null],[null,null,null]]){
  const database=db({inrcy_pro_site_static_sites:{data:row,error:null},inrcy_pro_site_static_publications:{data:pub,error:null}});
  const resolve=modules({'./siteAdminDatabase':{siteAdminDatabase:database}})('lib/sites/siteStaticNews.ts').resolveStaticNewsAccount;
  assert.equal(await resolve(SITE,token),expected);assert.ok(database.calls.length<=2);
  for(const call of database.calls){assert.doesNotMatch(call.columns,/project|receipt|bundle|actor|credential/u);assert.ok(call.filters.some(([k,v])=>k==='id'&&v));}
 }
 const database=db({});const resolve=modules({'./siteAdminDatabase':{siteAdminDatabase:database}})('lib/sites/siteStaticNews.ts').resolveStaticNewsAccount;
 assert.equal(await resolve(SITE,'invalid'),null);assert.equal(database.calls.length,0);
 const failed=db({inrcy_pro_site_static_sites:{data:null,error:{message:'private error'}}});
 await assert.rejects(modules({'./siteAdminDatabase':{siteAdminDatabase:failed}})('lib/sites/siteStaticNews.ts').resolveStaticNewsAccount(SITE,token),/SITE_NEWS_UNAVAILABLE/u);
}));

function publicRoute({limited=false,account=ACCOUNT}={}){
 const seen={resolve:[],loads:[],limits:[],legacy:[]};
 const GET=modules({
  'next-intl/server':{getTranslations:async()=>()=> 'Actualités'},
  '@/lib/rateLimit':{getClientIp:()=> 'unit-ip',enforceRateLimit:async input=>{seen.limits.push(input);return limited;}},
  '@/lib/sites/siteStaticNews':{resolveStaticNewsAccount:async(...args)=>{seen.resolve.push(args);return account;}},
  '@/lib/widgets/siteWebArticles':{loadSiteWebWidgetArticles:async(_,id,n)=>{seen.loads.push([id,n]);return[{title:'Public news only'}];}},
  '@/lib/widgets/domainRegistry':{normalizeWidgetDomain:v=>v,normalizeWidgetSource:v=>v==='site_web'?v:null,resolveWidgetUserIdFromDomain:async d=>{seen.legacy.push(d);return OTHER;}},
  '@supabase/supabase-js':{createClient:()=>({})},
  './_lib/render':{renderEmbedHtml:input=>JSON.stringify(input)},
 })('app/embed/actus/route.ts').GET;
 return{GET,seen};
}
test('public static mode rejects ambiguity before lookup, limits before DB, and cannot fall back to another domain',()=>secretRun(async()=>{
 const query=new URL(tokenApi.staticNewsWidgetUrl({siteId:SITE,accountId:ACCOUNT},SECRET));
 for(const change of [u=>u.searchParams.append('site',OTHER),u=>u.searchParams.append('token','bad'),u=>u.searchParams.set('domain','foreign.example.test'),u=>u.searchParams.set('source','facebook'),u=>u.searchParams.set('token','legacy.signature')]){
  const u=new URL(query);change(u);const {GET,seen}=publicRoute();const response=await GET(new Request(u));assert.equal(response.status,400);assert.equal(seen.resolve.length,0);assert.equal(seen.loads.length,0);assert.equal(seen.legacy.length,0);
 }
 const turkish=new URL(query);turkish.searchParams.set("lang","tr");
 const translated=await publicRoute({limited:true}).GET(new Request(turkish));assert.equal(translated.status,429);assert.equal((await translated.json()).language,"tr");
 const limited=publicRoute({limited:true});assert.equal((await limited.GET(new Request(query))).status,429);assert.equal(limited.seen.resolve.length,0);
 const denied=publicRoute({account:null});assert.equal((await denied.GET(new Request(query))).status,403);assert.equal(denied.seen.loads.length,0);
 const oldUrl=process.env.NEXT_PUBLIC_SUPABASE_URL,oldKey=process.env.SUPABASE_SERVICE_ROLE_KEY;process.env.NEXT_PUBLIC_SUPABASE_URL='https://unit.invalid';process.env.SUPABASE_SERVICE_ROLE_KEY='unit-only';
 try{const valid=publicRoute();const response=await valid.GET(new Request(query));assert.equal(response.status,200);assert.deepEqual(valid.seen.loads,[[ACCOUNT,3]]);assert.equal(valid.seen.legacy.length,0);assert.match(response.headers.get('cache-control'),/no-store/u);assert.match(await response.text(),/Public news only/u);
  const payload=Buffer.from(JSON.stringify({v:1,domain:'legacy.example.test',source:'site_web',iat:1,exp:4102444800})).toString('base64url'),sig=createHmac('sha256',SECRET).update(payload).digest('base64url');
  for(const token of ['invalide',payload+'.invalid']){
   const refused=publicRoute();
   const res=await refused.GET(new Request('https://app.inrcy.com/embed/actus?domain=legacy.example.test&source=site_web&token='+token));
   assert.equal(res.status,401);assert.equal(refused.seen.legacy.length,0);assert.equal(refused.seen.loads.length,0);
  }
  const legacy=publicRoute();const r=await legacy.GET(new Request(`https://app.inrcy.com/embed/actus?domain=legacy.example.test&source=site_web&token=${payload}.${sig}`));assert.equal(r.status,200);assert.deepEqual(legacy.seen.loads,[[OTHER,5]]);assert.equal(legacy.seen.resolve.length,0);
  const standalone=await legacy.GET(new Request("https://app.inrcy.com/embed/actus?domain=legacy.example.test&source=site_web&lang=tr&token="+payload+"."+sig));assert.equal(standalone.status,200);assert.equal((await standalone.json()).language,"tr");
 }finally{for(const[name,value]of[['NEXT_PUBLIC_SUPABASE_URL',oldUrl],['SUPABASE_SERVICE_ROLE_KEY',oldKey]])if(value===undefined)delete process.env[name];else process.env[name]=value;}
}));

test('private preview requires fresh matching access, takes no arbitrary site/account, and never creates a site',()=>secretRun(async()=>{
 const database=db({inrcy_pro_site_static_sites:{data:site(),error:null}});let checks=0;
 const load=()=>modules({
  '@/lib/sites/creationAccess':{requireSiteCreationAccess:async()=>{checks++;return{accountId:checks===2?OTHER:ACCOUNT,actorId:ACCOUNT};}},
  '@/lib/sites/siteAdminDatabase':{siteAdminDatabase:database},
  '@/lib/sites/access':{SiteApiError:class SiteApiError extends Error{}},
  '@/lib/sites/siteSocialChannels':{readSiteSocialChannels:async id=>{assert.equal(id,ACCOUNT);return [{channel:'instagram',url:'https://www.instagram.com/studio'}];}},
 })('app/api/sites/direct/news-widget/route.ts').GET;
 const denied=await load()(new Request('https://app.inrcy.com/api/sites/direct/news-widget'));assert.equal(denied.status,403);assert.equal(database.calls.length,1);
 const arbitrary=await load()(new Request('https://app.inrcy.com/api/sites/direct/news-widget?site='+OTHER));assert.equal(arbitrary.status,400);
 checks=2;const response=await load()(new Request('https://app.inrcy.com/api/sites/direct/news-widget?accent=%23CC0000&lang=en'));assert.equal(response.status,200);const body=await response.json();assert.equal(body.accountId,ACCOUNT);const url=new URL(body.widget.url);assert.equal(url.searchParams.get('site'),SITE);assert.equal(url.searchParams.get('accent'),'#CC0000');assert.equal(url.searchParams.get('lang'),'en');assert.match(response.headers.get('cache-control'),/no-store/u);
 const preview=await load()(new Request("https://app.inrcy.com/api/sites/direct/news-widget?lang=tr"));assert.equal(preview.status,200);assert.equal(new URL((await preview.json()).widget.url).searchParams.get("lang"),"tr");
 for(const call of database.calls){assert.equal(call.table,'inrcy_pro_site_static_sites');assert.doesNotMatch(call.columns,/project|bundle|receipt/u);assert.deepEqual(call.filters,[['account_id',ACCOUNT]]);}
}));
