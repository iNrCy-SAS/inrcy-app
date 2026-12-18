import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { runtimeModules } from "./runtime-module-loader.mts";
import type { PublicationMediaApplication } from "../../lib/publicationMediaApplication.ts";

type Row = Record<string, unknown>;
type PersistedMediaPayload = Row & {
  media: Row | null;
  imagesByChannel: Record<string, Row[]>;
  videoByChannel: Record<string, Row | null>;
  mediaModeByChannel: Record<string, string>;
  mediaFormatVariantsByChannel: Record<string, Row>;
  imagesByPlacement: Record<string, Record<string, Row[]>>;
  publishPayload?: PersistedMediaPayload;
};
type SavedRevision = { accountId: string; payload: PersistedMediaPayload; imageAssets: unknown[] };
type MediaResponse = Row & { mediaApplication?: PublicationMediaApplication; saved?: boolean; code?: string };
const image = (id: string) => ({ id, kind: "image", type: "image/jpeg", url: `https://fixture.invalid/${id}.jpg` });
const a = image("original"), b = image("second");
const video = { id: "clip", kind: "video", type: "video/mp4", url: "https://fixture.invalid/clip.mp4" };
const removeEverywhere = { removeMedia: true, media: null, mediaOperation: "remove", applyToAllChannels: true, removalTarget: b };

function harness(payload: Row, channels: string[], options: { denied?: string[]; missing?: boolean; conflict?: boolean } = {}) {
  let action: Row = { id: "action", automationKey: "publish", actionType: "publication", targetTool: "booster", targetChannels: channels,
    payload: structuredClone(payload), imageAssets: payload.images || [], updatedAt: "revision-one" };
  const saved: SavedRevision[] = [], permissions: Row[] = [], filters: Row = {};
  const source = readFileSync(new URL("../../app/api/agent/actions/route.ts", import.meta.url), "utf8");
  const ast = ts.createSourceFile("route.ts", source, ts.ScriptTarget.Latest, true);
  const stubs: Row = {};
  for (const declaration of ast.statements) if (ts.isImportDeclaration(declaration)) stubs[(declaration.moduleSpecifier as ts.StringLiteral).text] = {};
  for (const pure of ["./actionPublishDraft.foundations", "@/lib/mediaRules", "@/lib/publicationMediaApplication", "@/lib/inrAgentPublicationPlacement", "@/lib/premiumSocialTypes"]) delete stubs[pure];
  Object.assign(stubs, {
    "next/server": { NextResponse: { json: (body: unknown, init?: ResponseInit) => Response.json(body, init) } },
    "@/lib/requireUser": { requireUser: async () => ({ authUserId: "ordinary-owner", activeUserId: "establishment" }) },
    "@/lib/dashboardEditionServer": { getDashboardEditionForAuthUser: async () => "premium" },
    "@/lib/inrAgentActions": { sanitizeInrAgentActionStatus: () => null, rowToInrAgentAction: (row: Row) => row },
    "@/lib/supabaseAdmin": { supabaseAdmin: { from: (table: string) => {
      assert.equal(table, "inr_agent_actions");
      return { select() { return this; }, eq(key: string, value: unknown) { filters[key] = value; return this; },
        async single() { return { data: options.missing ? null : action, error: null }; } };
    } } },
    "@/lib/premiumSocialAccess": { hasPremiumSocialAccess: async (accountId: string, target: string[], actor: string) => {
      permissions.push({ accountId, target, actor }); return !target.some(channel => options.denied?.includes(channel));
    } },
    "@/lib/inrAgentPublicationRevisionServer": { saveInrAgentPublicationRevision: async (args: SavedRevision) => {
      if (options.conflict) throw Object.assign(new Error("publication changed"), { status: 409 });
      assert.equal(args.accountId, "establishment"); saved.push(args);
      action = { ...action, payload: args.payload, imageAssets: args.imageAssets, updatedAt: "revision-two" }; return action;
    } },
    "@/lib/inrAgentMediaPreview": { refreshImageAssetUrls: async (assets: unknown) => assets, refreshPublishMediaUrl: async (asset: unknown) => asset,
      refreshPublishPayloadMediaUrls: async (payload: unknown) => payload },
  });
  const route = runtimeModules(stubs)<typeof import("../../app/api/agent/actions/route.ts")>("app/api/agent/actions/route.ts");
  return { saved, permissions, filters, patch: async (body: Row = {}) => {
    const response = await route.PATCH(new Request("https://fixture.invalid/api/agent/actions", { method: "PATCH", body: JSON.stringify({
      actionId: "action", editType: "publish_channel_media", channel: channels[0], media: b, mediaOperation: "append", mediaIndex: 1,
      applyToAllChannels: true, ...body,
    }) }));
    assert.ok(response);
    return { status: response.status, body: await response.json() as MediaResponse };
  } };
}

