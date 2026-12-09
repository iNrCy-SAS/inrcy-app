import { open, readFile, stat } from "node:fs/promises";
import sharp, { type Metadata } from "sharp";

// Recovery needs a complete decoded image in memory, unlike normal JPEG
// shrink-on-load. Keep its resource budget lower than the ordinary pipeline.
export const IMAGE_JPEG_RECOVERY_MAX_SOURCE_BYTES = 50 * 1024 * 1024;
export const IMAGE_JPEG_RECOVERY_MAX_INPUT_PIXELS = 25_000_000;

export type ImageSourceRecovery = {
  kind: "truncated_jpeg";
  version: 1;
  requiresReview: true;
};

export function isTruncatedJpegError(error: unknown) {
  if (!(error instanceof Error)) return false;
  const lines = error.message.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  return lines.length > 0 && lines.every((line) =>
    /^VipsJpeg: (?:premature end of JPEG image|Corrupt JPEG data: premature end of data segment)$/i.test(line),
  );
}

/** Metadata probing does not consume JPEG scan data. Validate every pixel. */
export async function assertImageFullyDecodes(
  buffer: Buffer,
  width: number,
  height: number,
) {
  const decoded = await sharp(buffer, {
    failOn: "warning",
    limitInputPixels: IMAGE_JPEG_RECOVERY_MAX_INPUT_PIXELS,
    pages: 1,
  }).raw().toBuffer({ resolveWithObject: true });
  if (decoded.info.width !== width || decoded.info.height !== height) {
    throw new Error("image_recovery_dimensions_mismatch");
  }
}

/**
 * Decode only the known truncated-JPEG failure once, into a new lossless
 * intermediate. Missing pixels are not restored; consumers must show review
 * information and must never select the damaged original for publication.
 */
export async function recoverTruncatedJpeg(
  input: string | Buffer,
  originalError: unknown,
): Promise<{ buffer: Buffer; metadata: Metadata } | null> {
  if (!isTruncatedJpegError(originalError)) return null;
  const size = typeof input === "string" ? (await stat(input)).size : input.byteLength;
  if (size > IMAGE_JPEG_RECOVERY_MAX_SOURCE_BYTES) {
    throw new Error("image_recovery_source_too_large");
  }
  const bytes = typeof input === "string" ? await readFile(input) : input;
  if (bytes.byteLength > IMAGE_JPEG_RECOVERY_MAX_SOURCE_BYTES) {
    throw new Error("image_recovery_source_too_large");
  }
  if (bytes.length < 3 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) {
    return null;
  }

  return await recoverJpegPixels(bytes);
}

/** Walk marker boundaries, never EXIF thumbnail bytes, to find the outer
 * JPEG end marker. This only chooses the normal path; its normal Sharp pixel
 * decoding remains authoritative. Entropy byte stuffing/restarts and multiple
 * progressive scans are handled without allocating a decoded image. */
function hasJpegOuterEndMarker(bytes: Buffer) {
  let offset = 2;
  let entropy = false;
  let sawScan = false;
  while (offset < bytes.length) {
    if (entropy) {
      while (offset < bytes.length && bytes[offset] !== 0xff) offset++;
      if (offset >= bytes.length) return false;
    }
    if (bytes[offset] !== 0xff) return false;
    while (offset < bytes.length && bytes[offset] === 0xff) offset++;
    if (offset >= bytes.length) return false;
    const marker = bytes[offset++];
    if (entropy && (marker === 0x00 || marker >= 0xd0 && marker <= 0xd7)) continue;
    if (marker === 0xd9) return sawScan;
    if (marker === 0xd8 || marker === 0x00) return false;
    if (marker === 0x01) continue;
    if (offset + 2 > bytes.length) return false;
    const segmentLength = bytes.readUInt16BE(offset);
    if (segmentLength < 2 || offset + segmentLength > bytes.length) return false;
    const wasEntropy: boolean = entropy;
    offset += segmentLength;
    // DNL may occur inside entropy; other segments precede the next scan.
    entropy = marker === 0xda || wasEntropy && marker === 0xdc;
    if (marker === 0xda) sawScan = true;
  }
  return false;
}

/** Probe only the magic/end bytes before forking native variant decoders.
 * Decoding the same unterminated JPEG in parallel can consume a shared native
 * error before another variant receives it, leaving only "Unknown error".
 * The repaired copy still has to pass strict decoding, or the existing bounded
 * truncated-JPEG recovery; its original bytes always remain untrusted. */
