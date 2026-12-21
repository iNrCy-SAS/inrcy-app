import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {ACCOUNT,OTHER,modules} from './import-ai.fixture.mjs';
import {ADMIN,sha} from './static-backend-fixture.mjs';
import {siteStudioAdmissionDatabase,studioJournal} from './site-studio-admission.fixture.mjs';
import {migration} from './site-studio-wallet.fixture.mjs';

test('only the verified pilot owner uses the unpriced WordPress signature across both SQL tariffs',async()=>{
  const {db,workspace}=await siteStudioAdmissionDatabase();
  const pilot={accountId:ADMIN,actorId:ADMIN,canManageInfrastructure:true};
  const client={accountId:ACCOUNT,actorId:ACCOUNT,canManageInfrastructure:false};
  const calls=[];
  // Adapt just the Supabase transport. The actual server code chooses the RPC
  // signature and real PostgreSQL functions authorize and price each request.
  const supabaseAdmin={rpc(name,args){
    assert.equal(name,'inrcy_site_workspace_edit_operation');
    calls.push(args);
    return {abortSignal:async()=>{
      const {p_account_id,p_actor_id,p_key,p_input_hash,p_event,p_cost}=args;
      const params=[p_account_id,p_actor_id,p_key,p_input_hash,p_event];
      if(Object.hasOwn(args,'p_cost'))params.push(p_cost);
      try{return {data:await workspace('edit_operation',params),error:null};}
      catch(error){return {data:null,error};}
    }};
  }};
  const {siteEditOperation}=modules({'@/lib/supabaseAdmin':{supabaseAdmin}})('lib/sites/siteEditAllowance.ts');
  const reserve=(actor,cost,key=randomUUID())=>siteEditOperation(actor,key,sha(key),'reserve',cost);
  try{
    for (const id of [ADMIN,ACCOUNT])await workspace('path',[id,id,'select','connect',0]);
    for(const upgraded of [false,true]){
      if(upgraded)await db.exec(await migration('20261220195500_site_web_credit_pricing'));
      for(const cost of [10,30,200]){
        const key=randomUUID();
        const start=calls.length;
        assert.deepEqual(await reserve(pilot,cost,key),{claimed:true,state:'reserved'});
        assert.deepEqual(await reserve(pilot,cost,key),{claimed:false,state:'reserved'});
        assert.equal((await siteEditOperation(pilot,key,sha(key),'complete',cost)).state,'completed');
        assert.equal((await reserve(pilot,cost,key)).claimed,false);
        const canceled=randomUUID();
        await reserve(pilot,cost,canceled);
        assert.equal((await siteEditOperation(pilot,canceled,sha(canceled),'release',cost)).state,'released');
        assert.ok(calls.slice(start).every(args=>!Object.hasOwn(args,'p_cost')));
        const row=(await db.query('SELECT cost,state,studio_key FROM public.inrcy_site_edit_operations WHERE account_id=$1 AND request_key=$2',[ADMIN,key])).rows[0];
        assert.deepEqual(row,{cost:0,state:'completed',studio_key:null});
        const before=calls.length;
        const paid=randomUUID();
        if(upgraded){
          assert.equal((await reserve(client,cost,paid)).claimed,true);
          assert.equal((await db.query('SELECT cost FROM public.inrcy_site_edit_operations WHERE account_id=$1 AND request_key=$2',[ACCOUNT,paid])).rows[0].cost,cost);
        }else await assert.rejects(reserve(client,cost,paid),{code:'SITE_STORAGE_UNAVAILABLE'});
        assert.equal(calls.length,before+1,'there is no retry at a different price');
        assert.equal(calls.at(-1).p_cost,cost);
      }
      assert.equal((await db.query('SELECT count(*)::int AS n FROM public.inrcy_site_studio_receipts WHERE account_id=$1',[ADMIN])).rows[0].n,0);
      // Revoke the role after the server authenticated the owner. The database
      // must still refuse an exemption on stale server context.
      await db.query("UPDATE public.profiles SET role='member' WHERE user_id=$1",[ADMIN]);
      await assert.rejects(reserve(pilot,200),{code:'SITE_ACCESS_DENIED'});
      await db.query("UPDATE public.profiles SET role='admin' WHERE user_id=$1",[ADMIN]);
      await db.query("UPDATE public.inrcy_account_members SET is_default=false WHERE account_id=$1",[ADMIN]);
      await assert.rejects(reserve(pilot,30),{code:'SITE_ACCESS_DENIED'});
      await db.query("UPDATE public.inrcy_account_members SET is_default=true WHERE account_id=$1",[ADMIN]);
      for(const role of ['anon','authenticated'])await assert.rejects(
        workspace('edit_operation',[ADMIN,ADMIN,randomUUID(),sha('pilot'),'reserve'],role),/permission denied/);
    }
    for(const actor of [{...pilot,accountId:ACCOUNT},{...pilot,actorId:OTHER},{...client,canManageInfrastructure:true},
      {accountId:ADMIN,actorId:ADMIN},{...pilot,canManageInfrastructure:false}]){
      const before=calls.length;
      // An absent pilot flag (e.g. historic replay) must still carry the price.
      if(actor.accountId===actor.actorId)await reserve(actor,200);
      else await assert.rejects(reserve(actor,200),{code:'SITE_ACCESS_DENIED'});
      assert.equal(calls.length,before+1);
      assert.equal(calls.at(-1).p_cost,200);
    }
    const before=calls.length;
    await assert.rejects(reserve(pilot,0),{code:'SITE_INVALID_REQUEST'});
    assert.equal(calls.length,before);
  }finally{await db.close();}
});

