import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {modules, ACCOUNT, OTHER, SiteApiError} from './import-ai.fixture.mjs';
import {sha} from './static-backend-fixture.mjs';

test('import conversion checks the subscription before its first durable write and reuses an admitted result',async()=>{
 const existingId='import-'+'b'.repeat(32),calls=[];
 let existing=false,entitled=false;
 const load=modules({
  './siteAdminDatabase':{siteAdminDatabase:{rpc(name,args){return{abortSignal:async()=>{
   assert.equal(name,'site_base_import_claim');assert.equal(args.p_account_id,ACCOUNT);
   calls.push(args.p_existing_only?'lookup':'write');
   return{data:args.p_existing_only?(existing?existingId:null):existingId,error:null};}};}}},
  './sitePageSubscription':{requireSitePageEntitlement:async(account,pages)=>{
   assert.equal(account,ACCOUNT);assert.equal(pages,5);calls.push('entitlement');if(!entitled)throw new SiteApiError('SITE_PAGE_OPTION_REQUIRED',403);
  }}});
 const api=load('lib/sites/siteAccountBase.ts'),access={accountId:ACCOUNT,actorId:OTHER},project={id:'import-'+'a'.repeat(32),pages:Array(5).fill({})};
 const claim=()=>api.claimImportedSiteBase(access,project,sha('source file'),new AbortController().signal);
 await assert.rejects(claim(),{code:'SITE_PAGE_OPTION_REQUIRED'});assert.deepEqual(calls,['lookup','entitlement']);calls.length=0;
 entitled=true;assert.equal(await claim(),existingId);assert.deepEqual(calls,['lookup','entitlement','write']);calls.length=0;
 existing=true;entitled=false;assert.equal(await claim(),existingId);assert.deepEqual(calls,['lookup']);
});

test('same-size revision uses a verified source while every extension needs an active page option',async()=>{
 const events=[],project={id:'site-example',pages:[{},{},{},{}]},access={accountId:ACCOUNT,actorId:OTHER},journal=randomUUID(),signal=new AbortController().signal;
 const load=modules({
  './siteAdminDatabase':{siteAdminDatabase:{rpc(name,args){return{abortSignal:async()=>{
   events.push(name);assert.equal(args.p_account_id,ACCOUNT);assert.equal(args.p_actor_id,OTHER);
   if(name==='site_base_revision_authorize'){assert.equal(args.p_source_hash,sha(JSON.stringify(project)));assert.equal(args.p_journal_id,journal);}
   return{data:true,error:null};}};}}},
  './sitePageSubscription':{requireSitePageEntitlement:async()=>{events.push('entitlement');throw new SiteApiError('SITE_PAGE_OPTION_REQUIRED',403);}}});
 const api=load('lib/sites/siteAccountBase.ts');
 await api.authorizeSiteBaseRevision(access,project,4,journal,signal);assert.deepEqual(events,['site_base_project_assert','site_base_revision_authorize']);events.length=0;
 await assert.rejects(api.authorizeSiteBaseRevision(access,project,6,journal,signal),{code:'SITE_PAGE_OPTION_REQUIRED'});
 assert.deepEqual(events,['site_base_project_assert','entitlement']);events.length=0;
 await assert.rejects(api.assertSiteBaseProject(access,{...project,importSource:{accountId:OTHER}},signal),{code:'SITE_BASE_ALREADY_EXISTS'});assert.deepEqual(events,[]);
});
