import test from 'node:test';
import assert from 'node:assert/strict';
import {ACCOUNT,ref,revision,next,restored,field,page,siteUrl,widgetFixture} from './wordpress-widget-settings.fixture.mjs';

const initial={version:1,revision,values:{intro:16},canUndo:false};
const updated={version:1,revision:next,values:{intro:16,heading:32},canUndo:true};
const edit={...ref,revision,widget:'heading',gap:32,confirm:true};
const undo={...ref,revision:next,undo:true,confirm:true};
const companion='inrcy-site/v1/pages/12/spacing';
const {reset,get,post}=widgetFixture('spacing',initial,edit);

test('the 1.3 icon list has one undoable spacing target, never a row identifier',async()=>{
  const items=[
    {key:'list:text__first:0',widgetType:'icon-list',row:1,text:'Téléphone'},
    {key:'list:text__second:0',widgetType:'icon-list',row:2,text:'Courriel'},
  ];
  const document={...page,inrcy_site:'1.3.0',inrcy_elementor:{...page.inrcy_elementor,items}};
  const state=reset({document});
  assert.equal((await post({...edit,widget:'second'})).code,'SITE_CONTENT_UNSUPPORTED');
  assert.equal((await post({...edit,widget:'list'})).spacing.values.list,32);
  assert.deepEqual(state.writes,[{path:companion,body:{revision,widget:'list',gap:32,confirm:true}}]);
  assert.deepEqual((await post(undo)).spacing.values,initial.values);
  const legacy=reset({document:{...document,inrcy_site:'1.2.0'}});
  assert.equal((await post({...edit,widget:'list'})).code,'SITE_CONTENT_UNSUPPORTED');
  assert.deepEqual(legacy.writes,[]);
});

test('spacing GET reads a fresh published Elementor page for a professional or pilot, exposes no raw provider fields and never writes',async()=>{
  for(const pilot of [false,true]){
    const s=reset({pilot,denied:pilot,remote:{...initial,raw:'PRIVATE_TEST'}});
    const result=await get();
    assert.match(result.documentRevision,/^[a-f0-9]{64}$/u);
    assert.deepEqual(result,{status:200,ok:true,accountId:ACCOUNT,documentRevision:result.documentRevision,spacing:initial});
    assert.deepEqual(s.paths,['connect','connect']);
    assert.deepEqual(s.reads,['wp/v2/pages/12',companion]);
    assert.deepEqual(s.writes,[]);
    assert.equal(s.sessions[0].options.knownApiStyle,'pretty');
    assert.equal(s.sessions[0].options.interactiveRead,true);
  }
  reset({switchAccount:2});assert.equal((await get()).code,'SITE_ACCOUNT_CHANGED');
  reset({replace:true});assert.equal((await get()).code,'SITE_CONNECTION_CHANGED');
  for(const query of [{id:0},{id:'12/structure'},{kind:'media'},{extra:'unknown'},{connectionVersion:'2e0'}]){
    const s=reset();assert.equal((await get(query)).code,'SITE_INVALID_REQUEST');assert.equal(s.sessions.length,0);
  }
});

test('spacing mutations bind to one document, preserve siblings, verify a separate read, and support a single undo',async()=>{
  const s=reset();
  assert.deepEqual(await post(),{status:200,ok:true,accountId:ACCOUNT,spacing:updated});
  assert.deepEqual(s.paths,['connect']);
  assert.deepEqual(s.reads,['wp/v2/pages/12',companion,companion]);
  assert.deepEqual(s.writes,[{path:companion,body:{revision,widget:'heading',gap:32,confirm:true}}]);
  assert.deepEqual(s.guards,[{accountId:ACCOUNT,table:'changes',column:'id',account_id:ACCOUNT,site_url:siteUrl,
    content_kind:'pages',content_id:12,status:['applying','reconcile_required'],limit:1}]);
  assert.equal((await post()).code,'SITE_CONTENT_CHANGED');
  assert.equal(s.writes.length,1);
  assert.deepEqual((await post(undo)).spacing,{...initial,revision:restored});
  assert.deepEqual(s.writes[1],{path:companion,body:{revision:next,undo:true,confirm:true}});
  assert.equal((await post(undo)).code,'SITE_CONTENT_CHANGED');
  assert.equal((await post({...undo,revision:restored})).code,'SITE_NOTHING_TO_APPLY');
  assert.equal(s.writes.length,2);
});

