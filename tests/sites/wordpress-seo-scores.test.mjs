import test from 'node:test';
import assert from 'node:assert/strict';
import { ACCOUNT, modules } from './page-selection.fixture.mjs';

const target = {connectionId:'00000000-0000-4000-8000-000000000001',connectionVersion:8};
const revision = 'a'.repeat(64), modifiedAt = '2026-12-15T00:00:00.000Z';
const list = {kind:'pages',accountId:ACCOUNT,items:[1,2,3].map(id=>({id,modifiedAt,status:'publish'}))};
const scope = JSON.stringify(['viewer',ACCOUNT,target.connectionId,target.connectionVersion,'https://atelier.example/']);

function fixture(){
  const stats={sessions:0,active:0,peak:0,checked:0,publicIds:[],allowed:true,failures:new Map(),statuses:new Map(),onRead:null};
  class SiteApiError extends Error {constructor(code,status=400){super(code);this.code=code;this.status=status;}}
  class WordPressConnectorError extends Error {constructor(code){super(code);this.code=code;}}
  const session={siteUrl:'https://atelier.example/',capabilities:{editPages:true,publishPages:true},redact:value=>value,containsSecret:()=>false,
    async get(path,params){
      const id=Number(path.split('/').pop());
      assert.equal(params.context,'edit');
      stats.active++; stats.peak=Math.max(stats.active,stats.peak);
      await new Promise(resolve=>setImmediate(resolve));
      stats.active--;
      stats.onRead?.(id);
      if(stats.failures.has(id))throw stats.failures.get(id);
      if(stats.statuses.has(id))return {status:stats.statuses.get(id)};
      if(id===4)return {status:404};
      const field=raw=>({raw,rendered:raw});
      return {status:200,data:{id,type:'page',status:id===2?'draft':'publish',title:field('Private title'),content:field('<h1>Atelier</h1>'),
        link:'https://atelier.example/'+id,excerpt:field('Résumé'),modified_gmt:'2026-12-15T00:00:00'}};
    }};
  const load=modules({
    '@/lib/sites/access':{SiteApiError,requireSiteAccess:async()=>({accountId:ACCOUNT}),siteJson:value=>Response.json(value)},
    '@/lib/sites/workspaceAccess':{
      siteContentId:value=>{if(Number(value)<1)throw new SiteApiError('SITE_INVALID_REQUEST');return Number(value);},
      siteContentKind:kind=>kind,workspaceQueryTarget:()=>target,
      resolveWorkspaceConnection:async()=>({credentials:{}}),
      revalidateWorkspaceContext:async()=>{stats.checked++;if(!stats.allowed)throw new SiteApiError('SITE_CONNECTION_CHANGED',409);},
      workspaceError:err=>Response.json({ok:false,code:err.code},{status:err.status??500}),
    },
    '@/lib/sites/wordpress':{WordPressConnectorError,
      async withWordPressRestSession(_creds,_opts,fn){stats.sessions++;return fn(session);}},
    '@/lib/sites/wordpressPreview':{async loadWordPressPublicPage(doc){
      stats.publicIds.push(doc.id);
      if(doc.id===3)throw Error('offline');
      return {metadata:{status:200,finalUrl:doc.url,headings:[{level:1,text:'Services'}],description:null,lang:'fr',robots:null,xRobotsTag:null,
        title:'Un titre public pour les prestations de cet atelier',canonicalUrl:doc.url,images:[],links:[]}};
    }},
  });
  const batch=load('app/api/sites/wordpress/content/[kind]/seo-scores/route.ts');
  const detail=load('app/api/sites/wordpress/content/[kind]/[id]/audit/route.ts');
  return {
    stats,
    fail:(id,code)=>stats.failures.set(id,new WordPressConnectorError(code)),
    batch:(ids,signal)=>batch.GET(new Request('https://app.example/seo-scores?ids='+encodeURIComponent(ids),{signal}),{params:Promise.resolve({kind:'pages'})}),
    detail:id=>detail.GET(new Request('https://app.example/audit'),{params:Promise.resolve({kind:'pages',id:String(id)})}),
  };
}

