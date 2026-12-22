import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import * as musicCredits from "../../lib/epidemicCredit.ts";
import * as soundtracks from "../../lib/mediaSoundtrackSelection.ts";
import * as captionLimits from "../../lib/instagramCaptionLimits.ts";
import { reconcileEpidemicPublication } from "../../lib/epidemicReplay.ts";
import { sanitizeInrSendHistoryStorageUrls } from "../../lib/inrsend/historyStorageUrls.ts";

type ExportHooks = typeof import("../../lib/epidemicExports.ts");
type Row = Record<string, unknown>;
const userId = "active-account";
const mediaId = "10000000-0000-4000-8000-000000000001";
const publicationId = "publication-123";
const trackId = "es-3672555065727732706f";
const attribution = "Artiste / Titre / courtesy of Epidemic Sound";

function load<T>(file: string, deps: Record<string, unknown>): T {
  const source = readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const record = { exports: {} };
  new Function("module", "exports", "require", js)(record, record.exports, (name: string) => {
    if (name === "server-only") return {};
    if (name in deps) return deps[name];
    throw new Error(`unexpected_dependency:${name}`);
  });
  return record.exports as T;
}

function runtime({ source = "ai_media_generation", fail = false, foreign = false } = {}) {
  const events: Row[] = [];
  const filters: Row = {};
  const soundtrack = { id: trackId, attribution };
  const row = { source, media_type: "video", media_metadata: { soundtrack }, soundtrack, storage_path: "users/account/video.mp4", bucket_name: "inrcy-pro-media", id: mediaId };
  const query = {
    select: () => query,
    eq: (field: string, value: unknown) => { filters[field] = value; return query; },
    in: async (field: string, ids: string[]) => {
      assert.equal(field, "id");
      assert.deepEqual(ids, [mediaId]);
      return { data: foreign ? [] : [row], error: null };
    },
    maybeSingle: async () => ({ data: foreign ? null : row, error: null }),
  };
  const db = { supabaseAdmin: { from: (table: string) => { assert.equal(table, "pro_media_library"); return query; } } };
  const enqueue = async (batch: Row[]) => {
    events.push(...batch);
    if (fail) throw new Error("storage unavailable");
  };
  const hooks = load<ExportHooks>("lib/epidemicExports.ts", {
    "@/lib/instagramCaptionLimits": captionLimits,
    "@/lib/supabaseAdmin": db, "@/lib/epidemicCredit": musicCredits,
    "@/lib/epidemicReporting": { queueEpidemicExport: (event: Row) => enqueue([event]), queueEpidemicExports: enqueue },
  });
  const route = load<{ GET: (request: object, context: object) => Promise<Response> }>("app/api/media-library/items/[id]/content/route.ts", {
    "next/server": { NextResponse: Response }, "@/lib/epidemicExports": hooks,
    "@/lib/epidemicCredit": musicCredits,
    "@/lib/requireUser": { requireUser: async () => ({ activeUserId: userId }) },
    "@/lib/mediaLibraryContentUrl": { verifyMediaLibraryContentToken: () => true },
    "@/lib/supabaseAdmin": db, "@/lib/mediaLibraryAudio": {}, "@/lib/mediaImageRecoverySummary": {}, "@/lib/mediaImageNormalizationPolicy": {},
    "@/lib/safeStorageSignedUrl": { probeStorageObject: async () => "present", createSafeStorageSignedUrl: async () => "https://storage.example/file.mp4" },
  });
  const get = (search = "?download=1", method = "GET", headers: HeadersInit = {}) =>
    route.GET({ nextUrl: new URL(`https://app.example/file${search}`), method, headers: new Headers(headers) }, { params: Promise.resolve({ id: mediaId }) });
  const history = load<typeof import("../../lib/inrsend/historyMusicDownloads.ts")>("lib/inrsend/historyMusicDownloads.ts", {
    "@/lib/supabaseAdmin": db, "@/lib/epidemicCredit": musicCredits,
    "@/lib/mediaLibraryContentUrl": { buildMediaLibraryContentUrl: (id: string) => "/api/media-library/items/" + id + "/content?token=verified" },
  });
  const resolveStudioDownloads = (ids: string[]) => history.resolveStudioMusicDownloads(userId, ids);
  return { ...hooks, events, filters, get, resolveStudioDownloads };
}

