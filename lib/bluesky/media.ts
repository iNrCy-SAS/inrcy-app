import sharp from "sharp";

const IMAGE_INPUT_MAX = 25_000_000;
const IMAGE_MAX = 2_000_000;
const VIDEO_MAX = 100_000_000;

async function boundedBytes(response: Response, max: number) {
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new Error("bluesky_media_unavailable");
  }
  if (Number(response.headers.get("content-length")) > max) {
    await response.body.cancel();
    throw new Error("bluesky_media_too_large");
  }
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) {
        await reader.cancel();
        throw new Error("bluesky_media_too_large");
      }
      parts.push(value);
    }
  } finally { reader.releaseLock(); }
  if (!size) throw new Error("bluesky_media_empty");
  return Buffer.concat(parts, size);
}

export async function prepareMedia(response: Response, kind: "image" | "video") {
  const bytes = await boundedBytes(response, kind === "video" ? VIDEO_MAX : IMAGE_INPUT_MAX);
  if (kind === "video") {
    const mime = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
    if (mime && mime !== "video/mp4" && mime !== "application/octet-stream") throw new Error("bluesky_mp4_required");
    if (bytes.length < 16 || bytes.toString("ascii", 4, 8) !== "ftyp"
      || !/^(?:isom|iso[2-9]|mp4[12]|avc1|M4V |dash|MSNV)$/.test(bytes.toString("ascii", 8, 12))) {
      throw new Error("bluesky_mp4_required");
    }
    return { bytes, mime: "video/mp4" };
  }

  // Decode the original, respect orientation and strip EXIF/location data.
  const source = sharp(bytes, { limitInputPixels: 60_000_000, failOn: "error" });
  const metadata = await source.metadata();
  if (!metadata.format || !["jpeg", "png", "webp", "heif", "avif", "gif"].includes(metadata.format)
    || (metadata.pages ?? 1) > 1) throw new Error("bluesky_image_format");
  for (const [edge, quality] of [[2048, 89], [1600, 83], [1200, 76]]) {
    const { data, info } = await source.clone().rotate().flatten({ background: "#ffffff" })
      .resize(edge, edge, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality, mozjpeg: true }).toBuffer({ resolveWithObject: true });
    if (data.length <= IMAGE_MAX) {
      return { bytes: data, mime: "image/jpeg", aspectRatio: { width: info.width, height: info.height } };
    }
  }
  throw new Error("bluesky_media_too_large");
}
