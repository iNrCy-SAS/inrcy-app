/* Real Sites validator, quality repair, Gateway fallback and budgets. Only the
 * HTTP/accounting boundary and clock are simulated; no provider or DB calls. */
import assert from 'node:assert/strict';
import {existsSync,readFileSync,statSync} from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {compositionV2} from '../sites/composition-v2.fixture.mjs';
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'),BASE=process.env.INRCY_TEST_REPO??ROOT;
const req=createRequire(path.join(BASE,'package.json')),ts=req('typescript');
const IDS=['home','services','about','approach','faq','contact'];
const valid=()=>({title:'Marque exemple',tagline:'Du conseil pour préparer votre projet',design:'editorial',artDirection:{version:1,concept:'editorial',hero:'editorial',typography:'serif-sans',spacing:'airy',grid:'asymmetric',rhythm:'alternating',imageFrame:'arch',imagePosition:'center',detail:'line',sections:IDS.map(pageId=>({pageId,layouts:['statement','cards','split','inset']}))},palette:{background:'#ffffff',surface:'#f5f5f5',text:'#111111',accent:'#006050'},
 pages:IDS.map(id=>({id,title:'Conseil et présentation',sections:['hero','services','story','cta'].map(type=>({type,title:'Préparer votre projet',body:'Découvrez notre activité de conseil et précisez votre projet lors du contact.',items:[],cta:null}))})),
 seo:{pages:IDS.map(id=>({id,title:'Marque exemple et conseil',description:'Découvrez notre activité de conseil et prenez contact pour préciser votre projet.'}))}});
