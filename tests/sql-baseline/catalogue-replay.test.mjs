import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { readFile } from "node:fs/promises";
import { newIsolatedDatabase, readBaseline, restoreCatalogue, captureLocalCatalogue, seedReferenceCatalogues, validateCatalogueFunctions, BASELINE_URL } from "../../scripts/sql-baseline/replay.mjs";
import { compareCatalogues } from "../../scripts/sql-baseline/compare.mjs";
import { APPLIED_PAYLOAD_FILE, APPLIED_PAYLOAD_SHA256, FORWARD_MIGRATIONS_URL, assertPinnedBlob, verifyHistoryPins } from "../../scripts/sql-baseline/history.mjs";
import { administrator, asRole, seedSyntheticTenants, SYNTHETIC as F } from "./helpers/local-fixture.mjs";
import { pg17Runtime } from "../../scripts/sql-baseline/pg17-runtime.mjs";

let db, expected, actual, comparison;
before(async () => {
  expected = await readBaseline();
  db = newIsolatedDatabase(process.env.INRCY_SQL_BASELINE_PG17_PACKAGE ? await pg17Runtime(process.env.INRCY_SQL_BASELINE_PG17_PACKAGE) : undefined);
  await restoreCatalogue(db, expected);
  actual = await captureLocalCatalogue(db);
  comparison = compareCatalogues(expected, actual, { local: true });
  await seedReferenceCatalogues(db); await seedSyntheticTenants(db, expected);
});
after(async () => { if (db) await db.close(); });