// Keep the previous admission and wallet suites as pre-migration contracts.
// This suite upgrades with real open reservations across every channel.
test('Site Web tariff migration retains historical receipts and prices only new reservations', async t=>{
  const legacy=randomUUID(),legacy8=randomUUID(),low=randomUUID(),rebuild=randomUUID(),direct=randomUUID();
  const ctx=await siteStudioAdmissionDatabase({extraAccounts:[legacy,legacy8,low,rebuild,direct]});
  const {db,quota,workspace,call}=ctx;
  const wp=(key,event,cost,role)=>workspace('edit_operation',[OTHER,OTHER,key,sha(key),event,...(cost===undefined?[]:[cost])],role);
  const wallet=(key,event,cost,role)=>call('public.inrcy_site_studio_wallet',[direct,direct,key,sha(key),event,cost],role);
  const photo=(key,event)=>workspace('photo_job',[ACCOUNT,ACCOUNT,key,sha(key),'local-preview',sha('source'),null,'premium',event]);
  const upload=async id=>{
    await db.query("INSERT INTO public.pro_media_library(id,user_id,account_id,source,is_active,upload_status,media_type,client_media_key,bucket_name,storage_path,media_metadata) VALUES($1,$2,$2,'ai_media_generation_draft',false,'uploaded','image',$3,'inrcy-pro-media',$4,'{}')",
      [randomUUID(),ACCOUNT,'ai-media:'+id,'users/'+ACCOUNT+'/ai-generated/image/2026/12/'+id+'.webp']);
    return (await db.query('SELECT metadata FROM public.ai_media_generation_jobs WHERE id=$1',[id])).rows[0].metadata.site_credits;
  };
  const complete=async job=>{await job.begin();await job.start();return job.save();};
  const ledger=async account=>(await db.query("SELECT sum(included_used_delta+purchased_used_delta)::int used,sum(included_reserved_delta+purchased_reserved_delta)::int held FROM public.ai_media_credit_ledger WHERE account_id=$1 AND entry_key LIKE 'site:%'",[account])).rows[0];
  try{
    for (const id of [ACCOUNT,OTHER,legacy,legacy8,low,rebuild,ADMIN])await workspace('path',[id,id,'select',id===OTHER?'connect':'create',0]);
    const oldEdit=randomUUID(),oldSeo=randomUUID(),oldPhoto=randomUUID(),oldWallet=randomUUID();
    const first=await complete(studioJournal(ctx,legacy,4));
    const oldNative=studioJournal(ctx,legacy,4,first,'seo');
    await oldNative.begin();await oldNative.start();
    const oldGeneration=studioJournal(ctx,legacy8,8);
    await oldGeneration.begin();await oldGeneration.start();
    await wp(oldEdit,'reserve',5);await wp(oldSeo,'reserve',20);
    await photo(oldPhoto,'reserve');const oldJob=await photo(oldPhoto,'dispatch');
    await wallet(oldWallet,'reserve',500);
    const before=(await db.query('SELECT receipt_id,cost,status,period_start,included_amount,purchased_amount FROM public.inrcy_site_studio_receipts ORDER BY receipt_id')).rows;
    await db.exec(await migration('20261220195500_site_web_credit_pricing'));
    assert.deepEqual((await db.query('SELECT receipt_id,cost,status,period_start,included_amount,purchased_amount FROM public.inrcy_site_studio_receipts ORDER BY receipt_id')).rows,before);
    await t.test('existing WordPress, photo, generation, SEO and direct wallet holds settle at the original rate',async()=>{
      assert.equal((await wp(oldEdit,'complete',10)).state,'completed');
      assert.equal((await wp(oldEdit,'complete',5)).state,'completed');
      assert.equal((await wp(oldSeo,'release',30)).state,'released');
      assert.equal((await wp(oldSeo,'release',20)).state,'released');
      assert.equal(await upload(oldJob.jobId),5);
      await oldGeneration.save();
      await oldNative.save();
      assert.equal((await wallet(oldWallet,'release',500)).replayed,false);
      assert.equal((await wallet(oldWallet,'release',500)).replayed,true);
      for (const [id,used] of [[OTHER,5],[ACCOUNT,5],[legacy8,1000],[legacy,520],[direct,0]]) {
        assert.deepEqual(await ledger(id),{used,held:0});
        assert.equal((await quota(id)).used_count,used);
      }
    });
    await t.test('wallet accepts current denominations only, with unchanged role and request protections',async()=>{
      for(const role of ['anon','authenticated']){
        await assert.rejects(wallet(randomUUID(),'reserve',30,role),/permission denied/);
        await assert.rejects(wp(randomUUID(),'reserve',200,role),/permission denied/);
      }
      await assert.rejects(call('public.inrcy_site_record_priced_edit',[direct,direct,'native',randomUUID(),sha('request'),'reserve',200]),/permission denied/);
      for(const amount of [0,5,20,100,500,1000,2000])await assert.rejects(wallet(randomUUID(),'reserve',amount),/SITE_EDIT_WINDOW_CONFLICT/);
      const base=(await quota(direct)).remaining_count;
      for(const amount of [10,30,200,300,400,700,800,1200,1500]){
        const key=randomUUID();
        assert.equal((await wallet(key,'reserve',amount)).remaining,base-amount);
        assert.equal((await wallet(key,'reserve',amount)).replayed,true);
        assert.equal((await wallet(key,'release',amount)).remaining,base);
      }
      assert.deepEqual(await ledger(direct),{used:0,held:0});
    });
    await t.test('WordPress charges 10 per edit, 30 per optimization and 200 per generated page, once',async()=>{
      for(const amount of [5,20,100,300,400,800])await assert.rejects(wp(randomUUID(),'reserve',amount),/SITE_INVALID_REQUEST/);
      for(const [amount,paid] of [[undefined,10],[30,30],[200,200]]){
        const key=randomUUID();
        assert.equal((await wp(key,'reserve',amount)).claimed,true);
        assert.equal((await wp(key,'reserve',amount)).claimed,false);
        assert.equal((await quota(OTHER)).reserved_count,paid);
        await assert.rejects(wp(key,'reserve',paid===200?10:200),/SITE_EDIT_WINDOW_CONFLICT/);
        assert.equal((await wp(key,'complete',amount)).state,'completed');
        assert.equal((await wp(key,'complete',amount)).state,'completed');
      }
      assert.deepEqual(await ledger(OTHER),{used:245,held:0});
    });
    await t.test('new generation and rebuild tiers come from the frozen format and preserve the cooldown',async()=>{
      for(const [count,amount] of [[4,800],[6,1200],[8,1500]]){
        const job=studioJournal(ctx,ACCOUNT,count);
        await job.begin();
        assert.equal((await quota(ACCOUNT)).reserved_count,amount);
        await job.step('known_failed',{errorCode:'SITE_AI_UNAVAILABLE'});
        assert.equal((await quota(ACCOUNT)).reserved_count,0);
      }
      const hash=await complete(studioJournal(ctx,rebuild,4));
      const job=studioJournal(ctx,rebuild,8,hash,'rebuild');
      await assert.rejects(job.begin(),/SITE_GENERATION_WINDOW_ACTIVE/);
      await db.query("UPDATE public.inrcy_site_generation_windows SET accepted_at=now()-interval '31 days' WHERE account_id=$1",[rebuild]);
      await complete(job);
      assert.deepEqual(await ledger(rebuild),{used:2300,held:0});
      const base=(await quota(low)).remaining_count;
      await db.query("SELECT * FROM public.reserve_ai_media_generation_v3($1,$1,$2,$3,'image','studio','premium',$4,3600,NULL,'{}')",[low,randomUUID(),sha('hold'),base-799]);
      await assert.rejects(studioJournal(ctx,low,4).begin(),/SITE_GENERATION_CREDITS_INSUFFICIENT/);
      assert.equal((await quota(low)).remaining_count,799);
      await complete(studioJournal(ctx,ADMIN,8));
      assert.equal((await workspace('edit_window',[ADMIN,ADMIN])).unlimited,true);
      assert.equal((await db.query('SELECT count(*)::int AS n FROM public.inrcy_site_studio_receipts WHERE account_id=$1',[ADMIN])).rows[0].n,0);
    });
    await t.test('4→6, 6→8 and 4→8 extensions cost 400, 300 and 700, including on an older project',async()=>{
      const four=await complete(studioJournal(ctx,ACCOUNT,4));
      const six=await complete(studioJournal(ctx,ACCOUNT,6,four,'extend'));
      assert.deepEqual(await ledger(ACCOUNT),{used:5+800+400,held:0});
      await complete(studioJournal(ctx,ACCOUNT,8,six,'extend'));
      assert.deepEqual(await ledger(ACCOUNT),{used:5+800+400+300,held:0});
      const oldHash=(await db.query("SELECT result_hash FROM site_pro_creation.site_generation_journals WHERE account_id=$1 ORDER BY completed_at DESC LIMIT 1",[legacy])).rows[0].result_hash;
      await complete(studioJournal(ctx,legacy,8,oldHash,'extend'));
      assert.deepEqual(await ledger(legacy),{used:520+700,held:0});
    });
    await t.test('native edits, native SEO and additional photos consume 10, 30 and 10 only after completion',async()=>{
      const hash=(await db.query("SELECT result_hash FROM site_pro_creation.site_generation_journals WHERE account_id=$1 AND result IS NOT NULL ORDER BY completed_at DESC LIMIT 1",[ACCOUNT])).rows[0].result_hash;
      const edited=await complete(studioJournal(ctx,ACCOUNT,8,hash));
      assert.deepEqual(await ledger(ACCOUNT),{used:1515,held:0});
      const noGain=studioJournal(ctx,ACCOUNT,8,edited,'seo');
      await noGain.begin();await noGain.start();
      assert.deepEqual(await ledger(ACCOUNT),{used:1515,held:30});
      await noGain.step('known_failed',{errorCode:'SITE_AI_INVALID_RESPONSE',definitiveFailure:true});
      assert.deepEqual(await ledger(ACCOUNT),{used:1515,held:0});
      await complete(studioJournal(ctx,ACCOUNT,8,edited,'seo'));
      assert.deepEqual(await ledger(ACCOUNT),{used:1545,held:0});
      const key=randomUUID();
      await photo(key,'reserve');
      assert.deepEqual(await ledger(ACCOUNT),{used:1545,held:10});
      assert.equal(await upload((await photo(key,'dispatch')).jobId),10);
      assert.deepEqual(await ledger(ACCOUNT),{used:1555,held:0});
    });
  }finally{await db.close();}
});
