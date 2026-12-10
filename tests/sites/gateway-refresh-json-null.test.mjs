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
 VALUES($1,$2,'inrcy.fr','verified',128,$3,$4,$5,$6,0,clock_timestamp(),$7)`,['inrcyqa'+name+'.cluster100.hosting.ovh.net','/home/inrcyqa'+name,16000*MiB,256*MiB,100*MiB,1000*MiB,H(name+'hosting')]);
 await db.query(`INSERT INTO site_admin_pilot.site_sql_authorities(id,provider,resource_key,host,port,namespace_mode,control_principal_hash,identity_fingerprint,control_secret_ref,state,ownership_proof_hash,tls_verified,max_slots,schema_budget_bytes,provider_quota_bytes,schema_headroom_bytes,server_headroom_bytes,slot_budget_bytes,slot_table_budget,schema_table_limit,observed_schema_bytes,observed_server_bytes,observed_tables,observed_at,observation_proof_hash,hosting_key,health_state,health_observed_at,health_proof_hash)
 VALUES($1,'ovh-web-cloud-databases',$2,$3,3306,'database_per_site',$4,$5,'INRCY_WCD_CONTROL_CREDENTIALS','verified',$6,true,64,$7,$8,$9,$9,$10,14,1000,0,$11,0,clock_timestamp(),$6,$12,'healthy',clock_timestamp(),$6)`,[id,'fixture-wcd-'+name,name+'.local.test',H(name+'control'),H(name+'fp'),H(name+'storage'),4000*MiB,8192*MiB,256*MiB,50*MiB,1000*MiB,'inrcyqa'+name+'.cluster100.hosting.ovh.net']);
 await db.query(`UPDATE site_admin_pilot.site_sql_authorities SET provisioning_enabled=true,memory_limit_bytes=$2,memory_headroom_bytes=$3,worker_memory_budget_bytes=$4,connection_limit=100,connection_headroom=8,worker_connection_budget=2,observed_memory_bytes=$5,observed_memory_limit_bytes=$2,observed_connections=1,observed_connection_limit=100,runtime_observed_at=clock_timestamp(),runtime_proof_hash=$6 WHERE id=$1`,[id,2048*MiB,1024*MiB,128*MiB,512*MiB,H(name+'runtime')]);
}
async function seedDemand(account=ADMIN){const key=randomUUID();return (await call('site_sql_pool_request',[account,account,key,H(key+'request'),H(key+'project'),null,null,null])).id;}
let originalCore,originalWrapper;const correction=readFileSync(path.join(ROOT,'supabase/migrations/20261210093724_site_admin_gateway_refresh_json_null.sql'),'utf8');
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
 await db.exec(readFileSync(path.join(BASE,'supabase/migrations/20261209224544_site_admin_single_pool_run.sql'),'utf8'));
 await db.exec(readFileSync(path.join(BASE,'supabase/migrations/20261209230358_site_admin_two_host_queue.sql'),'utf8'));
 const memoryName=readdirSync(path.join(BASE,'supabase/migrations')).find(name=>name.endsWith('_site_admin_global_memory_margin.sql'));
 const memoryPath=process.env.SITE_MEMORY_MIGRATION_PATH??(memoryName?path.join(BASE,'supabase/migrations',memoryName):path.resolve(ROOT,'../../memory-global-margin/app/supabase/migrations/20261209231614_site_admin_global_memory_margin.sql'));
 await db.exec(readFileSync(memoryPath,'utf8'));
 const adaptiveName=readdirSync(path.join(BASE,'supabase/migrations')).filter(name=>name.endsWith('_site_admin_adaptive_queue_recovery.sql')).sort().at(-1);
 await db.exec(readFileSync(path.join(BASE,'supabase/migrations',adaptiveName),'utf8'));
 const sslName=readdirSync(path.join(BASE,'supabase/migrations')).find(n=>n.endsWith('_site_admin_implicit_ssl_attach.sql'));await db.exec(readFileSync(path.join(BASE,'supabase/migrations',sslName),'utf8'));
 await db.exec(readFileSync(path.join(BASE,'supabase/migrations/20261210025402_site_admin_gateway_read_json_null.sql'),'utf8'));
 originalCore=await value("SELECT pg_get_functiondef('site_admin_pilot.site_ssl_before_gateway_finish(uuid,uuid,text,jsonb)'::regprocedure)");originalWrapper=await value("SELECT pg_get_functiondef('site_admin_pilot.site_native_gateway_finish(uuid,uuid,text,jsonb)'::regprocedure)");
});
beforeEach(async()=>{await db.exec(correction);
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
 const placement={hostingKey:'inrcyqa'+name+'.cluster100.hosting.ovh.net',root:'/home/inrcyqa'+name+'/inrcy-site-'+j.slotId,technicalUrl:'https://s-'+j.slotId.replaceAll('-','')+'.inrcy.fr/',proofHash:H(j.slotId+'placement'),resourceKey:H(j.slotId+'resource')};
 return await call('site_sql_pool_bind_placement',[j.slotId,j.epoch,j.fence,j.version,placement]);
}

const effectRow=async(j,key='ovh:'+randomUUID().replaceAll('-',''),operation='ovh',slot=j.slotId)=>{
 const nonce=randomUUID().replaceAll('-','');return call('site_native_gateway_begin',[j.authorityId,nonce,H(nonce),key,H(key),operation,slot]);
};
const finish=(j,b,state='completed',result=null,role='service_role')=>call('site_native_gateway_finish',[j.authorityId,b.id,state,result],role);
test('baseline rejects void refresh ACK; correction stores JSON null and preserves completed replay/wrapper',async()=>{
 await configureAdaptive();const j=await job(),b=await effectRow(j,j.operationId+':ovh:refreshZone');await db.exec(originalCore);
 await assert.rejects(finish(j,b),/SITE_SQL_GATEWAY_INVALID_REQUEST/);assert.equal((await one('SELECT state FROM site_admin_pilot.site_native_gateway_effects WHERE id=$1',[b.id])).state,'processing');
 await db.exec(correction);assert.equal(await finish(j,b),true);const before=await one('SELECT state,result IS NULL sql_null,jsonb_typeof(result)kind,completed_at FROM site_admin_pilot.site_native_gateway_effects WHERE id=$1',[b.id]);assert.equal(before.state,'completed');assert.equal(before.sql_null,false);assert.equal(before.kind,'null');
 assert.equal(await finish(j,b),true);assert.deepEqual(await one('SELECT state,result IS NULL sql_null,jsonb_typeof(result)kind,completed_at FROM site_admin_pilot.site_native_gateway_effects WHERE id=$1',[b.id]),before);
 await assert.rejects(finish(j,b,'completed',{changed:true}),/REPLAY_CONFLICT/);await assert.rejects(effectRow(j,j.operationId+':ovh:refreshZone','ovh',j.slotId).then(()=>call('site_native_gateway_begin',[j.authorityId,randomUUID().replaceAll('-',''),H('new-request'),j.operationId+':ovh:refreshZone',H('changed-payload'),'ovh',j.slotId])),/REPLAY_CONFLICT/);
 assert.equal(await value("SELECT pg_get_functiondef('site_admin_pilot.site_native_gateway_finish(uuid,uuid,text,jsonb)'::regprocedure)"),originalWrapper);
});
test('only exact owned refresh mutation gains NULL allowance; old unknown and all other boundaries remain',async()=>{
 await configureAdaptive();const j=await job(),foreign=await job(B);
 const allowedRead=await effectRow(j);assert.equal(await finish(j,allowedRead),true);
 for(const[key,operation,slot]of[[j.operationId+':ovh:createDB','ovh',j.slotId],[j.operationId+':ovh:runtimeGrant','ovh',j.slotId],[j.operationId+':ovh:controlGrant','ovh',j.slotId],[j.operationId+':ovh:createUser','ovh',j.slotId],[j.operationId+':ovh:dnsA','ovh',j.slotId],['quotaRefresh:'+randomUUID(),'ovh',null],[j.operationId+':qualify','qualify',j.slotId],[randomUUID()+':ovh:refreshZone','ovh',j.slotId],[j.operationId+':ovh:refreshZoneExtra','ovh',j.slotId],[j.operationId.toUpperCase()+':ovh:refreshZone','ovh',j.slotId],[j.operationId+':ovh:refreshZone','ovh',null]]){
  const b=await effectRow(j,key,operation,slot);await assert.rejects(finish(j,b),/INVALID_REQUEST/);assert.equal(await value('SELECT state FROM site_admin_pilot.site_native_gateway_effects WHERE id=$1',[b.id]),'processing');
 }
 const wrongSlot=await effectRow(j,foreign.operationId+':ovh:refreshZone');await db.query('UPDATE site_admin_pilot.site_native_gateway_effects SET slot_id=$2 WHERE id=$1',[wrongSlot.id,foreign.slotId]);await assert.rejects(finish(j,wrongSlot),/INVALID_REQUEST/);
 const unknownJob=await job(),b=await effectRow(unknownJob,unknownJob.operationId+':ovh:refreshZone');assert.equal(await finish(unknownJob,b,'unknown'),true);await assert.rejects(finish(unknownJob,b),/OUTCOME_UNKNOWN/);assert.equal(await value('SELECT state FROM site_admin_pilot.site_native_gateway_effects WHERE id=$1',[b.id]),'unknown');
 for(const role of['anon','authenticated'])await assert.rejects(finish(j,b,'completed',null,role),/permission denied/);
 const ssl=await effectRow(j,j.operationId+':ovh:attach');await assert.rejects(finish(j,ssl),/SSL_PROTOCOL_REQUIRED/);
});
const require=createRequire(path.join(BASE,'package.json')),ts=require('typescript');
function actualModules(stubs={}){const cache=new Map();function load(relative){let key=relative.replaceAll('\\','/');if(!path.extname(key))key+='.ts';if(cache.has(key))return cache.get(key).exports;const overlay=path.join(ROOT,key),file=existsSync(overlay)?overlay:path.join(BASE,key),m={exports:{}};cache.set(key,m);const compiled=ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText;new Function('module','exports','require',compiled)(m,m.exports,id=>{if(Object.hasOwn(stubs,id))return stubs[id];if(id==='server-only')return{};if(id.startsWith('@/'))return load(id.slice(2));if(id.startsWith('.'))return load(path.posix.normalize(path.posix.join(path.posix.dirname(key),id)));return require(id);});return m.exports;}return load;}
async function serviceFixture({status=200,networkFailure=false,httpError=false,clockVoid=false}={}){
 await configureAdaptive();const j=await job(),events=[],counts={post:0,clock:0};
 const client={rpc(name,args){events.push({name,args});return{abortSignal:async()=>{try{return{data:await call(name,Object.values(args)),error:null};}catch(e){return{data:null,error:{message:e.message}};}}};},from(table){assert.equal(table,'site_native_gateway_effects');const filters={};return{select(){return this;},eq(k,v){filters[k]=v;return this;},abortSignal(){return this;},async maybeSingle(){try{return{data:await one('SELECT id,payload_hash,operation,slot_id,state,result FROM site_admin_pilot.site_native_gateway_effects WHERE authority_id=$1 AND effect_key=$2',[filters.authority_id,filters.effect_key])??null,error:null};}catch(e){return{data:null,error:{message:e.message}};}}};}};
 const load=actualModules({'./siteAdminDatabase':{siteAdminDatabase:client},'./nativeGatewayQualification':{},'./sslMonitor':{}}),api=load('lib/sites/nativeGatewayService.ts'),store=load('lib/sites/nativeGatewayStore.ts'),ovh=load('lib/sites/nativeGatewayOvh.ts');
 const authority=await one('SELECT id,resource_key,hosting_key,identity_fingerprint,state,namespace_mode FROM site_admin_pilot.site_sql_authorities WHERE id=$1',[j.authorityId]),principal={authorityId:j.authorityId,resourceKey:authority.resource_key,hostingKey:authority.hosting_key,identityFingerprint:authority.identity_fingerprint,zone:'inrcy.fr',sslMode:'per-domain',controlUser:'fixture'};
 const secret={applicationKey:'SYNTHETIC_APP',applicationSecret:'SYNTHETIC_SECRET',consumerKey:'SYNTHETIC_CONSUMER'};
 const fetcher=async(url,init)=>{if(url==='https://api.eu.ovhcloud.com/1.0/auth/time'){counts.clock++;assert.equal(init.method,'GET');return clockVoid?new Response(null,{status:204}):Response.json(Math.floor(Date.now()/1000));}assert.equal(url,'https://api.eu.ovhcloud.com/1.0/domain/zone/inrcy.fr/refresh');assert.equal(init.method,'POST');assert.equal(Object.hasOwn(init,'body'),false);counts.post++;if(networkFailure)throw new TypeError('synthetic network outcome unknown');if(httpError)return Response.json({code:'SYNTHETIC_PROVIDER_ERROR'},{status:500});return status===204?new Response(null,{status:204}):Response.json(null);};
 const d={authority:async()=>authority,assertLease:store.nativeGatewayAssertLease,ovhSecret:()=>secret,peek:store.nativeGatewayPeek,begin:store.nativeGatewayBegin,finish:store.nativeGatewayFinish,ovhFetch:(credentials,plan,signal)=>ovh.nativeGatewayOvhFetch(credentials,plan,signal,fetcher)};
 const envelope={version:1,authorityId:j.authorityId,requestId:randomUUID().replaceAll('-',''),operation:'ovh',payload:{action:'refreshZone',slotId:j.slotId,lease:{epoch:j.epoch,leaseId:j.fence,jobVersion:j.version,expiresAt:j.leaseExpiresAt}}};
 return{j,counts,events,load,ovh,secret,envelope,run:()=>api.processNativeGateway(envelope,principal,H('request'),new AbortController().signal,d)};
}
for(const status of[200,204])test('real service/store/RPC handles refreshZone HTTP'+status+' void, keeps JSON null and replays with zero extra POST',async()=>{
 const f=await serviceFixture({status});assert.equal(await f.run(),null);assert.equal(f.counts.post,1);const b=f.events.find(e=>e.name==='site_native_gateway_begin');
 assert.equal(b.args.p_effect_key,f.j.operationId+':ovh:refreshZone');const r=await one('SELECT state,result IS NULL sql_null,jsonb_typeof(result)kind,completed_at FROM site_admin_pilot.site_native_gateway_effects WHERE effect_key=$1',[b.args.p_effect_key]);assert.equal(r.state,'completed');assert.equal(r.sql_null,false);assert.equal(r.kind,'null');assert.equal(f.events.find(e=>e.name==='site_native_gateway_finish').args.p_result,null);
 assert.equal(await f.run(),null);assert.equal(f.counts.post,1);assert.deepEqual(await one('SELECT state,result IS NULL sql_null,jsonb_typeof(result)kind,completed_at FROM site_admin_pilot.site_native_gateway_effects WHERE effect_key=$1',[b.args.p_effect_key]),r);
});
for(const mode of['networkFailure','httpError'])test('real service '+mode+' remains unknown and cannot replay a provider POST',async()=>{
 const f=await serviceFixture({[mode]:true});await assert.rejects(f.run(),/SITE_SQL_GATEWAY_OUTCOME_UNKNOWN/);assert.equal(f.counts.post,1);const key=f.j.operationId+':ovh:refreshZone';assert.equal(await value('SELECT state FROM site_admin_pilot.site_native_gateway_effects WHERE effect_key=$1',[key]),'unknown');await assert.rejects(f.run(),/SITE_SQL_GATEWAY_OUTCOME_UNKNOWN/);assert.equal(f.counts.post,1);
});
test('void auth clock is rejected before POST and non-refresh absent reader remains refused',async()=>{
 const f=await serviceFixture({clockVoid:true});await assert.rejects(f.run(),/SITE_SQL_GATEWAY_PROVIDER_UNAVAILABLE/);assert.equal(f.counts.post,0);
 const plan={action:'createDB',method:'POST',path:'/hosting/privateDatabase/fixture/database',body:{databaseName:'synthetic'},allow404:false,mutation:true,resultFields:[],fqdn:null,schemaName:'synthetic'};let posts=0;
 await assert.rejects(f.ovh.nativeGatewayOvhFetch(f.secret,plan,new AbortController().signal,async(url)=>url.endsWith('/auth/time')?Response.json(Math.floor(Date.now()/1000)):(posts++,new Response(null,{status:204}))),/SITE_SQL_GATEWAY_PROVIDER_UNAVAILABLE/);assert.equal(posts,1);
});
