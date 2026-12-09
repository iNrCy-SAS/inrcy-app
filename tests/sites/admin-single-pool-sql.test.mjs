/* Real PostgreSQL/WASM semantics. No remote DB, OVH, DNS or paid service.
 * One PGlite session verifies durable lease exclusivity, not multi-session lock scheduling. */
import { before, beforeEach, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
async function seedDemand(){const key=randomUUID();return (await call('site_sql_pool_request',[ADMIN,ADMIN,key,H(key+'request'),H(key+'project'),null,null,null])).id;}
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
});
beforeEach(async()=>{
 await db.exec(`TRUNCATE site_admin_pilot.site_admin_pool_runs,site_admin_pilot.site_sql_pool_demands,site_admin_pilot.site_sql_pool_claims,site_admin_pilot.site_sql_pool_refills,site_admin_pilot.site_sql_pool_slots,site_admin_pilot.site_sql_authorities,site_admin_pilot.site_sql_hosting_resources,site_admin_pilot.site_wordpress_pool,public.profiles,public.inrcy_account_members,public.inrcy_accounts,auth.users CASCADE;`);
 await db.query('INSERT INTO auth.users VALUES($1),($2)',[ADMIN,OTHER]);await db.query('INSERT INTO public.inrcy_accounts VALUES($1),($2)',[ADMIN,OTHER]);
 await db.query("INSERT INTO public.profiles VALUES($1,'admin'),($2,'admin')",[ADMIN,OTHER]);await db.query("INSERT INTO public.inrcy_account_members VALUES($1,$1,'owner',true),($2,$2,'owner',true)",[ADMIN,OTHER]);
 await seedAuthority(A);await seedAuthority(B);demandId=await seedDemand();
});
after(()=>db.close());

