import assert from "node:assert/strict";
import test from "node:test";
import { runtimeModules } from "./runtime-module-loader.mts";

test("la revalidation conserve le média régénéré du canal et les variantes des autres canaux", async () => {
  const oldImage = { id: "old", url: "https://media.test/old", kind: "image" };
  const newImage = { id: "new-facebook", url: "https://media.test/new", kind: "image" };
  const oldVariants = { version: 1, kind: "image", defaultFormat: "portrait", byFormat: { portrait: [oldImage] } };
  const newVariants = { version: 1, kind: "image", defaultFormat: "portrait", byFormat: { portrait: [newImage] } };
  const payload = { mediaFormatVariants: oldVariants,
    mediaFormatVariantsByChannel: { facebook: newVariants },
    imagesByChannel: { facebook: [newImage], instagram: [oldImage] },
    imagesByPlacement: { facebook: { classic: [newImage] }, instagram: { classic: [oldImage] } },
    mediaModeByChannel: { facebook: "images", instagram: "images" },
    postByChannel: { facebook: { content: "Facebook" }, instagram: { content: "Instagram" } },
  };
  const snapshot = structuredClone(payload);
  const load = runtimeModules({ "@/lib/mediaLibraryContentUrl": { buildMediaLibraryContentUrl: () => { throw new Error("No generation expected"); } } });
  const { ensureInrAgentMediaFormats } = load<{ ensureInrAgentMediaFormats: (args: Record<string, unknown>) => Promise<{ payload: typeof payload; createdFormats: string[] }> }>("lib/inrAgentMediaFormatGeneration.ts");
  const saved = await ensureInrAgentMediaFormats({ supabase: {}, accountId: "account", actorAuthUserId: "actor", actionId: "source",
    payload, channels: ["facebook", "instagram"], allowGeneration: false });
  assert.equal(saved.payload.imagesByChannel.facebook[0].id, newImage.id);
  assert.equal(saved.payload.imagesByChannel.instagram[0].id, oldImage.id);
  assert.equal(saved.payload.imagesByPlacement.facebook.classic[0].id, newImage.id);
  assert.equal(saved.payload.imagesByPlacement.instagram.classic[0].id, oldImage.id);
  assert.deepEqual(saved.payload.postByChannel, snapshot.postByChannel);
  assert.deepEqual(saved.createdFormats, []);
  assert.deepEqual(payload, snapshot);
});

test("la revalidation d’un secours image natif conserve la vidéo YouTube sans générer ni facturer un autre format", async () => {
  const still = { id: "technical-fallback-feed", kind: "image", url: "https://media.test/feed.jpg", width: 480, height: 600 };
  const story = { id: "technical-fallback-story", kind: "image", url: "https://media.test/story.jpg", width: 360, height: 640 };
  const youtubeVideo = { id: "existing-youtube-video", kind: "video", url: "https://media.test/youtube.mp4", duration: 8 };
  const compatible = ["site_web", "inr_search", "gmb", "facebook", "instagram", "linkedin", "threads", "pinterest", "x", "tiktok"];
  const channels = [...compatible, "youtube_shorts"];
  const imagesByChannel: Record<string, typeof still[]> = { ...Object.fromEntries(compatible.map(channel => [channel, [still]])), youtube_shorts: [] };
  const mediaModeByChannel: Record<string, string> = { ...Object.fromEntries(compatible.map(channel => [channel, "images"])), youtube_shorts: "video" };
  const base = {
    mediaType: "image", media: still, image: still, images: [still], mediaAssets: [still], mediaEnginePolicyVersion: 2,
    mediaFormatVariants: { version: 1, kind: "image", fallbackFromVideo: true, defaultFormat: "portrait", byFormat: { portrait: [still], story: [story] } },
    imagesByChannel,
    videoByChannel: { youtube_shorts: youtubeVideo },
    mediaModeByChannel,
    mediaReadinessByChannel: { youtube_shorts: { ready: true } },
    postByChannel: { facebook: { content: "Texte Facebook", image: still }, youtube_shorts: { content: "Texte YouTube", video: youtubeVideo } },
  };
  const payload = { ...base, publishPayload: structuredClone(base) };
  const snapshot = structuredClone(payload);
  const calls = { generation: 0, reservation: 0 };
  const load = runtimeModules({
    "@/lib/mediaLibraryContentUrl": { buildMediaLibraryContentUrl: () => { throw new Error("No new media expected"); } },
    "@/lib/inrAgentMediaGeneration": { generateInrAgentMedia: async () => { calls.generation++; throw new Error("No new generation allowed"); } },
    "@/lib/aiMediaGenerationQuota": { reserveAiMediaGeneration: async () => { calls.reservation++; throw new Error("No reservation allowed"); } },
  });
  const { ensureInrAgentMediaFormats } = load<{ ensureInrAgentMediaFormats: (args: Record<string, unknown>) => Promise<{ payload: typeof payload; createdFormats: string[] }> }>("lib/inrAgentMediaFormatGeneration.ts");
  const saved = await ensureInrAgentMediaFormats({ supabase: { from: () => { throw new Error("No registry query expected"); } },
    accountId: "account", actorAuthUserId: "actor", actionId: "source-fallback", payload, channels, allowGeneration: false });
  assert.deepEqual(saved.createdFormats, []);
  assert.deepEqual(calls, { generation: 0, reservation: 0 });
  for (const view of [saved.payload, saved.payload.publishPayload]) {
    assert.equal(view.mediaType, "image");
    assert.equal(view.mediaFormatVariants.kind, "image");
    assert.equal(view.mediaFormatVariants.fallbackFromVideo, true);
    assert.equal(view.mediaFormatVariants.defaultFormat, "portrait");
    assert.deepEqual(Object.keys(view.mediaFormatVariants.byFormat).sort(), ["portrait", "story"]);
    for (const channel of compatible) {
      assert.deepEqual(view.imagesByChannel[channel], [channel === "tiktok" ? story : still], channel);
      assert.equal(view.mediaModeByChannel[channel], "images");
    }
    assert.deepEqual(view.imagesByChannel.youtube_shorts, []);
    assert.deepEqual(view.videoByChannel.youtube_shorts, youtubeVideo);
    assert.equal(view.mediaModeByChannel.youtube_shorts, "video");
    assert.equal(view.postByChannel.youtube_shorts.video.id, youtubeVideo.id);
    assert.equal(view.postByChannel.youtube_shorts.content, "Texte YouTube");
    assert.equal(view.mediaReadinessByChannel.youtube_shorts.ready, true);
  }
  assert.deepEqual(payload, snapshot, "La revalidation ne modifie pas son snapshot source");
  const incomplete = { ...payload, mediaFormatVariants: { ...base.mediaFormatVariants, defaultFormat: "story", byFormat: { story: [story] } } };
  await assert.rejects(ensureInrAgentMediaFormats({ supabase: {}, accountId: "account", actorAuthUserId: "actor", actionId: "incomplete-fallback",
    payload: incomplete, channels: ["instagram"], allowGeneration: false }), /version du média manque/, "Un ancien secours 9:16 ne peut pas devenir une image feed par réutilisation implicite");
});
