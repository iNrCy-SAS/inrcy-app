/* Real route, pilot opt-in, recovery authorization and TLS monitor; no network. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';

const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'),BASE=process.env.INRCY_TEST_REPO??ROOT;
const require=createRequire(path.join(BASE,'package.json')),ts=require('typescript');
const ADMIN='636340f6-2017-4b1c-b698-49b3e1c7c482',OTHER='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',POOL='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const envNames=['CRON_SECRET','VERCEL_CRON_SECRET','INRCY_SITE_ADMIN_PILOT_ENABLED','INRCY_SITE_ADMIN_PILOT_ACCOUNT_ID','INRCY_SITE_ADMIN_PILOT_ACTOR_ID','INRCY_SITE_ADMIN_QUEUE_ENABLED'];
const saved=Object.fromEntries(envNames.map(k=>[k,process.env[k]]));
test.after(()=>{for(const k of envNames)if(saved[k]===undefined)delete process.env[k];else process.env[k]=saved[k];});

function fixture(options={}){
  process.env.CRON_SECRET='synthetic-cron-secret';delete process.env.VERCEL_CRON_SECRET;
  process.env.INRCY_SITE_ADMIN_PILOT_ENABLED='true';process.env.INRCY_SITE_ADMIN_PILOT_ACCOUNT_ID=ADMIN;process.env.INRCY_SITE_ADMIN_PILOT_ACTOR_ID=ADMIN;
  process.env.INRCY_SITE_ADMIN_QUEUE_ENABLED='false';
  const events=[],queries=[],timeouts=[],deadline=new AbortController();let persisted=0;
  const owner={account_id:ADMIN,auth_user_id:ADMIN,role:'owner',is_default:true};
  function query(table){
    assert(['profiles','inrcy_account_members'].includes(table),'no unrelated database access');
    const filters=[],state={inQuery:false,signal:null};
    function result(single){
      state.signal?.throwIfAborted();queries.push({table,filters,signal:state.signal});
      if(options.abortDuringAccess)deadline.abort(Error('synthetic authorization deadline'));
      const role=options.revoked || options.revokedAfterPilot&&state.inQuery?'member':'admin';
      return {data:table==='profiles'?(single?{user_id:ADMIN,role}:[{user_id:ADMIN,role}]):[owner],error:null};
    }
    return {select(){return this;},eq(k,v){filters.push([k,v]);return this;},in(k,v){filters.push([k,v]);state.inQuery=true;return this;},limit(){return this;},abortSignal(signal){state.signal=signal;return this;},maybeSingle(){return Promise.resolve(result(true));},then(resolve,reject){try{return Promise.resolve(result(false)).then(resolve,reject);}catch(error){return Promise.reject(error).then(resolve,reject);}}};
  }
  const admin={from:query,rpc(name,args){
    assert(['site_ssl_certificate_due','site_ssl_record_certificate'].includes(name),'TLS RPCs only');
    return {async abortSignal(signal){signal?.throwIfAborted();events.push(name);if(name==='site_ssl_certificate_due'){assert.deepEqual(args,{p_limit:20});return {data:[{poolId:POOL,technicalUrl:'https://s-aaaaaaaaaaaa4aaa8aaaaaaaaaaaaaaa.inrcy.fr/'}],error:null};}
      persisted++;assert.equal(args.p_pool_id,POOL);return {data:{poolId:POOL},error:null};}};
  }};
  class SiteApiError extends Error{constructor(code,status=400){super(code);this.code=code;this.status=status;}}
  const stubs={
    '@/lib/env':{optionalEnv:(_k,fallback)=>fallback},
    '@/lib/multicompte/server':{getCurrentInrcyAccountScope:()=>assert.fail('cron must not use a browser account')},
    '@/lib/supabaseAdmin':{supabaseAdmin:admin},
    '@/lib/supabaseServer':{createSupabaseServer:()=>assert.fail('no browser session access')},
    '@/lib/accountBillingSubscriptionServer':{getApprovedAccountSubscription:()=>assert.fail('infrastructure-only must not enter billing')},
    './siteAdminDatabase':{siteAdminDatabase:admin},
    '@/lib/sites/access':{SiteApiError,siteJson:(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store, private'}}),requireSiteAccess:()=>assert.fail('no browser account')},
    './access':{SiteApiError,requireSiteAccess:()=>assert.fail('no browser account')},
    './sslCertificates':{technicalTlsReady:()=>true,inspectTechnicalTls:async(poolId,technicalUrl,signal)=>{
      events.push('inspect_tls');assert.equal(poolId,POOL);signal.throwIfAborted();
      if(options.abortDuringInspect){deadline.abort(Error('synthetic monitor deadline'));signal.throwIfAborted();}
      return {poolId,technicalUrl,observedAt:new Date().toISOString(),validUntil:new Date(Date.now()+86400000).toISOString(),tlsVerified:true,certificateSha256:'c'.repeat(64),proofHash:'d'.repeat(64)};
    }},
  };
  const cache=new Map();
  function load(relative){let key=relative.replaceAll('\\','/');if(!path.extname(key))key+='.ts';if(cache.has(key))return cache.get(key).exports;
    const forbidden=/commonPool(?:HealthMonitor|RefillRuntime|PublicationRecovery)|domainLaunchRecovery|adminQueueCron/;assert(!forbidden.test(key),'no queue, incidents, metrics or domain consumer imports');
    const file=fs.existsSync(path.join(ROOT,key))?path.join(ROOT,key):path.join(BASE,key),m={exports:{}};cache.set(key,m);
    const compiled=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText;
    const signals=key==='lib/sites/technicalTlsCron.ts'?{any:AbortSignal.any.bind(AbortSignal),timeout(ms){timeouts.push(ms);return deadline.signal;}}:AbortSignal;
    new Function('module','exports','require','AbortSignal',compiled)(m,m.exports,id=>{if(Object.hasOwn(stubs,id))return stubs[id];if(id==='server-only')return{};if(id.startsWith('@/'))return load(id.slice(2));if(id.startsWith('.'))return load(path.posix.normalize(path.posix.join(path.posix.dirname(key),id)));return require(id);},signals);return m.exports;
  }
  const route=()=>load('app/api/cron/sites-technical-tls/route.ts');
  return {events,queries,timeouts,deadline,load,get persisted(){return persisted;},get:request=>route().GET(request??new Request('https://app.example.test/api/cron/sites-technical-tls',{headers:{authorization:'Bearer synthetic-cron-secret'}}))};
}

test('real cron authentication refuses absent or wrong secrets before any scope/TLS access',async()=>{
  const f=fixture();
  for(const headers of [{},{authorization:'Bearer wrong'},{'x-cron-secret':'wrong'}])assert.equal((await f.get(new Request('https://app.example.test/api/cron/sites-technical-tls',{headers}))).status,401);
  delete process.env.CRON_SECRET;assert.equal((await f.get()).status,401);
  assert.deepEqual(f.queries,[]);assert.deepEqual(f.events,[]);
});

test('query/body and request-supplied identity are rejected; either configured cron secret can authenticate',async()=>{
  const f=fixture();
  for(const [suffix,headers]of [['?secret=synthetic-cron-secret',{}],['?accountId='+OTHER,{}],['',{'X-Inrcy-Account-Id':OTHER}],['',{'x-cron-user-id':OTHER}],['',{'x-inr-agent-user-id':OTHER}],['',{'content-length':'1'}]])assert.equal((await f.get(new Request('https://app.example.test/api/cron/sites-technical-tls'+suffix,{headers:{authorization:'Bearer synthetic-cron-secret',...headers}}))).status,400);
  assert.deepEqual(f.events,[]);assert.deepEqual(f.queries,[]);
  process.env.VERCEL_CRON_SECRET='synthetic-vercel-secret';assert.equal((await f.get(new Request('https://app.example.test/api/cron/sites-technical-tls',{headers:{authorization:'Bearer synthetic-vercel-secret'}}))).status,200);
});

test('pilot opt-out or a foreign configured principal cannot reach authorization or TLS',async()=>{
  const f=fixture();process.env.INRCY_SITE_ADMIN_PILOT_ENABLED='false';assert.deepEqual(await (await f.get()).json(),{ok:true,status:'disabled'});
  process.env.INRCY_SITE_ADMIN_PILOT_ENABLED='true';process.env.INRCY_SITE_ADMIN_PILOT_ACCOUNT_ID=OTHER;assert.deepEqual(await (await f.get()).json(),{ok:true,status:'disabled'});
  assert.deepEqual(f.queries,[]);assert.deepEqual(f.events,[]);
});

test('real authoritative role revocation, including after pilot verification, prevents every TLS operation',async()=>{
  for(const options of [{revoked:true},{revokedAfterPilot:true}]){const f=fixture(options),response=await f.get();assert.equal(response.status,503);assert.equal((await response.json()).code,'SITE_TLS_MONITOR_RETRY_PENDING');assert(f.queries.length>0);assert.deepEqual(f.events,[]);assert.equal(f.persisted,0);}
});

test('queue=false still performs only real canonical TLS inventory and persistence after real recovery access',async()=>{
  const f=fixture(),response=await f.get(),body=await response.json();assert.equal(response.status,200);assert.equal(body.status,'completed');assert.equal(body.persisted,1);assert.equal(process.env.INRCY_SITE_ADMIN_QUEUE_ENABLED,'false');
  assert.deepEqual(f.timeouts,[10000]);assert.deepEqual(f.events,['site_ssl_certificate_due','inspect_tls','site_ssl_record_certificate']);assert.equal(f.persisted,1);
  assert(f.queries.some(q=>q.table==='profiles'&&q.filters.some(([k])=>k==='user_id')));assert(f.queries.some(q=>q.table==='profiles'&&q.filters.some(([k,v])=>k==='user_id'&&Array.isArray(v))));
  assert(f.queries.every(q=>q.signal instanceof AbortSignal));assert.doesNotMatch(JSON.stringify(body),/synthetic-cron-secret|authorization|credential|certificateSha256|technicalUrl/);
});

test('aborted input and deadline during authoritative access cause zero inventory or persistence',async()=>{
  const f=fixture(),abort=new AbortController();abort.abort();await assert.rejects(f.load('lib/sites/technicalTlsCron.ts').runTechnicalTlsCron(abort.signal));assert.deepEqual(f.events,[]);assert.deepEqual(f.queries,[]);
  const during=fixture({abortDuringAccess:true});assert.equal((await during.get()).status,503);assert.deepEqual(during.events,[]);assert.equal(during.persisted,0);
});

test('the ten-second monitor deadline prevents a TLS persistence after an aborted inspection',async()=>{
  const f=fixture({abortDuringInspect:true}),response=await f.get(),body=await response.json();assert.equal(response.status,200);assert.equal(body.status,'degraded');assert.equal(body.persisted,0);assert.equal(f.persisted,0);assert.deepEqual(f.events,['site_ssl_certificate_due','inspect_tls']);
});

test('the dedicated TLS route is scheduled every minute alongside the new direct queue, with the old creation queue unscheduled',()=>{
  const config=JSON.parse(fs.readFileSync(path.join(ROOT,'vercel.json'),'utf8'));
  assert.equal(config.crons.filter(c=>c.path==='/api/cron/sites-technical-tls').length,1);assert.equal(config.crons.find(c=>c.path==='/api/cron/sites-technical-tls').schedule,'*/1 * * * *');assert.equal(config.crons.find(c=>c.path==='/api/cron/sites-direct').schedule,'*/1 * * * *');assert.equal(config.crons.some(c=>c.path==='/api/cron/sites-admin-queue'),false);
});
