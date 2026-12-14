import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import sharp from "sharp";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";

type Media = typeof import("../../lib/snapchat/media.ts");
const sample = "https://media.example.test/test";
function createMedia() {
  const fixtures = {
    calls: 0, response: () => new Response("....ftypisom........"),
    metadata: { orientedWidth: 720, orientedHeight: 1280, durationSeconds: 8, videoCodec: "h264" },
    paths: [] as string[],
  };
  const load = runtimeModules({
    "@/lib/publicMediaDownload": {
      fetchPublicMediaResponse(url: string) { fixtures.calls++; assert.equal(url, sample); return fixtures.response(); },
    },
    "@/lib/mediaVideoNormalizer": {
      resolveVideoNormalizationFfmpegPath: async () => "fixture",
      probeVideoSource: async (params: { inputPath: string; inputOptions: string[] }) => {
        fixtures.paths.push(params.inputPath);
        assert.ok(existsSync(params.inputPath));
        assert.deepEqual(params.inputOptions, ["-protocol_whitelist", "file,pipe", "-format_whitelist", "mov", "-enable_drefs", "0"]);
        return fixtures.metadata;
      },
    },
  });
  return { fixtures, ...load<Media>("lib/snapchat/media.ts") };
}

test("reject non-HTTPS and oversize sources before decoding", async () => {
  const { fixtures, prepareSnapMedia } = createMedia();
  await assert.rejects(prepareSnapMedia("file:///bad.jpg", false, false), /invalid_media/);
  assert.equal(fixtures.calls, 0);
  fixtures.response = () => new Response("x", { headers: { "content-length": String(500_000_000) } });
  await assert.rejects(prepareSnapMedia(sample, false, false), /media_too_large/);
  fixtures.response = () => new Response("malformed-video");
  await assert.rejects(prepareSnapMedia(sample, true, false), /mp4_required/);
  assert.equal(fixtures.paths.length, 0);
});

test("photo preparation preserves the selected crop while stripping metadata", async () => {
  const { fixtures, prepareSnapMedia } = createMedia();
  const png = await sharp({ create: { width: 120, height: 160, channels: 3, background: "blue" } })
    .withMetadata().png().toBuffer();
  fixtures.response = () => new Response(new Uint8Array(png));
  const result = await prepareSnapMedia(sample, false, false);
  const output = await sharp(result).metadata();
  assert.equal(output.format, "jpeg");
  assert.deepEqual([output.width, output.height, output.exif], [120, 160, undefined]);
});

test("video probes use local bounded files and reject invalid duration or overlay ratio", async () => {
  const { fixtures, prepareSnapMedia } = createMedia();
  await prepareSnapMedia(sample, true, true);
  fixtures.metadata.durationSeconds = 4;
  await assert.rejects(prepareSnapMedia(sample, true, true), /video_duration/);
  fixtures.metadata.durationSeconds = 301;
  await assert.rejects(prepareSnapMedia(sample, true, true), /video_duration/);
  fixtures.metadata.durationSeconds = 8;
  fixtures.metadata.orientedWidth = 1280;
  await assert.rejects(prepareSnapMedia(sample, true, true), /vertical_video_required/);
  await prepareSnapMedia(sample, true, false);
  assert.equal(fixtures.paths.length, 5);
  assert.ok(fixtures.paths.every(path => !existsSync(path)));
});
