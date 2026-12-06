import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import test from 'node:test';

const original = (await readFile(new URL('../../supabase/migrations/20261020115439_password_email_link_preflight.sql', import.meta.url), 'utf8')).replace(/\r?\n/g, '\r\n');
const historicalBytes = await readFile(new URL('../../supabase/migrations/20261205205139_align_password_link_preflight_one_hour.sql', import.meta.url));
const historical = historicalBytes.toString('utf8');
const migration = await readFile(new URL('../../supabase/migrations/20261206183112_restore_password_link_preflight_twenty_four_hours.sql', import.meta.url), 'utf8');
const USER = '00000000-0000-4000-8000-000000000001';
const TOKEN = 'a'.repeat(64);
async function fixture() {
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create table auth.users(id uuid primary key,email text,confirmation_sent_at timestamptz,recovery_sent_at timestamptz,banned_until timestamptz,deleted_at timestamptz);
    create table auth.one_time_tokens(user_id uuid,token_type text,token_hash text,expires_at timestamptz);
    grant usage on schema public to service_role;`);
  await db.exec(original); await db.exec(historical);
  await db.query("insert into auth.users values($1,'synthetic@example.test',now(),now(),null,null)", [USER]);
  await db.query("insert into auth.one_time_tokens values($1,'confirmation_token',$2,now()+interval '24 hours')", [USER, TOKEN]);
  return db;
}
async function status(db, mode = 'invite', token = TOKEN, email = 'synthetic@example.test') {
  return (await db.query('select public.inrcy_password_link_status($1,$2,$3) as status', [token, mode, email])).rows[0].status;
}
async function age(db, mode, seconds, expiry = '24 hours') {
  await db.query('update auth.users set confirmation_sent_at=now()-make_interval(secs=>$1),recovery_sent_at=now()-make_interval(secs=>$1)', [seconds]);
  await db.query('update auth.one_time_tokens set token_type=$1,expires_at=now()+$2::interval', [mode === 'invite' ? 'confirmation_token' : 'recovery_token', expiry]);
}

test('the new forward migration leaves the applied one-hour payload byte-exact and uses LF', () => {
  assert.equal(createHash('sha256').update(historicalBytes).digest('hex'), '8c6b5306d4c1c113c23dc0c78f94852da0679e476dd6fb34671537e827aa60a2');
  assert.ok(!migration.includes('\r'));
  assert.match(migration, /mailer_otp_exp=86400/);
  assert.match(migration, /interval '24 hours'/);
  assert.doesNotMatch(migration, /\b(?:insert into|update auth|delete from|grant |revoke |commit;|create schema)\b/i);
});

test('invite and reset accept one-hour and two-hour links and expire exactly at twenty-four hours', async () => {
  const db = await fixture();
  try {
    await age(db, 'invite', 7200);
    assert.deepEqual(await status(db), { valid: false }, 'the previous one-hour preflight rejects the regression fixture');
    await db.exec(migration);
    for (const mode of ['invite', 'reset']) {
      await db.exec('begin');
      for (const seconds of [0, 3599, 3600, 7200, 86399, 86400, 86401]) {
        await age(db, mode, seconds);
        const result = await status(db, mode);
        assert.equal(result.valid, seconds < 86400, `${mode} at ${seconds}s`);
        if (result.valid) {
          const now = (await db.query('select now() as at')).rows[0].at;
          assert.equal(new Date(result.expires_at).getTime() - new Date(now).getTime(), (86400 - seconds) * 1000);
        }
      }
      await db.exec('rollback');
    }
  } finally { await db.close(); }
});

test('a shorter or already-expired Auth token stays authoritative; a null or long expiry is capped at twenty-four hours', async () => {
  const db = await fixture();
  try {
    await db.exec(migration);
    for (const mode of ['invite', 'reset']) {
      await db.exec('begin');
      const current = (await db.query('select now() as at')).rows[0].at;
      await age(db, mode, 0, '10 minutes');
      assert.equal(new Date((await status(db, mode)).expires_at).getTime() - new Date(current).getTime(), 600_000);
      await age(db, mode, 7200, '-1 hour');
      assert.deepEqual(await status(db, mode), { valid: false }, 'an Auth-expired one-hour token is never revived');
      await age(db, mode, 0, '48 hours');
      assert.equal(new Date((await status(db, mode)).expires_at).getTime() - new Date(current).getTime(), 86_400_000);
      await db.exec('update auth.one_time_tokens set expires_at=null');
      assert.equal(new Date((await status(db, mode)).expires_at).getTime() - new Date(current).getTime(), 86_400_000);
      await age(db, mode, 86400); await db.exec('update auth.one_time_tokens set expires_at=null');
      assert.deepEqual(await status(db, mode), { valid: false });
      await db.exec('rollback');
    }
  } finally { await db.close(); }
});

test('forward replacement is idempotent and preserves function identity, service-only ACL and public wrapper', async () => {
  const db = await fixture();
  try {
    const snapshot = () => db.query("select p.oid,p.proname,p.proowner,p.prosecdef,p.provolatile,p.proconfig,p.proacl::text,case when n.nspname='public' then md5(pg_get_functiondef(p.oid)) end as wrapper_md5 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where (n.nspname='inrcy_auth_private' and p.proname='password_link_status') or(n.nspname='public' and p.proname='inrcy_password_link_status') order by n.nspname");
    const before = (await snapshot()).rows;
    await db.exec(migration); await db.exec(migration);
    assert.deepEqual((await snapshot()).rows, before);
    const hash = (await db.query("select md5(pg_get_functiondef('inrcy_auth_private.password_link_status(text,text,text)'::regprocedure)) as hash")).rows[0].hash;
    assert.equal(hash, 'b3da49b539a6d550d88ab29cfb86b54d');
    for (const role of ['anon', 'authenticated']) {
      await db.exec(`set role ${role}`);
      await assert.rejects(status(db), /permission denied/);
      await assert.rejects(db.query("select inrcy_auth_private.password_link_status($1,'invite',null)", [TOKEN]), /permission denied/);
      await db.exec('reset role');
    }
    await db.exec('set role service_role');
    assert.equal((await status(db)).valid, true);
    await assert.rejects(db.query('select * from auth.one_time_tokens'), /permission denied/);
  } finally { await db.close(); }
});

test('checks consume no token and cannot resurrect used or replaced links or accept the wrong user', async () => {
  const db = await fixture();
  try {
    await db.exec(migration);
    const before = (await db.query('select * from auth.one_time_tokens')).rows;
    for (let n = 0; n < 3; n++) assert.equal((await status(db)).valid, true);
    assert.deepEqual((await db.query('select * from auth.one_time_tokens')).rows, before);
    assert.deepEqual(await status(db, 'invite', TOKEN, 'other@example.test'), { valid: false });
    assert.deepEqual(await status(db, 'unsupported'), { valid: false });
    assert.deepEqual(await status(db, 'invite', 'short'), { valid: false });
    await db.exec("update auth.users set banned_until=now()+interval '1 day'");
    assert.deepEqual(await status(db), { valid: false });
    await db.exec('update auth.users set banned_until=null,deleted_at=now()');
    assert.deepEqual(await status(db), { valid: false });
    await db.exec('update auth.users set deleted_at=null');
    await db.query('update auth.one_time_tokens set token_hash=$1', ['b'.repeat(64)]);
    assert.deepEqual(await status(db), { valid: false });
    await db.exec('delete from auth.one_time_tokens');
    assert.deepEqual(await status(db), { valid: false });
  } finally { await db.close(); }
});

test('unexpected definition or ACL drift aborts before any forward replacement', async () => {
  const db = await fixture();
  try {
    await db.exec("begin; alter function inrcy_auth_private.password_link_status(text,text,text) set statement_timeout='2s'");
    await assert.rejects(db.exec(migration), /INRCY_PASSWORD_LINK_PREFLIGHT_DEFINITION_DRIFT/); await db.exec('rollback');
    await db.exec('begin; grant execute on function inrcy_auth_private.password_link_status(text,text,text) to authenticated');
    await assert.rejects(db.exec(migration), /INRCY_PASSWORD_LINK_PREFLIGHT_PRIVILEGE_DRIFT/); await db.exec('rollback');
    await db.exec('create role unexpected_reader; begin; grant execute on function public.inrcy_password_link_status(text,text,text) to unexpected_reader');
    await assert.rejects(db.exec(migration), /INRCY_PASSWORD_LINK_PREFLIGHT_PRIVILEGE_DRIFT/); await db.exec('rollback');
    await db.exec(migration);
  } finally { await db.close(); }
});
