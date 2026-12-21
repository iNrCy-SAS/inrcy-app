import test from 'node:test';
import assert from 'node:assert/strict';
import {ACCOUNT,ref,revision,next,restored,field,page,siteUrl,widgetFixture} from './wordpress-widget-settings.fixture.mjs';

const path='inrcy-site/v1/pages/12/appearance';
const style={color:'#abcdef',background:'#123456',fontSize:42,align:'center',lineHeight:130};
const initial={version:1,revision,values:{intro:{align:'left'},heading:{align:'right',fontSize:56}},canUndo:false};
const updated={version:1,revision:next,values:{intro:initial.values.intro,heading:style},canUndo:true};
const edit={...ref,revision,widget:'heading',style:{lineHeight:130,align:'center',fontSize:42,background:'#123456',color:'#ABcdEF'},confirm:true};
const undo={...ref,revision:next,undo:true,confirm:true};
const {get,post,reset,load}=widgetFixture('appearance',initial,edit);
const {parseWidgetStyle,supportsWidgetFont,widgetFonts}=load('lib/sites/wordpressWidgetStyle.ts');

test('only authenticated 1.3 widget types authorize appearance changes for additional static fields',async()=>{
  const {styleWidgetId}=load('lib/sites/wordpressWidgetStyle.ts');
  for(const [key,type] of [
    ['button:text:0','icon-list'],['button:text__first:0','button'],['cta:link:0','call-to-action'],
    ['list:text__first:0','button'],['list:text__first:0',undefined],['test:unsupported:0','unknown'],
    ['test:text:0','constructor'],['__proto__:text:0','button'],['test:text:0',['button']],
  ])assert.equal(styleWidgetId(key,'1.3.0',type),undefined);
  const items=[
    {key:'button:text:0',text:'Devis',widgetType:'button'},
    {key:'cta:title:0',text:'Services',widgetType:'call-to-action'},
    {key:'cta:button:0',text:'Découvrir',widgetType:'call-to-action'},
    {key:'quote:testimonial_name:0',text:'Jean',widgetType:'testimonial'},
    {key:'unsupported:title:0',text:'Autre',widgetType:'unknown'},
  ];
  const document={...page,inrcy_site:'1.3.0',inrcy_elementor:{...page.inrcy_elementor,items}};
  for(const widget of ['button','cta','quote']){
    const state=reset({document});
    assert.deepEqual((await post({...edit,widget})).appearance.values[widget],style);
    assert.deepEqual(state.writes,[{path,body:{revision,widget,style,confirm:true}}]);
    assert.deepEqual((await post(undo)).appearance.values,initial.values);
  }
  for(const [version,widget] of [['1.2.0','button'],['1.2.9','cta'],['1.3.0','unsupported']]){
    const state=reset({document:{...document,inrcy_site:version}});
    assert.equal((await post({...edit,widget})).code,'SITE_CONTENT_UNSUPPORTED');
    assert.deepEqual(state.writes,[]);
  }
});

test('only an authenticated 1.2+ companion enables the four Design font presets and their undo',async()=>{
  assert.deepEqual(widgetFonts,Object.keys(load('lib/sites/wordpressDesign.ts').designOptions.font));
  for(const bad of ['serif;display:none','url(https://example.invalid)','Arial','Serif','sans-serif','constructor','',null,false,[]]){
    assert.equal(parseWidgetStyle({font:bad}),null);
  }
  for(const version of [undefined,'1.1.0','1.1.99','1.2','1.2.0-beta','2.0.0'])assert.equal(supportsWidgetFont(version),false);
  for(const version of ['1.2.0','1.2.99','1.10.0'])assert.equal(supportsWidgetFont(version),true);
  const legacy=reset();
  assert.equal((await post({...edit,style:{font:'serif'}})).code,'SITE_CONTENT_UNSUPPORTED');
  assert.equal((await post({...edit,siteCompanion:'1.2.0',style:{font:'serif'}})).code,'SITE_INVALID_REQUEST');
  assert.deepEqual(legacy.writes,[]);assert.deepEqual(legacy.guards,[]);
  reset({remote:{...initial,values:{heading:{font:'neo'}}}});
  assert.equal((await get()).code,'SITE_INVALID_RESPONSE');
  for(const font of widgetFonts){
    const state=reset({document:{...page,inrcy_site:'1.2.0'}});
    const changed={...style,font};
    assert.deepEqual((await post({...edit,style:changed})).appearance.values.heading,changed);
    assert.deepEqual(state.writes[0].body.style,changed);
    assert.deepEqual((await post(undo)).appearance.values,initial.values);
  }
});

