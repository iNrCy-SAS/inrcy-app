import { createHash } from "node:crypto";
import { LOCAL_HARNESS_ROLE } from "./replay.mjs";

const hash = value => createHash("sha256").update(value === undefined ? "missing" : JSON.stringify(value)).digest("hex");
function stable(value, property) {
  if (Array.isArray(value)) {
    const values = value.map(item => stable(item));
    return ["acl", "roles", "configuration", "options"].includes(property)
      ? values.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))) : values;
  }
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key], key)]));
  return value;
}
function identity(section, row) {
  if (section === "memberships") return row.role + "/" + row.member + "/" + row.grantor;
  if (section === "default_privileges") return row.owner + "/" + (row.schema ?? "*") + "/" + row.kind;
  return [row.schema, row.relation, row.name, section === "functions" ? "(" + row.identity_arguments + ")" : undefined].filter(value => value !== undefined).join("/");
}
export function canonicalRows(section, rows, { local = false } = {}) {
  return rows.filter(row => !(local && section === "roles" && row.name === LOCAL_HARNESS_ROLE))
    .map(row => {
      // Exact rendered definitions and source-body hashes are both preserved.
      // A server-version formatting difference is reported explicitly rather
      // than silently discarded alongside a real routine-attribute change.
      const attributes = { ...row };
      return { id: identity(section, row), value: stable(attributes) };
    }).sort((a, b) => a.id.localeCompare(b.id));
}
export function compareCatalogues(expected, actual, options = {}) {
  const differences = [], sections = {};
  for (const section of Object.keys(expected)) {
    const left = canonicalRows(section, expected[section]), right = canonicalRows(section, actual[section] ?? [], options);
    for (const [side, rows] of [["expected", left], ["actual", right]]) {
      const counts = new Map();
      for (const row of rows) counts.set(row.id, (counts.get(row.id) ?? 0) + 1);
      for (const [id, count] of counts) if (count > 1) differences.push({ section, identity: id, kind: "duplicate", side, count });
    }
    const expectedRows = new Map(left.map(row => [row.id, row.value])), actualRows = new Map(right.map(row => [row.id, row.value]));
    for (const id of new Set([...expectedRows.keys(), ...actualRows.keys()])) {
      const before = expectedRows.get(id), after = actualRows.get(id);
      if (hash(before) === hash(after)) continue;
      differences.push({ section, identity: id, kind: before === undefined ? "unexpected" : after === undefined ? "missing" : "changed",
        fields: before && after ? [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(key => hash(before[key]) !== hash(after[key])) : [],
        expectedSha256: before === undefined ? null : hash(before), actualSha256: after === undefined ? null : hash(after) });
    }
    sections[section] = { expectedObjects: left.length, actualObjects: right.length, expectedSha256: hash(left), actualSha256: hash(right), equivalent: hash(left) === hash(right) };
  }
  return { equivalent: differences.length === 0 && Object.values(sections).every(section => section.equivalent), differences, sections };
}
