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
      create schema storage;
      create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    `);
    await db.exec(readFileSync(new URL("../../supabase/migrations/20261222170403_epidemic_music.sql", import.meta.url), "utf8"));
    assert.deepEqual((await db.query("select id, public, allowed_mime_types from storage.buckets")).rows,
      [{ id: "epidemic-project-audio", public: false, allowed_mime_types: ["audio/mpeg"] }]);
    const account = "10000000-0000-4000-8000-000000000001";
    await db.query("insert into auth.users values ($1)", [account]);
    const tables = ["epidemic_music_assets", "epidemic_music_exports", "epidemic_music_licenses"];
    for (const role of ["anon", "authenticated"]) {
      await db.exec("set role " + role);
      for (const table of tables) await assert.rejects(db.exec("select * from " + table), /permission denied/);
      await db.exec("reset role");
    }
    await db.exec("set role service_role");
    const consent = () => db.query("insert into epidemic_music_licenses(account_id,actor_id,license_version,license_url) values ($1,$1,'v1','https://example.test/')", [account]);
    const reserve = () => db.query("insert into epidemic_music_assets(account_id,project_id,track_id,license_version,name,attribution) values ($1,'studio:project','es-41','v1','A','artist')", [account]);
    const enqueue = () => db.query("insert into epidemic_music_exports(account_id,platform,export_id,track_ids) values ($1,'INSTAGRAM','clip',array['es-41'])", [account]);
    for (const insert of [consent, reserve, enqueue]) {
      await insert();
      await assert.rejects(insert(), /duplicate key/);
    }
    assert.equal((await db.query("select 1 from epidemic_music_assets where expires_at = created_at + interval '7 days'")).rows.length, 1);
    await db.exec("reset role; delete from auth.users");
    assert.equal((await db.query("select 1 from epidemic_music_licenses")).rows.length, 0);
  } finally { await db.close(); }
});
