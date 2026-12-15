import assert from "node:assert/strict";
import test from "node:test";
import { runtimeModules } from "./runtime-module-loader.mts";

const load = runtimeModules();
const schedule = load<typeof import("../../app/dashboard/agent/_lib/agent.schedule.ts")>("app/dashboard/agent/_lib/agent.schedule.ts");
const preview = load<typeof import("../../app/dashboard/agent/_lib/agent.publish-preview.ts")>("app/dashboard/agent/_lib/agent.publish-preview.ts");
const media = (id: string) => ({ id, kind: "image", url: `https://fixture.invalid/${id}.jpg` });
const a = media("original"), b = media("second"), c = media("third");
const action = (galleries: Record<string, unknown[]>) => ({ id: "fixture", automationKey: "publish", actionType: "publication", targetTool: "booster",
  title: "Publication", summary: "Sujet", previewText: "Sujet", targetChannels: Object.keys(galleries), targetThemes: [], recipients: [], imageAssets: [a],
  payload: { imagesByChannel: galleries, mediaModeByChannel: Object.fromEntries(Object.keys(galleries).map(channel => [channel, "images"])) },
  validationRequired: true, executionPolicy: "manual_validation", status: "pending_validation", scheduledFor: null, preparedAt: null, createdAt: null,
}) as Parameters<typeof schedule.updateScheduledEditPublishMedia>[0];
const images = (value: ReturnType<typeof action>, channel: Parameters<typeof preview.getPublishMediaRecords>[1]) => preview.getPublishMediaRecords(value, channel).map(item => item.id);

test("adding image two everywhere keeps each original and is idempotent on its source", () => {
  const source = action({ siteWeb: [a, b], facebook: [a], gmb: [a] });
  const before = structuredClone(source);
  const next = schedule.updateScheduledEditPublishMedia(source, "siteWeb", b, 1, "append", ["siteWeb", "facebook", "gmb"]);
  assert.deepEqual(images(next, "siteWeb"), ["original", "second"]);
  assert.deepEqual(images(next, "facebook"), ["original", "second"]);
  assert.deepEqual(images(next, "gmb"), ["original"]);
  const repeat = schedule.updateScheduledEditPublishMedia(next, "siteWeb", b, 1, "append", ["siteWeb", "facebook", "gmb"]);
  assert.deepEqual(repeat, next);
  assert.deepEqual(source, before);
});

test("video to image replacement clears video mirrors while keeping an untouched video destination", () => {
  const video = { id: "clip", kind: "video", type: "video/mp4", url: "https://fixture.invalid/clip.mp4" };
  const source = action({ siteWeb: [], youtube: [] });
  source.payload = { ...source.payload, video, videoAsset: video, media: video, mediaType: "video", videoKey: "old-job",
    publishPayload: { video, videoAsset: video, media: video, mediaType: "video", videoKey: "old-job" },
    mediaModeByChannel: { site_web: "video", youtube_shorts: "video" }, videoByChannel: { site_web: video, youtube_shorts: video },
    imagesByChannel: { site_web: [], youtube_shorts: [] }, mediaFormatVariants: { kind: "video" },
  };
  const plan = schedule.planScheduledEditPublishMedia(source, "siteWeb", b, 0, "replace", ["siteWeb", "youtube"]);
  assert.deepEqual(plan.appliedChannels, ["siteWeb"]);
  assert.deepEqual(plan.skippedChannels, [{ channel: "youtube", code: "video_required" }]);
  const next = schedule.updateScheduledEditPublishMedia(source, "siteWeb", b, 0, "replace", ["siteWeb", "youtube"]);
  for (const boundary of [next.payload, next.payload.publishPayload as Record<string, unknown>]) {
    assert.equal(boundary.video, null); assert.equal(boundary.videoAsset, null); assert.equal(boundary.videoKey, null);
    assert.equal((boundary.media as { id: string }).id, b.id); assert.equal(boundary.mediaType, "image");
    assert.equal(boundary.mediaFormatVariants, null);
  }
  assert.equal(preview.extractPublishMediaPreview(next, "siteWeb").kind, "image");
  assert.equal(preview.extractPublishMediaPreview(next, "youtube").kind, "video");
});

test("append leaves video intact and Reel requires an explicit compatible placement", () => {
  const source = action({ facebook: [a], instagram: [a] });
  source.payload.instagramPublicationSettings = { placement: "reel" };
  const plan = schedule.planScheduledEditPublishMedia(source, "facebook", b, 0, "append", ["facebook", "instagram"]);
  assert.deepEqual(plan.appliedChannels, ["facebook"]);
  assert.deepEqual(plan.skippedChannels, [{ channel: "instagram", code: "video_required" }]);
});

test("scheduled legacy video without channel maps survives on video-only keepers", () => {
  const clip = { id: "legacy", kind: "video", type: "video/mp4", url: "https://fixture.invalid/legacy.mp4" };
  const source = action({ siteWeb: [], youtube: [], dailymotion: [] });
  source.imageAssets = [clip];
  source.payload = { video: clip, media: clip, publishPayload: { video: clip, media: clip } };
  const next = schedule.updateScheduledEditPublishMedia(source, "siteWeb", b, 0, "replace", ["siteWeb", "youtube", "dailymotion"]);
  assert.equal(preview.extractPublishMediaPreview(next, "siteWeb").kind, "image");
  for (const channel of ["youtube", "dailymotion"] as const) {
    assert.equal(preview.extractPublishMediaPreview(next, channel).kind, "video");
    assert.equal(preview.getPublishMediaRecords(next, channel)[0].id, "legacy");
  }
});

