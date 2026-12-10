/* Execute actual gateway modules with synthetic scoped RPC/provider boundaries only. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'),BASE=process.env.INRCY_TEST_REPO??ROOT,require=createRequire(path.join(BASE,'package.json')),ts=require('typescript');
function modules(stubs={}){const cache=new Map();function load(relative){let key=relative.replaceAll('\\','/');if(!path.extname(key))key+='.ts';if(path.isAbsolute(key)){key=key.startsWith(ROOT)?path.relative(ROOT,key):path.relative(BASE,key);key=key.replaceAll('\\','/');}if(cache.has(key))return cache.get(key).exports;const file=fs.existsSync(path.join(ROOT,key))?path.join(ROOT,key):path.join(BASE,key),m={exports:{}};cache.set(key,m);const compiled=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText;new Function('module','exports','require',compiled)(m,m.exports,id=>{if(Object.hasOwn(stubs,id))return stubs[id];if(id==='server-only')return{};if(id.startsWith('@/'))return load(id.slice(2));if(id.startsWith('.'))return load(path.posix.normalize(path.posix.join(path.posix.dirname(key),id)));return require(id);});return m.exports;}return load;}

const A='5295077a-1456-4a30-af6d-20ee3a450f14',S='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',E='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',P='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const authority={id:A,resource_key:'wj256270-002',hosting_key:'inrcyew.cluster100.hosting.ovh.net',identity_fingerprint:'a'.repeat(64),state:'verified',namespace_mode:'database_per_site'};
const principal={authorityId:A,resourceKey:authority.resource_key,hostingKey:authority.hosting_key,identityFingerprint:authority.identity_fingerprint,zone:'inrcy.fr',sslMode:'per-domain',controlUser:'fixture'};
const lease={leaseId:P,epoch:1,jobVersion:2,expiresAt:new Date(Date.now()+300000).toISOString()},slot={id:S,authority_id:A,operation_id:E,prefix:'inrcy_pool_1234567890_',schema_name:'inrcy_site_1234567890',database_user:'inrcy_s_12345678',sql_credential_policy_version:2,kind:'provision_blank',phase:'provisioning',placement:{root:'/home/inrcyew/inrcy-site-'+S,hostingKey:authority.hosting_key,technicalUrl:'https://s-'+S.replaceAll('-','')+'.inrcy.fr/'}};
function fixture({busy=false,replay=false,unknown=false,read=false,certificate='creating',race=false,knownRejected=false}={}){
 const events=[],attachment={domain:new URL(slot.placement.technicalUrl).hostname,path:slot.placement.root.split('/').at(-1),status:'created',cdn:'none',ipLocation:'FR',ssl:true},ack={id:101,taskId:101,status:'init',function:'attachedDomain'};let sslReads=0,recovered=false;
 const base={generation:1,permitId:P,permitExpiresAt:new Date(Date.now()+45000).toISOString(),notBefore:null,reason:null,result:null,taskId:null,attemptState:'not_dispatched'};
 const marker={attachmentReconciled:true,attachment,sslRequested:false,sslObserved:true,sslActivatedImplicitly:true};
 const rpc=async(name,args)=>{events.push({name,args});
  if(name==='site_ssl_begin')return{id:E,tracked:true,state:replay?'completed':unknown?'unknown':'processing',result:replay?ack:null};
  if(name==='site_ssl_admit')return{...base,state:busy?'deferred':unknown||knownRejected?'inspect':'admitted',reason:busy?'SSL_IMPLICIT_ISSUANCE_UNRESOLVED':null,attemptState:unknown?'unknown':knownRejected?'known_rejected':'not_dispatched'};
  if(name==='site_ssl_dispatch')return{effectId:E,generation:1,permitId:P,dispatchMarked:true};
  if(name==='site_ssl_finish')return{...base,state:args.p_outcome==='not_dispatched'?'deferred':'completed',attemptState:args.p_outcome==='not_dispatched'?'not_dispatched':'accepted',result:args.p_result};
  if(name==='site_ssl_attachment_status')return{effectId:E,generation:recovered?2:1,attemptState:recovered?'not_dispatched':knownRejected?'known_rejected':unknown?'unknown':'accepted',taskId:unknown||knownRejected?null:101,sslTaskId:null,result:null};
  if(name==='site_ssl_reconcile'){assert(knownRejected);assert.equal(args.p_verified_read.status,'absent');recovered=true;return{};}
  if(name==='site_ssl_attachment_reconcile'){assert.equal(args.p_verified_read.attachmentTaskId,unknown?null:101);assert.equal(args.p_verified_read.sslTaskId,901);assert.equal(args.p_verified_read.attachmentTaskDone,!unknown);return{effectId:E,generation:1,attemptState:certificate==='created'?'completed':'accepted',taskId:unknown?null:101,sslTaskId:901,result:marker};}
  if(name==='site_ssl_current_effect')return{action:'attach'};
  assert.fail('UNEXPECTED_RPC '+name);
 };
 const d={authority:async()=>authority,assertLease:async()=>slot,ovhSecret:()=>({}),rpc,taskOwned:async()=>{},peek:async()=>null,begin:async()=>({claimed:true,id:P,state:'processing'}),finish:async()=>{}};
 d.ovhFetch=async(secret,plan)=>{events.push({name:'provider',plan});if(plan.method==='POST'){assert.equal(events.findLast(e=>e.name==='site_ssl_dispatch')?.args.p_action,'attach');assert.deepEqual(plan.body,{domain:attachment.domain,path:attachment.path,ssl:false,bypassDNSConfiguration:true,cdn:'none',ipLocation:'FR'});const{taskId:ignored,...raw}=ack;void ignored;return raw;}
  if(plan.action==='attachment')return knownRejected?null:unknown||read?attachment:null;
  if(plan.action==='webtask'){assert.equal(plan.path.split('/').at(-1),'101');return{id:101,status:'done'};}
  if(plan.action==='ssl'){sslReads++;if(knownRejected)return null;if(race)return sslReads===1?null:{provider:'LETSENCRYPT',status:'created',taskId:901};return{provider:'LETSENCRYPT',status:certificate,taskId:901};}
  assert.fail('UNEXPECTED_PROVIDER '+plan.action);
 };
 const load=modules({'./nativeGatewayStore':{},'./nativeGatewayQualification':{},'./sslMonitor':{}}),api=load('lib/sites/nativeGatewayService.ts');
 return{events,ack,marker,async run(action='attach'){return api.processNativeGateway({version:1,requestId:'1'.repeat(32),authorityId:A,operation:'ovh',payload:{action,slotId:S,lease}},principal,'a'.repeat(64),new AbortController().signal,d);}};
}
test('real gateway attach enters the shared coordinator and durably marks before its exact sslfalse provider POST',async()=>{
 const f=fixture(),result=await f.run();assert.deepEqual(result,f.ack);assert.equal(f.events.find(e=>e.name==='site_ssl_finish').args.p_result.taskId,101);const names=f.events.map(e=>e.name);assert(names.indexOf('site_ssl_admit')<names.indexOf('site_ssl_dispatch'));assert(names.indexOf('site_ssl_dispatch')<f.events.findIndex(e=>e.name==='provider'&&e.plan.method==='POST'));assert.equal(f.events.filter(e=>e.name==='provider'&&e.plan.method==='POST').length,1);assert.equal(f.events.find(e=>e.name==='site_ssl_begin').args.p_effect_key,E+':ovh:attach');
});
test('busy implicit issuance returns a finite deferred control before any provider call',async()=>{
 const f=fixture({busy:true}),result=await f.run();assert.equal(result.sslControl.dispatched,false);assert.equal(f.events.filter(e=>e.name==='provider').length,0);assert(!f.events.some(e=>e.name==='site_ssl_dispatch'));
});
test('known ACK replay returns its unchanged attachment task without another admission or POST',async()=>{
 const f=fixture({replay:true});assert.deepEqual(await f.run(),f.ack);assert.deepEqual(f.events.map(e=>e.name),['site_ssl_begin']);
});
test('unknown ACK performs scoped attachment plus SSL reads, returns the marker, and never redispatches',async()=>{
 const f=fixture({unknown:true});assert.deepEqual(await f.run(),f.marker);assert.equal(f.events.filter(e=>e.name==='provider'&&e.plan.method==='POST').length,0);assert(f.events.some(e=>e.name==='site_ssl_attachment_reconcile'));
});
test('ordinary SSL GET reconciles the pending attachment with attachment task101 and certificate task901 kept separate',async()=>{
 const f=fixture({read:true,certificate:'created'}),result=await f.run('ssl');assert.equal(result.status,'created');assert(f.events.some(e=>e.name==='site_ssl_attachment_reconcile'));assert(!f.events.some(e=>e.name==='site_ssl_reconcile'));assert(!f.events.some(e=>e.name==='provider'&&e.plan.method==='POST'));
});
test('the last fresh SSL read prevents a sslcreate POST if auto issuance becomes created after the first read',async()=>{
 const f=fixture({race:true}),result=await f.run('sslcreate');assert.equal(result.sslControl.dispatched,false);assert(!f.events.some(e=>e.name==='site_ssl_dispatch'));assert(!f.events.some(e=>e.name==='provider'&&e.plan.method==='POST'));
});

test('known rejection recovery returns a signed defer-capable result on attachment GET without sending another POST',async()=>{
 const f=fixture({knownRejected:true}),result=await f.run('attachment');assert.equal(result.sslControl.dispatched,false);assert(f.events.some(e=>e.name==='site_ssl_reconcile'));assert(!f.events.some(e=>e.name==='provider'&&e.plan.method==='POST'));
 assert.equal(await f.run('attachment'),null);assert.equal(f.events.filter(e=>e.name==='site_ssl_reconcile').length,1);
});

test('actual provider transport recognizes only complete attach HTTP429 refusals and otherwise retains an unknown outcome',async()=>{
 const api=modules()('lib/sites/nativeGatewayOvh.ts'),plan=api.nativeGatewayOvhPlan(authority,principal,slot,{action:'attach',slotId:S,lease});
 for(const complete of[true,false])await assert.rejects(api.nativeGatewayOvhFetch({applicationKey:'SYNTHETIC_APP',applicationSecret:'SYNTHETIC_SECRET',consumerKey:'SYNTHETIC_CONSUMER'},plan,new AbortController().signal,async url=>url.endsWith('/auth/time')?Response.json(Math.floor(Date.now()/1000)):Response.json(complete?{class:'Client::TooManyRequests::RateLimited',message:'local fixture'}:{message:'unproven refusal'},{status:429,headers:{'Retry-After':'60'}})),e=>{assert(e instanceof api.NativeGatewayOvhFailure);assert.equal(e.mutationDispatched,true);assert.equal(!!e.rejectionProof,complete);assert(!e.message.includes('local fixture'));return true;});
});
