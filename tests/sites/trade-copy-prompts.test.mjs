import assert from 'node:assert/strict';
import test from 'node:test';
import { ACCOUNT, modules } from './page-selection.fixture.mjs';

const core = modules();
const {siteTradeCopyV1} = core('lib/sites/siteTradeCopy.ts');
const {ACTIVITY_SECTOR_OPTIONS} = core('lib/activitySectors.ts');
const {SITE_CREATION_EDITORIAL_BRIEF} = core('lib/sites/siteEditorialReview.ts');
const {siteLongFormPlan,sitePipelinePlan} = core('lib/sites/siteGenerationPipelineContracts.ts');
const input = sector => JSON.stringify({tradeContext:{sector},instruction:'PROFILE_SENTINEL'});
const pages = ['home','services','service2','service3','area','about','faq','contact'];
const marker = 'ÉCRITURE MÉTIER v1.';

test('each sector gets a distinct editorial angle without promoting any user text into the system message',()=>{
  const writing = sector => siteTradeCopyV1('writing','home',4,input(sector));
  const briefs = ACTIVITY_SECTOR_OPTIONS.map(({label})=>writing(label));
  assert.equal(new Set(briefs).size,ACTIVITY_SECTOR_OPTIONS.length);
  assert.ok(briefs.every(text=>!text.includes('PROFILE_SENTINEL') && Buffer.byteLength(text)<1300));
  assert.match(writing('Métiers d’art / Artisanat spécialisé'),/prise en main ou de finition/);
  assert.match(writing('Architecture / Design intérieur'),/quel passage/);
  assert.equal(writing('Architecture / Design intérieur. PROFILE_SENTINEL'),writing(undefined));
  assert.equal(writing({sector:'PROFILE_SENTINEL'}),writing(undefined));
});

test('grouped offers, individual trades and supporting pages keep different purposes',()=>{
  const write = (id,count=8)=>siteTradeCopyV1('writing',id,count,input('BTP'));
  assert.equal(new Set(pages.map(id=>write(id))).size,pages.length);
  assert.match(write('services',4),/rassemble les offres/);
  assert.doesNotMatch(write('services',6),/rassemble les offres/);
  assert.match(write('service2'),/contrainte concrète/);
  assert.match(write('service3'),/ce que la personne veut pouvoir faire/);
  assert.match(write('faq'),/hésitations encore ouvertes/);
  assert.match(write('contact'),/précisions métier non sensibles/);
  assert.ok(pages.every(id=>write(id).includes('alreadyCovered') && write(id).includes('otherPages')));
});

// Use the real planner, cost checks, hashing and replay logic. Only the durable
// journal and the model transport are replaced with local fixtures.
function fixture(edition='brief-v4',editorialInput=input('BTP')) {
  const requests=[], rows=new Map();
  const load=modules({
    './siteAdminDatabase':{}, './access':{SiteApiError:class extends Error {}},
    '@/lib/aiGatewayPolicy':{createAiOperationBudget:()=>({})},
    '@/lib/aiGatewayClient':{aiGenerateJSON:async request=>{requests.push(request);return {accepted:true};}},
  });
  const {pipelineHash}=load('lib/sites/siteGenerationPipelineStore.ts');
  const {executeSitePipeline}=load('lib/sites/siteGenerationPipeline.ts');
  const plan=siteLongFormPlan(sitePipelinePlan(pages,'fresh',undefined,true),edition);
  const run={planHash:pipelineHash(JSON.stringify(plan)),startedAt:new Date().toISOString(),
    deadlineAt:new Date(Date.now()+660000).toISOString(),calls:0,reservedOutputTokens:0,repairUsed:false};
  const store={
    async open(){return {run};},
    async stage(stage,event,payload){
      if(event==='begin'){
        run.calls++;run.reservedOutputTokens+=payload.outputTokens;
        if(payload.repair)run.repairUsed=true;
        rows.set(stage,{stage,...payload,state:'started',generation:payload.repair?1:0});
      }else if(event==='complete')Object.assign(rows.get(stage),payload,{state:'completed'});
      else assert.equal(event,'read');
      return {run,stage:rows.get(stage)??null,dispatchAllowed:event==='begin'};
    },
  };
  const task=(stage,_outputs,_longForm,pageId)=>({
    stage,context:{stage,pageId},system:'Base',input:'{}',schema:{type:'object'},
    editorialInput,editorialContentGuidance:'Editorial',identityGuidance:'Identity',
    ...(pageId?{nativeBlockWriting:'Native',readingListWriting:'Lists'}:{}),
    validate(value,...flags){assert.equal(flags.at(-1),true);return value;},
  });
  const execute=()=>executeSitePipeline({accountId:ACCOUNT,plan,store,signal:new AbortController().signal,beforeCall:async()=>{},task});
  return {execute,requests,run,rows,plan,pipelineHash};
}

