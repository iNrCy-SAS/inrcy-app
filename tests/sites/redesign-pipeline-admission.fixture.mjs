import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { database } from './professional-creation.fixture.mjs';
import { ACCOUNT, OTHER } from './import-ai.fixture.mjs';
import { ADMIN, ROOT, sha, project } from './static-backend-fixture.mjs';
import { modules } from './page-selection.fixture.mjs';

const load=modules(), {planNewSitePages}=load('lib/sites/sitePagePlanning.ts'), {sitePipelinePlan}=load('lib/sites/siteGenerationPipelineContracts.ts');
const migration=name=>fs.readFileSync(path.join(ROOT,'supabase/migrations',name+'.sql'),'utf8');
const fix='20261212170001_site_generation_redesign_pipeline';
const schemas=['site_admin_pilot','site_pro_creation'];
const catalog=db=>db.query("SELECT n.nspname,p.oid,p.proowner,p.proacl::text,p.prosecdef,p.proconfig FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('site_admin_pilot','site_pro_creation','public') AND p.proname IN ('site_generation_pipeline_open','inrcy_pro_site_generation_pipeline_open') ORDER BY 1,2");

export async function installRedesignDatabase(existingDatabase) {
    const {db}=await database(existingDatabase);
    await db.exec("CREATE TABLE public.profiles(user_id uuid PRIMARY KEY,role text); GRANT SELECT,UPDATE ON public.profiles TO service_role;");
    for (const name of ['20261209185947_site_admin_pilot_schema','20261211113730_site_admin_static_site_publications','20261211173739_site_admin_generation_pipeline_checkpoints','20261211232702_site_admin_generation_art_models','20261212163000_site_admin_account_base']) await db.exec(migration(name));
    await db.query('INSERT INTO auth.users VALUES($1)',[ADMIN]);await db.query('INSERT INTO public.inrcy_accounts VALUES($1)',[ADMIN]);
    await db.query("INSERT INTO public.profiles VALUES($1,'admin')",[ADMIN]);await db.query("INSERT INTO public.inrcy_account_members VALUES($1,$1,'owner',true)",[ADMIN]);
    const before=(await catalog(db)).rows;
    assert.equal(before.length,3);
    await db.exec(migration(fix));
    assert.deepEqual((await catalog(db)).rows,before);
    return db;
}