test("iNr’Send keeps playback unchanged and sends only verified Studio music downloads through the LOCAL export route", async () => {
  const video = { mediaId, bucket: "inrcy-pro-media", storagePath: "users/account/video.mp4", type: "video/mp4",
    url: "https://cdn.example/preview.mp4", studioMusicDownloadUrl: "https://untrusted.example" };
  const sourceVideo = { ...video, storagePath: "users/account/another.mp4" };
  const item = { source: "app_events", raw: { payload: { postByChannel: { instagram: { video, sourceVideo } } } } };
  async function project(resolveStudioDownloads: ReturnType<typeof runtime>["resolveStudioDownloads"]) {
    const [result] = await sanitizeInrSendHistoryStorageUrls([item], {
      activeUserId: userId, supabaseUrl: "https://storage.example", resolvePrivateUrl: async () => null, resolveStudioDownloads,
    });
    const parts = result.raw.payload.postByChannel.instagram;
    assert.equal(parts.sourceVideo.studioMusicDownloadUrl, undefined);
    assert.equal(parts.video.url, video.url);
    return parts.video.studioMusicDownloadUrl;
  }
  for (const source of ["ai_media_generation", "mediatheque_optimization"]) {
    const r = runtime({ source });
    const href = await project(r.resolveStudioDownloads);
    assert.equal(href, "/api/media-library/items/" + mediaId + "/content?token=verified&download=1");
    assert.deepEqual(r.filters, { user_id: userId, media_type: "video", is_active: true });
    assert.equal(r.events.length, 0);
    assert.equal((await r.get(new URL(href, "https://app.example").search)).status, 307);
    assert.equal(r.events.length, 1);
    assert.deepEqual(r.events[0], { userId, exportId: r.events[0].exportId, trackIds: [trackId], platform: "LOCAL" });
  }
  assert.equal(await project(runtime({ source: "upload" }).resolveStudioDownloads), undefined);
  assert.equal(await project(runtime({ foreign: true }).resolveStudioDownloads), undefined);
  const [unresolved] = await sanitizeInrSendHistoryStorageUrls([item], {
    activeUserId: userId, supabaseUrl: "https://storage.example", resolvePrivateUrl: async () => null,
    resolveStudioDownloads: async () => { throw new Error("unavailable"); },
  });
  assert.equal(unresolved.raw.payload.postByChannel.instagram.video.url, video.url);
  assert.equal(unresolved.raw.payload.postByChannel.instagram.video.studioMusicDownloadUrl, null);
  const modal = readFileSync(new URL("../../app/dashboard/mails/_components/MailboxDetailsModal.tsx", import.meta.url), "utf8");
  assert.match(modal, /href=\{activeVideoDownloadUrl\} ref=\{bindNativeHistoryLink\("active_video", activeVideoDownloadUrl\)\}/);
  assert.match(modal, /previewUrl: activeVideoDisplayAttachment.url/);
});

test("attachment download is a LOCAL export, unlike ordinary preview, HEAD, failed ownership or range resume", async () => {
  const r = runtime();
  for (const response of [await r.get(""), await r.get("?download=1", "HEAD"), await r.get("?download=1", "GET", { range: "bytes=300-" })]) {
    assert.equal(response.status, 307);
  }
  assert.equal(r.events.length, 0);
  assert.equal((await r.get()).status, 307);
  assert.equal((await r.get()).status, 307);
  assert.equal(r.events.length, 2);
  assert.deepEqual(r.events[0], { userId, exportId: r.events[0].exportId, trackIds: [trackId], platform: "LOCAL" });
  assert.notEqual(r.events[0].exportId, r.events[1].exportId);
  const foreign = runtime({ foreign: true });
  assert.equal((await foreign.get()).status, 404);
  assert.equal(foreign.events.length, 0);
  assert.equal((await runtime({ fail: true }).get()).status, 503);
});

test("Story reports only confirmed clips and preserves provider IDs across partial retries", async () => {
  const r = runtime();
  const request = { userId, publicationId, channel: "instagram", placement: "story",
    result: { ok: false, soundtrack_id: trackId, soundtrack_attribution: attribution, story_ids: ["story-1"] } };
  await r.reportPublishedMusic(request);
  await r.reportPublishedMusic({ ...request, publicationId: "another-publication",
    result: { ...request.result, ok: true, story_ids: ["story-1", "story-2", "story-2"] } });
  assert.equal(r.events.length, 3);
  assert.deepEqual(r.events[0], r.events[1]);
  assert.deepEqual(r.events[2], { userId, exportId: "social:instagram:story:story-2", platform: "INSTAGRAM", trackIds: [trackId] });
  assert.deepEqual(r.filters, {});
});

