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

const accountId = "11111111-1111-4111-8111-111111111111";
const mediaId = "22222222-2222-4222-8222-222222222222";
const bucket = "inrcy-pro-media";
const storagePath = buildVideoNormalizationStoragePath({ accountId, mediaId, key: "canonical" });
const parent = { id: mediaId, user_id: accountId, media_type: "video", upload_status: "uploaded", is_active: true };
const canonical = { account_id: accountId, media_id: mediaId, workspace_id: null, purpose: "canonical",
  signature: getVideoNormalizationSignature("canonical"), status: "ready", bucket_name: bucket,
  storage_path: storagePath, mime_type: "video/mp4", variant_metadata: { available: true } };

const serverFilename = "lib/boosterVideoVariantServer.ts";
const serverSource = readFileSync(serverFilename, "utf8");
const serverAst = ts.createSourceFile(serverFilename, serverSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
const serverNames = new Set(["sanitizeStoragePath", "sanitizeBucketName", "getSourceExtension", "compactFfmpegError",
  "loadBoosterVideoProbeRegistryRow", "authorizeCanonicalBoosterVideoTransformSource", "resolveSourceDownloadUrl",
  "downloadSourceVideoToFile", "prepareBoosterVideoVariantsOnServer"]);
const declarations = serverAst.statements.filter(node => ts.isFunctionDeclaration(node) && serverNames.has(node.name?.text || ""));
assert.equal(declarations.length, serverNames.size, "execute the actual authorization and preparation functions");
const serverCode = ts.transpileModule(declarations.map(node => node.getText(serverAst).replace(/^export\s+/, "")).join("\n"),
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;
const routeCode = ts.transpileModule(readFileSync("app/api/booster/video-transform/route.ts", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

function fixture(options: { authDenied?: boolean; rateLimited?: boolean; parentRow?: Record<string, unknown> | null } = {}) {
  const events: string[] = [];
  const queryFilters: Array<{ table: string; filters: unknown[][] }> = [];
  const database = { from(table: string) {
    const entry = { table, filters: [] as unknown[][] }; queryFilters.push(entry);
    return {
      select() { return this; }, eq(key: string, value: unknown) { entry.filters.push([key, value]); return this; },
      is(key: string, value: unknown) { entry.filters.push([key, value]); return this; }, order() { return this; }, limit() { return this; },
      async maybeSingle() {
        const exactSourceLookup = table === "pro_media_library" && entry.filters.some(([key]) => key === "storage_path");
        events.push(exactSourceLookup ? "source-registry" : table === "pro_media_library" ? "parent-registry" : "canonical-variant");
        return { data: exactSourceLookup ? null : table === "pro_media_library"
          ? (options.parentRow === undefined ? parent : options.parentRow) : canonical, error: null };
      },
    };
  } };
  const ports = {
    BOOSTER_BUCKET: "booster", MAX_VARIANTS_PER_REQUEST: 10, INR_MEDIA_VIDEO_SOURCE_MAX_BYTES: 100_000_000,
    INR_MEDIA_VIDEO_PUBLISH_MAX_BYTES: 75_000_000, GOOGLE_BUSINESS_VIDEO_PROFILE: "google_business",
    path, os: { tmpdir: () => "/unused-route-test" }, randomUUID: () => "mock-only", buildVideoTransformPlan, normalizeVideoFrameRate,
    supabaseAdmin: database, authorizeStoredVideoProbeSource, assertCanonicalStoredVideoTransformSource, getVideoNormalizationSignature,
    createSafeStorageSignedUrl: async (selectedBucket: string, selectedPath: string) => {
      events.push(`sign:${selectedBucket}/${selectedPath}`); return "https://fixture.invalid/signed-canonical";
    },
    loadCachedVideoVariants: async () => { events.push("cache"); return new Map(); }, buildPersistentSignature: () => "square",
    ensureFfmpegAvailable: async () => "mock-ffmpeg", mkdir: async () => {}, rm: async () => {},
    fetchPublicMediaResponse: async (url: string) => { events.push(`fetch:${url}`); return new Response(null, { status: 503 }); },
  };
  const prepare = new Function(...Object.keys(ports), `${serverCode}\nreturn prepareBoosterVideoVariantsOnServer;`)(...Object.values(ports));
  const modules: Record<string, unknown> = {
    "next/server": { NextResponse: { json: (body: unknown, init?: ResponseInit) => Response.json(body, init) } },
    "@/lib/requireUser": { requireUser: async () => {
      events.push("auth"); return { activeUserId: accountId, errorResponse: options.authDenied ? Response.json({}, { status: 401 }) : null };
    } },
    "@/lib/rateLimit": { enforceRateLimit: async () => {
      events.push("rate-limit"); return options.rateLimited ? Response.json({}, { status: 429 }) : null;
    } },
    "@/lib/mediaRules": { INR_MEDIA_VIDEO_SOURCE_MAX_BYTES: ports.INR_MEDIA_VIDEO_SOURCE_MAX_BYTES },
    "@/lib/boosterVideoTransforms": { buildVideoTransformPlan },
    "@/lib/boosterVideoVariantServer": { prepareBoosterVideoVariantsOnServer: prepare },
  };
  const record = { exports: {} as { POST: (request: Request) => Promise<Response> } };
  new Function("require", "module", "exports", "console", routeCode)((name: string) => {
    assert.ok(Object.hasOwn(modules, name), `unexpected route dependency: ${name}`); return modules[name];
  }, record, record.exports, { error: () => { events.push("route-error"); } });
  const run = (sourceOverrides: Record<string, unknown> = {}, bodyOverrides: Record<string, unknown> = {}) =>
    record.exports.POST(new Request("https://fixture.invalid/api/booster/video-transform", { method: "POST",
      headers: { "content-type": "application/json" }, body: JSON.stringify({
        source: { bucket, mediaId, storagePath, publicUrl: "https://untrusted.invalid/ignored.mp4", size: 5, ...sourceOverrides },
        variants: [{ channel: "site_web", format: "1_1", adaptationMode: "safe_frame" }], ...bodyOverrides,
      }) }));
  return { run, events, queryFilters };
}

test("the actual video-transform route carries the canonical media ID into ownership authorization before download", async () => {
  const h = fixture(); const response = await h.run(); const body = await response.json();
  assert.equal(response.status, 200);
  assert.deepEqual(h.events, ["auth", "rate-limit", "source-registry", "parent-registry", "canonical-variant", "cache",
    `sign:${bucket}/${storagePath}`, "fetch:https://fixture.invalid/signed-canonical"]);
  assert.ok(h.queryFilters[1].filters.some(([key, value]) => key === "id" && value === mediaId));
  assert.ok(h.queryFilters[1].filters.some(([key, value]) => key === "user_id" && value === accountId));
  assert.match(body.errors[0].message, /503/, "mock download deliberately stops before files or paid processing");
});

test("missing invalid or foreign video IDs and forged trusted flags cannot bypass route ownership validation", async () => {
  for (const [options, source] of [
    [{}, { mediaId: null }], [{}, { mediaId: "foreign-media" }],
    [{ parentRow: { ...parent, user_id: "foreign-owner" } }, {}],
    [{}, { storagePath: storagePath.replace(accountId, "foreign-owner") }],
  ] as const) {
    const h = fixture(options); const response = await h.run({ ...source, trustedSourceCompatibilityProof: true },
      { trustedSourceCompatibilityProof: true, accountId: "foreign-owner" });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.fallbackToOriginal, true);
    assert.match(body.errors[0].message, /video_fallback_storage_reference_untrusted/);
    assert.ok(h.events.every(event => !/^(?:cache|sign:|fetch:)/.test(event)));
  }
});

test("authentication, rate limiting and size rejection still precede every private source lookup", async () => {
  for (const [options, source, status, events] of [
    [{ authDenied: true }, {}, 401, ["auth"]],
    [{ rateLimited: true }, {}, 429, ["auth", "rate-limit"]],
    [{}, { size: 100_000_001 }, 413, ["auth", "rate-limit"]],
  ] as const) {
    const h = fixture(options); const response = await h.run(source);
    assert.equal(response.status, status); assert.deepEqual(h.events, events);
    assert.deepEqual(h.queryFilters, []);
  }
});
