import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {ACCOUNT,OTHER,SiteApiError,modules} from './import-ai.fixture.mjs';
import {project,sha} from './static-backend-fixture.mjs';
import {siteStudioAdmissionDatabase,studioJournal} from './site-studio-admission.fixture.mjs';
import {migration} from './site-studio-wallet.fixture.mjs';

// Exercise the real journal, recovery endpoint, professional grants, Studio
// receipts and tariffs together. Only session identity and transport are local.
test('a professional can recover a staged result after interruption without a second debit, and another account cannot read it',async t=>{
 const six=randomUUID(),eight=randomUUID(),empty=randomUUID();
 const ctx=await siteStudioAdmissionDatabase({extraAccounts:[six,eight,empty]});
 const {db,workspace,quota}=ctx;
 try {
  await db.exec(await migration('20261220195500_site_web_credit_pricing'));
  for(const id of [ACCOUNT,OTHER,six,eight,empty])await workspace('path',[id,id,'select','create',0]);
  const calls=[],directReads=[];
  let loseNextAck=false,switchAfterRead=false,switched=false;
  const supabaseAdmin={
   schema(schema){return {from(table){
    directReads.push([schema,table]);
    return {select(){return this;},eq(){return this;},maybeSingle:async()=>({data:null,error:null})};
   }};},
   rpc(name,args){
    assert.match(name,/^inrcy_(pro_site_|site_workspace_)[a-z_]+$/u);
    for(const key of Object.keys(args))assert.match(key,/^p_[a-z_]+$/u);
    calls.push(name);
    return {abortSignal:async signal=>{
     signal.throwIfAborted();
     try {
      const data=await db.transaction(async tx=>{
       await tx.exec('SET LOCAL ROLE service_role');
       const named=Object.keys(args).map((key,i)=>key+'=>$'+(i+1)).join(',');
       return (await tx.query('SELECT public.'+name+'('+named+') AS result',Object.values(args))).rows[0].result;
      });
      if(loseNextAck && name==='inrcy_pro_site_generation_journal_complete'){
       loseNextAck=false;
       return {data:null,error:{message:'ACK_LOST'}};
      }
      if(switchAfterRead && name==='inrcy_pro_site_generation_journal_read')switched=true;
      return {data,error:null};
     }catch(error){return {data:null,error};}
    }};
   },
  };
  const siteJson=(body,status=200)=>Response.json(body,{status});
  const access={SiteApiError,siteId:key=>key,siteJson,readSiteBody:r=>r.json(),requireSiteMutation:async()=>null,
   siteError:error=>siteJson({code:error.code},error.status??500)};
  const identity=async request=>({accountId:switched?OTHER:request.headers.get('account'),actorId:request.headers.get('actor'),canManageInfrastructure:false});
  const creation={requireSiteCreationAccess:identity};
  const load=modules({
   './access':access,'@/lib/sites/access':access,'./creationAccess':creation,'@/lib/sites/creationAccess':creation,
   './preflightDrafts':{requireSiteDraftReadAccess:identity},'@/lib/supabaseAdmin':{supabaseAdmin},
   '@/lib/aiUsageQuota':{getRedis:()=>assert.fail('unexpected second wallet')},'@/lib/upstashMode':{shouldBypassUpstashInCurrentEnv:()=>false},
   './adminPilotAccess':{isSiteAdminPilotIdentityAllowed:async()=>false},
  });
  const route=load('app/api/sites/generation-journal/route.ts');
  const {runDurableSiteGeneration:run}=load('lib/sites/siteGenerationExecution.ts');
  const {assertSiteBaseProject}=load('lib/sites/siteAccountBase.ts');
  const {canonicalSiteGenerationInput}=load('lib/sites/siteGenerationJournalContracts.ts');
  const sample=project(),pages=['home','services','about','contact'];
  const first=load('lib/sites/generatedProject.ts').parseGeneratedSite({...sample,pages:pages.map(id=>({...sample.pages[0],id,title:id}))});
  assert.ok(first);
  const url='https://app.example/api/sites/generation-journal';
  const request=(account=ACCOUNT,actor=account,init={})=>new Request(url,{headers:{account,actor},...init});
  const reconcile=(key,account=ACCOUNT,actor=account)=>route.POST(request(account,actor,{method:'POST',body:JSON.stringify({action:'reconcile',draftKey:key})}));
  const intent=(operation='generate',instruction='Texte local')=>{
   const dnaRevision=sha('synthetic profile');
   const canonical={operation,accountId:ACCOUNT,dnaRevision,preferences:{pages},instruction,
    sourceProjectHash:operation==='generate'?null:sha(JSON.stringify(first))};
   return {canonical,request:request(),access:{accountId:ACCOUNT,actorId:ACCOUNT,canManageInfrastructure:false},
    recovery:{version:1,draftKey:randomUUID(),prepareKey:randomUUID(),publicationKey:randomUUID(),operation,
     expectedDraftVersion:0,inputHash:sha(canonicalSiteGenerationInput(canonical)),dnaRevision,publicationExpectedVersion:null}};
  };
  const ledger=async(account=ACCOUNT)=>{
   const {used_count,reserved_count}=await quota(account);
   return [used_count,reserved_count];
  };
  const initial=(await quota(ACCOUNT)).remaining_count;
  assert.deepEqual(await ledger(),[0,0]);
  const generation=intent();
  const key=generation.recovery.draftKey;
  const interrupted=new AbortController();
  let providers=0;
  await assert.rejects(run({...generation,request:request(ACCOUNT,ACCOUNT,{signal:interrupted.signal}),assertCurrent:async()=>{},
   build:async beforeCall=>{
    await beforeCall();providers++;
    assert.deepEqual(await ledger(),[0,800]);
    // The browser disconnects just as the valid project reaches durable staging.
    interrupted.abort();return first;
   }}),{code:'SITE_TIMEOUT'});
  const staged=await (await route.GET(new Request(url+'?draftKey='+key,{headers:{account:ACCOUNT,actor:ACCOUNT}}))).json();
  assert.equal(staged.journal.status,'unknown');
  assert.equal(staged.journal.reconcileAllowed,true);
  assert.equal(staged.journal.creditState,'not_required');
  assert.deepEqual(staged.journal.stagedProject,first);
  assert.deepEqual(await ledger(),[800,0]);
  assert.equal((await quota(ACCOUNT)).remaining_count,initial-800);
  assert.equal((await (await reconcile(key,OTHER)).json()).journal,null);
  assert.equal((await reconcile(key,ACCOUNT,OTHER)).status,403);
  assert.deepEqual(await ledger(OTHER),[0,0]);
  loseNextAck=true;
  for(let i=0;i<2;i++){
   const response=await reconcile(key),body=await response.json();
   assert.equal(response.status,200,body.code);
   assert.equal(body.journal.status,'completed');
   assert.deepEqual(body.journal.draft.project,first);
   assert.deepEqual(await ledger(),[800,0]);
  }
  assert.equal(loseNextAck,false);
  assert.deepEqual((await run({...generation,build:()=>assert.fail('provider replay')})).project,first);
  assert.deepEqual(directReads,[]);
  assert.equal(calls.filter(name=>name==='inrcy_pro_site_generation_journal_complete').length,1);
  assert.equal(providers,1);
  // A definite no-op must also release the real Studio hold for native edits.
  const edit=intent('refine');
  const authorizeBeforeDebit=()=>assertSiteBaseProject(edit.access,first,edit.request.signal);
  await assert.rejects(run({...edit,assertCurrent:async()=>{},authorizeBeforeDebit,build:async beforeCall=>{
   await beforeCall();
   assert.deepEqual(await ledger(),[800,10]);
   throw new SiteApiError('SITE_NOTHING_TO_APPLY',422);
  }}),{code:'SITE_NOTHING_TO_APPLY'});
  assert.deepEqual(await ledger(),[800,0]);
  assert.equal((await quota(ACCOUNT)).remaining_count,initial-800);
  const revision=intent('refine','Modifie le titre'),updated={...first,title:'Version retouchée'};
  const lostEdit=new AbortController();
  await assert.rejects(run({...revision,request:request(ACCOUNT,ACCOUNT,{signal:lostEdit.signal}),authorizeBeforeDebit,assertCurrent:async()=>{},
   build:async beforeCall=>{
    await beforeCall();
    assert.deepEqual(await ledger(),[800,10]);
    lostEdit.abort();return updated;
   }}),{code:'SITE_TIMEOUT'});
  const saved=await (await reconcile(revision.recovery.draftKey)).json();
  assert.equal(saved.journal.status,'completed');
  assert.deepEqual(saved.journal.draft.project,updated);
  assert.deepEqual((await run({...revision,build:()=>assert.fail('edit replay')})).project,updated);
  assert.deepEqual(await ledger(),[810,0]);
  assert.equal((await quota(ACCOUNT)).remaining_count,initial-810);
  assert.equal(calls.filter(name=>name==='inrcy_pro_site_generation_journal_complete').length,2);
  assert.deepEqual(directReads,[]);
  assert.deepEqual(await ledger(OTHER),[0,0]);
  assert.equal((await quota(OTHER)).remaining_count,initial);
  await t.test('fresh six- and eight-page projects debit once, and only successful SEO consumes its 30 credits',async()=>{
   for(const [id,count,cost] of [[six,6,1200],[eight,8,1500]]){
    const job=studioJournal(ctx,id,count);
    await job.begin();await job.start();
    assert.deepEqual(await ledger(id),[0,cost]);
    const source=await job.save();
    assert.equal((await job.begin()).claimed,false);
    assert.deepEqual(await ledger(id),[cost,0]);
    assert.equal((await quota(id)).remaining_count,initial-cost);
    const rejected=studioJournal(ctx,id,count,source,'seo');
    await rejected.begin();await rejected.start();
    assert.deepEqual(await ledger(id),[cost,30]);
    await rejected.step('known_failed',{errorCode:'SITE_AI_INVALID_RESPONSE',definitiveFailure:true});
    assert.deepEqual(await ledger(id),[cost,0]);
    assert.equal((await quota(id)).remaining_count,initial-cost);
    const seo=studioJournal(ctx,id,count,source,'seo');
    await seo.begin();await seo.start();await seo.save();
    assert.equal((await seo.begin()).claimed,false);
    assert.deepEqual(await ledger(id),[cost+30,0]);
    assert.equal((await quota(id)).remaining_count,initial-cost-30);
   }
  });
  await t.test('a fully spent wallet blocks a fresh generation before any provider or journal reservation',async()=>{
   const base=(await quota(empty)).remaining_count;
   let left=base;
   for(const amount of [1500,800,400,200,30,10])while(left>=amount){
    const key=randomUUID();
    for(const action of ['reserve','complete'])await ctx.call('public.inrcy_site_studio_wallet',[empty,empty,key,sha(key),action,amount]);
    left-=amount;
   }
   assert.equal((await quota(empty)).remaining_count,0);
   assert.deepEqual(await ledger(empty),[base,0]);
   for(const count of [4,6,8])await assert.rejects(studioJournal(ctx,empty,count).begin(),/SITE_GENERATION_CREDITS_INSUFFICIENT/);
   assert.deepEqual(await ledger(empty),[base,0]);
   assert.equal((await db.query('SELECT count(*)::int AS n FROM site_pro_creation.site_generation_journals WHERE account_id=$1',[empty])).rows[0].n,0);
  });
  switchAfterRead=true;
  const changed=await reconcile(revision.recovery.draftKey);
  assert.equal(changed.status,409);
  assert.deepEqual(await changed.json(),{code:'SITE_ACCOUNT_CHANGED'});
  t.diagnostic('Studio credit balance '+initial+' → '+(initial-800)+' → '+(initial-810)+', no held credits');
 }finally{await db.close();}
});
