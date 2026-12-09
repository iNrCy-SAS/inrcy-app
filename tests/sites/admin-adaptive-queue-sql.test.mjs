/* Real PostgreSQL/WASM semantics. No remote DB, OVH, DNS or paid service.
 * One PGlite session verifies durable lease exclusivity, not multi-session lock scheduling. */
import { before, beforeEach, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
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
let demandId,originalEnsure;
const prepare=(authority=A,demand=demandId,account=ADMIN,actor=ADMIN)=>call('site_admin_pool_prepare',[account,actor,demand,authority]);
const claim=(slot,worker=randomUUID(),authority=A)=>call('site_admin_pool_claim',[ADMIN,ADMIN,demandId,authority,slot,worker]);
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
 originalEnsure=await value("SELECT pg_get_functiondef('site_admin_pilot.site_sql_pool_ensure(uuid,uuid)'::regprocedure)");
 await db.exec(readFileSync(path.join(ROOT,'supabase/migrations/20261209224544_site_admin_single_pool_run.sql'),'utf8'));
 await db.exec(readFileSync(path.join(ROOT,'supabase/migrations/20261209230358_site_admin_two_host_queue.sql'),'utf8'));
 const memoryName=readdirSync(path.join(ROOT,'supabase/migrations')).find(name=>name.endsWith('_site_admin_global_memory_margin.sql'));
 const memoryPath=process.env.SITE_MEMORY_MIGRATION_PATH??(memoryName?path.join(ROOT,'supabase/migrations',memoryName):path.resolve(ROOT,'../../memory-global-margin/app/supabase/migrations/20261209231614_site_admin_global_memory_margin.sql'));
 await db.exec(readFileSync(memoryPath,'utf8'));
 const adaptiveName=readdirSync(path.join(ROOT,'supabase/migrations')).filter(name=>name.endsWith('_site_admin_adaptive_queue_recovery.sql')).sort().at(-1);
 await db.exec(readFileSync(path.join(ROOT,'supabase/migrations',adaptiveName),'utf8'));
});
beforeEach(async()=>{
 await db.exec(`TRUNCATE site_admin_pilot.site_admin_pool_runs,site_admin_pilot.site_sql_pool_demands,site_admin_pilot.site_sql_pool_claims,site_admin_pilot.site_sql_pool_refills,site_admin_pilot.site_sql_pool_slots,site_admin_pilot.site_sql_authorities,site_admin_pilot.site_sql_hosting_resources,site_admin_pilot.site_wordpress_pool,public.profiles,public.inrcy_account_members,public.inrcy_accounts,auth.users CASCADE;`);
 await db.query('INSERT INTO auth.users VALUES($1),($2)',[ADMIN,OTHER]);await db.query('INSERT INTO public.inrcy_accounts VALUES($1),($2)',[ADMIN,OTHER]);
 await db.query("INSERT INTO public.profiles VALUES($1,'admin'),($2,'admin')",[ADMIN,OTHER]);await db.query("INSERT INTO public.inrcy_account_members VALUES($1,$1,'owner',true),($2,$2,'owner',true)",[ADMIN,OTHER]);
 await seedAuthority(A);await seedAuthority(B);demandId=await seedDemand();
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
test('configured three workers per hosting and six globally are admitted without the former hardcoded two/one caps',async()=>{
 await configureAdaptive();for(let i=0;i<6;i++)await seedDemand();
 const jobs=[];for(const authority of[A,A,A,B,B,B]){const next=await claimNext(authority);assert.equal(next.status,'claimed');jobs.push(next);}
 assert.equal((await claimNext(A)).status,'busy');assert.equal((await claimNext(B)).status,'busy');
 assert.equal(await value('SELECT count(*)::int FROM site_admin_pilot.site_sql_pool_slots'),6);
 assert.deepEqual((await rows("SELECT a.hosting_key,count(*)::int n FROM site_admin_pilot.site_sql_pool_active_work()w JOIN site_admin_pilot.site_sql_authorities a ON a.id=w.authority_id GROUP BY a.hosting_key ORDER BY a.hosting_key")).map(r=>r.n),[3,3]);
 assert.equal((await call('site_sql_pool_status')).global.globalMaxParallel,6);
 assert.equal(await value('SELECT count(*)::int FROM site_admin_pilot.site_sql_pool_refills'),0);
});
test('server configured limits can be lower or higher; fresh RAM and connection pressure still prevent new work',async()=>{
 await configureAdaptive(1,1);await seedDemand();assert.equal((await claimNext(A)).status,'claimed');assert.equal((await claimNext(B)).status,'busy');
 await db.query("UPDATE site_admin_pilot.site_sql_pool_slots SET phase='blocked',version=version+1");
 await configureAdaptive(3,6);
 await db.query('UPDATE site_admin_pilot.site_sql_authorities SET observed_memory_bytes=$2 WHERE id=$1',[A,2048*MiB-256*MiB+1]);
 assert.equal((await claimNext(A)).status,'waiting_capacity');assert.equal(await value('SELECT count(*)::int FROM site_admin_pilot.site_sql_pool_slots'),1);
 await db.query('UPDATE site_admin_pilot.site_sql_authorities SET observed_memory_bytes=$2,observed_connections=99 WHERE id=$1',[A,1371168309]);
 assert.equal((await claimNext(A)).status,'waiting_capacity');
});
test('expired unsettled work keeps its budget and recovers the same slot at the configured maximum',async()=>{
 await configureAdaptive();await seedDemand();await seedDemand();await seedDemand();
 const jobs=[];for(let i=0;i<3;i++)jobs.push(await claimNext(A));
 const prior=jobs[0].job;await db.query("UPDATE site_admin_pilot.site_sql_pool_slots SET lease_expires_at=clock_timestamp()-interval '1 second',version=version+1 WHERE id=$1",[prior.slotId]);
 const recovered=await claimNext(A);assert.equal(recovered.status,'claimed');assert.equal(recovered.job.slotId,prior.slotId);assert.equal(recovered.job.operationId,prior.operationId);assert(recovered.job.epoch>prior.epoch);
 assert.equal(await value('SELECT count(*)::int FROM site_admin_pilot.site_sql_pool_slots'),3);
 assert.equal((await claimNext(A)).status,'busy');
});
test('atomic worker replay is idempotent and all new RPCs retain account and browser-role authorization',async()=>{
 await configureAdaptive();const worker=randomUUID(),first=await claimNext(A,worker),second=await claimNext(A,worker);assert.deepEqual(second,first);
 assert.equal(await value('SELECT count(*)::int FROM site_admin_pilot.site_sql_pool_claims'),1);
 for(const [name,args]of[['site_admin_pool_claim_next',[OTHER,OTHER,A,randomUUID()]],['site_admin_pool_publication_claim',[OTHER,OTHER,randomUUID(),2]]])await assert.rejects(call(name,args),e=>e.code==='42501');
 for(const role of['anon','authenticated']){
  await assert.rejects(call('site_admin_pool_claim_next',[ADMIN,ADMIN,A,randomUUID()],role),e=>e.code==='42501');
  await assert.rejects(call('site_admin_pool_publication_claim',[ADMIN,ADMIN,randomUUID(),2],role),e=>e.code==='42501');
 }
 const checks=await rows("SELECT pg_get_constraintdef(oid)definition FROM pg_constraint WHERE conrelid='site_admin_pilot.site_admin_pool_runs'::regclass AND contype='c'");assert.equal(checks.length,2);assert(checks.some(c=>c.definition.includes(ADMIN)));
});
test('draft-only demands cannot be claimed for automatic publication and the unscoped SQL claimant remains unchanged',async()=>{
 await configureAdaptive();await seedDemand();assert.deepEqual(await call('site_admin_pool_publication_claim',[ADMIN,ADMIN,randomUUID(),2]),[]);
 assert.equal(await value('SELECT count(*)::int FROM site_admin_pilot.site_sql_pool_publication_jobs'),0);
 assert.match(await value("SELECT pg_get_functiondef('site_admin_pilot.site_sql_pool_publication_claim(uuid,integer)'::regprocedure)"),/p_limit not between 1 and 2/);
});
test('only an existing explicit final publication intent is claimable; replay/expiry retain its project and publication key',async()=>{
 await configureAdaptive();
 const key=randomUUID(),publicationKey=randomUUID(),serialized=JSON.stringify({id:'local-final-project'}),projectHash=H(serialized);
 const demand=(await call('site_sql_pool_request',[ADMIN,ADMIN,key,H('final-request'),projectHash,serialized,publicationKey,0]));
 const stored=await one('SELECT * FROM site_admin_pilot.site_sql_pool_demands WHERE id=$1',[demand.id]);
 const pool=(await one("INSERT INTO site_admin_pilot.site_wordpress_pool(display_name,resource_key,technical_url)VALUES('Base 1',$1,'https://fixture.inrcy.fr/')RETURNING id",[H('local-pool')])).id;
 const assignment=(await one("INSERT INTO site_admin_pilot.site_wordpress_pool_assignments(pool_id,account_id,actor_id,idempotency_key,request_hash,qualification_revision,pool_version,lease_expires_at)VALUES($1,$2,$2,$3,$4,1,1,clock_timestamp()+interval '2 minutes')RETURNING id",[pool,ADMIN,stored.reservation_key,stored.request_hash])).id;
 await db.query("UPDATE site_admin_pilot.site_sql_pool_demands SET status='reserved',assignment_id=$2 WHERE id=$1",[demand.id,assignment]);
 const worker=randomUUID(),first=await call('site_admin_pool_publication_claim',[ADMIN,ADMIN,worker,2]);assert.equal(first.length,1);assert.equal(first[0].publicationKey,publicationKey);assert.equal(first[0].projectHash,projectHash);
 assert.deepEqual(await call('site_admin_pool_publication_claim',[ADMIN,ADMIN,worker,2]),first);
 assert.deepEqual(await call('site_admin_pool_publication_claim',[ADMIN,ADMIN,randomUUID(),2]),[]);
 await db.query("UPDATE site_admin_pilot.site_sql_pool_publication_jobs SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE demand_id=$1",[demand.id]);
 const recovered=await call('site_admin_pool_publication_claim',[ADMIN,ADMIN,randomUUID(),2]);assert.equal(recovered[0].demandId,demand.id);assert.equal(recovered[0].publicationKey,publicationKey);assert.deepEqual(recovered[0].project,JSON.parse(serialized));assert(recovered[0].epoch>first[0].epoch);
});
