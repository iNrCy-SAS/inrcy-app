import assert from "node:assert/strict";
import test from "node:test";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";

const ACCOUNT = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const siteVideo = { id: "site-video", user_id: ACCOUNT, bucket_name: "booster", storage_path: `${ACCOUNT}/site-assets/video.mp4`, source: "site_asset" };
const upload = { id: "uploaded-video", user_id: ACCOUNT, bucket_name: "inrcy-pro-media", storage_path: `users/${ACCOUNT}/video/upload.mp4`, source: "site_upload" };
type Row = typeof siteVideo;

function harness(rows: Row[], protectedUsage = false) {
  const removed: Array<{ bucket: string; paths: string[] }> = [];
  const deleted: string[] = [];
  const scopes: Array<{ table: string; column: string; value: unknown }> = [];
  const client = {
    from(table: string) {
      let deleting = false;
      const filters: Array<(row: Record<string, unknown>) => boolean> = [];
      const query = {
        select() { return query; }, delete() { deleting = true; return query; }, limit() { return query; },
        eq(column: string, value: unknown) { scopes.push({ table, column, value }); filters.push(row => row[column] === value); return query; },
        in(column: string, values: unknown[]) { filters.push(row => values.includes(row[column])); return query; },
        then(resolve: (result: unknown) => unknown) {
          const candidates = table === "pro_media_library" ? rows
            : table === "inr_agent_actions" && protectedUsage ? [{ id: "pending-publication", user_id: ACCOUNT, title: "Publication prévue", status: "scheduled", payload: { mediaId: siteVideo.id } }] : [];
          const found = candidates.filter(row => filters.every(filter => filter(row)));
          if (deleting) deleted.push(...found.map(row => row.id));
          return resolve({ data: found, error: null });
        },
      };
      return query;
    },
    storage: { from: (bucket: string) => ({ remove: async (paths: string[]) => { removed.push({ bucket, paths }); return { error: null }; } }) },
  };
  const load = runtimeModules({
    "next/server": { NextResponse: { json: (body: unknown, init?: ResponseInit) => Response.json(body, init) } },
    "@/lib/requireUser": { requireUser: async () => ({ activeUserId: ACCOUNT, errorResponse: null }) },
    "@/lib/supabaseAdmin": { supabaseAdmin: client },
    "@/lib/mediaImageRecoverySummary": {}, "@/lib/mediaLibraryContentUrl": {},
    "@/lib/inrAgentVideoContextCache": { loadInrAgentVideoDerivativePaths: async () => new Map() },
    "@/lib/mediaLibraryOptimizationPolicy": { MEDIA_LIBRARY_OPTIMIZATION_JOB_TYPES: [] }, "@/lib/mediaMetadataTransfer": {},
  });
  const route = load<{ DELETE: (request: Request) => Promise<Response> }>("app/api/media-library/items/route.ts");
  const remove = (ids: string[], force = false, extra: Record<string, unknown> = {}) => route.DELETE(new Request("https://fixture.invalid/api/media-library/items", {
    method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids, force, ...extra }),
  }));
  return { remove, removed, deleted, scopes };
}

test("an account-owned legacy site asset can be deleted individually from its exact booster namespace", async () => {
  const h = harness([siteVideo]);
  const response = await h.remove([siteVideo.id]);
  assert.equal(response.status, 200); assert.deepEqual(await response.json(), { ok: true, deleted: 1 });
  assert.deepEqual(h.removed, [{ bucket: "booster", paths: [siteVideo.storage_path] }]);
  assert.deepEqual(h.deleted, [siteVideo.id]);
  assert.ok(h.scopes.filter(value => value.table === "pro_media_library").every(value => value.column === "user_id" && value.value === ACCOUNT));
});

test("bulk deletion supports mixed site assets and uploaded media without deriving storage paths from the request", async () => {
  const h = harness([siteVideo, upload]);
  const response = await h.remove([siteVideo.id, upload.id], false, { storage_path: `users/${OTHER}/private.mp4`, bucket: "another-bucket" });
  assert.equal(response.status, 200); assert.deepEqual(await response.json(), { ok: true, deleted: 2 });
  assert.deepEqual(h.removed, [{ bucket: "booster", paths: [siteVideo.storage_path] }, { bucket: "inrcy-pro-media", paths: [upload.storage_path] }]);
  assert.deepEqual(h.deleted, [siteVideo.id, upload.id]);
});

test("used site assets retain the native explicit confirmation before storage or row deletion", async () => {
  const h = harness([siteVideo], true);
  const blocked = await h.remove([siteVideo.id]);
  assert.equal(blocked.status, 409); assert.equal((await blocked.json()).requiresConfirmation, true);
  assert.deepEqual(h.removed, []); assert.deepEqual(h.deleted, []);
  assert.equal((await h.remove([siteVideo.id], true)).status, 200);
  assert.equal(h.removed.length, 1); assert.deepEqual(h.deleted, [siteVideo.id]);
});

test("foreign accounts, unrelated booster paths, other buckets and malformed names never widen the delete scope", async () => {
  for (const patch of [
    { storage_path: `${OTHER}/site-assets/video.mp4` }, { storage_path: `${ACCOUNT}-suffix/site-assets/video.mp4` },
    { storage_path: `${ACCOUNT}/publication/video.mp4` }, { bucket_name: "other-bucket" }, { source: "other-source" },
    { storage_path: `${ACCOUNT}/site-assets/../other.mp4` }, { storage_path: `${ACCOUNT}/site-assets/%2e%2e/other.mp4` },
    { storage_path: `${ACCOUNT}/site-assets/\\other.mp4` }, { storage_path: `${ACCOUNT}/site-assets//other.mp4` },
    { storage_path: `${ACCOUNT}/site-assets/` },
  ]) {
    const h = harness([upload, { ...siteVideo, ...patch }]);
    assert.equal((await h.remove([upload.id, siteVideo.id], true)).status, 403, JSON.stringify(patch));
    assert.deepEqual(h.removed, [], "Validate the entire batch before touching any object"); assert.deepEqual(h.deleted, []);
  }
  const foreign = harness([{ ...siteVideo, user_id: OTHER, storage_path: `${OTHER}/site-assets/video.mp4` }]);
  assert.equal((await foreign.remove([siteVideo.id], true)).status, 404); assert.deepEqual(foreign.removed, []);
});

test("temporary generated drafts remain protected and empty IDs cause no storage mutation", async () => {
  const h = harness([{ ...siteVideo, source: "ai_media_generation_draft" }]);
  assert.equal((await h.remove([siteVideo.id], true)).status, 409);
  assert.equal((await h.remove([])).status, 400); assert.deepEqual(h.removed, []); assert.deepEqual(h.deleted, []);
});