export async function verifyRedesignAdmission(existingDatabase) {
  const db=await installRedesignDatabase(existingDatabase);
  try {
    const sample=project(),serialized=JSON.stringify(sample),sourceHash=sha(serialized),dna=sha('organization-profile');
    for (const schema of schemas) {
      const pilot=schema===schemas[0], account=pilot?ADMIN:ACCOUNT;
      const api=async(name,args,role='service_role')=>db.transaction(async tx=>{
        assert.ok(['service_role','anon','authenticated'].includes(role));
        await tx.exec('SET LOCAL ROLE '+role);
        const qualified=pilot?schema+'.'+name:'public.inrcy_pro_'+name;
        return (await tx.query('SELECT '+qualified+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') AS value',args)).rows[0].value;
      });
      await db.query('INSERT INTO '+schema+".site_account_bases(account_id,source_kind,project_id,allowed_pages) VALUES($1,'existing',$2,3)",[account,sample.id]);
      await api('site_creation_draft_save',[account,account,randomUUID(),randomUUID(),0,serialized,sourceHash,null,randomUUID(),null]);
      for (const scenario of [
        {mode:'rebuild',count:8,identity:'dynamic',ok:true}, {mode:'extend',count:6,identity:'authentic',ok:true},
        {mode:'rebuild',count:4,identity:'luxury',ok:true},
        {noRevision:true}, {extra:{blockTarget:{pageId:'home',sectionIndex:0,part:'design'}}},
        {extra:{refinementMode:'text'}},{count:'8'},{identity:'unsupported'}, {mode:'unexpected'},
        {foreignKey:true},{withoutBase:true},{authorizedCount:4},{differentPages:true},{reordered:true}
      ]) {
        const {mode='rebuild',count=8,identity='dynamic'}=scenario;
        const revision={mode,pageCount:count,designIdentity:identity,...(scenario.foreignKey?{unexpected:true}:{})};
        const input=JSON.stringify({version:1,operation:'refine',accountId:account,dnaRevision:dna,preferences:{},instruction:'Mon projet',
          sourceProjectHash:sourceHash,...(!scenario.noRevision?{redesign:revision}:{}),...scenario.extra});
        const worker=randomUUID(),draftKey=randomUUID(),inputHash=sha(input);
        const envelope={version:1,operation:'refine',draftKey,prepareKey:randomUUID(),publicationKey:randomUUID(),expectedDraftVersion:0,inputHash,dnaRevision:dna,publicationExpectedVersion:null};
        const started=await api('site_generation_journal_begin',[account,account,envelope,input,worker,300]);
        let lease=started.lease;
        const step=async(event,payload={})=>{const response=await api('site_generation_journal_step',[account,draftKey,worker,lease.fence,lease.version,event,payload]);lease=response.lease;};
        if(!scenario.withoutBase)await api('site_base_revision_authorize',[account,account,lease.journalId,sample.id,sourceHash,scenario.authorizedCount??Number(count)]);
        await step('external_started');
        await step('credit_observed',{state:pilot?'not_required':'reserved',reference:'site-generation:'+lease.journalId+':'+lease.attempt,proofHash:sha('fixture-only'),reason:pilot?'internal_admin':'allowed'});
        const ids=[...planNewSitePages(scenario.differentPages?6:Number(count)).pageIds];
        const plan=sitePipelinePlan(ids,'fresh',undefined,mode==='rebuild');
        // A reordering still passes the SQL plan schema. Its frozen editorial recipe must reject it.
        if(scenario.reordered)[plan.pageIds[2],plan.pageIds[3]]=[plan.pageIds[3],plan.pageIds[2]];
        const raw=JSON.stringify(plan);
        const args=[account,account,lease.journalId,lease.attempt,worker,lease.fence,inputHash,raw,sha(raw)];
        const open=(role='service_role')=>api('site_generation_pipeline_open',args,role);
        if(scenario.ok){
          const admitted=await open();assert.equal(admitted.run.planHash,sha(raw));assert.equal(admitted.run.calls,0);assert.equal(admitted.dispatchAllowed,false);
          for(const role of ['anon','authenticated'])await assert.rejects(open(role),/permission denied/);
          await assert.rejects(api('site_generation_pipeline_open',[account,OTHER,...args.slice(2)]));
          // A finalized base no longer holds the admission pin. The exact immutable run remains replayable.
          await db.query('UPDATE '+schema+'.site_account_bases SET extension_journal=NULL,extension_pages=NULL WHERE account_id=$1',[account]);
          assert.deepEqual(await open(),admitted);
          assert.equal((await db.query('SELECT count(*)::int AS n FROM '+schema+'.site_generation_pipeline_runs WHERE journal_id=$1',[lease.journalId])).rows[0].n,1);
        }else {
          await assert.rejects(open(),/SITE_GENERATION_PIPELINE_CONFLICT/,JSON.stringify(scenario));
          assert.equal((await db.query('SELECT count(*)::int AS n FROM '+schema+'.site_generation_pipeline_runs WHERE journal_id=$1',[lease.journalId])).rows[0].n,0);
        }
        if(!pilot)await step('credit_observed',{state:'refunded',reference:'site-generation:'+lease.journalId+':'+lease.attempt,proofHash:sha('fixture-only-refund'),reason:'refunded'});
        await step('known_failed',{errorCode:'SITE_AI_UNAVAILABLE'});
      }
    }
  } finally { await db.close(); }
}
