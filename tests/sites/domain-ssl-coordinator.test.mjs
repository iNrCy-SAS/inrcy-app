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
import {seedReadyDomainGraph} from './fixtures/ready-domain-graph.mjs';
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
 await db.exec(readFileSync(path.join(BASE,'supabase/migrations/20261209224544_site_admin_single_pool_run.sql'),'utf8'));
 await db.exec(readFileSync(path.join(BASE,'supabase/migrations/20261209230358_site_admin_two_host_queue.sql'),'utf8'));
 const memoryName=readdirSync(path.join(BASE,'supabase/migrations')).find(name=>name.endsWith('_site_admin_global_memory_margin.sql'));
 const memoryPath=process.env.SITE_MEMORY_MIGRATION_PATH??(memoryName?path.join(BASE,'supabase/migrations',memoryName):path.resolve(ROOT,'../../memory-global-margin/app/supabase/migrations/20261209231614_site_admin_global_memory_margin.sql'));
 await db.exec(readFileSync(memoryPath,'utf8'));
 const adaptiveName=readdirSync(path.join(BASE,'supabase/migrations')).filter(name=>name.endsWith('_site_admin_adaptive_queue_recovery.sql')).sort().at(-1);
 await db.exec(readFileSync(path.join(BASE,'supabase/migrations',adaptiveName),'utf8'));
 const sslName=readdirSync(path.join(BASE,'supabase/migrations')).find(n=>n.endsWith('_site_admin_implicit_ssl_attach.sql'));await db.exec(readFileSync(path.join(BASE,'supabase/migrations',sslName),'utf8'));
 await db.exec(readFileSync(path.join(ROOT,'supabase/migrations/20261210013649_site_admin_domain_ssl_context.sql'),'utf8'));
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

const req=createRequire(path.join(BASE,'package.json')),ts=req('typescript');
const vm=await import('node:vm');
const loadCache=new Map();
function loadTs(relative){
 const name=relative.replaceAll('\\','/');if(loadCache.has(name))return loadCache.get(name).exports;
 const candidate=path.join(ROOT,name),file=existsSync(candidate)?candidate:path.join(BASE,name),compiled={exports:{}};loadCache.set(name,compiled);
 const code=ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
 const localRequire=id=>id==='server-only'?{}:id==='tldts'?(existsSync(path.resolve(ROOT,'../deps/package.json'))?createRequire(path.resolve(ROOT,'../deps/package.json')):req)('tldts'):id.startsWith('.')?loadTs(path.join(path.dirname(name),id+'.ts')):req(id);
 new vm.Script('(function(require,module,exports){'+code+'\n})',{filename:file}).runInThisContext()(localRequire,compiled,compiled.exports);return compiled.exports;
}
const coordinator=()=>loadTs('lib/sites/domainSslCoordinator.ts').advanceDomainSsl;
const proScope=(g,id,action='attach',proof=g.proof())=>[ADMIN,ADMIN,g.launchId,g.launch.version,id,action,proof];
async function proGraph(){return seedReadyDomainGraph({db,call,ADMIN,authorityId:B});}
async function proBegin(g,action='attach'){
 return call('site_domain_ssl_begin',[ADMIN,ADMIN,g.launchId,g.launch.version,action,randomUUID().replaceAll('-',''),H(g.launchId+action),action==='attach'?g.payloadHash:loadTs('lib/sites/domainLaunchState.ts').domainHash(g.ssl),g.proof()]);
}
async function proDispatch(g){const b=await proBegin(g),a=await call('site_domain_ssl_admit',proScope(g,b.id));assert.equal(a.state,'admitted');assert.equal((await call('site_domain_ssl_dispatch',[...proScope(g,b.id),a.permitId])).dispatchMarked,true);return{g,b,a};}
async function proAck(r,id=202){return call('site_domain_ssl_finish',[...proScope(r.g,r.b.id),r.a.permitId,'accepted',{id,taskId:id,status:'init'},null]);}
async function proReconcile(r,certStatus='created',sslTask=902){
 const attachment={domain:r.g.domain,path:r.g.rootName,status:'created',cdn:'none',ipLocation:'FR',ssl:true};
 return call('site_domain_ssl_attachment_reconcile',[...proScope(r.g,r.b.id),1,{technicalUrl:r.g.launch.public_url,providerOrigin:'https://api.eu.ovhcloud.com/1.0',source:'scoped_ovh_attachment_and_ssl_read',observedAt:new Date().toISOString(),attachmentHash:H('alias'),sslHash:H(certStatus),proofHash:H('pro-positive'),attachmentTaskId:202,attachmentTaskDone:false,sslTaskId:sslTask},attachment,{provider:'LETSENCRYPT',status:certStatus,taskId:sslTask}]);
}

