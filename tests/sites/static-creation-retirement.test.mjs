import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'),BASE=process.env.INRCY_TEST_REPO??ROOT;
const require=createRequire(path.join(BASE,'package.json')),ts=require('typescript');
const accountId='636340f6-2017-4b1c-b698-49b3e1c7c482';
class DomainError extends Error{constructor(code,status=409){super(code);this.code=code;this.status=status;}}
function fixture(){const calls={auth:0,limit:0,finalize:0,resume:0};return{calls,access:{requireSiteAccess:async()=>{calls.auth++;return{accountId,actorId:accountId};},requireSiteMutation:async()=>{calls.limit++;return null;},readSiteBody:async request=>request.json(),siteId:v=>v,siteJson:(body,status=200)=>Response.json(body,{status}),siteError:error=>Response.json({code:error.code??'UNEXPECTED'},{status:error.status??500})}};}
function route(relative,stubs){const fixtureModules={exports:{}},source=fs.readFileSync(path.join(ROOT,relative),'utf8');new Function('module','exports','require',ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText)(fixtureModules,fixtureModules.exports,id=>{if(Object.hasOwn(stubs,id))return stubs[id];throw Error('UNEXPECTED_IMPORT:'+id);});return fixtureModules.exports;}
const request=body=>new Request('https://app.inrcy.com/api/sites/pool',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
test('a new legacy WordPress preparation is retired before any reservation or provider operation',async()=>{
 const f=fixture(),api=route('app/api/sites/pool/route.ts',{
  '@/lib/sites/siteProjectLimits':{SITE_PROJECT_HTTP_MAX_BYTES:600000},'@/lib/sites/access':f.access,
  '@/lib/sites/poolAssignments':{finalizeWordPressPoolAssignment:async()=>{f.calls.finalize++;throw Error('must not provision');},WordPressPoolCandidateRejectedError:DomainError,WordPressPoolPrecommitInspectionUnavailableError:DomainError},
  '@/lib/sites/poolStore':{readCurrentWordPressPoolReservation:async()=>null},
  '@/lib/sites/commonSqlPoolDemands':{commonPoolProjectHash:v=>v,readCurrentCommonPoolDemand:async()=>null},
  '@/lib/sites/store':{},'@/lib/sites/poolContracts':{WordPressPoolError:DomainError},'@/lib/sites/creationAccess':{requireSiteCreationAccess:async()=>({accountId})},
 });
 const response=await api.POST(request({action:'prepare',idempotencyKey:crypto.randomUUID(),projectHash:'a'.repeat(64),project:{}}));
 assert.equal(response.status,410);assert.equal((await response.json()).code,'SITE_CREATION_PROVIDER_RETIRED');assert.equal(f.calls.finalize,0);assert.equal(f.calls.limit,1);
});
test('obsolete hosting runner authenticates and refuses creation without importing its provisioning engine',async()=>{
 const f=fixture(),api=route('app/api/sites/pool/run/route.ts',{'@/lib/sites/access':f.access});
 assert.equal((await api.POST(request({}))).status,410);assert.equal(f.calls.auth,1);assert.equal(f.calls.limit,1);
 f.access.requireSiteMutation=async()=>Response.json({code:'DENIED'},{status:403});assert.equal((await api.POST(request({}))).status,403);
});
test('the legacy publication endpoint accepts only an existing explicit resume, never a new project',async()=>{
 const f=fixture(),api=route('app/api/sites/publication/route.ts',{
  '@/lib/sites/siteProjectLimits':{SITE_PROJECT_HTTP_MAX_BYTES:600000},'@/lib/sites/access':f.access,
  '@/lib/sites/publishing':{resumeSitePublication:async(_request,id)=>{f.calls.resume++;return{id,liveBinding:null};}},
  '@/lib/sites/publishingContracts':{SitePublishError:DomainError},
 });
 assert.equal((await api.POST(request({project:{},idempotencyKey:crypto.randomUUID(),expectedVersion:0}))).status,410);
 assert.equal(f.calls.resume,0);const id=crypto.randomUUID(),response=await api.POST(request({action:'resume',id}));
 assert.equal(response.status,200);assert.equal((await response.json()).publication.id,id);assert.equal(f.calls.resume,1);
});
test('automatic creation follows the direct publisher while existing TLS observation remains scheduled',()=>{
 const config=JSON.parse(fs.readFileSync(path.join(ROOT,'vercel.json'),'utf8'));
 assert.equal(config.crons.filter(c=>c.path==='/api/cron/sites-direct').length,1);
 assert.equal(config.crons.some(c=>c.path==='/api/cron/sites-admin-queue'),false);
 assert.equal(config.crons.some(c=>c.path==='/api/cron/sites-technical-tls'),true);
});
