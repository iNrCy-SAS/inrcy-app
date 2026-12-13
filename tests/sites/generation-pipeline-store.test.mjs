import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {modules, ACCOUNT} from './import-ai.fixture.mjs';
const hash=s=>createHash('sha256').update(s).digest('hex'),identity={accountId:ACCOUNT,actorId:ACCOUNT,journalId:'40000000-0000-4000-8000-000000000004',attempt:1,workerId:'50000000-0000-4000-8000-000000000005',fence:3,inputHash:'a'.repeat(64)};
function fixture(){const calls=[],start=Date.now();let envelope,fail=false;
 const load=modules({'./siteAdminDatabase':{siteAdminDatabase:{rpc(name,args){calls.push({name,args});return{abortSignal:async signal=>{assert.ok(signal instanceof AbortSignal);if(fail)return{error:{message:'SITE_GENERATION_PIPELINE_ACCESS_DENIED'},data:null};if(name.endsWith('_open'))envelope={run:{planHash:args.p_plan_hash,startedAt:new Date(start).toISOString(),deadlineAt:new Date(start+230000).toISOString(),calls:0,reservedOutputTokens:0,repairUsed:false},stage:null,dispatchAllowed:false};return{data:structuredClone(envelope),error:null};}};}}}});
 return{load,calls,get envelope(){return envelope;},fail(){fail=true;}};
}
test('real checkpoint store forwards exact journal attempt worker fence input and plan hashes through private RPCs only',async()=>{
 const f=fixture(),contracts=f.load('lib/sites/siteGenerationPipelineContracts.ts'),storeApi=f.load('lib/sites/siteGenerationPipelineStore.ts'),store=storeApi.createSitePipelineStore(identity),plan=contracts.sitePipelinePlan(['home','services','contact'],'fresh');
 await store.open(plan);await store.stage('direction','read');assert.equal(f.calls.length,2);assert.equal(f.calls[0].name,'site_generation_pipeline_open');assert.equal(f.calls[0].args.p_plan_serialized,JSON.stringify(plan));assert.equal(f.calls[0].args.p_plan_hash,hash(JSON.stringify(plan)));
 for(const call of f.calls){for(const [field,value]of Object.entries(identity)){const key={accountId:'account_id',actorId:'actor_id',journalId:'journal_id',workerId:'worker_id',inputHash:'input_hash'}[field]??field;assert.equal(call.args['p_'+key],value);}}
 assert.deepEqual(f.calls[1].args.p_payload,{});assert.equal(f.calls[1].args.p_event,'read');assert.equal(f.calls[1].args.p_stage,'direction');f.fail();await assert.rejects(store.stage('writing','read'),e=>e.code==='SITE_ACCESS_DENIED');
});
test('parser rejects altered outputs, malformed generations, budget drift and foreign plans, without exposing raw errors',async()=>{
 const f=fixture(),storeApi=f.load('lib/sites/siteGenerationPipelineStore.ts'),plan=f.load('lib/sites/siteGenerationPipelineContracts.ts').sitePipelinePlan(['home','services','contact'],'fresh');await storeApi.createSitePipelineStore(identity).open(plan);const pin=f.envelope.run.planHash;
 const serialized='{"ok":true}',good={...structuredClone(f.envelope),stage:{stage:'direction',generation:0,state:'completed',model:'anthropic/claude-sonnet-5.5',contextHash:'b'.repeat(64),requestHash:'c'.repeat(64),outputSerialized:serialized,outputHash:hash(serialized)}};assert.doesNotThrow(()=>storeApi.parseSitePipelineEnvelope(good,pin));
 for(const alter of [v=>v.run.calls=5,v=>v.run.reservedOutputTokens=54001,v=>v.run.deadlineAt=new Date(Date.parse(v.run.startedAt)+240001).toISOString(),v=>v.run.planHash='f'.repeat(64),v=>v.stage.generation='0',v=>v.stage.outputSerialized='{"ok":false}',v=>v.stage.state='unknown']){const bad=structuredClone(good);alter(bad);assert.throws(()=>storeApi.parseSitePipelineEnvelope(bad,pin),e=>e.code==='SITE_AI_PIPELINE_RECOVERY_REQUIRED');}
});
test('real parent execution reserves one functional quota for three stage calls and commits it once',async()=>{
 const counts={reserve:0,commit:0,external:0,provider:0,stage:0,complete:0},project={id:'accepted-fixture'},access={accountId:ACCOUNT,actorId:ACCOUNT};
 const receipt={state:'reserved',reference:'fixture',proofHash:'a'.repeat(64),reason:'allowed'},execution={identity:{journalId:identity.journalId,accountId:ACCOUNT,attempt:1},markExternal:async()=>{counts.external++;},markProvider:async()=>{counts.provider++;},bindCredit:async()=>{},stageResult:async p=>{assert.equal(p,project);counts.stage++;},complete:async()=>{counts.complete++;return{status:'completed',draft:{project},recovery:{dnaRevision:'b'.repeat(64)}};},fail:async()=>assert.fail('success never fails')};
 const load=modules({'@/lib/supabaseAdmin':{supabaseAdmin:{}},'./creationAccess':{requireSiteCreationAccess:async()=>access},'./siteGenerationJournal':{beginSiteGenerationJournal:async()=>({execution,snapshot:{},blockedByOther:false})},'./siteGenerationJournalCredits':{reserveSiteGenerationCredits:async()=>{counts.reserve++;return{receipt,errorResponse:null};},operateSiteGenerationCredits:async(_identity,event)=>{assert.equal(event,'commit');counts.commit++;return{...receipt,state:'committed'};}}});
 const result=await load('lib/sites/siteGenerationExecution.ts').runDurableSiteGeneration({request:new Request('https://app.example.test/api/sites/generate'),access,recovery:{},canonical:{},assertCurrent:async()=>{},build:async(beforeCall,scope)=>{assert.equal(scope,execution);await beforeCall();await beforeCall();await beforeCall();return project;}});assert.equal(result.project,project);assert.deepEqual(counts,{reserve:1,commit:1,external:1,provider:1,stage:1,complete:1});
});
test('long-form checkpoint store honors only the exact proposed or historical plan and enforces the corresponding physical limits',async()=>{
 const seed=fixture();
 const {sitePipelinePlan,siteLongFormPlan}=seed.load('lib/sites/siteGenerationPipelineContracts.ts');
 const old=sitePipelinePlan(['home','services','about','contact'],'fresh',undefined,true);
 const plan=siteLongFormPlan(old,'brief-v4'), oldPin=hash(JSON.stringify(old)), pin=hash(JSON.stringify(plan)),start=Date.now();
 const accepted=[pin,oldPin,...['light-v3','concise-v2',undefined].map(edition=>hash(JSON.stringify(siteLongFormPlan(old,edition))))];
 for(const returned of [...accepted,'e'.repeat(64)]){
   const calls=[],historical=returned===oldPin;
   const result={run:{planHash:returned,startedAt:new Date(start).toISOString(),deadlineAt:new Date(start+(historical?240000:660000)).toISOString(),
     calls:historical?3:7,reservedOutputTokens:historical?20000:47000,repairUsed:false},stage:null,dispatchAllowed:false};
   const load=modules({'./siteAdminDatabase':{siteAdminDatabase:{rpc:(_name,args)=>{calls.push(args);return {abortSignal:async()=>({data:result,error:null})};}}}});
   const storeApi=load('lib/sites/siteGenerationPipelineStore.ts'),store=storeApi.createSitePipelineStore(identity);
   if(!accepted.includes(returned)){await assert.rejects(store.open(plan,old),e=>e.code==='SITE_AI_PIPELINE_RECOVERY_REQUIRED');continue;}
   await store.open(plan,old);await store.stage(historical?'writing':'write_home','read');
   assert.equal(calls[0].p_plan_hash,pin);assert.equal(calls[1].p_plan_hash,returned);assert.equal(calls[1].p_stage,historical?'writing':'write_home');
   if(!historical){
     const bounds=()=>structuredClone(result);
     for(const corrupt of [e=>e.run.calls=12,e=>e.run.reservedOutputTokens=85001,e=>e.run.deadlineAt=new Date(start+660001).toISOString()]){
       const value=bounds();corrupt(value);assert.throws(()=>storeApi.parseSitePipelineEnvelope(value,pin,2));
     }
   }
 }
});