test('the list shares one authenticated session, limits concurrency and returns exactly the detail scores',async()=>{
  const f=fixture(), result=await (await f.batch('1,2,3,4')).json();
  assert.equal(f.stats.sessions,1);
  assert.equal(f.stats.peak,2);
  assert.equal(f.stats.checked,1);
  assert.deepEqual(f.stats.publicIds,[1,3],'drafts stay private');
  assert.equal(result.scores.length,3,'missing documents have no invented score');
  for(const id of [1,2,3]){
    const {audit}=await (await f.detail(id)).json();
    const row=result.scores.find(entry=>entry.id===id);
    assert.deepEqual(row,{id,status:id===2?'draft':'publish',modifiedAt,revision:audit.contentRevision,score:audit.score,quality:audit.quality});
  }
  assert.equal(JSON.stringify(result).includes('Private title'),false);
});

test('invalid batches never reach WordPress and a changed connection suppresses all scores',async()=>{
  const f=fixture();
  for(const ids of ['', '1,', '1,1', '0', '1,2,3,4,5,6,7,8,9,10,11','1/2'])
    assert.equal((await f.batch(ids)).status,400);
  assert.equal(f.stats.sessions,0);
  f.stats.allowed=false;
  const response=await f.batch('1');
  assert.equal(response.status,409);
  assert.equal((await response.json()).scores,undefined);
});

test('a partial batch identifies only requested transient network failures, never inaccessible or malformed documents',async()=>{
  const f=fixture();
  f.fail(5,'WP_TIMEOUT');f.fail(6,'WP_NETWORK_UNAVAILABLE');f.fail(7,'WP_DNS_UNAVAILABLE');
  f.fail(8,'WP_TLS_FAILED');f.stats.statuses.set(9,403);
  f.stats.failures.set(10,Object.assign(Error('PRIVATE provider failure'),{code:'WP_TIMEOUT'}));
  const result=await (await f.batch('1,4,5,6,7,8,9,10')).json();
  assert.deepEqual(result.retryableIds.toSorted((a,b)=>a-b),[5,6,7]);
  assert.deepEqual(result.scores.map(row=>row.id),[1]);
  assert.ok(result.retryableIds.every(id=>!result.scores.some(row=>row.id===id)));
  assert.equal(f.stats.sessions,1);assert.equal(f.stats.peak,2);assert.equal(f.stats.checked,1);
  assert.doesNotMatch(JSON.stringify(result),/PRIVATE|WP_TIMEOUT|WP_DNS|credential|password|title/i);
});

test('omitted missing or permission-denied documents have no retryable marker',async()=>{
  const f=fixture();f.stats.statuses.set(5,403);
  const result=await (await f.batch('1,4,5')).json();
  assert.deepEqual(result.scores.map(row=>row.id),[1]);assert.equal(result.retryableIds,undefined);
});

test('revoked identity or a changed connection never returns partial scores or retryable IDs',async()=>{
  for(const mode of ['identity','connection']){
    const f=fixture();
    if(mode==='identity')f.fail(5,'WP_AUTH_FAILED');
    else {f.fail(5,'WP_TIMEOUT');f.stats.allowed=false;}
    const response=await f.batch('1,5'),result=await response.json();
    assert.notEqual(response.status,200);assert.equal(result.scores,undefined);assert.equal(result.retryableIds,undefined);
    assert.equal(result.code,mode==='identity'?'WP_AUTH_FAILED':'SITE_CONNECTION_CHANGED');
  }
});

test('an aborted batch cannot classify an interrupted read as a reusable partial result',async()=>{
  const f=fixture(),controller=new AbortController();f.fail(5,'WP_TIMEOUT');
  f.stats.onRead=id=>{if(id===5)controller.abort();};
  const response=await f.batch('5',controller.signal),result=await response.json();
  assert.notEqual(response.status,200);assert.equal(result.scores,undefined);assert.equal(result.retryableIds,undefined);
  assert.equal(f.stats.checked,0);
});

const qualityFor=score=>({version:2,level:score>=85?'good':score>=65?'warning':'poor',score,technicalScore:score,contentScore:score,blockers:0,known:18,total:18});
function clientFixture(){
  const state={calls:[],result:{ok:true,accountId:ACCOUNT,kind:list.kind,...target,
    scores:list.items.map(item=>({...item,revision,score:item.id===1?0:85,quality:qualityFor(item.id===1?0:85)}))}};
  const load=modules({'./siteConnectionClient':{requestSiteJson:async(path,accountId,signal,method='GET')=>{
    assert.equal(accountId,ACCOUNT);assert.equal(method,'GET');assert.ok(signal);
    state.calls.push(new URL(path,'https://app.example'));return state.result;
  }}});
  const api=load('app/dashboard/sites/wordPressSeoScores.ts');
  return {api,state,read:(signal=new AbortController().signal)=>api.readWordPressSeoScores(scope,target,list,signal)};
}

