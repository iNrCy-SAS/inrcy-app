import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {installRedesignDatabase} from './redesign-pipeline-admission.fixture.mjs';
import {ACCOUNT,OTHER,ROOT} from './import-ai.fixture.mjs';
import {project,sha} from './static-backend-fixture.mjs';

export async function installPhotoJobs(existingDatabase) {
 const db=await installRedesignDatabase(existingDatabase);
 const migration=name=>fs.readFileSync(path.join(ROOT,'supabase/migrations',name+'.sql'),'utf8');
  for(const name of ['20261212132531_site_premium_wordpress','20261212170000_site_professional_static_publications',
    '20261212193419_site_workspace_path','20261212202830_site_generation_window']) await db.exec(migration(name));
  await db.exec(`create table public.ai_media_generation_jobs(id uuid primary key,account_id uuid,actor_auth_user_id uuid,request_key text,request_fingerprint text,
    media_kind text,surface text,edition text,monthly_limit int,quota_period_start date,quota_unit text,quota_amount int,purchased_quota_amount int,
    status text,reservation_expires_at timestamptz,output_media_id uuid,completed_at timestamptz,metadata jsonb,unique(account_id,request_key));
    create table public.pro_media_library(id uuid primary key,user_id uuid,source text,is_active boolean,upload_status text,media_type text,
    client_media_key text,bucket_name text,storage_path text,media_metadata jsonb);
    grant select on public.ai_media_generation_jobs to service_role;`);
  // Use the deployed legacy validation to check trigger ordering and provenance.
  const legacy=migration('20260922164725_ai_media_video_seconds_quota');
  await db.exec(legacy.slice(legacy.indexOf('create or replace function public.ai_media_complete_temporary_draft_quota()'),
    legacy.indexOf('comment on column public.ai_media_monthly_usage.rollover_cap',legacy.indexOf('create or replace function public.ai_media_complete_temporary_draft_quota()'))));
  // Supabase public-schema defaults grant these roles privileges on new objects.
  await db.exec(`ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon,authenticated,service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO service_role;`);
  await db.exec(migration('20261212204016_site_workspace_photo_jobs'));
 return db;
}

