import assert from "node:assert/strict";
import test from "node:test";
import type { PersistedVideoAttachment } from "../../app/api/booster/publish-now/publishNow.foundations.ts";
import type { BoosterVideoTransformedVariant } from "../../lib/boosterVideoTransforms.ts";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";

// Execute the production factory and its real format, variant and policy modules.
const load = runtimeModules();
const { createPublishNowVideoContext } = load<typeof import("../../app/api/booster/publish-now/publishNow.channel-context.ts")>(
  "app/api/booster/publish-now/publishNow.channel-context.ts",
);
const { buildVideoSettingsByChannel } = load<typeof import("../../lib/boosterVideoSettings.ts")>("lib/boosterVideoSettings.ts");

function googleVariant(patch: Partial<BoosterVideoTransformedVariant> = {}): BoosterVideoTransformedVariant {
  return {
    key: "gmb-original-safe_frame",
    channel: "gmb",
    format: "original",
    adaptationMode: "safe_frame",
    publicationProfile: "google_business",
    signature: "original:safe_frame:google_business",
    target: { format: "original", width: null, height: null, aspectRatio: "original", label: "Format original optimisé" },
    publicUrl: "https://media.example.invalid/google-ready.mp4",
    storagePath: "account/google-ready.mp4",
    contentType: "video/mp4",
    size: 5_300_000,
    duration: 22.87,
    width: 720,
    height: 1280,
    frameRate: 30,
    generatedAt: "2026-11-30T10:00:19Z",
    ...patch,
  };
}

function sourceVideo(patch: Partial<PersistedVideoAttachment> = {}): PersistedVideoAttachment {
  return {
    name: "publication.mp4",
    type: "video/mp4",
    size: 3_200_000,
    duration: 22.85,
    url: "https://media.example.invalid/original.mp4",
    publicUrl: "https://media.example.invalid/original.mp4",
    storagePath: "account/original.mp4",
    bucket: "media-originals",
    thumbnailUrl: null,
    thumbnailStoragePath: null,
    thumbnailBucket: null,
    sourceMetadata: {
      width: 478,
      height: 850,
      videoCodec: "h264",
      audioCodec: "aac",
      hasAudio: true,
      frameRate: 30,
      fps: 30,
      containerFormats: ["mov", "mp4"],
      pixelFormat: "yuv420p",
      compatibilityProof: "server_ffmpeg",
    },
    transformedVariants: [googleVariant()],
    ...patch,
  };
}

function googleContext(video: PersistedVideoAttachment | null) {
  return createPublishNowVideoContext({
    publicationVideo: video,
    videoSettingsByChannel: buildVideoSettingsByChannel({ channels: ["gmb"] }),
    selected: ["gmb"],
    mediaModeByChannel: { gmb: "video" },
  });
}

test("a 478x850 original uses its prepared 720x1280 Google derivative in both selection and dispatch map", () => {
  const source = sourceVideo();
  const before = structuredClone(source);
  const context = createPublishNowVideoContext({
    publicationVideo: source,
    videoSettingsByChannel: buildVideoSettingsByChannel({ channels: ["gmb", "site_web"] }),
    selected: ["gmb", "site_web"],
    mediaModeByChannel: { gmb: "video", site_web: "video" },
  });
  const selected = context.getPublicationVideoForChannel("gmb");
  assert.ok(selected, "The existing Google derivative must reach the channel worker");
  assert.equal(selected.publicUrl, source.transformedVariants![0].publicUrl);
  assert.equal(selected.storagePath, "account/google-ready.mp4");
  assert.equal(selected.bucket, "booster");
  assert.equal(selected.sourceMetadata?.width, 720);
  assert.equal(selected.sourceMetadata?.height, 1280);
  assert.equal(selected.sourceMetadata?.frameRate, 30);
  assert.equal(selected.duration, 22.87);
  assert.equal(selected.sourceVideo?.publicUrl, source.publicUrl);
  const byChannel = context.buildPublicationVideoByChannel();
  assert.equal(byChannel.gmb?.publicUrl, selected.publicUrl);
  assert.equal(byChannel.site_web, source, "The technical Google derivative does not replace another channel's original");
  assert.deepEqual(source, before, "Selecting the derivative does not mutate the shared source");
});

test("a compatible original stays unchanged even when a Google derivative exists", () => {
  const source = sourceVideo();
  source.sourceMetadata = { ...source.sourceMetadata, width: 1080, height: 1920 };
  const context = googleContext(source);
  assert.equal(context.getPublicationVideoForChannel("gmb"), source);
  assert.equal(context.buildPublicationVideoByChannel().gmb, source);
});

