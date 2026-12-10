/* Real PostgreSQL/WASM semantics. No remote DB, OVH, DNS or paid service.
 * One PGlite session verifies durable lease exclusivity, not multi-session lock scheduling. */
import { before, beforeEach, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const BASE=process.env.INRCY_TEST_REPO??ROOT;
const {PGlite}=createRequire(path.join(BASE,'package.json'))('@electric-sql/pglite');
const db=new PGlite(),ADMIN='636340f6-2017-4b1c-b698-49b3e1c7c482',OTHER='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const A='5295077a-1456-4a30-af6d-20ee3a450f14',B='22222222-2222-4222-8222-222222222222',MiB=1024**2;
const H=x=>createHash('sha256').update(x).digest('hex');
const rows=async(sql,args=[])=>(await db.query(sql,args)).rows;
const one=async(sql,args=[])=> (await rows(sql,args))[0];
const value=async(sql,args=[])=>Object.values(await one(sql,args))[0];
const call=(name,args=[],role='service_role')=>db.transaction(async tx=>{
 await tx.exec('SET LOCAL ROLE '+role);
 return (await tx.query('SELECT site_admin_pilot.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') AS result',args)).rows[0].result;
});
async function seedAuthority(id){
 const name=id===A?'a':'b';
 await db.query(`INSERT INTO site_admin_pilot.site_sql_hosting_resources(hosting_key,home_root,technical_domain,state,max_slots,quota_bytes,headroom_bytes,slot_budget_bytes,observed_bytes,observed_slots,observed_at,observation_proof_hash)
 VALUES($1,$2,'inrcy.fr','verified',128,$3,$4,$5,$6,0,clock_timestamp(),$7)`,['hosting-'+name+'.local.test','/home/local'+name,16000*MiB,256*MiB,100*MiB,1000*MiB,H(name+'hosting')]);
 await db.query(`INSERT INTO site_admin_pilot.site_sql_authorities(id,provider,resource_key,host,port,namespace_mode,control_principal_hash,identity_fingerprint,control_secret_ref,state,ownership_proof_hash,tls_verified,max_slots,schema_budget_bytes,provider_quota_bytes,schema_headroom_bytes,server_headroom_bytes,slot_budget_bytes,slot_table_budget,schema_table_limit,observed_schema_bytes,observed_server_bytes,observed_tables,observed_at,observation_proof_hash,hosting_key,health_state,health_observed_at,health_proof_hash)
 VALUES($1,'ovh-web-cloud-databases',$2,$3,3306,'database_per_site',$4,$5,'INRCY_WCD_CONTROL_CREDENTIALS','verified',$6,true,64,$7,$8,$9,$9,$10,14,1000,0,$11,0,clock_timestamp(),$6,$12,'healthy',clock_timestamp(),$6)`,[id,'fixture-wcd-'+name,name+'.local.test',H(name+'control'),H(name+'fp'),H(name+'storage'),4000*MiB,8192*MiB,256*MiB,50*MiB,1000*MiB,'hosting-'+name+'.local.test']);
 await db.query(`UPDATE site_admin_pilot.site_sql_authorities SET provisioning_enabled=true,memory_limit_bytes=$2,memory_headroom_bytes=$3,worker_memory_budget_bytes=$4,connection_limit=100,connection_headroom=8,worker_connection_budget=2,observed_memory_bytes=$5,observed_memory_limit_bytes=$2,observed_connections=1,observed_connection_limit=100,runtime_observed_at=clock_timestamp(),runtime_proof_hash=$6 WHERE id=$1`,[id,2048*MiB,1024*MiB,128*MiB,512*MiB,H(name+'runtime')]);
}
async function seedDemand(account=ADMIN){const key=randomUUID();return (await call('site_sql_pool_request',[account,account,key,H(key+'request'),H(key+'project'),null,null,null])).id;}
before(async()=>{
 await db.exec(`CREATE ROLE anon NOLOGIN;CREATE ROLE authenticated NOLOGIN;CREATE ROLE service_role NOLOGIN BYPASSRLS;
 CREATE SCHEMA auth;CREATE TABLE auth.users(id uuid PRIMARY KEY);CREATE TABLE public.inrcy_accounts(id uuid PRIMARY KEY);
 CREATE TABLE public.inrcy_account_members(account_id uuid,auth_user_id uuid,role text,is_default boolean);
 CREATE TABLE public.profiles(user_id uuid PRIMARY KEY,role text);
 CREATE TABLE public.subscriptions(user_id uuid PRIMARY KEY,plan text,status text,start_date date,end_date date);
 CREATE TABLE public.inrcy_account_subscriptions(account_id uuid,auth_user_id uuid,plan text,status text,start_date date,end_date date);
 GRANT USAGE ON SCHEMA public,auth TO service_role,anon,authenticated;
 GRANT SELECT,UPDATE ON public.inrcy_accounts,public.inrcy_account_members,public.profiles,public.subscriptions,public.inrcy_account_subscriptions TO service_role;`);
 await db.exec(readFileSync(path.join(BASE,'supabase/migrations/20261209185947_site_admin_pilot_schema.sql'),'utf8'));
 await db.exec(readFileSync(path.join(ROOT,'supabase/migrations/20261209224544_site_admin_single_pool_run.sql'),'utf8'));
 await db.exec(readFileSync(path.join(ROOT,'supabase/migrations/20261209230358_site_admin_two_host_queue.sql'),'utf8'));
 const memoryName=readdirSync(path.join(ROOT,'supabase/migrations')).find(name=>name.endsWith('_site_admin_global_memory_margin.sql'));
 const memoryPath=process.env.SITE_MEMORY_MIGRATION_PATH??(memoryName?path.join(ROOT,'supabase/migrations',memoryName):path.resolve(ROOT,'../../memory-global-margin/app/supabase/migrations/20261209231614_site_admin_global_memory_margin.sql'));
 await db.exec(readFileSync(memoryPath,'utf8'));
 const adaptiveName=readdirSync(path.join(ROOT,'supabase/migrations')).filter(name=>name.endsWith('_site_admin_adaptive_queue_recovery.sql')).sort().at(-1);
 await db.exec(readFileSync(path.join(ROOT,'supabase/migrations',adaptiveName),'utf8'));
 const sslName=readdirSync(path.join(ROOT,'supabase/migrations')).find(n=>n.endsWith('_site_admin_implicit_ssl_attach.sql'));await db.exec(readFileSync(path.join(ROOT,'supabase/migrations',sslName),'utf8'));
});
beforeEach(async()=>{
 await db.exec(`TRUNCATE site_admin_pilot.site_admin_pool_runs,site_admin_pilot.site_sql_pool_demands,site_admin_pilot.site_sql_pool_claims,site_admin_pilot.site_sql_pool_refills,site_admin_pilot.site_sql_pool_slots,site_admin_pilot.site_sql_authorities,site_admin_pilot.site_sql_hosting_resources,site_admin_pilot.site_wordpress_pool,public.profiles,public.inrcy_account_members,public.inrcy_accounts,auth.users CASCADE;`);
 await db.query('INSERT INTO auth.users VALUES($1),($2)',[ADMIN,OTHER]);await db.query('INSERT INTO public.inrcy_accounts VALUES($1),($2)',[ADMIN,OTHER]);
 await db.query("INSERT INTO public.profiles VALUES($1,'admin'),($2,'admin')",[ADMIN,OTHER]);await db.query("INSERT INTO public.inrcy_account_members VALUES($1,$1,'owner',true),($2,$2,'owner',true)",[ADMIN,OTHER]);
 await seedAuthority(A);await seedAuthority(B);await seedDemand();
 await db.query("INSERT INTO site_admin_pilot.site_ssl_domains(registered_domain)VALUES('inrcy.fr')ON CONFLICT(registered_domain)DO UPDATE SET next_dispatch_at=null,active_effect_id=null,active_permit_id=null,active_permit_expires_at=null");
});
after(()=>db.close());

const claimNext=(authority=A,worker=randomUUID())=>call('site_admin_pool_claim_next',[ADMIN,ADMIN,authority,worker]);
async function configureAdaptive(perHost=3,global=6){
 for(const id of [A,B]){
  await db.query('UPDATE site_admin_pilot.site_sql_authorities SET observed_memory_bytes=$2 WHERE id=$1',[id,1371168309]);
  const row=await one('SELECT version,runtime_proof_hash FROM site_admin_pilot.site_sql_authorities WHERE id=$1',[id]);
  await call('site_sql_pool_configure_runtime',[id,row.version,randomUUID(),ADMIN,{memoryLimitBytes:2048*MiB,memoryHeadroomBytes:256*MiB,workerMemoryBudgetBytes:0,connectionLimit:100,connectionHeadroom:8,workerConnectionBudget:2,provisioningEnabled:true,maxParallel:perHost},row.runtime_proof_hash]);
 }
 const policy=await one('SELECT version FROM site_admin_pilot.site_sql_pool_policy WHERE id=1');
 await call('site_sql_pool_set_policy',[policy.version,50,global,10]);
}

async function job(authority=A){
 await seedDemand();const claimed=await claimNext(authority);assert.equal(claimed.status,'claimed');const j=claimed.job,name=authority===A?'a':'b';
 const placement={hostingKey:'hosting-'+name+'.local.test',root:'/home/local'+name+'/inrcy-site-'+j.slotId,technicalUrl:'https://s-'+j.slotId.replaceAll('-','')+'.inrcy.fr/',proofHash:H(j.slotId+'placement'),resourceKey:H(j.slotId+'resource')};
 return await call('site_sql_pool_bind_placement',[j.slotId,j.epoch,j.fence,j.version,placement]);
}
const args=(j,effect)=>[j.authorityId,effect,j.slotId,j.epoch,j.fence,j.version,'attach'];
async function begin(j,action='attach'){
 return call('site_ssl_begin',[j.authorityId,randomUUID().replaceAll('-',''),H(j.slotId+'request'),j.operationId+':ovh:'+action,H(j.slotId+'immutable-ssl-false'),'ovh',j.slotId,j.epoch,j.fence,j.version,action]);
}
async function dispatch(j){const b=await begin(j),a=await call('site_ssl_admit',args(j,b.id));assert.equal(a.state,'admitted');assert.equal((await call('site_ssl_dispatch',[...args(j,b.id),a.permitId])).dispatchMarked,true);return{j,b,a};}
async function ack(run,id=101){return call('site_ssl_finish',[run.j.authorityId,run.b.id,run.a.permitId,'accepted',{id,status:'init',function:'attachedDomain'},null]);}
const attachment=(j,ssl=true)=>({domain:new URL(j.placement.technicalUrl).hostname,path:j.placement.root.split('/').at(-1),status:'created',cdn:'none',ipLocation:'FR',ssl});
function proof(j,task=101,done=true,sslTask=901){return{technicalUrl:j.placement.technicalUrl,providerOrigin:'https://api.eu.ovhcloud.com/1.0',source:'scoped_ovh_attachment_and_ssl_read',observedAt:new Date().toISOString(),attachmentHash:H('attachment'),sslHash:H('ssl'),proofHash:H('proof'),attachmentTaskId:task,attachmentTaskDone:done,sslTaskId:sslTask};}
const reconcile=(r,ssl={provider:'LETSENCRYPT',status:'creating',taskId:901},patch={},observed=attachment(r.j))=>call('site_ssl_attachment_reconcile',[r.j.authorityId,r.b.id,r.j.slotId,1,{...proof(r.j),...patch},observed,ssl]);

test('implicit SSL keeps global admission reserved after attachment ACK, task completion and expired wire; only the certificate releases it',async()=>{
 await configureAdaptive();const first=await dispatch(await job()),second=await job(B),b=await begin(second);await ack(first);
 assert.equal((await call('site_ssl_admit',args(second,b.id))).reason,'SSL_IMPLICIT_ISSUANCE_UNRESOLVED');
 await db.query("UPDATE site_admin_pilot.site_ssl_domains SET active_effect_id=$1,active_permit_id=$2,active_permit_expires_at=clock_timestamp()-interval '1 second',next_dispatch_at=clock_timestamp()-interval '1 second'",[first.b.id,first.a.permitId]);
 assert.equal((await call('site_ssl_admit',args(second,b.id))).reason,'SSL_IMPLICIT_ISSUANCE_UNRESOLVED');
 const pending=await reconcile(first);assert.equal(pending.attemptState,'accepted');assert.equal(pending.taskId,101);assert.equal(pending.sslTaskId,901);
 assert.equal((await call('site_ssl_admit',args(second,b.id))).reason,'SSL_IMPLICIT_ISSUANCE_UNRESOLVED');
 const completed=await reconcile(first,{provider:'LETSENCRYPT',status:'created',taskId:901});assert.equal(completed.attemptState,'completed');
 assert.equal((await call('site_ssl_admit',args(second,b.id))).state,'admitted');assert.equal(await value('SELECT count(*)::int FROM site_admin_pilot.site_ssl_dispatches'),1);
});

test('a lost attachment ACK reconciles its exact resource without a second dispatch and retains the distinct SSL task',async()=>{
 await configureAdaptive();const run=await dispatch(await job());
 const result=await reconcile(run,{provider:'LETSENCRYPT',status:'creating',taskId:909},{attachmentTaskId:null,attachmentTaskDone:false,sslTaskId:909});
 assert.equal(result.attemptState,'accepted');assert.equal(result.taskId,null);assert.equal(result.sslTaskId,909);assert.equal(result.result.attachmentReconciled,true);assert.equal(result.result.sslRequested,false);assert.equal(result.result.sslActivatedImplicitly,true);
 const replay=await begin(run.j);assert.equal(replay.state,'completed');assert.deepEqual(replay.result,result.result);assert.equal(await value('SELECT count(*)::int FROM site_admin_pilot.site_ssl_dispatches'),1);
 const done=await reconcile(run,{provider:'LETSENCRYPT',status:'created',taskId:909},{attachmentTaskId:null,attachmentTaskDone:false,sslTaskId:909});assert.equal(done.attemptState,'completed');
});

test('SSL404 or attachment task404 cannot release issuance; a known completed attachment with sslfalse and SSL404 is a compound no-implicit proof',async()=>{
 await configureAdaptive();const run=await dispatch(await job());await ack(run);
 assert.equal((await reconcile(run,null,{attachmentTaskDone:false,sslTaskId:null})).attemptState,'accepted');
 assert.equal((await reconcile(run,null,{sslTaskId:null})).attemptState,'accepted');
 assert.equal((await reconcile(run,null,{attachmentTaskDone:false,sslTaskId:null},attachment(run.j,false))).attemptState,'accepted');
 const done=await reconcile(run,null,{sslTaskId:null},attachment(run.j,false));assert.equal(done.attemptState,'completed');assert.equal(done.taskId,101);assert.equal(done.sslTaskId,null);
 // A replay cannot downgrade an already proven completion or rewrite its ACK.
 const replay=await reconcile(run);assert.equal(replay.attemptState,'completed');assert.deepEqual(replay.result,done.result);
});

test('fresh exact scope, attachment task identity and service-only ACLs are required; generic finish cannot bypass attachment coordination',async()=>{
 await configureAdaptive();const run=await dispatch(await job());await ack(run);
 for(const patch of[{attachmentTaskId:901},{observedAt:'2020-01-01T00:00:00Z'},{technicalUrl:'https://other.example/'},{providerOrigin:'https://evil.example'}])await assert.rejects(reconcile(run,undefined,patch),/READ_REJECTED/);
 await assert.rejects(reconcile(run,undefined,{}, {...attachment(run.j),path:'www-base-13'}),/READ_REJECTED/);
 await assert.rejects(call('site_ssl_attachment_reconcile',[B,run.b.id,run.j.slotId,1,proof(run.j),attachment(run.j),null]),/SCOPE_REJECTED/);
 for(const role of['anon','authenticated'])await assert.rejects(call('site_ssl_attachment_status',[run.j.authorityId,run.j.slotId],role),e=>e.code==='42501');
 await assert.rejects(call('site_native_gateway_finish',[run.j.authorityId,run.b.id,'completed',{id:101}]),/PROTOCOL_REQUIRED/);
 assert.equal((await call('site_ssl_attachment_status',[run.j.authorityId,run.j.slotId])).attemptState,'accepted');
 const checks=await rows("SELECT pg_get_constraintdef(oid)definition FROM pg_constraint WHERE conrelid='site_admin_pilot.site_admin_pool_runs'::regclass AND contype='c'");assert.equal(checks.length,2);assert(checks.some(x=>x.definition.includes(ADMIN)));
});

test('once implicit issuance was observed, a later SSL404 and sslfalse cannot erase its unresolved reservation',async()=>{
 await configureAdaptive();const run=await dispatch(await job());await ack(run);
 await reconcile(run,{provider:'LETSENCRYPT',status:'creating'},{sslTaskId:null});
 assert.equal(await value('SELECT implicit_ssl_seen FROM site_admin_pilot.site_ssl_attempts WHERE effect_id=$1',[run.b.id]),true);
 assert.equal((await reconcile(run,null,{sslTaskId:null},attachment(run.j,false))).attemptState,'accepted');
 assert.equal((await reconcile(run,{provider:'LETSENCRYPT',status:'created'},{sslTaskId:null})).attemptState,'completed');
});

test('an untracked legacy unknown attachment cannot silently free the global issuance reservation',async()=>{
 await configureAdaptive();const first=await job(),second=await job(B);
 await call('site_native_gateway_begin',[first.authorityId,randomUUID().replaceAll('-',''),H('legacy'),first.operationId+':ovh:attach',H('legacy-payload'),'ovh',first.slotId]);
 const next=await begin(second);assert.equal((await call('site_ssl_admit',args(second,next.id))).reason,'SSL_IMPLICIT_ISSUANCE_UNRESOLVED');
});

test('only a complete known HTTP429 refusal plus fresh paired absence after cooldown advances the retained attempt',async()=>{
 await configureAdaptive();const run=await dispatch(await job());
 await call('site_ssl_finish',[run.j.authorityId,run.b.id,run.a.permitId,'known_rejected',null,{httpStatus:429,mutationDispatched:true,reason:'SSL_PROVIDER_RATE_LIMITED',providerOrigin:'https://api.eu.ovhcloud.com/1.0',providerErrorEnvelopeVerified:true,acceptanceReceiptAbsent:true,sourceHash:H('429-source'),proofHash:H('429-proof')}]);
 await db.query("UPDATE site_admin_pilot.site_ssl_domains SET next_dispatch_at=clock_timestamp()-interval '1 second'");await db.query("UPDATE site_admin_pilot.site_ssl_attempts SET not_before=clock_timestamp()-interval '1 second'WHERE effect_id=$1",[run.b.id]);
 const observed={technicalUrl:run.j.placement.technicalUrl,status:'absent',observedAt:new Date().toISOString(),sourceHash:H('paired-absence'),proofHash:H('paired-proof'),providerOrigin:'https://api.eu.ovhcloud.com/1.0',source:'scoped_ovh_read',taskId:null,taskDone:false};
 const result=await call('site_ssl_reconcile',[run.j.authorityId,run.b.id,run.j.slotId,1,observed,null]);assert.equal(result.generation,2);assert.equal(result.attemptState,'not_dispatched');
 const replay=await begin(run.j);assert.equal(replay.id,run.b.id);assert.equal((await call('site_ssl_admit',args(run.j,replay.id))).state,'admitted');
 assert.equal(await value('SELECT count(*)::int FROM site_admin_pilot.site_ssl_dispatches'),1);assert.equal(await value('SELECT count(*)::int FROM site_admin_pilot.site_ssl_attempts WHERE effect_id=$1',[run.b.id]),2);
});

test('a known attachment ACK with a purged task404 still completes on fresh exact attachment and SSLcreated postconditions',async()=>{
 await configureAdaptive();const run=await dispatch(await job());await ack(run);
 assert.equal((await reconcile(run,undefined,{attachmentTaskDone:false})).attemptState,'accepted');
 const result=await reconcile(run,{provider:'LETSENCRYPT',status:'created',taskId:901},{attachmentTaskDone:false});assert.equal(result.attemptState,'completed');assert.equal(result.taskId,101);assert.equal(result.sslTaskId,901);
 const evidence=await value('SELECT read_proof FROM site_admin_pilot.site_ssl_attempts WHERE effect_id=$1',[run.b.id]);assert.equal(evidence.attachmentTaskDone,false);assert.equal(evidence.completedByPostconditions,true);
 const replay=await begin(run.j);assert.deepEqual(replay.result,{id:101,status:'init',function:'attachedDomain'});assert.equal(await value('SELECT count(*)::int FROM site_admin_pilot.site_ssl_dispatches'),1);
});

test('real TypeScript attachment receipt flows through actual SQL finish, persists taskId, and resolves task404 by certificate postconditions with one POST',async()=>{
 await configureAdaptive();const j=await job(),require=createRequire(path.join(BASE,'package.json')),ts=require('typescript'),cache=new Map();
 function load(relative){let key=relative;if(!path.extname(key))key+='.ts';if(cache.has(key))return cache.get(key).exports;const file=existsSync(path.join(ROOT,key))?path.join(ROOT,key):path.join(BASE,key),m={exports:{}};cache.set(key,m);const compiled=ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText;new Function('module','exports','require',compiled)(m,m.exports,id=>id==='server-only'?{}:id.startsWith('.')?load(path.posix.normalize(path.posix.join(path.posix.dirname(key),id))):require(id));return m.exports;}
 const api=load('lib/sites/nativeGatewayAttachment.ts'),mapping={site_ssl_begin:['p_authority_id','p_request_id','p_request_hash','p_effect_key','p_payload_hash','p_operation','p_slot_id','p_epoch','p_fence','p_expected_version','p_action'],site_ssl_admit:['p_authority_id','p_effect_id','p_slot_id','p_epoch','p_fence','p_expected_version','p_action'],site_ssl_dispatch:['p_authority_id','p_effect_id','p_slot_id','p_epoch','p_fence','p_expected_version','p_action','p_permit_id'],site_ssl_finish:['p_authority_id','p_effect_id','p_permit_id','p_outcome','p_result','p_safe_failure'],site_ssl_attachment_status:['p_authority_id','p_slot_id'],site_ssl_attachment_reconcile:['p_authority_id','p_effect_id','p_slot_id','p_expected_generation','p_verified_read','p_attachment','p_ssl']};
 let posts=0,attached=false;const lease={leaseId:j.fence,epoch:j.epoch,jobVersion:j.version,expiresAt:j.leaseExpiresAt},input={authorityId:j.authorityId,slotId:j.slotId,technicalUrl:j.placement.technicalUrl,lease:{slotId:j.slotId,lease},envelope:{version:1,authorityId:j.authorityId,requestId:randomUUID().replaceAll('-',''),operation:'ovh',payload:{action:'attach',slotId:j.slotId,lease}},requestHash:H('integrated-request'),payloadHash:H('immutable-ssl-false'),effectKey:j.operationId+':ovh:attach',signal:new AbortController().signal,rpc:(name,args)=>{assert(mapping[name],name);return call(name,mapping[name].map(k=>args[k]));},prepareDispatch:async()=>async()=>{posts++;return{id:202,status:'init',function:'attachedDomain'};},readAttachment:async()=>attached?attachment(j):null,readSsl:async()=>({provider:'LETSENCRYPT',status:'created',taskId:902}),readTask:async id=>{assert.equal(id,202);return null;}};
 const receipt=await api.processNativeAttachment(input);assert.deepEqual(receipt,{id:202,taskId:202,status:'init',function:'attachedDomain'});assert.equal(await value('SELECT task_id FROM site_admin_pilot.site_ssl_attempts'),202);
 attached=true;const observed=await api.reconcileNativeAttachment(input);assert.equal(observed.attemptState,'completed');assert.equal(observed.taskId,202);assert.equal(observed.sslTaskId,902);
 const evidence=await value('SELECT read_proof FROM site_admin_pilot.site_ssl_attempts');assert.equal(evidence.attachmentTaskDone,false);assert.equal(evidence.completedByPostconditions,true);assert.deepEqual(await api.processNativeAttachment(input),receipt);assert.equal(posts,1);assert.equal(await value('SELECT count(*)::int FROM site_admin_pilot.site_ssl_dispatches'),1);
});