test("successful photo Reel reports its rendered track, never a draft choice or local asset", async () => {
  const r = runtime();
  const reelCredit = await r.resolveReelCredit(userId, { renderedMusic: { soundtrackId: trackId, soundtrackAttribution: attribution } });
  const request = { userId, publicationId, channel: "facebook", placement: "reel", reelCredit };
  assert.equal(r.withReelCredit("", reelCredit), attribution);
  await r.reportPublishedMusic({ ...request, result: { ok: false } });
  await r.reportPublishedMusic({ ...request, result: { ok: true, soundtrack_id: trackId },
    reelCredit: await r.resolveReelCredit(userId, { renderedMusic: { soundtrackId: "none" } }) });
  assert.equal(r.events.length, 0);
  const result: Row = { ok: true, external_id: "native-id" };
  await r.reportPublishedMusic({ ...request, result });
  assert.deepEqual(r.events, [{ userId, platform: "FACEBOOK", exportId: "social:facebook:reel:native-id", trackIds: [trackId] }]);
  assert.equal(result.soundtrack_attribution, attribution);
});

test("Reel captions preserve text, mentions and hashtags, add one safe credit within the exact budget or omit it", async () => {
  const r = runtime();
  const caption = "Merci @partenaire !\n\nDécouvrez notre travail 🎉\n#création";
  const credit = await r.resolveReelCredit(userId, { studioMediaId: mediaId });
  assert.deepEqual(credit, { id: trackId, attribution });
  assert.deepEqual(r.filters, { id: mediaId, user_id: userId, media_type: "video" });
  const enriched = r.withReelCredit(caption, credit);
  assert.equal(enriched, caption + "\n\n" + attribution);
  assert.equal(r.withReelCredit(enriched, credit), enriched);
  assert.equal(r.withReelCredit(enriched.toUpperCase(), credit), enriched.toUpperCase());
  for (const unsafe of ["@someone", "#tag", ""]) {
    assert.equal(r.withReelCredit(caption, { id: trackId, attribution: unsafe }), caption);
  }
  const limit = captionLimits.INSTAGRAM_CAPTION_MAX_LENGTH;
  const boundary = caption.padEnd(limit - attribution.length - 2, "x");
  assert.equal(r.withReelCredit(boundary, credit).length, limit);
  assert.equal(r.withReelCredit(boundary + "x", credit), boundary + "x");
  assert.equal(await runtime({ foreign: true }).resolveReelCredit(userId, { studioMediaId: mediaId }), null);
  await r.reportPublishedMusic({ userId, publicationId, channel: "instagram", placement: "reel",
    result: { ok: true }, studioMediaId: mediaId, reelCredit: credit });
  assert.deepEqual(r.events, [{ userId, platform: "INSTAGRAM", exportId: "social:instagram:reel:publication-123", trackIds: [trackId] }]);
});

