import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

const read = (file: string) => readFileSync(new URL("../../" + file, import.meta.url), "utf8");
const original = read("supabase/migrations/20260911213822_business_dna_automatic_analysis.sql");
const migration = read("supabase/migrations/20261228130537_business_dna_schedule_invoker_facade.sql");
const signature = "upsert_business_dna_analysis_schedule(uuid,boolean,smallint,time without time zone,text)";
const actor = "00000000-0000-4000-8000-000000000001";
const account = "00000000-0000-4000-8000-000000000002";
const other = "00000000-0000-4000-8000-000000000003";

async function setup(db: PGlite) {
  const functions = JSON.parse(read("supabase/baselines/2026-12-06/catalogue/functions.json")) as
    { schema: string; name: string; definition: string }[];
  const membershipCheck = functions.find(fn => fn.schema === "public" && fn.name === "inrcy_can_access_account");
  assert.ok(membershipCheck);
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema private;
    grant usage on schema private to authenticated, service_role;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$
      select current_setting('request.jwt.claim.sub', true)::uuid
    $$;
    create table public.inrcy_accounts(id uuid primary key);
    create table public.inrcy_account_members(account_id uuid, auth_user_id uuid);
    insert into public.inrcy_accounts values ('${account}'), ('${other}');
    insert into public.inrcy_account_members values ('${account}', '${actor}');
    grant usage on schema auth to authenticated, service_role;
    grant select on public.inrcy_account_members to authenticated, service_role;
    ${membershipCheck.definition};
    create table public.business_dna_analysis_plan_limits(
      edition text primary key, monthly_limit integer, updated_at timestamptz);
    create function public.inrcy_touch_updated_at() returns trigger language plpgsql as $$
      begin new.updated_at := now(); return new; end;
    $$;
    alter default privileges in schema public grant execute on functions to anon, authenticated;
  `);
  await db.exec(original);
  await db.exec(`set request.jwt.claim.sub = '${actor}'`);
}

function save(db: PGlite, id: string, enabled = true, day = 8, schema = "public") {
  return db.query<{ account_id: string; enabled: boolean; day_of_month: number; next_run_at: Date | null }>(`
    select * from ${schema}.upsert_business_dna_analysis_schedule(
      p_account_id => $1::uuid, p_enabled => $2::boolean, p_day_of_month => $3::smallint,
      p_run_time => '07:45'::time, p_timezone => 'Europe/Paris'
    )`, [id, enabled, day]);
}

test("the public schedule RPC preserves account access, the monthly record and an active cron lease", async () => {
  const db = new PGlite();
  try {
    await setup(db);
    const snapshot = async () => (await db.query(`select oid, proowner, prosrc
      from pg_proc where oid = 'public.${signature}'::regprocedure`)).rows[0];
    const implementation = await snapshot();
    await db.exec(`set role authenticated`);
    await save(db, account);
    await db.exec(`reset role;
      update public.business_dna_analysis_schedules
      set lock_token = gen_random_uuid(), last_run_period = next_period_start - interval '1 month',
          retry_at = now() + interval '1 hour', attempt_count = 2 where account_id = '${account}';
      insert into public.business_dna_analysis_schedules(account_id) values ('${other}');`);
    const lease = async () => (await db.query(`select lock_token, last_run_period, next_period_start, next_run_at, retry_at, attempt_count
      from public.business_dna_analysis_schedules where account_id = $1`, [account])).rows[0];
    const before = await lease();
    await db.exec(migration);
    await db.exec(migration);
    assert.deepEqual((await db.query(`select oid, proowner, prosrc from pg_proc
      where oid = 'private.${signature}'::regprocedure`)).rows[0], implementation);
    const { rows } = await db.query(`
      select n.nspname, p.prosecdef, p.proretset, p.provolatile,
             has_function_privilege('anon', p.oid, 'execute') as anon,
             has_function_privilege('authenticated', p.oid, 'execute') as member,
             has_function_privilege('service_role', p.oid, 'execute') as service
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where p.proname = 'upsert_business_dna_analysis_schedule' order by n.nspname`);
    assert.deepEqual(rows, ["private", "public"].map(nspname => ({
      nspname, prosecdef: nspname === "private", proretset: true, provolatile: "v",
      anon: false, member: true, service: true,
    })));
    await db.exec("set role anon");
    await assert.rejects(save(db, account), /permission denied/);
    await db.exec("set role authenticated");
    const updated = await save(db, account, true, 10);
    assert.equal(updated.rows.length, 1);
    assert.equal(updated.rows[0].day_of_month, 10);
    assert.deepEqual(await lease(), before);
    assert.deepEqual((await db.query("select account_id from public.business_dna_analysis_schedules")).rows, [{account_id: account}]);
    await assert.rejects(save(db, other), /BUSINESS_DNA_ACCOUNT_ACCESS_DENIED/);
    await assert.rejects(save(db, other, true, 10, "private"), /BUSINESS_DNA_ACCOUNT_ACCESS_DENIED/);
    await assert.rejects(save(db, account, true, 29), /BUSINESS_DNA_INVALID_SCHEDULE_DAY/);
    await assert.rejects(db.exec("update public.business_dna_analysis_schedules set lock_token = null"), /permission denied/);
    await assert.rejects(db.exec("select * from public.claim_due_business_dna_automatic_analysis()"), /permission denied/);
    await db.exec("reset role; update public.business_dna_analysis_schedules set lock_token = null; set role authenticated");
    const disabled = await save(db, account, false);
    assert.equal(disabled.rows[0].enabled, false);
    assert.equal(disabled.rows[0].next_run_at, null);
    assert.ok((await save(db, account)).rows[0].next_run_at);
  } finally { await db.close(); }
});

test("a conflicting or changed implementation aborts the transaction before altering the RPC", async () => {
  const db = new PGlite();
  try {
    await setup(db);
    await db.exec(`create function private.${signature} returns void language sql as $$ select null::void $$`);
    await assert.rejects(db.exec(migration), /conflicting public analysis schedule function/);
    await db.exec(`rollback; drop function private.${signature}; alter function public.${signature} security invoker`);
    await assert.rejects(db.exec(migration), /Unexpected analysis schedule implementation/);
    await db.exec("rollback");
    const result = await db.query<{ moved: string | null }>(`select to_regprocedure('private.${signature}') as moved`);
    assert.equal(result.rows[0].moved, null);
  } finally { await db.close(); }
});
