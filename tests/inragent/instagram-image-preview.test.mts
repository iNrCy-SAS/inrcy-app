import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import sharp from "sharp";
import { bindInrAgentMediaFormatVariants } from "../../lib/inrAgentMediaFormats.ts";
import type { ImageBankAsset } from "../../lib/inrAgentPublicationPreparationTypes.ts";
import { runtimeModules } from "./runtime-module-loader.mts";

const account = "636340f6-2017-4b1c-b698-49b3e1c7c482";
const bucket = "inrcy-pro-media";
const channels = ["instagram", "facebook"];
const imported: ImageBankAsset = {
  id: "72a01621-c298-49e3-bb41-8a0ee17f4b52", bucket, storagePath: `users/${account}/images/photo.jpg`,
  source: "pro_media_library", librarySource: "pro_media_library", mediaType: "image", kind: "image",
  title: "Test", sector: "", job: "", orientation: "", tags: [], url: "/original", mimeType: "image/jpeg",
  width: 1080, height: 1350, // A stale hint must not hide a tall original.
};
const bindings = (source: ImageBankAsset) => bindInrAgentMediaFormatVariants({
  variants: { version: 1, kind: "image", defaultFormat: "portrait", byFormat: { portrait: [source], story: [source] } }, channels,
});
async function fixture(source = imported, width = 900, height = 1200) {
  const original = await sharp({ create: { width, height, channels: 3, background: "white" } })
    .composite([{ input: Buffer.from(`<svg width="${width}" height="${height}"><rect width="100%" height="100%" stroke="red" stroke-width="48" fill="none"/></svg>`) }])
    .jpeg().toBuffer();
  const files = new Map<string, Buffer>([[source.storagePath, original]]);
  const writes: string[] = [], reads: string[] = [];
  const storage = { from: (name: string) => ({
    download: async (path: string) => {
      reads.push(path);
      assert.equal(name, path === source.storagePath ? source.bucket : bucket);
      const buffer = files.get(path);
      return buffer ? { data: new Blob([new Uint8Array(buffer)]) } : { error: "missing" };
    },
    list: async (directory: string) => ({ data: [...files.keys()].filter(path => path.startsWith(directory + "/"))
      .map(path => ({ name: path.slice(directory.length + 1) })) }),
    upload: async (path: string, bytes: ArrayBuffer, options: { upsert: boolean }) => {
      assert.equal(name, bucket);
      assert.equal(options.upsert, false);
      assert.ok(path.startsWith(`users/${account}/agent-instagram/`));
      assert.equal(files.has(path), false);
      writes.push(path);
      files.set(path, Buffer.from(bytes));
      return { error: null };
    },
  }) };
  const load = runtimeModules({
    "@/lib/supabaseAdmin": { supabaseAdmin: { storage } },
    "@/lib/storageContentUrl": { buildStorageContentUrl: (_bucket: string, path: string) => "/api/storage/content?path=" + path },
    "@/lib/mediaLibraryContentUrl": { buildMediaLibraryContentUrl: () => "/original" },
  });
  const { prepareInstagramImagePreview } = load<typeof import("../../lib/inrAgentInstagramImagePreview.ts")>("lib/inrAgentInstagramImagePreview.ts");
  return { files, writes, reads, prepareInstagramImagePreview, load };
}