test("ordinary account adds image two only to compatible publication channels, with idempotent source and exact results", async () => {
  const h = harness({ imagesByChannel: { site_web: [a, b], facebook: [a], gmb: [a], youtube_shorts: [] },
    mediaModeByChannel: { site_web: "images", facebook: "images", gmb: "images", youtube_shorts: "video" }, videoByChannel: { youtube_shorts: video } }, ["site_web", "facebook", "gmb", "youtube_shorts"]);
  const result = await h.patch(); assert.equal(result.status, 200);
  assert.deepEqual(result.body.mediaApplication, { appliedChannels: ["facebook"], unchangedChannels: ["site_web"],
    skippedChannels: [{ channel: "gmb", code: "image_limit" }, { channel: "youtube_shorts", code: "video_required" }] });
  assert.deepEqual(h.filters, { id: "action", user_id: "establishment" });
  const payload = h.saved[0].payload;
  assert.deepEqual(payload.imagesByChannel.site_web.map((media: Row) => media.id), ["original", "second"]);
  assert.deepEqual(payload.imagesByChannel.facebook.map((media: Row) => media.id), ["original", "second"]);
  assert.equal(payload.videoByChannel.youtube_shorts?.id, "clip");
  assert.equal((await h.patch()).body.saved, false); assert.equal(h.saved.length, 1);
});

test("second-slot replacement keeps image one on shorter channels and preserves longer galleries", async () => {
  const h = harness({ imagesByChannel: { site_web: [a, b], facebook: [a], instagram: [a, a, a] },
    mediaModeByChannel: { site_web: "images", facebook: "images", instagram: "images" } }, ["site_web", "facebook", "instagram"]);
  const result = await h.patch({ mediaOperation: "replace" }); assert.equal(result.status, 200);
  assert.deepEqual(result.body.mediaApplication?.skippedChannels, [{ channel: "facebook", code: "media_slot_missing" }]);
  assert.deepEqual(h.saved[0].payload.imagesByChannel.facebook.map((media: Row) => media.id), ["original"]);
  assert.deepEqual(h.saved[0].payload.imagesByChannel.instagram.map((media: Row) => media.id), ["original", "second", "original"]);
});

test("legacy shared video is materialized for YouTube before an explicit site video-to-image replacement", async () => {
  const payload = { media: video, video, videoAsset: video, videoKey: "old-job", mediaType: "video",
    mediaFormatVariantsByChannel: { siteWeb: { kind: "video" }, youtube: { kind: "video" } },
    imagesByPlacement: { siteWeb: { classic: [a] }, youtube: { classic: [video] } },
    publishPayload: { video, videoAsset: video, media: video, mediaType: "video", videoKey: "old-job" } };
  const h = harness(payload, ["site_web", "youtube_shorts"]);
  const result = await h.patch({ mediaOperation: "replace", mediaIndex: 0 }); assert.equal(result.status, 200);
  assert.deepEqual(result.body.mediaApplication?.appliedChannels, ["site_web"]);
  assert.deepEqual(result.body.mediaApplication?.skippedChannels, [{ channel: "youtube_shorts", code: "video_required" }]);
  for (const boundary of [h.saved[0].payload, h.saved[0].payload.publishPayload]) {
    assert.ok(boundary);
    assert.equal(boundary.video, null); assert.equal(boundary.videoAsset, null); assert.equal(boundary.videoKey, null);
    assert.equal(boundary.mediaType, "image"); assert.equal(boundary.media?.id, "second");
    assert.equal(boundary.videoByChannel.youtube_shorts?.id, "clip"); assert.equal(boundary.mediaModeByChannel.youtube_shorts, "video");
    assert.equal(boundary.mediaFormatVariantsByChannel.siteWeb, undefined); assert.equal(boundary.mediaFormatVariantsByChannel.youtube.kind, "video");
    assert.equal(boundary.imagesByPlacement.siteWeb, undefined); assert.equal(boundary.imagesByPlacement.youtube.classic[0].id, "clip");
  }
});

