import assert from 'node:assert/strict';
import test from 'node:test';
import { ACCOUNT } from './page-selection.fixture.mjs';
import { assertAiJsonMatchesSchema, doc, items, rejected, suggest, valid } from './wordpress-widget-ai.fixture.mjs';

test('spacing AI groups static fragments, resolves a quoted title despite another click and never writes to WP',async()=>{
  const result=await suggest();
  assert.equal(result.status,200);
  assert.deepEqual(result.body,{ok:true,accountId:ACCOUNT,settingsRevision:'b'.repeat(64),...valid});
  assert.deepEqual(result.events,['reserve','complete']);
  assert.match(result.billing[0].key,/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/u);
  assert.match(result.billing[0].hash,/^[a-f0-9]{64}$/u);
  assert.deepEqual(result.paths,Array(2).fill('inrcy-site/v1/pages/12/spacing'));
  const keys=[['account_id',ACCOUNT],['site_url',new URL(doc.url).origin],['content_kind','pages'],['content_id',12]];
  assert.deepEqual(result.guards,[...keys,...keys]);
  assert.equal(result.calls.length,1);
  const [call]=result.calls;
  assert.equal(call.engine,'demo');assert.equal(call.accountId,ACCOUNT);
  assert.equal(call.feature,'sites.improve');assert.equal(call.budget.feature,call.feature);
  assert.equal(call.retries,0);assert.equal(call.responseSchema.strict,true);
  assert.match(call.system,/remonter le titre/u);
  assert.doesNotMatch(JSON.stringify(call),/confidentiel|Corps non communiqué|never-send|private profile|Autres travaux|atelier\.example/u);
  const input=JSON.parse(call.input);
  assert.deepEqual(input.target,{widget:'above',kind:'title',label:'Maçon à Saint-Saulve',quoted:true,selected:false,collision:false});
  assert.deepEqual(input.choices,[8,16,24,32,48,64]);
  const schema=call.responseSchema.schema;
  assert.doesNotThrow(()=>assertAiJsonMatchesSchema(valid,schema));
  assert.doesNotThrow(()=>assertAiJsonMatchesSchema({widget:null,gap:null},schema));
  for (const bad of [{...valid,css:'body{}'},{...valid,widget:'below'},{...valid,gap:12},{...valid,gap:0}]) {
    assert.throws(()=>assertAiJsonMatchesSchema(bad,schema));
  }
});

test('the actual split heading and lower icon-box in the overlap report target only the editable title',async()=>{
  const title=['Pourquoi choisir un Paysagiste de confiance','à Bruay-sur-l’Escaut','pour votre jardin ?'];
  const blocks=title.map((text,i)=>({text,key:'above:title:'+i})).concat({key:'below:title_text:0',text:'Une expertise complète en maçonnerie'});
  const instruction='le titre "'+title.join(' ')+'" passe au dessus du texte ! il faut le remonter';
  const result=await suggest({instruction,selected:null,collisions:['above']},{document:{elementor:{...doc.elementor,items:blocks}}});
  assert.deepEqual(result.body,{ok:true,accountId:ACCOUNT,settingsRevision:'b'.repeat(64),...valid});
  assert.equal(JSON.parse(result.calls[0].input).target.label,title.join(' '));
});

test('selection, unambiguous heading and a unique upper collision are allowed signals, including on posts',async()=>{
  const instruction='Corrige le chevauchement en ajoutant un espacement.';
  for(const [fields,widget] of [
    [{selected:'below',collisions:[]},'below'],
    [{selected:'below',collisions:['above']},'above'],
    [{selected:null,collisions:['above']},'above'],
    [{selected:'above',collisions:['side','above']},'above'],
    [{selected:null,collisions:[],instruction:'Ajoute une marge sous Maçon à Saint Saulve.'},'above'],
  ]){
    const output={widget,gap:32};
    const result=await suggest({instruction,kind:'posts',...fields},{document:{kind:'posts'},output});
    assert.deepEqual(result.body,{ok:true,accountId:ACCOUNT,settingsRevision:'b'.repeat(64),...output});
    assert.deepEqual(result.paths,Array(2).fill('inrcy-site/v1/posts/12/spacing'));
  }
});

test('unmatched references, ambiguous, unsupported and fabricated targets do not reserve credits',async()=>{
  const request={instruction:'Espacer les blocs',selected:null,collisions:[]};
  const duplicate={key:'some:title:0',text:'Maçon à Saint-Saulve'};
  for(const fields of [request,{...request,collisions:['unknown','link']},{...request,collisions:['side','above']},
    {...request,selected:'side',collisions:['above']},{...request,selected:'link'},{...request,selected:'invented'},
    {instruction:'Espace « Introuvable »'},{instruction:'Sépare « Autres travaux » et « Maçon à Saint-Saulve »'},
  ])rejected(await suggest(fields),'SITE_NOTHING_TO_APPLY');
  for(const extra of [duplicate,{key:'above:title:2',text:'{{dynamic}}'},{key:'above:editor:2',text:'mixed'}]){
    const document={elementor:{...doc.elementor,items:[...items,extra]}};
    rejected(await suggest({},{document}),'SITE_NOTHING_TO_APPLY');
  }
});

