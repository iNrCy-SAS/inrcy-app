import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const { PGlite } = await import(process.env.PGLITE_MODULE ?? "@electric-sql/pglite");
const root = process.env.INRCY_TEST_SQL_SOURCE_ROOT ?? fileURLToPath(new URL("../../", import.meta.url));
const migrationPath = process.env.AI_MEDIA_CAP_OVERRIDE_SQL ?? path.join(root, "supabase/migrations",
  (await readdir(path.join(root, "supabase/migrations"))).find(name => name.endsWith("_ai_media_credit_rollover_cap_override.sql")) ?? "MISSING_CAP_OVERRIDE_MIGRATION");

async function fixture() {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create table public.ai_media_plan_limits(edition text primary key,image_monthly_limit integer not null,
      video_monthly_limit integer not null,studio_enabled boolean not null,video_max_duration_seconds integer not null);
    create table public.ai_media_account_limits(account_id uuid primary key,image_monthly_limit_override integer,
      video_monthly_limit_override integer,video_max_duration_seconds_override integer,note text);
    alter table public.ai_media_account_limits enable row level security;
    revoke all on public.ai_media_account_limits from public,anon,authenticated;
    grant select,insert,update on public.ai_media_account_limits to service_role;
    insert into public.ai_media_plan_limits values('basic',0,0,true,30),('standard',25,56,true,30),
      ('premium',70,204,true,30),('founder',70,204,true,30);
    create table public.ai_media_credit_periods(account_id uuid,period_start date,allocated_limit integer,
      base_limit integer,rollover_cap integer,used_count integer default 0,reserved_count integer default 0,carried_debt_count integer default 0);
    create table public.ai_media_credit_wallets(account_id uuid primary key);
    create table public.ai_media_credit_ledger(account_id uuid,entry_key text,kind text,included_allocated_delta integer,included_used_delta integer,metadata jsonb);
    create function public.ai_media_assert_account_actor(account uuid,actor uuid) returns void language plpgsql as $$
      begin if account is distinct from actor then raise exception 'SYNTHETIC_ACTOR_MISMATCH'; end if; end $$;
    create function public.ai_media_credit_lock(account uuid) returns void language plpgsql as $$ begin return; end $$;
    create table public.ai_media_video_credit_grants(account_id uuid,credit_limit integer,credit_used integer,credit_reserved integer);
  `);
  const baseline = await readFile(path.join(root,"supabase/migrations/20261119110412_basic_monthly_media_credits_50.sql"),"utf8");
  const actualPlan = baseline.match(/create or replace function public\.ai_media_credit_plan[\s\S]*?\$\$;/i)?.[0];
  assert.ok(actualPlan,"Use the real prior commercial-plan function");
  await db.exec(actualPlan);
  const overdraft=await readFile(path.join(root,"supabase/migrations/20261016150636_inr_agent_automatic_media_credit_overdraft.sql"),"utf8");
  const prepare=overdraft.match(/create or replace function public\.ai_media_credit_prepare\([\s\S]*?\$\$;/i)?.[0];
  assert.ok(prepare,"Use the actual current native period reconciliation function");
  await db.exec(prepare);
  return db;
}

test("account credit cap overrides preserve legacy plans and separate Premium access from Standard media allowance",async t=>{
  const db=await fixture();
  try{
    const one=async(sql,args=[]) => (await db.query(sql,args)).rows[0];
    const dm=randomUUID(),other=randomUUID(),custom=randomUUID();
    await db.query("insert into ai_media_account_limits(account_id,image_monthly_limit_override,video_monthly_limit_override) values($1,25,56),($2,100,1000)",[dm,custom]);
    const before=[];
    for(const account of [dm,other,custom]) for(const edition of ["basic","standard","premium","founder"]){
      before.push({account,edition,plan:await one("select * from ai_media_credit_plan($1,$2)",[account,edition])});
    }
    await db.exec(await readFile(migrationPath,"utf8"));
    await t.test("NULL defaults preserve all existing account/plan combinations",async()=>{
      for(const row of before) assert.deepEqual(await one("select * from ai_media_credit_plan($1,$2)",[row.account,row.edition]),row.plan);
      assert.deepEqual(await one("select * from ai_media_credit_plan($1,'premium')",[other]),{base_limit:2530,rollover_cap:5850,studio_enabled:true});
    });
    await t.test("the exact Standard 735/month and 2170 cap survive Premium functional rights",async()=>{
      await db.query("update ai_media_account_limits set credit_rollover_cap_override=2170,video_max_duration_seconds_override=30 where account_id=$1",[dm]);
      assert.deepEqual(await one("select * from ai_media_credit_plan($1,'premium')",[dm]),{base_limit:735,rollover_cap:2170,studio_enabled:true});
      assert.deepEqual(await one("select * from ai_media_credit_plan($1,'standard')",[dm]),{base_limit:735,rollover_cap:2170,studio_enabled:true});
      assert.deepEqual(await one("select * from ai_media_credit_plan($1,'premium')",[other]),{base_limit:2530,rollover_cap:5850,studio_enabled:true});
    });
    await t.test("a configured cap cannot lower an effective month's base allowance",async()=>{
      for(const value of [0,734]){
        await db.query("update ai_media_account_limits set credit_rollover_cap_override=$2 where account_id=$1",[dm,value]);
        assert.deepEqual(await one("select * from ai_media_credit_plan($1,'premium')",[dm]),{base_limit:735,rollover_cap:735,studio_enabled:true});
      }
      await db.query("update ai_media_account_limits set credit_rollover_cap_override=2170 where account_id=$1",[dm]);
    });
    await t.test("invalid negative or excessive configuration is rejected",async()=>{
      for(const value of [-1,2000001]) await assert.rejects(db.query("update ai_media_account_limits set credit_rollover_cap_override=$2 where account_id=$1",[dm,value]),{code:"23514"});
    });
    await t.test("reading the new plan does not alter current usage, allocation, debt or purchased grants",async()=>{
      await db.query("insert into ai_media_credit_wallets values($1)",[dm]);
      await db.query("insert into ai_media_credit_periods values($1,date_trunc('month',timezone('UTC',now()))::date,2170,735,2170,27,0,0)",[dm]);
      await db.query("insert into ai_media_video_credit_grants values($1,200,7,3)",[dm]);
      const periodBefore=await one("select * from ai_media_credit_periods where account_id=$1",[dm]);
      const purchaseBefore=await one("select * from ai_media_video_credit_grants where account_id=$1",[dm]);
      await one("select * from ai_media_credit_plan($1,'premium')",[dm]);
      await one("select ai_media_credit_prepare($1,$1,'premium')",[dm]);
      assert.deepEqual(await one("select * from ai_media_credit_periods where account_id=$1",[dm]),periodBefore);
      assert.deepEqual(await one("select * from ai_media_video_credit_grants where account_id=$1",[dm]),purchaseBefore);
      assert.equal((await one("select count(*)::integer count from ai_media_credit_ledger where account_id=$1",[dm])).count,0);
    });
    await t.test("the real next-period reconciliation recharges only 735 and remains idempotent",async()=>{
      const renewing=randomUUID();
      await db.query("insert into ai_media_account_limits(account_id,image_monthly_limit_override,video_monthly_limit_override,credit_rollover_cap_override) values($1,25,56,2170)",[renewing]);
      await db.query("insert into ai_media_credit_wallets values($1)",[renewing]);
      await db.query("insert into ai_media_credit_periods values($1,(date_trunc('month',timezone('UTC',now()))-interval '1 month')::date,735,735,2170,27,13,0)",[renewing]);
      await one("select ai_media_credit_prepare($1,$1,'premium')",[renewing]);
      const period=await one("select * from ai_media_credit_periods where account_id=$1 order by period_start desc limit 1",[renewing]);
      assert.equal(period.allocated_limit,1430);assert.equal(period.base_limit,735);assert.equal(period.rollover_cap,2170);
      await one("select ai_media_credit_prepare($1,$1,'premium')",[renewing]);
      assert.deepEqual(await one("select * from ai_media_credit_periods where account_id=$1 order by period_start desc limit 1",[renewing]),period);
      assert.equal((await one("select count(*)::integer count from ai_media_credit_ledger where account_id=$1",[renewing])).count,1);
    });
    await t.test("the existing private configuration grants and RLS are unchanged",async()=>{
      assert.equal((await one("select relrowsecurity from pg_class where oid='public.ai_media_account_limits'::regclass")).relrowsecurity,true);
      for(const role of ["anon","authenticated"]){
        assert.equal((await one("select has_table_privilege($1,'public.ai_media_account_limits','UPDATE') allowed",[role])).allowed,false);
        await db.exec(`set role ${role}`);
        try{await assert.rejects(db.query("update ai_media_account_limits set credit_rollover_cap_override=2000000 where account_id=$1",[dm]),{code:"42501"});}
        finally{await db.exec("reset role");}
      }
    });
    await t.test("unknown plan rejection remains strict",async()=>{
      await assert.rejects(db.query("select * from ai_media_credit_plan($1,'unknown')",[dm]),/AI_MEDIA_INVALID_EDITION/);
    });
  }finally{await db.close();}
});
