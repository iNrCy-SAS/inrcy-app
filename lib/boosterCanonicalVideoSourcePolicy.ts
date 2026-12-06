import { buildVideoNormalizationStoragePath, getVideoNormalizationSignature } from "./mediaVideoNormalizationPolicy.ts";

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

/** A canonical derivative belongs to its uploaded parent, not a second library row. */
export function assertCanonicalStoredVideoTransformSource(params: {
  accountId: string;
  mediaId: string;
  bucket: string;
  storagePath: string;
  parentRow: unknown;
  variantRow: unknown;
}) {
  const parent = record(params.parentRow);
  const variant = record(params.variantRow);
  const metadata = record(variant.variant_metadata);
  const accountId = String(params.accountId || "").trim();
  const mediaId = String(params.mediaId || "").trim();
  const expectedPath = accountId && mediaId
    ? buildVideoNormalizationStoragePath({ accountId, mediaId, key: "canonical" })
    : "";
  if (
    !accountId || !mediaId ||
    params.bucket !== "inrcy-pro-media" || params.storagePath !== expectedPath ||
    parent.id !== mediaId || parent.user_id !== accountId ||
    parent.media_type !== "video" || parent.upload_status !== "uploaded" ||
    parent.is_active !== true ||
    variant.account_id !== accountId || variant.media_id !== mediaId ||
    variant.workspace_id !== null || variant.purpose !== "canonical" ||
    variant.signature !== getVideoNormalizationSignature("canonical") ||
    variant.status !== "ready" || variant.bucket_name !== params.bucket ||
    variant.storage_path !== params.storagePath || variant.mime_type !== "video/mp4" ||
    metadata.available === false
  ) {
    throw new Error("video_fallback_storage_reference_untrusted");
  }
}