test('PSL derives registered domains including co.uk and private suffixes; only unknown suffixes share fallback',()=>{
 const {registeredDomainBudget}=loadTs('lib/sites/domainRegisteredDomain.ts');
 for(const [host,registeredDomain,source]of[['www.example.com','example.com','psl_icann'],['pro.example.com','example.com','psl_icann'],['new.blog.example.co.uk','example.co.uk','psl_icann'],['www.tenant.github.io','tenant.github.io','psl_private'],['unknown.not-a-real-tld','unrecognized-suffix.inrcy.invalid','unrecognized_suffix']])assert.deepEqual(registeredDomainBudget(host),{sslBudgetScope:registeredDomain,sslBudgetSource:source,sslBudgetVersion:'tldts-7.6.6'});
});

test('the dedicated domain client never falls back to inventory credentials; CDN-free FR addresses remain authoritative',()=>{
 const {readOvhDomainConfiguration,domainNonCdnHostingAddresses}=loadTs('lib/sites/ovhDomainConfiguration.ts');
 assert.deepEqual(readOvhDomainConfiguration({OVH_APPLICATION_KEY:'inventory',OVH_APPLICATION_SECRET:'inventory',OVH_CONSUMER_KEY:'inventory'}),{endpoint:'ovh-eu',applicationKey:'',applicationSecret:'',consumerKey:''});
 const hosting={serviceName:'inrcycd.cluster100.hosting.ovh.net',cluster:'cluster100',hostingIp:'46.105.204.100',countriesIp:[{country:'FR',ip:'5.135.23.164',ipv6:'2001:41d0:301::100'}]};
 assert.equal(domainNonCdnHostingAddresses(hosting.serviceName,hosting).ipv4,'5.135.23.164');
 assert.throws(()=>domainNonCdnHostingAddresses(hosting.serviceName,{...hosting,countriesIp:[]}));
 assert.throws(()=>domainNonCdnHostingAddresses(hosting.serviceName,{...hosting,countriesIp:[...hosting.countriesIp,...hosting.countriesIp]}));
});

test('native pending issuance excludes a professional alias on a different registered domain after short leases expire',async()=>{
 await configureAdaptive();const native=await dispatch(await job(A));await ack(native);
 const g=await proGraph(),b=await proBegin(g),blocked=await call('site_domain_ssl_admit',proScope(g,b.id));
 assert.equal(blocked.state,'deferred');assert.equal(blocked.reason,'SSL_IMPLICIT_ISSUANCE_UNRESOLVED');
 await db.query("UPDATE site_admin_pilot.site_ssl_domains SET active_permit_expires_at=clock_timestamp()-interval '1 minute',next_dispatch_at=null WHERE active_permit_id IS NOT NULL");
 await db.query("UPDATE site_admin_pilot.site_sql_pool_slots SET lease_expires_at=clock_timestamp()-interval '1 minute',version=version+1,updated_at=clock_timestamp() WHERE id=$1",[native.j.slotId]);
 assert.equal((await call('site_domain_ssl_admit',proScope(g,b.id))).state,'deferred');
 assert.equal(Number(await value('SELECT count(*) FROM site_admin_pilot.site_ssl_dispatches')),1);
});

