import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {ACCOUNT,OTHER} from './import-ai.fixture.mjs';
import {ADMIN,sha} from './static-backend-fixture.mjs';
import {siteStudioAdmissionDatabase,installStudioAdmission,studioJournal} from './site-studio-admission.fixture.mjs';

test('workspace admission preserves pre-upgrade holds, prices new edits and generations in Studio and exempts only the verified pilot',async t=>{
  const direct=randomUUID(),legacy=randomUUID();
  const ctx=await siteStudioAdmissionDatabase({upgrade:false,extraAccounts:[direct,legacy]});
  const {db,workspace,quota}=ctx;
  const choose=(account,path)=>workspace('path',[account,account,'select',path,0]);
  const meter=account=>workspace('edit_window',[account,account]);
  const wp=(account,key,event='reserve')=>workspace('edit_operation',[account,account,key,sha(key),event]);
  const photo=(account,slot=null,hash=sha('source'))=>{
    const key=randomUUID(),args=[account,account,key,sha(key),'local-preview',hash,slot,'premium'];
    return event=>workspace('photo_job',[...args,event]);
  };
  const upload=async(account,job)=>{
    const media=randomUUID();
    await db.query("INSERT INTO public.pro_media_library(id,user_id,account_id,source,is_active,upload_status,media_type,client_media_key,bucket_name,storage_path,media_metadata) VALUES($1,$2,$2,'ai_media_generation_draft',false,'uploaded','image',$3,'inrcy-pro-media',$4,'{}')",
      [media,account,'ai-media:'+job,'users/'+account+'/ai-generated/image/2026/12/'+job+'.webp']);
    return (await db.query('SELECT metadata FROM public.ai_media_generation_jobs WHERE id=$1 AND output_media_id=$2',[job,media])).rows[0].metadata;
  };
  try {
    await choose(ACCOUNT,'create');await choose(OTHER,'connect');await choose(ADMIN,'create');
    await choose(direct,'create');await choose(legacy,'create');
    const historical=randomUUID(),oldPhoto=photo(ACCOUNT);
    const oldGeneration=studioJournal(ctx,legacy,4);
    await oldGeneration.begin();await oldGeneration.start();
    await wp(OTHER,historical);
    const oldJob=await oldPhoto('reserve');await oldPhoto('dispatch');
    const base=(await quota(ACCOUNT)).remaining_count;
    await installStudioAdmission(db);
    await t.test('legacy jobs retain their cost with no retroactive Studio charge',async()=>{
      assert.equal((await wp(OTHER,historical,'complete')).state,'completed');
      assert.equal((await upload(ACCOUNT,oldJob.jobId)).site_credits,1);
      await oldGeneration.save();
      assert.equal((await oldGeneration.begin()).claimed,false);
      assert.equal((await quota(legacy)).remaining_count,base);
      assert.equal((await quota(OTHER)).remaining_count,base);
      assert.equal((await quota(ACCOUNT)).remaining_count,base);
      assert.equal((await meter(ACCOUNT)).remaining,base);
    });
    await t.test('WordPress edits are idempotent and restricted to the correct account',async()=>{
      await assert.rejects(workspace('edit_window',[ACCOUNT,OTHER]),/SITE_ACCESS_DENIED/);
      const key=randomUUID();
      assert.equal((await wp(OTHER,key)).claimed,true);
      assert.equal((await wp(OTHER,key)).claimed,false);
      assert.equal((await meter(OTHER)).remaining,base-5);
      assert.equal((await quota(OTHER)).reserved_count,5);
      await wp(OTHER,key,'complete');await wp(OTHER,key,'complete');
      assert.equal((await quota(OTHER)).used_count,5);
      await assert.rejects(wp(OTHER,key,'release'),/SITE_EDIT_WINDOW_CONFLICT/);
      assert.equal((await quota(ACCOUNT)).remaining_count,base);
    });
    await t.test('WordPress SEO costs 20 and a different cost cannot reuse a reserved key',async()=>{
      const key=randomUUID();
      const seo=(event,cost=20,role='service_role')=>workspace('edit_operation',[OTHER,OTHER,key,sha(key),event,cost],role);
      for (const role of ['anon','authenticated']) await assert.rejects(seo('reserve',20,role),/permission denied/);
      await assert.rejects(seo('reserve',500),/SITE_INVALID_REQUEST/);
      await assert.rejects(wp(ACCOUNT,randomUUID()),/SITE_WORKSPACE_PATH_CONFLICT/);
      assert.equal((await seo('reserve')).claimed,true);
      assert.equal((await quota(OTHER)).reserved_count,20);
      await assert.rejects(wp(OTHER,key),/SITE_EDIT_WINDOW_CONFLICT/);
      assert.equal((await seo('reserve')).claimed,false);
      assert.equal((await seo('complete')).state,'completed');
      assert.equal((await quota(OTHER)).used_count,25);
      assert.equal((await meter(OTHER)).remaining,base-25);
    });
    await t.test('verified pilot operations have no Studio charge',async()=>{
      const unmetered=studioJournal(ctx,ADMIN,8);
      assert.equal((await meter(ADMIN)).unlimited,true);
      await unmetered.begin();await unmetered.start();await unmetered.save();
      const n=(await db.query('SELECT count(*)::int AS n FROM public.inrcy_site_studio_receipts WHERE account_id=$1',[ADMIN])).rows[0].n;
      assert.equal(n,0);
    });
    await t.test('new generations reserve the plan price and proven failure restores funds',async()=>{
      for(const [size,cost] of [[4,500],[6,800],[8,1000]]) {
        const job=studioJournal(ctx,ACCOUNT,size);
        assert.equal((await job.begin()).claimed,true);
        assert.equal((await job.begin()).claimed,false);
        assert.equal((await studioJournal(ctx,ACCOUNT,size).begin()).blockedByOther,true);
        assert.equal((await meter(ACCOUNT)).remaining,base-cost);
        assert.equal((await quota(ACCOUNT)).reserved_count,cost);
        await job.step('known_failed',{errorCode:'SITE_AI_UNAVAILABLE'});
        assert.equal((await job.begin()).claimed,false);
        assert.equal((await meter(ACCOUNT)).remaining,base);
      }
    });
    await t.test('a crashed worker before any external action releases its hold on reconciliation',async()=>{
      const abandoned=studioJournal(ctx,ACCOUNT,6);
      await abandoned.begin();
      assert.equal((await quota(ACCOUNT)).reserved_count,800);
      await db.query("UPDATE site_pro_creation.site_generation_journals SET lease_expires_at=now()-interval '1 minute',version=version+1 WHERE id=$1",[abandoned.lease.journalId]);
      assert.equal((await abandoned.begin()).claimed,false);
      assert.equal((await quota(ACCOUNT)).remaining_count,base);
    });
    await t.test('insufficient Studio funds roll back generation admission before an external call',async()=>{
      const held=randomUUID();
      const job=studioJournal(ctx,direct,4);
      const media=await db.query("SELECT * FROM public.reserve_ai_media_generation_v3($1,$1,$2,$3,'image','studio','premium',$4,3600,NULL,'{}')",[direct,held,sha(held),base-499]);
      assert.equal(media.rows[0].outcome,'reserved');
      await assert.rejects(job.begin(),/SITE_GENERATION_CREDITS_INSUFFICIENT/);
      assert.equal((await quota(direct)).remaining_count,499);
      assert.equal((await db.query('SELECT count(*)::int AS n FROM site_pro_creation.site_generation_journals WHERE account_id=$1',[direct])).rows[0].n,0);
    });
    await t.test('extension 4 to 8 uses exactly 500, once, on a migrated project',async()=>{
      const hash=(await db.query('SELECT result_hash FROM site_pro_creation.site_generation_journals WHERE account_id=$1',[legacy])).rows[0].result_hash;
      const job=studioJournal(ctx,legacy,8,hash,'extend');
      await job.begin();
      assert.equal((await quota(legacy)).reserved_count,0);
      await job.start();
      assert.equal((await quota(legacy)).reserved_count,500);
      await job.save();
      assert.equal((await job.begin()).claimed,false);
      assert.equal((await quota(legacy)).used_count,500);
      const repeat=studioJournal(ctx,legacy,8,hash,'extend');
      await repeat.begin();
      await assert.rejects(repeat.start(),/SITE_BASE_ALREADY_EXISTS/);
      assert.equal((await meter(legacy)).remaining,base-500);
    });
    await t.test('a completed generation, included photo, extension and local edit use exactly their proper portions',async()=>{
      const job=studioJournal(ctx,ACCOUNT,4);
      await job.begin();await job.start();
      const initial=await job.save();
      assert.equal((await job.begin()).claimed,false);
      assert.equal((await quota(ACCOUNT)).used_count,500);
      const first=photo(ACCOUNT,0,initial);
      const image=await first('reserve');await first('dispatch');
      assert.equal((await upload(ACCOUNT,image.jobId)).site_credits,0);
      assert.equal((await first('reserve')).claimed,false);
      await assert.rejects(photo(ACCOUNT,0,initial)('reserve'),/SITE_EDIT_WINDOW_CONFLICT/);
      await assert.rejects(photo(ACCOUNT,14,initial)('reserve'),/SITE_INVALID_REQUEST/);
      await assert.rejects(photo(ACCOUNT,1,sha('wrong project'))('reserve'),/SITE_CREATION_SLOT_UNAVAILABLE/);
      assert.equal((await quota(ACCOUNT)).used_count,500);
      const add=studioJournal(ctx,ACCOUNT,6,initial,'extend');
      await add.begin();await add.start();
      const next=await add.save();
      assert.equal((await quota(ACCOUNT)).used_count,800);
      const edit=studioJournal(ctx,ACCOUNT,6,next);
      await edit.begin();await edit.start();
      await edit.step('unknown',{errorCode:'SITE_AI_UNAVAILABLE'});
      assert.equal((await quota(ACCOUNT)).reserved_count,5);
      await edit.step('known_failed',{errorCode:'SITE_AI_INVALID_RESPONSE',definitiveFailure:true});
      assert.equal((await quota(ACCOUNT)).remaining_count,base-800);
      const seo=studioJournal(ctx,ACCOUNT,6,next,'seo');
      await seo.begin();await seo.start();const refined=await seo.save();
      assert.equal((await quota(ACCOUNT)).used_count,820);
      const more=studioJournal(ctx,ACCOUNT,8,refined,'extend');
      await more.begin();await more.start();
      assert.equal((await quota(ACCOUNT)).reserved_count,200);
      await more.save();
      assert.equal((await more.begin()).claimed,false);
      assert.equal((await quota(ACCOUNT)).used_count,1020);
    });
    await t.test('additional photos cost five credits after delivery only, once per request',async()=>{
      const cancel=photo(ACCOUNT);
      await cancel('reserve');
      assert.equal((await quota(ACCOUNT)).reserved_count,5);
      assert.equal((await cancel('release')).state,'released');
      assert.equal((await cancel('reserve')).claimed,false);
      assert.equal((await quota(ACCOUNT)).reserved_count,0);
      const paid=photo(ACCOUNT);
      const job=await paid('reserve');
      assert.equal((await paid('reserve')).claimed,false);
      assert.equal((await paid('dispatch')).claimed,true);
      assert.equal((await paid('dispatch')).claimed,false);
      assert.equal((await paid('release')).state,'dispatched');
      assert.equal((await quota(ACCOUNT)).reserved_count,5);
      assert.equal((await upload(ACCOUNT,job.jobId)).site_credits,5);
      assert.equal((await paid('reserve')).claimed,false);
      assert.equal((await quota(ACCOUNT)).reserved_count,0);
      assert.equal((await quota(ACCOUNT)).used_count,1025);
    });
    await t.test('a rebuild respects the generation window and charges its full plan after expiry',async()=>{
      const source=(await db.query("SELECT result_hash FROM site_pro_creation.site_generation_journals WHERE account_id=$1 AND result IS NOT NULL ORDER BY completed_at DESC LIMIT 1",[ACCOUNT])).rows[0].result_hash;
      const job=studioJournal(ctx,ACCOUNT,8,source,'rebuild');
      await assert.rejects(job.begin(),/SITE_GENERATION_WINDOW_ACTIVE/);
      assert.equal((await meter(ACCOUNT)).remaining,base-1025);
      await db.query("UPDATE public.inrcy_site_generation_windows SET accepted_at=now()-interval '31 days' WHERE account_id=$1",[ACCOUNT]);
      await job.begin();
      assert.equal((await quota(ACCOUNT)).reserved_count,1000);
      await job.start();await job.save();
      assert.equal((await quota(ACCOUNT)).used_count,2025);
      assert.equal((await meter(ACCOUNT)).remaining,base-2025);
    });
  } finally {await db.close();}
});