export async function recoverJpegMissingEndMarker(
  input: string | Buffer,
): Promise<{ buffer: Buffer; metadata: Metadata } | null> {
  const size = typeof input === "string" ? (await stat(input)).size : input.byteLength;
  if (size < 3 || size > IMAGE_JPEG_RECOVERY_MAX_SOURCE_BYTES) return null;
  let head: Buffer, tail: Buffer;
  if (typeof input === "string") {
    const handle = await open(input, "r");
    try {
      head = Buffer.alloc(3); tail = Buffer.alloc(2);
      const start = await handle.read(head, 0, 3, 0);
      const end = await handle.read(tail, 0, 2, size - 2);
      if (start.bytesRead !== 3 || end.bytesRead !== 2) return null;
    } finally { await handle.close(); }
  } else {
    head = input.subarray(0, 3); tail = input.subarray(-2);
  }
  if (head[0] !== 0xff || head[1] !== 0xd8 || head[2] !== 0xff || tail.readUInt16BE(0) === 0xffd9) return null;
  const bytes = typeof input === "string" ? await readFile(input) : input;
  if (bytes.byteLength > IMAGE_JPEG_RECOVERY_MAX_SOURCE_BYTES) throw new Error("image_recovery_source_too_large");
  if (bytes.length < 3 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff || bytes.readUInt16BE(bytes.length - 2) === 0xffd9 || hasJpegOuterEndMarker(bytes)) return null;
  return await recoverJpegPixels(bytes);
}

async function recoverJpegPixels(bytes: Buffer): Promise<{ buffer: Buffer; metadata: Metadata }> {

  try {
    const metadata = await sharp(bytes, {
      failOn: "error",
      limitInputPixels: IMAGE_JPEG_RECOVERY_MAX_INPUT_PIXELS,
      pages: 1,
    }).metadata();
    const pixels = Number(metadata.width || 0) * Number(metadata.height || 0);
    if (metadata.format !== "jpeg" || !Number.isSafeInteger(pixels) || pixels <= 0 ||
      pixels > IMAGE_JPEG_RECOVERY_MAX_INPUT_PIXELS || Number(metadata.pages || 1) !== 1) {
      throw new Error("image_recovery_source_invalid");
    }

    // A missing end marker does not necessarily mean pixels are missing.
    // Try a separate, terminated copy with the strictest decoder first.
    // This also avoids a permissive decoder's deferred native warnings when
    // no pixel recovery is needed; never change or publish the original.
    if (bytes.length < 2 || bytes.readUInt16BE(bytes.length - 2) !== 0xffd9) {
      try {
        const terminated = Buffer.concat([bytes, Buffer.from([0xff, 0xd9])]);
        const decoded = await sharp(terminated, {
          failOn: "warning",
          limitInputPixels: IMAGE_JPEG_RECOVERY_MAX_INPUT_PIXELS,
          pages: 1,
        }).rotate().toColourspace("srgb").raw()
          .toBuffer({ resolveWithObject: true });
        const strict = await sharp(decoded.data, {
          raw: { width: decoded.info.width, height: decoded.info.height, channels: decoded.info.channels },
          limitInputPixels: IMAGE_JPEG_RECOVERY_MAX_INPUT_PIXELS,
        }).png({ compressionLevel: 1 }).toBuffer({ resolveWithObject: true });
        await assertImageFullyDecodes(strict.data, strict.info.width, strict.info.height);
        return { buffer: strict.data, metadata };
      } catch (error) {
        // Actual missing scan data still needs the existing guarded recovery.
        // Other corruption must not become eligible through this extra try.
        if (!isTruncatedJpegError(error)) throw error;
      }
    }

    const warnings: string[] = [];
    const recovered = await sharp(bytes, {
      failOn: "none",
      limitInputPixels: IMAGE_JPEG_RECOVERY_MAX_INPUT_PIXELS,
      pages: 1,
    })
      .on("warning", (warning: string) => warnings.push(warning))
      .rotate()
      .toColourspace("srgb")
      .png({ compressionLevel: 1 })
      .toBuffer({ resolveWithObject: true });
    if (warnings.some((warning) => !isTruncatedJpegError(new Error(warning)))) {
      throw new Error("image_recovery_unexpected_warning");
    }
    await assertImageFullyDecodes(recovered.data, recovered.info.width, recovered.info.height);
    return { buffer: recovered.data, metadata };
  } catch (cause) {
    throw new Error("image_recovery_failed", { cause });
  }
}
