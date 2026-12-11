/* Canonical private PostgreSQL semantics and actual preview component.
 * Synthetic local data only: no production SQL, credentials, OVH or network. */
import {before,beforeEach,after,test} from 'node:test';import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';import path from 'node:path';import {fileURLToPath,pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';import {randomUUID,createHash} from 'node:crypto';
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'),BASE=process.env.INRCY_TEST_REPO??ROOT,require=createRequire(path.join(BASE,'package.json'));
const {PGlite}=require('@electric-sql/pglite'),ts=require('typescript'),React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
const db=new PGlite(),ADMIN='636340f6-2017-4b1c-b698-49b3e1c7c482',OTHER='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',A='5295077a-1456-4a30-af6d-20ee3a450f14',B='8f4310ef-2d61-4f69-ae3c-aaecc8b9e9c6',MiB=1048576,H=x=>createHash('sha256').update(x).digest('hex');
const rows=async(sql,args=[])=>(await db.query(sql,args)).rows,one=async(...args)=>(await rows(...args))[0],value=async(...args)=>Object.values(await one(...args))[0];
const call=(name,args=[],role='service_role')=>db.transaction(async tx=>{await tx.exec('SET LOCAL ROLE '+role);return(await tx.query('SELECT site_admin_pilot.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') AS result',args)).rows[0].result;});
const migrations=path.join(BASE,'supabase/migrations'),candidateName='20261210022908_site_admin_durable_admission_gate.sql',candidate=readFileSync(path.join(ROOT,'supabase/migrations',candidateName),'utf8');
let seedAuthority,oldGate,project,Preview;
const allowed=(account=ADMIN,actor=ADMIN,role='service_role')=>call('site_wordpress_pool_domain_launch_allowed',[account,actor],role);
before(async()=>{
 await db.exec(`CREATE ROLE anon NOLOGIN;CREATE ROLE authenticated NOLOGIN;CREATE ROLE service_role NOLOGIN BYPASSRLS;
 CREATE SCHEMA auth;CREATE TABLE auth.users(id uuid PRIMARY KEY);CREATE TABLE public.inrcy_accounts(id uuid PRIMARY KEY);
 CREATE TABLE public.inrcy_account_members(account_id uuid,auth_user_id uuid,role text,is_default boolean);CREATE TABLE public.profiles(user_id uuid PRIMARY KEY,role text);
 CREATE TABLE public.subscriptions(user_id uuid PRIMARY KEY,plan text,status text,start_date date,end_date date);CREATE TABLE public.inrcy_account_subscriptions(account_id uuid,auth_user_id uuid,plan text,status text,start_date date,end_date date);
 GRANT USAGE ON SCHEMA public,auth TO service_role,anon,authenticated;GRANT SELECT,UPDATE ON public.inrcy_accounts,public.inrcy_account_members,public.profiles,public.subscriptions,public.inrcy_account_subscriptions TO service_role;`);
 for(const name of['20261209185947_site_admin_pilot_schema.sql','20261209224544_site_admin_single_pool_run.sql','20261209230358_site_admin_two_host_queue.sql',...['_site_admin_global_memory_margin.sql','_site_admin_adaptive_queue_recovery.sql'].map(suffix=>readdirSync(migrations).filter(n=>n.endsWith(suffix)).sort().at(-1))])await db.exec(readFileSync(path.join(migrations,name),'utf8'));
 oldGate=await value("SELECT pg_get_functiondef('site_admin_pilot.site_wordpress_pool_domain_launch_allowed(uuid,uuid)'::regprocedure)");
 const fixture=readFileSync(path.join(BASE,'tests/sites/admin-adaptive-queue-sql.test.mjs'),'utf8'),seed=fixture.slice(fixture.indexOf('async function seedAuthority'),fixture.indexOf('before(async()=>{'));
 seedAuthority=new Function('db','A','ADMIN','MiB','H','randomUUID','call',seed+'return seedAuthority;')(db,A,ADMIN,MiB,H,randomUUID,call);
 const {runtimeModules}=await import(pathToFileURL(path.join(BASE,'tests/inragent/runtime-module-loader.mts')).href);
 project=runtimeModules()('lib/sites/generatedProject.ts').parseGeneratedSite({id:'local-admission-test',generatedAt:'2026-12-10T00:00:00Z',title:'Local pilot fixture',tagline:'Local only',language:'fr',tone:'serious',palette:{background:'#ffffff',surface:'#eeeeee',text:'#222222',accent:'#445566'},pages:['home','services','about','approach','faq','contact'].map(id=>({id,title:id,sections:['hero','services','contact'].map(type=>({type,title:type,body:'Local fixture only',items:[],cta:null}))})),contact:{email:null,phone:null},publicationAllowed:false});assert(project);
 const filename=path.join(BASE,'app/dashboard/sites/SiteFullPreview.tsx'),compiled=ts.transpileModule(readFileSync(filename,'utf8'),{fileName:filename,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText,m={exports:{}};
 new Function('module','exports','require',compiled)(m,m.exports,id=>{if(id.startsWith('@/lib/sites/siteStatic'))return runtimeModules()(id.slice(2)+'.ts');if(id==='react-dom')return{createPortal:children=>children};if(id==='next-intl')return{useTranslations:()=>key=>key};if(id==='./siteGeneratedProject')return{generatedAccentText:()=> '#ffffff'};if(id==='./siteGeneratedLabels')return{siteGeneratedPageLabels:()=>Object.fromEntries(project.pages.map(p=>[p.id,p.title]))};if(id.endsWith('.css'))return new Proxy({},{get:(_,key)=>String(key)});return require(id);});Preview=m.exports.default;
});
beforeEach(async()=>{
 await db.exec(`TRUNCATE site_admin_pilot.site_admin_pool_runs,site_admin_pilot.site_sql_pool_demands,site_admin_pilot.site_sql_pool_claims,site_admin_pilot.site_sql_pool_refills,site_admin_pilot.site_sql_pool_slots,site_admin_pilot.site_sql_authorities,site_admin_pilot.site_sql_hosting_resources,site_admin_pilot.site_wordpress_pool,public.profiles,public.inrcy_account_members,public.inrcy_accounts,auth.users CASCADE;`);
 await db.query('INSERT INTO auth.users VALUES($1),($2)',[ADMIN,OTHER]);await db.query('INSERT INTO public.inrcy_accounts VALUES($1),($2)',[ADMIN,OTHER]);await db.query("INSERT INTO public.profiles VALUES($1,'admin'),($2,'admin')",[ADMIN,OTHER]);await db.query("INSERT INTO public.inrcy_account_members VALUES($1,$1,'owner',true),($2,$2,'owner',true)",[ADMIN,OTHER]);
 await seedAuthority(A);await seedAuthority(B);await db.query('UPDATE site_admin_pilot.site_sql_authorities SET memory_headroom_bytes=$1,worker_memory_budget_bytes=0,max_parallel=3',[256*MiB]);await db.query('UPDATE site_admin_pilot.site_sql_pool_policy SET global_max_parallel=6 WHERE id=1');await db.exec(candidate);
});after(()=>db.close());
function renderPublish(launchAllowed){const prior=globalThis.document;globalThis.document={body:{}};try{const html=renderToStaticMarkup(React.createElement(Preview,{project,busy:false,domain:'site-pilote.inrcy.fr',technicalUrl:null,error:null,launchAllowed,onClose(){},async onRefine(){},onChooseDomain(){},onPublish(){}})),button=html.match(/<button[^>]*>quickPublish[^<]*<\/button>/u)?.[0];assert(button);return button;}finally{if(prior===undefined)delete globalThis.document;else globalThis.document=prior;}}
async function request(key=randomUUID()){
 const serialized=JSON.stringify(project),hash=H(serialized),requestHash=H(JSON.stringify({version:1,purpose:'site_creation_common_pool',accountId:ADMIN,projectHash:hash}));
 return{key,args:[ADMIN,ADMIN,key,requestHash,hash,serialized,key,0]};
}
const claim=()=>call('site_admin_pool_claim_next',[ADMIN,ADMIN,A,randomUUID()]);
for(const pressure of['memory','connections','stale'])test('final-click admission persists once and waits for healthy execution under '+pressure,async()=>{
 if(pressure==='memory')await db.query('UPDATE site_admin_pilot.site_sql_authorities SET observed_memory_bytes=$1',[2048*MiB-256*MiB+1]);
 if(pressure==='connections')await db.exec('UPDATE site_admin_pilot.site_sql_authorities SET observed_connections=99');
 if(pressure==='stale')await db.exec("UPDATE site_admin_pilot.site_sql_authorities SET runtime_observed_at=clock_timestamp()-interval '1 hour'");
 assert.equal(await call('site_sql_pool_capacity',[A,0]),false);await db.exec(oldGate);assert.equal(await allowed(),false,'reproduces original UI admission hole');assert.match(renderPublish(await allowed()),/disabled/u);await db.exec(candidate);
 assert.equal(await allowed(),true);assert.doesNotMatch(renderPublish(await allowed()),/disabled/u,'the actual preview permits the final click to reach its durable request path');
 const intent=await request(),first=await call('site_sql_pool_request',intent.args),replay=await call('site_sql_pool_request',intent.args);assert.deepEqual(replay,first);assert.equal(first.status,'waiting');assert.equal(first.projectHash,H(JSON.stringify(project)));assert.equal(first.publicationKey,intent.key);assert.equal(first.publicationExpectedVersion,0);
 assert.equal(await value('SELECT count(*)::int FROM site_admin_pilot.site_sql_pool_demands'),1);assert.equal(await value('SELECT count(*)::int FROM site_admin_pilot.site_admin_pool_runs'),0);assert.equal(await value('SELECT count(*)::int FROM site_admin_pilot.site_sql_pool_slots'),0);
 assert.equal((await claim()).status,'waiting_capacity');assert.equal(await value('SELECT count(*)::int FROM site_admin_pilot.site_sql_pool_slots'),0);assert.equal(await value('SELECT count(*)::int FROM site_admin_pilot.site_sql_pool_publication_jobs'),0);
 // Advance only synthetic local observations to represent a subsequent genuine healthy read.
 await db.query('UPDATE site_admin_pilot.site_sql_authorities SET observed_memory_bytes=$1,observed_connections=1,runtime_observed_at=clock_timestamp(),observed_at=clock_timestamp(),health_observed_at=clock_timestamp()',[1371168309]);await db.exec('UPDATE site_admin_pilot.site_sql_hosting_resources SET observed_at=clock_timestamp()');
 const next=await claim();assert.equal(next.status,'claimed');assert.equal(next.plan.demandId,first.id);assert.equal(await value('SELECT count(*)::int FROM site_admin_pilot.site_sql_pool_demands'),1);assert.equal(await value('SELECT count(*)::int FROM site_admin_pilot.site_sql_pool_slots'),1);assert.equal(await value('SELECT count(*)::int FROM site_admin_pilot.site_sql_pool_refills'),0);
});
test('OFF, revoked membership/admin, unverified TLS/hosting and unconfigured runtime cannot open admission',async()=>{
 await db.exec('UPDATE site_admin_pilot.site_sql_authorities SET provisioning_enabled=false');assert.equal(await allowed(),false);assert.match(renderPublish(await allowed()),/disabled/u);
 await db.exec("UPDATE site_admin_pilot.site_sql_authorities SET provisioning_enabled=true,state='pending',tls_verified=false");assert.equal(await allowed(),false);
 await db.exec("UPDATE site_admin_pilot.site_sql_authorities SET state='verified',tls_verified=true;UPDATE site_admin_pilot.site_sql_hosting_resources SET state='paused'");assert.equal(await allowed(),false);
 await db.exec("UPDATE site_admin_pilot.site_sql_hosting_resources SET state='verified';UPDATE site_admin_pilot.site_sql_authorities SET memory_limit_bytes=null");assert.equal(await allowed(),false);
 await db.query('UPDATE site_admin_pilot.site_sql_authorities SET memory_limit_bytes=$1',[2048*MiB]);await db.query('DELETE FROM public.inrcy_account_members WHERE account_id=$1',[ADMIN]);assert.equal(await allowed(),false);
 await db.query("INSERT INTO public.inrcy_account_members VALUES($1,$1,'owner',true)",[ADMIN]);await db.query("UPDATE public.profiles SET role='user' WHERE user_id=$1",[ADMIN]);assert.equal(await allowed(),false);
});
test('foreign accounts and browser roles remain denied; the migration changes only the private admission RPC',async()=>{
 assert.equal(await allowed(OTHER,OTHER),false);assert.equal(await allowed(ADMIN,OTHER),false);
 for(const role of['anon','authenticated'])await assert.rejects(allowed(ADMIN,ADMIN,role),e=>e.code==='42501');
 assert.equal((candidate.match(/CREATE OR REPLACE FUNCTION/gu)??[]).length,1);assert(!/CREATE OR REPLACE FUNCTION public\.|UPDATE |INSERT |ALTER TABLE|site_sql_pool_prepare|site_sql_pool_claim/iu.test(candidate));
 const args=[OTHER,OTHER,randomUUID(),H('request'),H('project'),null,null,null];await assert.rejects(call('site_sql_pool_request',args),e=>e.code==='42501');assert.equal(await value('SELECT count(*)::int FROM site_admin_pilot.site_sql_pool_demands'),0);
});
