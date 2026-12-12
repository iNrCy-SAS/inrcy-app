import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyWorkspacePath } from './workspace-path.fixture.mjs';
import { modules, ACCOUNT } from './static-renderer.fixture.mjs';

test('workspace path API validates explicit selections, uses active account identity and returns canonical revision on conflict',async()=>{
 let state={ok:true,accountId:ACCOUNT,path:null,revision:0};const calls=[];
 class SiteApiError extends Error{constructor(code,status=400){super(code);this.code=code;this.status=status;}}
 const access={requireSiteAccess:async()=>({accountId:ACCOUNT,actorId:ACCOUNT,canManageInfrastructure:false}),requireSiteMutation:async()=>null,
  readSiteBody:request=>request.json(),siteJson:(o,s=200)=>Response.json(o,{status:s}),SiteApiError,siteError:e=>Response.json({ok:false,code:e.code},{status:e.status})};
 const load=modules({'@/lib/sites/access':access,'./access':access,'@/lib/supabaseAdmin':{supabaseAdmin:{rpc(name,args){calls.push([name,args]);return{abortSignal:async()=>({data:state,error:null})};}}}});
 const route=load('app/api/sites/workspace-path/route.ts'),url='https://studio.example.test/api/sites/workspace-path';
 const post=value=>route.POST(new Request(url,{method:'POST',body:JSON.stringify(value)}));
 assert.deepEqual(await (await route.GET(new Request(url))).json(),state);
 for(const body of [{action:'select',path:'import',expectedRevision:0},{action:'reset',path:'create',expectedRevision:1},{action:'read'},{action:'select',path:'connect',expectedRevision:-1},{action:'select',path:'connect',expectedRevision:0,accountId:'other'}]){
  assert.equal((await post(body)).status,400);
 }
 assert.equal(calls.length,1);state={ok:false,accountId:ACCOUNT,path:'create',revision:3};
 const conflict=await post({action:'select',path:'connect',expectedRevision:2});
 assert.equal(conflict.status,409);assert.deepEqual(await conflict.json(),{...state,code:'SITE_WORKSPACE_PATH_CONFLICT'});
 assert.equal(calls.at(-1)[1].p_actor_id,ACCOUNT);assert.equal(calls.at(-1)[1].p_account_id,ACCOUNT);
});
test('PostgreSQL serializes incompatible paths and fences new generation while retaining jobs, credentials and lifetime site bases',async()=>{
 await verifyWorkspacePath();
});
test('retired file import always returns gone before even reading request metadata, body or credentials',async()=>{
 const route=modules()('app/api/sites/import/route.ts');
 const trap=new Proxy({},{get:()=>assert.fail('the retired endpoint read the request')});
 const response=await route.POST(trap);
 assert.equal(response.status,410);assert.deepEqual(await response.json(),{ok:false,code:'SITE_IMPORT_RETIRED'});
});