test("explicit second-slot replacement never clamps to an unrelated first image", () => {
  const source = action({ siteWeb: [a, b, c], facebook: [a], instagram: [c, a] });
  const next = schedule.updateScheduledEditPublishMedia(source, "siteWeb", b, 1, "replace", ["siteWeb", "facebook", "instagram"]);
  assert.deepEqual(images(next, "siteWeb"), ["original", "second", "third"]);
  assert.deepEqual(images(next, "facebook"), ["original"]);
  assert.deepEqual(images(next, "instagram"), ["third", "second"]);
});

test("scheduled removal by identity keeps the draft isolated, including a sibling date and an unrelated item at the same index", () => {
  const source = action({ site_web: [a, b, c], facebook: [b, a, b], instagram: [a, c], gmb: [b], linkedin: [b] });
  source.targetChannels = ["site_web", "facebook", "instagram", "gmb"];
  source.payload.images = [a, b];
  source.payload.publishPayload = { images: [a, b], mediaAssets: [b, c] };
  const before = structuredClone(source);
  const channels: Parameters<typeof schedule.updateScheduledEditPublishMedia>[5] = ["siteWeb", "facebook", "instagram", "gmb", "linkedin"];
  const plan = schedule.planScheduledEditPublishMedia(source, "siteWeb", null, 1, "remove", channels, b);
  assert.deepEqual(plan, { appliedChannels: ["siteWeb", "facebook", "gmb"], unchangedChannels: ["instagram"], skippedChannels: [] });
  const next = schedule.updateScheduledEditPublishMedia(source, "siteWeb", null, 1, "remove", channels, b);
  assert.deepEqual(images(next, "siteWeb"), [a.id, c.id]);
  assert.deepEqual(images(next, "facebook"), [a.id]);
  assert.deepEqual(images(next, "instagram"), [a.id, c.id]);
  assert.deepEqual(images(next, "gmb"), []);
  assert.deepEqual(images(next, "linkedin"), [b.id]);
  assert.equal(next.payload.scheduledMediaRevisionRequested, true);
  const nested = next.payload.publishPayload as Record<string, unknown>;
  assert.deepEqual(next.payload.images, [a]);
  assert.deepEqual(nested.images, [a]);
  assert.deepEqual(nested.mediaAssets, [c]);
  assert.equal(schedule.updateScheduledEditPublishMedia(next, "siteWeb", null, 1, "remove", channels, b), next);
  assert.deepEqual(source, before);
});

test("scheduled removal requires the active item even when a different channel still has that media", () => {
  const source = action({ siteWeb: [a, b], instagram: [c, a] });
  for (const target of [undefined, null, {}, c]) {
    const plan = schedule.planScheduledEditPublishMedia(source, "siteWeb", null, 1, "remove", ["siteWeb", "instagram"], target);
    assert.deepEqual(plan.appliedChannels, []);
    assert.deepEqual(plan.skippedChannels, [{ channel: "siteWeb", code: "media_slot_missing" }]);
    assert.equal(schedule.updateScheduledEditPublishMedia(source, "siteWeb", null, 1, "remove", ["siteWeb", "instagram"], target), source);
  }
  const local = schedule.updateScheduledEditPublishMedia(source, "siteWeb", null, 1, "remove");
  assert.deepEqual(images(local, "siteWeb"), [a.id]);
  assert.deepEqual(images(local, "instagram"), [c.id, a.id]);
});

test("scheduled removal matches transformed vertical and horizontal previews of the same video", () => {
  const source = action({ site_web: [], youtube_shorts: [], facebook: [], instagram: [a] });
  const clip = { id: "original-clip", type: "video/mp4", url: "https://fixture.invalid/clip.mp4",
    transformedVariants: [{ channel: "site_web", id: "wide", url: "https://fixture.invalid/wide.mp4" },
      { channel: "youtube_shorts", id: "vertical", url: "https://fixture.invalid/tall.mp4" }] };
  const different = { id: "different", type: "video/mp4", url: "https://fixture.invalid/other.mp4" };
  source.payload.mediaModeByChannel = { site_web: "video", youtube_shorts: "video", facebook: "video", instagram: "images" };
  source.payload.videoByChannel = { site_web: clip, youtube_shorts: clip, facebook: different };
  const visible = preview.getPublishMediaRecords(source, "siteWeb")[0];
  assert.equal(visible.id, "wide");
  const next = schedule.updateScheduledEditPublishMedia(source, "siteWeb", null, 0, "remove", ["siteWeb", "youtube", "facebook", "instagram"], visible);
  assert.deepEqual(images(next, "siteWeb"), []);
  assert.deepEqual(images(next, "youtube"), []);
  assert.deepEqual(images(next, "facebook"), ["different"]);
  assert.deepEqual(images(next, "instagram"), [a.id]);
});
