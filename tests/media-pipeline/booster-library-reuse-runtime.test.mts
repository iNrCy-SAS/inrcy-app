import assert from "node:assert/strict";
import test from "node:test";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";

type Row = Record<string, unknown>;
const account = "account-a";
const mediaId = "11111111-1111-4111-8111-111111111111";
const bucket = "inrcy-pro-media";
const workspaceId = "draft";
const created = "2026-03-01T10:00:00Z";

function fixture(kind: "video" | "image") {
  const name = kind === "video" ? "clip.mp4" : "photo.png";
  const type = kind === "video" ? "video/mp4" : "image/png";
  const path = `users/${account}/${kind}/${name}`;
  const source = {
    id: mediaId, bucket_name: bucket, storage_path: path, created_at: created,
    user_id: account, media_type: kind, mime_type: type, size_bytes: 4, is_active: true,
    upload_status: "uploaded", original_deleted_at: null, client_media_key: null,
    media_metadata: { original: true },
  };
  const workspace = { id: workspaceId, account_id: account, source_module: "booster", status: "active", revision: 1 };
  const links: Row[] = [];
  const writes: string[] = [];
  const admin = {
    from(table: string) {
      const filters: Row = {};
      const query = {
        select() { return this; },
        eq(key: string, value: unknown) { filters[key] = value; return this; },
        is(key: string, value: unknown) { return this.eq(key, value); },
        async maybeSingle() {
          const rows: Row[] = table === "pro_media_library" ? [source] :
            table === "publication_workspaces" ? [workspace] : links;
          const data = rows.find(row => Object.entries(filters).every(([key, value]) => row[key] === value));
          return { data: data || null, error: null };
        },
        async upsert(row: Row, options: { onConflict: string }) {
          writes.push(table);
          assert.equal(table, "publication_workspace_media");
          assert.equal(options.onConflict, "workspace_id,media_id");
          const existing = links.find(link => link.workspace_id === row.workspace_id && link.media_id === row.media_id);
          if (existing) Object.assign(existing, row);
          else links.push(row);
          return { error: null };
        },
        update() {
          writes.push(table);
          assert.equal(table, "publication_workspaces");
          return this;
        },
      };
      return query;
    },
  };
  const load = runtimeModules({
    "next/server": { NextResponse: Response },
    "@/lib/requireUser": { requireUser: async () => ({ activeUserId: account, authUserId: "actor" }) },
    "@/lib/rateLimit": { enforceRateLimit: async () => null },
    "@/lib/supabaseAdmin": { supabaseAdmin: admin },
    "@/lib/supabaseStorageUpload": { createSignedUploadUrlWithRetry: () => assert.fail("unexpected signed upload") },
    "@/lib/mediaSignedUploadTransport": { uploadSignedStorageObject: () => assert.fail("unexpected file upload") },
    "@/lib/mediaWorkspaceServer": { refreshPublicationWorkspaceMediaStatus: async () => "ready" },
  });
  const client = load<typeof import("../../lib/mediaWorkspaceClient.ts")>("lib/mediaWorkspaceClient.ts");
  const uploader = load<typeof import("../../lib/universalMediaUploadClient.ts")>("lib/universalMediaUploadClient.ts");
  const route = load<typeof import("../../app/api/media-pipeline/upload-intent/route.ts")>("app/api/media-pipeline/upload-intent/route.ts");
  const download = () => client.createWorkspaceLibraryFile(new Blob(["data"]), name, type, source);
  const file = download();
  const options = {
    target: "workspace_source" as const, workspaceId, workspacePosition: kind === "video" ? 5 : 0,
    clientMediaKey: client.buildWorkspaceMediaClientKey("booster", file),
    existingLibraryMedia: client.getWorkspaceLibraryReference(file),
    metadata: {
      selected_channels: ["facebook"],
      media_settings: { source_metadata: { width: 1080 }, workspace_client_media_key: "ignored" },
    },
  };
  const post = (body: string) => route.POST(new Request("https://example.invalid/api/media-pipeline/upload-intent", { method: "POST", body }));
  return { client, uploader, options, file, download, source, workspace, links, writes, post };
}

