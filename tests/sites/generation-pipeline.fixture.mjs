/* Real Sites validator, quality repair, Gateway fallback and budgets. Only the
 * HTTP/accounting boundary and clock are simulated; no provider or DB calls. */
import assert from 'node:assert/strict';
import {existsSync,readFileSync,statSync} from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {compositionV2} from './composition-v2.fixture.mjs';
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'),BASE=process.env.INRCY_TEST_REPO??ROOT;
const req=createRequire(path.join(BASE,'package.json')),ts=req('typescript');
const IDS=['home','services','about','approach','faq','contact'];
const valid=()=>({title:'Marque exemple',tagline:'Du conseil pour préparer votre projet',design:'editorial',artDirection:{version:1,concept:'editorial',hero:'editorial',typography:'serif-sans',spacing:'airy',grid:'asymmetric',rhythm:'alternating',imageFrame:'arch',imagePosition:'center',detail:'line',sections:IDS.map(pageId=>({pageId,layouts:['statement','cards','split','inset']}))},palette:{background:'#ffffff',surface:'#f5f5f5',text:'#111111',accent:'#006050'},
 pages:IDS.map(id=>({id,title:'Conseil et présentation',sections:['hero','services','story','cta'].map(type=>({type,title:'Préparer votre projet',body:'Découvrez notre activité de conseil et précisez votre projet lors du contact.',items:[],cta:null}))})),
 seo:{pages:IDS.map(id=>({id,title:'Marque exemple et conseil',description:'Découvrez notre activité de conseil et prenez contact pour préciser votre projet.'}))}});
const field=value=>({value});
const STATE={questionnaire:{invalidFields:[],dnaContext:{},fields:{companyName:field('Marque exemple'),description:field('Notre activité de conseil permet de préparer votre projet.'),services:field(['Conseil']),audiences:field([]),serviceAreas:field([]),goal:field('present_business'),callToAction:field('contact'),language:field('fr'),tone:field('serious'),visualDirection:field('editorial'),pages:field(IDS)}}};
function runtime({http,guardFailure,direct=true,overrides:more={}}={}){
 let now=Date.parse('2026-12-10T01:20:28Z');const startedAt=now,requests=[],diagnostics=[],cache=new Map(),accounting={reserved:0,committed:0,rolledBack:0};
 class Clock extends Date{constructor(value){super(value===undefined?now:value);}static now(){return now;}}
 class SiteApiError extends Error{constructor(code,status=400){super(code);this.code=code;this.status=status;}}
 const overrides={
  'lib/sites/siteBrandIdentity.ts':{},'lib/sites/siteGenerationPipelineStore.ts':{pipelineHash:value=>req('node:crypto').createHash('sha256').update(value).digest('hex')},'lib/sites/access.ts':{SiteApiError},'lib/sites/creationAccess.ts':{},'lib/sites/siteCreationProject.ts':{},'lib/sites/siteGenerationExecution.ts':{},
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
 Object.assign(overrides,more);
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

export {runtime, STATE, valid, compositionV2};