test('professional issuance excludes native work across buckets; exact positive postconditions release without changing the technical TLS cache',async()=>{
 await configureAdaptive();const j=await job(A),g=await proGraph(),cache=await one('SELECT * FROM site_admin_pilot.site_ssl_certificates WHERE pool_id=$1',[g.poolId]);
 const pro=await proDispatch(g);await proAck(pro);const b=await begin(j);
 assert.equal((await call('site_ssl_admit',args(j,b.id))).reason,'SSL_IMPLICIT_ISSUANCE_UNRESOLVED');
 await proReconcile(pro,'creating');await db.query('UPDATE site_admin_pilot.site_ssl_domains SET next_dispatch_at=null,active_permit_expires_at=clock_timestamp()-interval \'1 minute\' WHERE active_permit_id IS NOT NULL');
 assert.equal((await call('site_ssl_admit',args(j,b.id))).state,'deferred');
 const completed=await proReconcile(pro);assert.equal(completed.attemptState,'completed');
 await db.query('UPDATE site_admin_pilot.site_ssl_domains SET next_dispatch_at=null'); // Local elapsed-time simulation; dispatch history is retained.
 assert.equal((await call('site_ssl_admit',args(j,b.id))).state,'admitted');
 assert.deepEqual(await one('SELECT * FROM site_admin_pilot.site_ssl_certificates WHERE pool_id=$1',[g.poolId]),cache);
 const a=await one('SELECT task_id,implicit_ssl_task_id,read_proof FROM site_admin_pilot.site_ssl_attempts WHERE effect_id=$1',[pro.b.id]);
 assert.equal(Number(a.task_id),202);assert.equal(Number(a.implicit_ssl_task_id),902);assert.equal(a.read_proof.completedByPostconditions,true);assert.equal(a.read_proof.attachmentTaskDone,false);
 assert.equal(await call('site_ssl_attachment_status',[B,g.slotId]),null);
 assert.equal(await call('site_ssl_current_effect',[B,g.slotId]),null);
 await assert.rejects(call('site_ssl_finish',[B,pro.b.id,pro.a.permitId,'accepted',{id:202,taskId:202,status:'init'},null]),/SITE_DOMAIN_SSL_PROTOCOL_REQUIRED/);
});

test('fresh TXT, PSL proof, actor, qualified revision and service-only ACLs are required before dispatch',async()=>{
 const g=await proGraph(),b=await proBegin(g),fresh=g.proof();
 for(const patch of[{observedAt:'2000-01-01T00:00:00Z'},{challengeValue:'foreign-challenge'},{routingVerified:false},{registeredDomain:'other.fr'}])await assert.rejects(call('site_domain_ssl_admit',proScope(g,b.id,'attach',{...fresh,...patch})),/SITE_DOMAIN_/);
 await assert.rejects(call('site_domain_ssl_admit',[ADMIN,OTHER,g.launchId,g.launch.version,b.id,'attach',fresh]),/SITE_/);
 await assert.rejects(call('site_domain_ssl_admit',proScope(g,b.id),'authenticated'),/permission denied/);
 await db.query('UPDATE site_admin_pilot.site_sql_pool_slots SET qualification_revision=2,version=version+1,updated_at=clock_timestamp() WHERE id=$1',[g.slotId]);
 await assert.rejects(call('site_domain_ssl_admit',proScope(g,b.id)),/SITE_DOMAIN_CONFIGURATION_REQUIRED/);
});