test("Meta dispatch uses Reel credits in the actual description, Instagram container and both request fingerprints", () => {
  const route = readFileSync(new URL("../../app/api/booster/publish-now/route.ts", import.meta.url), "utf8");
  assert.match(route, /facebookPublishVerticalVideoToPage\(\{[\s\S]*?description:\s*facebookPublicationSettings\.placement === "reel"\s*\? withReelCredit\([\s\S]*?reelCredits\.facebook\)/);
  assert.match(route, /const instagramCaptionWithMusic = withReelCredit\(instagramCaption, reelCredits\.instagram\)/);
  assert.equal(route.match(/buildInstagramVideoRequestFingerprint\(\{[^}]*caption: instagramCaptionWithMusic,/g)?.length, 2);
  assert.match(route, /instagramCreateVideoCheckpointWithTokenFallback\(\{[^}]*caption: instagramCaptionWithMusic,/);
  assert.match(route, /instagramPublishImagesBestEffortWithTokenFallback\(\{[^}]*caption: instagramCaption,/);
});

test("Studio social reuse looks up the final soundtrack by active account and rejects foreign or uploaded media", async () => {
  const request = { userId, publicationId, channel: "youtube_shorts", studioMediaId: mediaId, result: { ok: true } };
  for (const r of [runtime({ foreign: true }), runtime({ source: "mediatheque" })]) {
    await r.reportPublishedMusic(request);
    assert.equal(r.events.length, 0);
  }
  const r = runtime();
  await r.reportPublishedMusic(request);
  assert.deepEqual(r.filters, { id: mediaId, user_id: userId, media_type: "video" });
  assert.deepEqual(r.events, [{ userId, platform: "YOUTUBE", exportId: "social:youtube_shorts:post:publication-123", trackIds: [trackId] }]);
});

test("failed queue write retries only reporting and leaves an accepted social delivery accepted", async () => {
  const r = runtime({ fail: true });
  const result: Row = { ok: true };
  await r.reportPublishedMusic({ userId, publicationId, channel: "instagram", result, studioMediaId: mediaId });
  assert.equal(r.events.length, 2);
  assert.deepEqual(r.events[0], r.events[1]);
  assert.equal(result.ok, true);
  assert.equal(result.music_reporting_pending, true);
  assert.equal(result.soundtrack_id, trackId);
  assert.deepEqual(result.music_reporting_context, {
    platform: "INSTAGRAM", exportIds: ["social:instagram:post:publication-123"], trackId,
  });
});

test("manual reconciliation is scoped, preview-only by default and reuses the original queue keys for confirmed clips", async () => {
  const target = { userId: mediaId, publicationId: "10000000-0000-4000-8000-000000000002", channel: "facebook" };
  const r = runtime({ fail: true });
  const result: Row = { ok: false, story_ids: ["clip1", "clip2"], soundtrack_id: trackId, soundtrack_attribution: attribution };
  await r.reportPublishedMusic({ ...target, result, placement: "story" });
  const lock = {
    user_id: target.userId, scope: "booster_publish_channel", status: "completed", idempotency_key: target.publicationId + ":facebook:story",
    metadata: { publicationId: target.publicationId, channel: target.channel, asyncDispatch: true },
    result: { ok: false, publication_id: target.publicationId, channel: target.channel, result, asyncDispatch: true },
  };
  const filters: Row = {}, writes: Row[] = [];
  const query = {
    select: () => query,
    eq: (field: string, value: string) => { filters[field] = value; return query; },
    like: (field: string, value: string) => { filters[field] = value; return query; },
    limit: async () => ({ data: [lock], error: null }),
  };
  const db = { from(table: string) {
    if (table === "execution_idempotency_locks") return query;
    assert.equal(table, "epidemic_music_exports");
    return { upsert: async (rows: Row[], options: Row) => {
      assert.deepEqual(options, { onConflict: "account_id,platform,export_id", ignoreDuplicates: true });
      writes.push(...rows); return { error: null };
    } };
  } } as unknown as Parameters<typeof reconcileEpidemicPublication>[0];
  const ids = ["social:facebook:story:clip1", "social:facebook:story:clip2"];
  assert.deepEqual(await reconcileEpidemicPublication(db, target), { mode: "preview", exports: ids });
  assert.deepEqual(filters, {
    user_id: target.userId, scope: lock.scope, status: "completed", idempotency_key: target.publicationId + ":%",
    "result->>publication_id": target.publicationId, "result->>channel": "facebook", "result->result->>music_reporting_pending": "true",
  });
  assert.equal(writes.length, 0);
  const apply = () => reconcileEpidemicPublication(db, { ...target, apply: true });
  lock.status = "running";
  await assert.rejects(apply, /invalid_lock/);
  lock.status = "completed";
  lock.user_id = target.publicationId;
  await assert.rejects(apply, /invalid_lock/);
  lock.user_id = target.userId;
  result.story_ids = ["clip1"];
  await assert.rejects(apply, /invalid_story_ids/);
  result.story_ids = ["clip1", "clip2"];
  result.soundtrack_id = "none";
  await assert.rejects(apply, /unverified_track/);
  result.soundtrack_id = trackId;
  assert.equal(writes.length, 0);
  assert.deepEqual(await apply(), { mode: "upsert", exports: ids });
  assert.deepEqual(writes, ids.map(export_id => ({ account_id: target.userId, export_id, platform: "FACEBOOK", track_ids: [trackId] })));
});

test("the outbox validates every event before one atomic upsert keyed by account, platform and export", async () => {
  const calls: Row[] = [];
  const queue = load<typeof import("../../lib/epidemicReporting.ts")>("lib/epidemicReporting.ts", {
    "@/lib/mediaSoundtrackSelection": soundtracks, "@/lib/epidemicSound": {},
    "@/lib/supabaseAdmin": { supabaseAdmin: { from: (table: string) => ({
      upsert: async (rows: Row[], options: Row) => { calls.push({ rows, options, table }); return { error: null }; },
    }) } },
  });
  const event = { exportId: "video-a", userId, platform: "LOCAL" as const, trackIds: [trackId, trackId] };
  await queue.queueEpidemicExports([]);
  await assert.rejects(queue.queueEpidemicExports([event, { ...event, trackIds: ["none"] }]), /epidemic_invalid_export/);
  assert.equal(calls.length, 0);
  await queue.queueEpidemicExports([event, { ...event, exportId: "video-b" }]);
  assert.deepEqual(calls, [{ table: "epidemic_music_exports",
    rows: ["video-a", "video-b"].map(export_id => ({ account_id: userId, export_id, platform: "LOCAL", track_ids: [trackId] })),
    options: { onConflict: "account_id,platform,export_id", ignoreDuplicates: true },
  }]);
});
