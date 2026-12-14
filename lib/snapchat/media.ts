import "server-only";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { fetchPublicMediaResponse } from "@/lib/publicMediaDownload";
import { INR_MEDIA_IMAGE_MAX_BYTES, INR_MEDIA_VIDEO_PUBLISH_MAX_BYTES } from "@/lib/mediaRules";
import { probeVideoSource, resolveVideoNormalizationFfmpegPath } from "@/lib/mediaVideoNormalizer";
import { SnapError } from "./protocol";

async function download(source: string, limit: number) {
  if (!/^https:\/\//i.test(source)) throw new SnapError("snapchat_invalid_media");
  const response = await fetchPublicMediaResponse(source);
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new SnapError("snapchat_invalid_media");
  }
  if (Number(response.headers.get("content-length")) > limit) {
    await response.body.cancel();
    throw new SnapError("snapchat_media_too_large", 413);
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new SnapError("snapchat_media_too_large", 413);
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  if (!size) throw new SnapError("snapchat_invalid_media");
  return Buffer.concat(chunks, size);
}

export async function prepareSnapPhoto(source: Buffer) {
  const image = sharp(source, { limitInputPixels: 64_000_000, failOn: "error" });
  const metadata = await image.metadata();
  if (!["jpeg", "png", "webp", "heif", "avif"].includes(metadata.format || "") || (metadata.pages || 1) > 1)
    throw new SnapError("snapchat_invalid_photo");
  // Rotate from EXIF before discarding private metadata. Preserve the crop chosen in iNrCy.
  return image.rotate().resize({ width: 4320, height: 7680, fit: "inside", withoutEnlargement: true })
    .flatten({ background: "black" }).jpeg({ quality: 92 }).toBuffer();
}

async function validateVideo(source: Buffer, overlay: boolean) {
  if (source.length < 16 || source.toString("ascii", 4, 8) !== "ftyp" ||
      !/^(?:iso\w|mp4[12]|avc1|M4V |dash)$/.test(source.toString("ascii", 8, 12)))
    throw new SnapError("snapchat_mp4_required");
  const directory = await mkdtemp(join(tmpdir(), "inrcy-snap-"));
  const file = join(directory, "video.mp4");
  try {
    await writeFile(file, source, { flag: "wx", mode: 0o600 });
    const media = await probeVideoSource({
      inputPath: file, ffmpegPath: await resolveVideoNormalizationFfmpegPath(), timeoutMs: 15_000,
      inputOptions: ["-protocol_whitelist", "file,pipe", "-format_whitelist", "mov", "-enable_drefs", "0"],
    });
    const { durationSeconds: duration, orientedWidth: width, orientedHeight: height } = media;
    if (!media.videoCodec || !(width > 0 && height > 0)) throw new SnapError("snapchat_invalid_media");
    if (!(duration >= 5 && duration <= 300)) throw new SnapError("snapchat_video_duration");
    if (overlay && Math.abs(width / height - 9 / 16) > 0.001) throw new SnapError("snapchat_vertical_video_required");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export async function prepareSnapMedia(source: string, video: boolean, overlay: boolean): Promise<Buffer> {
  try {
    const file = await download(source, video ? INR_MEDIA_VIDEO_PUBLISH_MAX_BYTES : INR_MEDIA_IMAGE_MAX_BYTES);
    if (!video) return await prepareSnapPhoto(file);
    await validateVideo(file, overlay);
    return file;
  } catch (error) {
    if (error instanceof SnapError) throw error;
    // Never propagate provider URLs, signed file paths or FFmpeg diagnostics to UI.
    throw new SnapError("snapchat_invalid_media");
  }
}
