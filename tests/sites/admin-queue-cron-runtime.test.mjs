/* Actual private cron and publication consumer. Synthetic providers only. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {createHash,randomUUID} from 'node:crypto';
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'),BASE=process.env.INRCY_TEST_REPO??ROOT;
const require=createRequire(path.join(BASE,'package.json')),ts=require('typescript');
const ADMIN='636340f6-2017-4b1c-b698-49b3e1c7c482',OTHER='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
function modules(stubs={}){const cache=new Map();function load(relative){let key=relative.replaceAll('\\','/');if(!path.extname(key))key+='.ts';if(cache.has(key))return cache.get(key).exports;const file=fs.existsSync(path.join(ROOT,key))?path.join(ROOT,key):path.join(BASE,key),m={exports:{}};cache.set(key,m);const compiled=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText;new Function('module','exports','require',compiled)(m,m.exports,id=>{if(Object.hasOwn(stubs,id))return stubs[id];if(id==='server-only')return{};if(id.startsWith('@/'))return load(id.slice(2));if(id.startsWith('.'))return load(path.posix.normalize(path.posix.join(path.posix.dirname(key),id)));return require(id);});return m.exports;}return load;}
const names=['CRON_SECRET','VERCEL_CRON_SECRET','INRCY_SITE_ADMIN_QUEUE_ENABLED'],saved=Object.fromEntries(names.map(k=>[k,process.env[k]]));
test.after(()=>{for(const k of names)if(saved[k]===undefined)delete process.env[k];else process.env[k]=saved[k];});

test('direct scheduled route and historical recovery require their secret and reject request-supplied scope',async()=>{
 process.env.CRON_SECRET='local-test-secret-only';delete process.env.VERCEL_CRON_SECRET;let calls=0;
 let notices=0;
 const load=modules({'@/lib/sites/domainOrderNotices':{runDomainOrderNotices:async signal=>{notices++;assert(!signal.aborted);throw Error('fixture-only outage');}},
  '@/lib/env':{optionalEnv:(key,fallback)=>fallback},'@/lib/sites/access':{siteJson:(body,status=200)=>Response.json(body,{status})},'@/lib/sites/adminQueueCron':{runAdminQueueCron:async signal=>{calls++;assert(!signal.aborted);return{status:'processed'};}},'@/lib/sites/siteStaticCron':{runStaticSiteCron:async signal=>{calls++;assert(!signal.aborted);return{status:'processed'};}}});
 for(const route of ['app/api/cron/sites-admin-queue/route.ts','app/api/cron/sites-direct/route.ts']){calls=0;
 const {GET,POST}=load(route);
 assert.equal((await GET(new Request('https://app.example.test/api/cron/sites-admin-queue'))).status,401);
 for(const [suffix,headers]of[['?accountId='+OTHER,{}],['?secret=local-test-secret-only',{}],['',{'X-Inrcy-Account-Id':OTHER}],['',{'x-cron-user-id':OTHER}]])assert.equal((await GET(new Request('https://app.example.test/api/cron/sites-admin-queue'+suffix,{headers:{authorization:'Bearer local-test-secret-only',...headers}}))).status,400);
 assert.equal(notices,0);assert.equal(calls,0);assert.equal((await (POST??GET)(new Request('https://app.example.test/api/cron/sites-admin-queue',{method:POST?'POST':'GET',headers:{authorization:'Bearer local-test-secret-only'}}))).status,200);assert.equal(calls,1);
 assert.equal(notices,route.includes('sites-direct')?1:0);
 }
 const schedules=JSON.parse(fs.readFileSync(path.join(BASE,'vercel.json'),'utf8')).crons;assert.equal(schedules.find(x=>x.path==='/api/cron/sites-direct').schedule,'*/1 * * * *');assert.equal(schedules.some(x=>x.path==='/api/cron/sites-admin-queue'),false);
});

test('historical recovery refreshes pilot access and recovers accepted work without any new WordPress provisioning',async()=>{
 const identity={accountId:ADMIN,actorId:ADMIN},events=[];let allowed=true,failDomain=false;
 const load=modules({'./adminPilotAccess':{readSiteAdminPilotConfig:()=>identity,isSiteAdminPilotIdentityAllowed:async(a,b)=>{events.push('identity');return allowed&&a===ADMIN&&b===ADMIN;}},'./creationAccess':{requireSiteCreationRecoveryAccess:async(a,b)=>{events.push('access');assert.deepEqual({accountId:a,actorId:b},identity);return{canManageInfrastructure:true};}},'./commonPoolRefillRuntime':{runConfiguredCommonPoolRefill:async()=>{events.push('prepare');throw Error('RETIRED_PROVIDER_MUST_NEVER_RUN');}},'./domainLaunchRecovery':{runConfiguredDomainLaunchRecovery:async(signal,scope)=>{events.push('domains');assert.deepEqual(scope,identity);assert(!signal.aborted);if(failDomain)throw Error('SITE_DOMAIN_UNAVAILABLE');return{status:'processed',selected:1};}},'./commonPoolPublicationRecovery':{runConfiguredPoolPublicationRecovery:async(signal,scope)=>{events.push('publish');assert.deepEqual(scope,identity);assert(!signal.aborted);return{completed:1};}}});
 const {runAdminQueueCron}=load('lib/sites/adminQueueCron.ts'),signal=new AbortController().signal;
 delete process.env.INRCY_SITE_ADMIN_QUEUE_ENABLED;assert.deepEqual(await runAdminQueueCron(signal),{status:'disabled'});assert.deepEqual(events,[]);
 process.env.INRCY_SITE_ADMIN_QUEUE_ENABLED='true';const result=await runAdminQueueCron(signal);assert.equal(result.publications.completed,1);assert.equal(result.domains.selected,1);assert.deepEqual(events,['identity','access','domains','publish']);
 assert.equal(result.provisioning.status,'retired');assert.equal(events.includes('prepare'),false);
 events.length=0;failDomain=true;assert.equal((await runAdminQueueCron(signal)).domains.status,'retry_pending');assert.equal(events.at(-1),'publish');
 events.length=0;allowed=false;await assert.rejects(runAdminQueueCron(signal),/SITE_ACCESS_DENIED/);assert.deepEqual(events,['identity']);
});

