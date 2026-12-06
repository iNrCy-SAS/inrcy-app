import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import { assertCanonicalStoredVideoTransformSource } from "../../lib/boosterCanonicalVideoSourcePolicy.ts";
import { authorizeStoredVideoProbeSource } from "../../lib/boosterStoredVideoProbePolicy.ts";
import { buildVideoNormalizationStoragePath, getVideoNormalizationSignature } from "../../lib/mediaVideoNormalizationPolicy.ts";
import { buildVideoTransformPlan } from "../../lib/boosterVideoTransforms.ts";
import { normalizeVideoFrameRate } from "../../lib/mediaVideoSourceCompatibility.ts";

const filename = "lib/boosterVideoVariantServer.ts";
const source = readFileSync(filename, "utf8");
const ast = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
const names = new Set(["sanitizeStoragePath", "sanitizeBucketName", "getSourceExtension", "compactFfmpegError",
  "loadBoosterVideoProbeRegistryRow", "authorizeCanonicalBoosterVideoTransformSource", "resolveSourceDownloadUrl",
  "downloadSourceVideoToFile", "prepareBoosterVideoVariantsOnServer"]);
const declarations = ast.statements.filter(node => ts.isFunctionDeclaration(node) && names.has(node.name?.text || ""));
assert.equal(declarations.length, names.size);
const code = ts.transpileModule(declarations.map(node => node.getText(ast).replace(/^export\s+/, "")).join("\n"),
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;
const accountId = "11111111-1111-4111-8111-111111111111";
const mediaId = "22222222-2222-4222-8222-222222222222";
const bucket = "inrcy-pro-media";
const storagePath = buildVideoNormalizationStoragePath({ accountId, mediaId, key: "canonical" });
const parent = { id: mediaId, user_id: accountId, media_type: "video", upload_status: "uploaded", is_active: true };
const variant = { account_id: accountId, media_id: mediaId, workspace_id: null, purpose: "canonical",
  signature: getVideoNormalizationSignature("canonical"), status: "ready", bucket_name: bucket,
  storage_path: storagePath, mime_type: "video/mp4", variant_metadata: { available: true } };

function harness(options: {
  parentRow?: Record<string, unknown> | null;
  variantRow?: Record<string, unknown> | null;
  parentError?: Error;
  variantError?: Error;
} = {}) {
  const events: string[] = [];
  const queries: Array<{ table: string; filters: unknown[][] }> = [];
  const database = { from(table: string) {
    const entry = { table, filters: [] as unknown[][] }; queries.push(entry);
    const query = {
      select() { return this; }, eq(key: string, value: unknown) { entry.filters.push([key, value]); return this; },
      is(key: string, value: unknown) { entry.filters.push([key, value]); return this; }, order() { return this; }, limit() { return this; },
      async maybeSingle() {
        const exactSourceLookup = table === "pro_media_library" && entry.filters.some(([key]) => key === "storage_path");
        events.push(exactSourceLookup ? "source-registry" : table === "pro_media_library" ? "parent-registry" : "canonical-variant");
        return exactSourceLookup ? { data: null, error: null } : table === "pro_media_library"
          ? { data: options.parentRow === undefined ? parent : options.parentRow, error: options.parentError || null }
          : { data: options.variantRow === undefined ? variant : options.variantRow, error: options.variantError || null };
      },
    };
    return query;
  } };
  const ports = {
    BOOSTER_BUCKET: "booster", MAX_VARIANTS_PER_REQUEST: 10, INR_MEDIA_VIDEO_SOURCE_MAX_BYTES: 100_000_000,
    INR_MEDIA_VIDEO_PUBLISH_MAX_BYTES: 75_000_000, GOOGLE_BUSINESS_VIDEO_PROFILE: "google_business",
    path, os: { tmpdir: () => "/unused-canonical-test" }, randomUUID: () => "mock-only", buildVideoTransformPlan, normalizeVideoFrameRate,
    supabaseAdmin: database, authorizeStoredVideoProbeSource, assertCanonicalStoredVideoTransformSource, getVideoNormalizationSignature,
    createSafeStorageSignedUrl: async (selectedBucket: string, selectedPath: string) => {
      events.push(`sign:${selectedBucket}/${selectedPath}`); return "https://fixture.invalid/signed-canonical";
    },
    loadCachedVideoVariants: async () => { events.push("cache"); return new Map(); }, buildPersistentSignature: () => "square",
    ensureFfmpegAvailable: async () => "mock-ffmpeg", mkdir: async () => {}, rm: async () => { events.push("cleanup"); },
    fetchPublicMediaResponse: async (url: string) => { events.push(`fetch:${url}`); return new Response(null, { status: 503 }); },
  };
  const prepare = new Function(...Object.keys(ports), `${code}\nreturn prepareBoosterVideoVariantsOnServer;`)(...Object.values(ports)) as
    (args: { accountId: string; mediaId?: string; source: { bucket: string; storagePath: string; publicUrl: string }; variants: unknown[] }) =>
      Promise<{ ok: boolean; source: { storagePath: string }; errors: { message: string }[] }>;
  const run = (overrides: { accountId?: string; mediaId?: string; bucket?: string; storagePath?: string; withTransform?: boolean } = {}) =>
    prepare({ accountId: overrides.accountId ?? accountId, mediaId: overrides.mediaId ?? mediaId,
      source: { bucket: overrides.bucket ?? bucket, storagePath: overrides.storagePath ?? storagePath, publicUrl: "https://untrusted.invalid/ignored.mp4" },
      variants: overrides.withTransform ? [{ channel: "site_web", format: "1_1", adaptationMode: "safe_frame" }] : [] });
  return { run, events, queries };
}

test("the actual publish preparation accepts an owned ready canonical derivative without a duplicate library row", async () => {
  const h = harness(); const result = await h.run();
  assert.equal(result.ok, true); assert.equal(result.source.storagePath, storagePath);
  assert.deepEqual(h.events, ["source-registry", "parent-registry", "canonical-variant"]);
  assert.deepEqual(h.queries[1].filters, [["id", mediaId], ["user_id", accountId], ["media_type", "video"], ["upload_status", "uploaded"], ["is_active", true]]);
  assert.deepEqual(h.queries[2].filters, [["account_id", accountId], ["media_id", mediaId], ["workspace_id", null],
    ["purpose", "canonical"], ["signature", getVideoNormalizationSignature("canonical")], ["status", "ready"],
    ["bucket_name", bucket], ["storage_path", storagePath]]);
});

test("canonical transform signs and fetches the actual derivative only after parent and variant authorization", async () => {
  const h = harness(); const result = await h.run({ withTransform: true });
  assert.equal(result.ok, false, "mock503 stops before any file or transcode");
  assert.deepEqual(h.events, ["source-registry", "parent-registry", "canonical-variant", "cache", `sign:${bucket}/${storagePath}`, "fetch:https://fixture.invalid/signed-canonical", "cleanup"]);
  assert.match(result.errors[0].message, /503/);
});

test("missing inactive foreign or unfinished parent videos never authorize a canonical source", async () => {
  for (const badParent of [null, { ...parent, id: "other-media" }, { ...parent, user_id: "other-account" },
    { ...parent, media_type: "image" }, { ...parent, upload_status: "pending" }, { ...parent, is_active: false }]) {
    const h = harness({ parentRow: badParent });
    await assert.rejects(h.run(), /video_fallback_storage_reference_untrusted/);
    assert.ok(h.events.every(event => !/^(?:cache|sign:|fetch:)/.test(event)));
  }
});

test("canonical authorization rejects mismatched account media bucket path signature status purpose and output", async () => {
  for (const badVariant of [null, { ...variant, account_id: "other-account" }, { ...variant, media_id: "other-media" },
    { ...variant, workspace_id: "other-workspace" }, { ...variant, purpose: "channel_publish" }, { ...variant, signature: "inrcy:video:canonical:v1" },
    { ...variant, status: "pending" }, { ...variant, status: "removed" }, { ...variant, bucket_name: "other-bucket" },
    { ...variant, storage_path: `${storagePath}.other` }, { ...variant, mime_type: "image/jpeg" }, { ...variant, variant_metadata: { available: false } }]) {
    const h = harness({ variantRow: badVariant });
    await assert.rejects(h.run(), /video_fallback_storage_reference_untrusted/);
    assert.ok(h.events.every(event => !/^(?:cache|sign:|fetch:)/.test(event)));
  }
});

test("client media IDs or lookalike canonical paths cannot widen the authorized source", async () => {
  for (const input of [{ mediaId: "other-media" }, { mediaId: "" }, { accountId: "other-account" },
    { bucket: "other-bucket" }, { storagePath: storagePath.replace("/canonical.mp4", "/thumbnail.jpg") },
    { storagePath: storagePath.replace(accountId, "other-account") }, { storagePath: `${storagePath}%2fother` }]) {
    const h = harness(); await assert.rejects(h.run(input), /video_fallback_storage_reference_untrusted/);
    assert.ok(h.events.every(event => !/^(?:cache|sign:|fetch:)/.test(event)));
  }
});

test("parent or canonical lookup failures propagate without signing or downloading", async () => {
  for (const options of [{ parentError: new Error("parent lookup unavailable") }, { variantError: new Error("variant lookup unavailable") }]) {
    const h = harness(options); await assert.rejects(h.run(), /lookup unavailable/);
    assert.ok(h.events.every(event => !/^(?:cache|sign:|fetch:)/.test(event)));
  }
});
