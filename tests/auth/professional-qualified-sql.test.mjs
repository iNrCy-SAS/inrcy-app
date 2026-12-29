import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const migration = await readFile(new URL("../../supabase/migrations/20261229132128_meta_professional_qualified.sql", import.meta.url), "utf8");

test("qualification uses fresh voluntary activity, matching consent, service-only access and one durable event", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role;
      create table public.profiles(user_id uuid primary key, role text);
      create table public.business_profiles(user_id uuid primary key, sector text);
      create table public.signup_attributions(
        user_id uuid primary key, form_source text, marketing_consent boolean,
        meta_consent_source text, meta_consent_recorded_at timestamptz,
        meta_match_expires_at timestamptz, meta_client_user_agent text
      );
      create table public.loyalty_ledger(
        user_id uuid, action_key text, source_id text, meta jsonb, amount integer, created_at timestamptz
      );
      create table public.meta_conversion_events(
        user_id uuid not null, event_name text not null, event_id text unique, source text,
        occurred_at timestamptz, next_attempt_at timestamptz,
        unique(user_id,event_name), constraint meta_conversion_events_name_check
        check(event_name in ('Lead','CompleteRegistration','Subscribe'))
      );
      grant select on all tables in schema public to service_role;
      grant insert on public.meta_conversion_events to service_role;
      create function public.fixture(n int) returns uuid language sql immutable as
      $$ select ('00000000-0000-0000-0000-' || lpad(n::text,12,'0'))::uuid $$;
      insert into public.profiles select fixture(n), 'user' from generate_series(1,28) n;
      insert into public.business_profiles select user_id, '[[SECTOR:autre]] Ébéniste' from profiles;
      insert into public.signup_attributions select user_id, 'wordpress-elementor', true, 'complianz_marketing',
        now()-interval '2 hours', now()+interval '1 day', 'synthetic' from profiles;
      insert into public.meta_conversion_events (user_id,event_name,event_id)
        select fixture(1), name, name from unnest(array['Lead','CompleteRegistration','Subscribe']) name;
      insert into public.loyalty_ledger values(fixture(2), 'activity_complete','once','{"origin":"activity"}',1,now()-interval '1 hour');
    `);
    await db.exec(migration);
    const installed = await db.query("select pg_get_functiondef('public.enqueue_meta_professional_qualifications()'::regprocedure) as definition");
    assert.match(installed.rows[0].definition, /l\.created_at >= '[^']+'::timestamptz/);
    assert.doesNotMatch(installed.rows[0].definition, /current_setting|qualification_since/);
    for (const role of ["anon", "authenticated"]) {
      const result = await db.query("select has_function_privilege($1, 'public.enqueue_meta_professional_qualifications()', 'execute') allowed", [role]);
      assert.equal(result.rows[0].allowed, false);
    }
    await db.exec(`
      insert into public.loyalty_ledger
        select user_id,'activity_complete','once','{"origin":"activity"}',1,now()
        from public.profiles where user_id not in (fixture(2),fixture(3));
      update signup_attributions set marketing_consent=false where user_id=fixture(4);
      update signup_attributions set meta_consent_recorded_at=null where user_id=fixture(5);
      update signup_attributions set meta_consent_recorded_at=now()+interval '2 days' where user_id=fixture(6);
      update signup_attributions set meta_match_expires_at=now() where user_id=fixture(7);
      update signup_attributions set meta_consent_source='unknown' where user_id=fixture(8);
      update signup_attributions set meta_client_user_agent='  ' where user_id=fixture(9);
      update signup_attributions set form_source='wordpress-basique' where user_id=fixture(10);
      update business_profiles set sector='[[SECTOR:autre]]   ' where user_id=fixture(11);
      update business_profiles set sector='[[SECTOR:autre]] 1234' where user_id=fixture(12);
      update business_profiles set sector='[[SECTOR:autre]] Particulier' where user_id=fixture(13);
      update profiles set role='admin' where user_id=fixture(14);
      update loyalty_ledger set meta='{}' where user_id=fixture(15);
      update loyalty_ledger set action_key='other' where user_id=fixture(16);
      update loyalty_ledger set created_at=now()+interval '1 hour' where user_id=fixture(17);
      set role service_role;
    `);
    const scan = async () => (await db.query("select public.enqueue_meta_professional_qualifications() n")).rows[0].n;
    assert.equal(await scan(), 10);
    assert.equal(await scan(), 2);
    assert.equal(await scan(), 0);
    const result = await db.query(`
      select e.user_id::text as uid, e.event_id, e.source, e.occurred_at=l.created_at as correct_time
      from meta_conversion_events e join loyalty_ledger l using (user_id)
      where e.event_name='ProfessionalQualified' order by e.user_id
    `);
    assert.equal(result.rows.length, 12);
    assert.equal(result.rows[0].uid, "00000000-0000-0000-0000-000000000001");
    assert.equal(result.rows[1].uid, "00000000-0000-0000-0000-000000000018");
    for (const row of result.rows) {
      assert.equal(row.event_id, "inrcy-professional-qualified-" + row.uid);
      assert.equal(row.source, "activity_complete");
      assert.equal(row.correct_time, true);
    }
    assert.equal((await db.query("select count(*)::int as n from meta_conversion_events")).rows[0].n, 15);
  } finally {
    await db.close();
  }
});
