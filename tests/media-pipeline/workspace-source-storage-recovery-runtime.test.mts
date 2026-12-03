import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { verifyMediaLibraryStoredUpload } from "../../lib/mediaStoredUploadIntegrity.ts";

type Row = Record<string, unknown>;
const bucket = "inrcy-pro-media", path = "users/account-a/workspace-source/image/photo.png";
const missingCode = "storage_object_missing";

function load(file: string, dependencies: Row, extra = "") {
  const source = readFileSync(new URL(`../../${file}`, import.meta.url), "utf8") + extra;
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const record = { exports: {} as Row };
  new Function("require", "module", "exports", code)((name: string) => {
    assert.ok(name in dependencies, `Unexpected dependency ${name}`);
    return dependencies[name];
  }, record, record.exports);
  return record.exports;
}

function fixture(overrides: Row = {}) {
  const row: Row = {
    id: "media-a", user_id: "account-a", bucket_name: bucket, storage_path: path,
    upload_status: "uploaded", upload_error_code: null, upload_error_message: null,
    uploaded_at: "2026-01-01T00:00:00Z", original_deleted_at: null,
    media_type: "image", size_bytes: 100, media_metadata: {}, ...overrides,
  };
  const state = { exists: true, storedSize: 100, storageError: null as unknown, probes: 0, signs: 0, lists: 0, invalidations: 0 };
  const writes: Array<{ patch: Row; applied: boolean }> = [];
  let beforeWrite: (() => void) | undefined;
  const admin = {
    rpc: async () => { state.probes++; return { data: state.exists, error: state.storageError }; },
    storage: { from: () => ({
      list: async () => { state.lists++; return { data: state.exists ? [{ name: "photo.png", metadata: { size: state.storedSize } }] : [], error: state.storageError }; },
      createSignedUrl: async () => { state.signs++; return { data: { signedUrl: "https://storage.fixture.invalid/signed-photo" }, error: null }; },
    }) },
    from: (table: string) => {
      assert.equal(table, "pro_media_library");
      let patch: Row | null = null;
      const filters: Array<[string, unknown]> = [];
      const query = {
        update(value: Row) { patch = value; return query; },
        select() { return query; },
        eq(key: string, value: unknown) { filters.push([key, value]); return query; },
        is(key: string, value: unknown) { filters.push([key, value]); return query; },
        maybeSingle: async () => ({ data: { ...row }, error: null }),
        then(resolve: (result: { data: Row[]; error: null }) => unknown) {
          beforeWrite?.(); beforeWrite = undefined;
          const applied = filters.every(([key, value]) => row[key] === value);
          if (patch) {
            writes.push({ patch, applied });
            if (applied) Object.assign(row, patch);
          }
          return Promise.resolve(resolve({ data: applied ? [{ ...row }] : [], error: null }));
        },
      };
      return query;
    },
  };
  const signing = load("lib/safeStorageSignedUrl.ts", {
    "@/lib/supabaseAdmin": { supabaseAdmin: admin },
    "@/lib/storageSignedUrlError": {},
    "@/lib/storageUrlSanitization": { normalizeStorageDeliveryUrl: (value: string) => value },
    "@/lib/storageDeliveryPolicy": { isInternalStorageReference: () => false },
  }) as unknown as typeof import("../../lib/safeStorageSignedUrl.ts");
  const safeSigning = { ...signing, invalidateMissingStorageObject: (b: string, p: string) => {
    state.invalidations++; signing.invalidateMissingStorageObject(b, p);
  } };
  const dependencies: Row = {
    "next/server": { NextResponse: { json: (body: unknown, init?: ResponseInit) => Response.json(body, init) }, after: () => {} },
    "@/lib/requireUser": { requireUser: async () => ({ activeUserId: "account-a", errorResponse: null }) },
    "@/lib/rateLimit": { enforceRateLimit: async () => null },
    "@/lib/supabaseAdmin": { supabaseAdmin: admin },
    "@/lib/mediaImageRecoverySummary": {},
    "@/lib/safeStorageSignedUrl": safeSigning,
    "@/lib/mediaStoredUploadIntegrity": { verifyMediaLibraryStoredUpload: (params: Parameters<typeof verifyMediaLibraryStoredUpload>[0]) => verifyMediaLibraryStoredUpload({ ...params, wait: async () => {} }) },
    "@/lib/mediaUploadPolicy": { clampUniversalUploadProgress: (progress: number) => progress },
    "@/lib/mediaImageNormalizationQueue": { enqueueImageNormalization: async () => ({ enabled: false }) },
    "@/lib/mediaImageNormalizationWorker": {}, "@/lib/mediaVideoNormalizationQueue": {},
    "@/lib/mediaVideoNormalizationWorker": {}, "@/lib/mediaVideoSourceCompatibility": {},
    "@/lib/mediaWorkspaceServer": { refreshPublicationWorkspaceStatusesForMedia: async () => {} },
    "@/lib/mediaRules": {}, "@/lib/boosterVideoVariantServer": {},
    "@/lib/mediaClientMetadata": { sanitizeClientMediaMetadata: () => ({}) },
  };
  const workspace = load("app/api/media-pipeline/workspace/route.ts", dependencies, "\nexport { signWorkspaceSource };") as {
    signWorkspaceSource: (args: Row) => Promise<string | null>;
  };
  const upload = load("app/api/media-pipeline/upload-event/route.ts", dependencies) as { POST: (request: Request) => Promise<Response> };
  return {
    row, state, writes, signing,
    race: (callback: () => void) => { beforeWrite = callback; },
    sign: (args: Row = {}) => workspace.signWorkspaceSource({
      accountId: "account-a", mediaId: "media-a", bucket, storagePath: path,
      uploadStatus: row.upload_status, uploadErrorCode: row.upload_error_code || "",
      uploadedAt: row.uploaded_at, sizeBytes: row.size_bytes, originalDeletedAt: row.original_deleted_at, ...args,
    }),
    upload: () => upload.POST(new Request("https://app.fixture.invalid/api/media-pipeline/upload-event", {
      method: "POST", body: JSON.stringify({ mediaId: "media-a", event: "uploaded" }),
    })),
  };
}

