import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import { authorizeStoredVideoProbeSource } from "../../lib/boosterStoredVideoProbePolicy.ts";
import { buildVideoTransformPlan } from "../../lib/boosterVideoTransforms.ts";
import { normalizeVideoFrameRate } from "../../lib/mediaVideoSourceCompatibility.ts";

const filename = "lib/boosterVideoVariantServer.ts", source = readFileSync(filename, "utf8");
const ast = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
const names = new Set(["sanitizeStoragePath", "sanitizeBucketName", "getSourceExtension", "compactFfmpegError",
  "loadBoosterVideoProbeRegistryRow", "authorizeCanonicalBoosterVideoTransformSource", "resolveSourceDownloadUrl", "downloadSourceVideoToFile", "prepareBoosterVideoVariantsOnServer"]);
const declarations = ast.statements.filter(node => ts.isFunctionDeclaration(node) && names.has(node.name?.text || ""));
assert.equal(declarations.length, names.size);
const code = ts.transpileModule(declarations.map(node => node.getText(ast).replace(/^export\s+/, "")).join("\n"),
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;
const accountId = "account-a", bucket = "inrcy-pro-media", storagePath = "users/account-a/original.mp4";
const owned = { user_id: accountId, bucket_name: bucket, storage_path: storagePath, media_type: "video", upload_status: "uploaded", is_active: true };

function harness(row: Record<string, unknown> | null = owned, dbError: Error | null = null) {
  const events: string[] = [], filters: unknown[][] = [];
  const query = {
    select() { return this; }, eq(key: string, value: unknown) { filters.push([key, value]); return this; },
    order() { return this; }, limit() { return this; },
    async maybeSingle() { events.push("registry"); return { data: row, error: dbError }; },
  };
  const ports = {
    BOOSTER_BUCKET: "booster", MAX_VARIANTS_PER_REQUEST: 10, INR_MEDIA_VIDEO_SOURCE_MAX_BYTES: 100_000_000,
    INR_MEDIA_VIDEO_PUBLISH_MAX_BYTES: 75_000_000, GOOGLE_BUSINESS_VIDEO_PROFILE: "google_business",
    path, os: { tmpdir: () => "/unused-studio-test" }, randomUUID: () => "mock-only", buildVideoTransformPlan, normalizeVideoFrameRate,
    supabaseAdmin: { from: () => query, storage: { from(selectedBucket: string) {
      return { getPublicUrl(selectedPath: string) { events.push(`public:${selectedBucket}/${selectedPath}`); return { data: { publicUrl: "https://fixture.invalid/public" } }; } };
    } } },
    authorizeStoredVideoProbeSource: (args: Parameters<typeof authorizeStoredVideoProbeSource>[0]) => {
      events.push("authorize"); return authorizeStoredVideoProbeSource(args);
    },
    createSafeStorageSignedUrl: async (selectedBucket: string, selectedPath: string) => {
      events.push(`sign:${selectedBucket}/${selectedPath}`); return "https://fixture.invalid/signed";
    },
    loadCachedVideoVariants: async () => { events.push("cache"); return new Map(); }, buildPersistentSignature: () => "square",
    ensureFfmpegAvailable: async () => "mock-ffmpeg", mkdir: async () => {}, rm: async () => {},
    fetchPublicMediaResponse: async (url: string) => { events.push(`fetch:${url}`); return new Response(null, { status: 503 }); },
  };
  const prepare = new Function(...Object.keys(ports), `${code}\nreturn prepareBoosterVideoVariantsOnServer;`)(...Object.values(ports)) as
    (args: { accountId: string; source: { bucket?: string; storagePath: string; publicUrl: string }; variants: unknown[] }) => Promise<{ ok: boolean; errors: { message: string }[] }>;
  const run = (sourceBucket: string | null = bucket) => prepare({ accountId,
    source: { bucket: sourceBucket ?? undefined, storagePath, publicUrl: "/api/media-library/items/owned/content" },
    variants: [{ channel: "site_web", format: "1_1", adaptationMode: "safe_frame" }] });
  return { run, events, filters };
}

test("the actual private Studio transform authorizes exact ownership before cache signing and source fetch", async () => {
  const h = harness(); const result = await h.run();
  assert.equal(result.ok, false, "the mock download deliberately stops before any file or transcode");
  assert.deepEqual(h.events, ["registry", "authorize", "cache", `sign:${bucket}/${storagePath}`, "fetch:https://fixture.invalid/signed"]);
  assert.deepEqual(h.filters, [["user_id", accountId], ["bucket_name", bucket], ["storage_path", storagePath], ["media_type", "video"], ["upload_status", "uploaded"], ["is_active", true]]);
  assert.match(result.errors[0].message, /503/);
});

test("a private transform refuses absent foreign mismatched or unfinished sources before cache signature or fetch", async () => {
  for (const row of [null, { ...owned, user_id: "account-b" }, { ...owned, bucket_name: "other-bucket" },
    { ...owned, storage_path: "other/path.mp4" }, { ...owned, media_type: "image" }, { ...owned, upload_status: "pending" }, { ...owned, is_active: false }]) {
    const h = harness(row);
    await assert.rejects(h.run(), /video_fallback_storage_reference_untrusted/);
    assert.deepEqual(h.events, ["registry", "authorize"]);
  }
  const missingRead = harness(owned, new Error("registry unavailable"));
  await assert.rejects(missingRead.run(), /registry unavailable/);
  assert.deepEqual(missingRead.events, ["registry"]);
});

test("the legacy public Booster transform retains its original bucket behavior without private signing", async () => {
  for (const explicit of ["booster", null]) {
    const h = harness(); await h.run(explicit);
    assert.deepEqual(h.events, ["cache", `public:booster/${storagePath}`, "fetch:https://fixture.invalid/public"]);
    assert.deepEqual(h.filters, []);
  }
});
