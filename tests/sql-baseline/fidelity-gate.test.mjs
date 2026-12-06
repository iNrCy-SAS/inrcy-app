import assert from "node:assert/strict";
import test from "node:test";
import { assessLocalFidelity, requireFullPlatform } from "../../scripts/sql-baseline/fidelity.mjs";

function proof({ sqlMismatch = false } = {}) {
  return assessLocalFidelity({
    comparison: { sections: { functions: { equivalent: !sqlMismatch, expectedObjects: 269, actualObjects: sqlMismatch ? 268 : 269 }, extensions: { equivalent: false } }, differences: [{ section: "extensions", identity: "extensions/pg_net", kind: "missing" }, ...(sqlMismatch ? [{ section: "functions", kind: "missing" }] : [])] },
    version: "PostgreSQL 17.5 on wasm32", history: { unchanged: true, pendingForwardFiles: [] },
    bodyValidation: { checked: 269, validated: 268, findings: [{ name: "cleanup_old_stats_snapshots", code: "42P01" }] },
  });
}
test("SQL object equivalence never turns a partial local platform into a full restore", () => {
  const local = proof();
  assert.equal(local.capturedSqlCatalogueEquivalent, true);
  assert.equal(local.fullPlatformVerified, false); assert.equal(local.applicationReadyForTraffic, false);
  assert.equal(local.engine.majorVersion, 17); assert.equal(local.engine.exactServerVersion, false);
  assert.throws(() => requireFullPlatform(local), /Full platform verification is pending/);
});
test("a matching count or known extension gap cannot hide a missing SQL routine", () => {
  const local = proof({ sqlMismatch: true });
  assert.equal(local.capturedSqlCatalogueEquivalent, false); assert.equal(local.status, "catalogue-drift");
  assert.equal(local.expectedAndActualObjectCountsAgree, false);
  assert.throws(() => requireFullPlatform(local));
});
test("body-definition acceptance remains separate from execution and integration coverage", () => {
  const local = proof();
  assert.equal(local.functionDefinitionChecks.findings.length, 1);
  assert.deepEqual(local.externalServicesStarted, []);
  assert.ok(local.outstandingVerification.some(item => item.includes("runtime branch")));
});
