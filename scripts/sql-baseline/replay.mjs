import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { uuid_ossp } from "@electric-sql/pglite/contrib/uuid_ossp";
import { pg_stat_statements } from "@electric-sql/pglite/contrib/pg_stat_statements";
import { CATALOGUE_SECTIONS, catalogueQuery } from "./catalogue-query.mjs";
import { assertCatalogueIntegrity, assertReferenceIntegrity } from "./integrity.mjs";

export const BASELINE_URL = new URL("../../supabase/baselines/2026-12-06/", import.meta.url);
export const LOCAL_HARNESS_ROLE = "inrcy_baseline_local_admin";
export const CAPTURED_BOOTSTRAP_ROLE = "supabase_admin";
export const AVAILABLE_LOCAL_EXTENSIONS = ["pgcrypto", "pg_trgm", "uuid-ossp", "pg_stat_statements", "plpgsql"];
const identifier = value => '"' + String(value).replaceAll('"', '""') + '"';
const literal = value => "'" + String(value).replaceAll("'", "''") + "'";
const qualified = item => identifier(item.schema) + "." + identifier(item.name);
const relation = item => identifier(item.schema) + "." + identifier(item.relation);
const role = value => value === "PUBLIC" ? "PUBLIC" : identifier(value);
const privileged = new Set(["SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE", "REFERENCES", "TRIGGER", "MAINTAIN", "USAGE", "CREATE", "EXECUTE"]);
const terminated = sql => sql.trimEnd().endsWith(";") ? sql : sql + ";";
const isolatedDatabases = new WeakSet();
const localExtensions = new WeakMap();

export async function readBaseline() {
  const snapshot = Object.fromEntries(await Promise.all(CATALOGUE_SECTIONS.map(async section => [section,
    JSON.parse(await readFile(new URL("catalogue/" + section + ".json", BASELINE_URL), "utf8"))])));
  assertCatalogueIntegrity(snapshot, JSON.parse(await readFile(new URL("manifest.json", BASELINE_URL), "utf8")));
  return snapshot;
}
export const REFERENCE_COLUMNS = {
  ai_media_plan_limits: ["edition", "image_monthly_limit", "video_monthly_limit", "studio_enabled", "video_max_duration_seconds"],
  business_dna_analysis_plan_limits: ["edition", "monthly_limit"],
  ai_media_image_credit_packs: ["pack_key", "images", "amount_ht_cents", "currency", "active"],
  ai_media_video_credit_packs: ["pack_key", "seconds", "amount_ht_cents", "currency", "active"],
};
export async function seedReferenceCatalogues(db) {
  assert.ok(isolatedDatabases.has(db), "Reference data is only inserted into the isolated in-memory database");
  const references = JSON.parse(await readFile(new URL("reference-catalogues.json", BASELINE_URL), "utf8"));
  assertReferenceIntegrity(references, JSON.parse(await readFile(new URL("manifest.json", BASELINE_URL), "utf8")));
  assert.deepEqual(Object.keys(references).sort(), Object.keys(REFERENCE_COLUMNS).sort());
  for (const [table, columns] of Object.entries(REFERENCE_COLUMNS)) {
    for (const row of references[table]) {
      assert.deepEqual(Object.keys(row).sort(), [...columns].sort());
      if (columns.includes("edition")) assert.match(row.edition, /^[a-z][a-z0-9_]{0,40}$/);
      if (columns.includes("pack_key")) assert.match(row.pack_key, /^[a-z0-9_-]{1,80}$/i);
      if (columns.includes("currency")) assert.match(row.currency, /^[a-z]{3}$/i);
      for (const column of columns.filter(name => !["edition", "studio_enabled", "pack_key", "currency", "active"].includes(name))) assert.ok(Number.isInteger(row[column]) && row[column] >= 0);
      if (columns.includes("studio_enabled")) assert.equal(typeof row.studio_enabled, "boolean");
      if (columns.includes("active")) assert.equal(typeof row.active, "boolean");
      await db.query(`INSERT INTO public.${identifier(table)} (${columns.map(identifier).join(",")}) VALUES (${columns.map((_, index) => "$" + (index + 1)).join(",")})`, columns.map(column => row[column]));
    }
  }
  return { tables: Object.keys(references), rows: Object.values(references).reduce((sum, rows) => sum + rows.length, 0), clientRowsImported: 0, productionTimestampsImported: false };
}
export function newIsolatedDatabase(runtime = { PGlite, pgcrypto, pg_trgm, uuid_ossp, pg_stat_statements }) {
  // No connection string, external transport, persisted database path or
  // hosted-project parameter is accepted. This engine has no network server.
  const extensions = Object.fromEntries(["pgcrypto", "pg_trgm", "uuid_ossp", "pg_stat_statements"].filter(name => runtime[name]).map(name => [name, runtime[name]]));
  const db = new runtime.PGlite({ extensions });
  isolatedDatabases.add(db);
  localExtensions.set(db, [...Object.keys(extensions).map(name => name === "uuid_ossp" ? "uuid-ossp" : name), "plpgsql"]);
  return db;
}