test('the request only accepts bounded selection and collision IDs, no markup or write parameters',async()=>{
  for(const fields of [{confirm:true},{gap:24},{widget:'above'},{css:'a{}'},{requestId:'bad'},{locale:'invalid'},{id:'12'},{kind:'book'},
    {id:-1},{revision:'bad'},{instruction:' [ELEMENTOR:other:title:0] marge'},{instruction:'<style>body{}</style>'},
    {instruction:'  '},{instruction:'a'.repeat(2001)},{selected:'above:title:0'},{selected:'__proto__'},
    {collisions:['a','a']},{collisions:['constructor']},{collisions:Array.from({length:13},(_,i)=>'id'+i)}]){
    const result=await suggest(fields);
    rejected(result,'SITE_INVALID_REQUEST');assert.equal(result.paths.length,0);
  }
});

test('a known spacing must change, explicit pixels are binding and a collision cannot decrease the gap',async()=>{
  const result=await suggest({collisions:['above']},{values:{above:16}});
  assert.deepEqual(JSON.parse(result.calls[0].input).choices,[24,32,48,64]);
  const fields={instruction:'Ajoute 24 px sous « Maçon à Saint-Saulve »'};
  assert.deepEqual(JSON.parse((await suggest(fields)).calls[0].input).choices,[24]);
  rejected(await suggest(fields,{values:{above:24}}),'SITE_NOTHING_TO_APPLY');
  rejected(await suggest({collisions:['above']},{values:{above:64}}),'SITE_NOTHING_TO_APPLY');
  rejected(await suggest({instruction:'Ajoute 12 pixels sous « Maçon à Saint-Saulve »'}),'SITE_NOTHING_TO_APPLY');
  rejected(await suggest(fields,{output:{...valid,gap:48}}),'SITE_NOTHING_TO_APPLY',['reserve','release']);
  rejected(await suggest({collisions:['above']},{values:{above:32}}),'SITE_NOTHING_TO_APPLY',['reserve','release']);
});

test('no account scope, capability, static projection, active companion or writable published page means no provider call',async()=>{
  for(const [options,code] of [
    [{denied:true},'SITE_ACCESS_DENIED'],[{limited:true},'RATE_LIMITED'],[{pending:true},'SITE_RECONCILIATION_REQUIRED'],
    [{storageError:{}},'SITE_STORAGE_UNAVAILABLE'],[{companionStatus:404},'SITE_CONTENT_UNSUPPORTED'],
    [{document:{permissions:{publish:false}}},'SITE_PERMISSION_DENIED'],[{document:{revision:'d'.repeat(64)}},'SITE_CONTENT_CHANGED'],
    [{values:Object.fromEntries(Array.from({length:100},(_,i)=>['id'+i,16]))},'SITE_CONTENT_UNSUPPORTED'],
  ])rejected(await suggest({},options),code);
  for(const document of [{redacted:true},{editor:{kind:'classic'}},{editableFields:[]},{status:'draft'},{url:null},
    {siteCompanion:null},{elementor:null},{content:{raw:null}},{content:{raw:'foo',rawTruncated:true}}]){
    rejected(await suggest({},{document}),'SITE_CONTENT_UNSUPPORTED');
  }
  rejected(await suggest({connectionVersion:2}),'SITE_CONNECTION_CHANGED');
});

test('empty, invalid, failed and cancelled model responses release reservations and never expose provider text',async()=>{
  const released=['reserve','release'];
  rejected(await suggest({},{output:{widget:null,gap:null}}),'SITE_NOTHING_TO_APPLY',released);
  for(const output of [null,[],{...valid,css:'private'},{...valid,widget:'side'},{...valid,gap:0},{...valid,gap:'24'},
    {widget:'above'},{widget:null,gap:24},{...valid,gap:17},{...valid,gap:null}]){
    rejected(await suggest({},{output}),'SITE_AI_INVALID_RESPONSE',released);
  }
  rejected(await suggest({},{providerFailure:true}),'SITE_AI_UNAVAILABLE',released);
  const aborted=await suggest({},{abort:true});
  assert.equal(aborted.body.ok,false);assert.deepEqual(aborted.events,released);
});

test('stale document, revoked publisher, changed account, connection, spacing or pending write after AI release the reservation',async()=>{
  for(const [options,code] of [
    [{switched:true},'SITE_ACCOUNT_CHANGED'],[{reconnected:true},'SITE_CONNECTION_CHANGED'],
    [{changed:{revision:'e'.repeat(64)}},'SITE_CONTENT_CHANGED'],[{changed:{permissions:{publish:false}}},'SITE_PERMISSION_DENIED'],
    [{changedSpacing:{revision:'a'.repeat(64)}},'SITE_CONTENT_CHANGED'],[{changedSpacing:{values:{above:24}}},'SITE_CONTENT_CHANGED'],
    [{latePending:true},'SITE_RECONCILIATION_REQUIRED'],
  ])rejected(await suggest({},options),code,['reserve','release']);
});

test('reservation conflicts and accounting failures never manufacture success or charge twice',async()=>{
  const duplicate=await suggest({},{duplicate:true});
  rejected(duplicate,'SITE_CHANGE_STATE_CONFLICT',['reserve']);
  rejected(await suggest({},{exhausted:true}),'SITE_AI_EDITS_EXHAUSTED',['reserve']);
  const changed=await suggest({instruction:'Corrige sous « Maçon à Saint-Saulve ».'},{duplicate:true});
  assert.equal(duplicate.billing[0].key,changed.billing[0].key);
  assert.notEqual(duplicate.billing[0].hash,changed.billing[0].hash);
  rejected(await suggest({},{accountingFailure:'complete'}),'SITE_STORAGE_UNAVAILABLE',['reserve','complete']);
  rejected(await suggest({},{accountingFailure:'release',providerFailure:true}),'SITE_STORAGE_UNAVAILABLE',['reserve','release']);
});
