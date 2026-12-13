import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {installRedesignDatabase} from './redesign-pipeline-admission.fixture.mjs';
import {ACCOUNT} from './import-ai.fixture.mjs';
import {ADMIN, ROOT, sha} from './static-backend-fixture.mjs';
import {modules} from './page-selection.fixture.mjs';

const load=modules();
const {sitePipelinePlan,siteLongFormPlan}=load('lib/sites/siteGenerationPipelineContracts.ts');
const {planNewSitePages}=load('lib/sites/sitePagePlanning.ts');
test('nine editorial recipes admit only their ordered pages, enforce one global repair and preserve paid V1 checkpoints',async()=>{
  const db=await installRedesignDatabase();
  try{
    for(const name of ['20261212170002_site_generation_extension_checkpoint','20261212170003_site_generation_progress','20261212190000_site_editorial_page_checkpoints']){
      await db.exec(readFileSync(path.join(ROOT,'supabase/migrations',name+'.sql'),'utf8'));
    }
    const routines=()=>db.query("SELECT n.nspname,p.proname,p.oid,p.proowner,p.prosecdef,p.proconfig,p.proacl::text FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('site_admin_pilot','site_pro_creation') AND p.proname IN ('site_generation_pipeline_open','site_generation_pipeline_validate_plan') ORDER BY 1,2");
    const before=(await routines()).rows;
    await db.exec(readFileSync(path.join(ROOT,'supabase/migrations/20261212222400_site_concise_editorial_contract.sql'),'utf8'));
    await db.exec(readFileSync(path.join(ROOT,'supabase/migrations/20261212231537_site_light_editorial_contract.sql'),'utf8'));
    await db.exec(readFileSync(path.join(ROOT,'supabase/migrations/20261213103000_site_brief_editorial_contract.sql'),'utf8'));
    assert.equal(before.length,4);assert.deepEqual((await routines()).rows,before);
    for(const [ns,account] of [['site_admin_pilot',ADMIN],['site_pro_creation',ACCOUNT]]){
      const call=async(name,args)=>db.transaction(async tx=>{
        await tx.exec('SET LOCAL ROLE service_role');
        return (await tx.query('SELECT '+ns+'.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') AS value',args)).rows[0].value;
      });
      for(const size of [4,6,8]){
        const legacy=sitePipelinePlan(planNewSitePages(size).pageIds,'fresh',undefined,true);
        const plan=siteLongFormPlan(legacy);
        await call('site_generation_pipeline_validate_plan',[plan]);
        await call('site_generation_pipeline_validate_plan',[siteLongFormPlan(legacy,'concise-v2')]);
        await call('site_generation_pipeline_validate_plan',[siteLongFormPlan(legacy,'light-v3')]);
        await call('site_generation_pipeline_validate_plan',[siteLongFormPlan(legacy,'brief-v4')]);
        for(const value of [null,'concise-v3',false])await assert.rejects(call('site_generation_pipeline_validate_plan',[{...plan,copyEdition:value}]),/INVALID_REQUEST/);
        const malformed=structuredClone(plan);malformed.stages[1]=malformed.stages[2];
        await assert.rejects(call('site_generation_pipeline_validate_plan',[malformed]),/INVALID_REQUEST/);
        const inflated=structuredClone(plan);inflated.stages[1].maxOutputTokens++;
        await assert.rejects(call('site_generation_pipeline_validate_plan',[inflated]),/INVALID_REQUEST/);
      }
      const ids=planNewSitePages(4).pageIds, previous=sitePipelinePlan(ids,'fresh',undefined,true),plan=siteLongFormPlan(previous);
      const revision=sha('editorial profile'),worker=randomUUID(),key=randomUUID();
      const input=JSON.stringify({version:1,operation:'generate',accountId:account,dnaRevision:revision,preferences:{pages:ids},instruction:'',sourceProjectHash:null});
      const envelope={version:1,operation:'generate',draftKey:key,prepareKey:randomUUID(),publicationKey:randomUUID(),expectedDraftVersion:0,inputHash:sha(input),dnaRevision:revision,publicationExpectedVersion:null};
      const claimed=await call('site_generation_journal_begin',[account,account,envelope,input,worker,750]);
      let lease=claimed.lease;
      const parentStep=async(event,payload)=>{lease=(await call('site_generation_journal_step',[account,key,worker,lease.fence,lease.version,event,payload])).lease;};
      await parentStep('external_started',{});
      await parentStep('credit_observed',{state:account===ADMIN?'not_required':'reserved',reference:'site-generation:'+lease.journalId+':'+lease.attempt,proofHash:sha('fixture'),reason:account===ADMIN?'internal_admin':'allowed'});
      const identity=[account,account,lease.journalId,lease.attempt,worker,lease.fence,sha(input)];
      const serialize=p=>[JSON.stringify(p),sha(JSON.stringify(p))];
      const open=p=>call('site_generation_pipeline_open',[...identity,...serialize(p)]);
      const current=siteLongFormPlan(previous,'concise-v2');
      // Exercise a new run, then roll this fixture transaction back to the same pre-stage journal.
      for (const edition of ['concise-v2','light-v3','brief-v4']) await db.transaction(async tx=>{
        await tx.exec('SET LOCAL ROLE service_role; SAVEPOINT fresh_edition');
        const sql='SELECT '+ns+'.site_generation_pipeline_open($1,$2,$3,$4,$5,$6,$7,$8,$9) AS value';
        const openHere=async p=>(await tx.query(sql,[...identity,...serialize(p)])).rows[0].value;
        const pinned=siteLongFormPlan(previous,edition);
        const first=await openHere(pinned);
        if(edition==='concise-v2')assert.deepEqual(await openHere(siteLongFormPlan(previous,'light-v3')),first);
        assert.deepEqual(await openHere(siteLongFormPlan(previous,'brief-v4')),first);
        assert.equal(first.run.planHash,serialize(pinned)[1]);assert.equal(first.run.calls,0);assert.equal(first.stage,null);
        assert.deepEqual(await openHere(pinned),first);
        await assert.rejects(openHere(plan),/CONFLICT/);
        await tx.exec('ROLLBACK TO SAVEPOINT fresh_edition');
      });
      if(account===ADMIN){
        const v1=await open(previous);assert.deepEqual(await open(plan),v1);
        assert.deepEqual(await open(current),v1);
        assert.deepEqual(await open(siteLongFormPlan(previous,'brief-v4')),v1);
        assert.ok(Date.parse(v1.run.deadlineAt)-Date.parse(v1.run.startedAt)<=240000);
        continue;
      }
      const {run}=await open(plan);
      assert.equal((await open(current)).run.planHash,run.planHash);
      assert.equal((await open(siteLongFormPlan(previous,'brief-v4'))).run.planHash,run.planHash);
      const foreign=identity.slice();foreign[4]=randomUUID();
      await assert.rejects(call('site_generation_pipeline_open',[...foreign,...serialize(current)]),/CONFLICT|DENIED/);
      assert.equal(run.calls,0);assert.ok(Date.parse(run.deadlineAt)-Date.parse(run.startedAt)>650000);
      const stage=(name,event,args={})=>call('site_generation_pipeline_stage',[...identity,run.planHash,name,event,args]);
      const ctx=sha('context'),req=sha('request');
      const payload=s=>({contextHash:ctx,requestHash:req,model:s.model,outputTokens:s.maxOutputTokens,timeoutMs:1000,repair:false});
      const completed=o=>{const out=JSON.stringify(o);return {contextHash:ctx,requestHash:req,outputSerialized:out,outputHash:sha(out)};};
      await assert.rejects(stage('write_contact','begin',payload(plan.stages.at(-2))),/CONFLICT/);
      await stage('direction','begin',payload(plan.stages[0]));await stage('direction','complete',completed({pages:ids}));
      for(const s of plan.stages.slice(1,-1)){
        await stage(s.stage,'begin',payload(s));
        await assert.rejects(stage(s.stage,'complete',completed({pages:[{id:'foreign'}]})),/INVALID_REQUEST/);
        await stage(s.stage,'complete',completed({pages:[{id:s.stage.slice(6)}]}));
        const progress=await call('site_generation_progress',[account,account,key]);
        assert.equal(progress.includes('writing'),s.stage==='write_contact');
      }
    }
  }finally{await db.close();}
});