test('client and server share a strict, canonical widget style parser with the companion limits',()=>{
  assert.equal(load('lib/sites/wordpressAppearance.ts').parseWidgetStyle,parseWidgetStyle);
  assert.equal(JSON.stringify(parseWidgetStyle(edit.style)),JSON.stringify(style));
  for(const valid of [{fontSize:12,lineHeight:100},{fontSize:96,lineHeight:220},{align:'left'},{align:'right'},{background:'#000000'},{color:'#ffffff'}]){
    assert.deepEqual(parseWidgetStyle(valid),valid);
  }
  for(const bad of [null,undefined,{},[],false,0,'color:red',{fontSize:NaN},{fontSize:Infinity},{lineHeight:undefined},
    {color:'#fff'},{color:'#abcdef\n'},{background:'url(https://other.example/)'},{align:'justify'},
    {fontSize:11},{fontSize:97},{fontSize:24.5},{fontSize:'24'},{lineHeight:99},{lineHeight:221},{lineHeight:1.6},
    {lineHeight:'140%'},{color:'#ff0000',gap:32},JSON.parse('{"__proto__":{"color":"#000000"}}')]){
    assert.equal(parseWidgetStyle(bad),null,JSON.stringify(bad));
  }
});

test('appearance GET returns a scoped sanitized map with both revisions for professional and pilot accounts',async()=>{
  for(const pilot of [false,true]){
    const s=reset({pilot,denied:pilot,remote:{...initial,raw:'PRIVATE_TEST'}});
    const result=await get();
    assert.match(result.documentRevision,/^[a-f0-9]{64}$/u);
    assert.deepEqual(result,{ok:true,status:200,accountId:ACCOUNT,documentRevision:result.documentRevision,appearance:initial});
    assert.deepEqual(s.reads,['wp/v2/pages/12',path]);assert.deepEqual(s.writes,[]);
    assert.deepEqual(s.paths,['connect','connect']);
  }
  reset({switchAccount:2});assert.equal((await get()).code,'SITE_ACCOUNT_CHANGED');
  reset({replace:true});assert.equal((await get()).code,'SITE_CONNECTION_CHANGED');
  reset();assert.equal((await get({documentRevision:revision})).code,'SITE_INVALID_REQUEST');
});

test('verified appearance apply replaces one heading style, independently reads it back and permits one inverse operation',async()=>{
  const s=reset();
  assert.deepEqual(await post(),{ok:true,status:200,accountId:ACCOUNT,appearance:updated});
  assert.deepEqual(s.writes,[{path,body:{revision,widget:'heading',style,confirm:true}}]);
  assert.deepEqual(s.reads,['wp/v2/pages/12',path,path]);
  assert.deepEqual(s.guards,[{accountId:ACCOUNT,table:'changes',column:'id',account_id:ACCOUNT,site_url:siteUrl,
    content_kind:'pages',content_id:12,status:['applying','reconcile_required'],limit:1}]);
  assert.equal((await post()).code,'SITE_CONTENT_CHANGED');
  assert.deepEqual((await post(undo)).appearance,{...initial,revision:restored});
  assert.deepEqual(s.writes[1],{path,body:{revision:next,undo:true,confirm:true}});
  assert.equal((await post(undo)).code,'SITE_CONTENT_CHANGED');
  assert.equal((await post({...undo,revision:restored})).code,'SITE_NOTHING_TO_APPLY');
  assert.equal(s.writes.length,2);
});

test('a style is replaced in full and only explicit null removes the override, including on post text widgets',async()=>{
  for(const value of [null,{color:'#234abc'}]){
    const s=reset({document:{...page,type:'post'}});
    const result=await post({...edit,kind:'posts',widget:'intro',style:value});
    assert.deepEqual(result.appearance.values,{heading:initial.values.heading,...(value?{intro:value}:{})});
    assert.deepEqual(s.writes,[{path:'inrcy-site/v1/posts/12/appearance',body:{revision,widget:'intro',style:value,confirm:true}}]);
  }
  reset({remote:updated});assert.equal((await post({...edit,revision:next})).code,'SITE_NOTHING_TO_APPLY');
  reset({remote:{...initial,values:{}}});assert.equal((await post({...edit,style:null})).code,'SITE_NOTHING_TO_APPLY');
});

