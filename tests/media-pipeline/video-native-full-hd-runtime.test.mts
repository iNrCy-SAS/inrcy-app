import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import ts from "typescript";
import * as transforms from "../../lib/boosterVideoTransforms.ts";
import * as google from "../../lib/googleBusinessMediaPolicy.ts";
import * as compatibility from "../../lib/mediaVideoSourceCompatibility.ts";
import * as policy from "../../lib/mediaVideoNormalizationPolicy.ts";
import { probeVideoSource, resolveVideoNormalizationFfmpegPath } from "../../lib/mediaVideoNormalizer.ts";

type Plan = transforms.BoosterVideoTransformVariantPlan;
type Source = { width: number | null; height: number | null; duration: number | null };
type Runtime = {
  adaptVariantToSource: (plan: Plan, source: Source) => Plan;
  variantQuality: (plan: Plan) => transforms.BoosterVideoQualityProfile;
  buildPersistentSignature: (plan: Plan, preferFullHd?: boolean) => string;
  buildOutputStoragePath: (account: string, media: string, plan: Plan) => string;
  cachedRowToVideoVariant: (row: Partial<Source>, plan: Plan) => transforms.BoosterVideoTransformedVariant;
  runFfmpegVariant: (ffmpeg: string, input: string, output: string, plan: Plan, seconds: number, bytes: number) => Promise<void>;
};

// Expose the private encoder to this test only. Keep real policies and FFmpeg,
// without initializing any service client or making network requests.
function loadEncoder() {
  const source = readFileSync(new URL("../../lib/boosterVideoVariantServer.ts", import.meta.url), "utf8");
  const js = ts.transpileModule(source + "\nexport { adaptVariantToSource, variantQuality, buildPersistentSignature, buildOutputStoragePath, cachedRowToVideoVariant, runFfmpegVariant };", {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText;
  const moduleRecord = { exports: {} };
  const fromTest = createRequire(import.meta.url);
  const dependencies: Record<string, unknown> = {
    "@/lib/boosterVideoTransforms": transforms,
    "@/lib/googleBusinessMediaPolicy": google,
    "@/lib/mediaVideoSourceCompatibility": compatibility,
    "@/lib/mediaVideoNormalizationPolicy": policy,
    "@/lib/supabaseAdmin": {
      supabaseAdmin: { storage: { from: () => ({ getPublicUrl: () => ({ data: { publicUrl: "" } }) }) } },
    },
  };
  new Function("module", "exports", "require", js)(moduleRecord, moduleRecord.exports,
    (id: string) => id.startsWith("@/") || id.startsWith("./") ? dependencies[id] || {} : fromTest(id));
  return moduleRecord.exports as Runtime;
}

const runtime = loadEncoder();
const portrait = { width: 1080, height: 1920, duration: 30 };
const [vertical, horizontal, square, crop, original, business] = transforms.buildVideoTransformPlan([
  { format: "9_16" }, { format: "16_9" }, { format: "1_1" },
  { format: "9_16", adaptationMode: "cover_crop" }, { format: "original" },
  { channel: "gmb", format: "9_16" },
]);

test("Booster adapts only suitable probes and preserves originals, crop limits, size budgets and Google Business", () => {
  for (const [plan, width, height, maxKbps] of [
    [vertical, 1080, 1920, 8000], [horizontal, 1920, 1080, 8000], [square, 1080, 1080, 6000], [crop, 1080, 1920, 8000],
  ] as const) {
    const updated = runtime.adaptVariantToSource(plan, portrait);
    const quality = runtime.variantQuality(updated);
    assert.deepEqual([updated.target.width, updated.target.height], [width, height]);
    assert.equal(updated.signature, plan.signature);
    assert.equal(quality.crf, 20);
    assert.equal(quality.maxVideoKbps, maxKbps);
    assert.equal(quality.maxOutputBytes, runtime.variantQuality(plan).maxOutputBytes);
    assert.equal(runtime.adaptVariantToSource(plan, { ...portrait, duration: 600 }), plan);
  }
  for (const source of [
    { ...portrait, width: 720 }, { ...portrait, height: 1280 }, { ...portrait, duration: 65 },
    { ...portrait, duration: null }, { ...portrait, width: null }, { ...portrait, duration: Infinity },
  ]) assert.equal(runtime.adaptVariantToSource(vertical, source), vertical);
  assert.equal(runtime.adaptVariantToSource(crop, { width: 1920, height: 1080, duration: 4 }), crop);
  assert.equal(runtime.adaptVariantToSource(original, portrait), original);
  assert.equal(runtime.adaptVariantToSource(business, portrait), business);
  assert.equal(runtime.variantQuality(business).maxOutputBytes, google.GOOGLE_BUSINESS_VIDEO_MAX_BYTES);
});

test("Booster isolates Full HD derivatives while preserving existing 720p cache identities", () => {
  const hd = runtime.adaptVariantToSource(vertical, portrait);
  assert.match(runtime.buildPersistentSignature(vertical), /:v7:/);
  assert.equal(runtime.buildPersistentSignature(vertical, true), runtime.buildPersistentSignature(hd));
  assert.notEqual(runtime.buildPersistentSignature(vertical), runtime.buildPersistentSignature(hd));
  assert.notEqual(runtime.buildOutputStoragePath("account-a", "media", vertical), runtime.buildOutputStoragePath("account-a", "media", hd));
  assert.equal(runtime.buildPersistentSignature(business, true), runtime.buildPersistentSignature(business));
  const restored = runtime.cachedRowToVideoVariant(portrait, vertical);
  assert.deepEqual(restored.target, hd.target);
  assert.deepEqual(restored.quality, runtime.variantQuality(hd));
  assert.deepEqual(runtime.cachedRowToVideoVariant({ width: 720, height: 1280 }, vertical).target, vertical.target);
});

test("Booster encodes a real portrait clip at 1080x1920, H.264/AAC and 30 fps without cutting audio", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "inrcy-booster-hd-"));
  try {
    const ffmpegPath = await resolveVideoNormalizationFfmpegPath();
    const input = path.join(directory, "portrait.mp4");
    const output = path.join(directory, "adapted.mp4");
    await promisify(execFile)(ffmpegPath, [
      "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=1080x1920:r=30:d=1",
      "-f", "lavfi", "-i", "sine=frequency=770:sample_rate=48000:duration=1",
      "-c:v", "libx264", "-preset", "ultrafast", "-threads", "2", "-pix_fmt", "yuv420p", "-c:a", "aac", input,
    ], { windowsHide: true, timeout: 30_000 });
    const source = await probeVideoSource({ ffmpegPath, inputPath: input, timeoutMs: 30_000 });
    const plan = runtime.adaptVariantToSource(vertical, {
      width: source.orientedWidth, height: source.orientedHeight, duration: source.durationSeconds,
    });
    await runtime.runFfmpegVariant(ffmpegPath, input, output, plan, source.durationSeconds, (await stat(input)).size);
    const probe = await probeVideoSource({ ffmpegPath, inputPath: output, timeoutMs: 30_000 });
    assert.deepEqual([probe.orientedWidth, probe.orientedHeight, probe.frameRate], [1080, 1920, 30]);
    assert.deepEqual([probe.videoCodec, probe.pixelFormat, probe.audioCodec], ["h264", "yuv420p", "aac"]);
    assert.ok(Math.abs(probe.durationSeconds - source.durationSeconds) < 0.1);
    assert.ok((await stat(output)).size < runtime.variantQuality(plan).maxOutputBytes);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