export async function verifyPhotoJobs(existingDatabase) {
 const db=await installPhotoJobs(existingDatabase);
 const call=async(name,args,role='service_role')=>db.transaction(async tx=>{
  assert.ok(['service_role','anon','authenticated'].includes(role));
  await tx.exec('SET LOCAL ROLE '+role);
  return (await tx.query('select public.inrcy_site_workspace_'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') as result',args)).rows[0].result;
 });
 try {
  const permissions=await db.query(`SELECT role, privilege,
    has_table_privilege(role,'public.inrcy_site_workspace_photo_jobs',privilege) AS allowed,
    has_function_privilege(role,'public.inrcy_site_workspace_photo_finish()','EXECUTE') AS direct_trigger
    FROM unnest(ARRAY['anon','authenticated','service_role']) AS roles(role)
    CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN']) AS privileges(privilege)`);
  for(const entry of permissions.rows){
    assert.equal(entry.allowed,entry.role==='service_role' && ['SELECT','INSERT','UPDATE'].includes(entry.privilege));
    assert.equal(entry.direct_trigger,false);
  }
  await call('path',[ACCOUNT,ACCOUNT,'select','create',0]);
  const key=randomUUID(), data=[ACCOUNT,ACCOUNT,key,'a'.repeat(64),'site-native','b'.repeat(64),null,'premium'];
  const edit=(event,params=data,role)=>call('photo_job',[...params,event],role);
  const balance=async()=>(await call('edit_window',[ACCOUNT,ACCOUNT])).remaining;
  assert.equal(await balance(),50);
  for(const role of ['anon','authenticated']) await assert.rejects(edit('reserve',data,role),/permission denied/);
  await assert.rejects(edit('reserve',[ACCOUNT,OTHER,...data.slice(2)]),/SITE_ACCESS_DENIED/);
  await assert.rejects(edit('reserve',[...data.slice(0,6),0,'premium']),/SITE_CREATION_SLOT_UNAVAILABLE/);
  assert.equal(await balance(),50);
  const first=await edit('reserve'),again=await edit('reserve');
  assert.equal(first.claimed,true);assert.equal(again.claimed,false);assert.equal(first.jobId,again.jobId);
  assert.equal(await balance(),49);
  await assert.rejects(edit('reserve',[...data.slice(0,3),'c'.repeat(64),...data.slice(4)]),/SITE_EDIT_WINDOW_CONFLICT/);
  assert.equal((await edit('dispatch')).claimed,true);assert.equal((await edit('dispatch')).claimed,false);
  assert.equal((await edit('release')).state,'dispatched');
  const media=randomUUID();
  await db.query("insert into public.pro_media_library values($1,$2,'ai_media_generation_draft',false,'uploaded','image',$3,'inrcy-pro-media',$4,'{}')",
    [media,ACCOUNT,'ai-media:'+first.jobId,'users/'+ACCOUNT+'/ai-generated/image/2026/12/'+first.jobId+'.webp']);
  assert.equal((await edit('reserve')).state,'completed');assert.equal(await balance(),49);
  const row=(await db.query('select * from public.ai_media_generation_jobs where id=$1',[first.jobId])).rows[0];
  assert.equal(row.output_media_id,media);assert.equal(row.status,'completed');assert.equal(row.metadata.site_credits,1);
  const other=[ACCOUNT,ACCOUNT,randomUUID(),...data.slice(3)];
  await edit('reserve',other);await edit('release',other);assert.equal(await balance(),49);

  const projectObject=project(),serialized=JSON.stringify(projectObject),projectHash=sha(serialized);
  const worker=randomUUID(),draftKey=randomUUID(),dna=sha('business');
  const frozen=JSON.stringify({version:1,operation:'generate',accountId:ACCOUNT,dnaRevision:dna,preferences:{},instruction:'Test',sourceProjectHash:null});
  const envelope={version:1,operation:'generate',draftKey,prepareKey:randomUUID(),publicationKey:randomUUID(),expectedDraftVersion:0,inputHash:sha(frozen),dnaRevision:dna,publicationExpectedVersion:null};
  const journal=async(name,args)=>(await db.query('select public.inrcy_pro_site_generation_journal_'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') as result',args)).rows[0].result;
  let {lease}=await journal('begin',[ACCOUNT,ACCOUNT,envelope,frozen,worker,300]);
  const step=async(event,payload={})=>{({lease}=await journal('step',[ACCOUNT,draftKey,worker,lease.fence,lease.version,event,payload]));};
  await step('external_started');await step('credit_observed',{state:'not_required',reference:'site-generation:'+lease.journalId+':'+lease.attempt,proofHash:sha('local-plan-proof'),reason:'site_plan_included'});
  await step('provider_started');await step('result_saved',{projectSerialized:serialized,projectHash});
  await journal('complete',[ACCOUNT,ACCOUNT,draftKey,envelope.inputHash,lease.version]);
  assert.equal(await balance(),9);
  const included=[ACCOUNT,ACCOUNT,randomUUID(),'c'.repeat(64),projectObject.id,projectHash,0,'premium'];
  const includedJob=await edit('reserve',included);
  assert.equal(includedJob.claimed,true);assert.equal(await balance(),9);
  const secondRequest=[...included];secondRequest[2]=randomUUID();await assert.rejects(edit('reserve',secondRequest),/SITE_EDIT_WINDOW_CONFLICT/);
  assert.equal((await edit('dispatch',included)).claimed,true);
  const includedImage=randomUUID();
  await db.query("insert into public.pro_media_library values($1,$2,'ai_media_generation_draft',false,'uploaded','image',$3,'inrcy-pro-media',$4,'{}')",
    [includedImage,ACCOUNT,'ai-media:'+includedJob.jobId,'users/'+ACCOUNT+'/ai-generated/image/2026/12/'+includedJob.jobId+'.webp']);
  assert.equal((await edit('reserve',included)).state,'completed');
  assert.equal(await balance(),9);
  assert.equal((await db.query('select metadata from public.ai_media_generation_jobs where id=$1',[includedJob.jobId])).rows[0].metadata.site_credits,0);
 } finally {await db.close();}
}