test('invalid styles, arbitrary CSS, scope injection, extra fields and mixed undo never reach WordPress',async()=>{
  const s=reset();
  for(const body of [{...undo,style:null},{...undo,widget:'intro'},...[
    {widget:'constructor'},{widget:'from/other/page'},{widget:'abc:title:0'},{widget:'a'.repeat(65)},{kind:'media'},
    {revision:'stale'},{scope:'site'},{css:'*{display:none}'},{gap:24},{undo:true},{style:undefined},{style:{}},{style:false},
    {style:{color:'#123456',unknown:true}},{style:{color:'#ffffff!important'}},{style:{background:'url(data:image/png;...)'}},
    {style:{align:'start'}},{style:{fontSize:'1rem'}},{style:{lineHeight:'130%'}},{style:{fontSize:11}},{style:{lineHeight:999}},
    {style:{color:'#777777',background:'#ffffff'}},
  ].map(patch=>({...edit,...patch}))])assert.equal((await post(body)).code,'SITE_INVALID_REQUEST',JSON.stringify(body));
  assert.equal((await post({...edit,confirm:false})).code,'SITE_PUBLISHED_CONFIRMATION_REQUIRED');
  assert.equal((await post(edit,{origin:'https://other.example'})).code,'SITE_ORIGIN_REJECTED');
  assert.equal(s.sessions.length,0);
});

test('widget appearance remains unavailable on stale credentials, unsupported widgets, lost permission or a pending write',async()=>{
  for(const [options,code] of [
    [{switchActor:2},'SITE_ACCOUNT_CHANGED'],[{switchAccount:2},'SITE_ACCOUNT_CHANGED'],[{replace:true},'SITE_CONNECTION_CHANGED'],
    [{publish:false},'SITE_PERMISSION_DENIED'],[{denied:true},'SITE_ACCESS_DENIED'],[{wrongPath:true},'SITE_ACCESS_DENIED'],
    [{pending:true},'SITE_RECONCILIATION_REQUIRED'],[{storageError:true},'SITE_STORAGE_UNAVAILABLE'],[{beforeStatus:404},'SITE_CONTENT_UNSUPPORTED'],
    ...[{status:'draft'},{inrcy_site:'1.0.0'},{inrcy_elementor:null},{title:field('PRIVATE_TEST')}].map(data=>[{document:{...page,...data}},'SITE_CONTENT_UNSUPPORTED']),
  ]){
    const s=reset(options);assert.equal((await post()).code,code,JSON.stringify(options));assert.deepEqual(s.writes,[]);
  }
  const s=reset();
  for(const widget of ['button','unknown'])assert.equal((await post({...edit,widget})).code,'SITE_CONTENT_UNSUPPORTED');
  s.abort=true;assert.equal((await post()).ok,false);assert.equal(s.writes.length,0);
  reset({switchAccount:3});const stale=await post();assert.equal(stale.code,'SITE_ACCOUNT_CHANGED');assert.equal(stale.appearance,undefined);
});

test('unsafe provider styles, unverified receipts, changed siblings and ambiguous undo never produce success',async()=>{
  for(const values of [[],{heading:null},{heading:{}},{heading:{color:'#123'}},{heading:{align:'right',raw:'PRIVATE_TEST'}},
    {PRIVATE_TEST:style},Object.fromEntries(Array.from({length:101},(_,i)=>['w'+i,style]))]){
    const s=reset({remote:{...initial,values}});
    assert.equal((await get()).code,'SITE_INVALID_RESPONSE');assert.equal((await post()).code,'SITE_INVALID_RESPONSE');assert.equal(s.writes.length,0);
  }
  for(const options of [{readbackLost:true},{readback:initial},{readback:{...updated,values:{heading:style}}},
    {writeStatus:500},{writeStatus:503},{receipt:{revision}},{receipt:{values:{...updated.values,heading:{...style,align:'left'}}}},
    {receipt:{canUndo:false}},{receipt:{values:{...updated.values,other:style}}}]){
    const s=reset(options);assert.equal((await post()).code,'SITE_RECONCILIATION_REQUIRED',JSON.stringify(options));assert.equal(s.writes.length,1);
  }
  for(const receipt of [{canUndo:true},{values:{}},{values:updated.values}]){
    const s=reset({remote:updated,receipt});assert.equal((await post(undo)).code,'SITE_RECONCILIATION_REQUIRED');assert.equal(s.writes.length,1);
  }
});

test('lost appearance response is recovered via GET and duplicate attempts cannot overwrite the new revision',async()=>{
  const s=reset({lostResponse:true});
  assert.equal((await post()).code,'SITE_RECONCILIATION_REQUIRED');
  assert.equal((await post()).code,'SITE_CONTENT_CHANGED');
  assert.deepEqual((await get()).appearance,updated);
  assert.equal(s.writes.length,1);
  reset();const replies=await Promise.all([post(),post()]);
  assert.equal(replies.filter(result=>result.ok).length,1);
  assert.equal(replies.find(result=>!result.ok)?.code,'SITE_CONTENT_CHANGED');
});
