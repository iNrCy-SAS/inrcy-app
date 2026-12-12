import test from 'node:test';
import assert from 'node:assert/strict';
import {database} from './professional-creation.fixture.mjs';

import {randomUUID} from 'node:crypto';
import {modules, ACCOUNT, OTHER} from './import-ai.fixture.mjs';
import {project as sampleProject, sha} from './static-backend-fixture.mjs';


const paidProject=account=>({...sampleProject(),id:'site-'+account});
test('two professional accounts use independent durable projects, three model checkpoints, quotas, recoveries and permanent base locks',async()=>{
 const {db,call}=await database();
 try{
  const quotas=[],providers=[],databaseNames=[];
  const storage={schema:name=>({rpc:()=>assert.fail('Professional RPC sent to '+name)}),rpc(name,args){databaseNames.push(name);return{abortSignal:async signal=>{signal.throwIfAborted();try{return{data:await call(name,args),error:null};}catch(error){return{data:null,error:{message:error.message}};}}};}};
  const receipt=(id,state)=>({state,reference:'site-generation:'+id.journalId+':'+id.attempt,proofHash:sha('quota-'+state),reason:'allowed'});
  const load=modules({'@/lib/supabaseAdmin':{supabaseAdmin:storage},
   './creationAccess':{requireSiteCreationAccess:async request=>({accountId:request.headers.get('account'),actorId:request.headers.get('actor')})},
   './siteGenerationJournalCredits':{reserveSiteGenerationCredits:async id=>{quotas.push([id.accountId,'reserve']);return{receipt:receipt(id,'reserved'),errorResponse:null};},
    siteGenerationCreditReference:id=>receipt(id,'reserved').reference,operateSiteGenerationCredits:async(id,cmd)=>{quotas.push([id.accountId,cmd]);return receipt(id,cmd==='commit'?'committed':'refunded');}},
   './preflightDrafts':{requireSiteDraftReadAccess:async()=>assert.fail('unexpected browser read')}});
  const journal=load('lib/sites/siteGenerationJournalContracts.ts'),run=load('lib/sites/siteGenerationExecution.ts').runDurableSiteGeneration;
  function intent(account){
   const canonical={operation:'generate',accountId:account,dnaRevision:sha('test-dna'),preferences:{},instruction:'',sourceProjectHash:null};
   const recovery={version:1,draftKey:randomUUID(),prepareKey:randomUUID(),publicationKey:randomUUID(),operation:'generate',expectedDraftVersion:0,inputHash:sha(journal.canonicalSiteGenerationInput(canonical)),dnaRevision:canonical.dnaRevision,publicationExpectedVersion:null};
   const access={accountId:account,actorId:account,canManageInfrastructure:false};
   return {canonical,recovery,access,request:new Request('https://example.test/api/sites/generate',{headers:{account,actor:account}}),assertCurrent:async()=>{},
    async build(beforeCall,execution){
     const result=paidProject(account),plan=load('lib/sites/siteGenerationPipelineContracts.ts').sitePipelinePlan(['home','services','contact'],'fresh');
     const store=load('lib/sites/siteGenerationPipelineStore.ts').createSitePipelineStore(execution.pipelineIdentity(),write=>execution.registerPipelineFinal(write));
     await store.open(plan);
     for(const entry of plan.stages){
      await beforeCall();
      const request={contextHash:sha(account+entry.stage),requestHash:sha(account+entry.model+entry.stage),model:entry.model,outputTokens:entry.maxOutputTokens,timeoutMs:entry.timeoutMs,repair:false};
      const next=await store.stage(entry.stage,'begin',request);assert.equal(next.dispatchAllowed,true);providers.push([account,entry.stage]);
      if(account===ACCOUNT&&entry.stage==='direction')await db.query("UPDATE public.inrcy_account_subscriptions SET status='canceled' WHERE account_id=$1",[ACCOUNT]);
      const outputSerialized=JSON.stringify({stage:entry.stage,ok:true}),complete={contextHash:request.contextHash,requestHash:request.requestHash,outputSerialized,outputHash:sha(outputSerialized)};
      if(entry.stage==='seo')store.deferFinal(entry.stage,complete);else await store.stage(entry.stage,'complete',complete);
      if(account===ACCOUNT&&entry.stage==='direction'){
       await assert.rejects(store.stage('writing','begin',{...request,contextHash:sha('next'),requestHash:sha('next-write')}),e=>e.code==='SITE_ACCESS_DENIED');
       await db.query("UPDATE public.inrcy_account_subscriptions SET status='active' WHERE account_id=$1",[ACCOUNT]);
      }
     }
     return result;
    }};
  }
  const a=intent(ACCOUNT),b=intent(OTHER);
  for(const input of [a,b]){const result=await run(input);assert.equal(result.persisted,true);assert.equal(result.project.id,paidProject(input.access.accountId).id);}
  assert.deepEqual(quotas,[[ACCOUNT,'reserve'],[ACCOUNT,'commit'],[OTHER,'reserve'],[OTHER,'commit']]);assert.equal(providers.length,6);
  assert.equal((await run(a)).project.id,paidProject(ACCOUNT).id);
  await assert.rejects(run(intent(ACCOUNT)),e=>e.code==='SITE_BASE_ALREADY_EXISTS'&&e.status===409);assert.equal(quotas.length,4);assert.equal(providers.length,6);
  const scope={p_account_id:ACCOUNT,p_actor_id:ACCOUNT},draft={...scope,p_draft_key:a.recovery.draftKey,p_prepare_key:null};
  assert.equal((await call('inrcy_pro_site_creation_draft_read',draft)).project.id,paidProject(ACCOUNT).id);
  assert.equal(await call('inrcy_pro_site_creation_draft_read',{...draft,p_account_id:OTHER,p_actor_id:OTHER}),null);
  await assert.rejects(call('inrcy_pro_site_creation_draft_read',{...draft,p_actor_id:OTHER}),/ACCESS_DENIED/);
  for(const role of ['anon','authenticated'])await assert.rejects(call('inrcy_pro_site_creation_draft_read',draft,role),/permission denied/);
  await assert.rejects(call('inrcy_pro_site_base_import_claim',{...scope,p_candidate_id:'import-'+'b'.repeat(32),p_pages:3,p_source_hash:sha('another source'),p_existing_only:false}),/SITE_BASE_ALREADY_EXISTS/);
  assert.ok(databaseNames.length>20&&databaseNames.every(n=>n.startsWith('inrcy_pro_site_')));
  await db.query("UPDATE public.inrcy_account_subscriptions SET status='canceled' WHERE account_id=$1",[ACCOUNT]);
  assert.equal(await call('inrcy_pro_site_creation_ready',scope),false);
  assert.equal(await call('inrcy_pro_site_creation_ready',{p_account_id:OTHER,p_actor_id:OTHER}),true);
  assert.equal((await call('inrcy_pro_site_creation_draft_read',draft)).project.id,paidProject(ACCOUNT).id);
 }finally{await db.close();}
});
