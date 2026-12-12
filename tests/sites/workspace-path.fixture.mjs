import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { ACCOUNT, OTHER } from './import-ai.fixture.mjs';
import { ADMIN, ROOT, sha } from './static-backend-fixture.mjs';
import { installRedesignDatabase } from './redesign-pipeline-admission.fixture.mjs';

export async function verifyWorkspacePath(existingDatabase) {
 const db=await installRedesignDatabase(existingDatabase);
 try {
  const migration=name=>fs.readFileSync(path.join(ROOT,'supabase/migrations',name+'.sql'),'utf8');
  await db.exec(migration('20261212132531_site_premium_wordpress'));
  await db.exec(migration('20261212170000_site_professional_static_publications'));
  await db.query("INSERT INTO site_pro_creation.site_account_bases(account_id,source_kind,source_key,project_id,allowed_pages) VALUES($1,'import',$2,$3,4)",[ACCOUNT,'b'.repeat(64),'import-'+'b'.repeat(32)]);
  await db.query("INSERT INTO site_admin_pilot.site_account_bases(account_id,source_kind,project_id,allowed_pages) VALUES($1,'existing',$2,4)",[ADMIN,randomUUID()]);
  await db.query("INSERT INTO public.inrcy_site_wordpress_connections(account_id,credential_enc,snapshot) VALUES($1,$2,'{}')",[OTHER,'TEST'.repeat(14)]);
  await db.exec(migration('20261212193419_site_workspace_path'));
  function invoke(account,actor,action='read',chosen=null,revision=null,role='service_role') {
   return db.transaction(async tx=>{
    assert.ok(['service_role','anon','authenticated'].includes(role));await tx.exec('SET LOCAL ROLE '+role);
    return (await tx.query('SELECT public.inrcy_site_workspace_path($1,$2,$3,$4,$5) AS state',[account,actor,action,chosen,revision])).rows[0].state;
   });
  }
  assert.deepEqual(await invoke(ACCOUNT,ACCOUNT),{ok:true,accountId:ACCOUNT,path:null,revision:0});
  assert.equal((await invoke(ADMIN,ADMIN)).path,'create');assert.equal((await invoke(OTHER,OTHER)).path,'connect');
  for(const role of ['anon','authenticated']) await assert.rejects(invoke(ACCOUNT,ACCOUNT,'read',null,null,role),/permission denied/u);
  await assert.rejects(invoke(ACCOUNT,OTHER),/SITE_ACCESS_DENIED/u);
  await assert.rejects(invoke(ADMIN,OTHER),/SITE_ADMIN_PILOT_SCOPE_DENIED/u);
  await assert.rejects(invoke(ACCOUNT,ACCOUNT,'reset','connect',0),/SITE_INVALID_REQUEST/u);
  await assert.rejects(db.transaction(async tx=>{await tx.exec('SET LOCAL ROLE service_role');await tx.query('SELECT * FROM public.inrcy_site_workspace_paths');}),/permission denied/u);
  const choices=await Promise.all(['create','connect'].map(p=>invoke(ACCOUNT,ACCOUNT,'select',p,0)));
  assert.equal(choices.filter(r=>r.ok).length,1);const winner=choices.find(r=>r.ok);
  assert.ok(choices.every(r=>r.revision===1&&r.path===winner.path));
  assert.equal((await invoke(ACCOUNT,ACCOUNT,'select',winner.path,0)).ok,true);
  assert.equal((await invoke(ACCOUNT,ACCOUNT,'select',winner.path==='create'?'connect':'create',1)).ok,false);
  const reset=await invoke(ACCOUNT,ACCOUNT,'reset',null,1);assert.deepEqual(reset,{ok:true,accountId:ACCOUNT,path:null,revision:2});
  assert.deepEqual(await invoke(ACCOUNT,ACCOUNT,'reset',null,1),reset);
  assert.equal((await invoke(ACCOUNT,ACCOUNT,'select',winner.path,0)).ok,false);
  const draft=randomUUID(),worker=randomUUID(),dna=sha('dna'),source=JSON.stringify({version:1,operation:'generate',accountId:ACCOUNT,dnaRevision:dna,preferences:{},instruction:'',sourceProjectHash:null});
  const recovery={version:1,operation:'generate',draftKey:draft,prepareKey:randomUUID(),publicationKey:randomUUID(),expectedDraftVersion:0,inputHash:sha(source),dnaRevision:dna,publicationExpectedVersion:null};
  const begin=()=>db.query('SELECT public.inrcy_pro_site_generation_journal_begin($1,$1,$2,$3,$4,300) AS result',[ACCOUNT,recovery,source,worker]);
  await assert.rejects(begin(),/SITE_WORKSPACE_PATH_CONFLICT/u);
  assert.equal((await invoke(ACCOUNT,ACCOUNT,'select','create',2)).revision,3);
  const saved=JSON.stringify({id:'import-'+'b'.repeat(32),importSource:{sourceHash:'b'.repeat(64)},pages:[{},{},{},{}]});
  const projectId=JSON.parse(saved).id;
  async function publishedSource(tx,account=ACCOUNT,actor=account,id=projectId) {
   return (await tx.query('SELECT public.inrcy_site_workspace_published_import($1,$2,$3) AS project',[account,actor,id])).rows[0].project;
  }
  assert.equal(await publishedSource(db),null);
  await assert.rejects(publishedSource(db,ACCOUNT,OTHER),/SITE_ACCESS_DENIED/u);
  for(const role of ['anon','authenticated']) await assert.rejects(db.transaction(async tx=>{
   await tx.exec('SET LOCAL ROLE '+role);await publishedSource(tx);
  }),/permission denied/u);
  async function publishFixture(tx,applied){
   const siteId=randomUUID(),url='https://s-native-001.inrcy.fr/direct/sites/'+siteId+'/current/';
   await tx.query("SELECT public.inrcy_pro_site_static_site_ensure($1,$1,$2,'ovh-static-001',$3)",[ACCOUNT,siteId,url]);
   await tx.query("SELECT public.inrcy_pro_site_static_publication_begin($1,$1,$2,$3,$4,$5,0,$6,false)",[ACCOUNT,siteId,randomUUID(),saved,sha(saved),url]);
   if(applied)await tx.query("UPDATE public.inrcy_pro_site_static_publications SET status='applied',phase='applied',receipt='{}' WHERE account_id=$1",[ACCOUNT]);
  }
  const changed=JSON.stringify({...JSON.parse(source),operation:'refine',instruction:'Réviser la présentation',sourceProjectHash:sha(saved)});
  const refine=async tx=>tx.query('SELECT public.inrcy_pro_site_generation_journal_begin($1,$1,$2,$3,$4,300) AS result',
   [ACCOUNT,{...recovery,operation:'refine',draftKey:randomUUID(),inputHash:sha(changed)},changed,worker]);
  await assert.rejects(refine(db),/SITE_IMPORT_REFINEMENT_UNAVAILABLE/u);
  await assert.rejects(db.transaction(async tx=>{
   await publishFixture(tx,false);assert.equal(await publishedSource(tx),null);await refine(tx);
  }),/SITE_IMPORT_REFINEMENT_UNAVAILABLE/u);
  await assert.rejects(db.transaction(async tx=>{
   await publishFixture(tx,true);
   assert.deepEqual(await publishedSource(tx),JSON.parse(saved));
   assert.equal(await publishedSource(tx,OTHER),null);
   assert.equal(await publishedSource(tx,ACCOUNT,ACCOUNT,'import-'+'c'.repeat(32)),null);
   assert.ok((await refine(tx)).rows[0].result.lease);throw Error('ROLLBACK_ACCEPTED_EDIT');
  }),/ROLLBACK_ACCEPTED_EDIT/u);
  const first=(await begin()).rows[0].result;assert.ok(first.lease);
  assert.equal((await invoke(ACCOUNT,ACCOUNT,'reset',null,3)).path,null);
  assert.ok((await begin()).rows[0].result);
  assert.equal((await invoke(ACCOUNT,ACCOUNT,'select','connect',4)).revision,5);
  assert.equal((await invoke(ACCOUNT,ACCOUNT,'reset',null,1)).ok,false);
  const lease=first.lease, external=tx=>tx.query("SELECT public.inrcy_pro_site_generation_journal_step($1,$2,$3,$4,$5,'external_started','{}')",[ACCOUNT,draft,worker,lease.fence,lease.version]);
  // Even an ambiguous or pending publication must be reconciled before a base could move.
  for (const published of [false,true]) await assert.rejects(db.transaction(async tx=>{
   await publishFixture(tx,published);
   await external(tx);
  }),/SITE_BASE_ALREADY_EXISTS/u);
  // A native saved project that predates the import proves the lifetime creation was already used.
  await assert.rejects(db.transaction(async tx=>{
   const nativeId=randomUUID(),native=JSON.stringify({id:nativeId,pages:[{},{},{},{}]});
   await tx.query("UPDATE site_pro_creation.site_account_bases SET source_kind='existing',source_key=NULL,project_id=$2 WHERE account_id=$1",[ACCOUNT,nativeId]);
   await tx.query("SELECT public.inrcy_pro_site_creation_draft_save($1,$1,$2,$3,0,$4,$5,NULL,$6,NULL)",[ACCOUNT,randomUUID(),randomUUID(),native,sha(native),randomUUID()]);
   await tx.query("UPDATE site_pro_creation.site_account_bases SET source_kind='import',source_key=$2,project_id=$3 WHERE account_id=$1",[ACCOUNT,'b'.repeat(64),'import-'+'b'.repeat(32)]);
   await external(tx);
  }),/SITE_BASE_ALREADY_EXISTS/u);
  assert.equal((await db.query('SELECT source_kind FROM site_pro_creation.site_account_bases WHERE account_id=$1',[ACCOUNT])).rows[0].source_kind,'import');
  await db.query("SELECT public.inrcy_pro_site_creation_draft_save($1,$1,$2,$3,0,$4,$5,NULL,$6,NULL)",[ACCOUNT,randomUUID(),randomUUID(),saved,sha(saved),randomUUID()]);
  await external(db);
  assert.deepEqual((await db.query('SELECT source_kind,source_key,project_id FROM site_pro_creation.site_account_bases WHERE account_id=$1',[ACCOUNT])).rows[0],
   {source_kind:'generation',source_key:lease.journalId,project_id:null});
  assert.equal((await db.query('SELECT project_serialized FROM site_pro_creation.site_creation_drafts WHERE account_id=$1',[ACCOUNT])).rows[0].project_serialized,saved);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM public.inrcy_site_wordpress_connections')).rows[0].n,1);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM site_pro_creation.site_generation_journals WHERE account_id=$1',[ACCOUNT])).rows[0].n,1);
 } finally {await db.close();}
}
