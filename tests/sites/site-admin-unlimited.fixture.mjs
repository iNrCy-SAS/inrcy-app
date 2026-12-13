import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { installPhotoJobs } from './site-photo-jobs.fixture.mjs';
import { ADMIN, project, sha } from './static-backend-fixture.mjs';
import { ACCOUNT, OTHER } from './import-ai.fixture.mjs';

export async function verifySiteAdminExemption(existingDatabase) {
 const db=await installPhotoJobs(existingDatabase);
 const call=(name,args,role='service_role')=>db.transaction(async tx=>{
  assert.match(name,/^(public|site_admin_pilot)\.[a-z_]+$/);
  assert.ok(['service_role','anon','authenticated'].includes(role));
  await tx.exec('SET LOCAL ROLE '+role);
  return (await tx.query('select '+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') as result',args)).rows[0].result;
 });
 const workspace=(name,args,role)=>call('public.inrcy_site_workspace_'+name,args,role);
 const allowance=account=>workspace('edit_window',[account,account]);
 const window=account=>workspace('generation_window',[account,account]);
 const choose=(account,action,path,revision)=>workspace('path',[account,account,action,path,revision]);
 const photo=(account,slot=null,projectHash=sha('snapshot'))=>{
  const key=randomUUID(),args=[account,account,key,sha('photo '+key),'local-preview',projectHash,slot,'premium'];
  return {args,event:(event,unlimited=false,role)=>workspace(unlimited?'photo_job_unlimited':'photo_job',[...args,event],role)};
 };
 const finishPhoto=async(account,job)=>{
  const output=randomUUID();
  await db.query("insert into public.pro_media_library values($1,$2,'ai_media_generation_draft',false,'uploaded','image',$3,'inrcy-pro-media',$4,'{}')",
   [output,account,'ai-media:'+job,'users/'+account+'/ai-generated/image/2026/12/'+job+'.webp']);
  const row=(await db.query('select metadata,output_media_id from public.ai_media_generation_jobs where id=$1',[job])).rows[0];
  assert.equal(row.output_media_id,output);
  assert.equal(row.metadata.site_workspace,true);
  return row.metadata.site_credits;
 };
 const formats={4:['home','services','about','contact'],6:['home','services','service2','service3','area','contact'],8:['home','services','service2','service3','area','about','faq','contact']};
 const sample=project();
 const makeJournal=(account,count,source,kind=source?'rebuild':'generate')=>{
  const ids=formats[count],op=kind==='generate'?'generate':'refine',draftKey=randomUUID(),worker=randomUUID(),dna=sha('local');
  const frozen=JSON.stringify({version:1,operation:op,accountId:account,dnaRevision:dna,preferences:{pages:ids},instruction:'Local SQL test',sourceProjectHash:source,
   ...(kind==='rebuild'?{redesign:{mode:'rebuild',pageCount:count,designIdentity:'dynamic'}}:{})});
  const envelope={version:1,operation:op,draftKey,prepareKey:randomUUID(),publicationKey:randomUUID(),expectedDraftVersion:0,inputHash:sha(frozen),dnaRevision:dna,publicationExpectedVersion:null};
  const rpc=(name,args)=>call((account===ADMIN?'site_admin_pilot.':'public.inrcy_pro_')+name,args);
  let lease;
  const begin=async()=>{const r=await rpc('site_generation_journal_begin',[account,account,envelope,frozen,worker,300]);if(r.lease)lease=r.lease;return r;};
  const step=async(event,payload={})=>{const r=await rpc('site_generation_journal_step',[account,draftKey,worker,lease.fence,lease.version,event,payload]);lease=r.lease;};
  const complete=async()=>{
   if(kind==='rebuild')await rpc('site_base_revision_authorize',[account,account,lease.journalId,sample.id,source,count]);
   await step('external_started');
   assert.equal(await workspace('generation_included',[account,account,lease.journalId,lease.attempt]),true);
   await step('credit_observed',{state:'not_required',reference:'site-generation:'+lease.journalId+':'+lease.attempt,proofHash:sha('confirmed admission'),reason:'site_plan_included'});
   await step('provider_started');
   const data=JSON.stringify({...sample,pages:ids.map(id=>({...sample.pages[0],id,title:id+' '+kind}))});
   await step('result_saved',{projectSerialized:data,projectHash:sha(data)});
   const result=await rpc('site_generation_journal_complete',[account,account,draftKey,envelope.inputHash,lease.version]);
   assert.equal(result.status,'completed');
   assert.equal((await begin()).claimed,false);
   return sha(data);
  };
  return {begin,step,complete};
 };
 try {
  for(const account of [ADMIN,ACCOUNT]) await choose(account,'select','create',0);
  const legacy=photo(ADMIN),oldJob=await legacy.event('reserve');await legacy.event('dispatch');
  assert.equal((await allowance(ADMIN)).remaining,49);
  await db.exec(await readFile(new URL('../../supabase/migrations/20261212211042_site_verified_admin_unlimited.sql',import.meta.url),'utf8'));
  assert.equal(await finishPhoto(ADMIN,oldJob.jobId),1);
  const free=await allowance(ADMIN);
  assert.deepEqual(free,{accountId:ADMIN,limit:50,remaining:50,reserved:0,resetsAt:null,unlimited:true});
  const current=await window(ADMIN);
  assert.deepEqual(current,{accountId:ADMIN,available:true,pending:false,nextEligibleAt:null});
  let source=null;
  for(const count of [4,6,8]){
   const jobs=[makeJournal(ADMIN,count,source),makeJournal(ADMIN,count,source)];
   const begins=await Promise.all(jobs.map(job=>job.begin()));
   assert.equal(begins.filter(r=>r.claimed).length,1);assert.equal(begins.filter(r=>r.blockedByOther).length,1);
   assert.deepEqual(await window(ADMIN),{...current,available:false,pending:true});
   assert.deepEqual(await allowance(ADMIN),free);
   source=await jobs[begins.findIndex(r=>r.claimed)].complete();
   assert.deepEqual(await window(ADMIN),current);
  }
  const included=photo(ADMIN,29,source),includedJob=await included.event('reserve');
  assert.equal((await included.event('reserve')).jobId,includedJob.jobId);
  await assert.rejects(photo(ADMIN,29,source).event('reserve'),/SITE_EDIT_WINDOW_CONFLICT/);
  await included.event('dispatch');assert.equal(await finishPhoto(ADMIN,includedJob.jobId),0);
  const standalone=photo(ADMIN);
  for(const role of ['anon','authenticated']) await assert.rejects(standalone.event('reserve',true,role),/permission denied/);
  const img=await standalone.event('reserve',true);
  assert.equal((await standalone.event('reserve',true)).claimed,false);
  await standalone.event('dispatch',true);assert.equal(await finishPhoto(ADMIN,img.jobId),0);
  const native=makeJournal(ADMIN,8,source,'refine');
  await native.begin();await native.complete();assert.deepEqual(await allowance(ADMIN),free);
  await choose(ADMIN,'reset',null,1);await choose(ADMIN,'select','connect',2);
  for(let n=0;n<55;n++){
   const key=randomUUID(),args=[ADMIN,ADMIN,key,sha(key)];
   assert.equal((await workspace('edit_operation',[...args,'reserve'])).claimed,true);
   assert.equal((await workspace('edit_operation',[...args,'reserve'])).claimed,false);
   assert.equal((await workspace('edit_operation',[...args,'complete'])).state,'completed');
  }
  const receipts=(await db.query("select channel,count(*)::int as n,sum(cost)::int as cost from public.inrcy_site_edit_operations where account_id=$1 and state='completed' group by channel",[ADMIN])).rows;
  assert.deepEqual(Object.fromEntries(receipts.map(r=>[r.channel,[r.n,r.cost]])),{global:[3,0],native:[1,0],photo:[2,1],wordpress:[55,0]});
  assert.deepEqual(await allowance(ADMIN),free);
  await db.query("INSERT INTO public.profiles VALUES($1,'admin')",[ACCOUNT]);
  assert.equal((await allowance(ACCOUNT)).unlimited,false);
  await assert.rejects(photo(ACCOUNT).event('reserve',true),/SITE_ACCESS_DENIED/);
  const paid=photo(ACCOUNT),paidJob=await paid.event('reserve');
  await paid.event('dispatch');assert.equal(await finishPhoto(ACCOUNT,paidJob.jobId),1);
  const paidGlobal=makeJournal(ACCOUNT,4,null);await paidGlobal.begin();const paidHash=await paidGlobal.complete();
  assert.equal((await allowance(ACCOUNT)).remaining,9);assert.equal((await window(ACCOUNT)).available,false);
  await assert.rejects(makeJournal(ACCOUNT,4,paidHash).begin(),/SITE_GENERATION_WINDOW_ACTIVE/);
  await assert.rejects(workspace('edit_window',[ADMIN,OTHER]),/SITE_ADMIN_PILOT_SCOPE_DENIED/);
  await assert.rejects(workspace('edit_window',[ACCOUNT,ADMIN]),/SITE_ACCESS_DENIED/);
  await db.query("update public.inrcy_account_members set is_default=false where account_id=$1",[ADMIN]);
  await assert.rejects(allowance(ADMIN),/SITE_ADMIN_PILOT_SCOPE_DENIED/);
  await assert.rejects(photo(ADMIN).event('reserve',true),/SITE_ADMIN_PILOT_SCOPE_DENIED/);
 } finally {await db.close();}
}