test("the approved Instagram feed and Story show the whole imported photo and reuse only its exact private canvases", async () => {
  const { files, writes, prepareInstagramImagePreview, load } = await fixture();
  const base = bindings(imported);
  const next = await prepareInstagramImagePreview(account, imported, base);
  assert.ok(next && "mediaFormatVariantsByChannel" in next);
  assert.equal(writes.length, 2);
  assert.equal(next.imagesByChannel.facebook[0], imported);
  assert.equal(base.imagesByChannel.instagram[0], imported);
  const portrait = next.imagesByChannel.instagram[0];
  const story = next.imagesByPlacement.instagram.story![0];
  assert.notEqual(portrait.storagePath, story.storagePath);
  assert.equal(next.imagesByPlacement.instagram.classic![0], portrait);
  assert.equal(next.imagesByChannel.instagram.length, 1);
  for (const [asset, height, x, y] of [[portrait, 1350, 40, 4], [story, 1920, 4, 245]] as const) {
    const { data, info } = await sharp(files.get(asset.storagePath)!).raw().toBuffer({ resolveWithObject: true });
    assert.deepEqual([info.width, info.height], [1080, height]);
    for (const left of [x, 1079 - x]) for (const top of [y, height - 1 - y]) {
      const offset = (top * 1080 + left) * 3;
      assert.ok(data[offset] > 200 && data[offset + 1] < 60, "the red border survives on all four corners");
    }
  }
  const again = await prepareInstagramImagePreview(account, imported, base);
  assert.deepEqual(again, next);
  assert.equal(writes.length, 2);

  const { refreshPublishPayloadMediaUrls } = load<typeof import("../../lib/inrAgentMediaPreview.ts")>("lib/inrAgentMediaPreview.ts");
  const { ensureInrAgentMediaFormats } = load<typeof import("../../lib/inrAgentMediaFormatGeneration.ts")>("lib/inrAgentMediaFormatGeneration.ts");
  const { extractPublishMediaPreview } = load<typeof import("../../app/dashboard/agent/_lib/agent.publish-preview.ts")>("app/dashboard/agent/_lib/agent.publish-preview.ts");
  const payload = { ...next, instagramPublicationSettings: { primaryPlacement: "classic", includeStory: true } };
  const refreshed = await refreshPublishPayloadMediaUrls(payload);
  const preview = extractPublishMediaPreview({ payload: refreshed, imageAssets: [imported] } as Parameters<typeof extractPublishMediaPreview>[0], "instagram");
  assert.equal(preview.count, 1);
  assert.equal(preview.url, portrait.url);
  assert.equal(preview.associatedStory?.url, story.url);
  const ensured = await ensureInrAgentMediaFormats({ accountId: account, actorAuthUserId: account, actionId: "test",
    supabase: {} as Parameters<typeof ensureInrAgentMediaFormats>[0]["supabase"], payload, channels, allowGeneration: false });
  assert.deepEqual(ensured.createdFormats, []);
  assert.deepEqual(ensured.payload.imagesByPlacement, next.imagesByPlacement);

  const { prepareInrAgentPublicationImages } = load<typeof import("../../lib/inrAgentMediaPreparation.ts")>("lib/inrAgentMediaPreparation.ts");
  const result = await prepareInrAgentPublicationImages({ accountId: account, channels: ["instagram"], payload: ensured.payload,
    readImages: async (_, override) => (override as ImageBankAsset[]).map(asset => ({
      name: asset.title, type: asset.mimeType!, bucket: asset.bucket, storagePath: asset.storagePath,
      imageKey: asset.id, imageMeta: { width: asset.width, height: asset.height },
    })) });
  assert.deepEqual(result.failuresByChannel, {});
  assert.equal(result.imagesByChannel.instagram![0].storagePath, portrait.storagePath);
  assert.equal(result.imagesByPlacement.instagram.story[0].storagePath, story.storagePath);
  assert.equal(writes.length, 2);
});

test("a native bank feed stays original and a different existing Story, an explicit empty gallery or a foreign source cannot be replaced", async () => {
  const bank: ImageBankAsset = { ...imported, source: "bank", librarySource: "inrcy_image_bank",
    bucket: "inrcy-image-bank", storagePath: "sector/photo.jpg" };
  const f = await fixture(bank, 480, 600);
  const base = bindings(bank);
  const distinct = bindings(bank);
  distinct.imagesByPlacement.instagram.story = [imported];
  assert.equal(await f.prepareInstagramImagePreview(account, bank, distinct), distinct);
  const empty = bindings(bank);
  empty.imagesByChannel.instagram = [];
  assert.equal(await f.prepareInstagramImagePreview(account, bank, empty), empty);
  assert.equal(await f.prepareInstagramImagePreview("other", imported, null), null);
  assert.deepEqual(f.reads, []);
  const prepared = await f.prepareInstagramImagePreview(account, bank, base);
  assert.equal(prepared?.imagesByChannel.instagram[0].url, bank.url);
  assert.equal(f.writes.length, 1);
  f.files.set(f.writes[0], Buffer.from("unrelated"));
  assert.equal(await f.prepareInstagramImagePreview(account, bank, base), base);
  assert.equal(f.writes.length, 1);
});

test("only new manual reviews request the local preview before the action is saved", () => {
  const source = readFileSync("app/api/agent/actions/prepare-publish/route.ts", "utf8");
  assert.match(source, /const previewBindings = requiresManualValidation\(effectiveValidationMode\) && channels.includes\("instagram"\) &&\s*!generationFormatPlan && images.length === 1[^?]*\? await [^;]*prepareInstagramImagePreview/);
  for (const path of ["lib/inrAgentSchedulePayloadBuilder.ts", "app/api/agent/actions/execute/route.ts", "lib/inrAgentMediaPreparation.ts"]) {
    assert.doesNotMatch(readFileSync(path, "utf8"), /prepareInstagramImagePreview/);
  }
});

test("the native dimensions of a PNG survive its Instagram JPEG preview without rewriting the gallery", async () => {
  const png = { ...imported, mimeType: "image/png", storagePath: `users/${account}/photo.png` };
  const f = await fixture(png, 480, 600);
  f.files.set(png.storagePath, await sharp(f.files.get(png.storagePath)!).png().toBuffer());
  const prepared = await f.prepareInstagramImagePreview(account, png, null);
  assert.ok(prepared);
  assert.deepEqual(Object.keys(prepared.imagesByChannel), ["instagram"]);
  const portrait = prepared.imagesByChannel.instagram[0];
  const meta = await sharp(f.files.get(portrait.storagePath)!).metadata();
  assert.deepEqual([meta.width, meta.height, meta.format], [480, 600, "jpeg"]);
  assert.equal(portrait.mimeType, "image/jpeg");
  assert.equal((await sharp(f.files.get(png.storagePath)!).metadata()).format, "png");
});
