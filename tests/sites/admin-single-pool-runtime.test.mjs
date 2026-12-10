/* Actual route/client/runtime modules, synthetic auth/provider boundaries only. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {createHash,createHmac} from 'node:crypto';
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'),BASE=process.env.INRCY_TEST_REPO??ROOT;
const require=createRequire(path.join(BASE,'package.json')),ts=require('typescript');
const ADMIN='636340f6-2017-4b1c-b698-49b3e1c7c482',OTHER='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',A='5295077a-1456-4a30-af6d-20ee3a450f14',D='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
function modules(stubs={}){const cache=new Map();function load(relative){let key=relative.replaceAll('\\','/');if(!path.extname(key))key+='.ts';if(path.isAbsolute(key)){key=key.startsWith(ROOT)?path.relative(ROOT,key):path.relative(BASE,key);key=key.replaceAll('\\','/');}if(cache.has(key))return cache.get(key).exports;const file=fs.existsSync(path.join(ROOT,key))?path.join(ROOT,key):path.join(BASE,key),m={exports:{}};cache.set(key,m);const compiled=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText;new Function('module','exports','require',compiled)(m,m.exports,id=>{if(Object.hasOwn(stubs,id))return stubs[id];if(id==='server-only')return{};if(id.startsWith('@/'))return load(id.slice(2));if(id.startsWith('.'))return load(path.posix.normalize(path.posix.join(path.posix.dirname(key),id)));return require(id);});return m.exports;}return load;}
const names=['INRCY_SITE_ADMIN_PILOT_ENABLED','INRCY_SITE_ADMIN_PILOT_ACTOR_ID','INRCY_SITE_ADMIN_PILOT_ACCOUNT_ID'],saved=Object.fromEntries(names.map(k=>[k,process.env[k]]));
test.after(()=>{for(const k of names)if(saved[k]===undefined)delete process.env[k];else process.env[k]=saved[k];});
function routeFixture(){
 Object.assign(process.env,{INRCY_SITE_ADMIN_PILOT_ENABLED:'true',INRCY_SITE_ADMIN_PILOT_ACTOR_ID:ADMIN,INRCY_SITE_ADMIN_PILOT_ACCOUNT_ID:ADMIN});
 const state={actor:ADMIN,account:ADMIN,role:'admin',member:true,scopeReads:0,revokeAfter:Infinity,runs:[],demand:{id:D,status:'waiting'},rate:null,error:null};
 function from(table){const eq=[];let inside=[];const q={select(){return q;},eq(k,v){eq.push([k,v]);return q;},in(k,vs){inside.push([k,vs]);return q;},limit(){return q;},abortSignal(){return q;},async maybeSingle(){return run(true);},then(ok,fail){return Promise.resolve(run(false)).then(ok,fail);}};function run(single){let data;if(table==='profiles')data=[{user_id:state.actor,role:state.role}];else if(table==='inrcy_account_members')data=state.member?[{account_id:state.account,auth_user_id:state.actor,role:'owner',is_default:true}]:[];else throw Error('NO_PRIVATE_TABLE_BEFORE_RUN');data=data.filter(r=>eq.every(([k,v])=>r[k]===v)&&inside.every(([k,vs])=>vs.includes(r[k])));return{data:single?data[0]??null:data,error:null};}return q;}
 const load=modules({
  '@/lib/supabaseAdmin':{supabaseAdmin:{from}},
  '@/lib/multicompte/server':{getCurrentInrcyAccountScope:async()=>{if(++state.scopeReads>=state.revokeAfter)state.role='user';return{user:{id:state.actor},scope:{activeAccount:{id:state.account}}};}},
  '@/lib/roles':{ADMIN_USER_IDS:[ADMIN]},'@/lib/dashboardEditionServer':{getDashboardEditionForAccountId:async()=>{throw Error('NO_BILLING');}},
  '@/lib/dashboardEdition':{hasPremiumDashboardAccess:()=>true},'@/lib/accountSubscriptionAccess':{getActiveSubscriptionAccountIds:async()=>new Set()},
  '@/lib/reviewerAccess':{hasFullProductReviewerAccess:()=>false},'@/lib/accountBillingSubscriptionServer':{getApprovedAccountSubscription:async()=>{throw Error('NO_BILLING');}},
  '@/lib/rateLimit':{enforceRateLimit:async()=>state.rate},'next/server':{NextResponse:{json:(body,init)=>Response.json(body,init)}},
  './commonSqlPoolDemands':{readCurrentCommonPoolDemand:async()=>state.demand},
  './commonPoolRefillRuntime':{runConfiguredCommonPoolRefill:async(signal,options)=>{state.runs.push(options);assert.equal(signal.aborted,false);if(state.error)throw state.error;return{status:'pending',workers:[{status:'idle'}]};}},
 });
 const request=(body={},headers={})=>new Request('https://app.example.test/api/sites/pool/run',{method:'POST',headers:{'X-Inrcy-Account-Id':state.account,'Content-Type':'application/json',Origin:'https://app.example.test',...headers},body:JSON.stringify(body)});
 return{state,request,POST:load('app/api/sites/pool/run/route.ts').POST};
}
test('real route rejects other admin accounts, switched accounts and forged actor/account headers before runtime',async()=>{
 for(const change of [s=>{s.actor=OTHER;s.account=OTHER;},s=>{s.account=OTHER;},s=>{s.role='user';},s=>{s.member=false;}]){const f=routeFixture();change(f.state);const r=await f.POST(f.request());assert.equal(r.status,403);assert.equal(f.state.runs.length,0);}
 const f=routeFixture();assert.equal((await f.POST(f.request({}, {'X-Inrcy-Account-Id':OTHER}))).status,409);assert.equal(f.state.runs.length,0);
});
test('origin, content type, rate limit and browser-supplied scope cannot launch a worker',async()=>{
 for(const [body,headers,status] of [[{}, {Origin:'https://foreign.example'},403],[{}, {'Content-Type':'text/plain'},415],[{authorityId:A},{},400],[{accountId:ADMIN,limit:50},{},400]]){const f=routeFixture();assert.equal((await f.POST(f.request(body,headers))).status,status);assert.equal(f.state.runs.length,0);}
 const f=routeFixture();f.state.rate=Response.json({ok:false},{status:429});assert.equal((await f.POST(f.request())).status,429);assert.equal(f.state.runs.length,0);
});
test('the allowed route sends only the authenticated account and persisted demand; no browser authority',async()=>{
 const f=routeFixture(),r=await f.POST(f.request());assert.equal(r.status,200);assert.equal((await r.json()).status,'pending');
 assert.deepEqual(f.state.runs,[{adminScope:{accountId:ADMIN,actorId:ADMIN,demandId:D}}]);
});
test('no waiting demand and revoked membership cannot trigger provisioning; capacity errors remain finite',async()=>{
 for(const demand of [null,{id:D,status:'reserved'}]){const f=routeFixture();f.state.demand=demand;assert.equal((await f.POST(f.request())).status,200);assert.equal(f.state.runs.length,0);}
 const f=routeFixture();f.state.revokeAfter=2;assert.equal((await f.POST(f.request())).status,403);assert.equal(f.state.runs.length,0);
 const g=routeFixture();g.state.error=Error('SITE_SQL_CAPACITY_UNAVAILABLE');const r=await g.POST(g.request());assert.equal(r.status,503);assert.equal((await r.json()).code,'SITE_SQL_CAPACITY_UNAVAILABLE');
});

function queueRuntimeFixture({blocked=null,unavailable=null,idle=false}={}){
 const B='22222222-2222-4222-8222-222222222222',events=[],counts=new Map([[A,0],[B,0]]);
 const client={from(table){assert.equal(table,'site_sql_authorities');const q={select(){return q;},eq(){return q;},order(){return q;},limit(){return q;},abortSignal(){return q;},then(resolve){return Promise.resolve(resolve({data:[{id:A,max_parallel:3},{id:B,max_parallel:3}],error:null}));}};return q;},rpc(name,args){events.push({name,args});return{abortSignal(){return this;},async then(resolve){
  if(name==='site_admin_pool_resume')return resolve({data:{id:args.p_demand_id,status:'waiting'},error:null});
  assert.equal(name,'site_admin_pool_claim_next');if(idle)return resolve({data:{status:'idle',plan:{status:'idle',slotId:null},job:null},error:null});if(args.p_authority_id===blocked)return resolve({data:{status:'waiting_capacity',plan:null,job:null},error:null});
  const id=args.p_authority_id,index=counts.get(id);counts.set(id,index+1);const slotId=crypto.randomUUID(),demandId=id===A&&index===0?D:crypto.randomUUID(),accountId=id===A?ADMIN:OTHER;
  const plan={status:'planned',slotId,authorityId:id,accountId,actorId:accountId,demandId};
  const job={slotId,authorityId:id,authorityFingerprint:'a'.repeat(64),operationId:crypto.randomUUID(),prefix:'inrcy_pool_1234567890_',schemaName:'inrcy_site_1234567890',databaseUser:'inrcy_s_12345678',namespaceMode:'database_per_site',poolId:null,placement:null,nativeProof:null,kind:'provision_blank',phase:'blocked',sqlCredentialPolicyVersion:2,sqlNamespaceBindingHash:null,version:1,epoch:1,fence:args.p_worker_id,leaseExpiresAt:new Date(Date.now()+300000).toISOString()};
  return resolve({data:{status:'claimed',plan,job},error:null});
 }};}};
 const load=modules({
  './siteAdminDatabase':{siteAdminDatabase:client},
  './creationAccess':{requireSiteCreationRecoveryAccess:async(accountId,actorId)=>{assert([ADMIN,OTHER].includes(accountId)&&accountId===actorId);return{accountId,actorId,canManageInfrastructure:true};}},
  './adminPilotAccess':{isSiteAdminPilotIdentityAllowed:async(accountId,actorId)=>accountId===ADMIN&&actorId===ADMIN},
  './commonPoolNativeTransport':{commonPoolTransportConfiguration:()=>({}),createCommonPoolNativeTransport:()=>({configured:id=>id===undefined||[A,B].includes(id)})},
  './commonPoolNativeDriver':{createCommonPoolNativeDriver:()=>({configured:()=>true,refreshCapacity:async id=>{events.push({name:'capacity',id});if(id===unavailable)throw Error('SITE_SQL_PROVIDER_UNAVAILABLE');}})},
  './commonPoolRuntimeMetrics':{readConfiguredCommonPoolRuntimeMetrics:async()=>{}},
 });
 return{B,events,async run(){return load('lib/sites/commonPoolRefillRuntime.ts').runConfiguredCommonPoolRefill(new AbortController().signal,{adminScope:{accountId:ADMIN,actorId:ADMIN,demandId:D}});}};
}
test('existing fleet probes both server-bound authorities before six configured atomic claims and resumes each demand only',async()=>{
 const f=queueRuntimeFixture(),result=await f.run();assert.equal(result.workers.length,6);
 assert.deepEqual(f.events.filter(e=>e.name==='capacity').map(e=>e.id),[A,f.B]);assert(f.events.findIndex(e=>e.name==='site_admin_pool_claim_next')>f.events.map(e=>e.name).lastIndexOf('capacity'));
 assert.equal(f.events.filter(e=>e.name==='site_admin_pool_claim_next'&&e.args.p_authority_id===A).length,3);assert.equal(f.events.filter(e=>e.name==='site_admin_pool_claim_next'&&e.args.p_authority_id===f.B).length,3);
 assert.equal(f.events.filter(e=>e.name==='site_admin_pool_resume').length,6);assert(!f.events.some(e=>e.name==='site_sql_pool_ensure'));
});
test('one capacity-blocked hosting does not suppress the healthy hosting workers',async()=>{
 const f=queueRuntimeFixture({blocked:A}),result=await f.run();assert.equal(result.workers.filter(w=>w.status==='blocked').length,3);assert.equal(f.events.filter(e=>e.name==='site_admin_pool_resume').length,3);
});
test('an unavailable native hosting is isolated while the other hosting gets its configured three workers',async()=>{
 const f=queueRuntimeFixture({unavailable:A});await f.run();assert.equal(f.events.filter(e=>e.name==='site_admin_pool_claim_next'&&e.args.p_authority_id===f.B).length,3);assert.equal(f.events.filter(e=>e.name==='site_admin_pool_claim_next'&&e.args.p_authority_id===A).length,0);
});

test('an empty durable queue is idle and never tries to resume an invented demand',async()=>{
 const f=queueRuntimeFixture({idle:true}),result=await f.run();assert(result.workers.every(w=>w.status==='idle'));assert.equal(f.events.filter(e=>e.name==='site_admin_pool_resume').length,0);
});

test('HTTP 200 waiting_capacity polls with backoff and retains the same project, demand and keys without generation or credits',async()=>{
 const calls=[],project={id:'fixture-project'},hash=createHash('sha256').update(JSON.stringify(project)).digest('hex'),prepareKey='11111111-1111-4111-8111-111111111111';let saved,posts=0;
 const demand={id:D,status:'waiting',projectHash:hash,assignmentId:null,idempotencyKey:prepareKey,project,publicationKey:prepareKey,publicationExpectedVersion:0};
 const originalFetch=globalThis.fetch;globalThis.fetch=async(url,options)=>{
  const method=options.method??'GET',body=options.body?JSON.parse(options.body):undefined;calls.push({url,method,body});assert.equal(options.headers['X-Inrcy-Account-Id'],ADMIN);
  if(url.startsWith('/api/sites/pool?')&&method==='GET'){assert.equal(new URL(url,'https://app.example.test').searchParams.get('idempotencyKey'),prepareKey);return Response.json({ok:true,accountId:ADMIN,assignment:null,request:posts?demand:null,existingConnection:false});}
  if(url==='/api/sites/pool'&&method==='POST'){posts++;assert.equal(body.idempotencyKey,prepareKey);assert.equal(body.publicationKey,prepareKey);return Response.json({ok:true,accountId:ADMIN,assignment:null,request:demand});}
  if(url==='/api/sites/pool/run')return Response.json({ok:true,accountId:ADMIN,status:'waiting_capacity',workers:[]});assert.fail('NO_GENERATION_OR_CREDIT_CALL '+url);
 };
 try{
  const load=modules({'@/lib/sites/generatedProject':{parseGeneratedSite:x=>x},'./siteGenerationRecoveryClient':{requestRecoverableSiteGeneration:async()=>assert.fail('no second generation')}});
  const api=load('app/dashboard/sites/siteCreateClient.ts');let intent={version:1,accountId:ADMIN,prepareKey,publicationKey:prepareKey,publicationExpectedVersion:null,preparation:null,publication:null};
  let waits=0;await assert.rejects(api.launchWordPress({accountId:ADMIN,project,intent,signal:new AbortController().signal,persistIntent:i=>{saved=i;},waitForPreparation:async()=>{if(++waits===3)throw Error('LOCAL_TEST_STOP_AFTER_BACKOFF');}}),e=>{assert.equal(e.code,'SITE_REQUEST_FAILED');intent=e.intent;assert.equal(intent.preparation.requestId,D);return true;});assert.equal(waits,3);
  assert.equal(posts,2);assert.deepEqual(calls.filter(c=>c.url==='/api/sites/pool/run').map(c=>c.body),[{},{}]);assert.equal(saved.preparation.requestId,D);assert.equal(saved.prepareKey,prepareKey);
  assert.equal(load('app/dashboard/sites/siteConnectionClient.ts').siteConnectionErrorKey('SITE_SQL_CAPACITY_UNAVAILABLE'),'launchWaitingCapacity');
 }finally{globalThis.fetch=originalFetch;}
});

test('a raced HTTP503 capacity refusal remains an automatic queued wait while access failures stay closed',async()=>{
 const originalFetch=globalThis.fetch,api=modules()('app/dashboard/sites/siteConnectionClient.ts');
 try{
  globalThis.fetch=async()=>Response.json({ok:false,code:'SITE_SQL_CAPACITY_UNAVAILABLE'},{status:503});
  assert.equal(await api.requestAdminPoolPreparation(ADMIN,new AbortController().signal),'waiting_capacity');
  globalThis.fetch=async()=>Response.json({ok:false,code:'SITE_ACCESS_DENIED'},{status:403});
  await assert.rejects(api.requestAdminPoolPreparation(ADMIN,new AbortController().signal),e=>e.code==='SITE_ACCESS_DENIED');
 }finally{globalThis.fetch=originalFetch;}
});

test('unchanged native transport rejects unsigned/tampered responses and TLS bypass; valid HMAC still works',async()=>{
 const api=modules()('lib/sites/commonPoolNativeTransport.ts'),secret=Buffer.alloc(32,7).toString('base64'),sha=x=>createHash('sha256').update(x).digest('hex');
 const route={endpoint:'https://native.example.test/provision',key:secret,verified:true,authorityId:A};
 assert.equal(api.createCommonPoolNativeTransport(api.commonPoolTransportConfiguration({INRCY_WCD_PROVISIONER_URL:route.endpoint,INRCY_WCD_PROVISIONER_KEY:secret,INRCY_WCD_PROVISIONER_VERIFIED:'1',INRCY_WCD_PROVISIONER_AUTHORITY_ID:A,NODE_TLS_REJECT_UNAUTHORIZED:'0'})).configured(),false);
 for(const tamper of [false,true]){const client=api.createCommonPoolNativeTransport(route,{fetcher:async(url,init)=>{assert.equal(url,route.endpoint);const body=JSON.parse(init.body),stamp=init.headers['X-Inrcy-Provisioner-Timestamp'],requestHash=sha(init.body),expected=createHmac('sha256',Buffer.from(secret,'base64')).update(stamp+'\n'+body.requestId+'\n'+requestHash).digest('hex');assert.equal(init.headers['X-Inrcy-Provisioner-Signature'],expected);
  const text=JSON.stringify({version:1,requestId:body.requestId,requestHash,ok:true,result:{tlsVerified:true}}),signature=createHmac('sha256',Buffer.from(secret,'base64')).update(stamp+'\n'+body.requestId+'\n'+sha(text)+'\n'+requestHash).digest('hex');return new Response(text,{headers:{'X-Inrcy-Provisioner-Timestamp':stamp,'X-Inrcy-Provisioner-Signature':tamper?'0'.repeat(64):signature}});}});
  const run=()=>client.call('capacity',{databaseAuthorityId:A},new AbortController().signal);if(tamper)await assert.rejects(run(),/SITE_SQL_PROVIDER_UNVERIFIED_RESPONSE/);else assert.equal((await run()).tlsVerified,true);
 }
});
