import assert from "node:assert/strict";
import test from "node:test";
import { compareCatalogues } from "../../scripts/sql-baseline/compare.mjs";

const routine = { schema: "public", name: "synthetic", identity_arguments: "p_id uuid", definition: "create function synthetic(p_id uuid) returns integer language sql as 'select 1'", source_md5: "fixture", acl: [] };
test("duplicate actual identities fail closed even when their last values match", () => {
  const result = compareCatalogues({ functions: [routine] }, { functions: [routine, structuredClone(routine)] });
  assert.equal(result.equivalent, false);
  assert.equal(result.sections.functions.equivalent, false);
  assert.ok(result.differences.some(item => item.kind === "duplicate" && item.side === "actual" && item.count === 2));
});
test("duplicate captured identities also invalidate a baseline", () => {
  const result = compareCatalogues({ functions: [routine, routine] }, { functions: [routine, routine] });
  assert.equal(result.equivalent, false);
  assert.ok(result.differences.some(item => item.kind === "duplicate" && item.side === "expected"));
});
test("multiple legitimate membership grantors remain separate catalogue entries", () => {
  const rows = ["owner_a", "owner_b"].map(grantor => ({ role: "readers", member: "synthetic_user", grantor, admin_option: false, inherit_option: true, set_option: true }));
  assert.equal(compareCatalogues({ memberships: rows }, { memberships: structuredClone(rows) }).equivalent, true);
  const missing = compareCatalogues({ memberships: rows }, { memberships: [rows[1]] });
  assert.equal(missing.equivalent, false);
  assert.ok(missing.differences.some(item => item.kind === "missing" && item.identity.endsWith("/owner_a")));
});
test("routine header changes are detected even when the source-body hash stays unchanged", () => {
  const changed = { ...routine, definition: routine.definition + " support synthetic_optimizer" };
  const result = compareCatalogues({ functions: [routine] }, { functions: [changed] });
  assert.equal(result.equivalent, false);
  assert.deepEqual(result.differences[0].fields, ["definition"]);
});
