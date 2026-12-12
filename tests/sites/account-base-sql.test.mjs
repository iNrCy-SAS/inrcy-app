import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { ADMIN, OTHER, ROOT, BASE, project, sha } from './static-backend-fixture.mjs';
const require=createRequire(path.join(BASE,'package.json')),{PGlite}=require('@electric-sql/pglite');
const migration=name=>fs.readFileSync(path.join(ROOT,'supabase/migrations',name+'.sql'),'utf8');
const install=db=>db.exec(migration('20261212163000_site_admin_account_base'));
async function setup(){
 const db=new PGlite();
 await db.exec(`CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
  CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid PRIMARY KEY); CREATE TABLE public.inrcy_accounts(id uuid PRIMARY KEY);
  CREATE TABLE public.inrcy_account_members(account_id uuid,auth_user_id uuid,role text,is_default boolean);
  CREATE TABLE public.profiles(user_id uuid PRIMARY KEY,role text);CREATE TABLE public.subscriptions(user_id uuid PRIMARY KEY,plan text,status text,start_date date,end_date date);
  CREATE TABLE public.inrcy_account_subscriptions(account_id uuid,auth_user_id uuid,plan text,status text,start_date date,end_date date);
  GRANT USAGE ON SCHEMA public,auth TO service_role,anon,authenticated;
  GRANT SELECT,UPDATE ON public.inrcy_accounts,public.inrcy_account_members,public.profiles,public.subscriptions,public.inrcy_account_subscriptions TO service_role;`);
 await db.exec(migration('20261209185947_site_admin_pilot_schema'));await db.exec(migration('20261211113730_site_admin_static_site_publications'));
 await db.query('INSERT INTO auth.users VALUES($1)',[ADMIN]);await db.query('INSERT INTO public.inrcy_accounts VALUES($1)',[ADMIN]);
 await db.query("INSERT INTO public.profiles VALUES($1,'admin')",[ADMIN]);await db.query("INSERT INTO public.inrcy_account_members VALUES($1,$1,'owner',true)",[ADMIN]);
 const call=(name,...args)=>db.transaction(async tx=>{await tx.exec('SET LOCAL ROLE service_role');
  return (await tx.query('SELECT site_admin_pilot.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') AS value',args)).rows[0].value;});
 const save=(value,dk=randomUUID())=>{const json=JSON.stringify(value);return call('site_creation_draft_save',ADMIN,ADMIN,dk,randomUUID(),0,json,sha(json),null,randomUUID(),null);};
 const begin=async(operation='generate',sourceHash=null)=>{
  const dna=sha('example'),input=JSON.stringify({version:1,operation,accountId:ADMIN,dnaRevision:dna,preferences:{},instruction:'',sourceProjectHash:sourceHash});
  const recovery={version:1,operation,draftKey:randomUUID(),prepareKey:randomUUID(),publicationKey:randomUUID(),expectedDraftVersion:0,inputHash:sha(input),dnaRevision:dna,publicationExpectedVersion:null};
  const worker=randomUUID(),journal=await call('site_generation_journal_begin',ADMIN,ADMIN,recovery,input,worker,300);let lease=journal.lease;
  const step=async(event,payload={})=>{const next=await call('site_generation_journal_step',ADMIN,recovery.draftKey,worker,lease.fence,lease.version,event,payload);lease=next.lease;};
  return {id:lease.journalId,recovery,step,async stage(value){await step('credit_observed',{state:'not_required',reference:'site-generation:'+lease.journalId+':'+lease.attempt,proofHash:sha('fixture-credit'),reason:'internal_admin'});await step('provider_started');
   const json=JSON.stringify(value);await step('result_saved',{projectSerialized:json,projectHash:sha(json)});
   return call('site_generation_journal_complete',ADMIN,ADMIN,recovery.draftKey,recovery.inputHash,lease.version);}};
 };
 return {db,call,save,begin};
}
const refused=promise=>assert.rejects(promise,/SITE_BASE_ALREADY_EXISTS/u);
test('one generation before credits, same-site revisions and source-bound extensions survive recovery and deletion',async()=>{
 const {db,call,save,begin}=await setup();
 try{
  await install(db);const first=await begin();await first.step('external_started');
  await refused(call('site_base_import_claim',ADMIN,ADMIN,sha('other'), 'import-'+'b'.repeat(32),3,false));
  const p={...project(),id:randomUUID()};await first.stage(p);
  const second=await begin();await refused(second.step('external_started'));
  const untouched=(await db.query('SELECT external_started_at,provider_started_at,credit_state FROM site_admin_pilot.site_generation_journals WHERE id=$1',[second.id])).rows[0];
  assert.deepEqual(untouched,{external_started_at:null,provider_started_at:null,credit_state:'not_started'});
  await second.step('known_failed',{errorCode:'SITE_BASE_ALREADY_EXISTS'});
  await refused(save({...p,id:randomUUID()}));await refused(save({...p,pages:[...p.pages,...p.pages]}));
  const hash=sha(JSON.stringify(p)),revision=await begin('refine',hash);
  await refused(call('site_base_revision_authorize',ADMIN,ADMIN,revision.id,p.id,sha('unsaved source'),6));
  assert.equal(await call('site_base_revision_authorize',ADMIN,ADMIN,revision.id,p.id,hash,6),true);
  await revision.step('external_started');const updated={...p,pages:[...p.pages,...p.pages]};await revision.stage(updated);
  assert.equal((await db.query('SELECT allowed_pages FROM site_admin_pilot.site_account_bases WHERE account_id=$1',[ADMIN])).rows[0].allowed_pages,6);
  assert.equal(await call('site_base_project_assert',ADMIN,ADMIN,p.id,null,6),true);
  await assert.rejects(db.transaction(async tx=>{await tx.exec('SET LOCAL ROLE service_role');await tx.exec('DELETE FROM site_admin_pilot.site_account_bases');}),/permission denied/u);
 }finally{await db.close();}
});
test('an imported base is permanent and same-source copies share one project ID, including after drafts are removed',async()=>{
 const {db,call,save}=await setup();
 try{
  await install(db);
  const source=sha('archive bytes'),candidate='import-'+'a'.repeat(32),next='import-'+'c'.repeat(32);
  assert.equal(await call('site_base_import_claim',ADMIN,ADMIN,source,candidate,3,true),null);
  const claims=await Promise.all([call('site_base_import_claim',ADMIN,ADMIN,source,candidate,3,false),call('site_base_import_claim',ADMIN,ADMIN,source,next,3,false)]);
  assert.deepEqual(claims,[candidate,candidate]);
  await save({...project(),id:candidate,importSource:{sourceHash:source}});
  await db.query('DELETE FROM site_admin_pilot.site_creation_drafts WHERE account_id=$1',[ADMIN]);
  assert.equal(await call('site_base_import_claim',ADMIN,ADMIN,source,next,3,true),candidate);
  await refused(call('site_base_import_claim',ADMIN,ADMIN,sha('new bytes'),next,3,false));
  await refused(call('site_base_project_assert',ADMIN,ADMIN,candidate,sha('new bytes'),3));
  await assert.rejects(call('site_base_project_assert',OTHER,ADMIN,candidate,source,3));
 }finally{await db.close();}
});
test('historic snapshots choose one canonical site and default recovery skips alternate projects',async()=>{
 const {db,call,save}=await setup();
 try{
  const older=await save({...project(),id:'old'});const current=await save({...project(),id:'canonical'});
  await install(db);
  assert.equal(await call('site_base_project_assert',ADMIN,ADMIN,'canonical',null,3),true);
  await refused(call('site_base_project_assert',ADMIN,ADMIN,'old',null,3));
  assert.equal((await call('site_creation_draft_read',ADMIN,ADMIN,null,null)).id,current.id);
  assert.equal((await call('site_creation_draft_read',ADMIN,ADMIN,older.draftKey,null)).id,older.id);
 }finally{await db.close();}
});
test('a live eighth-page snapshot with no matching draft supersedes an unrelated recently edited local base',async()=>{
 const {db,call,save}=await setup();
 try {
  await save({...project(),id:'old-device-project'});
  const site=randomUUID(),pub=randomUUID(),url='https://native.example.test/'+site+'/',published={...project(),id:'published-project'};
  published.pages=['home','services','service2','service3','area','about','faq','contact'].map(id=>({...published.pages[0],id}));
  const serialized=JSON.stringify(published),hash=sha(serialized);
  await call('site_static_site_ensure',ADMIN,ADMIN,site,'ovh-static-001',url);
  await db.query("INSERT INTO site_admin_pilot.site_static_publications(id,site_id,account_id,actor_id,idempotency_key,project_serialized,project_hash,project,expected_version,base_url,version,status,phase,receipt) VALUES($1,$2,$3,$3,$4,$5,$6,$7,4,$8,5,'applied','applied','{}')",[pub,site,ADMIN,randomUUID(),serialized,hash,published,url]);
  await db.query("UPDATE site_admin_pilot.site_static_sites SET current_publication_id=$1,version=5,state='ready' WHERE id=$2",[pub,site]);
  await install(db);
  const recovered=await call('site_creation_draft_read',ADMIN,ADMIN,null,null);
  assert.equal(recovered.projectHash,hash);assert.deepEqual(recovered.project,published);assert.equal(recovered.project.pages.length,8);
  assert.equal(await call('site_base_project_assert',ADMIN,ADMIN,published.id,null,8),true);
  await refused(call('site_base_project_assert',ADMIN,ADMIN,'old-device-project',null,3));
 } finally {await db.close();}
});
