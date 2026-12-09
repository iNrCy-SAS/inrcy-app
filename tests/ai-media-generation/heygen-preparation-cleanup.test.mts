import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

const directory = new URL("../../supabase/migrations/", import.meta.url);
const file = readdirSync(directory).find(name => name.endsWith("_heygen_private_preparation_cleanup.sql"));
assert.ok(file);
const sql = readFileSync(new URL(file, directory), "utf8");
const inventoryPattern = sql.match(/and o\.name ~ '([^']+)'/u)?.[1];
assert.ok(inventoryPattern);
const allowed = new RegExp(inventoryPattern);
const folder = "11111111-1111-4111-8111-111111111111/_composition-recovery/22222222-2222-4222-8222-222222222222/33333333-3333-4333-8333-333333333333/";

test("temporary inventory includes private HeyGen preparation and retains existing composition files", () => {
  for (const name of ["heygen-preparation.json", "manifest.json", "clip-0.mp4", "clip-1.mp4", "overlay-0.png", "narration.wav", "narration.mp3", "soundtrack.wav"]) {
    assert.ok(allowed.test(folder + name), name);
  }
});

test("HeyGen cleanup cannot enumerate ordinary media, other filenames or traversal paths", () => {
  for (const candidate of [
    "users/11111111-1111-4111-8111-111111111111/heygen-preparation.json",
    folder.replace("_composition-recovery", "site-assets") + "heygen-preparation.json",
    folder + "../heygen-preparation.json", folder + "nested/heygen-preparation.json",
    folder + "heygen-preparation.json.backup", folder + "recording.wav", folder + "private-script.json",
    folder + "clip-2.mp4", "../" + folder + "heygen-preparation.json",
  ]) assert.equal(allowed.test(candidate), false, candidate);
});

test("private preparation inventory keeps the existing age, bucket, batch and access policy", () => {
  assert.match(sql, /o\.bucket_id in \('inrcy-pro-media','inrcy-ai-composition'\)/u);
  assert.match(sql, /o\.created_at<now\(\)-interval '25 hours'/u);
  assert.match(sql, /limit least\(100,greatest\(1,coalesce\(p_batch_size,100\)\)\)/u);
  assert.match(sql, /create or replace function public\.list_expired_ai_media_composition_objects_v2/u);
  assert.match(sql, /stable security definer set search_path=''/u);
  assert.doesNotMatch(sql, /\b(?:grant|revoke|delete|drop|truncate)\b/iu);
});
