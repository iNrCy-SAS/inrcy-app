import assert from "node:assert/strict";
import { lstat, readFile, realpath } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const PINNED_PG17_PACKAGE_VERSION = "0.4.6";
export async function pg17Runtime(packageDirectory) {
  assert.ok(packageDirectory, "Explicit isolated PG17 package directory required");
  const directory = resolve(packageDirectory), info = await lstat(directory);
  assert.ok(info.isDirectory() && !info.isSymbolicLink(), "PG17 runner must be a physical package directory");
  const normalize = value => value.replaceAll("\\", "/").toLowerCase();
  assert.equal(normalize(await realpath(directory)), normalize(directory));
  const pkg = JSON.parse(await readFile(join(directory, "package.json"), "utf8"));
  assert.equal(pkg.name, "@electric-sql/pglite"); assert.equal(pkg.version, PINNED_PG17_PACKAGE_VERSION);
  const load = path => import(pathToFileURL(join(directory, "dist", path)).href);
  return { ...(await load("index.js")), ...(await load("contrib/pgcrypto.js")), ...(await load("contrib/pg_trgm.js")), ...(await load("contrib/uuid_ossp.js")) };
}