const signatures={
 site_domain_ssl_begin:['account_id','actor_id','launch_id','expected_version','action','request_id','request_hash','payload_hash','proof'],
 site_domain_ssl_status:['account_id','actor_id','launch_id','expected_version','effect_id','action','proof'],
 site_domain_ssl_admit:['account_id','actor_id','launch_id','expected_version','effect_id','action','proof'],
 site_domain_ssl_dispatch:['account_id','actor_id','launch_id','expected_version','effect_id','action','proof','permit_id'],
 site_domain_ssl_finish:['account_id','actor_id','launch_id','expected_version','effect_id','action','proof','permit_id','outcome','result','safe_failure'],
 site_domain_ssl_attachment_reconcile:['account_id','actor_id','launch_id','expected_version','effect_id','action','proof','expected_generation','verified_read','attachment','ssl'],
 site_domain_ssl_reconcile:['account_id','actor_id','launch_id','expected_version','effect_id','action','proof','expected_generation','verified_read','result'],
};
const runtimeRpc=(name,fields)=>call(name,signatures[name].map(key=>fields['p_'+key]));
test('real TypeScript and SQL resume the same deferred action, preserve ACK task identity and never repeat an unknown POST',async()=>{
 const g=await proGraph(),attachment={domain:g.domain,path:g.rootName,status:'created',cdn:'none',ipLocation:'FR',ssl:true};let posts=0,remote=null,certificate=null;
 const input={accountId:ADMIN,actorId:ADMIN,launchId:g.launchId,version:g.launch.version,publicUrl:g.launch.public_url,plan:g.plan,action:g.attachment,rpc:runtimeRpc,freshProof:async()=>g.proof(),client:{get:async p=>p.endsWith('/ssl')?certificate:p.includes('/tasks/')?null:remote,mutate:async(_a,before)=>{await before();posts++;remote=attachment;certificate={provider:'LETSENCRYPT',status:'creating',taskId:902};return{id:202,status:'init'};}}};
 await db.query("UPDATE site_admin_pilot.site_ssl_domains SET next_dispatch_at=clock_timestamp()+interval '1 hour' WHERE registered_domain='inrcy.fr'");
 assert.equal((await coordinator()(input)).waiting,true);assert.equal(posts,0);
 const firstId=await value('SELECT effect_id FROM site_admin_pilot.site_domain_ssl_bindings WHERE launch_id=$1',[g.launchId]);
 await db.query('UPDATE site_admin_pilot.site_ssl_domains SET next_dispatch_at=null');
 assert.equal((await coordinator()(input)).waiting,true);assert.equal(posts,1);
 const saved=await one('SELECT task_id,implicit_ssl_task_id FROM site_admin_pilot.site_ssl_attempts WHERE effect_id=$1',[firstId]);assert.equal(Number(saved.task_id),202);assert.equal(Number(saved.implicit_ssl_task_id),902);
 assert.equal((await coordinator()(input)).waiting,true);assert.equal(posts,1);
 certificate={provider:'LETSENCRYPT',status:'created',taskId:902};assert.equal((await coordinator()(input)).applied,true);assert.equal(posts,1);
 assert.equal(await value('SELECT effect_id FROM site_admin_pilot.site_domain_ssl_bindings WHERE launch_id=$1',[g.launchId]),firstId);
});

test('lost provider ACK is read-only on resume and task404 alone never authorizes another POST',async()=>{
 const g=await proGraph(),attachment={domain:g.domain,path:g.rootName,status:'created',cdn:'none',ipLocation:'FR',ssl:true};let posts=0,remote=null,ssl=null;
 const input={accountId:ADMIN,actorId:ADMIN,launchId:g.launchId,version:g.launch.version,publicUrl:g.launch.public_url,plan:g.plan,action:g.attachment,rpc:runtimeRpc,freshProof:async()=>g.proof(),client:{get:async p=>p.endsWith('/ssl')?ssl:p.includes('/tasks/')?null:remote,mutate:async(_a,before)=>{await before();posts++;remote=attachment;throw new Error('lost ACK');}}};
 assert.equal((await coordinator()(input)).waiting,true);assert.equal(posts,1);
 assert.equal((await coordinator()(input)).waiting,true);assert.equal(posts,1);
 ssl={provider:'LETSENCRYPT',status:'created'};assert.equal((await coordinator()(input)).applied,true);assert.equal(posts,1);
});

