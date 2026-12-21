import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {ACCOUNT,OTHER,modules,SiteApiError} from './import-ai.fixture.mjs';
const access={accountId:ACCOUNT,actorId:OTHER,canManageInfrastructure:false};
const sha=s=>createHash('sha256').update(s).digest('hex');
const fail=()=>assert.fail('unexpected wallet or provider operation');

test('explicit whole-site instructions use the priced rebuild flow and ordinary design, quotes or negative instructions stay editable',()=>{
  const detect=modules()('lib/sites/siteProjectRedesign.ts').requestsWholeSiteRebuild;
  for(const s of ['Refais tout le site','Recrée mon site de zéro','Rebuild the entire site from scratch','Recrea todo el sitio','重新创建整个网站'])assert.equal(detect(s),true,s);
  for(const s of ['Mets le site en bleu','Réécris le titre « Refais tout le site »','Corrige le texte sans recréer tout le site','Refais le site en bleu','Redesign the site header'])assert.equal(detect(s),false,s);
});

test('a proved included journal receives a durable exempt receipt without touching an empty wallet',async()=>{
  const identity={accountId:ACCOUNT,journalId:randomUUID(),attempt:2},expected={p_account_id:ACCOUNT,p_actor_id:OTHER,p_journal_id:identity.journalId,p_attempt:2};
  let answer=true, queries=0;
  const client={rpc(name,args){assert.equal(name,'inrcy_site_workspace_generation_included');assert.deepEqual(args,expected);queries++;
    return {abortSignal:async()=>({data:answer,error:null})};}};
  const load=modules({'@/lib/aiUsageQuota':{getRedis:fail},'./adminPilotAccess':{isSiteAdminPilotIdentityAllowed:fail},'@/lib/upstashMode':{},'next/server':{}});
  const reserve=load('lib/sites/siteGenerationJournalCredits.ts').reserveSiteGenerationCredits;
  const result=await reserve(identity,client,OTHER,fail);
  assert.equal(result.errorResponse,null);assert.equal(result.receipt.state,'not_required');assert.equal(result.receipt.reason,'site_plan_allowance');
  assert.equal(result.receipt.reference,'site-generation:'+identity.journalId+':2');assert.match(result.receipt.proofHash,/^[a-f0-9]{64}$/u);
  answer=null;await assert.rejects(reserve(identity,client,OTHER,fail),{code:'SITE_STORAGE_UNAVAILABLE'});assert.equal(queries,2);
});

test('the legacy Sites wallet fallback checks the exact account and actor, including an admin working for a client',async()=>{
 const admin='636340f6-2017-4b1c-b698-49b3e1c7c482',checks=[],attempts=[];
 const load=modules({'./adminPilotAccess':{isSiteAdminPilotIdentityAllowed:async(account,actor)=>{checks.push([account,actor]);return account===admin&&actor===admin;}},
   '@/lib/aiUsageQuota':{getAiQuotaLimits:()=>{throw Error('Fixture wallet unavailable');}},'@/lib/upstashMode':{shouldBypassUpstashInCurrentEnv:()=>false},'next/server':{NextResponse:Response}});
 const client={rpc:()=>({abortSignal:async()=>({data:false,error:null})})},reserve=load('lib/sites/siteGenerationJournalCredits.ts').reserveSiteGenerationCredits;
 const own=await reserve({accountId:admin,journalId:randomUUID(),attempt:1},client,admin,fail);
 assert.equal(own.receipt.reason,'server_quota_exemption');
 for(const [account,actor] of [[ACCOUNT,admin],[admin,OTHER]]){
   const result=await reserve({accountId:account,journalId:randomUUID(),attempt:1},client,actor,()=>attempts.push([account,actor]));
   assert.equal(result.errorResponse.status,503);assert.equal(result.receipt.state,'unknown');
 }
 assert.deepEqual(checks,[[admin,admin],[ACCOUNT,admin],[admin,OTHER]]);assert.deepEqual(attempts,checks.slice(1));
});

