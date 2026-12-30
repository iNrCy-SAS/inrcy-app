import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import sharp from "sharp";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";
import { boosterVerticalFit, legacyBoosterVerticalImages, planBoosterVerticalImages } from "../../lib/boosterVerticalImageSources.ts";
import { buildScheduledPublicationRequest } from "../../lib/inrAgentScheduledPublication.ts";

test("Story photo staging preserves source order, whole images and content identities across new retry parents", async () => {
  const stored = new Map<string, { buffer: Buffer; type: string }>(); let uploads = 0;
  const colors = [[220, 40, 40], [34, 170, 102], [51, 85, 221], [221, 170, 34], [165, 45, 190]];
  const sources = await Promise.all(colors.map(async (color, index) => {
    const key = `account/source-${index}.jpg`;
    const buffer = await sharp({ create: { width: index % 2 ? 300 : 600, height: index % 2 ? 600 : 400, channels: 3, background: { r: color[0], g: color[1], b: color[2] } } }).jpeg().toBuffer();
    stored.set(key, { buffer, type: "image/jpeg" }); return key;
  }));
  const load = runtimeModules({
    "@/lib/supabaseAdmin": { supabaseAdmin: { storage: { from: () => ({
      download: async (key: string) => { const value = stored.get(key); return value ? { data: new Blob([new Uint8Array(value.buffer)], { type: value.type }), error: null } : { data: null, error: { message: "missing" } }; },
      getPublicUrl: (key: string) => ({ data: { publicUrl: `https://storage.example/${key}` } }),
      upload: async (key: string, data: ArrayBuffer, options: { upsert: boolean; contentType: string }) => { assert.equal(options.upsert, false); assert.equal(options.contentType, "image/jpeg"); stored.set(key, { buffer: Buffer.from(data), type: options.contentType }); uploads++; return { error: null }; },
    }) } } },
    "@/lib/aiMediaGenerationSoundtracks": { loadAiMediaSoundtrack: async () => { assert.fail("Photo staging never picks five separate soundtracks"); } },
  });
  const { prepareMetaImageStoryPhotos } = load<typeof import("../../lib/instagramImageMotionVideo.ts")>("lib/instagramImageMotionVideo.ts");
  const args = { accountId: "account", publicationId: "original-parent", imageStoragePaths: sources };
  const first = await prepareMetaImageStoryPhotos(args);
  assert.equal(first.length, 5); assert.equal(uploads, 5);
  const legacyHash = createHash("sha256").update(JSON.stringify({ version: "meta-photo-story-v1", accountId: args.accountId,
    publicationId: args.publicationId, sourcePath: sources[0], preserveComposition: false })).digest("hex").slice(0, 24);
  const legacyKey = `account/meta-story-photos/original-parent-${legacyHash}.jpg`;
  const pending = { ...args, imageStoragePaths: [sources[0]], verticalFit: "resume-existing" as const };
  await assert.rejects(prepareMetaImageStoryPhotos(pending), /original_frame_missing/);
  stored.set(legacyKey, stored.get(first[0].storagePath)!);
  assert.equal((await prepareMetaImageStoryPhotos(pending))[0].storagePath, legacyKey);
  assert.notEqual(first[0].storagePath, legacyKey, "New jobs never reuse old inset frames");
  for (const [index, photo] of first.entries()) {
    const data = stored.get(photo.storagePath)!;
    assert.equal(photo.sourceIdentity, `jpeg-sha256:${createHash("sha256").update(data.buffer).digest("hex")}`);
    const metadata = await sharp(data.buffer).metadata(); assert.equal(metadata.width, 1080); assert.equal(metadata.height, 1920); assert.equal(metadata.format, "jpeg");
    const { data: pixel } = await sharp(data.buffer).extract({ left: 540, top: 960, width: 1, height: 1 }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    assert.ok(colors[index].every((value, channel) => Math.abs(pixel[channel] - value) < 15));
  }
  assert.deepEqual(await prepareMetaImageStoryPhotos(args), first); assert.equal(uploads, 5);
  const retry = await prepareMetaImageStoryPhotos({ ...args, publicationId: "new-retry-parent" });
  assert.deepEqual(retry.map(photo => photo.sourceIdentity), first.map(photo => photo.sourceIdentity));
  assert.ok(retry.every((photo, index) => photo.url !== first[index].url), "The content fingerprint must not depend on its new parent URL");
  const reversed = await prepareMetaImageStoryPhotos({ ...args, imageStoragePaths: [...sources].reverse() });
  assert.deepEqual(reversed.map(photo => photo.sourceIdentity), [...first].reverse().map(photo => photo.sourceIdentity));
  const before = uploads;
  await assert.rejects(prepareMetaImageStoryPhotos({ ...args, imageStoragePaths: [...sources, sources[0]] }), /source_invalid/);
  await assert.rejects(prepareMetaImageStoryPhotos({ ...args, signal: AbortSignal.abort() })); assert.equal(uploads, before);
});

test("Booster uses the full original for the Story beside a 4:5 Instagram post and preserves the four edges on both networks", async () => {
  const stored = new Map<string, Buffer>();
  const load = runtimeModules({
    "@/lib/supabaseAdmin": { supabaseAdmin: { storage: { from: () => ({
      download: async (key: string) => {
        const value = stored.get(key);
        return value ? { data: new Blob([new Uint8Array(value)], { type: "image/jpeg" }) } : { error: "missing" };
      },
      getPublicUrl: (key: string) => ({ data: { publicUrl: `https://storage.example/${key}` } }),
      upload: async (key: string, data: ArrayBuffer) => { stored.set(key, Buffer.from(data)); return { error: null }; },
    }) } } },
    "@/lib/aiMediaGenerationSoundtracks": {},
  });
  const { prepareBoosterImagesByChannelOnServer: prepare } = load<typeof import("../../lib/boosterImageServerPreparation.ts")>("lib/boosterImageServerPreparation.ts");
  const { prepareMetaImageStoryPhotos: frame } = load<typeof import("../../lib/instagramImageMotionVideo.ts")>("lib/instagramImageMotionVideo.ts");
  const fixture = async (width: number, height: number, imageKey: string) => {
    const bytes = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
      <rect width="100%" height="100%" fill="#dd2828"/>
      <rect width="24" height="100%" fill="#20d462"/>
      <rect x="${width - 24}" width="24" height="100%" fill="#2255dd"/>
    </svg>`)).jpeg().toBuffer();
    return { name: imageKey + ".jpg", imageKey, type: "image/jpeg", imageMeta: { width, height }, dataUrl: "data:image/jpeg;base64," + bytes.toString("base64") };
  };
  const native = await fixture(360, 640, "native"), square = await fixture(480, 480, "square");
  const accountId = "account";
  const channels = ["instagram", "facebook"] as const;
  const settingsByChannel = Object.fromEntries(channels.map(channel => [channel, {
    imageKeys: ["native", "square"], verticalFit: "cover",
  }]));
  const input = { accountId, channels: [...channels], images: [square, native], settingsByChannel };
  const plan = planBoosterVerticalImages("booster_manual", { instagram: ["classic", "story"], facebook: ["reel", "story"] });
  assert.deepEqual(plan, { verticalOnly: ["facebook"], separateStory: ["instagram"] });
  const primary = await prepare({ ...input, verticalSourceChannels: plan.verticalOnly });
  const separate = await prepare({ ...input, channels: plan.separateStory, verticalSourceChannels: plan.separateStory });
  const feed = await sharp(stored.get(primary.imagesByChannel.instagram![0].storagePath!)!).metadata();
  assert.deepEqual([feed.width, feed.height], [1080, 1350], "Classic stays 4:5");
  const mixed = { ...input, channels: ["instagram" as const], settingsByChannel: { instagram: {
    imageKeys: ["native", "square"], customizedImageKeys: ["square"], verticalFit: "cover",
    transforms: { square: { fit: "contain", zoom: 0.8, backgroundMode: "white" } },
  } } };
  const mixedFeed = await prepare(mixed);
  const mixedStory = await prepare({ ...mixed, verticalSourceChannels: ["instagram"] });
  assert.notEqual(mixedFeed.imagesByChannel.instagram![0].storagePath, mixedStory.imagesByChannel.instagram![0].storagePath);
  assert.equal(mixedFeed.imagesByChannel.instagram![1].storagePath, mixedStory.imagesByChannel.instagram![1].storagePath,
    "Only the explicitly edited image reuses the approved canvas");
  assert.equal(mixedStory.imageSettingsByChannel.instagram!.verticalFit, undefined, "A stale channel crop cannot remove a manual edit");
  async function pixels(key: string) {
    const { data, info } = await sharp(stored.get(key)!).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    assert.deepEqual([info.width, info.height], [1080, 1920]);
    return (x: number, y: number, channel: number) => data[(y * info.width + x) * info.channels + channel];
  }
  for (const channel of channels) {
    const prepared = channel === "instagram" ? separate : primary;
    const selection = prepared.imagesByChannel[channel]!;
    assert.deepEqual(selection.map(image => image.imageKey), ["native", "square"]);
    assert.equal(prepared.imageSettingsByChannel[channel]?.verticalFit, "cover");
    const args = { accountId, imageStoragePaths: selection.map(image => image.storagePath!), publicationId: channel };
    const [portrait, contained] = await frame(args);
    const at = await pixels(portrait.storagePath);
    for (const y of [5, 1914]) {
      assert.ok(at(5, y, 1) > 180 && at(1074, y, 2) > 180, "No inset, feed canvas or crop in a native Story");
    }
    const fit = await pixels(contained.storagePath);
    assert.ok(fit(5, 960, 1) > 180 && fit(1074, 960, 2) > 180, "The square keeps both edge markers");
    assert.ok(fit(540, 20, 0) < 160, "Only the unused space gets a darker backdrop");
    const [, cropped] = await frame({ ...args, verticalFit: "cover" });
    assert.notEqual(cropped.storagePath, contained.storagePath);
    const cover = await pixels(cropped.storagePath);
    assert.ok(cover(5, 20, 0) > 190 && cover(1074, 1900, 0) > 190, "Explicit centered crop fills the frame");
    await assert.rejects(frame({ ...args, preserveComposition: true }), /native_frame_mismatch/);
  }
});

test("manual schedules retain the original, fit and approved edits while iNrAgent keeps its native variants", () => {
  const images = ["original", "edited", "overlay", "other-account", "invalid"].map((imageKey, i) => ({
    name: "test.jpg", type: "image/jpeg", imageKey, storagePath: `account/feed/${i}.jpg`,
    originalStoragePath: i === 3 ? "other/hidden.jpg" : i === 4 ? "account/%2e%2e/bad.jpg" : `account/sources/${i}.jpg`,
    transform: i === 2 ? { overlay: { text: "Approved" } } : undefined,
  }));
  const settings = { verticalFit: "cover", customizedImageKeys: ["edited"] };
  const scheduled = buildScheduledPublicationRequest({ id: "action-1", channels: ["instagram"], payload: {
    kind: "manual_publish_schedule", publishPayload: { source: "booster_scheduled", channels: ["instagram"],
      imagesByChannel: { instagram: images }, imageSettingsByChannel: { instagram: settings },
      instagramPublicationSettings: { primaryPlacement: "reel", includeStory: true } },
  } });
  assert.equal(scheduled?.body.source, "booster_scheduled");
  assert.deepEqual(scheduled?.body.imageSettingsByChannel, { instagram: settings });
  const vertical = legacyBoosterVerticalImages("account", images, settings, path => `https://storage.example/${path}`);
  assert.equal(vertical[0].storagePath, "account/sources/0.jpg");
  assert.equal(images[0].storagePath, "account/feed/0.jpg", "Classic remains untouched");
  assert.deepEqual(vertical.slice(1), images.slice(1), "Manual, overlay and untrusted references cannot switch source");
  assert.equal(boosterVerticalFit(settings, vertical), "contain");
  assert.equal(boosterVerticalFit(settings, [vertical[0]]), "cover");
  assert.equal(boosterVerticalFit({}, [vertical[0]]), "contain");
  assert.deepEqual(planBoosterVerticalImages("inr_agent", { instagram: ["classic", "story"], facebook: ["reel"] }),
    { verticalOnly: [], separateStory: [] });
});