const field=value=>({value});
const STATE={questionnaire:{invalidFields:[],dnaContext:{},fields:{companyName:field('Marque exemple'),description:field('Notre activité de conseil permet de préparer votre projet.'),services:field(['Conseil']),audiences:field([]),serviceAreas:field([]),goal:field('present_business'),callToAction:field('contact'),language:field('fr'),tone:field('serious'),visualDirection:field('editorial'),pages:field(IDS)}}};
function runtime({http,guardFailure,direct=true}={}){
 let now=Date.parse('2026-12-10T01:20:28Z');const startedAt=now,requests=[],diagnostics=[],cache=new Map(),accounting={reserved:0,committed:0,rolledBack:0};
 class Clock extends Date{constructor(value){super(value===undefined?now:value);}static now(){return now;}}
 class SiteApiError extends Error{constructor(code,status=400){super(code);this.code=code;this.status=status;}}
 const overrides={
  'lib/sites/siteBrandIdentity.ts':{},'lib/sites/siteGenerationPipelineStore.ts':{},'lib/sites/access.ts':{SiteApiError},'lib/sites/creationAccess.ts':{},'lib/sites/siteCreationProject.ts':{},'lib/sites/siteGenerationExecution.ts':{},
  'lib/aiGatewayConfig.ts':{cleanAiGatewayEnv:v=>String(v||'').trim(),getAiGatewayCredential:()=> 'synthetic-only',normalizeAiGatewayBaseUrl:()=> 'https://gateway.invalid/v1',normalizeGatewayModelId:v=>String(v||'').trim()},
  'lib/aiGatewayAccountGuard.ts':{reserveAiGatewayAccountAttempt:async()=>{if(guardFailure)throw Object.assign(new Error('Guard unavailable'),{code:'ai_gateway_guard_unavailable'});accounting.reserved++;return{};},commitAiGatewayAccountAttempt:async()=>{accounting.committed++;},rollbackAiGatewayAccountAttempt:async()=>{accounting.rolledBack++;},recordAiGatewayAccountFailure:async()=>{}},
  'lib/aiGatewayOperationTelemetry.ts':{recordAiGatewayOperationCall(){}},
  'lib/observability/fetch.ts':{fetchWithRetry:async(url,options)=>{
    await options.onAttempt?.(0);const request={url,body:JSON.parse(options.body),timeoutMs:options.timeoutMs,deadlineAt:options.deadlineAt};requests.push(request);
    const plan=http?.(request,requests.length-1)??{durationMs:1000,value:valid()},available=Math.min(options.timeoutMs,options.deadlineAt-now);now+=Math.min(plan.durationMs,available);
    const error=plan.durationMs>available?Object.assign(new Error('Request timed out after '+available+' ms.'),{code:'fetch_timeout'}):plan.error;
    if(error){await options.onAttemptSettled?.({attempt:0,error,willRetry:false});throw error;}
    const response=plan.status>=400?Response.json({error:'Provider unavailable'},{status:plan.status}):Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(plan.value??valid())}]}],usage:{input_tokens:100,output_tokens:100,total_tokens:200}});
    await options.onAttemptSettled?.({attempt:0,response,willRetry:false});return response;
  }},
 };
 function load(relative){
  const key=relative.replaceAll('\\','/');if(key in overrides)return overrides[key];if(cache.has(key))return cache.get(key).exports;
  const file=existsSync(path.join(ROOT,key))?path.join(ROOT,key):path.join(BASE,key),compiled={exports:{}};cache.set(key,compiled);
  const code=ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
  const localRequire=id=>{
   if(id==='server-only')return{};if(!id.startsWith('@/')&&!id.startsWith('.'))return req(id);
   const next=id.startsWith('@/')?id.slice(2):path.join(path.dirname(key),id).replaceAll('\\','/');
   const found=[next,next+'.ts',next+'/index.ts'].find(p=>[ROOT,BASE].some(root=>existsSync(path.join(root,p))&&statSync(path.join(root,p)).isFile()));assert.ok(found,id);return load(found);
  };
  const quiet={info(){},warn(...args){diagnostics.push(args);},error(...args){diagnostics.push(args);}};
  new Function('module','exports','require','process','console','Date',code)(compiled,compiled.exports,localRequire,{env:direct?{OPENAI_API_KEY:'synthetic-direct-only'}:{}},quiet,Clock);return compiled.exports;
 }
 async function reviewed(){const generation=load('lib/sites/siteGeneration.ts'),quality=load('lib/sites/siteGenerationQuality.ts'),prompt=generation.siteGenerationPrompt(STATE);let calls=0;
  const result=await quality.generateReviewedSiteText({accountId:'synthetic-account',engine:'mistral',system:prompt.system,input:prompt.input,schema:generation.SITE_GENERATION_RESPONSE_SCHEMA,schemaName:'inrcy_site_preview_v3',validate:value=>generation.validateSiteGeneratedText(value,STATE),beforeCall:async()=>{calls++;}});return{result,calls};
 }
 return{load,requests,diagnostics,accounting,reviewed,elapsed:()=>now-startedAt,now:()=>now};
}
test('the production FAQ enum failure is repaired once on the selected engine before changing providers',async()=>{
 const invalid=valid();invalid.pages[4].sections[0].type='faq';
 const h=runtime({http:(_r,i)=>({durationMs:19000,value:i===0?invalid:valid()})}),{result,calls}=await h.reviewed();
 assert.deepEqual(result.pages.map(p=>p.id),IDS);assert.equal(calls,2);assert.equal(h.requests.length,2);assert.ok(h.requests.every(r=>r.body.model.startsWith('mistral/')));
 assert.match(h.requests[1].body.input[0].content[0].text,/Révision de sécurité éditoriale/);assert.equal(h.elapsed(),38000);
 assert.deepEqual(h.accounting,{reserved:2,committed:2,rolledBack:0});
});
test('a second invalid repair still uses the configured model fallback without weakening six-page validation',async()=>{
 const invalid=valid();invalid.pages[4].sections[0].type='accordion';
 const h=runtime({http:(_r,i)=>({durationMs:i<2?19000:65000,value:i<2?invalid:valid()})});const {result}=await h.reviewed();
 assert.equal(result.pages.length,6);assert.equal(h.requests.length,3);assert.ok(h.requests[0].body.model.startsWith('mistral/'));assert.ok(h.requests[1].body.model.startsWith('mistral/'));assert.ok(h.requests[2].body.model.startsWith('openai/'));assert.ok(h.requests[2].timeoutMs>30000);
});
test('a slow first provider leaves a useful long-form Gateway fallback inside the existing 240 second deadline',async()=>{
 const h=runtime({http:(_r,i)=>({durationMs:i===0?200000:65000,value:valid()})});await h.reviewed();
 assert.equal(h.requests.length,2);assert.equal(h.requests[0].timeoutMs,110000);assert.equal(h.requests[1].timeoutMs,70000);assert.equal(h.elapsed(),175000);assert.ok(h.elapsed()<240000);
});
test('fast provider failures retain a direct fallback long enough for the same six-page contract',async()=>{
 const h=runtime({http:(_r,i)=>i<2?{durationMs:1000,status:503}:{durationMs:90000,value:valid()}});await h.reviewed();
 assert.equal(h.requests.length,3);assert.equal(h.requests[2].url,'https://api.openai.com/v1/responses');assert.equal(h.requests[2].timeoutMs,110000);assert.equal(h.elapsed(),92000);
});
test('all provider timeouts stop before the original operation deadline and never start an unbounded repair',async()=>{
 const h=runtime({http:()=>({durationMs:500000})});await assert.rejects(h.reviewed(),e=>e.code==='SITE_AI_UNAVAILABLE');
 assert.deepEqual(h.requests.map(r=>r.timeoutMs),[110000,70000,55000]);assert.equal(h.elapsed(),235000);assert.equal(h.requests.length,3);assert.ok(h.requests.every(r=>r.deadlineAt===h.requests[0].deadlineAt));
});
for (const [feature, directTimeoutMs] of [
 ['agent.campaign', 28_000],
 ['mails.generate', 28_000],
 ['agent.publish', 45_000],
]) {
 test(`${feature} retains its own fallback timeouts and provider route`, async () => {
  const h = runtime({http: (_request, index) => index < 2
   ? {durationMs: 1000, status: 503}
   : {durationMs: 1000, value: {ok: true}}});
  const client = h.load('lib/aiGatewayClient.ts');
  await client.aiGenerateJSON({feature, engine: 'mistral', system: 'JSON only', input: 'Synthetic input', maxOutputTokens: 128});

  assert.deepEqual(h.requests.map(r => new URL(r.url).hostname), ['gateway.invalid', 'gateway.invalid', 'api.openai.com']);
  const [primary, gatewayFallback, directFallback] = h.requests;
  assert.match(primary.body.model, /^mistral\//);
  assert.match(gatewayFallback.body.model, /^openai\//);
  assert.equal(directFallback.body.model, gatewayFallback.body.model.slice('openai/'.length));
  assert.equal(gatewayFallback.timeoutMs, 30_000);
  assert.equal(directFallback.timeoutMs, directTimeoutMs);
 });
}
test('a short inherited deadline is never extended by Sites timings',async()=>{
 const h=runtime(),client=h.load('lib/aiGatewayClient.ts'),deadlineAt=h.now()+12000;
 await client.aiGenerateJSON({feature:'sites.generate',engine:'mistral',system:'JSON only',input:'Synthetic input',maxOutputTokens:128,deadlineAt});
 assert.ok(h.requests[0].timeoutMs<=7000);assert.equal(h.requests[0].deadlineAt,deadlineAt);
});
test('unavailable economic guards do not become schema repairs or provider fallbacks',async()=>{
 const h=runtime({guardFailure:true});await assert.rejects(h.reviewed(),e=>e.code==='SITE_AI_UNAVAILABLE');assert.equal(h.requests.length,0);assert.equal(h.accounting.reserved,0);
});
test('a permanently invalid enum is never normalized or staged as a valid site',async()=>{
 const invalid=valid();invalid.pages[4].sections[0].type='faq';const h=runtime({http:()=>({durationMs:1000,value:invalid})});
 await assert.rejects(h.reviewed(),e=>e.code==='SITE_AI_INVALID_RESPONSE');assert.ok(h.requests.length<=4);
});
test('the prompt distinguishes page IDs from the exact allowed section type enum',()=>{
 const h=runtime(),generation=h.load('lib/sites/siteGeneration.ts'),prompt=generation.siteGenerationPrompt(STATE);
 for(const type of generation.SITE_GENERATION_RESPONSE_SCHEMA.properties.pages.items.properties.sections.items.properties.type.enum)assert.ok(prompt.system.includes(type));
 assert.match(prompt.system,/Sur la page faq, utilise story/);
});
test('a duplicated V2 composition is repaired within the same bounded operation and economic guards',async()=>{
 const good=compositionV2(valid()),bad=structuredClone(good);bad.pages[1].sections[1].body=bad.pages[0].sections[1].body;
 const h=runtime({http:(_request,index)=>({durationMs:1000,value:index===0?bad:good})});const {result,calls}=await h.reviewed();
 assert.equal(result.artDirection.version,2);assert.equal(calls,2);assert.equal(h.requests.length,2);assert.equal(h.requests[0].deadlineAt,h.requests[1].deadlineAt);assert.deepEqual(h.accounting,{reserved:2,committed:2,rolledBack:0});
 assert.match(h.requests[1].body.input[0].content[0].text,/pas de page dupliquée ni de long paragraphe répété/u);
});