test('the studio reads both windows for the authenticated account and normalizes dates; WordPress remains accessible during a global wait',async()=>{
  const now='2026-12-29T06:42:00.000Z', request=new Request('https://studio.example/api/sites/creation-access');
  const rows={inrcy_site_workspace_generation_window:{accountId:ACCOUNT,available:false,nextEligibleAt:now,pending:false},
    inrcy_site_workspace_edit_window:{accountId:ACCOUNT,limit:50,remaining:2,reserved:1,resetsAt:'2026-12-29T07:42:00+01:00'}};
  const load=modules({'./access':{SiteApiError,requireSiteAccess:async()=>access},'./siteProfessionalCreation':{professionalSiteCreationReady:async()=>true},
    '@/lib/supabaseAdmin':{supabaseAdmin:{rpc(name,args){assert.deepEqual(args,{p_account_id:ACCOUNT,p_actor_id:OTHER});return {abortSignal:async()=>({data:rows[name],error:null})};}}}});
  const read=load('lib/sites/creationAccess.ts').readSiteCreationAccessState;
  let state=await read(request);assert.equal(state.allowed,true);
  assert.deepEqual(state.generationWindow,{available:false,reason:'cooldown',nextEligibleAt:now,pending:false});assert.deepEqual(state.aiEdits,{unlimited:false,limit:50,remaining:2,nextEligibleAt:now,generationCost:40,editCost:1});
  rows.inrcy_site_workspace_generation_window={accountId:ACCOUNT,available:true,nextEligibleAt:null,pending:false};
  assert.equal((await read(request)).generationWindow.reason,'insufficient_credits');
  rows.inrcy_site_workspace_edit_window.remaining=40;assert.equal((await read(request)).generationWindow.available,true);
  rows.inrcy_site_workspace_edit_window={accountId:ACCOUNT,wallet:'studio',unlimited:false,limit:2530,remaining:799,resetsAt:now};
  state=await read(request);
  assert.equal(state.generationWindow.reason,'insufficient_credits');
  assert.deepEqual(state.aiEdits,{wallet:'studio',unlimited:false,limit:2530,remaining:799,nextEligibleAt:now,generationCost:800,editCost:10});
  for(const remaining of [800,3530]){
    rows.inrcy_site_workspace_edit_window.remaining=remaining;
    state=await read(request);
    assert.equal(state.aiEdits.remaining,remaining);
    assert.equal(state.generationWindow.available,true);
  }
  rows.inrcy_site_workspace_generation_window={accountId:OTHER,available:true,nextEligibleAt:null,pending:false};
  rows.inrcy_site_workspace_edit_window={accountId:OTHER,limit:50,remaining:50,reserved:0,resetsAt:null};
  state=await read(request);assert.equal(state.generationWindow,null);assert.equal(state.aiEdits,null);
});

test('native journal denials reach the caller before a wallet reservation, pipeline or provider call',async()=>{
  for(const [operation,dbCode,code,status] of [['generate','SITE_GENERATION_WINDOW_ACTIVE','SITE_GENERATION_WINDOW_ACTIVE',409],['generate','SITE_GENERATION_CREDITS_INSUFFICIENT','SITE_GENERATION_CREDITS_INSUFFICIENT',429],['refine','SITE_EDIT_WINDOW_EXHAUSTED','SITE_AI_EDITS_EXHAUSTED',429]]){
    const load=modules({'./access':{SiteApiError},'./creationAccess':{},'./preflightDrafts':{},'@/lib/supabaseAdmin':{supabaseAdmin:{}},
      './siteAdminDatabase':{siteAdminDatabase:{rpc(name){assert.equal(name,'site_generation_journal_begin');return {abortSignal:async()=>({error:{message:dbCode}})};}}},
      './siteGenerationJournalCredits':{reserveSiteGenerationCredits:fail,operateSiteGenerationCredits:fail}});
    const revision=sha('example'), canonical={operation,accountId:ACCOUNT,dnaRevision:revision,instruction:'Modifier',preferences:{},sourceProjectHash:operation==='refine'?sha('source'):null};
    const input=load('lib/sites/siteGenerationJournalContracts.ts').canonicalSiteGenerationInput(canonical);
    const recovery={version:1,draftKey:randomUUID(),prepareKey:randomUUID(),publicationKey:randomUUID(),operation,expectedDraftVersion:0,inputHash:sha(input),dnaRevision:revision,publicationExpectedVersion:null};
    await assert.rejects(load('lib/sites/siteGenerationExecution.ts').runDurableSiteGeneration({request:new Request('https://studio.example'),access,recovery,canonical,assertCurrent:fail,build:fail}),{code,status});
  }
});
