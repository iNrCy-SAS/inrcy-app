import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { createHash } from "node:crypto";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";
import { normalizeImageBuffer, normalizeImageThumbnailBuffer } from "../../lib/mediaImageNormalizer.ts";
import { recoverJpegMissingEndMarker } from "../../lib/mediaImageRecovery.ts";

async function fixture(progressive = false, width = 96, height = 64) {
  return await sharp({ create: { width, height, channels: 3, background: "#345678" } })
    .withMetadata({ orientation: 6 }).jpeg({ progressive }).toBuffer();
}

function withExifThumbnail(main: Buffer, thumbnail: Buffer) {
  const tiff = Buffer.alloc(44);
  tiff.write("II", 0); tiff.writeUInt16LE(42, 2); tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(0, 8); tiff.writeUInt32LE(14, 10);
  tiff.writeUInt16LE(2, 14);
  tiff.writeUInt16LE(0x0201, 16); tiff.writeUInt16LE(4, 18); tiff.writeUInt32LE(1, 20); tiff.writeUInt32LE(44, 24);
  tiff.writeUInt16LE(0x0202, 28); tiff.writeUInt16LE(4, 30); tiff.writeUInt32LE(1, 32); tiff.writeUInt32LE(thumbnail.length, 36);
  const payload = Buffer.concat([Buffer.from("Exif\0\0"), tiff, thumbnail]);
  const segment = Buffer.alloc(4); segment.writeUInt16BE(0xffe1, 0); segment.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([main.subarray(0, 2), segment, payload, main.subarray(2)]);
}

test("healthy sequential and progressive JPEGs with trailing bytes stay on the normal strict path", async () => {
  for (const progressive of [false, true]) for (const trailer of [Buffer.from("\n"), Buffer.alloc(4)]) {
    const bytes = Buffer.concat([await fixture(progressive), trailer]);
    const originalBytes = Buffer.from(bytes);
    await sharp(bytes, { failOn: "warning" }).raw().toBuffer();
    const actual = await normalizeImageBuffer({ buffer: bytes, mimeType: "image/jpeg" });
    assert.equal(actual.source.recovery, undefined);
    assert.equal(actual.source.requiresCanonical, undefined);
    assert.equal(actual.source.orientation, 6);
    assert.equal(actual.source.width, 64);
    assert.equal(actual.source.height, 96);
    assert.deepEqual(bytes, originalBytes);
    assert.equal(await recoverJpegMissingEndMarker(bytes), null);
  }
});

test("healthy 25.5MP padded JPEGs keep the normal 100MP limit instead of recovery's 25MP limit", async () => {
  const bytes = Buffer.concat([await fixture(false, 5100, 5000), Buffer.from("\n")]);
  const actual = await normalizeImageThumbnailBuffer({ buffer: bytes, mimeType: "image/jpeg" });
  assert.equal(actual.source.recovery, undefined);
  assert.equal(actual.source.requiresCanonical, undefined);
  assert.equal(actual.source.width, 5000);
  assert.equal(actual.source.height, 5100);
  assert.equal(actual.thumbnail.width, 471);
  assert.equal(actual.thumbnail.height, 480);
});

test("EXIF thumbnail EOI cannot disguise a missing main-image EOI", async () => {
  const complete = withExifThumbnail(await fixture(), await fixture(false, 2, 2));
  const padded = Buffer.concat([complete, Buffer.from("\n")]);
  assert.equal(await recoverJpegMissingEndMarker(padded), null);
  const missingOuter = complete.subarray(0, complete.length - 2);
  assert.ok(missingOuter.includes(Buffer.from([0xff, 0xd9])), "thumbnail EOI remains inside APP1");
  const result = await normalizeImageBuffer({ buffer: missingOuter, mimeType: "image/jpeg" });
  assert.deepEqual(result.source.recovery, { kind: "truncated_jpeg", version: 1, requiresReview: true });
  assert.equal(result.source.requiresCanonical, true);
});

test("genuinely truncated JPEGs above the recovery pixel limit remain rejected", async () => {
  const complete = await fixture(false, 5100, 5000);
  const bytes = complete.subarray(0, complete.length - 2);
  await assert.rejects(normalizeImageThumbnailBuffer({ buffer: bytes, mimeType: "image/jpeg" }), /image_recovery_failed/);
});

test("high-entropy healthy JPEGs above the recovery byte cap keep the ordinary path", async () => {
  const width = 5200, height = 5200;
  const pixels = createHash("shake256", { outputLength: width * height * 3 }).update("jpeg-trailing-data-high-entropy-fixture-v1").digest();
  const jpeg = await sharp(pixels, { raw: { width, height, channels: 3 } })
    .jpeg({ quality: 100, chromaSubsampling: "4:4:4" }).toBuffer();
  const bytes = Buffer.concat([jpeg, Buffer.from("\n")]);
  assert.ok(bytes.length > 50 * 1024 * 1024 && bytes.length < 500 * 1024 * 1024, `encoded fixture bytes: ${bytes.length}`);
  assert.equal(await recoverJpegMissingEndMarker(bytes), null);
  const actual = await normalizeImageThumbnailBuffer({ buffer: bytes, mimeType: "image/jpeg" });
  assert.equal(actual.source.recovery, undefined);
  assert.equal(actual.source.requiresCanonical, undefined);
  assert.equal(actual.thumbnail.width, 480);
  assert.equal(actual.thumbnail.height, 480);
});

test("an outer EOI does not certify malformed JPEG pixels or bypass the ordinary Sharp decoder", async () => {
  const bytes = Buffer.from(await fixture());
  const sof = bytes.indexOf(Buffer.from([0xff, 0xc0]));
  assert.ok(sof > 0);
  bytes.writeUInt16BE(0, sof + 7);
  const padded = Buffer.concat([bytes, Buffer.from("\n")]);
  assert.equal(await recoverJpegMissingEndMarker(padded), null);
  await assert.rejects(normalizeImageThumbnailBuffer({ buffer: padded, mimeType: "image/jpeg" }));
});

test("the file-path probe skips oversized sources after stat without reading or opening the file", async () => {
  let reads = 0, opens = 0;
  const mocked = runtimeModules({ "node:fs/promises": {
    stat: async () => ({ size: 50 * 1024 * 1024 + 1 }),
    readFile: async () => { reads++; throw new Error("must_not_read_oversized_probe"); },
    open: async () => { opens++; throw new Error("must_not_open_oversized_probe"); },
  } })<typeof import("../../lib/mediaImageRecovery.ts")>("lib/mediaImageRecovery.ts");
  assert.equal(await mocked.recoverJpegMissingEndMarker("synthetic-oversized.jpg"), null);
  assert.equal(reads, 0);
  assert.equal(opens, 0);
});