test('spacing handles posts and each authorized integer gap including removing the override with zero',async()=>{
  for(const gap of [0,8,16,24,32,48,64]){
    const s=reset({document:{...page,type:'post'},remote:{...initial,values:gap?{}:{intro:24}}});
    const result=await post({...edit,kind:'posts',widget:'intro',gap});
    assert.deepEqual(result.spacing,{version:1,revision:next,values:gap?{intro:gap}:{},canUndo:true});
    assert.deepEqual(s.writes,[{path:'inrcy-site/v1/posts/12/spacing',body:{revision,widget:'intro',gap,confirm:true}}]);
  }
});

test('spacing rejects unconfirmed, malformed, mixed, excessive and cross-origin requests before any remote I/O',async()=>{
  for(const confirm of [false,null,1,'true']){
    const s=reset();assert.equal((await post({...edit,confirm})).code,'SITE_PUBLISHED_CONFIRMATION_REQUIRED');assert.equal(s.sessions.length,0);
  }
  for(const body of ['{',[],{...undo,gap:16},{...undo,widget:'intro'},...[
    {id:0},{id:'12'},{id:1e15},{kind:'products'},{revision:'bad'},{widget:'__proto__'},{widget:'foo/bar'},
    {widget:'a'.repeat(65)},{widget:0},{gap:null},{gap:'8'},{gap:24.5},{gap:1},{gap:-8},{gap:72},
    {undo:true},{undo:false},{css:'display:none'},{url:'https://another.example/'},{connectionId:'bad'},
  ].map(patch=>({...edit,...patch}))]){
    const s=reset();assert.equal((await post(body)).code,'SITE_INVALID_REQUEST',JSON.stringify(body));assert.equal(s.sessions.length,0);
  }
  const s=reset();assert.equal((await post({...edit,extra:'a'.repeat(2100)})).status,413);
  assert.equal((await post(edit,{origin:'https://another.example'})).code,'SITE_ORIGIN_REJECTED');
  assert.equal((await post(edit,{'x-inrcy-account-id':'another'})).code,'SITE_ACCOUNT_CHANGED');
  assert.equal(s.sessions.length,0);
});

test('spacing blocks account changes, lost capabilities, missing companion, unsupported widgets and pending changes before dispatch',async()=>{
  for(const [options,code] of [
    [{wrongPath:true},'SITE_ACCESS_DENIED'],[{denied:true},'SITE_ACCESS_DENIED'],[{limited:true},'SITE_RATE_LIMITED'],
    [{offline:true},'SITE_NOT_CONNECTED'],[{wrongSite:true},'SITE_ENCRYPTION_UNAVAILABLE'],[{replace:true},'SITE_CONNECTION_CHANGED'],
    [{switchActor:2},'SITE_ACCOUNT_CHANGED'],[{switchAccount:2},'SITE_ACCOUNT_CHANGED'],[{pending:true},'SITE_RECONCILIATION_REQUIRED'],
    [{storageError:true},'SITE_STORAGE_UNAVAILABLE'],[{beforeError:true},'SITE_TIMEOUT'],[{beforeStatus:404},'SITE_CONTENT_UNSUPPORTED'],
    [{publish:false},'SITE_PERMISSION_DENIED'],[{remote:{...initial,revision:next}},'SITE_CONTENT_CHANGED'],
    ...[{status:'draft'},{inrcy_site:'1.0.0'},{inrcy_elementor:null},{title:field('PRIVATE_TEST')}].map(data=>[{document:{...page,...data}},'SITE_CONTENT_UNSUPPORTED']),
  ]){
    const s=reset(options);assert.equal((await post()).code,code,JSON.stringify(options));assert.deepEqual(s.writes,[]);
  }
  const s=reset();
  for(const widget of ['missing','button'])assert.equal((await post({...edit,widget})).code,'SITE_CONTENT_UNSUPPORTED');
  assert.equal((await post({...edit,widget:'intro',gap:16})).code,'SITE_NOTHING_TO_APPLY');
  assert.equal((await post({...edit,gap:0})).code,'SITE_NOTHING_TO_APPLY');
  assert.equal((await post({...edit,connectionVersion:1})).code,'SITE_CONNECTION_CHANGED');
  s.abort=true;assert.equal((await post()).ok,false);
  assert.deepEqual(s.writes,[]);
  const swapped=reset({switchAccount:3}),reply=await post();
  assert.equal(reply.code,'SITE_ACCOUNT_CHANGED');assert.equal(reply.spacing,undefined);assert.equal(swapped.writes.length,1);
});

