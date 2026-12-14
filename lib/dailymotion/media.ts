import "server-only";
import { createHash } from "node:crypto";
import { openAsBlob } from "node:fs";
import { mkdtemp, open, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fetchPublicMediaResponse } from "@/lib/publicMediaDownload";
import { INR_MEDIA_VIDEO_PUBLISH_MAX_BYTES } from "@/lib/mediaRules";
import { probeVideoSource, resolveVideoNormalizationFfmpegPath } from "@/lib/mediaVideoNormalizer";
import { DailymotionError } from "./protocol";

const invalid = () => new DailymotionError("dailymotion_invalid_media");
const tooLarge = () => new DailymotionError("dailymotion_media_too_large", 413);

// Stream to a private, bounded file so multipart upload, hashing and probing
// do not need three simultaneous in-memory copies of a large video.
async function download(source: string, path: string) {
  if (!/^https:\/\//i.test(source)) throw invalid();
  const response = await fetchPublicMediaResponse(source);
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw invalid();
  }
  if (Number(response.headers.get("content-length")) > INR_MEDIA_VIDEO_PUBLISH_MAX_BYTES) {
    await response.body.cancel();
    throw tooLarge();
  }
  const hash = createHash("sha256");
  const file = await open(path, "wx+", 0o600);
  const reader = response.body.getReader();
  try {
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > INR_MEDIA_VIDEO_PUBLISH_MAX_BYTES) throw tooLarge();
      hash.update(value);
      await file.writeFile(value);
    }
    const header = Buffer.alloc(16);
    const { bytesRead } = await file.read(header, 0, header.length, 0);
    if (bytesRead !== 16 || header.toString("ascii", 4, 8) !== "ftyp" ||
        !/^(?:iso\w|mp4[12]|avc1|M4V |dash|MSNV)$/.test(header.toString("ascii", 8, 12)))
      throw new DailymotionError("dailymotion_mp4_required");
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
    await file.close();
  }
  const probe = await probeVideoSource({
    inputPath: path, ffmpegPath: await resolveVideoNormalizationFfmpegPath(), timeoutMs: 15_000,
    inputOptions: ["-protocol_whitelist", "file,pipe", "-format_whitelist", "mov", "-enable_drefs", "0"],
  });
  if (!probe.videoCodec || !(probe.orientedWidth > 0 && probe.orientedHeight > 0 && probe.durationSeconds > 0)) throw invalid();
  return { file: await openAsBlob(path, { type: "video/mp4" }), digest: hash.digest("hex") };
}

export async function withVideo<T>(source: string, work: (file: Blob, hash: string) => Promise<T>) {
  const directory = await mkdtemp(join(tmpdir(), "inrcy-dailymotion-"));
  try {
    const { file, digest } = await download(source, join(directory, "video.mp4")).catch(error => {
      if (error instanceof DailymotionError) throw error;
      throw invalid();
    });
    return await work(file, digest);
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
}