test("protected destinations keep their access checks without blocking ordinary compatible channels", async () => {
  const h = harness({ imagesByChannel: { facebook: [a], bluesky: [a], snapchat: [a] } }, ["facebook", "bluesky", "snapchat"], { denied: ["bluesky", "snapchat"] });
  const result = await h.patch(); assert.equal(result.status, 200);
  assert.deepEqual(result.body.mediaApplication?.skippedChannels, [{ channel: "snapchat", code: "premium_required" }]);
  assert.deepEqual(h.permissions, [{ accountId: "establishment", target: ["snapchat"], actor: "ordinary-owner" }]);
  assert.deepEqual(result.body.mediaApplication?.appliedChannels, ["facebook", "bluesky"]);
  assert.equal(h.saved[0].payload.imagesByChannel.bluesky.length, 2);
  assert.equal(h.saved[0].payload.imagesByChannel.snapchat.length, 1);
});

test("append never converts an existing video and explicit image replacement preserves its selected video-only format", async () => {
  const h = harness({ media: video, video, videoAsset: video,
    imagesByChannel: { site_web: [a], facebook: [] }, mediaModeByChannel: { site_web: "images", facebook: "video" }, videoByChannel: { facebook: video } }, ["site_web", "facebook"]);
  const result = await h.patch(); assert.equal(result.status, 200);
  assert.deepEqual(result.body.mediaApplication?.appliedChannels, ["site_web"]);
  assert.deepEqual(result.body.mediaApplication?.skippedChannels, [{ channel: "facebook", code: "media_type_conflict" }]);
  assert.equal(h.saved[0].payload.videoByChannel.facebook?.id, "clip"); assert.equal(h.saved[0].payload.mediaModeByChannel.facebook, "video");
  const reel = harness({ video, facebookPublicationSettings: { placement: "reel" } }, ["facebook"]);
  const blocked = await reel.patch({ mediaOperation: "replace", mediaIndex: 0 });
  assert.equal(blocked.status, 409); assert.equal(blocked.body.code, "video_required"); assert.equal(reel.saved.length, 0);
});

test("the same original with an explicit crop is still a real replacement, without touching neighbours", async () => {
  const h = harness({ imagesByChannel: { facebook: [a, b] }, mediaModeByChannel: { facebook: "images" } }, ["facebook"]);
  const result = await h.patch({ mediaOperation: "replace", mediaIndex: 0, media: { ...a, imageMeta: { rotation: 90 } } });
  assert.equal(result.status, 200); assert.equal(h.saved.length, 1);
  assert.equal(h.saved[0].payload.imagesByChannel.facebook[1].id, b.id);
});

test("all-ineligible, missing ownership and stale revisions cannot report or persist success", async () => {
  const full = harness({ imagesByChannel: { gmb: [a] } }, ["gmb"]);
  const blocked = await full.patch(); assert.equal(blocked.status, 409); assert.equal(blocked.body.code, "image_limit"); assert.equal(full.saved.length, 0);
  const missing = harness({}, ["facebook"], { missing: true }); assert.equal((await missing.patch()).status, 404); assert.equal(missing.saved.length, 0);
  const stale = harness({}, ["facebook"]); assert.equal((await stale.patch({ expectedUpdatedAt: "stale" })).status, 409); assert.equal(stale.saved.length, 0);
});

