import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

test("source storage is private, licenses actor-specific and exports and project sources deduplicated", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
      create schema auth;
      create table auth.users(id uuid primary key);
      create role supabase_storage_admin;
      create schema storage authorization supabase_storage_admin;
      create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
      create table storage.objects(bucket_id text references storage.buckets(id), name text, primary key (bucket_id, name));
      alter table storage.buckets enable row level security;
      alter table storage.objects enable row level security;
      grant usage on schema storage to anon, authenticated, service_role;
      grant select, insert, update, delete on storage.buckets, storage.objects to anon, authenticated, service_role;
      -- Existing grants are deliberately broad. Private audio must remain isolated.
      create policy broad_buckets on storage.buckets for all to anon, authenticated using (true) with check (true);
      create policy broad_objects on storage.objects for all to anon, authenticated using (true) with check (true);
      alter table storage.buckets owner to supabase_storage_admin;
      alter table storage.objects owner to supabase_storage_admin;
    `);
    await db.exec(readFileSync(new URL("../../supabase/migrations/20261222194253_epidemic_music.sql", import.meta.url), "utf8"));
    assert.deepEqual((await db.query("select id, public, allowed_mime_types from storage.buckets")).rows,
      [{ id: "epidemic-project-audio", public: false, allowed_mime_types: ["audio/mpeg"] }]);
    const account = "10000000-0000-4000-8000-000000000001";
    await db.query("insert into auth.users values ($1)", [account]);
    await db.exec(`
      set role service_role;
      insert into storage.buckets (id, name, public) values ('other', 'other', false);
      insert into storage.objects (bucket_id, name) values ('epidemic-project-audio', 'source.mp3'), ('other', 'allowed.mp3');
      reset role;
    `);
    const tables = ["epidemic_music_assets", "epidemic_music_exports", "epidemic_music_licenses", "epidemic_music_receipts"];
    for (const role of ["anon", "authenticated"]) {
      await db.exec("set role " + role);
      for (const table of tables) await assert.rejects(db.exec("select * from " + table), /permission denied/);
      assert.deepEqual((await db.query("select id from storage.buckets")).rows, [{ id: "other" }]);
      assert.deepEqual((await db.query("select name from storage.objects")).rows, [{ name: "allowed.mp3" }]);
      assert.deepEqual((await db.query("update storage.buckets set public=true where id='epidemic-project-audio' returning id")).rows, []);
      assert.deepEqual((await db.query("delete from storage.objects where name='source.mp3' returning name")).rows, []);
      assert.deepEqual((await db.query("update storage.objects set bucket_id='other' where name='source.mp3' returning name")).rows, []);
      await assert.rejects(db.exec("insert into storage.objects values ('epidemic-project-audio','other.mp3')"), /row-level security/);
      await assert.rejects(db.exec("update storage.objects set bucket_id='epidemic-project-audio' where name='allowed.mp3'"), /row-level security/);
      await db.exec("insert into storage.objects values ('other','extra.mp3')");
      assert.deepEqual((await db.query("delete from storage.objects where name='extra.mp3' returning name")).rows, [{ name: "extra.mp3" }]);
      await db.exec("reset role");
    }
    await db.exec("set role service_role");
    assert.deepEqual((await db.query("select public from storage.buckets where id='epidemic-project-audio'")).rows, [{ public: false }]);
    assert.deepEqual((await db.query("select name from storage.objects where bucket_id='epidemic-project-audio'")).rows, [{ name: "source.mp3" }]);
    assert.deepEqual((await db.query("delete from storage.objects where bucket_id='epidemic-project-audio' returning name")).rows, [{ name: "source.mp3" }]);
    const consent = () => db.query("insert into epidemic_music_licenses(account_id,actor_id,license_version,license_url) values ($1,$1,'v1','https://example.test/')", [account]);
    const reserve = () => db.query("insert into epidemic_music_assets(account_id,project_id,track_id,license_version,name,attribution) values ($1,'studio:project','es-41','v1','A','artist')", [account]);
    const enqueue = () => db.query("insert into epidemic_music_exports(account_id,platform,export_id,track_ids) values ($1,'INSTAGRAM','clip',array['es-41'])", [account]);
    for (const insert of [consent, reserve, enqueue]) {
      await insert();
      await assert.rejects(insert(), /duplicate key/);
    }
    assert.equal((await db.query("select 1 from epidemic_music_assets where expires_at = created_at + interval '7 days'")).rows.length, 1);
    await assert.rejects(db.exec("delete from epidemic_music_receipts"), /permission denied/);
    await db.exec("reset role; delete from auth.users");
    assert.equal((await db.query("select 1 from epidemic_music_licenses")).rows.length, 0);
    assert.deepEqual((await db.query("select length(actor_ref) as len, license_version, account_ref <> actor_ref as separate from epidemic_music_receipts")).rows,
      [{ len: 64, license_version: "v1", separate: true }]);
  } finally { await db.close(); }
});