test("a MOV with an incompatible video codec uses the normalized MP4 Google derivative", () => {
  const source = sourceVideo({ name: "source.mov", type: "video/quicktime", storagePath: "account/source.mov" });
  source.sourceMetadata = { ...source.sourceMetadata, width: 1080, height: 1920, videoCodec: "hevc", containerFormats: ["mov"] };
  const selected = googleContext(source).getPublicationVideoForChannel("gmb");
  assert.ok(selected);
  assert.equal(selected.publicUrl, source.transformedVariants![0].publicUrl);
  assert.equal(selected.type, "video/mp4");
  assert.equal(selected.storagePath, "account/google-ready.mp4");
});

test("an explicitly selected 9:16 adaptation is retained for an otherwise compatible original", () => {
  const source = sourceVideo();
  source.sourceMetadata = { ...source.sourceMetadata, width: 1280, height: 720 };
  source.transformedVariants = [googleVariant({ format: "9_16", signature: "9_16:safe_frame:google_business" })];
  const selected = createPublishNowVideoContext({
    publicationVideo: source,
    videoSettingsByChannel: { gmb: { format: "9_16", adaptationMode: "safe_frame" } },
    selected: ["gmb"],
    mediaModeByChannel: { gmb: "video" },
  }).getPublicationVideoForChannel("gmb");
  assert.equal(selected?.publicUrl, source.transformedVariants[0].publicUrl);
});

test("a missing Google derivative remains blocked instead of sending the undersized original", () => {
  const context = googleContext(sourceVideo({ transformedVariants: [] }));
  assert.equal(context.getPublicationVideoForChannel("gmb"), null);
  assert.equal(context.buildPublicationVideoByChannel().gmb, null);
});

for (const [label, patch] of [
  ["missing public URL", { publicUrl: "" }],
  ["missing durable storage path", { storagePath: "" }],
  ["another publication profile", { signature: "original:safe_frame:light_background", publicationProfile: "light_background" }],
  ["another requested format", { signature: "1_1:safe_frame:google_business", format: "1_1" }],
  ["resolution below 720 pixels", { width: 478, height: 850 }],
  ["unknown resolution", { width: null, height: null }],
  ["video over 75 MB", { size: 75_000_001 }],
  ["video over 30 seconds", { duration: 30.01 }],
  ["unsupported output container", { contentType: "video/webm", storagePath: "account/output.webm", name: "output.webm" }],
] satisfies Array<[string, Partial<BoosterVideoTransformedVariant>]>) {
  test(`an invalid Google derivative remains blocked: ${label}`, () => {
    const context = googleContext(sourceVideo({ transformedVariants: [googleVariant(patch)] }));
    assert.equal(context.getPublicationVideoForChannel("gmb"), null);
    assert.equal(context.buildPublicationVideoByChannel().gmb, null);
  });
}

test("a source over 30 seconds cannot be silently replaced with a shorter Google derivative", () => {
  const context = googleContext(sourceVideo({ duration: 31 }));
  assert.equal(context.getPublicationVideoForChannel("gmb"), null);
  assert.equal(context.buildPublicationVideoByChannel().gmb, null);
});

test("a validated legacy Google derivative without a profile remains usable", () => {
  const variant = googleVariant({ signature: "original:safe_frame", publicationProfile: undefined });
  assert.equal(googleContext(sourceVideo({ transformedVariants: [variant] })).getPublicationVideoForChannel("gmb")?.publicUrl, variant.publicUrl);
});

test("an absent publication video produces no channel dispatch videos", () => {
  const context = googleContext(null);
  assert.equal(context.getPublicationVideoForChannel("gmb"), null);
  assert.deepEqual(context.buildPublicationVideoByChannel(), {});
});

test("the dispatched Google derivative retains its own compatibility proof on the channel worker", () => {
  const source = sourceVideo({ name: "source.mov", type: "video/quicktime", storagePath: "account/source.mov" });
  source.sourceMetadata = { ...source.sourceMetadata, width: 1080, height: 1920, videoCodec: "hevc", containerFormats: ["mov"], pixelFormat: "yuv422p10le" };
  const prepared = googleContext(source).getPublicationVideoForChannel("gmb");
  assert.ok(prepared);
  assert.equal(prepared.sourceMetadata?.compatibilityProof, "canonical_derivative");
  assert.equal(prepared.sourceMetadata?.videoCodec, "h264");
  assert.equal(prepared.sourceMetadata?.audioCodec, "aac");
  assert.deepEqual(prepared.sourceMetadata?.containerFormats, ["mp4"]);
  assert.equal(prepared.sourceMetadata?.pixelFormat, "yuv420p");
  const dispatched = {
    ...prepared,
    transformedVariants: prepared.transformedVariant ? [prepared.transformedVariant] : [],
    sourceVideo: null,
  };
  const workerContext = googleContext(dispatched);
  assert.equal(workerContext.getPublicationVideoForChannel("gmb"), dispatched);
  assert.equal(workerContext.buildPublicationVideoByChannel().gmb, dispatched);
  assert.equal(source.sourceMetadata?.videoCodec, "hevc", "The source proof remains attached to the original bytes");
});
