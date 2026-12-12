import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { installRedesignDatabase } from './redesign-pipeline-admission.fixture.mjs';
import { ACCOUNT, OTHER } from './import-ai.fixture.mjs';
import { ADMIN, ROOT, sha, project } from './static-backend-fixture.mjs';
import { modules } from './page-selection.fixture.mjs';

const load = modules();
const { siteRevisionPages } = load('lib/sites/siteProjectRedesign.ts');
const { planNewSitePages } = load('lib/sites/sitePagePlanning.ts');
const { sitePipelinePlan } = load('lib/sites/siteGenerationPipelineContracts.ts');
const withPages = (source, ids) => ({...source, pages:ids.map(id => source.pages.find(page => page.id === id) ?? {...source.pages[0], id, title:id})});
const migration = fs.readFileSync(path.join(ROOT,'supabase/migrations/20261212170002_site_generation_extension_checkpoint.sql'),'utf8');

export async function verifyExtensionCheckpoint(existingDatabase) {
  const db = await installRedesignDatabase(existingDatabase);
  const catalog = () => db.query("SELECT p.oid,p.proowner,p.proacl::text,p.prosecdef,p.proconfig FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('site_admin_pilot','site_pro_creation','public') AND p.proname IN ('site_generation_pipeline_stage','inrcy_pro_site_generation_pipeline_stage') ORDER BY 1");
  try {
    const before = (await catalog()).rows;
    await db.exec(migration);
    await db.exec(migration);
    assert.equal(before.length,3);
    assert.deepEqual((await catalog()).rows,before);

    for (const [schema,account] of [['site_admin_pilot',ADMIN],['site_pro_creation',ACCOUNT],['site_pro_creation',OTHER]]) {
      const pilot = account === ADMIN, newAccount = account === OTHER;
      const rpc = (name, args, role='service_role') => db.transaction(async tx => {
        assert.ok(['service_role','anon','authenticated'].includes(role));
        await tx.exec('SET LOCAL ROLE '+role);
        const qualified = pilot ? schema+'.'+name : 'public.inrcy_pro_'+name;
        return (await tx.query('SELECT '+qualified+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') AS value',args)).rows[0].value;
      });
      let source = withPages(project(),pilot ? ['home','services','approach','contact'] : ['home','approach','services','contact']);
      const save = p => { const raw=JSON.stringify(p); return rpc('site_creation_draft_save',[account,account,randomUUID(),randomUUID(),0,raw,sha(raw),null,randomUUID(),null]); };
      if (!newAccount) {
        await db.query("INSERT INTO "+schema+".site_account_bases(account_id,source_kind,project_id,allowed_pages) VALUES($1,'existing',$2,4)",[account,source.id]);
        await save(source);
        // Another immutable snapshot shares account, project ID and page count. Only the canonical hash selects the source.
        await save(withPages(source,['home','services','area','contact']));
      }
      for (const [mode,count] of newAccount ? [['generate',4]] : [['extend',6],['extend',8],['rebuild',8]]) {
        const operation = newAccount ? 'generate' : 'refine';
        const redesign={mode,pageCount:count,designIdentity:'authentic'};
        const recipe=planNewSitePages(count).pageIds, expectedIds=newAccount ? recipe : siteRevisionPages(source,redesign);
        if (mode === 'extend') { assert.ok(expectedIds.includes('approach')); assert.notDeepEqual(expectedIds,recipe); }
        const plan=sitePipelinePlan(recipe,'fresh',undefined,mode==='rebuild'), planRaw=JSON.stringify(plan), planHash=sha(planRaw);
        const worker=randomUUID(), draftKey=randomUUID(), dna=sha('local-DNA'), sourceHash=sha(JSON.stringify(source));
        const input=JSON.stringify({version:1,operation,accountId:account,dnaRevision:dna,preferences:{},instruction:'Adapter le site',sourceProjectHash:newAccount ? null : sourceHash,...(!newAccount ? {redesign} : {})});
        const recovery={version:1,operation,draftKey,prepareKey:randomUUID(),publicationKey:randomUUID(),expectedDraftVersion:0,inputHash:sha(input),dnaRevision:dna,publicationExpectedVersion:null};
        const admission=await rpc('site_generation_journal_begin',[account,account,recovery,input,worker,300]);
        let lease=admission.lease;
        const context=[account,account,lease.journalId,lease.attempt,worker,lease.fence,sha(input)];
        const step=async(event,payload={})=>{
          const current=(await db.query('SELECT version FROM '+schema+'.site_generation_journals WHERE id=$1',[lease.journalId])).rows[0];
          lease=(await rpc('site_generation_journal_step',[account,draftKey,worker,lease.fence,current.version,event,payload])).lease;
        };
        const credit=state=>({state,reference:'site-generation:'+lease.journalId+':'+lease.attempt,proofHash:sha('fixture-'+state),reason:pilot?'internal_admin':'allowed'});
        if(!newAccount)await rpc('site_base_revision_authorize',[account,account,lease.journalId,source.id,sourceHash,count]);
        await step('external_started'); await step('credit_observed',credit(pilot?'not_required':'reserved'));
        const opened=await rpc('site_generation_pipeline_open',[...context,planRaw,planHash]);
        assert.equal(opened.run.planHash,planHash); await step('provider_started');
        let finalCheckpoint;
        for(const entry of plan.stages) {
          const name=entry.stage, request={contextHash:sha(name+sourceHash),requestHash:sha(name+planHash),model:entry.model,outputTokens:entry.maxOutputTokens,timeoutMs:1000,repair:false};
          const stage=(event,payload)=>rpc('site_generation_pipeline_stage',[...context,planHash,name,event,payload]);
          assert.equal((await stage('begin',request)).dispatchAllowed,true);
          const outputSerialized=JSON.stringify({stage:name,approved:true});
          const output={contextHash:request.contextHash,requestHash:request.requestHash,outputSerialized,outputHash:sha(outputSerialized)};
          if(name!=='seo') { await stage('complete',output); continue; }
          const payload=projectValue=>{
            const projectSerialized=JSON.stringify(projectValue);
            return {...output,projectSerialized,projectHash:sha(projectSerialized)};
          };
          const finalProject=withPages(source,expectedIds);
          const wrongPaths=mode==='extend' ? recipe : recipe.map(id=>id==='about'?'approach':id);
          const reversed=[...expectedIds]; [reversed[1],reversed[2]]=[reversed[2],reversed[1]];
          for (const wrong of [withPages(source,wrongPaths),withPages(source,reversed),{...finalProject,publicationAllowed:true}]) {
            await assert.rejects(stage('complete',payload(wrong)),/SITE_GENERATION_PIPELINE_INVALID_REQUEST/);
          }
          if(mode==='extend')await assert.rejects(stage('complete',payload({...finalProject,id:'other-project'})),/SITE_GENERATION_PIPELINE_CONFLICT/);
          finalCheckpoint=payload(finalProject);
          if (mode==='extend' && count===6) {
            // Removing the authorized source leaves a newer snapshot with the same project ID.
            // The professional fixture also has the exact bytes under a different account.
            await assert.rejects(db.transaction(async tx=>{
              if (!pilot) {
                await tx.query("INSERT INTO site_pro_creation.site_account_bases(account_id,source_kind,project_id,allowed_pages) VALUES($1,'existing',$2,4)",[OTHER,source.id]);
                await tx.query('SELECT public.inrcy_pro_site_creation_draft_save($1,$1,$2,$3,0,$4,$5,NULL,$6,NULL)',[OTHER,randomUUID(),randomUUID(),JSON.stringify(source),sourceHash,randomUUID()]);
              }
              await tx.query('DELETE FROM '+schema+'.site_creation_drafts WHERE account_id=$1 AND project_hash=$2',[account,sourceHash]);
              await tx.exec('SET LOCAL ROLE service_role');
              const qualified=pilot?'site_admin_pilot.site_generation_pipeline_stage':'public.inrcy_pro_site_generation_pipeline_stage';
              await tx.query('SELECT '+qualified+'($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',[...context,planHash,name,'complete',finalCheckpoint]);
            }),/SITE_GENERATION_PIPELINE_CONFLICT/);
          }
          await assert.rejects(stage('complete',{...finalCheckpoint,projectHash:sha('wrong serialized bytes')}),/SITE_GENERATION_PIPELINE_INVALID_REQUEST/);
          const wrongFence=[...context]; wrongFence[5]++;
          await assert.rejects(rpc('site_generation_pipeline_stage',[...wrongFence,planHash,name,'complete',finalCheckpoint]),/SITE_GENERATION_PIPELINE_CONFLICT/);
          const wrongActor=[...context]; wrongActor[1]=newAccount ? ACCOUNT : OTHER;
          await assert.rejects(rpc('site_generation_pipeline_stage',[...wrongActor,planHash,name,'complete',finalCheckpoint]));
          for(const role of ['anon','authenticated'])await assert.rejects(rpc('site_generation_pipeline_stage',[...context,planHash,name,'complete',finalCheckpoint],role),/permission denied/);
          assert.equal((await stage('read',{})).stage.state,'started');
          assert.equal((await stage('complete',finalCheckpoint)).stage.state,'completed');
          source=finalProject;
        }
        const base=(await db.query('SELECT allowed_pages,extension_journal FROM '+schema+'.site_account_bases WHERE account_id=$1',[account])).rows[0];
        assert.deepEqual(base,{allowed_pages:count,extension_journal:null});
        const replay=()=>rpc('site_generation_pipeline_stage',[...context,planHash,'seo','complete',finalCheckpoint]);
        assert.equal((await replay()).run.calls,3);
        const changedRaw=JSON.stringify({...source,title:'Unrelated replay'});
        await assert.rejects(rpc('site_generation_pipeline_stage',[...context,planHash,'seo','complete',{...finalCheckpoint,projectSerialized:changedRaw,projectHash:sha(changedRaw)}]),/SITE_GENERATION_PIPELINE_CONFLICT/);
        if(!pilot)await step('credit_observed',credit('committed'));
        const parent=(await db.query('SELECT result_hash,version FROM '+schema+'.site_generation_journals WHERE id=$1',[lease.journalId])).rows[0];
        assert.equal(parent.result_hash,finalCheckpoint.projectHash);
        await rpc('site_generation_journal_complete',[account,account,draftKey,sha(input),parent.version]);
        assert.equal((await replay()).stage.state,'completed');
      }
    }
  }finally{await db.close();}
}
