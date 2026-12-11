import { before, after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { createHash, randomUUID } from 'node:crypto';

const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const BASE=process.env.INRCY_TEST_REPO??ROOT,BACKEND=process.env.INRCY_STATIC_BACKEND_ROOT??ROOT;
const {PGlite}=createRequire(path.join(BASE,'package.json'))('@electric-sql/pglite');
const db=new PGlite(),ADMIN='636340f6-2017-4b1c-b698-49b3e1c7c482',H=v=>createHash('sha256').update(v).digest('hex');
const call=(name,args=[],role='service_role')=>db.transaction(async tx=>{assert.ok(['service_role','anon','authenticated'].includes(role));await tx.exec('SET LOCAL ROLE '+role);return(await tx.query('SELECT site_admin_pilot.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') AS result',args)).rows[0].result;});
const one=async(sql,args=[])=>(await db.query(sql,args)).rows[0];
let pub,launch,plan,version;
const nativeDefinitions=new Map();
const patch=async p=>{version=await call('site_static_domain_save',[ADMIN,ADMIN,launch.id,version,p]);};
const proof=(effect=null)=>({domain:launch.domain,registeredDomain:'example.com',routeFingerprint:plan.fingerprint,ownershipVerified:true,routingVerified:true,observedAt:new Date().toISOString(),
 providerRead:{effectId:effect?.id??null,generation:effect?.generation??1,hostname:launch.domain,attachmentAbsent:effect?.action!=='ssl',attachmentVerified:effect?.action==='ssl',sslAbsent:true,observedAt:new Date().toISOString(),proofHash:H('exact provider read fixture')}});
const admit=action=>call('site_static_ssl_admit',[ADMIN,ADMIN,launch.id,action,H(action),proof()]);
before(async()=>{
 await db.exec(`CREATE ROLE anon NOLOGIN;CREATE ROLE authenticated NOLOGIN;CREATE ROLE service_role NOLOGIN BYPASSRLS;
 CREATE SCHEMA auth;CREATE TABLE auth.users(id uuid PRIMARY KEY);CREATE TABLE public.inrcy_accounts(id uuid PRIMARY KEY);
 CREATE TABLE public.inrcy_account_members(account_id uuid,auth_user_id uuid,role text,is_default boolean);
 CREATE TABLE public.profiles(user_id uuid PRIMARY KEY,role text);
 CREATE TABLE public.subscriptions(user_id uuid PRIMARY KEY,plan text,status text,start_date date,end_date date);
 CREATE TABLE public.inrcy_account_subscriptions(account_id uuid,auth_user_id uuid,plan text,status text,start_date date,end_date date);
 GRANT USAGE ON SCHEMA public,auth TO service_role,anon,authenticated;
 GRANT SELECT,UPDATE ON public.inrcy_accounts,public.inrcy_account_members,public.profiles,public.subscriptions,public.inrcy_account_subscriptions TO service_role;`);
 for(const name of fs.readdirSync(path.join(BASE,'supabase/migrations')).filter(n=>n>='20261209185947'&&n<='20261210130020_site_admin_technical_tls_refresh_ahead.sql').sort())
  await db.exec(fs.readFileSync(path.join(BASE,'supabase/migrations',name),'utf8'));
 await db.exec(fs.readFileSync(path.join(BACKEND,'supabase/migrations/20261211113730_site_admin_static_site_publications.sql'),'utf8'));
 for(const name of ['site_ssl_admit','site_ssl_dispatch','site_domain_ssl_admit','site_domain_ssl_dispatch']) {
  const row=await one("SELECT pg_get_functiondef(p.oid) AS body FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='site_admin_pilot' AND p.proname=$1",[name]);nativeDefinitions.set(name,row.body);
 }
 await db.exec(fs.readFileSync(path.join(ROOT,'supabase/migrations/20261211114003_site_admin_static_domains.sql'),'utf8'));
 await db.query('INSERT INTO auth.users VALUES($1)',[ADMIN]);await db.query('INSERT INTO public.inrcy_accounts VALUES($1)',[ADMIN]);
 await db.query("INSERT INTO public.profiles VALUES($1,'admin')",[ADMIN]);await db.query("INSERT INTO public.inrcy_account_members VALUES($1,$1,'owner',true)",[ADMIN]);
});
beforeEach(async()=>{
 await db.exec('TRUNCATE site_admin_pilot.site_static_sites CASCADE');
 await db.exec("UPDATE site_admin_pilot.site_ssl_domains SET next_dispatch_at=null,local_attempt_limit=50,active_effect_id=null,active_permit_id=null,active_permit_expires_at=null");
 const id=randomUUID(),url=`https://s-native-001.inrcy.fr/direct/sites/${id}/current/`;
 await call('site_static_site_ensure',[ADMIN,ADMIN,id,'ovh-static-001',url]);
 const project={id:'local-domain-fixture',publicationAllowed:false},serialized=JSON.stringify(project);
 pub=await call('site_static_publication_begin',[ADMIN,ADMIN,id,randomUUID(),serialized,H(serialized),0,url,false,null]);
 // Synthetic applied publication: provider transport and real bundle checks are tested by the publisher suite.
 await db.query("UPDATE site_admin_pilot.site_static_publications SET status='applied',phase='applied',receipt='{}' WHERE id=$1",[pub.id]);
 await db.query("UPDATE site_admin_pilot.site_static_sites SET state='ready',version=1,current_publication_id=$2 WHERE id=$1",[id,pub.id]);
 const launchId=await call('site_static_domain_begin',[ADMIN,ADMIN,id,pub.id,randomUUID(),'demo.example.com','existing','inrcy-v1='+H('challenge')]);
 launch=await one('SELECT * FROM site_admin_pilot.site_static_domain_launches WHERE id=$1',[launchId]);version=launch.version;
 plan={fingerprint:H('route'),sslBudgetScope:'example.com'};
 await patch({ownership_verified_at:new Date().toISOString(),phase:'routing_requested',route_plan:plan,safe_status:'preparing'});
});
after(()=>db.close());

test('real migrations preserve native guards and expose no static metadata/RPC to browser roles',async()=>{
 for(const role of ['anon','authenticated']){
  await assert.rejects(call('site_static_ssl_admit',[ADMIN,ADMIN,launch.id,'ssl',H('ssl'),proof()],role),/permission denied/);
  await assert.rejects(db.transaction(async tx=>{await tx.exec('SET LOCAL ROLE '+role);await tx.query('SELECT * FROM site_admin_pilot.site_static_domain_launches');}),/permission denied/);
 }
 for(const name of ['site_ssl_admit','site_ssl_dispatch','site_domain_ssl_admit','site_domain_ssl_dispatch']){
  const row=await one("SELECT pg_get_functiondef(p.oid) AS body FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='site_admin_pilot' AND p.proname=$1",[name]);
  assert.equal(row.body,nativeDefinitions.get(name).replaceAll('from site_admin_pilot.site_ssl_dispatches where','from site_admin_pilot.site_ssl_all_dispatches where'));
 }
 assert.equal((await one('SELECT count(*)::int AS count FROM site_admin_pilot.site_sql_authorities')).count,0);
 const e=await admit('attachment');assert.equal(e.admitted,true); // No WCD authority, quota, connection or RAM is needed.
});
test('static and native share the wire barrier; dispatched/unknown work is never replayed',async()=>{
 const a=await admit('attachment');assert.equal(a.admitted,true);
 assert.equal((await admit('ssl')).admitted,false);
 assert.equal((await call('site_ssl_network_barrier',[randomUUID()])).reason,'SSL_WIRE_BUSY');
 await assert.rejects(call('site_static_ssl_dispatch',[ADMIN,ADMIN,launch.id,a.id,null,proof(a)]),/CONFLICT/);
 assert.equal(await call('site_static_ssl_dispatch',[ADMIN,ADMIN,launch.id,a.id,a.permit_id,proof(a)]),true);
 await assert.rejects(call('site_static_ssl_dispatch',[ADMIN,ADMIN,launch.id,a.id,a.permit_id,proof(a)]),/CONFLICT/);
 await call('site_static_ssl_finish',[ADMIN,ADMIN,a.id,a.permit_id,'unknown',null,null,'SSL_OUTCOME_UNKNOWN']);
 assert.equal((await admit('attachment')).admitted,false);
 assert.equal((await call('site_ssl_network_barrier',[randomUUID()])).reason,'SSL_IMPLICIT_ISSUANCE_UNRESOLVED');
 assert.equal((await one('SELECT count(*)::int AS n FROM site_admin_pilot.site_ssl_all_dispatches')).n,1);
});
test('attachment task alone never frees possible certificate issuance, and static attempts count in the shared window',async()=>{
 const a=await admit('attachment');await call('site_static_ssl_dispatch',[ADMIN,ADMIN,launch.id,a.id,a.permit_id,proof(a)]);
 await call('site_static_ssl_finish',[ADMIN,ADMIN,a.id,a.permit_id,'accepted',123,{taskId:123},null]);
 const observation={generation:a.generation,hostname:launch.domain,attachmentVerified:true,taskId:123,taskDone:true,sslPresent:false,sslStatus:'absent',proofHash:H('read'),observedAt:new Date().toISOString()};
 assert.equal(await call('site_static_ssl_observe',[ADMIN,ADMIN,a.id,{...observation,taskDone:false}]),false);
 assert.equal(await call('site_static_ssl_observe',[ADMIN,ADMIN,a.id,{...observation,taskId:999,sslStatus:'absent'}]),false);
 assert.equal(await call('site_static_ssl_observe',[ADMIN,ADMIN,a.id,{...observation,sslPresent:true,sslStatus:'creating'}]),false);
 assert.equal(await call('site_static_ssl_observe',[ADMIN,ADMIN,a.id,{...observation,sslStatus:'absent'}]),false);
 assert.equal(await call('site_static_ssl_observe',[ADMIN,ADMIN,a.id,{...observation,sslPresent:true,sslStatus:'verified'}]),true);
 await db.exec("UPDATE site_admin_pilot.site_ssl_domains SET next_dispatch_at=null,local_attempt_limit=1 WHERE registered_domain='example.com'");
 const next=await admit('ssl');assert.equal(next.admitted,false);assert.equal(next.reason,'SSL_LOCAL_WINDOW_FULL');
});
test('fresh DNS/ownership and fresh privilege are required at final dispatch',async()=>{
 await assert.rejects(call('site_static_ssl_admit',[ADMIN,ADMIN,launch.id,'ssl',H('ssl'),{...proof(),routingVerified:false}]),/CONFLICT/);
 await assert.rejects(call('site_static_ssl_admit',[ADMIN,ADMIN,launch.id,'ssl',H('ssl'),{...proof(),observedAt:'2020-01-01T00:00:00Z'}]),/CONFLICT/);
 const e=await admit('ssl');await db.query("UPDATE public.profiles SET role='member' WHERE user_id=$1",[ADMIN]);
 try{await assert.rejects(call('site_static_ssl_dispatch',[ADMIN,ADMIN,launch.id,e.id,e.permit_id,proof(e)]),/SITE_ADMIN_PILOT_SCOPE_DENIED/);}
 finally{await db.query("UPDATE public.profiles SET role='admin' WHERE user_id=$1",[ADMIN]);}
 assert.equal((await one('SELECT count(*)::int AS n FROM site_admin_pilot.site_ssl_all_dispatches')).n,0);
});
test('LIVE cannot be asserted without the staged and activated applied releases',async()=>{
 await assert.rejects(patch({phase:'live',safe_status:'live',activation_publication_id:pub.id,verification_hash:H('fake')}),/CONFLICT/);
 await patch({phase:'routing_verified'});await patch({phase:'staging'});
 await assert.rejects(patch({phase:'staged',stage_publication_id:pub.id}),/CONFLICT/);
 await assert.rejects(patch({phase:'activating',stage_verification_hash:H('fake')}),/CONFLICT/);
 await assert.rejects(patch({domain:'foreign.example.com'}),/INVALID_REQUEST/);
});
