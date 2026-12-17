import assert from 'node:assert/strict';
import test from 'node:test';
import { ACCOUNT, modules } from './page-selection.fixture.mjs';

const target={connectionId:'connection',connectionVersion:8},revision='a'.repeat(64),modifiedAt='2026-12-15T00:00:00.000Z';
const scope=JSON.stringify(['viewer',ACCOUNT,target.connectionId,target.connectionVersion,'https://atelier.example/']);
const item={id:1,status:'publish',modifiedAt,title:'PRIVATE WORDPRESS TITLE'};
const list={accountId:ACCOUNT,kind:'pages',items:[item]};
const qualityFor=score=>({version:2,level:score>=85?'good':score>=65?'warning':'poor',score,technicalScore:score,contentScore:score,blockers:0,known:18,total:18});
const savedWindow=Object.getOwnPropertyDescriptor(globalThis,'window');
test.afterEach(()=>{if(savedWindow)Object.defineProperty(globalThis,'window',savedWindow);else delete globalThis.window;});

function storageFixture(){
  const data=new Map(),stats={reads:0,writes:0,removes:0};
  const localStorage={getItem(key){stats.reads++;return data.get(key)??null;},setItem(key,value){stats.writes++;data.set(key,value);},removeItem(key){stats.removes++;data.delete(key);}};
  Object.defineProperty(globalThis,'window',{configurable:true,value:{localStorage}});
  return {data,stats,localStorage,key:()=>[...data.keys()][0],value:()=>JSON.parse([...data.values()][0])};
}
function client(){
  const state={calls:0,failure:null,wait:null,result:{ok:true,accountId:ACCOUNT,kind:'pages',...target,
    scores:[{...item,revision,score:85,quality:qualityFor(85),content:'PRIVATE WORDPRESS CONTENT'}]}};
  class RequestError extends Error{constructor(code){super(code);this.code=code;}}
  const load=modules({'./siteConnectionClient':{SiteConnectionRequestError:RequestError,requestSiteJson:async()=>{
    state.calls++;if(state.wait)await state.wait;if(state.failure)throw state.failure;return state.result;
  }}});
  const api=load('app/dashboard/sites/wordPressSeoScores.ts');
  return {api,state,load,read:(signal=new AbortController().signal)=>api.readWordPressSeoScores(scope,target,list,signal)};
}
function clock(t){let now=Date.now();t.mock.method(Date,'now',()=>now);return{advance:ms=>{now+=ms;}};}

test('a module/session reload shows the verified numerical summary before fetching, with no storage read during render',async()=>{
  const disk=storageFixture(),first=client();
  first.state.result.scores[0].quality.raw='PRIVATE QUALITY PAYLOAD';
  assert.equal(first.api.recentWordPressSeoScores(scope,list).size,0);
  assert.equal(disk.stats.reads,0,'server/first hydration render never reads browser storage');
  assert.equal((await first.read()).get(1).score,85);
  assert.equal(first.state.calls,1);assert.equal(disk.stats.writes,1);
  assert.doesNotMatch([...disk.data.values()][0],/PRIVATE|credential|password|token|"(?:content|title|excerpt|raw|rendered)"\s*:/i);
  const second=client(),reads=disk.stats.reads;
  assert.equal(second.api.recentWordPressSeoScores(scope,list).size,0,'no invented score before client hydration');
  assert.equal(disk.stats.reads,reads);
  second.api.hydrateWordPressSeoScores();
  assert.equal(second.api.recentWordPressSeoScores(scope,list).get(1).score,85);
  assert.equal((await second.read()).get(1).score,85);
  assert.equal(second.state.calls,0,'a valid fresh persisted result needs no repeated analysis');
});

