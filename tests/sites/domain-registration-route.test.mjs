import test from 'node:test';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';
import {modules,access} from './domain-registration.fixture.mjs';
test('the real route refuses duplicate scope, extra financial/provider fields and revoked or cross-origin mutations before any provider or store call',async()=>{
 let denied=false,reads=0,storeCalls=0,providerCalls=0;class SafeError extends Error{constructor(code,status){super(code);this.code=code;this.status=status;}}
 const auth=async()=>{reads++;if(denied)throw new SafeError('SITE_ACCESS_DENIED',403);return access;},prior=globalThis.fetch;globalThis.fetch=async()=>{providerCalls++;throw Error('NO_PROVIDER');};
 const load=modules({'./siteAdminDatabase':{siteAdminDatabase:{rpc(){storeCalls++;assert.fail('NO_STORE');}}},'./creationAccess':{requireSiteCreationAccess:auth,requireSiteCreationRecoveryAccess:auth},
  '@/lib/sites/access':{requireSiteAccess:auth,requireSiteMutation:async r=>r.headers.get('Origin')==='https://app.example.test'?null:Response.json({ok:false,code:'SITE_INVALID_ORIGIN'},{status:403}),readSiteBody:r=>r.json(),siteJson:(body,status=200)=>Response.json(body,{status}),siteError:e=>Response.json({ok:false,code:e.code??'SITE_UNAVAILABLE'},{status:e.status??503})}}),route=load('app/api/sites/direct/domains/registration/route.ts'),launchId=randomUUID();
 const request=body=>new Request('https://app.example.test/api/sites/direct/domains/registration',{method:'POST',headers:{Origin:'https://app.example.test','Content-Type':'application/json'},body:JSON.stringify(body)});
 try{
  for(const query of['','?launchId='+launchId+'&launchId='+launchId,'?launchId=bad','?launchId='+launchId+'&accountId='+randomUUID()])assert.equal((await route.GET(new Request('https://app.example.test/api/sites/direct/domains/registration'+query))).status,400);
  for(const body of[{action:"quote",launchId,idempotencyKey:randomUUID(),registrant:{}},{action:'quote',launchId,idempotencyKey:randomUUID(),registrant:{},baseUrl:'https://foreign.invalid/'},{action:'approve',launchId,quoteId:randomUUID(),approval:{},amount:0},{action:'resume',launchId,orderId:'bad'},{action:'checkout',launchId}])assert.equal((await route.POST(request(body))).status,400);
  const foreign=request({action:'resume',launchId,orderId:randomUUID()});foreign.headers.set('Origin','https://foreign.invalid');assert.equal((await route.POST(foreign)).status,403);
  denied=true;assert.equal((await route.POST(request({action:'resume',launchId,orderId:randomUUID()}))).status,403);assert(reads>0);assert.equal(storeCalls,0);assert.equal(providerCalls,0);
 }finally{globalThis.fetch=prior;}
});
