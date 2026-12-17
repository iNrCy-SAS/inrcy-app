import assert from 'node:assert/strict';
import test from 'node:test';
import {ACCOUNT, modules} from './page-selection.fixture.mjs';

const target={connectionId:'00000000-0000-4000-8000-000000000001',connectionVersion:8};
const scope=JSON.stringify(['viewer',ACCOUNT,target.connectionId,target.connectionVersion,'https://atelier.example/']);
const revision='a'.repeat(64),modifiedAt='2026-12-17T00:00:00.000Z';
const list={accountId:ACCOUNT,kind:'pages',items:[4,5,6,7,8,9].map(id=>({id,status:'publish',modifiedAt}))};
const contact={...list,items:[list.items[5]]};
const quality=score=>({version:2,level:score>=85?'good':score>=65?'warning':'poor',score,technicalScore:score,contentScore:score,blockers:0,known:18,total:18});
const row=(item,score=item.id===8?80:100)=>({...item,revision,score,quality:quality(score)});
const rows=()=>list.items.map(item=>row(item));
const envelope=(scores,extra={})=>({ok:true,accountId:ACCOUNT,kind:'pages',...target,scores,...extra});
const savedWindow=Object.getOwnPropertyDescriptor(globalThis,'window');
test.afterEach(()=>{if(savedWindow)Object.defineProperty(globalThis,'window',savedWindow);else delete globalThis.window;});

function storage(){
  const data=new Map(),key='inrcy.wordpress-seo-scores.v2';
  Object.defineProperty(globalThis,'window',{configurable:true,value:{localStorage:{
    getItem:name=>data.get(name)??null,setItem:(name,value)=>data.set(name,value),removeItem:name=>data.delete(name),
  }}});
  const entries=()=>JSON.parse(data.get(key)??'{"entries":[]}').entries;
  return {data,entries,entry:id=>entries().find(entry=>JSON.parse(entry.key)[3]===id)};
}
function clock(t){let now=Date.now();t.mock.method(Date,'now',()=>now);return{advance:ms=>{now+=ms;}};}
function client(){
  const state={calls:[],invalidated:[],result:envelope(rows()),failure:null,wait:null};
  const load=modules({'./siteConnectionClient':{requestSiteJson:async(path,accountId,signal,method='GET')=>{
    assert.equal(accountId,ACCOUNT);assert.equal(method,'GET');assert.ok(signal);
    state.calls.push(new URL(path,'https://app.example'));
    if(state.wait)await state.wait;if(state.failure)throw state.failure;return state.result;
  }}});
  const api=load('app/dashboard/sites/wordPressSeoScores.ts');
  const read=(wanted=list,signal=new AbortController().signal)=>api.readWordPressSeoScores(scope,target,wanted,signal,code=>state.invalidated.push(code));
  return{api,state,read};
}

// Regression of the observed six-page list -> Contact search -> full list -> reload.
test('a partial transient batch retains the six verified notes across search, refresh and reload without refreshing their age',async t=>{
  const time=clock(t),disk=storage(),h=client();
  assert.deepEqual([...(await h.read()).values()].map(value=>value.score),[100,100,100,100,80,100]);
  time.advance(46_000);h.state.result=envelope([row(contact.items[0])]);
  assert.equal((await h.read(contact)).get(9).score,100);
  const verifiedAt=disk.entry(9).savedAt;
  time.advance(46_000);h.state.result=envelope(rows().filter(value=>value.id!==9),{retryableIds:[9]});
  const partial=await h.read();
  assert.deepEqual([...partial.values()].map(value=>value.score),[100,100,100,100,80,100]);
  assert.equal(partial.get(9).state,'ready');assert.equal(partial.get(9).revision,revision);
  assert.equal(disk.entries().length,6);assert.equal(disk.entry(9).savedAt,verifiedAt);
  const reopened=client();reopened.api.hydrateWordPressSeoScores();
  assert.equal(reopened.api.recentWordPressSeoScores(scope,list).get(9).score,100);
  reopened.state.result=envelope([],{retryableIds:[9]});
  assert.equal((await reopened.read()).get(9).score,100);
  assert.equal(reopened.state.calls[0].searchParams.get('ids'),'9','a retained stale note is still due for a real revalidation');
  assert.equal(disk.entry(9).savedAt,verifiedAt);assert.deepEqual(reopened.state.invalidated,[]);
});

test('a real zero survives a transient omission but an unscored page receives no invented note',async t=>{
  const time=clock(t),disk=storage(),h=client();
  h.state.result=envelope([row(list.items[0],0)]);await h.read();time.advance(46_000);
  h.state.result=envelope([],{retryableIds:[4,9]});
  const scores=await h.read();
  assert.equal(scores.get(4).score,0);assert.equal(scores.get(4).state,'ready');
  assert.equal(scores.get(9).score,null);assert.equal(scores.get(9).state,'unavailable');
  assert.equal(disk.entries().length,1);assert.equal(disk.entry(4).value.score,0);assert.equal(disk.entry(9),undefined);
});

