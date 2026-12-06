import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { BASELINE_URL, readBaseline, REFERENCE_COLUMNS } from "../../scripts/sql-baseline/replay.mjs";
import { CATALOGUE_SECTIONS, catalogueQuery } from "../../scripts/sql-baseline/catalogue-query.mjs";
import { assertCatalogueIntegrity, assertReferenceIntegrity } from "../../scripts/sql-baseline/integrity.mjs";

const digest = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
test("delivered catalogue sections and reference projections match their reviewed semantic pins", async () => {
  const manifest = JSON.parse(await readFile(new URL("manifest.json", BASELINE_URL), "utf8"));
  const snapshot = await readBaseline();
  assert.deepEqual(Object.keys(manifest.catalogueSections).sort(), [...CATALOGUE_SECTIONS].sort());
  for (const section of CATALOGUE_SECTIONS) {
    assert.equal(snapshot[section].length, manifest.catalogueSections[section].objects, section);
    assert.equal(digest(snapshot[section]), manifest.catalogueSections[section].canonicalJsonSha256, section);
  }
  const references = JSON.parse(await readFile(new URL("reference-catalogues.json", BASELINE_URL), "utf8"));
  assert.equal(digest(references), manifest.referenceCatalogues.canonicalJsonSha256);
  assert.deepEqual(Object.keys(references).sort(), Object.keys(REFERENCE_COLUMNS).sort());
  for (const [table, rows] of Object.entries(references)) for (const row of rows) assert.deepEqual(Object.keys(row).sort(), [...REFERENCE_COLUMNS[table]].sort());
});
test("all hosted collector queries use an explicit read-only transaction and catalogue sources", () => {
  for (const section of CATALOGUE_SECTIONS) {
    const sql = catalogueQuery(section);
    assert.match(sql, /^begin read only;/); assert.match(sql, /rollback;$/);
    assert.doesNotMatch(sql, /\b(?:insert\s+into|update\s+public[.]|delete\s+from|copy\s|pg_read_file|pg_ls_dir|lo_import)\b/i);
    assert.doesNotMatch(sql, /\bfrom\s+(?:auth[.]users|storage[.]objects|cron[.]job|vault[.](?:secrets|decrypted_secrets))\b/i);
    assert.doesNotMatch(sql, /rolpassword|passwd/i);
  }
});
test("heuristic scanning finds no recognized credential values in any delivered catalogue or reference section", async () => {
  const corpus = JSON.stringify({ ...(await readBaseline()), references: JSON.parse(await readFile(new URL("reference-catalogues.json", BASELINE_URL), "utf8")) });
  assert.doesNotMatch(corpus, /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|(?:sb_secret_|sk_live_|sk_test_|sk_proj_|sntrys_|github_pat_)[A-Za-z0-9_-]{16,}|Bearer\s+[A-Za-z0-9._-]{16,}|https?:\/\/[^\s/@:]+:[^\s/@]+@/i);
});
test("a changed policy with a stale manifest is refused before it can become its own replay oracle", async () => {
  const snapshot = await readBaseline();
  const manifest = JSON.parse(await readFile(new URL("manifest.json", BASELINE_URL), "utf8"));
  snapshot.policies[0].using_expression = "true";
  assert.throws(() => assertCatalogueIntegrity(snapshot, manifest), /Stale catalogue fingerprint: policies/);
});
test("changed reference limits with a stale manifest are refused before reference inserts", async () => {
  const references = JSON.parse(await readFile(new URL("reference-catalogues.json", BASELINE_URL), "utf8"));
  const manifest = JSON.parse(await readFile(new URL("manifest.json", BASELINE_URL), "utf8"));
  references.ai_media_plan_limits[0].image_monthly_limit += 1;
  assert.throws(() => assertReferenceIntegrity(references, manifest), /Stale reference fingerprint/);
});
