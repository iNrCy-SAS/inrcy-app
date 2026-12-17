import assert from 'node:assert/strict';
import test from 'node:test';
import { ACCOUNT, modules } from './page-selection.fixture.mjs';

const storageKey='inrcy.wordpress-list-summaries.v1';
const site='https://atelier.example/';
const list={ok:true,accountId:ACCOUNT,kind:'pages',page:1,perPage:10,total:6,totalPages:1,nextPage:null,
  items:Array.from({length:6},(_,index)=>({id:index+1,title:'Page '+(index+1),slug:'page-'+index,status:'publish',url:site+'page-'+index,modifiedAt:'2026-12-17T10:00:00Z'}))};
const key=(patch={})=>{
  const {viewer='viewer',account=ACCOUNT,url=site,connection='connection',version=1,kind='pages',page=1,search}=patch;
  const query=new URLSearchParams({connectionId:connection,connectionVersion:String(version),kind,page:String(page),perPage:'10',...(search?{search}:{})});
  return JSON.stringify([viewer,account,url,'/api/sites/wordpress/content?'+query]);
};
const savedWindow=Object.getOwnPropertyDescriptor(globalThis,'window');
test.afterEach(()=>{if(savedWindow)Object.defineProperty(globalThis,'window',savedWindow);else delete globalThis.window;});
function disk(){
  const data=new Map(),stats={reads:0};
  Object.defineProperty(globalThis,'window',{configurable:true,value:{sessionStorage:{length:0,key(){return null;}},localStorage:{get length(){return data.size;},key(i){return [...data.keys()][i]??null;},getItem(k){stats.reads++;return data.get(k)??null;},setItem(k,v){data.set(k,v);},removeItem(k){data.delete(k);}}}});
  return{data,stats};
}
function client(){
  const state={failure:null};
  class RequestError extends Error{constructor(code){super(code);this.code=code;}}
  const api=modules({'./siteConnectionClient':{SiteConnectionRequestError:RequestError,requestSiteJson:async()=>{
    if(state.failure)throw new RequestError(state.failure);return {ok:true};
  }}})('app/dashboard/sites/wordPressReads.ts');
  api.wordPressReadScope('viewer',ACCOUNT);
  return{api,state};
}

test('a fresh module retains only list metadata after hydration and always marks it stale',()=>{
  const store=disk(),first=client(),path=key();
  first.api.rememberWordPressList(path,{...list,content:'PRIVATE BODY',authorization:'SECRET',items:list.items.map(item=>({...item,url:item.url+'?preview_nonce=SYNTHETIC_NONCE#private',raw:'PRIVATE BODY',excerpt:'PRIVATE EXCERPT',password:'SECRET'}))});
  const saved=store.data.get(storageKey);
  assert.ok(saved);assert.doesNotMatch(saved,/PRIVATE|SECRET|NONCE|authorization|password|excerpt|"raw"|"content"/);
  assert.equal(first.api.freshWordPressList(path),true);
  const second=client(),reads=store.stats.reads;
  assert.equal(second.api.recentWordPressList(path),null);
  assert.equal(store.stats.reads,reads,'render reads memory only');
  second.api.hydrateWordPressList(path);
  assert.deepEqual(second.api.recentWordPressList(path),{...list,items:list.items.map(item=>({...item,url:null}))});
  assert.equal(second.api.freshWordPressList(path),false,'a retained list never suppresses a real WordPress revalidation');
});

test('viewer, account, connection, version and URL boundaries prevent reuse after module reload',()=>{
  for(const patch of [{viewer:'other-viewer'},{account:'other-account'},{connection:'other'},{version:2},{url:'https://other.example/'}]){
    disk();const first=client();first.api.rememberWordPressList(key(),list);
    const second=client();second.api.wordPressReadScope(patch.viewer??'viewer',patch.account??ACCOUNT);
    second.api.hydrateWordPressList(key(patch));
    assert.equal(second.api.recentWordPressList(key(patch)),null,JSON.stringify(patch));
  }
});

test('writes, confirmed permission failures and identity switches remove summaries durably; a timeout preserves them',async()=>{
  for(const failure of ['write','SITE_AUTH_REQUIRED','SITE_PERMISSION_DENIED','SITE_CONNECTION_CHANGED','SITE_INVALID_RESPONSE','switch']){
    const store=disk(),h=client();h.api.rememberWordPressList(key(),list);
    if(failure==='switch')h.api.wordPressReadScope('other-viewer',ACCOUNT);
    else {h.state.failure=failure==='write'?null:failure;await h.api.requestWordPressJson('/synthetic',ACCOUNT,new AbortController().signal,failure==='write'?'POST':'GET',{}).catch(()=>{});}
    assert.equal(store.data.has(storageKey),false,failure);
    const next=client();next.api.hydrateWordPressList(key());assert.equal(next.api.recentWordPressList(key()),null);
  }
  const store=disk(),h=client();h.api.rememberWordPressList(key(),list);h.state.failure='SITE_TIMEOUT';
  await h.api.requestWordPressJson('/synthetic',ACCOUNT,new AbortController().signal).catch(()=>{});
  assert.equal(store.data.has(storageKey),true);
  const reopened=client();reopened.api.hydrateWordPressList(key());assert.equal(reopened.api.recentWordPressList(key()).items.length,6);
});