test("the captured application/Auth/Storage SQL objects reproduce exactly; extension gaps remain visible", () => {
  assert.deepEqual(comparison.differences.filter(item => item.section !== "extensions"), []);
  assert.equal(comparison.equivalent, false, "A local replay must not be presented as the full Supabase platform");
  assert.ok(comparison.differences.some(item => item.identity.includes("pg_net")));
  for (const section of ["relations", "columns", "functions", "policies", "triggers", "constraints", "indexes", "memberships", "default_privileges"]) assert.equal(comparison.sections[section].equivalent, true, section);
});
test("all public tables retain their actual RLS flags and all private routine security attributes", async () => {
  const publicTables = actual.relations.filter(item => item.schema === "public" && item.kind === "r");
  assert.equal(publicTables.length, 108); assert.ok(publicTables.every(item => item.rls));
  const privateFunction = actual.functions.find(item => item.schema === "inrcy_auth_private" && item.name === "password_link_status");
  assert.equal(privateFunction.security_definer, true);
  assert.ok(privateFunction.configuration.includes('search_path=""'));
  assert.ok(privateFunction.acl.every(grant => ["postgres", "service_role"].includes(grant.grantee)));
});
test("native function-definition validation reports the existing missing-table routine without replacing it", async () => {
  const report = await validateCatalogueFunctions(db, expected);
  assert.equal(report.checked, 269); assert.equal(report.validated, 268);
  assert.deepEqual(report.findings.map(item => [item.schema, item.name, item.code]), [["public", "cleanup_old_stats_snapshots", "42P01"]]);
  assert.match(report.findings[0].message, /public\.stats_snapshots/);
  assert.equal(report.unsupportedBodiesReplacedByStubs, 0);
  assert.equal(compareCatalogues(expected, await captureLocalCatalogue(db), { local: true }).differences.filter(item => item.section !== "extensions").length, 0);
});
test("effective client roles and the database-owner role keep their production attributes", async () => {
  const roles = (await db.query("select rolname,rolsuper,rolbypassrls from pg_roles where rolname in('anon','authenticated','service_role','postgres') order by rolname")).rows;
  assert.deepEqual(roles, [
    { rolname: "anon", rolsuper: false, rolbypassrls: false }, { rolname: "authenticated", rolsuper: false, rolbypassrls: false },
    { rolname: "postgres", rolsuper: false, rolbypassrls: true }, { rolname: "service_role", rolsuper: false, rolbypassrls: true },
  ]);
});
test("synthetic JWT claims reach the real auth.uid helper through the authenticator role", async () => {
  await asRole(db, "authenticated", F.userA, async () => {
    const row = (await db.query("select current_user,session_user,auth.uid() as user_id,auth.role() as jwt_role")).rows[0];
    assert.deepEqual(row, { current_user: "authenticated", session_user: "authenticator", user_id: F.userA, jwt_role: "authenticated" });
  });
});
test("RLS hides the other establishment's contacts in both directions", async () => {
  for (const [user, contact] of [[F.userA, F.contactA], [F.userB, F.contactB]]) await asRole(db, "authenticated", user, async () => {
    assert.deepEqual((await db.query("select id from public.crm_contacts order by id")).rows, [{ id: contact }]);
    assert.equal((await db.query("select * from public.inrcy_accounts")).rows.length, 1);
  });
});
test("user-editable metadata claiming admin rights cannot bypass account membership", async () => {
  await asRole(db, "authenticated", F.userA, async () => {
    assert.deepEqual((await db.query("select id from public.crm_contacts order by id")).rows, [{ id: F.contactA }]);
  }, { user_metadata: { role: "admin", is_admin: true }, app_metadata: {} });
});
test("a contact cannot be reassigned to an inaccessible account through UPDATE", async () => {
  await asRole(db, "authenticated", F.userA, async () => {
    await assert.rejects(db.query("update public.crm_contacts set user_id=$1 where id=$2", [F.accountB, F.contactA]), { code: "42501" });
    assert.equal((await db.query("select user_id from public.crm_contacts where id=$1", [F.contactA])).rows[0].user_id, F.accountA);
  });
});
test("anonymous access yields no contact rows and never gains access to the private Auth preflight", async () => {
  await asRole(db, "anon", null, async () => {
    assert.equal((await db.query("select id from public.crm_contacts")).rows.length, 0);
    await assert.rejects(db.query("select public.inrcy_password_link_status($1,'invite',$2)", [F.tokenHash, "synthetic-a@example.invalid"]), { code: "42501" });
  });
});
test("the service role retains its intentional RLS bypass and service-only preflight access", async () => {
  await asRole(db, "service_role", null, async () => {
    assert.equal((await db.query("select id from public.crm_contacts")).rows.length, 2);
    const result = (await db.query("select public.inrcy_password_link_status($1,'invite',$2) as result", [F.tokenHash, "synthetic-a@example.invalid"])).rows[0].result;
    assert.equal(result.valid, true);
  });
});
test("authenticated users cannot call the service-only Auth preflight", async () => {
  await asRole(db, "authenticated", F.userA, async () => {
    await assert.rejects(db.query("select public.inrcy_password_link_status($1,'invite',$2)", [F.tokenHash, "synthetic-a@example.invalid"]), { code: "42501" });
  });
});
test("the captured one-hour Auth SQL limit holds at the exact boundary in the real Auth table shape", async () => {
  await db.exec("BEGIN;");
  try {
    for (const seconds of [0, 3599, 3600, 3601]) {
      await administrator(db);
      await db.query("update auth.users set confirmation_sent_at=now()-make_interval(secs=>$1) where id=$2", [seconds, F.userA]);
      const value = await asRole(db, "service_role", null, async () => (await db.query("select public.inrcy_password_link_status($1,'invite',$2) as result", [F.tokenHash, "synthetic-a@example.invalid"])).rows[0].result);
      assert.equal(value.valid, seconds < 3600, String(seconds));
    }
  } finally { await administrator(db); await db.exec("ROLLBACK;"); }
});
test("shared plans and credit-pack catalogues are restored from explicit non-customer projections", async () => {
  const references = JSON.parse(await readFile(new URL("reference-catalogues.json", BASELINE_URL), "utf8"));
  assert.equal(references.ai_media_plan_limits.length, 4); assert.equal(references.business_dna_analysis_plan_limits.length, 5);
  for (const table of ["ai_media_image_credit_packs", "ai_media_video_credit_packs"]) {
    assert.ok(references[table].length > 0);
    assert.equal((await db.query(`select count(*)::int as count from public.${table}`)).rows[0].count, references[table].length);
  }
  const standard = (await db.query("select * from public.ai_media_credit_plan($1,'standard')", [F.accountA])).rows[0];
  assert.deepEqual(standard, { base_limit: 735, rollover_cap: 2170, studio_enabled: true });
  const basic = (await db.query("select * from public.ai_media_credit_plan($1,'basic')", [F.accountA])).rows[0];
  assert.equal(basic.base_limit, 50, "Preserve the current native Basic credit allowance separately from its zero monthly image/video quotas");
});
test("removing RLS in disposable memory causes both a real leak and a detected catalogue drift", async () => {
  await db.exec("BEGIN; ALTER TABLE public.crm_contacts DISABLE ROW LEVEL SECURITY;");
  try {
    const count = await asRole(db, "authenticated", F.userA, async () => (await db.query("select id from public.crm_contacts")).rows.length);
    assert.equal(count, 2, "The negative control must actually reveal the forbidden other account");
    const drift = compareCatalogues(expected, await captureLocalCatalogue(db), { local: true });
    assert.ok(drift.differences.some(item => item.section === "relations" && item.identity === "public/crm_contacts" && item.fields.includes("rls")));
  } finally { await administrator(db); await db.exec("ROLLBACK;"); }
});
test("an accidental public RPC grant is detected even if all function bodies are unchanged", async () => {
  await db.exec("BEGIN; GRANT EXECUTE ON FUNCTION public.inrcy_password_link_status(text,text,text) TO authenticated;");
  try {
    const drift = compareCatalogues(expected, await captureLocalCatalogue(db), { local: true });
    assert.ok(drift.differences.some(item => item.section === "functions" && item.identity.includes("inrcy_password_link_status") && item.fields.includes("acl")));
  } finally { await db.exec("ROLLBACK;"); }
});
test("a changed account-access function body is detected and its RLS bypass is demonstrated locally", async () => {
  await db.exec("BEGIN; CREATE OR REPLACE FUNCTION public.inrcy_can_access_account(p_account_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS 'select true';");
  try {
    const count = await asRole(db, "authenticated", F.userA, async () => (await db.query("select id from public.crm_contacts")).rows.length);
    assert.equal(count, 2);
    const drift = compareCatalogues(expected, await captureLocalCatalogue(db), { local: true });
    assert.ok(drift.differences.some(item => item.section === "functions" && item.identity.includes("inrcy_can_access_account") && item.fields.includes("source_md5")));
  } finally { await administrator(db); await db.exec("ROLLBACK;"); }
});
test("all metadata returns to the captured state after the disposable negative controls", async () => {
  assert.deepEqual(compareCatalogues(expected, await captureLocalCatalogue(db), { local: true }).differences.filter(item => item.section !== "extensions"), []);
});
test("historical migration Git blobs and the applied raw payload remain immutable across operating systems", async () => {
  const history = await verifyHistoryPins(fileURLToPath(new URL("../../", import.meta.url)));
  const forward = JSON.parse(await readFile(FORWARD_MIGRATIONS_URL, "utf8"));
  assert.equal(history.pinnedHistoricalFiles, 83);
  assert.deepEqual(history.pendingForwardFiles, forward.files.map(pin => pin.name));
  assert.deepEqual(history.reviewedForwardFiles, forward.files);
  assert.equal(history.forwardMigrationsReplayed, false);
  assert.equal(history.appliedPayloadSha256, APPLIED_PAYLOAD_SHA256);
  const pins = JSON.parse(await readFile(new URL("history-pins.json", BASELINE_URL), "utf8"));
  const pin = pins.files.find(item => item.name === APPLIED_PAYLOAD_FILE);
  const bytes = Buffer.from(await readFile(new URL("../../supabase/migrations/" + APPLIED_PAYLOAD_FILE, import.meta.url)));
  bytes[bytes.length - 1] ^= 1;
  assert.throws(() => assertPinnedBlob(APPLIED_PAYLOAD_FILE, bytes, pin), /Historical Git blob changed/);
});