test('malformed provider values never reach the client or authorize a write',async()=>{
  for(const patch of [{version:2},{revision:'bad'},{canUndo:0},...[
    [],null,{intro:0},{intro:31},{intro:'32'},{'x y':8},{PRIVATE_TEST:8},Object.fromEntries(Array.from({length:101},(_,i)=>['w'+i,8])),
  ].map(values=>({values}))]){
    const s=reset({remote:{...initial,...patch}});
    assert.equal((await get()).code,'SITE_INVALID_RESPONSE');assert.equal((await post()).code,'SITE_INVALID_RESPONSE');
    assert.equal(s.writes.length,0);
  }
});

test('explicit spacing refusals, ambiguous receipts, mismatched siblings and lost readbacks never cause automatic retries',async()=>{
  for(const [writeStatus,code] of [[400,'SITE_INVALID_REQUEST'],[401,'SITE_AUTH_FAILED'],[403,'SITE_PERMISSION_DENIED'],
    [404,'SITE_CONTENT_UNSUPPORTED'],[409,'SITE_CONTENT_CHANGED'],[422,'SITE_CONTENT_UNSUPPORTED']]){
    const s=reset({writeStatus});assert.equal((await post()).code,code);assert.equal(s.writes.length,1);
  }
  for(const options of [{writeStatus:500},{writeStatus:503},{readbackLost:true},{readbackStatus:409},{readback:initial},
    {readback:{...updated,canUndo:false}},{readback:{...updated,values:{heading:32}}},
    ...[{revision},{version:2},{canUndo:false},{values:{heading:32}},{values:{intro:16,heading:48}}].map(receipt=>({receipt}))]){
    const s=reset(options);assert.equal((await post()).code,'SITE_RECONCILIATION_REQUIRED',JSON.stringify(options));assert.equal(s.writes.length,1);
  }
  for(const receipt of [{canUndo:true},{values:{}},{values:updated.values},{values:{...updated.values,media:8}}]){
    const s=reset({remote:updated,receipt});
    assert.equal((await post(undo)).code,'SITE_RECONCILIATION_REQUIRED');assert.equal(s.writes.length,1);
  }
});

test('concurrent spacing submissions cannot both apply one revision',async()=>{
  const s=reset();
  const replies=await Promise.all([post(),post()]);
  assert.equal(replies.filter(result=>result.ok).length,1);
  assert.equal(replies.find(result=>!result.ok)?.code,'SITE_CONTENT_CHANGED');
  assert.deepEqual(s.remote,updated);
  assert.ok(s.writes.length<=2);
});

test('a lost spacing response is recovered by a fresh GET without repeating the mutation',async()=>{
  const s=reset({lostResponse:true});
  assert.equal((await post()).code,'SITE_RECONCILIATION_REQUIRED');
  assert.equal((await post()).code,'SITE_CONTENT_CHANGED');
  assert.deepEqual((await get()).spacing,updated);
  assert.equal(s.writes.length,1);
});
