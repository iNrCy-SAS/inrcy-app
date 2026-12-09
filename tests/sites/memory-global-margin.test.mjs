/* Local PostgreSQL semantics and actual health parser; no network or remote action. */
import {before,after,test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {randomUUID,createHash} from 'node:crypto';
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const BASE=process.env.INRCY_TEST_REPO??ROOT;
const require=createRequire(path.join(BASE,'package.json')), {PGlite}=require('@electric-sql/pglite'), ts=require('typescript');
const db=new PGlite(),MiB=1024**2,ADMIN='636340f6-2017-4b1c-b698-49b3e1c7c482',A='5295077a-1456-4a30-af6d-20ee3a450f14';
const H=x=>createHash('sha256').update(x).digest('hex'),proof=H('runtime');
const one=async(s,a=[])=>(await db.query(s,a)).rows[0];
const value=async(s,a=[])=>Object.values(await one(s,a))[0];
const call=(name,args,role='service_role')=>db.transaction(async tx=>{await tx.exec('SET LOCAL ROLE '+role);return(await tx.query('SELECT site_admin_pilot.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') AS result',args)).rows[0].result;});
const config=(changes={})=>({memoryLimitBytes:2048*MiB,memoryHeadroomBytes:256*MiB,workerMemoryBudgetBytes:0,connectionLimit:100,connectionHeadroom:20,workerConnectionBudget:10,provisioningEnabled:true,maxParallel:1,...changes});
async function configure(changes={},role){return call('site_sql_pool_configure_runtime',[A,await value('SELECT version FROM site_admin_pilot.site_sql_authorities WHERE id=$1',[A]),randomUUID(),ADMIN,config(changes),proof],role);}
before(async()=>{
 await db.exec(`CREATE ROLE anon NOLOGIN;CREATE ROLE authenticated NOLOGIN;CREATE ROLE service_role NOLOGIN BYPASSRLS;
 CREATE SCHEMA auth;CREATE TABLE auth.users(id uuid PRIMARY KEY);CREATE TABLE public.inrcy_accounts(id uuid PRIMARY KEY);
 CREATE TABLE public.inrcy_account_members(account_id uuid,auth_user_id uuid,role text,is_default boolean);
 CREATE TABLE public.profiles(user_id uuid PRIMARY KEY,role text);CREATE TABLE public.subscriptions(user_id uuid PRIMARY KEY,plan text,status text,start_date date,end_date date);
 CREATE TABLE public.inrcy_account_subscriptions(account_id uuid,auth_user_id uuid,plan text,status text,start_date date,end_date date);
 GRANT USAGE ON SCHEMA public,auth TO service_role,anon,authenticated;
 GRANT SELECT,UPDATE ON public.inrcy_accounts,public.inrcy_account_members,public.profiles,public.subscriptions,public.inrcy_account_subscriptions TO service_role;`);
 await db.exec(fs.readFileSync(path.join(BASE,'supabase/migrations/20261209185947_site_admin_pilot_schema.sql'),'utf8'));
 const publicBefore=await value("SELECT md5(string_agg(pg_get_functiondef(p.oid),E'\\n' ORDER BY p.oid)) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.prokind='f'");
 await db.exec(fs.readFileSync(path.join(ROOT,'supabase/migrations/20261209232616_site_admin_global_memory_margin.sql'),'utf8'));
 assert.equal(await value("SELECT md5(string_agg(pg_get_functiondef(p.oid),E'\\n' ORDER BY p.oid)) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.prokind='f'"),publicBefore);
 await db.query('INSERT INTO auth.users VALUES($1);',[ADMIN]);await db.query('INSERT INTO public.inrcy_accounts VALUES($1)',[ADMIN]);await db.query("INSERT INTO public.profiles VALUES($1,'admin')",[ADMIN]);await db.query("INSERT INTO public.inrcy_account_members VALUES($1,$1,'owner',true)",[ADMIN]);
 await db.query(`INSERT INTO site_admin_pilot.site_sql_authorities(id,provider,resource_key,host,port,namespace_mode,control_principal_hash,identity_fingerprint,control_secret_ref,state,ownership_proof_hash,tls_verified,max_slots,schema_budget_bytes,provider_quota_bytes,schema_headroom_bytes,server_headroom_bytes,slot_budget_bytes,slot_table_budget,schema_table_limit,observed_schema_bytes,observed_server_bytes,observed_tables,observed_at,observation_proof_hash,health_state,health_observed_at,health_proof_hash)
 VALUES($1,'ovh-web-cloud-databases','fixture-wcd','fixture.local.test',3306,'database_per_site',$2,$3,'INRCY_WCD_CONTROL_CREDENTIALS','verified',$4,true,64,$5,$6,$7,$7,$8,14,1000,0,$9,0,clock_timestamp(),$4,'healthy',clock_timestamp(),$4)`,[A,H('control'),H('fp'),H('storage'),4000*MiB,8192*MiB,256*MiB,50*MiB,1000*MiB]);
 await db.query(`UPDATE site_admin_pilot.site_sql_authorities SET max_observation_age_seconds=180,provisioning_enabled=false,observed_memory_bytes=$2,observed_memory_limit_bytes=$3,observed_connections=1,observed_connection_limit=100,runtime_observed_at=clock_timestamp(),runtime_proof_hash=$4 WHERE id=$1`,[A,1313*MiB,2048*MiB,proof]);
});
after(()=>db.close());
test('1313 MiB observed with 256 MiB global margin admits zero-reservation policy and persists its event',async()=>{
 const r=await configure();assert.equal(r.provisioningEnabled,true);
 assert.deepEqual(await one('SELECT memory_headroom_bytes::float8 AS headroom,worker_memory_budget_bytes::float8 AS worker FROM site_admin_pilot.site_sql_authorities WHERE id=$1',[A]),{headroom:256*MiB,worker:0});
 assert.equal(await value('SELECT count(*)::int FROM site_admin_pilot.site_sql_pool_runtime_policy_events'),1);
});
test('1792 MiB exact boundary admitted, higher observed memory denied; positive historic budgets remain compatible',async()=>{
 await db.query('UPDATE site_admin_pilot.site_sql_authorities SET observed_memory_bytes=$2 WHERE id=$1',[A,1792*MiB]);await configure();
 await db.query('UPDATE site_admin_pilot.site_sql_authorities SET observed_memory_bytes=$2 WHERE id=$1',[A,1792*MiB+1]);await assert.rejects(configure(),/SITE_SQL_CAPACITY_UNAVAILABLE/);
 await db.query('UPDATE site_admin_pilot.site_sql_authorities SET observed_memory_bytes=$2 WHERE id=$1',[A,1313*MiB]);await configure({workerMemoryBudgetBytes:128*MiB});await configure();
 await assert.rejects(configure({workerMemoryBudgetBytes:-1}),/SITE_SQL_INVALID_REQUEST/);
 await assert.rejects(db.query('UPDATE site_admin_pilot.site_sql_authorities SET worker_memory_budget_bytes=-1 WHERE id=$1',[A]),e=>e.code==='23514');
});
test('stale measurements, SQL connections and browser roles remain enforced with zero RAM per creation',async()=>{
 await db.query("UPDATE site_admin_pilot.site_sql_authorities SET runtime_observed_at=clock_timestamp()-interval '181 seconds' WHERE id=$1",[A]);await assert.rejects(configure(),/SITE_SQL_OBSERVATION_REJECTED/);
 await db.query('UPDATE site_admin_pilot.site_sql_authorities SET runtime_observed_at=clock_timestamp(),observed_connections=71 WHERE id=$1',[A]);await assert.rejects(configure(),/SITE_SQL_CAPACITY_UNAVAILABLE/);
 await db.query('UPDATE site_admin_pilot.site_sql_authorities SET observed_connections=1 WHERE id=$1',[A]);
 for(const role of ['anon','authenticated'])await assert.rejects(configure({},role),e=>e.code==='42501');
 const fn=await one("SELECT prosecdef,proconfig FROM pg_proc WHERE oid='site_admin_pilot.site_sql_pool_configure_runtime(uuid,integer,uuid,uuid,jsonb,text)'::regprocedure");assert.equal(fn.prosecdef,false);assert(fn.proconfig.includes('search_path=""'));
});
function loadModules(){const cache=new Map();const load=key=>{if(!path.extname(key))key+='.ts';if(cache.has(key))return cache.get(key);const local=path.join(ROOT,key),file=fs.existsSync(local)?local:path.join(BASE,key),m={exports:{}};cache.set(key,m.exports);const js=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;new Function('module','exports','require',js)(m,m.exports,id=>id.startsWith('.')?load(path.posix.normalize(path.posix.join(path.posix.dirname(key),id))):require(id));return m.exports;};return load;}
test('health parser preserves zero and older positive budgets, rejects missing/negative values, retains staleness',()=>{
 const {parseCommonPoolHealthSnapshot:parse,evaluateCommonPoolHealth:evaluate}=loadModules()('lib/sites/commonPoolHealthPolicy.ts');
 const now=Date.now(),stamp=new Date(now).toISOString(),fixture=worker=>({global:{targetFreeSlots:50,minimumFreeReady:10,readyFree:0,inFlight:0,waiting:0,blocked:0,reconciling:0,publicationActivePermits:0,publicationQueuedPermits:0,publicationUnknownPermits:0,nativeActiveWorkers:0,combinedActiveWorkers:0,globalMaxParallel:2},hostings:[],authorities:[{id:A,resourceKey:'fixture',state:'verified',healthState:'healthy',healthObservedAt:stamp,observedAt:stamp,maxObservationAgeSeconds:180,observedServerBytes:1000*MiB,providerQuotaBytes:8192*MiB,serverHeadroomBytes:256*MiB,slotBudgetBytes:50*MiB,maxSlots:64,capacityFresh:true,canProvision:true,availableSlots:10,provisioningEnabled:true,canAllocate:true,runtimeConfigured:true,runtimeFresh:true,workerConfigured:true,runtimeObservedAt:stamp,memoryUsedBytes:1313*MiB,memoryLimitBytes:2048*MiB,memoryHeadroomBytes:256*MiB,workerMemoryBudgetBytes:worker,connectionsUsed:1,connectionLimit:100,connectionHeadroom:20,workerConnectionBudget:10,nativeActiveWorkers:0,publicationActivePermits:0,combinedActiveWorkers:0,maxParallel:1}]});
 for(const worker of [0,128*MiB,512*MiB])assert.equal(parse(fixture(worker)).authorities[0].workerMemoryBudgetBytes,worker);
 for(const worker of [null,undefined,-1])assert.equal(parse(fixture(worker)).authorities[0].workerMemoryBudgetBytes,null);
 const parsed=parse(fixture(0)),report=evaluate(parsed,{now});assert.equal(report.resources[0].runtime.workerConfigured,true);assert.equal(report.resources[0].runtime.workerMemoryBudgetBytes,0);assert(!report.findings.find(f=>f.code==='runtime_unconfigured').active);
 parsed.authorities[0].memoryUsedBytes=1792*MiB+1;assert(evaluate(parsed,{now}).findings.find(f=>f.code==='memory_pressure').active);
 parsed.authorities[0].runtimeObservedAt=new Date(now-181000).toISOString();assert.equal(evaluate(parsed,{now}).resources[0].runtime.fresh,false);
});