function roleAttributes(item) {
  return [["superuser", "SUPERUSER"], ["inherit", "INHERIT"], ["create_role", "CREATEROLE"], ["create_db", "CREATEDB"],
    ["login", "LOGIN"], ["replication", "REPLICATION"], ["bypass_rls", "BYPASSRLS"]]
    .map(([key, keyword]) => (item[key] ? "" : "NO") + keyword).join(" ") + " CONNECTION LIMIT " + Number(item.connection_limit);
}
function aclStatements(targetKind, target, records, allRoles, columnName) {
  const statements = ["RESET ROLE;"];
  for (const name of ["PUBLIC", ...allRoles]) statements.push(`REVOKE ALL${columnName ? " (" + identifier(columnName) + ")" : ""} ON ${targetKind} ${target} FROM ${role(name)};`);
  // Owner grants precede grants made by recipients of grant options. Repeated
  // grantors are preserved via SET ROLE, rather than silently attributed to the
  // local superuser. Any impossible dependency fails the replay.
  const ordered = [...records].sort((a, b) => Number(b.grantable) - Number(a.grantable));
  for (const grant of ordered) {
    assert.ok(privileged.has(grant.privilege), "Unsupported captured privilege");
    statements.push(`SET ROLE ${identifier(grant.grantor)}; GRANT ${grant.privilege}${columnName ? " (" + identifier(columnName) + ")" : ""} ON ${targetKind} ${target} TO ${role(grant.grantee)}${grant.grantable ? " WITH GRANT OPTION" : ""}; RESET ROLE;`);
  }
  return statements;
}
const tableOptions = item => (item.options ?? []).map(option => {
  assert.match(option, /^[a-z_.]+=[a-z0-9_.-]+$/i, "Unsupported relation option");
  return option;
});