test('a stale known result stays ready throughout background revalidation, then receives the new verified score',async t=>{
  const time=clock(t);storageFixture();const first=client();await first.read();time.advance(46_000);
  const reopened=client();reopened.api.hydrateWordPressSeoScores();
  let release;reopened.state.wait=new Promise(resolve=>{release=resolve;});
  const pending=reopened.read();
  assert.equal(reopened.state.calls,1);
  assert.equal(reopened.api.recentWordPressSeoScores(scope,list).get(1).state,'ready');
  assert.equal(reopened.api.recentWordPressSeoScores(scope,list).get(1).score,85,'no transient unanalysed state');
  reopened.state.result.scores[0]={...item,revision,score:91,quality:qualityFor(91)};release();
  assert.equal((await pending).get(1).score,91);
  assert.equal((await reopened.read()).get(1).score,91);assert.equal(reopened.state.calls,1);
});

test('a temporary revalidation outage retains only the previous verified revision across another reload',async t=>{
  const time=clock(t);storageFixture();const first=client();await first.read();time.advance(46_000);
  first.state.failure=new Error('temporary transport failure');
  assert.equal((await first.read()).get(1).score,85);
  const reopened=client();reopened.api.hydrateWordPressSeoScores();
  assert.equal(reopened.api.recentWordPressSeoScores(scope,list).get(1).score,85);
  const changed={...list,items:[{...item,modifiedAt:'2026-12-16T00:00:00.000Z'}]};
  assert.equal(reopened.api.recentWordPressSeoScores(scope,changed).size,0,'an outage cannot lend a score to a changed revision');
});

test('every viewer, account, connection, content identity and model boundary remains exact',async()=>{
  storageFixture();const h=client();await h.read();
  const parts=JSON.parse(scope);
  for(const [index,value] of [[0,'another-viewer'],[1,'another-account'],[2,'another-connection'],[3,9],[4,'https://another.example/']]){
    const changed=[...parts];changed[index]=value;
    assert.equal(h.api.recentWordPressSeoScores(JSON.stringify(changed),list).size,0);
  }
  for(const changed of [{...list,kind:'posts'},{...list,accountId:'another-account'},...[
    {id:2},{status:'draft'},{modifiedAt:'2026-12-16T00:00:00.000Z'},{modifiedAt:null},
  ].map(patch=>({...list,items:[{...item,...patch}]}))])assert.equal(h.api.recentWordPressSeoScores(scope,changed).size,0);
  const count=h.state.calls;
  assert.equal((await h.api.readWordPressSeoScores(null,target,list,new AbortController().signal)).size,0);
  assert.equal((await h.api.readWordPressSeoScores(scope,{...target,connectionVersion:9},list,new AbortController().signal)).size,0);
  assert.equal(h.state.calls,count,'unresolved identity or mismatched connection starts no score read');
});

test('first scope after reload and loading-to-established identity preserve scores, but an account or viewer switch removes them durably',async()=>{
  const disk=storageFixture(),first=client();await first.read();
  const reloaded=client(),reads=reloaded.load('app/dashboard/sites/wordPressReads.ts');
  reads.wordPressReadScope(undefined,ACCOUNT);
  reloaded.api.hydrateWordPressSeoScores();
  assert.equal(reloaded.api.recentWordPressSeoScores(null,list).size,0);
  reads.wordPressReadScope('viewer',ACCOUNT);
  reloaded.api.hydrateWordPressSeoScores();
  assert.equal(reloaded.api.recentWordPressSeoScores(scope,list).get(1).score,85);
  assert.equal(disk.data.size,1,'initial scope assignment must not erase the reload cache');
  reads.wordPressReadScope('viewer',ACCOUNT);
  assert.equal((await reloaded.read()).get(1).score,85);assert.equal(reloaded.state.calls,0);
  reads.wordPressReadScope('another-viewer',ACCOUNT);
  assert.equal(disk.data.size,0);
  assert.equal(reloaded.api.recentWordPressSeoScores(scope,list).size,0);
  const again=client();again.api.hydrateWordPressSeoScores();
  assert.equal(again.api.recentWordPressSeoScores(scope,list).size,0);
});

