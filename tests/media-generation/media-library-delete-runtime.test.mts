import assert from "node:assert/strict";
import test from "node:test";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";

const ACCOUNT = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const siteVideo = { id: "site-video", user_id: ACCOUNT, bucket_name: "booster", storage_path: `${ACCOUNT}/site-assets/video.mp4`, source: "site_asset" };
const upload = { id: "uploaded-video", user_id: ACCOUNT, bucket_name: "inrcy-pro-media", storage_path: `users/${ACCOUNT}/video/upload.mp4`, source: "site_upload" };
type Row = typeof siteVideo;
type DbRow = Record<string, unknown>;
type PublicationFixture = {
  links?: DbRow[];
  schedules?: DbRow[];
  events?: DbRow[];
  failingTable?: string;
  serverLimit?: number;
};

function field(row: DbRow, path: string) {
  return path.split(/\.|->>?/).reduce<unknown>((item, part) => (item as DbRow)?.[part], row) ?? null;
}

function harness(rows: Row[], protectedUsage = false, publications: PublicationFixture = {}) {
  const removed: Array<{ bucket: string; paths: string[] }> = [];
  const deleted: string[] = [];
  const scopes: Array<{ table: string; column: string; value: unknown }> = [];
  const client = {
    from(table: string) {
      let deleting = false;
      const filters: Array<(row: DbRow) => boolean> = [];
      let start = 0;
      let end: number | undefined;
      const query = {
        select() { return query; }, delete() { deleting = true; return query; },
        limit(count: number) { end = count; return query; },
        order() { return query; },
        range(from: number, to: number) { start = from; end = to + 1; return query; },
        eq(column: string, value: unknown) { scopes.push({ table, column, value }); filters.push(row => field(row, column) === value); return query; },
        is(column: string, value: unknown) { filters.push(row => field(row, column) === value); return query; },
        in(column: string, values: unknown[]) {
          assert.ok(values.length <= 40, "Bound REST filter length before sending it");
          filters.push(row => values.includes(field(row, column))); return query;
        },
        then(resolve: (result: unknown) => unknown) {
          if (table === publications.failingTable) return resolve({ data: null, error: { message: "private diagnostic" } });
          const candidates: DbRow[] = table === "pro_media_library" ? rows
            : table === "publication_workspace_media" ? publications.links ?? []
            : table === "inr_agent_scheduled_actions" ? publications.schedules ?? []
            : table === "app_events" ? publications.events ?? []
            : table === "inr_agent_actions" && protectedUsage ? [{ id: "pending-publication", user_id: ACCOUNT, title: "Publication prévue", status: "scheduled", payload: { mediaId: siteVideo.id } }] : [];
          const all = candidates.filter(row => filters.every(filter => filter(row)));
          const found = all.slice(start, publications.serverLimit && !deleting ? Math.min(start + publications.serverLimit, end ?? Infinity) : end);
          if (deleting) deleted.push(...found.map(row => String(row.id)));
          return resolve({ data: found, count: all.length, error: null });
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

const link = (workspaceId: string, mediaId = upload.id, accountId = ACCOUNT) => ({
  workspace_id: workspaceId, media_id: mediaId, publication_workspaces: { account_id: accountId },
  pro_media_library: { user_id: accountId },
});
const schedule = (status = "scheduled", workspaceId = "snapshot") => ({
  id: "action", user_id: ACCOUNT, status,
  payload: { publishPayload: { mediaWorkspaceId: workspaceId, sourceMediaWorkspaceId: "editable" } },
});

test("a workspace-only schedule blocks the entire delete batch even after confirmation", async () => {
  const { getClientUserFacingErrorMessage: display } = runtimeModules()<typeof import("../../lib/userFacingErrors.ts")>("lib/userFacingErrors.ts");
  for (const action of [schedule(), schedule("running"), { ...schedule(), payload: { mediaWorkspaceId: "snapshot" } }]) {
    const h = harness([siteVideo, upload], true, { links: [link("snapshot")], schedules: [action] });
    for (const force of [false, true]) {
      const response = await h.remove([siteVideo.id, upload.id], force);
      assert.equal(response.status, 409);
      const body = await response.json();
      const message = display(new Error(display(body, "Suppression impossible.")), "Suppression impossible.");
      assert.match(message, action.status === "running" ? /fin de la publication/ : /Retirez-le de la publication ou annulez/);
      assert.ok(!body.requiresConfirmation);
    }
    assert.deepEqual(h.removed, []); assert.deepEqual(h.deleted, []);
  }
});

test("recheck the media graph on explicit confirmation, including links on later pages", async () => {
  const links = Array.from({ length: 170 }, (_, i) => link(`old-${i}`, "other-media"));
  const h = harness([siteVideo, upload], true, { links, schedules: [...links.map(item => schedule("scheduled", item.workspace_id)), schedule()] });
  const first = await h.remove([siteVideo.id, upload.id]);
  assert.equal((await first.json()).requiresConfirmation, true);
  links.push(link("snapshot"));
  assert.equal((await h.remove([siteVideo.id, upload.id], true)).status, 409);
  assert.deepEqual(h.removed, []); assert.deepEqual(h.deleted, []);
});

test("a schedule that handed off to the async worker still protects the workspace until it finishes", async () => {
  const event = { type: "publish_async_job", user_id: ACCOUNT, payload: { mediaWorkspaceId: "snapshot" } };
  const h = harness([upload], false, { links: [link("snapshot")], schedules: [schedule("done")], events: [event] });
  const blocked = await h.remove([upload.id], true);
  assert.equal(blocked.status, 409); assert.match((await blocked.json()).error, /fin de la publication/);
  assert.deepEqual(h.removed, []); assert.deepEqual(h.deleted, []);
  event.type = "publish_success";
  assert.equal((await h.remove([upload.id])).status, 200);
  assert.deepEqual(h.deleted, [upload.id]);
});

test("after preparation clears its request, the async parent still protects direct assets without a workspace", async () => {
  for (const finalPayloadBase of [
    { attachments: [{ storagePath: upload.storage_path }] },
    { videoByChannel: { facebook: { mediaId: upload.id } } },
    { images: [{ mediaId: upload.id }] },
    { instagramPublishableUrls: [`/api/media-library/items/${upload.id}/content`] },
  ]) {
    const event = { type: "publish_async_job", user_id: ACCOUNT, payload: { preparationRequest: null, finalPayloadBase } };
    const h = harness([upload], false, { schedules: [schedule("done")], events: [event] });
    const response = await h.remove([upload.id], true);
    assert.equal(response.status, 409);
    assert.match((await response.json()).error, /fin de la publication/);
    assert.deepEqual(h.deleted, []); assert.deepEqual(h.removed, []);
    event.type = "publish_success";
    assert.equal((await h.remove([upload.id], true)).status, 200);
  }
});

test("only active, account-owned channel requests linked to an active parent protect a Story variant", async () => {
  const dispatchRequest = { imagesByChannel: { instagram: [{ storagePath: upload.storage_path }] } };
  const child = (id: string, user_id = ACCOUNT) => ({
    id, user_id, type: "publish_async_channel", payload: { status: "queued", dispatchRequest },
  });
  const story = child("story");
  const parent = {
    id: "parent", user_id: ACCOUNT, type: "publish_async_job",
    payload: { preparationRequest: null, channelEventIds: { instagram: "feed", "instagram:story": story.id, other: "foreign" } },
  };
  const events = [
    parent, { ...child("feed"), payload: { status: "completed", dispatchRequest } },
    story, child("foreign", OTHER), child("unlinked"),
  ];
  const h = harness([upload], false, { schedules: [schedule("done")], events, serverLimit: 1 });
  for (const status of ["queued", "processing"]) {
    story.payload.status = status;
    assert.equal((await h.remove([upload.id], true)).status, 409);
    assert.deepEqual(h.deleted, []); assert.deepEqual(h.removed, []);
  }
  story.payload.status = "failed";
  assert.equal((await h.remove([upload.id], true)).status, 200);
  story.payload.status = "queued";
  parent.type = "publish_success";
  const ended = harness([upload], false, { events });
  assert.equal((await ended.remove([upload.id], true)).status, 200);
});

test("unrelated accounts, obsolete sources and ended schedules do not prevent an explicit deletion", async () => {
  const h = harness([siteVideo, upload], false, {
    links: [link("snapshot"), link("editable"), link("other", upload.id, OTHER), link("unrelated", siteVideo.id)],
    schedules: [
      schedule("cancelled"), schedule("done"), schedule("failed"), schedule("scheduled", "other"),
      schedule("scheduled", "unrelated"), { ...schedule(), user_id: OTHER },
      { ...schedule(), payload: { mediaWorkspaceId: "editable", publishPayload: { mediaWorkspaceId: "replacement", sourceMediaWorkspaceId: "editable" } } },
    ],
    events: [{ type: "publish_async_job", user_id: OTHER, payload: { mediaWorkspaceId: "snapshot" } }],
  });
  assert.equal((await h.remove([upload.id], true)).status, 200);
  assert.deepEqual(h.deleted, [upload.id]);
});

test("an unavailable schedule or workspace check never falls through to forced storage deletion", async () => {
  for (const failingTable of ["publication_workspace_media", "inr_agent_scheduled_actions", "app_events"]) {
    const h = harness([upload], false, { links: [link("snapshot")], schedules: [schedule()], failingTable });
    const response = await h.remove([upload.id], true);
    assert.equal(response.status, 503);
    assert.doesNotMatch(await response.text(), /private diagnostic/);
    assert.deepEqual(h.removed, []); assert.deepEqual(h.deleted, []);
  }
});

test("direct iNr’Agent media remain protected without a workspace, by exact ID or path across channels", async () => {
  for (const publishPayload of [
    { media: { mediaId: upload.id } },
    { mediaAsset: { storage_path: upload.storage_path } },
    { postByChannel: { facebook: { videoAsset: { mediaId: upload.id } } } },
    { postByChannel: { instagram: { imageAsset: { storagePath: upload.storage_path } } } },
    { images: [{ id: upload.id }] },
    { imagesByChannel: { site_web: [{ mediaId: upload.id }] } },
    { imagesByPlacement: { instagram: { story: [{ storage_path: upload.storage_path }] } } },
    { video: { url: `/api/media-library/items/${upload.id}/content?token=fixture` } },
    { videoByChannel: { facebook: { publicUrl: `https://fixtures.invalid/storage/v1/object/sign/inrcy-pro-media/${encodeURIComponent(upload.storage_path)}?token=fixture` } } },
    { videoByChannel: { instagram: { storagePath: upload.storage_path } } },
  ]) {
    const h = harness([upload], false, { schedules: [{ ...schedule(), payload: { publishPayload } }] });
    for (const force of [false, true]) {
      const response = await h.remove([upload.id], force);
      assert.equal(response.status, 409);
      assert.ok(!(await response.json()).requiresConfirmation);
    }
    assert.deepEqual(h.deleted, []); assert.deepEqual(h.removed, []);
  }
});

test("schedules beyond 500 and truncated REST pages cannot be skipped, even on forced bulk deletion", async () => {
  const schedules = Array.from({ length: 528 }, (_, i) => ({
    ...schedule(), id: String(i), payload: { publishPayload: { video: { mediaId: i === 527 ? upload.id : "other" } } },
  }));
  const h = harness([siteVideo, upload], false, { schedules, serverLimit: 13 });
  const response = await h.remove([siteVideo.id, upload.id], true);
  assert.equal(response.status, 409);
  assert.deepEqual(h.deleted, []); assert.deepEqual(h.removed, []);
});

test("an independent duplicate with the same filename and source has no identity match", async () => {
  const duplicate = { ...upload, id: "copy", storage_path: `users/${ACCOUNT}/other/upload.mp4` };
  const h = harness([upload, duplicate], false, {
    links: [link("snapshot")],
    schedules: [{ ...schedule(), payload: { ...schedule().payload, video: { mediaId: upload.id, storagePath: upload.storage_path, name: "upload.mp4" } } }],
  });
  assert.equal((await h.remove([duplicate.id])).status, 200);
  assert.deepEqual(h.deleted, [duplicate.id]);
  assert.deepEqual(h.removed, [{ bucket: upload.bucket_name, paths: [duplicate.storage_path] }]);
});

test("a protected item in the final REST batch prevents all 200 file removals", async () => {
  const rows = Array.from({ length: 200 }, (_, index) => ({
    ...upload, id: `media-${index}`, storage_path: `users/${ACCOUNT}/${index}/video.mp4`,
  }));
  const h = harness(rows, false, {
    links: [link("snapshot", rows[199].id)], schedules: [schedule()],
  });
  assert.equal((await h.remove(rows.map(item => item.id), true)).status, 409);
  assert.deepEqual(h.deleted, []); assert.deepEqual(h.removed, []);
});
