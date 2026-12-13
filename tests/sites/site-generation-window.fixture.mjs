import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { installRedesignDatabase } from './redesign-pipeline-admission.fixture.mjs';
import { ADMIN, ROOT, sha, project } from './static-backend-fixture.mjs';
import { ACCOUNT, OTHER } from './import-ai.fixture.mjs';

export async function verifySiteUsageWindows(existingDatabase) {
 const db=await installRedesignDatabase(existingDatabase);
 const migration=name=>fs.readFileSync(path.join(ROOT,'supabase/migrations',name+'.sql'),'utf8');
 const call=(name,args,role='service_role')=>db.transaction(async tx=>{
  assert.match(name,/^(public|site_admin_pilot)\.[a-z_]+$/);
  assert.ok(['service_role','authenticated','anon'].includes(role));
  await tx.exec('SET LOCAL ROLE '+role);
  return (await tx.query('SELECT '+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') AS value',args)).rows[0].value;
 });
 const workspace=(name,args,role)=>call('public.inrcy_site_workspace_'+name,args,role);
 const choose=(account,action,path,revision)=>workspace('path',[account,account,action,path,revision]);
 const getEdits=account=>workspace('edit_window',[account,account]);
 const edits=(account,key,event='reserve',hash=sha(key))=>workspace('edit_operation',[account,account,key,hash,event]);
 const getWindow=account=>workspace('generation_window',[account,account]);
 const sourceProject=project(),serialized=JSON.stringify(sourceProject),sourceHash=sha(serialized);
 const journal=(account,operation,revision,preferences={})=>{
  const rpc=(name,args)=>call(account===ADMIN?'site_admin_pilot.'+name:'public.inrcy_pro_'+name,args);
  const worker=randomUUID(),draftKey=randomUUID(),dna=sha('business');
  const frozen=JSON.stringify({version:1,operation,accountId:account,dnaRevision:dna,preferences,instruction:'Test',
   sourceProjectHash:operation==='refine'?sourceHash:null,...(revision?{redesign:revision}:{})});
  const envelope={version:1,operation,draftKey,prepareKey:randomUUID(),publicationKey:randomUUID(),expectedDraftVersion:0,inputHash:sha(frozen),dnaRevision:dna,publicationExpectedVersion:null};
  let lease;
  const begin=async()=>{const r=await rpc('site_generation_journal_begin',[account,account,envelope,frozen,worker,300]);if(r.lease)lease=r.lease;return r;};
  const step=async(event,payload={})=>{const r=await rpc('site_generation_journal_step',[account,draftKey,worker,lease.fence,lease.version,event,payload]);lease=r.lease;return r;};
  return {begin,step,get lease(){return lease;},credit:()=>step('credit_observed',{state:'not_required',reference:'site-generation:'+lease.journalId+':'+lease.attempt,
    proofHash:sha('local-plan-proof'),reason:'site_plan_included'}),
   complete:()=>rpc('site_generation_journal_complete',[account,account,draftKey,envelope.inputHash,lease.version]),
   authorize:n=>rpc('site_base_revision_authorize',[account,account,lease.journalId,sourceProject.id,sourceHash,n]),
   included:()=>workspace('generation_included',[account,account,lease.journalId,lease.attempt])};
 };
 try {
  for(const name of ['20261212132531_site_premium_wordpress','20261212170000_site_professional_static_publications',
    '20261212193419_site_workspace_path'])await db.exec(migration(name));
  const grandfathered=randomUUID();
  await db.query('INSERT INTO public.inrcy_accounts VALUES($1)',[grandfathered]);await db.query('INSERT INTO auth.users VALUES($1)',[grandfathered]);
  await db.query("INSERT INTO public.inrcy_account_members VALUES($1,$1,'owner',true)",[grandfathered]);
  await db.query("INSERT INTO public.inrcy_account_subscriptions VALUES($1,$1,'Premium','standard','active',current_date-1,NULL)",[grandfathered]);
  await choose(grandfathered,'select','create',0);
  const legacy=journal(grandfathered,'generate');await legacy.begin();await legacy.step('external_started');await legacy.credit();await legacy.step('provider_started');
  await legacy.step('result_saved',{projectSerialized:serialized,projectHash:sourceHash});await legacy.complete();
  const legacyEdit=journal(grandfathered,'refine');await legacyEdit.begin();await legacyEdit.step('external_started');
  await db.exec(migration('20261212202830_site_generation_window'));
  assert.equal((await getWindow(grandfathered)).available,false);assert.equal((await getEdits(grandfathered)).remaining,50);
  assert.equal(await legacy.included(),false);assert.equal(await legacyEdit.included(),false);
  assert.equal((await workspace('photo_slot',[grandfathered,grandfathered,sourceProject.id,sourceHash,0,randomUUID(),sha('legacy')])).included,false);
  await legacyEdit.credit();await legacyEdit.step('known_failed',{errorCode:'SITE_AI_UNAVAILABLE'});
  assert.equal((await getEdits(grandfathered)).remaining,50);
  for(const role of ['anon','authenticated'])for(const name of ['generation_window','edit_window'])await assert.rejects(workspace(name,[ACCOUNT,ACCOUNT],role),/permission denied/);
  const permissions=(await db.query("SELECT proname,has_function_privilege('authenticated',oid,'EXECUTE') AS browser,has_function_privilege('anon',oid,'EXECUTE') AS visitor,has_function_privilege('service_role',oid,'EXECUTE') AS server FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname=ANY($1::text[])",
    [['inrcy_site_workspace_generation_window','inrcy_site_workspace_generation_included','inrcy_site_workspace_edit_window','inrcy_site_workspace_edit_operation','inrcy_site_workspace_photo_edit','inrcy_site_workspace_photo_slot']])).rows;
  assert.equal(permissions.length,6);assert.ok(permissions.every(row=>!row.browser&&!row.visitor&&row.server));
  assert.equal((await db.query("SELECT has_function_privilege('service_role','public.inrcy_site_record_edit(uuid,uuid,text,uuid,text,text)','EXECUTE') AS unsafe")).rows[0].unsafe,false);
  await assert.rejects(workspace('edit_window',[ACCOUNT,OTHER]),/SITE_ACCESS_DENIED/);
  for(const schema of ['site_admin_pilot','site_pro_creation','public']){
   const name=schema+'.'+(schema==='public'?'inrcy_pro_':'')+'site_base_import_claim(uuid,uuid,text,text,integer,boolean)';
   assert.equal((await db.query('SELECT to_regprocedure($1)::text AS proc',[name])).rows[0].proc,null);
  }
  for(const account of [ACCOUNT,ADMIN]){
   assert.equal((await choose(account,'select','create',0)).ok,true);
   assert.equal((await getWindow(account)).available,true);
   for(const pages of [['home','services','about','contact'],['home','services','service2','service3','area','contact'],['home','services','service2','service3','area','about','faq','contact']]){
    const format=journal(account,'generate',null,{pages});await format.begin();
    assert.equal((await getEdits(account)).remaining,10);assert.equal((await getEdits(account)).reserved,40);
    // The application consults the active Stripe subscription before external_started.
    // Its authoritative denial is a proven before-provider failure, with no plan debit.
    await format.step('known_failed',{errorCode:pages.length===4?'SITE_AI_UNAVAILABLE':'SITE_PAGE_OPTION_REQUIRED'});
    assert.equal((await getEdits(account)).remaining,50);assert.equal((await getEdits(account)).reserved,0);
   }
   const a=journal(account,'generate'),b=journal(account,'generate');
   const starts=await Promise.all([a.begin(),b.begin()]);assert.equal(starts.filter(r=>r.claimed).length,1);assert.equal(starts.filter(r=>r.blockedByOther).length,1);
   const failed=starts[0].claimed?a:b;
   assert.equal((await getEdits(account)).remaining,10);assert.equal((await getEdits(account)).reserved,40);
   assert.equal((await getWindow(account)).pending,true);
   await failed.step('known_failed',{errorCode:'SITE_AI_UNAVAILABLE'});
   assert.equal((await getEdits(account)).remaining,50);
   assert.equal((await getWindow(account)).available,true);
   const gen=journal(account,'generate');await gen.begin();assert.equal(await gen.included(),false);
   await gen.step('external_started');assert.equal(await gen.included(),true);
   await gen.credit();await gen.step('provider_started');
   await gen.step('result_saved',{projectSerialized:serialized,projectHash:sourceHash});
   const hold=await getWindow(account);assert.equal(hold.pending,false);assert.equal(hold.available,false);assert.ok(Date.parse(hold.nextEligibleAt)>Date.now());
   assert.equal((await gen.complete()).status,'completed');assert.equal((await gen.begin()).claimed,false);
   assert.deepEqual(await getWindow(account),hold);
   const slotKey=randomUUID(),slot=(idx,key,hash=sourceHash,brief=sha('hero'))=>workspace('photo_slot',[account,account,sourceProject.id,hash,idx,key,brief]);
   assert.deepEqual(await slot(0,slotKey),{included:true,journalId:gen.lease.journalId,slot:0});
   await slot(0,slotKey);await assert.rejects(slot(0,randomUUID()),/SITE_EDIT_WINDOW_CONFLICT/);
   await assert.rejects(slot(1,slotKey),/SITE_EDIT_WINDOW_CONFLICT/);await assert.rejects(slot(0,slotKey,sourceHash,sha('changed')),/SITE_EDIT_WINDOW_CONFLICT/);
   await assert.rejects(slot(10,randomUUID()),/SITE_INVALID_REQUEST/);assert.equal((await slot(2,randomUUID(),sha('noncanonical'))).included,false);
   const photoKey=randomUUID(),photo=(key,event)=>workspace('photo_edit',[account,account,key,sha('edit-photo'),event]);
   await assert.rejects(photo(slotKey,'reserve'),/SITE_EDIT_WINDOW_CONFLICT/);assert.equal((await photo(photoKey,'reserve')).claimed,true);await photo(photoKey,'complete');
   const rebuild=journal(account,'refine',{mode:'rebuild',pageCount:4,designIdentity:'dynamic'});
   await assert.rejects(rebuild.begin(),/SITE_GENERATION_WINDOW_ACTIVE/);
   const ext=journal(account,'refine',{mode:'extend',pageCount:6,designIdentity:'dynamic'});await ext.begin();await ext.authorize(6);
   await ext.step('external_started');assert.equal(await ext.included(),false);await ext.credit();await ext.step('known_failed',{errorCode:'SITE_AI_UNAVAILABLE'});
   const schema=account===ADMIN?'site_admin_pilot':'site_pro_creation';
   await db.query('UPDATE '+schema+'.site_account_bases SET allowed_pages=6 WHERE account_id=$1',[account]);
   const fakeExtension=journal(account,'refine',{mode:'extend',pageCount:6,designIdentity:'dynamic'});
   await fakeExtension.begin();await fakeExtension.authorize(6);
   await assert.rejects(fakeExtension.step('external_started'),/SITE_BASE_ALREADY_EXISTS/);
   await fakeExtension.step('known_failed',{errorCode:'SITE_BASE_ALREADY_EXISTS'});
   await db.query('UPDATE '+schema+'.site_account_bases SET allowed_pages=3 WHERE account_id=$1',[account]);
   const text=journal(account,'refine');await text.begin();await text.step('external_started');assert.equal(await text.included(),true);
   assert.equal((await getEdits(account)).reserved,1);await text.credit();await text.step('provider_started');
   await text.step('unknown',{errorCode:'SITE_AI_UNAVAILABLE'});assert.equal((await getEdits(account)).reserved,1);
   await assert.rejects(text.step('known_failed',{errorCode:'SITE_AI_UNAVAILABLE'}),/SITE_GENERATION_JOURNAL_CONFLICT/);
   await text.step('known_failed',{errorCode:'SITE_AI_INVALID_RESPONSE',definitiveFailure:true});
   assert.equal((await getEdits(account)).reserved,0);
   await choose(account,'reset',null,1);assert.deepEqual(await getWindow(account),hold);await choose(account,'select','connect',2);
   const key=randomUUID();assert.equal((await edits(account,key)).claimed,true);assert.equal((await edits(account,key)).claimed,false);
   assert.equal((await edits(account,key,'complete')).state,'completed');assert.equal((await edits(account,key,'complete')).state,'completed');
   await assert.rejects(edits(account,key,'release'),/SITE_EDIT_WINDOW_CONFLICT/);await assert.rejects(edits(account,key,'reserve',sha('other')),/SITE_EDIT_WINDOW_CONFLICT/);
   assert.equal((await getEdits(account)).remaining,8);
   const trial=await getEdits(account);
   for(let i=1;i<trial.remaining;i++){const k=randomUUID();await edits(account,k);await edits(account,k,'complete');}
   const last=await Promise.allSettled([edits(account,randomUUID()),edits(account,randomUUID())]);assert.equal(last.filter(r=>r.status==='fulfilled').length,1);
   assert.match(last.find(r=>r.status==='rejected').reason.message,/SITE_EDIT_WINDOW_EXHAUSTED/);
   await choose(account,'reset',null,3);assert.equal((await edits(account,key)).claimed,false);assert.equal((await getEdits(account)).remaining,0);
   if(account===ACCOUNT){
    await db.query("UPDATE public.inrcy_account_subscriptions SET status='cancelled' WHERE account_id=$1",[account]);
    await assert.rejects(getEdits(account),/SITE_ACCESS_DENIED/);
    await db.query("UPDATE public.inrcy_account_subscriptions SET status='active' WHERE account_id=$1",[account]);
    assert.equal((await getEdits(account)).remaining,0);assert.deepEqual(await getWindow(account),hold);
   }
   const future=(await db.query("SELECT public.inrcy_site_edit_window_at($1,(SELECT anchor_at+interval '720 hours' FROM public.inrcy_site_edit_cycles WHERE account_id=$1)) AS v",[account])).rows[0].v;
   assert.equal(future.remaining,future.limit);assert.equal(future.reserved,0);
   await db.query("UPDATE public.inrcy_site_generation_windows SET accepted_at='2026-03-15 12:00:00+00' WHERE account_id=$1",[account]);
   const at=async t=>(await db.query('SELECT public.inrcy_site_generation_window_at($1,$2::timestamptz) AS value',[account,t])).rows[0].value;
   assert.equal((await at('2026-04-14 11:59:59+00')).available,false);assert.equal((await at('2026-04-14 12:00:00+00')).available,true);
  }
  assert.equal((await getEdits(OTHER)).resetsAt,null);
  await choose(OTHER,'select','connect',0);
  const spendOne=async account=>{const key=randomUUID();await edits(account,key);await edits(account,key,'complete');};
  for(let n=0;n<11;n++)await spendOne(OTHER);
  await choose(OTHER,'reset',null,1);await choose(OTHER,'select','create',2);
  assert.equal((await getEdits(OTHER)).remaining,39);
  await assert.rejects(journal(OTHER,'generate').begin(),/SITE_GENERATION_CREDITS_INSUFFICIENT/);
  assert.equal((await getWindow(OTHER)).available,true);assert.equal((await getEdits(OTHER)).remaining,39);
  await choose(OTHER,'reset',null,3);await choose(OTHER,'select','connect',4);
  for(let n=11;n<50;n++)await spendOne(OTHER);
  await assert.rejects(edits(OTHER,randomUUID()),/SITE_EDIT_WINDOW_EXHAUSTED/);
  // Move the entire synthetic cycle to the previous period, including the
  // originating cycle of every operation. A replay never charges this refill.
  await db.query("UPDATE public.inrcy_site_edit_cycles SET anchor_at=anchor_at-interval '720 hours' WHERE account_id=$1",[OTHER]);
  await db.query("UPDATE public.inrcy_site_edit_operations SET cycle_start=cycle_start-interval '720 hours' WHERE account_id=$1",[OTHER]);
  assert.equal((await getEdits(OTHER)).remaining,50);
  for(let n=0;n<10;n++)await spendOne(OTHER);
  await choose(OTHER,'reset',null,5);await choose(OTHER,'select','create',6);
  const finalGlobal=journal(OTHER,'generate'),finalPhoto=randomUUID();
  const contenders=await Promise.allSettled([finalGlobal.begin(),workspace('photo_edit',[OTHER,OTHER,finalPhoto,sha('photo'),'reserve'])]);
  assert.equal(contenders.filter(r=>r.status==='fulfilled').length,1);
  let final=finalGlobal;
  if(contenders[0].status==='fulfilled') {
   assert.match(contenders[1].reason.message,/SITE_EDIT_WINDOW_EXHAUSTED/);
  }else{
   assert.match(contenders[0].reason.message,/SITE_GENERATION_CREDITS_INSUFFICIENT/);
   assert.equal((await getEdits(OTHER)).remaining,39);
   await workspace('photo_edit',[OTHER,OTHER,finalPhoto,sha('photo'),'release']);
   final=journal(OTHER,'generate');await final.begin();
  }
  assert.equal((await getEdits(OTHER)).remaining,0);assert.equal((await getEdits(OTHER)).reserved,40);
  await final.step('known_failed',{errorCode:'SITE_AI_UNAVAILABLE'});assert.equal((await getEdits(OTHER)).remaining,40);
 } finally {await db.close();}
}