test("remove everywhere matches the stored image across positions, signatures and duplicates, never a neighbour", async () => {
  const source = { ...b, bucket: "private", storagePath: "account/image.jpg" };
  const copy = { ...source, url: "https://fixture.invalid/new-signature", id: "other-id" };
  const other = { ...source, bucket: "other-account" };
  const kept = { ...a, originalMetadata: { caption: "Preserved" } };
  const h = harness({
    images: [kept, source],
    imagesByChannel: { site_web: [kept, source], facebook: [copy, kept, copy], instagram: [a, other], gmb: [copy], snapchat: [copy] },
    mediaModeByChannel: { site_web: "images", facebook: "images", instagram: "images", gmb: "images", youtube_shorts: "video", snapchat: "images" },
    videoByChannel: { youtube_shorts: video }, publishPayload: { channels: ["site_web", "facebook"], images: [kept, source] },
  }, ["site_web", "facebook", "instagram", "gmb", "youtube_shorts", "snapchat"], { denied: ["snapchat"] });
  const request = { ...removeEverywhere, removalTarget: { ...source, url: "https://fixture.invalid/preview" } };
  const result = await h.patch(request);
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.mediaApplication, {
    appliedChannels: ["site_web", "facebook", "gmb"], unchangedChannels: ["instagram", "youtube_shorts"],
    skippedChannels: [{ channel: "snapchat", code: "premium_required" }],
  });
  assert.deepEqual(h.filters, { id: "action", user_id: "establishment" });
  for (const payload of [h.saved[0].payload, h.saved[0].payload.publishPayload]) {
    assert.ok(payload);
    assert.deepEqual(payload.images, [kept]);
    assert.deepEqual(payload.imagesByChannel.site_web, [kept]);
    assert.deepEqual(payload.imagesByChannel.facebook, [kept]);
    assert.deepEqual(payload.imagesByChannel.instagram, [a, other]);
    assert.deepEqual(payload.imagesByChannel.snapchat, [copy]);
    assert.deepEqual(payload.imagesByChannel.gmb, []);
    assert.equal(payload.mediaModeByChannel.gmb, "none");
    assert.deepEqual(payload.videoByChannel.youtube_shorts, video);
  }
  assert.equal((await h.patch(request)).status, 409);
  assert.equal(h.saved.length, 1);
});

test("remove everywhere rejects unknown sources, missing identities, shifted indices and stale revisions before writing", async () => {
  const h = harness({ imagesByChannel: { site_web: [a, b], facebook: [b, a] } }, ["site_web", "facebook"]);
  for (const invalid of [{ channel: "instagram" }, { removalTarget: null }, { removalTarget: {} }, { removalTarget: a },
    { mediaIndex: -1 }, { mediaIndex: null }, { mediaIndex: 1.2 }, { mediaIndex: 2 }, { expectedUpdatedAt: "stale" }]) {
    assert.equal((await h.patch({ ...removeEverywhere, ...invalid })).status, 409);
  }
  assert.equal(h.saved.length, 0);
  const denied = harness({ imagesByChannel: { snapchat: [a, b], facebook: [b] } }, ["snapchat", "facebook"], { denied: ["snapchat"] });
  assert.equal((await denied.patch(removeEverywhere)).status, 403);
  assert.equal(denied.saved.length, 0);
  assert.equal((await h.patch({ ...removeEverywhere, removalTarget: undefined, applyToAllChannels: false })).status, 200);
  assert.deepEqual(h.saved[0].payload.imagesByChannel.site_web.map(item => item.id), [a.id]);
  assert.deepEqual(h.saved[0].payload.imagesByChannel.facebook, [b, a]);
});

test("remove everywhere follows the original video behind a variant and keeps other videos and images", async () => {
  const independent = { ...video, id: "other", url: "https://fixture.invalid/independent.mp4" };
  const h = harness({
    video, videoAsset: video, videoKey: "old",
    videoByChannel: { youtube_shorts: independent },
    imagesByChannel: { instagram: [a] },
    mediaModeByChannel: { site_web: "video", facebook: "video", youtube_shorts: "video", instagram: "images" },
    publishPayload: { video, videoAsset: video, videoKey: "old" },
  }, ["site_web", "facebook", "youtube_shorts", "instagram"]);
  const result = await h.patch({ ...removeEverywhere, mediaIndex: 0, removalTarget: { ...independent, originalVideo: video } });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.mediaApplication?.appliedChannels, ["site_web", "facebook"]);
  for (const payload of [h.saved[0].payload, h.saved[0].payload.publishPayload]) {
    assert.ok(payload);
    assert.equal(payload.mediaModeByChannel.site_web, "none");
    assert.equal(payload.videoByChannel.facebook, null);
    assert.deepEqual(payload.videoByChannel.youtube_shorts, independent);
    assert.deepEqual(payload.imagesByChannel.instagram, [a]);
    assert.equal(payload.video, null);
    assert.equal(payload.videoKey, null);
  }
});
