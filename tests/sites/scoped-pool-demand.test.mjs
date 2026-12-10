/* Actual client, route, demand store and project parser. Synthetic auth/DB/provider boundaries; no network. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const BASE=process.env.INRCY_TEST_REPO??ROOT;
const require=createRequire(path.join(BASE,'package.json')),ts=require('typescript');
const ADMIN='636340f6-2017-4b1c-b698-49b3e1c7c482',OTHER='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const KEY='11111111-1111-4111-8111-111111111111',TECH_KEY='22222222-2222-4222-8222-222222222222';
const DEMAND='33333333-3333-4333-8333-333333333333',TECH='44444444-4444-4444-8444-444444444444';
const ASSIGNMENT='55555555-5555-4555-8555-555555555555',PUBLICATION='66666666-6666-4666-8666-666666666666';
const ORIGIN='https://s-123.inrcy.fr/',sha=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
function modules(stubs){const cache=new Map();function load(relative){let key=relative.replaceAll('\\','/');if(!path.extname(key))key+='.ts';if(cache.has(key))return cache.get(key).exports;const f=fs.existsSync(path.join(ROOT,key))?path.join(ROOT,key):path.join(BASE,key),m={exports:{}};cache.set(key,m);new Function('module','exports','require',ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText)(m,m.exports,id=>{if(Object.hasOwn(stubs,id))return stubs[id];if(id==='server-only')return{};if(id.startsWith('@/'))return load(id.slice(2));if(id.startsWith('.'))return load(path.posix.normalize(path.posix.join(path.posix.dirname(key),id)));return require(id);});return m.exports;}return load;}
function project(id){return{id,generatedAt:'2026-12-10T01:42:17.000Z',title:'Atelier',tagline:'Notre travail',language:'fr',tone:'warm',palette:{background:'#ffffff',surface:'#ffffff',text:'#222222',accent:'#334455'},pages:['home','services','about','approach','faq','contact'].map(id=>({id,title:id,sections:['hero','story','contact'].map(type=>({type,title:'Titre',body:'Texte local.',items:[],cta:null}))})),contact:{email:null,phone:null},publicationAllowed:false};}
class SiteApiError extends Error{constructor(code,status=400){super(code);this.code=code;this.status=status;}}
function siteId(value){if(typeof value!=='string'||!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu.test(value))throw new SiteApiError('SITE_INVALID_REQUEST');return value;}
function fixture(){
 const state={rows:[],queries:[],rpc:[],accessReads:0,revokeAfter:Infinity,assignment:null,current:null,finalized:0,reconciled:0,deferrals:0,ignoreKey:false,dbError:false,clientCalls:[],runCalls:0,publicationCalls:0};
 const access=async request=>{state.accessReads++;const accountId=state.accessReads>=state.revokeAfter?OTHER:ADMIN;if(request.headers.get('X-Inrcy-Account-Id')!==ADMIN)throw new SiteApiError('SITE_ACCOUNT_CHANGED',409);return{accountId,actorId:accountId};};
 const db={from(table){assert.equal(table,'site_sql_pool_demands');const filters=[],q={select(){return q;},eq(k,v){filters.push([k,v]);return q;},order(){return q;},limit(n){assert.equal(n,1);return q;},async maybeSingle(){state.queries.push(filters);const rows=state.rows.filter(r=>filters.every(([k,v])=>state.ignoreKey&&k==='idempotency_key'||r[k]===v)).sort((a,b)=>b.created_at.localeCompare(a.created_at));return{data:rows[0]??null,error:state.dbError?Error('PRIVATE_DB_DETAIL'):null};}};return q;},async rpc(name,args){state.rpc.push({name,args});assert.equal(name,'site_sql_pool_request');assert.equal(args.p_account_id,ADMIN);assert.equal(args.p_actor_id,ADMIN);let row=state.rows.find(r=>r.account_id===ADMIN&&r.idempotency_key===args.p_idempotency_key);if(!row){row={id:DEMAND,account_id:ADMIN,status:'waiting',project_hash:args.p_project_hash,assignment_id:null,project:args.p_project_serialized?JSON.parse(args.p_project_serialized):null,idempotency_key:args.p_idempotency_key,publication_idempotency_key:args.p_publication_idempotency_key,publication_expected_version:args.p_publication_expected_version,created_at:'2026-12-10T11:17:36.000Z'};state.rows.push(row);}return{data:wire(row),error:null};}};
 const stubs={
  './siteAdminDatabase':{siteAdminDatabase:db},
  '@/lib/sites/access':{requireSiteAccess:access,requireSiteMutation:async()=>null,readSiteBody:r=>r.json(),siteId,SiteApiError,siteJson:v=>Response.json(v),siteError:e=>Response.json({ok:false,code:e.code??'SITE_UNAVAILABLE'},{status:e.status??503})},
  '@/lib/sites/credentials':{siteEncryptionReady:()=>true},
  '@/lib/sites/poolStore':{poolDatabaseError:error=>{if(error)throw new SiteApiError('SITE_POOL_STORAGE_UNAVAILABLE',503);},readCurrentWordPressPoolReservation:async()=>state.current,releaseWordPressPoolReservation:async()=>assert.fail('NO_RELEASE')},
  './commonPoolRefillStore':{},'./creationAccess':{requireSiteCreationAccess:access},'@/lib/sites/creationAccess':{requireSiteCreationAccess:access},
  '@/lib/sites/poolAssignments':{readCurrentWordPressPoolAssignment:async()=>state.assignment,finalizeWordPressPoolAssignment:async(_r,id)=>{state.finalized++;assert.equal(id,ASSIGNMENT);return state.assignment;},reconcileWordPressPoolReservation:async()=>{state.reconciled++;},quarantineRejectedWordPressPoolCandidate:async()=>assert.fail('NO_QUARANTINE'),deferUnavailableWordPressPoolCandidate:async()=>{state.deferrals++;},WordPressPoolCandidateRejectedError:class extends Error{},WordPressPoolPrecommitInspectionUnavailableError:class extends Error{}},
  '@/lib/sites/store':{readWordPressStoredConnection:async()=>null},
  './siteGenerationRecoveryClient':{requestRecoverableSiteGeneration:async()=>assert.fail('NO_GENERATION')},
 };
 const load=modules(stubs),store=load('lib/sites/commonSqlPoolDemands.ts'),route=load('app/api/sites/pool/route.ts'),client=load('app/dashboard/sites/siteCreateClient.ts');
 const request=(suffix='',body)=>new Request('https://app.example.test/api/sites/pool'+suffix,{method:body?'POST':'GET',headers:{'X-Inrcy-Account-Id':ADMIN,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
 return{state,store,route,client,request,load};
}
function row({key=TECH_KEY,id=TECH,account=ADMIN,body=null,status='waiting',assignment=null}={}){return{id,account_id:account,status,project_hash:sha(body??project('technical-C92')),assignment_id:assignment,project:body,idempotency_key:key,publication_idempotency_key:body?key:null,publication_expected_version:body?0:null,created_at:'2026-12-10T01:42:17.000Z'};}
function wire(r){return{id:r.id,status:r.status,projectHash:r.project_hash,assignmentId:r.assignment_id,project:r.project,idempotencyKey:r.idempotency_key,publicationKey:r.publication_idempotency_key,publicationExpectedVersion:r.publication_expected_version};}
const intent=(extra={})=>({version:1,accountId:ADMIN,prepareKey:KEY,publicationKey:KEY,publicationExpectedVersion:null,preparation:null,publication:null,...extra});
async function withFetch(fetcher,run){const original=globalThis.fetch;globalThis.fetch=fetcher;try{return await run();}finally{globalThis.fetch=original;}}
function assigned(){return{id:ASSIGNMENT,status:'assigned',technicalUrl:ORIGIN,connection:null,publicationAllowed:true,domainConnectionAllowed:false};}
function applied(hash){return{id:PUBLICATION,idempotencyKey:KEY,projectHash:hash,expectedVersion:0,status:'applied',technicalUrl:ORIGIN,receipt:{noindex:true,projectHash:hash,version:1,lastOperation:{id:KEY,status:'applied',projectHash:hash},pages:['home','services','contact'].map(key=>({key,owned:true,url:ORIGIN+key}))}};}

test('real GET/store isolates account and key; absence is null and unkeyed discovery keeps latest demand',async()=>{
 const f=fixture();f.state.rows=[row(),row({key:KEY,id:DEMAND,body:project('UI-7fc')}),{...row({key:KEY,id:PUBLICATION,account:OTHER}),created_at:'2026-12-10T12:00:00Z'}];
 let response=await f.route.GET(f.request('?idempotencyKey='+KEY)),body=await response.json();assert.equal(response.status,200);assert.equal(body.request.id,DEMAND);assert.deepEqual(f.state.queries[0],[['account_id',ADMIN],['idempotency_key',KEY]]);
 response=await f.route.GET(f.request('?idempotencyKey='+ASSIGNMENT));assert.equal((await response.json()).request,null);
 response=await f.route.GET(f.request());assert.equal((await response.json()).request.id,TECH);assert.deepEqual(f.state.queries.at(-1),[['account_id',ADMIN]]);assert.equal(f.state.rpc.length,0);
});
test('GET rejects duplicate, malformed and empty keys before assignment or database status reads',async()=>{
 for(const suffix of ['?idempotencyKey='+KEY+'&idempotencyKey='+KEY,'?idempotencyKey=bad','?idempotencyKey=']){const f=fixture(),response=await f.route.GET(f.request(suffix));assert.equal(response.status,400);assert.equal(f.state.queries.length,0);assert.equal(f.state.rpc.length,0);}
});
test('store fails closed on wrong returned key, account changes and database errors',async()=>{
 const f=fixture();f.state.rows=[row()];f.state.ignoreKey=true;await assert.rejects(f.store.readCurrentCommonPoolDemand(f.request(),KEY),e=>e.code==='SITE_POOL_RECONCILIATION_REQUIRED');
 const g=fixture();g.state.revokeAfter=2;await assert.rejects(g.store.readCurrentCommonPoolDemand(g.request(),KEY),e=>e.code==='SITE_ACCOUNT_CHANGED');
 const h=fixture();h.state.dbError=true;await assert.rejects(h.store.readCurrentCommonPoolDemand(h.request(),KEY),e=>e.code==='SITE_POOL_STORAGE_UNAVAILABLE');assert.equal(h.state.rpc.length,0);
});
test('unrelated technical C92 remains untouched while the real client GET/route/store creates and polls UI7fc under ba41',async()=>{
 const f=fixture(),technical=row(),before=JSON.stringify(technical),p=project('UI-7fc');f.state.rows=[technical];let waits=0,saved;
 await withFetch(async(url,init)=>{f.state.clientCalls.push({url,method:init.method,body:init.body?JSON.parse(init.body):null});if(url.startsWith('/api/sites/pool?'))return f.route.GET(f.request(url.slice('/api/sites/pool'.length)));if(url==='/api/sites/pool')return f.route.POST(f.request('',JSON.parse(init.body)));if(url==='/api/sites/pool/run'){f.state.runCalls++;return Response.json({ok:true,accountId:ADMIN,status:'waiting_capacity',workers:[]});}assert.fail('NO_PROVIDER_OR_PUBLICATION '+url);},async()=>{
  await assert.rejects(f.client.launchWordPress({accountId:ADMIN,project:p,intent:intent(),signal:new AbortController().signal,persistIntent:i=>{saved=i;},waitForPreparation:async()=>{if(++waits===2)throw new Error('LOCAL_STOP');}}),e=>e.code==='SITE_REQUEST_FAILED');
 });
 assert.equal(JSON.stringify(technical),before);assert.equal(f.state.rows.length,2);assert.equal(f.state.rows[1].idempotency_key,KEY);assert.equal(f.state.rows[1].project_hash,sha(p));assert.equal(saved.prepareKey,KEY);assert.equal(saved.preparation.requestId,DEMAND);assert.equal(f.state.runCalls,2);
 assert(f.state.clientCalls.filter(c=>c.method==='GET').every(c=>c.url==='/api/sites/pool?idempotencyKey='+KEY));assert.equal(f.state.finalized,0);assert(f.state.rpc.every(c=>c.args.p_idempotency_key===KEY));
});
test('client rejects a backend wrong key even with matching hash, and a matching key with wrong hash with or without assignment',async()=>{
 for(const [wrongKey,hasAssignment] of [[true,false],[false,false],[false,true]]){const f=fixture(),p=project('UI-7fc'),r=row({key:wrongKey?TECH_KEY:KEY,body:wrongKey?p:project('wrong-project'),status:hasAssignment?'reserved':'waiting',assignment:hasAssignment?ASSIGNMENT:null});let calls=0;
  await withFetch(async(url,init)=>{calls++;assert.equal(init.method,'GET');assert.equal(url,'/api/sites/pool?idempotencyKey='+KEY);return Response.json({ok:true,accountId:ADMIN,assignment:hasAssignment?assigned():null,request:wire(r),existingConnection:false});},async()=>await assert.rejects(f.client.launchWordPress({accountId:ADMIN,project:p,intent:intent(),signal:new AbortController().signal,persistIntent:()=>{}}),e=>e.code==='SITE_POOL_CONFLICT'));assert.equal(calls,1);
 }
});
test('an accepted pending publication resumes its immutable old snapshot even when the editor has a different preview',async()=>{
 const f=fixture(),old=project('C92-accepted'),current=project('UI-7fc'),hash=sha(old),d=wire(row({key:KEY,id:DEMAND,body:old,status:'reserved',assignment:ASSIGNMENT})),done=applied(hash),pending={...done,status:'pending',receipt:null};let publicationReads=0,poolPosts=0,publishPosts=0;
 const saved=intent({publicationExpectedVersion:0,publication:{key:KEY,hash,expectedVersion:0,project:old,id:PUBLICATION,status:'submitting'}});
 const result=await withFetch(async(url,init)=>{if(url==='/api/sites/pool?idempotencyKey='+KEY)return Response.json({ok:true,accountId:ADMIN,assignment:assigned(),request:d});if(url==='/api/sites/publication'&&init.method==='GET'){publicationReads++;return Response.json({ok:true,accountId:ADMIN,publication:publicationReads===1?pending:done,remote:null});}if(url==='/api/sites/pool')poolPosts++;if(url==='/api/sites/publication')publishPosts++;assert.fail('NO_NEW_PUBLISH_OR_PREPARATION '+url);},()=>f.client.launchWordPress({accountId:ADMIN,project:current,intent:saved,signal:new AbortController().signal,persistIntent:()=>{},waitForPreparation:async()=>{}}));
 assert.equal(result.resumed,true);assert.equal(result.publication.id,PUBLICATION);assert.equal(result.projectMatchesPublication,false);assert.equal(result.intent.prepareKey,KEY);assert.equal(result.intent.publication.hash,hash);assert.equal(poolPosts,0);assert.equal(publishPosts,0);assert.equal(publicationReads,2);
});
test('unkeyed saved-launch discovery preserves the historical project and keys without starting publication',async()=>{
 const f=fixture(),old=project('historical-C92');f.state.rows=[row({body:old})];let calls=0;
 const saved=await withFetch(async(url,init)=>{calls++;assert.equal(url,'/api/sites/pool');assert.equal(init.method,'GET');return f.route.GET(f.request());},()=>f.client.readSavedSiteLaunch(ADMIN,new AbortController().signal));assert.equal(saved.project.id,old.id);assert.equal(saved.intent.prepareKey,TECH_KEY);assert.equal(saved.publicationRequested,true);assert.equal(calls,1);assert.equal(f.state.rpc.length,0);
});
test('legacy prepare rereads only its current key; unknown key cannot finalize somebody else reservation',async()=>{
 const f=fixture();f.state.rows=[row({key:TECH_KEY,status:'reserved',assignment:ASSIGNMENT})];f.state.current={id:ASSIGNMENT,status:'reserved',lease_expires_at:'2999-01-01T00:00:00Z'};f.state.assignment=assigned();
 const response=await f.route.POST(f.request('',{action:'prepare',idempotencyKey:KEY,projectHash:sha(project('UI-7fc'))}));assert.equal(response.status,409);assert.equal((await response.json()).code,'SITE_POOL_CONFLICT');assert.deepEqual(f.state.queries[0],[['account_id',ADMIN],['idempotency_key',KEY]]);assert.equal(f.state.finalized,0);assert.equal(f.state.reconciled,0);assert.equal(f.state.rpc.length,0);
});
test('matching legacy reservation remains resumable with the same key and hash',async()=>{
 const f=fixture(),p=project('historical-C92');f.state.rows=[row({key:KEY,id:DEMAND,body:p,status:'reserved',assignment:ASSIGNMENT})];f.state.current={id:ASSIGNMENT,status:'reserved',lease_expires_at:'2999-01-01T00:00:00Z'};f.state.assignment={...assigned(),status:'reserved'};
 const response=await f.route.POST(f.request('',{action:'prepare',idempotencyKey:KEY,projectHash:sha(p)}));assert.equal(response.status,200);assert.equal((await response.json()).request.idempotencyKey,KEY);assert.equal(f.state.finalized,1);assert.equal(f.state.reconciled,0);assert.equal(f.state.rpc.length,0);
});