export async function restoreCatalogue(db, snapshot, { onPhase } = {}) {
  assert.ok(isolatedDatabases.has(db), "Reconstruction accepts only a registered in-memory local engine");
  assert.deepEqual(snapshot.unsupported, [], "Unsupported catalogue objects must never be silently skipped");
  assert.ok(snapshot.functions.every(item => item.definition && !item.blocked_secret_pattern), "All captured function bodies must be available and screened");
  const phases = [];
  const run = async (name, statements) => {
    const started = Date.now();
    try { if (statements.length) await db.exec(statements.join("\n")); }
    catch (error) { throw new Error(`Isolated baseline phase ${name} failed: ${error.message}`, { cause: error }); }
    const phase = { name, statements: statements.length, elapsedMs: Date.now() - started };
    phases.push(phase); onPhase?.(phase);
  };
  await run("local-administrator-and-roles", [
    `CREATE ROLE ${identifier(LOCAL_HARNESS_ROLE)} SUPERUSER; SET SESSION AUTHORIZATION ${identifier(LOCAL_HARNESS_ROLE)};`,
    // PostgreSQL forbids demoting its bootstrap role. Preserve that engine role
    // under its captured production name, then create the application's postgres
    // role with the actual NOSUPERUSER/BYPASSRLS attributes from production.
    `ALTER ROLE postgres RENAME TO ${identifier(CAPTURED_BOOTSTRAP_ROLE)};`,
    ...snapshot.roles.map(item => `${item.name === CAPTURED_BOOTSTRAP_ROLE ? "ALTER" : "CREATE"} ROLE ${identifier(item.name)} ${roleAttributes(item)};`),
    "ALTER DATABASE postgres OWNER TO postgres;",
    "SET check_function_bodies = off; SET search_path = pg_catalog;",
  ]);
  await run("schemas-and-real-local-extensions", [
    "CREATE SCHEMA IF NOT EXISTS extensions;",
    ...snapshot.schemas.map(item => `CREATE SCHEMA IF NOT EXISTS ${identifier(item.name)}; ALTER SCHEMA ${identifier(item.name)} OWNER TO ${identifier(item.owner)};`),
    ...snapshot.extensions.filter(item => localExtensions.get(db).includes(item.name) && item.name !== "plpgsql")
      .map(item => `CREATE EXTENSION ${identifier(item.name)} WITH SCHEMA ${identifier(item.schema)};`),
  ]);
  await run("enums", snapshot.enums.map(item => `CREATE TYPE ${qualified(item)} AS ENUM (${item.labels.map(literal).join(",")}); ALTER TYPE ${qualified(item)} OWNER TO ${identifier(item.owner)};`));
  await run("unowned-sequences", snapshot.sequences.filter(item => item.owned_dependency !== "i").map(item => `CREATE SEQUENCE ${qualified(item)} AS ${item.type} START WITH ${item.start} INCREMENT BY ${item.increment} MINVALUE ${item.min} MAXVALUE ${item.max} CACHE ${item.cache} ${item.cycle ? "CYCLE" : "NO CYCLE"}; ALTER SEQUENCE ${qualified(item)} OWNER TO ${identifier(item.owner)};`));
  await run("tables", snapshot.relations.filter(item => item.kind === "r").map(item => {
    const columns = snapshot.columns.filter(column => column.schema === item.schema && column.relation === item.name).map(column => {
      const generated = column.generated ? ` GENERATED ALWAYS AS (${column.default_expression}) STORED` : column.identity ? ` GENERATED ${column.identity === "a" ? "ALWAYS" : "BY DEFAULT"} AS IDENTITY${column.owned_sequence ? " (SEQUENCE NAME " + column.owned_sequence + ")" : ""}` : "";
      return identifier(column.name) + " " + column.type + (column.collation ? " COLLATE " + column.collation : "") + generated + (column.not_null ? " NOT NULL" : "");
    });
    return `CREATE ${item.persistence === "u" ? "UNLOGGED " : ""}TABLE ${qualified(item)} (${columns.join(",\n")}); ALTER TABLE ${qualified(item)} OWNER TO ${identifier(item.owner)};`;
  }));
  await run("functions-exact-bodies", snapshot.functions.map(item => terminated(item.definition) + `\nALTER ${item.kind === "p" ? "PROCEDURE" : "FUNCTION"} ${qualified(item)}(${item.identity_arguments}) OWNER TO ${identifier(item.owner)};`));
  await run("column-defaults", snapshot.columns.filter(item => !item.generated && !item.identity && item.default_expression !== null)
    .map(item => `ALTER TABLE ${relation(item)} ALTER COLUMN ${identifier(item.name)} SET DEFAULT ${item.default_expression};`));
  await run("sequence-parameters-and-ownership", snapshot.sequences.map(item => `ALTER SEQUENCE ${qualified(item)} START WITH ${item.start} INCREMENT BY ${item.increment} MINVALUE ${item.min} MAXVALUE ${item.max} CACHE ${item.cache} ${item.cycle ? "CYCLE" : "NO CYCLE"};` +
    (item.owned_dependency === "a" ? ` ALTER SEQUENCE ${qualified(item)} OWNED BY ${identifier(item.table_schema)}.${identifier(item.table_name)}.${identifier(item.column_name)};` : "")));
  for (const foreignKeys of [false, true]) await run(foreignKeys ? "foreign-keys" : "checks-and-keys", snapshot.constraints.filter(item => item.kind !== "n" && (item.kind === "f") === foreignKeys)
    .map(item => `ALTER TABLE ${relation(item)} ADD CONSTRAINT ${identifier(item.name)} ${item.definition};`));
  await run("indexes", snapshot.indexes.filter(item => !item.constraint_name).map(item => {
    assert.ok(item.valid && item.ready, "Invalid or not-ready indexes require a separate fidelity implementation");
    return terminated(item.definition);
  }));
  await run("constraint-index-names", snapshot.indexes.filter(item => item.constraint_name && item.name !== item.constraint_name)
    .map(item => `ALTER INDEX ${identifier(item.schema)}.${identifier(item.constraint_name)} RENAME TO ${identifier(item.name)};`));
  await run("views", snapshot.views.map(item => {
    assert.equal(item.kind, "v");
    const captured = snapshot.relations.find(relation => relation.schema === item.schema && relation.name === item.name);
    return `CREATE VIEW ${qualified(item)}${tableOptions(captured).length ? " WITH (" + tableOptions(captured).join(",") + ")" : ""} AS ${terminated(item.definition)} ALTER VIEW ${qualified(item)} OWNER TO ${identifier(captured.owner)};`;
  }));
  await run("table-properties", snapshot.relations.filter(item => item.kind === "r").flatMap(item => {
    const statements = [];
    if (item.rls) statements.push(`ALTER TABLE ${qualified(item)} ENABLE ROW LEVEL SECURITY;`);
    if (item.force_rls) statements.push(`ALTER TABLE ${qualified(item)} FORCE ROW LEVEL SECURITY;`);
    if (tableOptions(item).length) statements.push(`ALTER TABLE ${qualified(item)} SET (${tableOptions(item).join(",")});`);
    if (["f", "n"].includes(item.replica_identity)) statements.push(`ALTER TABLE ${qualified(item)} REPLICA IDENTITY ${item.replica_identity === "f" ? "FULL" : "NOTHING"};`);
    return statements;
  }));
  await run("index-properties", snapshot.indexes.flatMap(item => [
    ...(item.replica_identity ? [`ALTER TABLE ${relation(item)} REPLICA IDENTITY USING INDEX ${identifier(item.name)};`] : []),
    ...(item.clustered ? [`ALTER TABLE ${relation(item)} CLUSTER ON ${identifier(item.name)};`] : []),
  ]));
  const commands = { "*": "ALL", r: "SELECT", a: "INSERT", w: "UPDATE", d: "DELETE" };
  await run("row-security-policies", snapshot.policies.map(item => {
    assert.ok(commands[item.command]);
    return `CREATE POLICY ${identifier(item.name)} ON ${relation(item)} AS ${item.permissive ? "PERMISSIVE" : "RESTRICTIVE"} FOR ${commands[item.command]} TO ${item.roles.map(role).join(",")}${item.using_expression ? " USING (" + item.using_expression + ")" : ""}${item.check_expression ? " WITH CHECK (" + item.check_expression + ")" : ""};`;
  }));
  await run("triggers", snapshot.triggers.map(item => terminated(item.definition) + (item.enabled === "O" ? "" : `\nALTER TABLE ${relation(item)} ${item.enabled === "D" ? "DISABLE" : "ENABLE " + (item.enabled === "A" ? "ALWAYS" : "REPLICA")} TRIGGER ${identifier(item.name)};`)));
  // Restore memberships without changing role names or authorization paths.
  // Production grantor provenance is preserved with the documented GRANTED BY
  // form for role memberships (which differs from object grants).
  await run("role-memberships", snapshot.memberships.map(item => `GRANT ${identifier(item.role)} TO ${identifier(item.member)} WITH ADMIN ${item.admin_option}, INHERIT ${item.inherit_option}, SET ${item.set_option} GRANTED BY ${identifier(item.grantor)};`));
  const allRoles = snapshot.roles.map(item => item.name);
  await run("schema-acls", snapshot.schemas.flatMap(item => aclStatements("SCHEMA", identifier(item.name), item.acl, [...allRoles, "pg_database_owner"])));
  await run("type-acls", snapshot.enums.flatMap(item => aclStatements("TYPE", qualified(item), item.acl, allRoles)));
  await run("relation-acls", snapshot.relations.flatMap(item => aclStatements("TABLE", qualified(item), item.acl, allRoles)));
  await run("sequence-acls", snapshot.sequences.flatMap(item => aclStatements("SEQUENCE", qualified(item), item.acl, allRoles)));
  await run("function-acls", snapshot.functions.flatMap(item => aclStatements(item.kind === "p" ? "PROCEDURE" : "FUNCTION", qualified(item) + "(" + item.identity_arguments + ")", item.acl, allRoles)));
  await run("column-acls", snapshot.columns.filter(item => item.acl.length).flatMap(item => aclStatements("TABLE", relation(item), item.acl, allRoles, item.name)));
  const objectKinds = { r: "TABLES", S: "SEQUENCES", f: "FUNCTIONS", T: "TYPES", n: "SCHEMAS" };
  await run("default-privileges", snapshot.default_privileges.flatMap(item => {
    const kind = objectKinds[item.kind]; assert.ok(kind, "Unsupported default ACL kind");
    const prefix = `ALTER DEFAULT PRIVILEGES FOR ROLE ${identifier(item.owner)}${item.schema ? " IN SCHEMA " + identifier(item.schema) : ""}`;
    return ["RESET ROLE;", ...["PUBLIC", ...allRoles].map(name => `${prefix} REVOKE ALL ON ${kind} FROM ${role(name)};`),
      ...item.acl.map(grant => `SET ROLE ${identifier(grant.grantor)}; ${prefix} GRANT ${grant.privilege} ON ${kind} TO ${role(grant.grantee)}${grant.grantable ? " WITH GRANT OPTION" : ""}; RESET ROLE;`)];
  }));
  await run("finish-local-replay", ["RESET ROLE; SET check_function_bodies = on; SET search_path = public,extensions;"]);
  return { phases, externalProvidersInvoked: false, customerRowsImported: 0 };
}

