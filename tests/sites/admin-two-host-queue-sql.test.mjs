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
});
beforeEach(async()=>{
 await db.exec(`TRUNCATE site_admin_pilot.site_admin_pool_runs,site_admin_pilot.site_sql_pool_demands,site_admin_pilot.site_sql_pool_claims,site_admin_pilot.site_sql_pool_refills,site_admin_pilot.site_sql_pool_slots,site_admin_pilot.site_sql_authorities,site_admin_pilot.site_sql_hosting_resources,site_admin_pilot.site_wordpress_pool,public.profiles,public.inrcy_account_members,public.inrcy_accounts,auth.users CASCADE;`);
 await db.query('INSERT INTO auth.users VALUES($1),($2)',[ADMIN,OTHER]);await db.query('INSERT INTO public.inrcy_accounts VALUES($1),($2)',[ADMIN,OTHER]);
 await db.query("INSERT INTO public.profiles VALUES($1,'admin'),($2,'admin')",[ADMIN,OTHER]);await db.query("INSERT INTO public.inrcy_account_members VALUES($1,$1,'owner',true),($2,$2,'owner',true)",[ADMIN,OTHER]);
 await seedAuthority(A);await seedAuthority(B);demandId=await seedDemand();
});
after(()=>db.close());

const next=authority=>call('site_admin_pool_prepare_next',[ADMIN,ADMIN,authority]);
const claimPlan=(plan,worker=randomUUID())=>call('site_admin_pool_claim',[plan.accountId,plan.actorId,plan.demandId,plan.authorityId,plan.slotId,worker]);
async function twoSyntheticAccounts(){
 // Local fixture only: open exactly two known synthetic owner/admin pairs.
 // No capacity/lease function, ACL, RLS or runtime margin is replaced.
 await db.exec(`DO $$DECLARE c record;BEGIN FOR c IN SELECT n.nspname,t.relname,x.conname FROM pg_constraint x JOIN pg_class t ON t.oid=x.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname='site_admin_pilot' AND x.contype='c' AND pg_get_constraintdef(x.oid)LIKE '%636340f6-2017-4b1c-b698-49b3e1c7c482%' LOOP EXECUTE format('ALTER TABLE %I.%I DROP CONSTRAINT %I',c.nspname,c.relname,c.conname);END LOOP;END;$$;
 CREATE OR REPLACE FUNCTION site_admin_pilot.assert_admin_scope(p_account_id uuid DEFAULT '636340f6-2017-4b1c-b698-49b3e1c7c482',p_actor_id uuid DEFAULT '636340f6-2017-4b1c-b698-49b3e1c7c482') RETURNS void LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$BEGIN
 IF p_account_id IS DISTINCT FROM p_actor_id OR p_account_id NOT IN('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'::uuid) OR NOT EXISTS(SELECT 1 FROM public.profiles p JOIN public.inrcy_account_members m ON m.auth_user_id=p.user_id WHERE p.user_id=p_actor_id AND p.role='admin' AND m.account_id=p_account_id AND m.role='owner' AND m.is_default IS TRUE) THEN RAISE EXCEPTION 'SYNTHETIC_SCOPE_DENIED' USING ERRCODE='42501';END IF;END;$$;
 CREATE OR REPLACE FUNCTION site_admin_pilot.site_sql_pool_demand_eligible(p_account_id uuid,p_actor_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$SELECT coalesce(p_account_id=p_actor_id AND p_account_id IN('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'::uuid) AND EXISTS(SELECT 1 FROM public.profiles p JOIN public.inrcy_account_members m ON m.auth_user_id=p.user_id WHERE p.user_id=p_actor_id AND p.role='admin' AND m.account_id=p_account_id AND m.role='owner' AND m.is_default IS TRUE),false);$$;`);
}
test('default production eligibility still rejects every non-pilot account after the additive migration',async()=>{
 await assert.rejects(call('site_admin_pool_prepare_next',[OTHER,OTHER,A]),e=>e.code==='42501');
 assert.equal(await value('SELECT site_admin_pilot.site_sql_pool_demand_eligible($1,$1)',[OTHER]),false);
 for(const role of ['anon','authenticated'])await assert.rejects(call('site_admin_pool_prepare_next',[ADMIN,ADMIN,A],role),e=>e.code==='42501');
 const checks=await rows("SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conrelid='site_admin_pilot.site_admin_pool_runs'::regclass AND contype='c'");
 assert.equal(checks.length,2);
 assert(checks.some(c=>c.definition==='CHECK ((actor_id = account_id))'));
 assert(checks.some(c=>c.definition==="CHECK ((account_id = '636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid))"));
});
test('unchanged pilot CHECKs allow two durable admin demands and two hosting leases without any synthetic authorization opening',async()=>{
 const secondId=await seedDemand(ADMIN),pa=await next(A),pb=await next(B);
 assert.deepEqual(new Set([pa.demandId,pb.demandId]),new Set([demandId,secondId]));
 assert.equal(pa.accountId,ADMIN);assert.equal(pb.accountId,ADMIN);
 assert(await claimPlan(pa));assert(await claimPlan(pb));
 assert.equal(await value("SELECT count(*)::int FROM site_admin_pilot.site_sql_pool_slots WHERE lease_expires_at>clock_timestamp()"),2);
 const checks=await rows("SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conrelid='site_admin_pilot.site_admin_pool_runs'::regclass AND contype='c'");
 assert.equal(checks.length,2);assert(checks.some(c=>c.definition.includes(ADMIN)));
 assert.equal(await value('SELECT site_admin_pilot.site_sql_pool_demand_eligible($1,$1)',[OTHER]),false);
});
test('a configured 256MiB worker envelope and zero fixed SQL headroom admits the measured baseline without adding 512MiB constants',async()=>{
 await db.query('UPDATE site_admin_pilot.site_sql_authorities SET memory_headroom_bytes=0,worker_memory_budget_bytes=$1,observed_memory_bytes=$2',[256*MiB,1371168309]);
 await seedDemand(ADMIN);const pa=await next(A),pb=await next(B);assert.equal(pa.status,'planned');assert.equal(pb.status,'planned');
 assert(await claimPlan(pa));assert(await claimPlan(pb));
 for(const row of await rows('SELECT memory_headroom_bytes,worker_memory_budget_bytes FROM site_admin_pilot.site_sql_authorities')){assert.equal(Number(row.memory_headroom_bytes),0);assert.equal(Number(row.worker_memory_budget_bytes),256*MiB);}
});
test('two eligible test accounts claim two different hostings at once, with global2 and hosting1 durable limits',async()=>{
 await twoSyntheticAccounts();await seedDemand(OTHER);
 const pa=await next(A),pb=await next(B);assert.equal(pa.status,'planned');assert.equal(pb.status,'planned');assert.notEqual(pa.accountId,pb.accountId);assert.notEqual(pa.slotId,pb.slotId);
 const claimed=await Promise.all([claimPlan(pa),claimPlan(pb)]);assert(claimed.every(Boolean));
 assert.equal(await value("SELECT count(*)::int FROM site_admin_pilot.site_sql_pool_slots WHERE lease_expires_at>clock_timestamp()"),2);
 assert.deepEqual((await rows("SELECT a.hosting_key,count(*)::int n FROM site_admin_pilot.site_sql_pool_slots s JOIN site_admin_pilot.site_sql_authorities a ON a.id=s.authority_id WHERE s.lease_expires_at>clock_timestamp() GROUP BY a.hosting_key")).map(r=>r.n),[1,1]);
 assert.equal(await claimPlan(pa),null);assert.equal(await claimPlan(pb),null);
 assert.equal(await value('SELECT count(*)::int FROM site_admin_pilot.site_sql_pool_slots'),2);
 assert.equal(await value('SELECT count(*)::int FROM site_admin_pilot.site_sql_pool_refills'),0);
});
test('one unhealthy hosting cannot enqueue; the shared queue uses the healthy hosting without overclaiming it',async()=>{
 await twoSyntheticAccounts();await seedDemand(OTHER);
 await db.query('UPDATE site_admin_pilot.site_sql_authorities SET observed_memory_bytes=$2 WHERE id=$1',[A,1371168309]);
 assert.equal((await next(A)).status,'waiting_capacity');const plan=await next(B);assert.equal(plan.status,'planned');assert(await claimPlan(plan));
 const again=await next(B);assert(['busy','planned','waiting_capacity'].includes(again.status));if(again.status==='planned')assert.equal(await claimPlan(again),null);
 assert.equal(await value('SELECT count(*)::int FROM site_admin_pilot.site_sql_pool_slots'),1);
 assert.equal(await value('SELECT count(*)::int FROM site_admin_pilot.site_sql_pool_slots WHERE authority_id=$1',[A]),0);
});
test('two authorities sharing one hosting still get at most one active worker',async()=>{
 await twoSyntheticAccounts();await seedDemand(OTHER);
 await db.query('UPDATE site_admin_pilot.site_sql_authorities SET hosting_key=$2 WHERE id=$1',[B,'hosting-a.local.test']);
 const pa=await next(A),pb=await next(B);assert(await claimPlan(pa));assert.equal(await claimPlan(pb),null);
 assert.equal(await value('SELECT count(*)::int FROM site_admin_pilot.site_sql_pool_claims'),1);
});
test('unknown outcome stays on its original slot; another eligible demand can use the second hosting',async()=>{
 await twoSyntheticAccounts();await seedDemand(OTHER);const pa=await next(A),worker=randomUUID(),first=await claimPlan(pa,worker),pb=await next(B);
 assert.notEqual(pb.demandId,pa.demandId);assert(await claimPlan(pb));
 await db.query("UPDATE site_admin_pilot.site_sql_pool_slots SET lease_expires_at=clock_timestamp()-interval '1 second',version=version+1 WHERE id=$1",[pa.slotId]);
 const recovered=await claimPlan(pa);assert.equal(recovered.slotId,first.slotId);assert.equal(recovered.operationId,first.operationId);assert(recovered.epoch>first.epoch);
 await assert.rejects(claimPlan(pa,worker),/SITE_SQL_LEASE_CONFLICT/);assert.equal(await value('SELECT count(*)::int FROM site_admin_pilot.site_sql_pool_slots'),2);
});
test('an expired unsettled job still blocks a new demand on that hosting; recovery keeps the original slot',async()=>{
 await twoSyntheticAccounts();const pa=await next(A);await claimPlan(pa);const secondId=await seedDemand(OTHER);
 await db.query("UPDATE site_admin_pilot.site_sql_pool_slots SET lease_expires_at=clock_timestamp()-interval '1 second',version=version+1 WHERE id=$1",[pa.slotId]);
 const denied=await call('site_admin_pool_prepare',[OTHER,OTHER,secondId,A]);assert.equal(denied.status,'busy');assert.equal(denied.slotId,null);
 const recovery=await next(A);assert.equal(recovery.demandId,pa.demandId);assert.equal(recovery.slotId,pa.slotId);assert(await claimPlan(recovery));
 assert.equal(await value('SELECT count(*)::int FROM site_admin_pilot.site_sql_pool_slots'),1);
});
test('a known blocked old demand is not a permanent account lock; a new explicit intent can be scheduled',async()=>{
 const old=await next(A);await db.query("UPDATE site_admin_pilot.site_sql_pool_slots SET phase='blocked',version=version+1 WHERE id=$1",[old.slotId]);
 const freshId=await seedDemand(),fresh=await next(A);assert.equal(fresh.demandId,freshId);assert.notEqual(fresh.slotId,old.slotId);
 assert.equal(await value('SELECT count(*)::int FROM site_admin_pilot.site_admin_pool_runs WHERE account_id=$1',[ADMIN]),2);
 assert.deepEqual(await one('SELECT target_free_slots,minimum_free_ready,global_max_parallel FROM site_admin_pilot.site_sql_pool_policy'),{target_free_slots:50,minimum_free_ready:10,global_max_parallel:2});
});
