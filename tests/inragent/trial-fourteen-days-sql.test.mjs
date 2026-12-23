import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const { PGlite } = await import(process.env.PGLITE_MODULE ?? "@electric-sql/pglite");

test("trial gates honor existing dates and default to fourteen days in UTC only without an end", async () => {
  const db = new PGlite();
  const id = "10000000-0000-4000-8000-000000000001";
  try {
    await db.exec(`
      create schema private;
      create table public.inrcy_account_members(account_id uuid, auth_user_id uuid, role text);
      create table public.inrcy_account_subscriptions(account_id uuid, auth_user_id uuid, plan text, status text, start_date date);
      create table public.subscriptions(user_id uuid, status text, plan text, trial_end_at timestamptz, start_date date);
      create table public.accounting_access_grants(account_id uuid);
      create function public.inrcy_can_access_account(uuid) returns boolean language sql as 'select true';
      insert into public.inrcy_account_members values ('${id}', '${id}', 'owner');
      insert into public.subscriptions values ('${id}', 'trialing', 'Standard', null, (now() at time zone 'UTC')::date - 13);
      insert into public.accounting_access_grants values ('${id}');
      set time zone 'America/Los_Angeles';
    `);
    const migration = readFileSync("supabase/migrations/20261223153000_new_account_trial_fourteen_days.sql", "utf8");
    await db.exec(migration);
    const check = async (publish, accounting) => {
      const { rows } = await db.query(`
        select can_publish_without_validation as publish, private.can_use_accounting('${id}') as accounting
        from public.inrcy_inr_agent_publication_plan_rights('${id}')
      `);
      assert.deepEqual(rows, [{ publish, accounting }]);
    };
    await check(true, true);
    await db.exec("update subscriptions set start_date = start_date - 1");
    await check(false, false);
    await db.exec("update subscriptions set trial_end_at = now() + interval '7 days'");
    await check(true, true);
    await db.exec("delete from accounting_access_grants");
    await check(true, false);
    await db.exec("update subscriptions set start_date = current_date, trial_end_at = now() - interval '1 minute'");
    await check(false, false);
    await db.exec(`insert into inrcy_account_subscriptions values ('${id}', '${id}', 'Standard', 'trialing', (now() at time zone 'UTC')::date - 13)`);
    await check(true, false);
    await db.exec("update inrcy_account_subscriptions set start_date = start_date - 1");
    await check(false, false);
    await db.exec("update inrcy_account_subscriptions set status = 'active'");
    await check(true, false);
    await db.exec("update inrcy_account_members set role = 'member'");
    await check(false, false);

    // Freeze only the clock in this disposable database and cross both DST transitions.
    await db.exec(migration.replaceAll("now()", "current_setting('test.clock')::timestamptz"));
    await db.exec(`
      update inrcy_account_members set role = 'owner';
      insert into accounting_access_grants values ('${id}');
      update subscriptions set trial_end_at = null;
    `);
    for (const [start, end] of [["2027-03-07", "2027-03-21"], ["2027-10-31", "2027-11-14"]]) {
      await db.exec(`update subscriptions set start_date = date '${start}'`);
      await db.exec(`update inrcy_account_subscriptions set start_date = date '${start}', status = 'trialing'`);
      for (const delta of [-1, 0]) {
        const clock = new Date(Date.parse(end) + delta).toISOString();
        await db.exec(`set test.clock = '${clock}'`);
        await check(delta < 0, false);
      }
      await db.exec("delete from inrcy_account_subscriptions");
      await check(false, false);
      await db.exec(`set test.clock = '${new Date(Date.parse(end) - 1).toISOString()}'`);
      await check(true, true);
      await db.exec(`insert into inrcy_account_subscriptions (account_id, auth_user_id, plan) values ('${id}', '${id}', 'Standard')`);
    }
  } finally {
    await db.close();
  }
});
