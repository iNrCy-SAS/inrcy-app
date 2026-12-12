import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {modules, ACCOUNT, OTHER, SiteApiError} from './import-ai.fixture.mjs';
import {sha} from './static-backend-fixture.mjs';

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