test('routing publishes DNS before attachment, uses the provider FR address and scoped sslfalse, and preserves unrelated DNS records',async()=>{
 const {planDomainRouting}=loadTs('lib/sites/ovhDomainRouting.ts'),service='inrcycd.cluster100.hosting.ovh.net',technical='s-'+'a'.repeat(32)+'.inrcy.fr';
 const target={serviceName:service,documentRoot:'inrcy-site-local-proof',technicalUrl:'https://'+technical+'/',domain:'pro.example.co.uk'},base='/hosting/web/'+service;
 const remote=new Map([[base,{serviceName:service,cluster:'cluster100',hostingIp:'46.105.204.100',countriesIp:[{country:'FR',ip:'5.135.23.164'}]}],
  [base+'/attachedDomain/'+technical,{domain:technical,path:target.documentRoot,status:'created',ssl:true,cdn:'none',ipLocation:'FR'}],[base+'/attachedDomain/'+target.domain,null],
  ['/domain/zone',['example.co.uk']],['/domain/zone/example.co.uk/record',[1,2]],['/domain/zone/example.co.uk/record/1',{id:1,zone:'example.co.uk',subDomain:'pro',fieldType:'A',target:'192.0.2.1',ttl:300}],['/domain/zone/example.co.uk/record/2',{id:2,zone:'example.co.uk',subDomain:'pro',fieldType:'TXT',target:'unrelated-proof',ttl:300}]]);
 const plan=await planDomainRouting(target,{get:async p=>{assert.ok(remote.has(p),p);return remote.get(p);},mutate:async()=>assert.fail('planning is read-only')});
 assert.deepEqual(plan.actions.map(a=>a.key),['dns4','refresh','attachment','ssl']);assert.equal(plan.ipv4,'5.135.23.164');assert.equal(plan.sslBudgetScope,'example.co.uk');
 assert.deepEqual(plan.actions[2].body,{domain:target.domain,path:target.documentRoot,ssl:false,bypassDNSConfiguration:true,cdn:'none',ipLocation:'FR'});
 assert.equal(plan.actions[3].path,base+'/attachedDomain/'+target.domain+'/ssl');assert.equal(plan.actions.some(a=>a.path.includes('regenerate')),false);
 assert.equal(plan.actions.filter(a=>a.key==='dns4').length,1);assert.equal(plan.actions.some(a=>String(a.path).endsWith('/record/2')),false);
});

test('dedicated transport signs the exact sslfalse body after the durable dispatch callback; absent permits and global regeneration are rejected',async()=>{
 const {createOvhDomainClient}=loadTs('lib/sites/ovhDomainRouting.ts'),service='inrcycd.cluster100.hosting.ovh.net',base='/hosting/web/'+service;
 const target={serviceName:service,documentRoot:'inrcy-site-local-proof',technicalUrl:'https://s-'+'a'.repeat(32)+'.inrcy.fr/',domain:'pro.example.fr'};
 const action={key:'attachment',method:'POST',path:base+'/attachedDomain',body:{domain:target.domain,path:target.documentRoot,ssl:false,bypassDNSConfiguration:true,cdn:'none',ipLocation:'FR'},before:null,desired:null};
 const configuration={endpoint:'ovh-eu',applicationKey:'test-app',applicationSecret:'test-secret',consumerKey:'test-consumer'},requests=[];let marked=false;
 const now=Date.now(),fetcher=async(url,init)=>{requests.push({url,init});if(url.endsWith('/auth/time'))return Response.json(Math.floor(now/1000));assert.equal(marked,true);return Response.json({id:202,status:'init'});};
 const client=createOvhDomainClient(target,configuration,{fetcher,now:()=>now});
 await assert.rejects(client.mutate(action),/SITE_DOMAIN_CONFIGURATION_REQUIRED/);assert.equal(requests.length,0);
 await client.mutate(action,async()=>{assert.equal(requests.length,1);marked=true;});assert.equal(requests.length,2);
 const post=requests[1],payload=JSON.stringify(action.body),timestamp=String(Math.floor(now/1000));
 assert.equal(post.init.body,payload);assert.equal(post.init.headers['User-Agent'],'iNrCyNative/1.0');
 assert.equal(post.init.headers['X-Ovh-Signature'],'$1$'+createHash('sha1').update(['test-secret','test-consumer','POST',post.url,payload,timestamp].join('+')).digest('hex'));
 await assert.rejects(client.mutate({...action,key:'ssl',path:base+'/ssl/regenerate',body:null},async()=>{}),/SITE_DOMAIN_INVALID_REQUEST/);
 const failed=createOvhDomainClient(target,configuration,{fetcher:async(url)=>{assert.ok(url.endsWith('/auth/time'));return Response.json(Math.floor(now/1000));},now:()=>now});
 await assert.rejects(failed.mutate(action,async()=>{throw Error('SQL permit rejected');}),e=>e.mutationDispatched===false);
 const purged=createOvhDomainClient(target,configuration,{fetcher:async(url)=>url.endsWith('/auth/time')?Response.json(Math.floor(now/1000)):new Response(null,{status:404}),now:()=>now});
 assert.equal(await purged.get(base+'/tasks/202'),null);
});