test('transient retries never extend the seven-day lifetime of a verified note',async t=>{
  const time=clock(t),disk=storage(),h=client();await h.read();const verifiedAt=disk.entry(9).savedAt;
  time.advance(6*24*60*60_000);h.state.result=envelope([],{retryableIds:list.items.map(item=>item.id)});
  assert.equal((await h.read()).get(9).score,100);assert.equal(disk.entry(9).savedAt,verifiedAt);
  time.advance(24*60*60_000+1);
  const reopened=client();reopened.api.hydrateWordPressSeoScores();
  reopened.state.result=h.state.result;
  assert.equal(reopened.api.recentWordPressSeoScores(scope,list).size,0);
  assert.equal((await reopened.read()).get(9).score,null);assert.equal(disk.entries().length,0);
});

test('a generic omitted document still removes its old note durably',async t=>{
  const time=clock(t),disk=storage(),h=client();await h.read();time.advance(46_000);
  h.state.result=envelope(rows().filter(value=>value.id!==9));
  assert.equal((await h.read()).get(9).state,'unavailable');assert.equal(disk.entry(9),undefined);
  const reopened=client();reopened.api.hydrateWordPressSeoScores();
  assert.equal(reopened.api.recentWordPressSeoScores(scope,list).get(9),undefined);
  assert.equal(reopened.api.recentWordPressSeoScores(scope,list).size,5);
});

test('a transient result cannot lend a note to another identity, connection, content status or modification',async t=>{
  const time=clock(t);storage();const h=client();await h.read();time.advance(46_000);
  const parts=JSON.parse(scope);
  for(const [index,value] of [[0,'other-viewer'],[1,'other-account'],[2,'other-connection'],[3,9],[4,'https://other.example/']]){
    const changed=[...parts];changed[index]=value;
    assert.equal(h.api.recentWordPressSeoScores(JSON.stringify(changed),list).size,0);
  }
  assert.equal(h.api.recentWordPressSeoScores(scope,{...list,kind:'posts'}).size,0);
  const calls=h.state.calls.length;
  assert.equal((await h.api.readWordPressSeoScores(scope,{...target,connectionVersion:9},list,new AbortController().signal)).size,0);
  assert.equal(h.state.calls.length,calls);
  for(const patch of [{modifiedAt:'2026-12-18T00:00:00.000Z'},{status:'draft'}]){
    const changed={...contact,items:[{...contact.items[0],...patch}]};
    h.state.result=envelope([],{retryableIds:[9]});
    assert.equal((await h.read(changed)).get(9).score,null);
    assert.equal(h.api.recentWordPressSeoScores(scope,changed).size,0);
  }
});

test('a successfully read different document version invalidates the displayed old note',async t=>{
  const time=clock(t),disk=storage(),h=client();await h.read();time.advance(46_000);
  h.state.result=envelope([{...row(contact.items[0]),revision:'b'.repeat(64),modifiedAt:'2026-12-18T00:00:00.000Z'}]);
  assert.equal((await h.read(contact)).get(9).state,'unanalysed');assert.equal(disk.entry(9),undefined);
  assert.equal(h.api.recentWordPressSeoScores(scope,contact).size,0);
});

for(const code of ['SITE_AUTH_REQUIRED','SITE_AUTH_FAILED','SITE_PERMISSION_DENIED','SITE_ACCESS_DENIED','SITE_ACCOUNT_CHANGED','SITE_CONNECTION_CHANGED'])
  test('a confirmed '+code+' still purges notes instead of retaining a transient fallback',async t=>{
    const time=clock(t),disk=storage(),h=client();await h.read();time.advance(46_000);
    h.state.failure=Object.assign(new Error(code),{code});
    assert.equal((await h.read()).get(9).state,'unavailable');assert.deepEqual(h.state.invalidated,[code]);
    assert.equal(h.api.recentWordPressSeoScores(scope,list).size,0);assert.equal(disk.entries().length,0);
    const reopened=client();reopened.api.hydrateWordPressSeoScores();assert.equal(reopened.api.recentWordPressSeoScores(scope,list).size,0);
  });

for(const [name,extra] of [
  ['null',{retryableIds:null}],['string',{retryableIds:'9'}],['string ID',{retryableIds:['9']}],
  ['duplicate IDs',{retryableIds:[9,9]}],['foreign ID',{retryableIds:[100]}],
  ['unrequested sibling',{retryableIds:[4]}],['zero',{retryableIds:[0]}],['fraction',{retryableIds:[9.5]}],
  ['oversized batch',{retryableIds:Array.from({length:11},(_,index)=>index+1)}],
  ['overlapping success',{retryableIds:[9],scores:[row(contact.items[0])]}],
])test('malformed retryable metadata fails closed: '+name,async t=>{
  const time=clock(t),disk=storage(),h=client();await h.read();time.advance(46_000);
  h.state.result=envelope([],{...extra});
  assert.equal((await h.read(contact)).get(9).state,'unavailable');
  assert.deepEqual(h.state.invalidated,['SITE_INVALID_RESPONSE']);
  assert.equal(h.api.recentWordPressSeoScores(scope,list).size,0);assert.equal(disk.entries().length,0);
});

test('a late transient response cannot resurrect a cache invalidated during its request',async t=>{
  const time=clock(t),disk=storage(),h=client();await h.read();time.advance(46_000);
  let release;h.state.wait=new Promise(resolve=>{release=resolve;});h.state.result=envelope([],{retryableIds:[9]});
  const pending=h.read(contact);h.api.clearWordPressSeoScores();release();
  assert.equal((await pending).size,0);assert.equal(h.api.recentWordPressSeoScores(scope,list).size,0);assert.equal(disk.entries().length,0);
});