test('only new brief-v4 requests acquire the trade instructions, with the original calls, inputs and output limits',async()=>{
  const f=fixture();
  await f.execute();
  assert.equal(f.run.calls,pages.length+2);
  assert.deepEqual(f.requests.map(req=>[req.model,req.maxOutputTokens]),f.plan.stages.map(step=>[step.model,step.maxOutputTokens]));
  assert.ok(f.requests.every(req=>req.system.includes(marker)&&!req.system.includes('PROFILE_SENTINEL')&&req.input===input('BTP')));
  assert.ok(f.requests.slice(1,-1).every(req=>req.system.includes('IdentityNativeLists')));
  assert.match(f.requests.at(-1).system,/Relis les descriptions/);
  await f.execute();
  assert.equal(f.requests.length,pages.length+2);
  const prior=fixture('light-v3');
  await prior.execute();
  assert.ok(prior.requests.every(req=>!req.system.includes(marker)));
});

test('a brief near the input ceiling keeps the full source and the prior page instructions without an extra dispatch',async()=>{
  const source=JSON.stringify({description:'A'.repeat(94900)});
  const f=fixture('brief-v4',source);
  await f.execute();
  assert.equal(f.requests.length,pages.length+2);
  for (const request of f.requests.slice(1,-1)) {
    assert.equal(request.input,source);
    assert.ok(request.system.includes('IdentityNativeLists')&&!request.system.includes(marker));
  }
  await f.execute();
  assert.equal(f.requests.length,pages.length+2);
});

test('historical brief-v4 request fingerprints replay without a new dispatch and retain the prior prompt on repair',async()=>{
  const f=fixture();
  await f.execute();
  // Reconstruct the historical editorial-content and reading-lists requests
  // independently of the new prompt selector, including the SEO checkpoint.
  for (const step of f.plan.stages) {
    const stage=step.stage.startsWith('write_')?'writing':step.stage;
    const system='Base\n'+SITE_CREATION_EDITORIAL_BRIEF[stage]+'EditorialIdentity'+(stage==='writing'?'NativeLists':'');
    f.rows.get(step.stage).requestHash=f.pipelineHash(JSON.stringify({system,input:input('BTP'),schema:{type:'object'},model:step.model,maxOutputTokens:step.maxOutputTokens}));
  }
  const saved=structuredClone(f.rows);
  f.requests.length=0;
  await f.execute();
  assert.equal(f.requests.length,0);
  assert.deepEqual(f.rows,saved);
  Object.assign(f.rows.get('seo'),{state:'invalid',errorCode:'SITE_AI_INVALID_RESPONSE',outputSerialized:null,outputHash:null});
  await f.execute();
  assert.equal(f.requests.length,1);
  assert.ok(f.run.repairUsed);
  assert.match(f.requests[0].system,/Corrige uniquement cette étape/);
  assert.ok(!f.requests[0].system.includes(marker));
  await f.execute();
  assert.equal(f.requests.length,1);
});