export async function captureLocalCatalogue(db) {
  assert.ok(isolatedDatabases.has(db));
  const result = {};
  const originalSearchPath = (await db.query("select current_setting('search_path') as value")).rows[0].value;
  await db.query("select set_config('search_path','pg_catalog',false)");
  try {
    // Do not open/roll back a transaction owned by the caller. Negative
    // controls must observe uncommitted drift without undoing that drift.
    for (const section of CATALOGUE_SECTIONS) {
      const responses = await db.exec(catalogueQuery(section, { transaction: false }));
      const response = responses.find(item => item.rows?.[0]?.snapshot !== undefined);
      assert.ok(response, "Catalogue response missing: " + section);
      result[section] = response.rows[0].snapshot;
    }
  } finally { await db.query("select set_config('search_path',$1,false)", [originalSearchPath]); }
  return result;
}

export async function validateCatalogueFunctions(db, snapshot) {
  assert.ok(isolatedDatabases.has(db));
  await db.exec("SET check_function_bodies = on;");
  const findings = [];
  for (const item of snapshot.functions) {
    try { await db.exec(terminated(item.definition)); }
    catch (error) {
      findings.push({ schema: item.schema, name: item.name, identityArguments: item.identity_arguments,
        code: error.code, message: error.message.slice(0, 400) });
    }
  }
  return { checked: snapshot.functions.length, validated: snapshot.functions.length - findings.length,
    findings, liveBodiesChanged: false, unsupportedBodiesReplacedByStubs: 0 };
}
