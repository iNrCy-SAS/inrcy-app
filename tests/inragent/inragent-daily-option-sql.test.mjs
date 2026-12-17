import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
const { PGlite } = await import(process.env.PGLITE_MODULE ?? '@electric-sql/pglite');

async function fixture() {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create table public.inrcy_accounts(id uuid primary key);
      create table public.inrcy_account_members(account_id uuid,auth_user_id uuid,role text,is_default boolean,primary key(account_id,auth_user_id));
      create table public.inrcy_account_subscriptions(account_id uuid primary key,auth_user_id uuid,plan text,status text,billing_provider text,stripe_subscription_id text,stripe_customer_id text);
      create table public.subscriptions(user_id uuid primary key,plan text,status text,billing_provider text,stripe_subscription_id text,stripe_customer_id text);
      create schema site_admin_pilot;
      create table site_admin_pilot.site_static_sites(account_id uuid,current_publication_id uuid);
      create table site_admin_pilot.site_static_publications(id uuid,account_id uuid,status text,project_serialized text);
      grant select on public.inrcy_accounts,public.inrcy_account_members,public.inrcy_account_subscriptions,public.subscriptions to service_role;
      -- The pre-existing Site guard locks the owner row with KEY SHARE.
      grant update on public.inrcy_account_members to service_role;
    `);
    for (const migration of ['20261212134500_site_page_subscription_options.sql','20261217121500_inr_agent_daily_option.sql'])
      await db.exec(await readFile(new URL('../../supabase/migrations/' + migration, import.meta.url), 'utf8'));
    return db;
  } catch (error) { await db.close(); throw error; }
}

test('daily paid option uses real PostgreSQL ACLs, contract identity, proof, expiry and a shared durable reservation', async t => {
  const db = await fixture();
  const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];
  const asRole = async (role, operation) => {
    assert.ok(['anon','authenticated','service_role'].includes(role));
    await db.exec(`set role ${role}`);
    try { return await operation(); } finally { await db.exec('reset role'); }
  };
  let serial = 0;
  const account = async ({ plan = 'Premium', status = 'active', provider = 'stripe', legacy = false } = {}) => {
    const a = { id: randomUUID(), owner: randomUUID(), sub: 'sub_Test' + (++serial), customer: 'cus_Test' + serial };
    await db.query('insert into public.inrcy_accounts values($1)', [a.id]);
    await db.query("insert into public.inrcy_account_members values($1,$2,'owner',true)", [a.id,a.owner]);
    if (legacy) await db.query('insert into public.subscriptions values($1,$2,$3,$4,$5,$6)', [a.owner,plan,status,provider,a.sub,a.customer]);
    else await db.query('insert into public.inrcy_account_subscriptions values($1,$2,$3,$4,$5,$6,$7)', [a.id,a.owner,plan,status,provider,a.sub,a.customer]);
    return a;
  };
  const rights = a => asRole('service_role', () => one('select * from public.inrcy_inr_agent_daily_option_rights($1)', [a.id]));
  const eligible = a => asRole('service_role', () => one('select public.inrcy_inr_agent_daily_contract_eligible($1,$2,$3,$4) allowed', [a.id,a.owner,a.sub,a.customer]));
  const sync = (a, patch = {}) => {
    const p = { owner: a.owner, sub: a.sub, customer: a.customer, item: 'si_Option', price: 'price_Option', invoice: 'in_Paid',
      paidUntil: new Date(Date.now() + 86_400_000).toISOString(), state: 'active', observed: new Date().toISOString(), ...patch };
    return asRole('service_role', () => one(`select public.inrcy_sync_inr_agent_daily_option(
      $1,$2,$3,$4,$5,$6,$7,$8::timestamptz,$9,$10::timestamptz) applied`,
    [a.id,p.owner,p.sub,p.customer,p.item,p.price,p.invoice,p.paidUntil,p.state,p.observed]));
  };
  const table = kind => kind === 'site_pages' ? 'inrcy_site_page_options' : 'inrcy_inr_agent_daily_options';
  const quote = async (a, kind = 'agent_daily3') => {
    const id = randomUUID(), body = { actor: a.owner, subscription: a.sub, target: kind === 'site_pages' ? 6 : 3, amountDue: 1000 };
    await asRole('service_role', async () => {
      await db.query(`insert into public.${table(kind)}(account_id) values($1) on conflict do nothing`, [a.id]);
      await db.query(`update public.${table(kind)} set phase='quoted',quote_id=$2,quote=$3::jsonb where account_id=$1`, [a.id,id,JSON.stringify(body)]);
    });
    return { id, body, kind };
  };
  const apply = (a, q) => asRole('service_role', () => db.query(`update public.${table(q.kind)} set phase='applying' where account_id=$1 and quote_id=$2`, [a.id,q.id]));
  const finish = (a, q) => asRole('service_role', () => db.query(`update public.${table(q.kind)} set phase='idle',quote_id=null,quote=null where account_id=$1 and quote_id=$2`, [a.id,q.id]));
  try {
    await t.test('RPCs are service-only; the service can quote but cannot directly mint paid proof', async () => {
      for (const signature of ['inrcy_inr_agent_daily_contract_eligible(uuid,uuid,text,text)', 'inrcy_inr_agent_daily_option_rights(uuid)',
        'inrcy_sync_inr_agent_daily_option(uuid,uuid,text,text,text,text,text,timestamptz,text,timestamptz)',
        'inrcy_claim_plan_change(uuid,text,uuid)','inrcy_release_plan_change(uuid,text,uuid)',
        'inrcy_record_plan_change_request(uuid,text,uuid,text,text,timestamptz)','inrcy_read_plan_change_reservation(uuid,text)',
        'inrcy_subscription_option_busy(text)','inrcy_block_inr_agent_daily_option(text,text,text)']) {
        assert.deepEqual(await one("select has_function_privilege('anon',$1,'EXECUTE') anon,has_function_privilege('authenticated',$1,'EXECUTE') authenticated,has_function_privilege('service_role',$1,'EXECUTE') service", ['public.' + signature]), { anon:false,authenticated:false,service:true });
        const attrs = await one('select prosecdef,proconfig from pg_proc where oid=$1::regprocedure', ['public.' + signature]);
        assert.equal(attrs.prosecdef,true); assert.deepEqual(attrs.proconfig,['search_path=""']);
      }
      const a = await account();
      for (const role of ['anon','authenticated']) await asRole(role, async () => {
        await assert.rejects(db.query('select * from public.inrcy_inr_agent_daily_option_rights($1)',[a.id]),/permission denied/);
        await assert.rejects(db.query('select * from public.inrcy_inr_agent_daily_options'),/permission denied/);
        await assert.rejects(db.query('insert into public.inrcy_inr_agent_daily_options(account_id) values($1)',[a.id]),/permission denied/);
      });
      await asRole('service_role',async()=>{
        await assert.rejects(db.query("insert into public.inrcy_inr_agent_daily_options(account_id,state,paid_until) values($1,'active',now()+interval '1 day')",[a.id]),/permission denied/);
        await db.query('insert into public.inrcy_inr_agent_daily_options(account_id) values($1)',[a.id]);
        await assert.rejects(db.query("update public.inrcy_inr_agent_daily_options set state='active' where account_id=$1",[a.id]),/permission denied/);
        await assert.rejects(db.query('select * from public.inrcy_subscription_option_reservations'),/permission denied/);
      });
      assert.equal((await rights(a)).can_use_three_daily,false);
      const q = await quote(a); await apply(a,q); await finish(a,q);
    });

    await t.test('Premium needs complete future paid proof; no SQL-null field can satisfy an active proof',async()=>{
      const a=await account();
      assert.equal((await eligible(a)).allowed,true);
      assert.equal((await rights(a)).can_use_three_daily,false);
      for(const field of ['item','price','invoice','paidUntil']){
        await assert.rejects(sync(a,{[field]:null}),/check constraint|not-null constraint/i);
        assert.equal((await rights(a)).can_use_three_daily,false,field);
      }
      assert.equal((await sync(a)).applied,true);
      const result=await rights(a);assert.equal(result.can_use_three_daily,true);assert.ok(result.valid_until);
    });

    await t.test('Standard, unpaid, inactive and native contracts cannot grant the third daily publication',async()=>{
      for(const options of [{plan:'Standard'},{plan:'Basic'},{status:'trialing'},{status:'past_due'},{status:'unpaid'},{status:'canceled'},{provider:'app_store'},{provider:'play_store'}]){
        const a=await account(options);
        assert.equal((await eligible(a)).allowed,false,JSON.stringify(options));
        await assert.rejects(sync(a),/PREMIUM_REQUIRED/);
        assert.equal((await rights(a)).can_use_three_daily,false);
      }
    });

    await t.test('legacy default accounts and exact account contracts are isolated, unique and customer-bound',async()=>{
      const a=await account({legacy:true});await sync(a);assert.equal((await rights(a)).can_use_three_daily,true);
      const b=await account();
      await assert.rejects(sync(b,{owner:a.owner,sub:a.sub,customer:a.customer}),/IDENTITY_CONFLICT/);
      await assert.rejects(sync(b,{customer:'cus_Foreign'}),/PREMIUM_REQUIRED/);
      const other=await account();
      await db.query('update public.inrcy_account_subscriptions set stripe_subscription_id=$2,stripe_customer_id=$3 where account_id=$1',[other.id,b.sub,b.customer]);
      assert.equal((await eligible(b)).allowed,false,'a shared Stripe contract cannot be consumed by two accounts');
      await assert.rejects(sync(b),/IDENTITY_CONFLICT/);
      await db.query("insert into public.inrcy_account_subscriptions values($1,$2,'Standard','active','stripe','sub_Exact','cus_Exact')",[a.id,a.owner]);
      assert.equal((await rights(a)).can_use_three_daily,false,'an exact account contract supersedes the legacy default binding');
    });

    await t.test('expiry and canceling honor only the already-paid period',async()=>{
      const a=await account(), observed=new Date().toISOString();
      await sync(a,{state:'canceling',observed});assert.equal((await rights(a)).can_use_three_daily,true);
      await sync(a,{state:'canceling',paidUntil:'2020-01-01T00:00:00Z',observed:new Date(Date.parse(observed)+1000).toISOString()});
      assert.deepEqual(await rights(a),{can_use_three_daily:false,valid_until:null});
      const b=await account();await sync(b,{state:'inactive'});assert.equal((await rights(b)).can_use_three_daily,false);
    });

    await t.test('current owner, active Premium plan and contract binding are rechecked on every rights read',async()=>{
      const a=await account();await sync(a);assert.equal((await rights(a)).can_use_three_daily,true);
      await db.query("update public.inrcy_account_members set role='member' where account_id=$1",[a.id]);
      assert.equal((await rights(a)).can_use_three_daily,false);
      await assert.rejects(sync(a),/IDENTITY_CONFLICT/);
      await db.query("update public.inrcy_account_members set role='owner' where account_id=$1",[a.id]);
      await db.query("update public.inrcy_account_subscriptions set plan='Standard' where account_id=$1",[a.id]);
      assert.equal((await rights(a)).can_use_three_daily,false);
      await db.query("update public.inrcy_account_subscriptions set plan='Premium',stripe_subscription_id='sub_Replaced' where account_id=$1",[a.id]);
      assert.equal((await rights(a)).can_use_three_daily,false);
      await assert.rejects(sync(a),/IDENTITY_CONFLICT/);
    });

    await t.test('stale or equal observed timestamps cannot revive a revoked entitlement',async()=>{
      const a=await account(), old='2030-01-01T00:00:00Z', fresh='2030-01-01T00:00:01Z';
      await sync(a,{observed:old});await sync(a,{state:'inactive',observed:fresh});
      assert.equal((await sync(a,{observed:old})).applied,false);
      assert.equal((await sync(a,{observed:fresh})).applied,false);
      assert.equal((await rights(a)).can_use_three_daily,false);
    });

    await t.test('site-page and daily-option claims share one durable reservation and release it only when finished',async()=>{
      const a=await account(), daily=await quote(a), site=await quote(a,'site_pages');
      await apply(a,daily);
      await assert.rejects(apply(a,site),/SUBSCRIPTION_OPTION_BUSY/);
      const held=await one('select * from public.inrcy_subscription_option_reservations where subscription_id=$1',[a.sub]);
      assert.equal(held.kind,'agent_daily3');assert.equal(held.quote_id,daily.id);
      await asRole('service_role',async()=>{
        await assert.rejects(db.query('update public.inrcy_inr_agent_daily_options set quote_id=$2 where account_id=$1',[a.id,randomUUID()]),/SUBSCRIPTION_OPTION_CHANGED/);
        await assert.rejects(db.query('update public.inrcy_inr_agent_daily_options set quote=$2::jsonb where account_id=$1',[a.id,JSON.stringify({...daily.body,amountDue:1})]),/SUBSCRIPTION_OPTION_CHANGED/);
        await db.query("update public.inrcy_inr_agent_daily_options set quote=quote||'{\"invoiceId\":\"in_Confirmed\"}'::jsonb where account_id=$1",[a.id]);
        await assert.rejects(db.query("update public.inrcy_inr_agent_daily_options set quote=quote||'{\"invoiceId\":\"in_Replaced\"}'::jsonb where account_id=$1",[a.id]),/SUBSCRIPTION_OPTION_CHANGED/);
      });
      await finish(a,daily);assert.equal((await one('select count(*)::int count from public.inrcy_subscription_option_reservations where subscription_id=$1',[a.sub])).count,0);
      await apply(a,site);await assert.rejects(apply(a,await quote(a)),/SUBSCRIPTION_OPTION_BUSY/);
      await finish(a,site);
    });

    await t.test('a quote issued to an old owner or replaced contract cannot acquire a reservation',async()=>{
      const a=await account(), q=await quote(a);
      await db.query("update public.inrcy_account_subscriptions set stripe_subscription_id='sub_New' where account_id=$1",[a.id]);
      await assert.rejects(apply(a,q),/SUBSCRIPTION_OPTION_CHANGED/);
      const b=await account(), p=await quote(b);
      await db.query("update public.inrcy_account_members set role='member' where account_id=$1",[b.id]);
      await db.query("insert into public.inrcy_account_members values($1,$2,'owner',false)",[b.id,randomUUID()]);
      await assert.rejects(apply(b,p),/SUBSCRIPTION_OPTION_CHANGED/);
      assert.equal((await one('select count(*)::int count from public.inrcy_subscription_option_reservations where subscription_id in($1,$2)',[a.sub,b.sub])).count,0);
    });
    await t.test('plan and both options use the same atomic subscription reservation, including exact release identity',async()=>{
      const a=await account({legacy:true}),token=randomUUID(),daily=await quote(a),site=await quote(a,'site_pages');
      const claim=id=>asRole('service_role',()=>one('select public.inrcy_claim_plan_change($1,$2,$3) claimed',[a.owner,a.sub,id]));
      const release=(owner,id)=>asRole('service_role',()=>one('select public.inrcy_release_plan_change($1,$2,$3) released',[owner,a.sub,id]));
      assert.equal((await claim(token)).claimed,true);
      const journal=async(owner,key=token)=>asRole('service_role',()=>one('select public.inrcy_record_plan_change_request($1,$2,$3,$4,$5,now()) stored',[owner,a.sub,key,'/subscriptions/'+a.sub,'exact-request-key']));
      assert.equal((await journal(randomUUID())).stored,false);assert.equal((await journal(a.owner,randomUUID())).stored,false);
      assert.equal((await journal(a.owner)).stored,true);
      const entries=await asRole('service_role',()=>db.query('select * from public.inrcy_read_plan_change_reservation($1,$2)',[a.owner,a.sub]));
      assert.equal(entries.rows[0].request_key,'exact-request-key');
      assert.equal((await asRole('service_role',()=>db.query('select * from public.inrcy_read_plan_change_reservation($1,$2)',[randomUUID(),a.sub]))).rows.length,0);
      await assert.rejects(apply(a,daily),/SUBSCRIPTION_OPTION_BUSY/);await assert.rejects(apply(a,site),/SUBSCRIPTION_OPTION_BUSY/);
      assert.equal((await release(a.owner,randomUUID())).released,false);assert.equal((await release(randomUUID(),token)).released,false);
      assert.equal((await claim(randomUUID())).claimed,false);assert.equal((await release(a.owner,token)).released,true);
      await apply(a,daily);assert.equal((await claim(randomUUID())).claimed,false);await finish(a,daily);
      assert.equal((await claim(token)).claimed,true);assert.equal((await release(a.owner,token)).released,true);
    });
    await t.test('refund and risk block the exact paid invoice durably; old events cannot revoke a newer paid term',async()=>{
      const a=await account(),base=Date.now();await sync(a,{observed:new Date(base).toISOString()});
      const block=(invoice,customer=a.customer)=>asRole('service_role',()=>one('select public.inrcy_block_inr_agent_daily_option($1,$2,$3) blocked',[a.sub,customer,invoice]));
      assert.equal((await block('in_Unrelated')).blocked,false);assert.equal((await block('in_Paid','cus_Foreign')).blocked,false);
      assert.equal((await rights(a)).can_use_three_daily,true);assert.equal((await block('in_Paid')).blocked,true);
      await sync(a,{observed:new Date(base+1000).toISOString()});assert.equal((await rights(a)).can_use_three_daily,false);
      await sync(a,{invoice:'in_NewPaid',observed:new Date(base+2000).toISOString()});assert.equal((await rights(a)).can_use_three_daily,true);
      assert.equal((await block('in_Paid')).blocked,false);assert.equal((await rights(a)).can_use_three_daily,true);
    });
  } finally { await db.close(); }
});
