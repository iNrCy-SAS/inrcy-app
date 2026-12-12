/* Execute the actual server/page/route code with explicit synthetic auth/DB boundaries. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'),require=createRequire(import.meta.url),ts=require('typescript');
const ADMIN='636340f6-2017-4b1c-b698-49b3e1c7c482',OTHER='a5dc8c3f-7bd0-4a07-8840-d7cc28050778';
const names=['INRCY_SITE_ADMIN_PILOT_ENABLED','INRCY_SITE_ADMIN_PILOT_ACTOR_ID','INRCY_SITE_ADMIN_PILOT_ACCOUNT_ID'],saved=Object.fromEntries(names.map(k=>[k,process.env[k]]));
test.afterEach(()=>{for(const k of names)if(saved[k]===undefined)delete process.env[k];else process.env[k]=saved[k];});
function fixture(){
 Object.assign(process.env,{INRCY_SITE_ADMIN_PILOT_ENABLED:'true',INRCY_SITE_ADMIN_PILOT_ACTOR_ID:ADMIN,INRCY_SITE_ADMIN_PILOT_ACCOUNT_ID:ADMIN});
 const state={scope:{user:{id:ADMIN,user_metadata:{role:'admin'}},scope:{activeAccount:{id:ADMIN,role:'owner',isDefault:true}}},roles:new Map([[ADMIN,'admin'],[OTHER,'admin']]),members:[{account_id:ADMIN,auth_user_id:ADMIN,role:'owner',is_default:true}],profileError:false,scopeError:false,queries:[],rpcCalls:[],scopeReads:0,subscriptionReads:0,rendered:0};
 function from(table){const eq=[],inside=[];let maximum=Infinity;const run=single=>{state.queries.push({table,eq:[...eq]});let data;if(table==='profiles')data=[...state.roles].map(([user_id,role])=>({user_id,role}));else if(table==='inrcy_account_members')data=state.members;else throw Error('UNEXPECTED_PRIVATE_SITE_TABLE');data=data.filter(row=>eq.every(([k,v])=>row[k]===v)&&inside.every(([k,vs])=>vs.includes(row[k]))).slice(0,maximum);return{data:single?data[0]??null:data,error:table==='profiles'&&state.profileError?{message:'PRIVATE_DATABASE_ERROR'}:null};};const query={select(){return query;},eq(k,v){eq.push([k,v]);return query;},in(k,vs){inside.push([k,vs]);return query;},limit(n){maximum=n;return query;},abortSignal(){return query;},maybeSingle:async()=>run(true),then(resolve,reject){return Promise.resolve().then(()=>run(false)).then(resolve,reject);}};return query;}
 const client={from,schema(name){assert.equal(name,'site_admin_pilot');return client;},rpc(name,args){state.rpcCalls.push({name,args});if(state.windows && Object.hasOwn(state.windows,name))return{abortSignal:async()=>({data:state.windows[name],error:null})};throw Error('UNEXPECTED_PRIVATE_SITE_RPC');}};
 class FixtureError extends Error{}
 const Client=()=>null,stubs={
  'server-only':{},'@/lib/supabaseAdmin':{supabaseAdmin:client},
  '@/lib/multicompte/server':{getCurrentInrcyAccountScope:async()=>{state.scopeReads++;if(state.scopeError)throw Error('PRIVATE_SCOPE_ERROR');return state.scope;}},
  '@/lib/roles':{ADMIN_USER_IDS:[ADMIN]},
  '@/lib/dashboardEditionServer':{getDashboardEditionForAccountId:async()=>{state.subscriptionReads++;return'premium';}},
  '@/lib/accountSubscriptionAccess':{getActiveSubscriptionAccountIds:async()=>{state.subscriptionReads++;return new Set([ADMIN]);}},
  '@/lib/accountBillingSubscriptionServer':{getApprovedAccountSubscription:async()=>{state.subscriptionReads++;throw Error('UNEXPECTED_BILLING_LOOKUP');}},
  '@/lib/reviewerAccess':{hasFullProductReviewerAccess:role=>role==='reviewer'},
  '@/lib/rateLimit':{enforceRateLimit:async()=>null},
  'next/server':{NextResponse:{json:(body,init)=>Response.json(body,init)}},
  'next/navigation':{notFound(){throw Object.assign(Error('NOT_FOUND'),{status:404});}},
  './SitesClient':{__esModule:true,default:Client},'react/jsx-runtime':{jsx:(type,props)=>{state.rendered++;return{type,props};}},
  './poolContracts':{WordPressPoolError:FixtureError},'./publishingContracts':{SitePublishError:FixtureError},'./wordpress':{WordPressConnectorError:FixtureError},
  './poolStore':{},'./poolAssignments':{},'./publishing':{},'./generatedProject':{parseGeneratedSite:()=>null},
 };
 const cache=new Map();function load(relative){let file=path.resolve(ROOT,relative);if(!path.extname(file))file+='.ts';if(cache.has(file))return cache.get(file).exports;const loadedModule={exports:{}};cache.set(file,loadedModule);const compiled=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;new Function('module','exports','require',compiled)(loadedModule,loadedModule.exports,id=>{if(Object.hasOwn(stubs,id))return stubs[id];if(id.startsWith('@/'))return load(id.slice(2));if(id.startsWith('.'))return load(path.resolve(path.dirname(file),id));return require(id);});return loadedModule.exports;}
 const request=(account=state.scope?.scope.activeAccount.id,extra={})=>new Request('https://app.example.test/api/sites/creation-access',{headers:{'X-Inrcy-Account-Id':account??'',...extra}});
 return{state,load,request,helper:load('lib/sites/adminPilotAccess.ts'),access:()=>load('lib/sites/access.ts'),creation:()=>load('lib/sites/creationAccess.ts')};
}
const denied=error=>error?.code==='SITE_ACCESS_DENIED'&&error.status===403;
test('only the verified internal account and owner can receive unlimited Sites credit, zero cost and no cooldown; an in-flight journal still locks generation',async()=>{
 const h=fixture(),request=h.request(),now='2027-01-11T09:00:00.000Z';
 const generation={accountId:ADMIN,available:false,pending:false,nextEligibleAt:now};
 const wallet={accountId:ADMIN,limit:50,remaining:0,unlimited:true,resetsAt:null};
 h.state.windows={inrcy_site_workspace_generation_window:generation,inrcy_site_workspace_edit_window:wallet};
 const read=()=>h.creation().readSiteCreationAccessState(request);
 const ready=await read();
 assert.deepEqual(ready.aiEdits,{unlimited:true,limit:50,remaining:0,nextEligibleAt:null,generationCost:0,editCost:0});
 assert.deepEqual(ready.generationWindow,{available:true,pending:false,nextEligibleAt:null,reason:null});
 generation.pending=true;generation.nextEligibleAt=null;
 assert.deepEqual((await read()).generationWindow,{available:false,pending:true,nextEligibleAt:null,reason:'pending'});
 const allowance=h.load('lib/sites/siteEditAllowance.ts').readSiteEditAllowance;
 assert.equal(await allowance({accountId:ADMIN,actorId:OTHER,canManageInfrastructure:false},request.signal),null);
 // A client establishment owned by the same human keeps its own wallet.
 wallet.accountId=OTHER;
 assert.equal(await allowance({accountId:OTHER,actorId:ADMIN,canManageInfrastructure:false},request.signal),null);
 wallet.unlimited=false;wallet.resetsAt=now;
 const client=await allowance({accountId:OTHER,actorId:ADMIN,canManageInfrastructure:false},request.signal);
 assert.deepEqual(client,{unlimited:false,limit:50,remaining:0,nextEligibleAt:now,generationCost:40,editCost:1});
 h.state.roles.set(ADMIN,'user');
 await assert.rejects(read(),denied);
});
test('flag absent/false or an incomplete/wrong approved tuple fails closed before DB access',async()=>{for(const patch of[{INRCY_SITE_ADMIN_PILOT_ENABLED:undefined},{INRCY_SITE_ADMIN_PILOT_ENABLED:'false'},{INRCY_SITE_ADMIN_PILOT_ACCOUNT_ID:undefined},{INRCY_SITE_ADMIN_PILOT_ACTOR_ID:'invalid'},{INRCY_SITE_ADMIN_PILOT_ACTOR_ID:OTHER,INRCY_SITE_ADMIN_PILOT_ACCOUNT_ID:OTHER}]){const h=fixture();for(const[k,v]of Object.entries(patch))if(v===undefined)delete process.env[k];else process.env[k]=v;assert.equal(h.helper.isSiteAdminPilotConfigured(),false);await assert.rejects(h.access().requireSiteAccess(h.request()),denied);assert.equal(h.state.scopeReads,0);assert.equal(h.state.queries.length,0);}});
test('the exact configured administrator and main owner/default account can use the server and recovery gates',async()=>{const h=fixture();assert.equal(await h.helper.canUsePilot(),true);assert.deepEqual(await h.access().requireSiteAccess(h.request()),{actorId:ADMIN,accountId:ADMIN,canManageInfrastructure:true});assert.equal((await h.creation().requireSiteCreationRecoveryAccess(ADMIN,ADMIN)).canManageInfrastructure,true);assert.equal(h.state.subscriptionReads,0);assert.equal(h.state.rpcCalls.length,0);});
for(const role of['user','staff','reviewer'])test(`stored ${role} cannot gain access from hard-admin fallback, metadata or headers`,async()=>{const h=fixture();h.state.roles.set(ADMIN,role);const req=h.request(ADMIN,{'X-Role':'admin','X-Account-Role':'admin'});const response=await h.load('app/api/sites/creation-access/route.ts').GET(req);assert.equal(response.status,403);assert.equal(h.state.rpcCalls.length,0);assert.equal(h.state.subscriptionReads,0);assert.equal(await h.helper.canUsePilot(),false);});
test('another real administrator cannot activate the selected account or substitute their own account',async()=>{const h=fixture();h.state.scope.user.id=OTHER;h.state.scope.scope.activeAccount.id=OTHER;h.state.members.push({account_id:OTHER,auth_user_id:OTHER,role:'owner',is_default:true});await assert.rejects(h.access().requireSiteAccess(h.request(OTHER)),denied);assert.equal(h.state.queries.length,0);await assert.rejects(h.creation().requireSiteCreationRecoveryAccess(ADMIN,OTHER),denied);assert.equal(h.state.rpcCalls.length,0);});
test('admin switching to another establishment is denied and a forged account header cannot restore permission',async()=>{const h=fixture();h.state.scope.scope.activeAccount.id=OTHER;await assert.rejects(h.access().requireSiteAccess(h.request(OTHER)),denied);await assert.rejects(h.access().requireSiteAccess(h.request(ADMIN)),e=>e.code==='SITE_ACCOUNT_CHANGED'&&e.status===409);assert.equal(h.state.queries.length,0);assert.equal(h.state.rpcCalls.length,0);});
test('owner/default membership is mandatory and ambiguous/error records deny without leaking DB details',async()=>{for(const scenario of['missing','member','not_default','duplicate','profile_error']){const h=fixture();if(scenario==='missing')h.state.members=[];if(scenario==='member')h.state.members[0].role='member';if(scenario==='not_default')h.state.members[0].is_default=false;if(scenario==='duplicate')h.state.members.push({...h.state.members[0]});if(scenario==='profile_error')h.state.profileError=true;const response=await h.load('app/api/sites/creation-access/route.ts').GET(h.request());assert.equal(response.status,403);assert.equal((await response.text()).includes('PRIVATE_'),false);assert.equal(h.state.rpcCalls.length,0);}});
test('deferred authorization is re-read rather than trusting a previous canManageInfrastructure flag',async()=>{const h=fixture(),access=await h.creation().requireSiteCreationRecoveryAccess(ADMIN,ADMIN);h.state.roles.set(ADMIN,'user');await assert.rejects(h.creation().assertSiteCreationAccess(access),denied);assert.equal(h.state.subscriptionReads,0);assert.equal(h.state.rpcCalls.length,0);});
test('historical draft GET has the same pilot gate before any draft RPC',async()=>{const h=fixture();h.state.roles.set(ADMIN,'reviewer');await assert.rejects(h.load('lib/sites/preflightDrafts.ts').requireSiteDraftReadAccess(h.request()),denied);assert.equal(h.state.rpcCalls.length,0);});
test('the unscoped background entry refuses before the first global claim RPC',async()=>{const h=fixture();await assert.rejects(h.load('lib/sites/commonPoolPublicationRecovery.ts').runConfiguredPoolPublicationRecovery(new AbortController().signal),e=>e.code==='SITE_ACCESS_DENIED');assert.equal(h.state.rpcCalls.length,0);});
test('the actual server page returns notFound before rendering its client for every non-pilot identity',async()=>{const h=fixture();h.state.scope.scope.activeAccount.id=OTHER;await assert.rejects(h.load('app/dashboard/sites/page.tsx').default(),e=>e.status===404);assert.equal(h.state.rendered,0);const allowed=fixture();await allowed.load('app/dashboard/sites/page.tsx').default();assert.equal(allowed.state.rendered,1);});
