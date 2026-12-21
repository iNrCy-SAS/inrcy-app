import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { modules, action, ACCOUNT, REVISION, RequestError } from './page-selection.fixture.mjs';
const sha=value=>createHash('sha256').update(value).digest('hex');

function fixture(errorCode,newAttemptAllowed=false){
 const calls=[],persisted=[],actual=modules({'./siteConnectionClient':{SiteConnectionRequestError:RequestError,requestSiteJson:async(url,account,signal,method='GET')=>{calls.push({url,account,method});assert.equal(method,'GET','reading a terminal journal cannot start another attempt or charge');assert.equal(account,ACCOUNT);return{accountId:ACCOUNT,journal:snapshot};}}});
 const contracts=actual('lib/sites/siteGenerationJournalContracts.ts'),preferences=contracts.normalizeSiteGenerationPreferences({pages:['home','services','contact']});
 const input={preferences,instruction:'Créer un site',sourceProjectHash:null},recovery={version:1,operation:'generate',draftKey:'10000000-0000-4000-8000-000000000001',prepareKey:'20000000-0000-4000-8000-000000000002',publicationKey:'30000000-0000-4000-8000-000000000003',expectedDraftVersion:0,inputHash:sha(contracts.canonicalSiteGenerationInput({operation:'generate',accountId:ACCOUNT,dnaRevision:REVISION,...input})),dnaRevision:REVISION,publicationExpectedVersion:null};
 const snapshot={status:'known_failed',recovery,version:2,resultAvailable:false,projectHash:null,draft:null,stagedProject:null,errorCode,retryAllowed:false,newAttemptAllowed,reconcileAllowed:false,abandonAllowed:false,leaseExpiresAt:null,creditState:newAttemptAllowed?'rolled_back':'unknown',providerDiagnostic:'PRIVATE_PROVIDER_DETAIL_MUST_NOT_ESCAPE'};
 const saved={version:1,accountId:ACCOUNT,recovery,input,status:'unknown',newAttemptAllowed:false};
 return{client:actual('app/dashboard/sites/siteGenerationRecoveryClient.ts'),snapshot,saved,calls,persisted,options:{accountId:ACCOUNT,signal:AbortSignal.timeout(2000),persist:value=>persisted.push(structuredClone(value)),maxPolls:0}};
}

test('real GET-only terminal resume exposes preparation and unchanged errors and preserves fresh new-attempt permission',async()=>{
 for(const code of['SITE_SERVICES_DETAILS_REQUIRED','SITE_REFINEMENT_MODE_REQUIRED','SITE_NOTHING_TO_APPLY'])for(const allowed of[false,true]){
  const f=fixture(code,allowed),before=JSON.stringify(f.snapshot);
  await assert.rejects(f.client.resumeSiteGeneration(f.options,f.saved),error=>error instanceof RequestError&&error.code===code&&!error.message.includes('PRIVATE_PROVIDER_DETAIL'));
  assert.equal(f.calls.length,1);assert.ok(f.calls.every(call=>call.method==='GET'));assert.equal(f.persisted.at(-1).status,'known_failed');assert.equal(f.persisted.at(-1).newAttemptAllowed,allowed);assert.equal(JSON.stringify(f.snapshot),before);
  assert.equal(f.persisted.at(-1).recovery.draftKey,f.saved.recovery.draftKey);assert.equal(f.persisted.at(-1).recovery.inputHash,f.saved.recovery.inputHash);
 }
});

test('unknown provider codes remain generic, malformed snapshots are rejected, and an unsafe new-attempt permission is never adopted',async()=>{
 for(const code of['SITE_PROVIDER_ARBITRARY','SITE_AI_PIPELINE_RECOVERY_REQUIRED',null]){
  const f=fixture(code);await assert.rejects(f.client.resumeSiteGeneration(f.options,f.saved),error=>error.code==='SITE_GENERATION_ATTEMPT_FAILED'&&!error.message.includes('PRIVATE_PROVIDER_DETAIL'));assert.equal(f.calls.length,1);
 }
 const malformed=fixture('private provider text <secret>');await assert.rejects(malformed.client.resumeSiteGeneration(malformed.options,malformed.saved),error=>error.code==='SITE_INVALID_RESPONSE');assert.ok(malformed.calls.every(call=>call.method==='GET'));
 const unsafe=fixture('SITE_SERVICES_DETAILS_REQUIRED',true);unsafe.snapshot.creditState='unknown';await assert.rejects(unsafe.client.resumeSiteGeneration(unsafe.options,unsafe.saved),error=>error.code==='SITE_INVALID_RESPONSE');assert.ok(unsafe.persisted.every(item=>item.newAttemptAllowed===false));assert.equal(unsafe.calls.length,1);
});