test('writes, permission changes and changed-connection envelopes durably invalidate persisted scores',async t=>{
  const time=clock(t);
  for(const scenario of ['write','SITE_ACCOUNT_CHANGED','SITE_PERMISSION_DENIED','connection']){
    const disk=storageFixture(),h=client();await h.read();time.advance(46_000);
    if(scenario==='write')await h.load('app/dashboard/sites/wordPressReads.ts').requestWordPressJson('/synthetic',ACCOUNT,new AbortController().signal,'POST',{});
    else{
      if(scenario==='connection')h.state.result.connectionVersion++;
      else h.state.failure=Object.assign(new Error(scenario),{code:scenario});
      assert.equal((await h.read()).get(1).state,'unavailable');
    }
    assert.equal(disk.data.size,0,scenario);
    const reopened=client();reopened.api.hydrateWordPressSeoScores();
    assert.equal(reopened.api.recentWordPressSeoScores(scope,list).size,0,scenario);
  }
});

test('late aborted or invalidated background reads cannot resurrect a removed cache',async()=>{
  const disk=storageFixture(),h=client();let release;h.state.wait=new Promise(resolve=>{release=resolve;});
  const pending=h.read();h.api.clearWordPressSeoScores();release();
  assert.equal((await pending).size,0);assert.equal(disk.data.size,0);
  const aborted=client(),controller=new AbortController();let finish;
  aborted.state.wait=new Promise(resolve=>{finish=resolve;});
  const request=aborted.read(controller.signal);controller.abort();finish();
  assert.equal((await request).size,0);assert.equal(disk.data.size,0);
});

test('storage is bounded, excludes raw WordPress data and never accepts a foreign audit revision',()=>{
  const disk=storageFixture(),h=client();
  for(let id=1;id<=81;id++)h.api.rememberWordPressSeoScore(scope,{...item,id,kind:'pages',revision,content:{raw:'PRIVATE CONTENT'}},
    {score:id%101,contentRevision:revision,quality:qualityFor(id%101)});
  assert.equal(disk.value().entries.length,80);
  assert.equal(h.api.recentWordPressSeoScores(scope,list).size,0,'oldest entry is evicted');
  assert.doesNotMatch([...disk.data.values()][0],/PRIVATE CONTENT|PRIVATE WORDPRESS TITLE/);
  h.api.rememberWordPressSeoScore(scope,{...item,kind:'pages',revision:'b'.repeat(64)},{score:99,contentRevision:revision,quality:qualityFor(99)});
  assert.equal(h.api.recentWordPressSeoScores(scope,list).size,0);
});

test('corrupt, expired, old-model and inconsistent stored values never become numerical scores',async t=>{
  const time=clock(t),disk=storageFixture(),first=client();await first.read();const original=disk.value(),key=disk.key();
  for(const modify of [
    ()=>'{broken',()=> 'x'.repeat(128_001),value=>JSON.stringify({...value,version:1}),
    value=>{delete value.entries[0].value.quality.version;return JSON.stringify(value);},
    value=>{value.entries[0].value.quality.version=1;return JSON.stringify(value);},
    value=>{value.entries[0].value.quality.score=35;return JSON.stringify(value);},
    value=>{value.entries[0].key='not-json';return JSON.stringify(value);},
    value=>{value.entries[0].savedAt=Date.now()+60_000;return JSON.stringify(value);},
  ]){
    disk.data.set(key,modify(structuredClone(original)));const h=client();h.api.hydrateWordPressSeoScores();
    assert.equal(h.api.recentWordPressSeoScores(scope,list).size,0);
  }
  disk.data.set(key,JSON.stringify(original));time.advance(8*24*60*60_000);
  const expired=client();expired.api.hydrateWordPressSeoScores();assert.equal(expired.api.recentWordPressSeoScores(scope,list).size,0);
});

test('denied browser storage cannot break current-session score reads or reuse',async()=>{
  Object.defineProperty(globalThis,'window',{configurable:true,value:{get localStorage(){throw new Error('disabled');}}});
  const h=client();h.api.hydrateWordPressSeoScores();assert.equal((await h.read()).get(1).score,85);
  assert.equal((await h.read()).get(1).score,85);assert.equal(h.state.calls,1);
});
