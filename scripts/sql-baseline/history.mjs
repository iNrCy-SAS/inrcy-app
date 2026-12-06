import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { BASELINE_URL } from "./replay.mjs";

export const APPLIED_PAYLOAD_SHA256 = "8c6b5306d4c1c113c23dc0c78f94852da0679e476dd6fb34671537e827aa60a2";
export const APPLIED_PAYLOAD_FILE = "20261205205139_align_password_link_preflight_one_hour.sql";
export const digest = bytes => createHash("sha256").update(bytes).digest("hex");
export function assertPinnedBlob(name, bytes, pin) {
  assert.equal(digest(bytes), pin.gitBlobSha256, "Historical Git blob changed: " + name);
  if (name === APPLIED_PAYLOAD_FILE) assert.equal(digest(bytes), APPLIED_PAYLOAD_SHA256, "Applied byte-exact payload changed");
}
export async function verifyHistoryPins(repositoryRoot) {
  const manifest = JSON.parse(await readFile(new URL("history-pins.json", BASELINE_URL), "utf8"));
  const gitBytes = path => execFileSync("git", ["show", "HEAD:" + path], { cwd: repositoryRoot, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  assert.equal(manifest.immutablePayload.gitBlobSha256, APPLIED_PAYLOAD_SHA256);
  for (const pin of manifest.files) assertPinnedBlob(pin.name, gitBytes("supabase/migrations/" + pin.name), pin);
  const paths = [...manifest.files.map(pin => "supabase/migrations/" + pin.name), ".gitattributes"];
  execFileSync("git", ["diff", "--exit-code", "HEAD", "--", ...paths], { cwd: repositoryRoot, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  assert.equal(digest(gitBytes(".gitattributes")), manifest.gitAttributesGitBlobSha256, "Reviewed Git attributes changed");
  const appliedBytes = await readFile(join(repositoryRoot, "supabase/migrations", APPLIED_PAYLOAD_FILE));
  assert.equal(digest(appliedBytes), APPLIED_PAYLOAD_SHA256, "Working copy must retain the byte-exact applied payload on every OS");
  const current = (await readdir(join(repositoryRoot, "supabase/migrations"))).filter(name => name.endsWith(".sql"));
  const pinned = new Set(manifest.files.map(pin => pin.name));
  const pendingForwardFiles = current.filter(name => !pinned.has(name));
  assert.ok(pendingForwardFiles.every(name => name.slice(0, 14) > APPLIED_PAYLOAD_FILE.slice(0, 14)), "Unreviewed historical migration appeared before the baseline cutover");
  return { unchanged: true, pinnedHistoricalFiles: manifest.files.length, pendingForwardFiles, appliedPayloadSha256: APPLIED_PAYLOAD_SHA256, productionHistoryModified: false };
}
