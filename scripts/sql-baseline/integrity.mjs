import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { CATALOGUE_SECTIONS } from "./catalogue-query.mjs";

const digest = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export function assertCatalogueIntegrity(snapshot, manifest) {
  assert.deepEqual(Object.keys(snapshot).sort(), [...CATALOGUE_SECTIONS].sort(), "Unknown or missing catalogue section");
  assert.deepEqual(Object.keys(manifest.catalogueSections).sort(), [...CATALOGUE_SECTIONS].sort(), "Manifest section coverage changed");
  for (const section of CATALOGUE_SECTIONS) {
    assert.ok(Array.isArray(snapshot[section]), "Catalogue section must be an array: " + section);
    const pin = manifest.catalogueSections[section];
    assert.equal(snapshot[section].length, pin.objects, "Stale catalogue count: " + section);
    assert.equal(digest(snapshot[section]), pin.canonicalJsonSha256, "Stale catalogue fingerprint: " + section);
  }
}
export function assertReferenceIntegrity(references, manifest) {
  assert.deepEqual(Object.keys(references).sort(), Object.keys(manifest.referenceCatalogues.tables).sort(), "Reference catalogue coverage changed");
  let rows = 0;
  for (const [table, values] of Object.entries(references)) {
    assert.ok(Array.isArray(values), "Reference rows must be an array");
    assert.equal(values.length, manifest.referenceCatalogues.tables[table].rows, "Stale reference row count: " + table);
    rows += values.length;
  }
  assert.equal(rows, manifest.referenceCatalogues.rows, "Stale reference total");
  assert.equal(digest(references), manifest.referenceCatalogues.canonicalJsonSha256, "Stale reference fingerprint");
}