test('one visible-page GET reuses only fresh scores within an exact scope and content version',async()=>{
  const {api,state,read}=clientFixture();
  const first=await read();
  assert.equal(state.calls.length,1);
  assert.equal(state.calls[0].searchParams.get('ids'),'1,2,3');
  assert.equal(first.get(1).state,'ready');
  assert.equal(first.get(1).score,0,'a real zero is a valid score');
  assert.equal((await read()).get(2).score,85);
  assert.equal(state.calls.length,1);
  assert.equal(api.recentWordPressSeoScores('different-scope',list).size,0);
  assert.equal(api.recentWordPressSeoScores(scope,{...list,kind:'posts'}).size,0);
  const updated={...list,items:[{...list.items[0],modifiedAt:'2026-12-16T00:00:00.000Z'},...list.items.slice(1)]};
  const scores=await api.readWordPressSeoScores(scope,target,updated,new AbortController().signal);
  assert.equal(state.calls[1].searchParams.get('ids'),'1');
  assert.equal(scores.get(1).state,'unanalysed','an older document cannot score a newer list entry');
  api.rememberWordPressSeoScore(scope,{kind:'pages',...list.items[0],revision},{score:97,quality:qualityFor(97),contentRevision:revision});
  assert.equal((await read()).get(1).score,97);
  api.clearWordPressSeoScores();
  assert.equal(api.recentWordPressSeoScores(scope,list).size,0);
});

test('aborted, invalidated, stale connection or missing scores never populate the cache',async()=>{
  const {api,state,read}=clientFixture();
  const controller=new AbortController(), aborted=read(controller.signal);controller.abort();
  assert.equal((await aborted).size,0);
  const stale=read();api.clearWordPressSeoScores();
  assert.equal((await stale).size,0);
  state.result.connectionVersion++;
  assert.equal((await read()).get(1).state,'unavailable');
  assert.equal(api.recentWordPressSeoScores(scope,list).size,0);
  state.result.connectionVersion--;state.result.scores.splice(1);
  state.result.scores[0].score=101;
  assert.equal((await read()).get(2).state,'unavailable');
  assert.equal(api.recentWordPressSeoScores(scope,list).size,0);
});

test('model-two summaries preserve coverage while old numbers and blocked model-one summaries cannot seed a cache',async()=>{
  const {api,state,read}=clientFixture();
  const quality=qualityFor(0);
  state.result.scores[0].quality=quality;
  delete state.result.scores[1].quality;
  const first=await read();
  assert.deepEqual(first.get(1).quality,quality);
  assert.equal(first.get(2).quality,undefined,'an old numerical score cannot imply a good grade');
  assert.deepEqual(api.recentWordPressSeoScores(scope,list).get(1).quality,quality);
  assert.equal(api.recentWordPressSeoScores(scope.replace('viewer','another-viewer'),list).size,0);
  api.clearWordPressSeoScores();
  assert.equal(api.recentWordPressSeoScores(scope,list).size,0);
  api.rememberWordPressSeoScore(scope,{kind:'pages',...list.items[0],revision:'b'.repeat(64)},{score:0,quality,contentRevision:revision});
  assert.equal(api.recentWordPressSeoScores(scope,list).size,0,'a different document revision cannot seed quality');
});

test('malformed or inconsistent quality cannot seed a cache or masquerade as green',async()=>{
  const {api,state,read}=clientFixture();
  const base={...qualityFor(85),technicalScore:90,contentScore:80};
  for(const quality of [{...base,version:undefined},{...base,version:1},{...base,level:'blocked',blockers:1},{...base,level:'invented'},{...base,known:19},{...base,contentScore:null},{...base,score:90},{...base,total:-1}]){
    state.result.scores=[{...list.items[1],revision,score:85,quality}];
    const scores=await read();
    assert.equal(scores.get(2).state,'unavailable');
    assert.equal(api.recentWordPressSeoScores(scope,list).size,0);
  }
  state.result.scores=[{...list.items[1],revision,score:85,quality:base}];
  assert.equal((await read()).get(2).quality.level,'good');
});
