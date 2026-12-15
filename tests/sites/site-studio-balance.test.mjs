import {createSiteStudioDatabase} from './site-studio-wallet.fixture.mjs';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';

test('Site charges use the native Studio wallet across pools, purchases, retries and rollover', async()=>{
  const db=await createSiteStudioDatabase();
  const one=async(sql,args=[]) => (await db.query(sql,args)).rows[0];
  const account=async(owner=randomUUID(),plan='premium')=>{
    const id=randomUUID();
    await db.query('insert into auth.users values($1),($2) on conflict do nothing',[id,owner]);
    await db.query('insert into public.inrcy_accounts(id) values($1)',[id]);
    await db.query("insert into public.inrcy_account_members values($1,$2,'owner')",[id,owner]);
    await db.query("insert into public.subscriptions(user_id,start_date,plan,app_edition) values($1,date_trunc('month',now())::date,$2,$2)",[id,plan]);
    return {id,owner};
  };
  const quota=(a,edition='premium')=>one('select * from public.get_ai_media_generation_quota_v4($1,$2,$3)',[a.id,a.owner,edition]);
  const balance=async a=>(await one('select public.inrcy_site_studio_balance($1,$2) b',[a.id,a.owner])).b;
  const wallet=async(a,key,event='reserve',cost=20,hash='a'.repeat(64))=>(await one('select public.inrcy_site_studio_wallet($1,$2,$3,$4,$5,$6) b',[a.id,a.owner,key,hash,event,cost])).b;
  try {
    const a=await account(),k=randomUUID(),q=await quota(a);
    for (const role of ['anon','authenticated']) {
      await db.exec('set role '+role);
      await assert.rejects(balance(a),/permission denied/);
      await assert.rejects(wallet(a,k),/permission denied/);
      await assert.rejects(one('select * from public.inrcy_site_studio_receipts'),/permission denied/);
    }
    await db.exec('set role service_role');
    await assert.rejects(one('select * from public.inrcy_site_studio_receipts'),/permission denied/);
    await assert.rejects(one('select public.inrcy_site_studio_period($1,$2)',[a.id,a.owner]),/permission denied/);
    const c=await balance(a);
    assert.equal(c.limit,q.limit_count); assert.equal(c.remaining,q.remaining_count);
    assert.equal(Date.parse(c.resetsAt),q.reset_at.getTime());
    assert.equal((await wallet(a,k)).remaining,c.remaining-20);
    assert.equal((await wallet(a,k)).replayed,true);
    await assert.rejects(wallet(a,k,'reserve',20,'b'.repeat(64)),/SITE_EDIT_WINDOW_CONFLICT/);
    await assert.rejects(wallet(a,k,'reserve',500),/SITE_EDIT_WINDOW_CONFLICT/);
    await assert.rejects(wallet(a,k,'reserve',88),/SITE_EDIT_WINDOW_CONFLICT/);
    await assert.rejects(wallet(a,randomUUID(),'complete'),/SITE_EDIT_WINDOW_CONFLICT/);
    await assert.rejects(wallet({...a,owner:randomUUID()},k),/AI_MEDIA_ACCOUNT_ACCESS_DENIED/);
    assert.equal((await wallet(a,k,'complete')).status,'completed');
    assert.equal((await wallet(a,k,'complete')).replayed,true);
    assert.equal((await wallet(a,k)).status,'completed');
    await assert.rejects(wallet(a,k,'release'),/SITE_EDIT_WINDOW_CONFLICT/);
    await db.exec('reset role');
    assert.equal((await quota(a)).used_count,q.used_count+20);
    assert.equal((await one("select count(*)::int n from public.ai_media_credit_ledger where account_id=$1 and entry_key like 'site:%'",[a.id])).n,2);
    const ledger=await one("select sum(included_used_delta)::int used,sum(included_reserved_delta)::int held from public.ai_media_credit_ledger where account_id=$1 and entry_key like 'site:%'",[a.id]);
    assert.deepEqual(ledger,{used:20,held:0});
    assert.equal((await one("select count(*)::int n from public.ai_media_generation_jobs where account_id=$1",[a.id])).n,0);

    // Both accounts share inclusion, while purchased credits remain private.
    const b=await account(a.owner),g=randomUUID(); await quota(b);
    await db.query("insert into public.ai_media_credit_pools(id,owner_auth_user_id,label,monthly_limit,rollover_cap) values($1,$2,'Synthetic',1000,2500)",[g,a.owner]);
    await db.query('insert into public.ai_media_credit_pool_members(account_id,pool_id) values($1,$3),($2,$3)',[a.id,b.id,g]);
    assert.equal((await balance(b)).remaining,980);
    await assert.rejects(wallet(b,randomUUID(),'reserve',1000),/SITE_EDIT_WINDOW_EXHAUSTED/);
    const x=randomUUID();
    const same=await Promise.all([wallet(b,x,'reserve',800),wallet(b,x,'reserve',800)]);
    assert.deepEqual(same.map(r=>r.replayed),[false,true]);
    assert.equal((await quota(a)).remaining_count,180);
    await assert.rejects(wallet(a,randomUUID(),'reserve',200),/SITE_EDIT_WINDOW_EXHAUSTED/);
    assert.equal((await wallet(b,x,'release',800)).remaining,980);
    assert.equal((await wallet(b,x,'release',800)).replayed,true);
    assert.equal((await wallet(b,x,'reserve',800)).status,'released');
    await assert.rejects(wallet(b,x,'complete',800),/SITE_EDIT_WINDOW_CONFLICT/);
    assert.equal((await quota(a)).remaining_count,980);

    const o = await one('select * from public.create_ai_media_video_credit_order($1,$2,$3,$4,$5)',[a.id,a.owner,'video_50',randomUUID(),'price_video_50']);
    await one("select * from public.prepare_ai_media_video_credit_checkout($1,$2,'mode=payment','cus_test',false)",[o.id,a.id]);
    await one("select public.fulfill_ai_media_video_credit_order($1,$2,$3,$4,'cus_test',false,$5,$6,'eur','evt_test',0,'[]') as granted",[o.id,a.id,'cs_'+o.id.replaceAll('-',''),'pi_'+o.id.replaceAll('-',''),o.amount_ht_cents,Math.round(o.amount_ht_cents*1.2)]);
    assert.equal((await balance(a)).remaining,1480);
    assert.equal((await balance(b)).remaining,980);
    const key=randomUUID();
    await wallet(a,key,'reserve',1000);
    assert.equal((await quota(a)).purchased_reserved_count,20);
    assert.equal((await quota(b)).remaining_count,0);
    assert.equal((await wallet(a,key,'complete',1000)).remaining,480);
    assert.equal((await quota(a)).purchased_reserved_count,0);
    assert.equal((await quota(a)).purchased_remaining_count,480);
    const paid=randomUUID();
    assert.equal((await wallet(a,paid,'reserve',300)).remaining,180);
    assert.equal((await wallet(a,paid,'release',300)).remaining,480);
    assert.equal((await quota(a)).purchased_remaining_count,480);

    const z=await account(undefined,'standard');
    const initial=await balance(z);
    await db.query("update public.ai_media_credit_periods set period_start=(period_start-interval '1 month')::date where account_id=$1",[z.id]);
    assert.equal((await balance(z)).remaining,initial.remaining*2);
    await db.query("insert into public.inrcy_account_subscriptions values ($1,$2,'premium','premium')",[z.id,z.owner]);
    assert.equal((await balance(z)).remaining,(await quota(z)).remaining_count);

    // A hold from a previous UTC month returns through the native rollover rules.
    const late=await account(undefined,'standard');
    const before=await quota(late,'standard');
    const prior=(await one("select (date_trunc('month',timezone('UTC',now()))-interval '1 month')::date::text d")).d;
    const lateKey=randomUUID();
    await db.query("update public.ai_media_credit_periods set period_start=$2,reserved_count=300 where account_id=$1",[late.id,prior]);
    await db.query("insert into public.inrcy_site_studio_receipts(account_id,edit_key,actor_id,input_hash,cost,period_start,included_amount,purchased_amount) values($1,$2,$3,$4,300,$5,300,0)",[late.id,lateKey,late.owner,'a'.repeat(64),prior]);
    assert.equal((await balance(late)).remaining,before.remaining_count*2-300);
    assert.equal((await wallet(late,lateKey,'release',300)).remaining,before.remaining_count*2);
    assert.equal((await wallet(late,lateKey,'release',300)).remaining,before.remaining_count*2);
    const a2=await account(late.owner,'standard');
    const acc2key=randomUUID();
    for(const cost of [5,20,200,300,500]) {
      const id=randomUUID();
      await wallet(a2,id,'reserve',cost);
      assert.equal((await wallet(a2,id,'release',cost)).remaining,before.remaining_count);
    }
    await wallet(a2,acc2key,'reserve',500);
    const media=await one("select * from public.reserve_ai_media_generation_v3($1,$2,$3,$4,'image','studio','standard',$5,3600,null,'{}')",[a2.id,a2.owner,randomUUID(),'c'.repeat(64),before.remaining_count-500]);
    assert.equal(media.outcome,'reserved');
    assert.equal((await balance(a2)).remaining,0);
    await assert.rejects(wallet(a2,randomUUID(),'reserve',5),/SITE_EDIT_WINDOW_EXHAUSTED/);
    const other=randomUUID();
    await db.query("insert into auth.users values($1)",[other]);
    await db.query("insert into public.inrcy_account_members values($1,$2,'member')",[a2.id,other]);
    await assert.rejects(wallet({...a2,owner:other},acc2key,'release',500),/SITE_EDIT_WINDOW_CONFLICT/);
    assert.equal((await wallet(a2,acc2key,'release',500)).remaining,500);
    // The automatic agent may carry debt. A manual Site request cannot increase it.
    await db.query('update public.ai_media_credit_periods set used_count=allocated_limit+5 where account_id=$1',[a2.id]);
    assert.equal((await balance(a2)).remaining,(await quota(a2,'standard')).remaining_count);
    assert.ok((await balance(a2)).remaining<0);
    await assert.rejects(wallet(a2,randomUUID(),'reserve',5),/SITE_EDIT_WINDOW_EXHAUSTED/);
  } finally {await db.close();}
});