test('a newer publication blocks new mutations but cannot strand read-only settlement of an already dispatched certificate',async()=>{
 const g=await proGraph(),r=await proDispatch(g);await proAck(r);
 const next=await call('site_creation_publication_begin',[ADMIN,ADMIN,randomUUID(),H('new-project'),{version:1,pages:['home','services','contact']},1]);assert.ok(next);
 await assert.rejects(proBegin(g),/SITE_DOMAIN_NOT_PREPARED/);
 const attachment={domain:g.domain,path:g.rootName,status:'created',cdn:'none',ipLocation:'FR',ssl:true};
 const result=await coordinator()({accountId:ADMIN,actorId:ADMIN,launchId:g.launchId,version:g.launch.version,publicUrl:g.launch.public_url,plan:g.plan,action:g.attachment,rpc:runtimeRpc,
  readOnly:true,existingEffectId:r.b.id,freshProof:async()=>assert.fail('read settlement does not request mutation authority'),client:{get:async p=>p.endsWith('/ssl')?{provider:'LETSENCRYPT',status:'created',taskId:902}:p.includes('/tasks/')?null:attachment,mutate:async()=>assert.fail('read settlement never dispatches')}});
 assert.equal(result.applied,true);assert.equal(Number(await value('SELECT count(*) FROM site_admin_pilot.site_ssl_dispatches')),1);
 await assert.rejects(call('site_domain_ssl_admit',proScope(g,r.b.id)),/SITE_DOMAIN_NOT_PREPARED/);
});

async function sslGraph(){
 const g=await proGraph();await db.query("UPDATE site_admin_pilot.site_domain_launches SET routing_steps=routing_steps||$2::jsonb,version=version+1,updated_at=clock_timestamp() WHERE id=$1",[g.launchId,JSON.stringify([{key:'ssl',requestHash:loadTs('lib/sites/domainLaunchState.ts').domainHash(g.ssl),status:'requested'}])]);
 g.launch=await one('SELECT * FROM site_admin_pilot.site_domain_launches WHERE id=$1',[g.launchId]);return g;
}
test('an auto-issued existing scoped certificate completes SSL creation without POST or dispatch history',async()=>{
 const g=await sslGraph(),attachment={domain:g.domain,path:g.rootName,status:'created',cdn:'none',ipLocation:'FR',ssl:true};
 const result=await coordinator()({accountId:ADMIN,actorId:ADMIN,launchId:g.launchId,version:g.launch.version,publicUrl:g.launch.public_url,plan:g.plan,action:g.ssl,rpc:runtimeRpc,freshProof:async()=>g.proof(),
  client:{get:async p=>p.endsWith('/ssl')?{provider:'LETSENCRYPT',status:'created'}:attachment,mutate:async()=>assert.fail('existing certificate needs no POST')}});
 assert.equal(result.applied,true);assert.equal(Number(await value('SELECT count(*) FROM site_admin_pilot.site_ssl_dispatches')),0);
});
test('the last pre-POST SSL read retains an issuance that became creating without emitting another request',async()=>{
 await configureAdaptive();const native=await job(A),g=await sslGraph(),attachment={domain:g.domain,path:g.rootName,status:'created',cdn:'none',ipLocation:'FR',ssl:true};let reads=0,posts=0;
 const input={accountId:ADMIN,actorId:ADMIN,launchId:g.launchId,version:g.launch.version,publicUrl:g.launch.public_url,plan:g.plan,action:g.ssl,rpc:runtimeRpc,freshProof:async()=>g.proof(),
  client:{get:async p=>p.endsWith('/ssl')?(++reads===1?null:{provider:'LETSENCRYPT',status:'creating',taskId:902}):p.includes('/tasks/')?null:attachment,mutate:async(_a,before)=>{await before();posts++;return{id:203};}}};
 assert.equal((await coordinator()(input)).waiting,true);assert.equal(posts,0);
 const b=await begin(native);assert.equal((await call('site_ssl_admit',args(native,b.id))).reason,'SSL_IMPLICIT_ISSUANCE_UNRESOLVED');
 assert.equal(Number(await value('SELECT count(*) FROM site_admin_pilot.site_ssl_dispatches')),0);
});
