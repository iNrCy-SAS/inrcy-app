import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isAbsolute, relative, resolve } from "node:path";
import { readBaseline, newIsolatedDatabase, restoreCatalogue, validateCatalogueFunctions, captureLocalCatalogue, seedReferenceCatalogues } from "./replay.mjs";
import { compareCatalogues } from "./compare.mjs";
import { assessLocalFidelity, requireFullPlatform } from "./fidelity.mjs";
import { assertForwardMigrationDeclaration, FORWARD_MIGRATIONS_URL, verifyHistoryPins } from "./history.mjs";
import { pg17Runtime } from "./pg17-runtime.mjs";

export async function verifyLocalBaseline({ packageDirectory } = {}) {
  const repositoryRoot = fileURLToPath(new URL("../../", import.meta.url));
  const history = await verifyHistoryPins(repositoryRoot);
  const expected = await readBaseline();
  const db = newIsolatedDatabase(packageDirectory ? await pg17Runtime(packageDirectory) : undefined);
  try {
    const version = (await db.query("select version() as version")).rows[0].version;
    if (packageDirectory) assert.match(version, /^PostgreSQL 17[.]/, "PG17 runner must report the actual expected major version");
    const replay = await restoreCatalogue(db, expected);
    const bodyValidation = await validateCatalogueFunctions(db, expected);
    const actual = await captureLocalCatalogue(db);
    const comparison = compareCatalogues(expected, actual, { local: true });
    const references = await seedReferenceCatalogues(db);
    const fidelity = assessLocalFidelity({ comparison, version, bodyValidation, history });
    return { checkedAt: new Date().toISOString(), ...fidelity, comparison, replay, history, references };
  } finally { await db.close(); }
}
async function main(args) {
  const repositoryRoot = fileURLToPath(new URL("../../", import.meta.url));
  if (args.includes("--help")) {
    console.log("node scripts/sql-baseline/report.mjs --local [--pg17-package <isolated-package-directory>] [--report <outside-repository.json>] [--require-full]");
    return;
  }
  assert.ok(args.includes("--local"), "Only an explicit isolated --local replay is supported; no database URL or production target is accepted");
  let packageDirectory, reportPath;
  for (let index = 0; index < args.length; index += 1) {
    if (["--local", "--require-full"].includes(args[index])) continue;
    if (args[index] === "--pg17-package") { packageDirectory = args[++index]; assert.ok(packageDirectory); continue; }
    if (args[index] === "--report") { reportPath = resolve(args[++index]); continue; }
    throw new Error("Unknown argument");
  }
  if (reportPath) {
    assert.ok(reportPath.endsWith(".json"));
    const suffix = relative(repositoryRoot, reportPath);
    assert.ok(suffix === ".." || suffix.startsWith("../") || suffix.startsWith("..\\") || isAbsolute(suffix), "Evidence reports must stay outside the source repository");
  }
  const proof = await verifyLocalBaseline({ packageDirectory });
  if (reportPath) await writeFile(reportPath, JSON.stringify(proof, null, 2) + "\n");
  console.log(JSON.stringify({ status: proof.status, capturedSqlCatalogueEquivalent: proof.capturedSqlCatalogueEquivalent,
    engine: proof.engine, extensionGaps: proof.platformGaps.length, acceptedDefinitions: proof.functionDefinitionChecks.validated,
    fullPlatformVerified: proof.fullPlatformVerified, applicationReadyForTraffic: proof.applicationReadyForTraffic,
    historyUnchanged: proof.history.unchanged, report: reportPath }));
  assert.equal(proof.capturedSqlCatalogueEquivalent, true, "Unexpected SQL catalogue drift");
  assertForwardMigrationDeclaration(JSON.parse(await readFile(FORWARD_MIGRATIONS_URL, "utf8")), proof.history.pendingForwardFiles);
  assert.equal(proof.history.forwardMigrationsReplayed, false, "The historical report must not imply it replayed later migrations");
  if (args.includes("--require-full")) requireFullPlatform(proof);
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
}