test('one durable demand queues at most one slot on the chosen authority; fleet policy and ensure remain untouched',async()=>{
 const results=await Promise.all(Array.from({length:6},()=>prepare()));assert(results.every(r=>r.status==='planned'&&r.slotId===results[0].slotId));
 assert.equal(await value('SELECT count(*)::int FROM site_admin_pilot.site_sql_pool_slots'),1);
 assert.equal(await value('SELECT count(*)::int FROM site_admin_pilot.site_sql_pool_slots WHERE authority_id=$1',[B]),0);
 assert.deepEqual(await one('SELECT target_free_slots,minimum_free_ready,global_max_parallel FROM site_admin_pilot.site_sql_pool_policy'),{target_free_slots:50,minimum_free_ready:10,global_max_parallel:2});
 assert.equal(await value("SELECT pg_get_functiondef('site_admin_pilot.site_sql_pool_ensure(uuid,uuid)'::regprocedure)"),originalEnsure);
});
test('every RPC rejects other accounts/actors and browser roles; no SECURITY DEFINER escape',async()=>{
 const {slotId}=await prepare();
 for(const [name,args] of [
  ['site_admin_pool_prepare',[OTHER,OTHER,demandId,A]],['site_admin_pool_prepare',[ADMIN,OTHER,demandId,A]],
  ['site_admin_pool_claim',[OTHER,OTHER,demandId,A,slotId,randomUUID()]],['site_admin_pool_resume',[OTHER,OTHER,demandId]],
 ])await assert.rejects(call(name,args),e=>e.code==='42501');
 for(const role of ['anon','authenticated']){
  await assert.rejects(call('site_admin_pool_prepare',[ADMIN,ADMIN,demandId,A],role),e=>e.code==='42501');
  assert.equal(await value('SELECT has_table_privilege($1,\'site_admin_pilot.site_admin_pool_runs\',\'SELECT\')',[role]),false);
 }
 for(const f of await rows("SELECT prosecdef,proconfig FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='site_admin_pilot' AND p.proname LIKE 'site_admin_pool_%'")){assert.equal(f.prosecdef,false);assert(f.proconfig.includes('search_path=""'));}
});
test('overlapping runner calls can hold only one provisioning lease and never claim a second slot',async()=>{
 const {slotId}=await prepare(),jobs=await Promise.all([claim(slotId),claim(slotId)]);assert.equal(jobs.filter(Boolean).length,1);
 assert.equal(jobs.find(Boolean).slotId,slotId);assert.equal(await value('SELECT count(*)::int FROM site_admin_pilot.site_sql_pool_claims'),1);
 assert.equal(await value("SELECT count(*)::int FROM site_admin_pilot.site_sql_pool_slots WHERE phase IN('provisioning','verifying','reconciling') AND lease_expires_at>clock_timestamp()"),1);
});
test('slot, authority and persisted demand cannot be substituted; blocked work never creates a replacement',async()=>{
 const {slotId}=await prepare();await assert.rejects(claim(randomUUID()),/SITE_SQL_CONFLICT/);await assert.rejects(claim(slotId,randomUUID(),B),/SITE_SQL_CONFLICT/);
 await assert.rejects(prepare(B),/SITE_SQL_CONFLICT/);await assert.rejects(prepare(A,await seedDemand()),/SITE_SQL_CONFLICT/);
 await db.query("UPDATE site_admin_pilot.site_sql_pool_slots SET phase='blocked',version=version+1 WHERE id=$1",[slotId]);await assert.rejects(prepare(),/SITE_SQL_RECONCILIATION_REQUIRED/);
 assert.equal(await value('SELECT count(*)::int FROM site_admin_pilot.site_sql_pool_slots'),1);
});
test('RAM above the configured headroom, stale metrics and disabled provisioning refuse before a slot is inserted',async()=>{
 for(const patch of ["observed_memory_bytes=1371168309","runtime_observed_at=clock_timestamp()-interval '10 minutes'","provisioning_enabled=false"]){
  await db.query('UPDATE site_admin_pilot.site_sql_authorities SET '+patch+' WHERE id=$1',[A]);await assert.rejects(prepare(),/SITE_SQL_CAPACITY_UNAVAILABLE/);
  assert.equal(await value('SELECT count(*)::int FROM site_admin_pilot.site_sql_pool_slots'),0);
  await db.query('UPDATE site_admin_pilot.site_sql_authorities SET observed_memory_bytes=$2,runtime_observed_at=clock_timestamp(),provisioning_enabled=true WHERE id=$1',[A,512*MiB]);
 }
});
test('capacity is checked again at claim; a queued slot is not permission to exceed RAM or connection margins',async()=>{
 const {slotId}=await prepare();await db.query('UPDATE site_admin_pilot.site_sql_authorities SET observed_memory_bytes=$2 WHERE id=$1',[A,1371168309]);
 await assert.rejects(claim(slotId),/SITE_SQL_CAPACITY_UNAVAILABLE/);assert.equal(await value('SELECT count(*)::int FROM site_admin_pilot.site_sql_pool_claims'),0);
 assert.equal(await value('SELECT phase FROM site_admin_pilot.site_sql_pool_slots WHERE id=$1',[slotId]),'queued');
});
test('an expired attempt resumes the same slot with a new fence; the old worker cannot reclaim it',async()=>{
 const {slotId}=await prepare(),worker=randomUUID(),first=await claim(slotId,worker);
 await db.query("UPDATE site_admin_pilot.site_sql_pool_slots SET lease_expires_at=clock_timestamp()-interval '1 second',version=version+1 WHERE id=$1",[slotId]);
 const second=await claim(slotId);assert.equal(second.slotId,slotId);assert(second.epoch>first.epoch);assert.notEqual(second.fence,first.fence);
 await assert.rejects(claim(slotId,worker),/SITE_SQL_LEASE_CONFLICT/);assert.equal(await value('SELECT count(*)::int FROM site_admin_pilot.site_sql_pool_slots'),1);
});
test('targeted resume retains the exact demand and never invokes the global refill or publication claim',async()=>{
 const {slotId}=await prepare(),r=await call('site_admin_pool_resume',[ADMIN,ADMIN,demandId]);assert.equal(r.id,demandId);assert.equal(r.status,'waiting');
 assert.equal(await value('SELECT count(*)::int FROM site_admin_pilot.site_sql_pool_slots'),1);assert.equal(await value('SELECT count(*)::int FROM site_admin_pilot.site_sql_pool_refills'),0);
 assert.equal(await value('SELECT count(*)::int FROM site_admin_pilot.site_sql_pool_publication_claims'),0);assert.equal((await prepare()).slotId,slotId);
 await assert.rejects(call('site_admin_pool_resume',[ADMIN,ADMIN,randomUUID()]),e=>e.code==='42501');
});