test('corrupt, expired, oversized and inconsistent stored lists never become rows',t=>{
  let now=Date.now();t.mock.method(Date,'now',()=>now);
  const store=disk(),first=client();first.api.rememberWordPressList(key(),list);const original=JSON.parse(store.data.get(storageKey));
  for(const mutate of [()=>'{broken',()=> 'x'.repeat(64_001),value=>({...value,version:2}),
    value=>{value.entries[0].savedAt=now+1000;return value;},
    value=>{value.entries[0].list.accountId='foreign';return value;},
    value=>{value.entries[0].list.items[0].url='https://foreign.example/private';return value;},
    value=>{value.entries[0].list.items[0].id=-1;return value;},
    value=>{value.entries[0].list.items.push(value.entries[0].list.items[0]);return value;},
  ]){
    const edited=mutate(structuredClone(original));store.data.set(storageKey,typeof edited==='string'?edited:JSON.stringify(edited));
    const reopened=client();reopened.api.hydrateWordPressList(key());assert.equal(reopened.api.recentWordPressList(key()),null);
  }
  store.data.set(storageKey,JSON.stringify(original));now+=8*24*60*60_000;
  const expired=client();expired.api.hydrateWordPressList(key());assert.equal(expired.api.recentWordPressList(key()),null);
});

test('only two bounded first-page lists persist; search input and later pages never do',()=>{
  const store=disk(),h=client();
  h.api.rememberWordPressList(key(),list);
  h.api.rememberWordPressList(key({kind:'posts'}),{...list,kind:'posts'});
  h.api.rememberWordPressList(key({search:'PRIVATE SEARCH'}),list);
  h.api.rememberWordPressList(key({page:2}),{...list,page:2});
  assert.equal(JSON.parse(store.data.get(storageKey)).entries.length,2);
  assert.doesNotMatch(store.data.get(storageKey),/PRIVATE SEARCH/);
});

test('disabled storage cannot prevent current-session reads or cache use',()=>{
  Object.defineProperty(globalThis,'window',{configurable:true,value:{get localStorage(){throw Error('disabled');}}});
  const h=client();h.api.hydrateWordPressList(key());h.api.rememberWordPressList(key(),list);
  assert.equal(h.api.recentWordPressList(key()),list);
});

test('opening the next day retains metadata but never treats it as fresh',t=>{
  let now=Date.now();t.mock.method(Date,'now',()=>now);disk();const first=client();first.api.rememberWordPressList(key(),list);
  now+=24*60*60_000;
  const next=client();next.api.hydrateWordPressList(key());
  assert.equal(next.api.recentWordPressList(key()).items.length,6);assert.equal(next.api.freshWordPressList(key()),false);
});

test('real HTTP 401/403 without JSON revoke retained metadata while a network failure preserves it',async t=>{
  let status=401;
  t.mock.method(globalThis,'fetch',async()=>{if(status===0)throw new TypeError('network unavailable');return new Response('<html>Access refused</html>',{status});});
  for(const [code,expected] of [[401,'SITE_AUTH_REQUIRED'],[403,'SITE_ACCESS_DENIED'],[0,null]]){
    status=code;const store=disk(),api=modules()('app/dashboard/sites/wordPressReads.ts');
    api.wordPressReadScope('viewer',ACCOUNT);api.rememberWordPressList(key(),list);
    await assert.rejects(api.requestWordPressJson('/api/sites/wordpress/content',ACCOUNT,new AbortController().signal),expected?{code:expected}:TypeError);
    assert.equal(store.data.has(storageKey),code===0);
    assert.equal(Boolean(api.recentWordPressList(key())),code===0);
  }
});

test('a confirmed score-read denial also invalidates retained list metadata',async()=>{
  const store=disk();const first=client();first.api.rememberWordPressList(key(),list);
  const load=modules({'./siteConnectionClient':{requestSiteJson:async()=>{throw Object.assign(Error('denied'),{code:'SITE_PERMISSION_DENIED'});}}});
  const scores=load('app/dashboard/sites/wordPressSeoScores.ts');
  const generation=first.api.wordPressReadsGeneration();
  await scores.readWordPressSeoScores(JSON.stringify(['viewer',ACCOUNT,'connection',1,site]),{connectionId:'connection',connectionVersion:1},list,new AbortController().signal,()=>first.api.clearWordPressReads());
  assert.equal(store.data.has(storageKey),false);
  assert.equal(first.api.recentWordPressList(key()),null);assert.equal(first.api.freshWordPressList(key()),false);
  assert.ok(first.api.wordPressReadsGeneration()>generation);
});

test('global logout purges list metadata and numerical summaries while keeping unrelated preferences',()=>{
  const store=disk(),first=client();first.api.rememberWordPressList(key(),list);
  store.data.set('inrcy.wordpress-seo-scores.v2','{}');store.data.set('unrelated-preference','keep');
  modules()('lib/browserAccountCache.ts').purgeAllBrowserAccountCaches();
  assert.equal(store.data.has(storageKey),false);assert.equal(store.data.has('inrcy.wordpress-seo-scores.v2'),false);
  assert.equal(store.data.get('unrelated-preference'),'keep');
});
