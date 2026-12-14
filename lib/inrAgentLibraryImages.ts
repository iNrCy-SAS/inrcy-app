import { INR_MEDIA_IMAGE_MAX_BYTES, INR_MEDIA_VIDEO_PUBLISH_MAX_BYTES } from "./mediaRules.ts";
import { detectUniversalUploadMediaType, getUniversalMediaSafeExtension, normalizeUniversalMediaMime } from "./mediaUploadPolicy.ts";

type LibraryKind = "image" | "video";

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

/** Source is supplied by the upload client. Cross-check the private storage
 * namespace and server provenance, never titles, user tags or file names. */
export function inrAgentLibraryOrigin(row: unknown): "import" | "ai" | "other" {
  const item = record(row);
  const owner = item.user_id;
  const kind = item.media_type;
  if (typeof owner !== "string" || !/^[a-zA-Z0-9_-]+$/.test(owner) ||
      item.bucket_name !== "inrcy-pro-media" || (kind !== "image" && kind !== "video" && kind !== "audio") ||
      typeof item.storage_path !== "string") return "other";
  const parts = item.storage_path.split("/");
  if (parts[0] !== "users" || parts[1] !== owner || parts.some(part => !/^[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*$/.test(part))) {
    return "other";
  }
  const metadata = record(item.media_metadata);
  if (item.source === "ai_media_generation" && parts[2] === "ai-generated" && parts[3] === kind && parts.length === 7) {
    return "ai";
  }
  if (item.source !== "mediatheque" || parts.length !== 5 || parts[2] !== kind || !/^\d{4}$/.test(parts[3]) ||
      (typeof item.client_media_key === "string" && item.client_media_key.startsWith("ai-media:")) ||
      metadata.origin || metadata.generation_job_id || metadata.library_optimization || metadata.site_video || metadata.site_image) {
    return "other";
  }
  return "import";
}

/** Caller must provide the server-resolved account, including on retries. */
export function isInrAgentLibraryMedia(row: unknown, kind: LibraryKind, userId: string): boolean {
  const item = record(row);
  if ((kind !== "image" && kind !== "video") || item.user_id !== userId || item.media_type !== kind || item.is_active !== true ||
      item.upload_status !== "uploaded" || item.original_deleted_at != null ||
      typeof item.id !== "string" || !item.id.trim() || inrAgentLibraryOrigin(item) !== "import") return false;
  const limit = kind === "image" ? INR_MEDIA_IMAGE_MAX_BYTES : INR_MEDIA_VIDEO_PUBLISH_MAX_BYTES;
  if (typeof item.size_bytes !== "number" || !Number.isSafeInteger(item.size_bytes) ||
      item.size_bytes <= 0 || item.size_bytes > limit) return false;
  if (typeof item.mime_type !== "string") return false;
  const mimeType = normalizeUniversalMediaMime(item.mime_type);
  if (detectUniversalUploadMediaType({ mimeType }) !== kind) return false;
  const name = String(item.storage_path);
  if (detectUniversalUploadMediaType({ name }) !== kind) return false;
  const extension = getUniversalMediaSafeExtension({ mimeType, mediaType: kind });
  if (item.detected_mime_type &&
      (detectUniversalUploadMediaType({ mimeType: item.detected_mime_type }) !== kind ||
       getUniversalMediaSafeExtension({ mimeType: item.detected_mime_type, mediaType: kind }) !== extension)) return false;
  return getUniversalMediaSafeExtension({ name, mediaType: kind }) === extension;
}