for (const kind of ["image", "video"] as const) {
  test(`Booster links an existing ${kind} without uploading, copying or changing it`, async t => {
    const h = fixture(kind);
    const original = structuredClone(h.source);
    const requests: string[] = [];
    t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
      requests.push(url);
      assert.equal(url, "/api/media-pipeline/upload-intent");
      const response = await h.post(String(init.body));
      const intent = await response.clone().json();
      assert.equal(intent.alreadyUploaded, true);
      assert.equal(intent.token, "");
      assert.equal(intent.signedUrl, null);
      return response;
    });
    const progress: number[] = [];
    for (const file of [h.file, h.download()]) {
      assert.equal(h.client.buildWorkspaceMediaClientKey("booster", file), h.options.clientMediaKey);
      const result = await h.uploader.uploadUniversalMediaFile(file, {
        ...h.options, existingLibraryMedia: h.client.getWorkspaceLibraryReference(file),
        onProgress: event => progress.push(event.percent),
      });
      assert.equal(result.reused, true);
      assert.equal(result.storagePath, original.storage_path);
      assert.equal(result.mediaId, original.id);
      assert.equal(result.publicUrl, null);
    }
    assert.equal(requests.length, 2);
    assert.deepEqual(progress, [100, 100]);
    assert.deepEqual(h.source, original);
    assert.equal(h.links.length, 1);
    assert.equal(h.links[0].media_id, mediaId);
    assert.equal(h.links[0].position, h.options.workspacePosition);
    assert.deepEqual(h.links[0].media_settings, { source_metadata: { width: 1080 }, workspace_client_media_key: h.options.clientMediaKey });
    const edit = new File(["edit"], h.file.name, { type: h.file.type, lastModified: h.file.lastModified });
    assert.equal(edit.size, h.file.size);
    assert.equal(h.client.getWorkspaceLibraryReference(edit), undefined, "a different File must use the normal upload path");
  });
}

test("legacy library items with missing, zero or mismatched size keep the standard upload path", () => {
  for (const kind of ["image", "video"] as const) {
    const h = fixture(kind);
    assert.equal(h.source.size_bytes, h.file.size);
    assert.ok(h.client.getWorkspaceLibraryReference(h.file));
    for (const size_bytes of [undefined, null, 0, h.file.size - 1, h.file.size + 1]) {
      const file = h.client.createWorkspaceLibraryFile(h.file, h.file.name, h.file.type, { ...h.source, size_bytes });
      assert.equal(h.client.getWorkspaceLibraryReference(file), undefined);
      assert.equal(file.size, h.file.size);
    }
  }
});

test("stale, hidden, forged and cross-account references never fall back to an upload or create a link", async () => {
  const h = fixture("image");
  const reference = h.options.existingLibraryMedia!;
  const original = structuredClone(h.source);
  const submit = (changes: Row = {}) => h.post(JSON.stringify({
    ...h.options, file: { name: h.file.name, type: h.file.type, size: h.file.size }, ...changes,
  }));
  for (const change of [
    { user_id: "other" }, { bucket_name: "other" }, { storage_path: original.storage_path + ".other" },
    { id: "22222222-2222-4222-8222-222222222222" }, { is_active: false }, { original_deleted_at: created },
    { size_bytes: 3 }, { media_type: "video" }, { upload_status: "uploading" },
  ]) {
    Object.assign(h.source, original, change);
    assert.equal((await submit()).status, 409);
  }
  Object.assign(h.source, original);
  for (const storagePath of ["users/other/image/file.png", "users/account-a/%2e%2e/file.png", "users/account-a/_composition-recovery/file.png"]) {
    h.source.storage_path = storagePath;
    assert.equal((await submit({ existingLibraryMedia: { ...reference, storagePath } })).status, 409);
  }
  Object.assign(h.source, original);
  assert.equal((await submit({ existingLibraryMedia: null })).status, 409);
  assert.equal((await submit({ target: "booster_prepared_image" })).status, 400);
  h.workspace.source_module = "booster_scheduled_snapshot";
  assert.equal((await submit()).status, 409);
  h.workspace.account_id = "other";
  assert.equal((await submit()).status, 404);
  assert.deepEqual(h.writes, []);
});

test("resyncing a reopened draft can reuse only complete, unmodified library originals", () => {
  const h = fixture("image");
  const media = {
    mediaId, bucket, storagePath: h.source.storage_path, reusedLibrarySource: true,
    mediaType: "image" as const, sizeBytes: h.file.size, fileName: h.file.name,
    mimeType: h.file.type, position: 0, uploadStatus: "uploaded" as const, uploadProgress: 100,
  };
  const download = () => new File([h.file], h.file.name, { type: h.file.type, lastModified: h.file.lastModified });
  const restored = download();
  h.client.restoreWorkspaceLibraryImage(restored, media);
  assert.deepEqual(h.client.getWorkspaceLibraryReference(restored), h.options.existingLibraryMedia);
  for (const change of [
    { requiresCanonical: true }, { reusedLibrarySource: false }, { bucket: "booster" },
    { sizeBytes: h.file.size + 1 }, { uploadStatus: "removed" as const },
  ]) {
    const file = download();
    h.client.restoreWorkspaceLibraryImage(file, { ...media, ...change });
    assert.equal(h.client.getWorkspaceLibraryReference(file), undefined);
  }
});
