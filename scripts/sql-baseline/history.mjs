import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { BASELINE_URL } from "./replay.mjs";

export const APPLIED_PAYLOAD_SHA256 = "8c6b5306d4c1c113c23dc0c78f94852da0679e476dd6fb34671537e827aa60a2";
export const APPLIED_PAYLOAD_FILE = "20261205205139_align_password_link_preflight_one_hour.sql";
export const FORWARD_MIGRATIONS_URL = new URL("./forward-migrations.json", import.meta.url);
export const digest = bytes => createHash("sha256").update(bytes).digest("hex");
export function assertPinnedBlob(name, bytes, pin) {
  assert.equal(digest(bytes), pin.gitBlobSha256, "Historical Git blob changed: " + name);
  if (name === APPLIED_PAYLOAD_FILE) assert.equal(digest(bytes), APPLIED_PAYLOAD_SHA256, "Applied byte-exact payload changed");
}
export function assertForwardMigrationDeclaration(declaration, pendingForwardFiles) {
  assert.equal(declaration.version, 1, "Unknown forward migration declaration format");
  assert.equal(declaration.baselineAppliedPayloadSha256, APPLIED_PAYLOAD_SHA256, "Forward declaration belongs to a different baseline");
  assert.ok(Array.isArray(declaration.files), "Missing forward migration declarations");
  const declaredNames = declaration.files.map(pin => {
    assert.match(pin.name, /^\d{14}_[a-z0-9_]+[.]sql$/, "Invalid declared forward migration name");
    assert.ok(pin.name.slice(0, 14) > APPLIED_PAYLOAD_FILE.slice(0, 14), "A forward declaration cannot alter historical migrations");
    assert.match(pin.sha256, /^[a-f0-9]{64}$/, "Missing exact forward migration fingerprint");
    return pin.name;
  });
  assert.equal(new Set(declaredNames).size, declaredNames.length, "Duplicate forward migration declaration");
  assert.deepEqual([...pendingForwardFiles].sort(), [...declaredNames].sort(), "Forward migrations need an exact separate review declaration");
}
export function assertReviewedGitAttributes(bytes, historicalSha256, declaration, { allowHistorical = false } = {}) {
  // Git's text checkout may use CRLF on Windows. The reviewed Git blob is LF.
  const canonical = Buffer.from(bytes.toString("utf8").replaceAll("\r\n", "\n"));
  assert.ok(!canonical.includes(13), "Unexpected bare CR in Git attributes");
  if (allowHistorical && digest(canonical) === historicalSha256) return;
  const extension = Buffer.from(declaration.gitAttributesAppend.join("\n") + "\n");
  assert.ok(canonical.length >= extension.length && canonical.subarray(-extension.length).equals(extension), "Only the exact reviewed forward Git attributes extension is permitted");
  assert.equal(digest(canonical.subarray(0, -extension.length)), historicalSha256, "Historical Git attributes changed");
  assert.deepEqual(declaration.gitAttributesAppend, [
    "# Keep the new forward migration and its guarded function definition stable.",
    ...declaration.files.map(pin => "supabase/migrations/" + pin.name + " text eol=lf"),
    "ops/sites-static-host/private/*.php text eol=lf",
    "# The frozen Site Web renderer files are checked against byte-exact release hashes.",
    "lib/sites/siteStaticRendererV1.ts text eol=lf",
    "lib/sites/siteStaticStylesV1.ts text eol=lf",
  ], "Forward attributes must only pin the declared migrations, private host PHP and frozen renderer files to LF");
}
export async function verifyHistoryPins(repositoryRoot) {
  const manifest = JSON.parse(await readFile(new URL("history-pins.json", BASELINE_URL), "utf8"));
  const forward = JSON.parse(await readFile(FORWARD_MIGRATIONS_URL, "utf8"));
  const gitBytes = path => execFileSync("git", ["show", "HEAD:" + path], { cwd: repositoryRoot, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  assert.equal(manifest.immutablePayload.gitBlobSha256, APPLIED_PAYLOAD_SHA256);
  for (const pin of manifest.files) assertPinnedBlob(pin.name, gitBytes("supabase/migrations/" + pin.name), pin);
  const paths = manifest.files.map(pin => "supabase/migrations/" + pin.name);
  execFileSync("git", ["diff", "--exit-code", "HEAD", "--", ...paths], { cwd: repositoryRoot, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  assertReviewedGitAttributes(gitBytes(".gitattributes"), manifest.gitAttributesGitBlobSha256, forward, { allowHistorical: true });
  assertReviewedGitAttributes(await readFile(join(repositoryRoot, ".gitattributes")), manifest.gitAttributesGitBlobSha256, forward);
  const appliedBytes = await readFile(join(repositoryRoot, "supabase/migrations", APPLIED_PAYLOAD_FILE));
  assert.equal(digest(appliedBytes), APPLIED_PAYLOAD_SHA256, "Working copy must retain the byte-exact applied payload on every OS");
  const current = (await readdir(join(repositoryRoot, "supabase/migrations"))).filter(name => name.endsWith(".sql"));
  const pinned = new Set(manifest.files.map(pin => pin.name));
  const pendingForwardFiles = current.filter(name => !pinned.has(name)).sort();
  assertForwardMigrationDeclaration(forward, pendingForwardFiles);
  for (const pin of forward.files) {
    const path = "supabase/migrations/" + pin.name;
    assert.equal(digest(await readFile(join(repositoryRoot, path))), pin.sha256, "Reviewed forward migration changed: " + pin.name);
    const inHead = execFileSync("git", ["ls-tree", "--name-only", "HEAD", "--", path], { cwd: repositoryRoot, windowsHide: true, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
    if (inHead) assert.equal(digest(gitBytes(path)), pin.sha256, "Committed forward migration changed: " + pin.name);
  }
  return { unchanged: true, pinnedHistoricalFiles: manifest.files.length, pendingForwardFiles,
    reviewedForwardFiles: forward.files.map(pin => ({ name: pin.name, sha256: pin.sha256 })),
    forwardMigrationsReplayed: false, appliedPayloadSha256: APPLIED_PAYLOAD_SHA256, productionHistoryModified: false };
}