test('a direct allowance refusal before journal admission clears only the local submission and never polls or reposts',async()=>{
 for(const code of ['SITE_AI_EDITS_EXHAUSTED','SITE_GENERATION_CREDITS_INSUFFICIENT','SITE_GENERATION_WINDOW_ACTIVE']){
  const {saved,options,persisted}=fixture(null),methods=[];
  const client=modules({'./siteConnectionClient':{SiteConnectionRequestError:RequestError,requestSiteJson:async(url,account,signal,method='GET')=>{
   assert.equal(account,ACCOUNT);methods.push(method);
   if(method==='POST')throw new RequestError(code);
   return {accountId:ACCOUNT,journal:null};
  }}})('app/dashboard/sites/siteGenerationRecoveryClient.ts');
  await assert.rejects(client.resumeSiteGeneration({...options,wait:()=>assert.fail('explicit denial cannot require polling')},saved),error=>error.code===code);
  assert.deepEqual(methods,['GET','POST']);assert.equal(persisted.at(-1),null);
 }
});

test('a pre-admission rate refusal stops polling a fresh submission and keeps earlier uncertain operations recoverable',async()=>{
 for(const status of ['prepared','submitted','unknown']){
  const {saved,options,persisted}=fixture(null),methods=[];
  const client=modules({'./siteConnectionClient':{SiteConnectionRequestError:RequestError,requestSiteJson:async(url,account,signal,method='GET')=>{
   assert.equal(account,ACCOUNT);methods.push(method);
   if(method==='POST')throw new RequestError('SITE_GENERATION_RATE_LIMITED');
   return {accountId:ACCOUNT,journal:null};
  }}})('app/dashboard/sites/siteGenerationRecoveryClient.ts');
  await assert.rejects(client.resumeSiteGeneration({...options,wait:()=>assert.fail('explicit denial cannot require polling')},{...saved,status}),{code:'SITE_GENERATION_RATE_LIMITED'});
  assert.deepEqual(methods,['GET','POST']);
  if(status==='prepared')assert.equal(persisted.at(-1),null);
  else assert.deepEqual(persisted.at(-1).recovery,saved.recovery);
 }
});

test('a different requested input cannot bypass a server refusal to replace the previous failed journal',async()=>{
 for(const code of['SITE_SERVICES_DETAILS_REQUIRED','SITE_REFINEMENT_MODE_REQUIRED','SITE_PROVIDER_ARBITRARY']){
  const f=fixture(code,false);await assert.rejects(f.client.requestRecoverableSiteGeneration({...f.options,operation:'generate',dnaRevision:REVISION,preferences:{pages:['home','services','contact']},instruction:'Une autre demande',intent:{version:1,accountId:ACCOUNT,prepareKey:f.saved.recovery.prepareKey,publicationKey:f.saved.recovery.publicationKey,publicationExpectedVersion:null,preparation:null,publication:null},previous:f.saved}),error=>error.code===(code==='SITE_PROVIDER_ARBITRARY'?'SITE_GENERATION_ATTEMPT_FAILED':code));
  assert.equal(f.calls.length,1);assert.equal(f.persisted.length,0);assert.ok(f.calls.every(call=>call.method==='GET'));
 }
});

test('the actual QuickCreate error handler selects finite helpful translations without exposing response text',async()=>{
 const key='account-scope';
 for(const[code,expected]of[['SITE_SERVICES_DETAILS_REQUIRED','pageServicesDetailsRequired'],['SITE_REFINEMENT_MODE_REQUIRED','refinementModeRequired'],['SITE_AI_PIPELINE_RECOVERY_REQUIRED','generationPipelineRecovery'],['SITE_PROVIDER_ARBITRARY','generationError']]){
  const errors=[],scope={enabled:true,scopeReady:true,locked:{current:false},mediaBusy:false,recoveryPending:false,recoveryCheckedKey:{current:key},cacheKey:key,pendingGeneration:()=>false,draftRef:{current:{}},setError:value=>errors.push(value),setBusy:()=>{},setQueued:()=>{},sequence:{current:0},controller:{current:null},alive:{current:true},scopeRef:{current:key},store:()=>{},SiteConnectionRequestError:RequestError,setPhase:()=>{},siteConnectionErrorKey:()=>assert.fail('NO_GENERIC_OVERRIDE')};
  await action('run',scope)(async()=>{throw new RequestError(code);});assert.equal(errors.at(-1),expected);assert.equal(scope.locked.current,false);
 }
});