function publicationFixture(){
 const project={id:'immutable-project'},projectHash=createHash('sha256').update(JSON.stringify(project)).digest('hex');
 const job={demandId:randomUUID(),accountId:ADMIN,actorId:ADMIN,assignmentId:randomUUID(),project,projectHash,idempotencyKey:randomUUID(),publicationKey:randomUUID(),publicationExpectedVersion:0,epoch:1,fence:randomUUID(),leaseExpiresAt:new Date(Date.now()+300000).toISOString(),attempts:1,status:'reserved',jobStatus:'processing',assignmentStatus:'reserved'};
 const stubs={'./generatedProject':{parseGeneratedSite:x=>x},'./siteAdminDatabase':{siteAdminDatabase:{}},'./creationAccess':{},'./poolStore':{},'./poolAssignments':{},'./publishing':{},'./adminPilotAccess':{}};
 return{job,stubs};
}
test('busy and pending publication keep the exact final intent queued; later success uses its original publication key',async()=>{
 const {job,stubs}=publicationFixture(),{recoverPoolPublications}=modules(stubs)('lib/sites/commonPoolPublicationRecovery.ts'),settlements=[],seen=[];let mode='busy';
 const deps={claim:async()=>[job],renew:async()=>job,access:async(a,b)=>({accountId:a,actorId:b}),prepare:async()=>{},publish:async current=>{seen.push({project:current.project,key:current.publicationKey});if(mode==='busy')throw Error('SITE_SQL_CAPACITY_UNAVAILABLE');return{status:mode,projectHash:job.projectHash,idempotencyKey:job.publicationKey};},settle:async(current,outcome,code)=>settlements.push({demand:current.demandId,outcome,code})};
 const signal=new AbortController().signal;
 assert.equal((await recoverPoolPublications(deps,signal)).retry,1);mode='pending';assert.equal((await recoverPoolPublications(deps,signal)).retry,1);mode='applied';assert.equal((await recoverPoolPublications(deps,signal)).completed,1);
 assert.deepEqual(settlements.map(x=>x.outcome),['retry','retry','completed']);assert(settlements.every(x=>x.demand===job.demandId));assert(seen.every(x=>x.key===job.publicationKey&&x.project===job.project));
});

test('configured publication consumer remains closed without scope and rejects any cross-account claimed row',async()=>{
 const {job,stubs}=publicationFixture();let claims=0;
 const client={from(){const q={select(){return q;},eq(){return q;},abortSignal(){return q;},async maybeSingle(){return{data:{publication_max_parallel:6,global_max_parallel:6},error:null};}};return q;},rpc(name,args){assert.equal(name,'site_admin_pool_publication_claim');assert.equal(args.p_account_id,ADMIN);assert.equal(args.p_actor_id,ADMIN);assert.equal(args.p_limit,6);claims++;return{abortSignal(){return this;},async then(resolve){return resolve({data:[{...job,accountId:OTHER}],error:null});}};}};
 stubs['./siteAdminDatabase']={siteAdminDatabase:client};stubs['./adminPilotAccess']={isSiteAdminPilotIdentityAllowed:async(a,b)=>a===ADMIN&&b===ADMIN};stubs['./creationAccess']={requireSiteCreationRecoveryAccess:async()=>({canManageInfrastructure:true})};
 const {runConfiguredPoolPublicationRecovery}=modules(stubs)('lib/sites/commonPoolPublicationRecovery.ts'),signal=new AbortController().signal;
 await assert.rejects(runConfiguredPoolPublicationRecovery(signal),/SITE_ACCESS_DENIED/);await assert.rejects(runConfiguredPoolPublicationRecovery(signal,{accountId:OTHER,actorId:OTHER}),/SITE_ACCESS_DENIED/);assert.equal(claims,0);
 await assert.rejects(runConfiguredPoolPublicationRecovery(signal,{accountId:ADMIN,actorId:ADMIN}),/SITE_SQL_INVALID_RESPONSE/);assert.equal(claims,1);
});