test("an uploaded source with a historical missing marker is rechecked and restored only after complete bytes", async () => {
  const f = fixture({ upload_error_code: missingCode, upload_error_message: "stale diagnostic" });
  f.state.exists = false;
  assert.equal(await f.signing.probeStorageObject(bucket, path), "missing");
  f.state.exists = true;
  assert.equal(await f.sign(), "https://storage.fixture.invalid/signed-photo");
  assert.equal(f.row.upload_error_code, null);
  assert.equal(f.row.upload_error_message, null);
  assert.equal(f.state.lists, 1);
  assert.equal(f.state.invalidations, 1);
  assert.deepEqual(f.writes.map(write => write.patch), [{ upload_error_code: null, upload_error_message: null }]);
});

test("a short, missing or unavailable historical source keeps its diagnostic and gets no URL", async () => {
  for (const kind of ["short", "missing", "unavailable"] as const) {
    const f = fixture({ upload_error_code: missingCode });
    if (kind === "short") f.state.storedSize = 99;
    if (kind === "missing") f.state.exists = false;
    if (kind === "unavailable") f.state.storageError = new Error("storage unavailable");
    assert.equal(await f.sign(), null, kind);
    assert.equal(f.row.upload_error_code, missingCode, kind);
    assert.equal(f.writes.length, 0, kind);
    assert.equal(f.state.signs, 0, kind);
  }
});

test("pending uploads, removed sources and explicit deletions are never probed or repaired", async () => {
  for (const overrides of [
    { upload_status: "pending" }, { upload_status: "uploading" }, { upload_status: "failed" },
    { upload_status: "removed" }, { original_deleted_at: "2026-01-01T00:00:00Z" },
  ]) {
    const f = fixture({ upload_error_code: missingCode, ...overrides });
    assert.equal(await f.sign(), null);
    assert.equal(f.state.probes, 0);
    assert.equal(f.writes.length, 0);
  }
});

test("recently completed uploads get a visibility grace period; genuinely missing older sources stay detectable", async () => {
  const fresh = fixture({ uploaded_at: new Date().toISOString() });
  fresh.state.exists = false;
  assert.equal(await fresh.sign(), null);
  assert.equal(fresh.writes.length, 0);
  const older = fixture(); older.state.exists = false;
  assert.equal(await older.sign(), null);
  assert.equal(older.row.upload_error_code, missingCode);
  assert.equal(older.writes[0].applied, true);
});

test("diagnostics from an older read cannot overwrite concurrent upload completion or deletion", async () => {
  const f = fixture(); f.state.exists = false;
  f.race(() => { f.row.uploaded_at = new Date().toISOString(); });
  assert.equal(await f.sign(), null);
  assert.equal(f.writes[0].applied, false);
  assert.equal(f.row.upload_error_code, null);
  const g = fixture({ upload_error_code: missingCode });
  g.race(() => { g.row.original_deleted_at = new Date().toISOString(); });
  assert.equal(await g.sign(), null);
  assert.equal(g.writes[0].applied, false);
  assert.equal(g.row.upload_error_code, missingCode);
  assert.equal(g.state.signs, 0);
});

test("repair cannot cross ownership, source replacement or a concurrent upload restart", async () => {
  for (const changes of [
    { user_id: "another-account" }, { bucket_name: "another-bucket" },
    { storage_path: "users/account-a/replacement.png" }, { upload_status: "uploading" },
    { upload_error_code: "upload_failed" },
  ]) {
    const f = fixture({ upload_error_code: missingCode });
    f.race(() => Object.assign(f.row, changes));
    assert.equal(await f.sign(), null);
    assert.equal(f.writes[0].applied, false);
    assert.equal(f.state.signs, 0);
  }
});

test("an inconclusive Storage probe never creates a missing marker", async () => {
  const f = fixture(); f.state.storageError = new Error("temporarily unavailable");
  assert.equal(await f.sign(), null);
  assert.equal(f.row.upload_error_code, null);
  assert.equal(f.writes.length, 0);
});

test("recovery never clears another error or changes media activation and processing state", async () => {
  const f = fixture({ upload_error_code: "upload_failed", is_active: false, processing_status: "failed" });
  await f.sign();
  assert.equal(f.row.upload_error_code, "upload_failed");
  assert.equal(f.row.is_active, false);
  assert.equal(f.row.processing_status, "failed");
  assert.equal(f.writes.length, 0);
});

test("confirmed upload invalidates a prior missing cache entry without discarding valid signed URLs", async () => {
  const f = fixture({ upload_status: "uploading" });
  const signedUrl = await f.signing.createSafeStorageSignedUrl(bucket, path, 600);
  f.state.exists = false;
  assert.equal(await f.signing.probeStorageObject(bucket, path), "missing");
  f.state.exists = true;
  assert.equal(await f.signing.probeStorageObject(bucket, path), "missing", "negative cache is populated");
  assert.equal((await f.upload()).status, 200);
  assert.equal(f.state.invalidations, 1);
  assert.equal(await f.signing.probeStorageObject(bucket, path), "exists");
  assert.equal(await f.signing.createSafeStorageSignedUrl(bucket, path, 600), signedUrl);
  assert.equal(f.state.signs, 1, "the already valid signed URL survives upload confirmation");
});
