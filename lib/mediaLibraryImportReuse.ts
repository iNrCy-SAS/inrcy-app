import { createHash } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabaseAdmin";

const bucket = "inrcy-pro-media";

// Stream only on a size collision. No large video buffers or browser-provided
// fingerprints. A failed or truncated download is never a match.
async function digestStoredFile(path: string, expectedBytes: number) {
  const { data: stream, error } = await supabaseAdmin.storage.from(bucket).download(path).asStream();
  if (error || !stream) return null;
  const reader = stream.getReader();
  const hash = createHash("sha256");
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > expectedBytes) {
        await reader.cancel();
        return null;
      }
      hash.update(value);
    }
    return bytes === expectedBytes ? hash.digest("hex") : null;
  } finally {
    reader.releaseLock();
  }
}

export async function findReusableLibraryUpload(params: {
  accountId: string;
  storagePath: string;
  mediaType: "image" | "video";
  sizeBytes: number;
  tags: string[];
}) {
  const { accountId, storagePath, mediaType, sizeBytes } = params;
  const prefix = `users/${accountId}/${mediaType}/`;
  if (!storagePath.startsWith(prefix)) return null;
  let digest: string | null = null;
  const pageSize = 40;
  for (let offset = 0; ; offset += pageSize) {
    // Eligible imports must stay visible under “Importés” and usable by iNrAgent.
    const { data, error } = await supabaseAdmin.from("pro_media_library")
      .select("id,storage_path,title,tags,mime_type,width,height,duration_seconds,content_hash_sha256")
      .eq("user_id", accountId).eq("bucket_name", bucket)
      .eq("media_type", mediaType).eq("size_bytes", sizeBytes)
      .eq("source", "mediatheque").eq("is_active", true).eq("upload_status", "uploaded")
      .is("original_deleted_at", null).is("original_retention_until", null)
      .order("id").range(offset, offset + pageSize - 1);
    if (error) throw error;
    for (const candidate of data) {
      if (!candidate.storage_path.startsWith(prefix)) continue;
      if (candidate.storage_path === storagePath) return candidate;
      if (!params.tags.every(tag => candidate.tags?.includes(tag))) continue;
      digest ??= await digestStoredFile(storagePath, sizeBytes);
      if (!digest) return null;
      if (candidate.content_hash_sha256 && candidate.content_hash_sha256 !== digest) continue;
      // Check the actual original, including legacy uploads with no recorded hash.
      if (await digestStoredFile(candidate.storage_path, sizeBytes) === digest) return candidate;
    }
    if (data.length < pageSize) return null;
  }
}

/** Only discard a staged library upload. A retry or conflicting insert must
 * never remove an object already registered to a published or scheduled item. */
export async function discardUnregisteredLibraryUpload(accountId: string, storagePath: string) {
  const prefix = `users/${accountId}/`;
  if (!storagePath.startsWith(prefix) ||
      !/^(?:image|video|audio)\/\d{4}\/\d{13}-\d{3}-[0-9a-f]{8}-[0-9a-f]-[a-z0-9-]+\.[a-z0-9]+$/i.test(storagePath.slice(prefix.length))) return;
  const { data, error } = await supabaseAdmin.from("pro_media_library")
    .select("id").eq("user_id", accountId).eq("bucket_name", bucket).eq("storage_path", storagePath).limit(1);
  if (error || !data || data.length) return;
  await supabaseAdmin.storage.from(bucket).remove([storagePath]);
}
