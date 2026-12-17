import "server-only";

import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { privateVideoKey } from "@/lib/tiktokMediaUrl";

const PREFIX = "https://app.inrcy.com/api/media/tiktok?private_video=";
const BUCKET = "inrcy-pro-media";
const MAX_BYTES = 4 * 1024 * 1024;
const TTL_MS = 90 * 60 * 1000;
const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const PRIVATE_HEADERS = {
  "Cache-Control": "private, no-store, no-transform",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
};

type Video = { mediaId: string; userId: string; sha256: string; sizeBytes: number };
type Claims = Video & { expiresAt: number };

function validVideo(video: Video) {
  return UUID.test(video.mediaId) && UUID.test(video.userId) && /^[a-f0-9]{64}$/i.test(video.sha256) &&
    Number.isSafeInteger(video.sizeBytes) && video.sizeBytes > 0 && video.sizeBytes <= MAX_BYTES;
}

function sign(payload: string) {
  return createHmac("sha256", privateVideoKey("sign")).update(payload).digest("base64url");
}

// Encrypt the identifiers as well as signing the link. No storage path or
// reusable Storage credential is ever included in the download URL.
export function buildPrivateVideoUrl({ mediaId, userId, sha256, sizeBytes }: Video): string {
  const claims = { mediaId, userId, sha256, sizeBytes, expiresAt: Date.now() + TTL_MS };
  if (!validVideo(claims)) throw new Error("invalid_private_video");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", privateVideoKey("seal"), iv);
  const body = cipher.update(JSON.stringify(claims), "utf8");
  const payload = Buffer.concat([iv, body, cipher.final(), cipher.getAuthTag()]).toString("base64url");
  return PREFIX + payload + "." + sign(payload);
}

function verify(value: string): Claims | null {
  if (typeof value !== "string" || value.length > 1024 || !value.startsWith(PREFIX)) return null;
  const match = /^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{43})$/.exec(value.slice(PREFIX.length));
  if (!match) return null;
  try {
    const [, payload, signature] = match;
    if (!timingSafeEqual(Buffer.from(signature), Buffer.from(sign(payload)))) return null;
    const bytes = Buffer.from(payload, "base64url");
    const decipher = createDecipheriv("aes-256-gcm", privateVideoKey("seal"), bytes.subarray(0, 12));
    decipher.setAuthTag(bytes.subarray(-16));
    const plain = Buffer.concat([decipher.update(bytes.subarray(12, -16)), decipher.final()]);
    const claims = JSON.parse(plain.toString("utf8")) as Claims;
    const now = Date.now();
    return validVideo(claims) && Number.isSafeInteger(claims.expiresAt) &&
      claims.expiresAt > now && claims.expiresAt <= now + TTL_MS ? claims : null;
  } catch {
    return null;
  }
}

export function isPrivateVideoUrl(value: string): boolean {
  return verify(value) !== null;
}

function byteRange(range: string, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(range);
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return start <= end && start < size ? { start, end } : null;
}

async function loadVerifiedBytes(claims: Claims) {
  const { supabaseAdmin } = await import("@/lib/supabaseAdmin");
  const { mediaId, userId, sizeBytes, sha256 } = claims;
  const { data: row, error } = await supabaseAdmin.from("pro_media_library")
    .select("id,user_id,storage_path,bucket_name,mime_type,media_type,size_bytes,is_active,upload_status")
    .eq("id", mediaId).eq("user_id", userId).maybeSingle();
  if (error || !row || row.id !== mediaId || row.user_id !== userId || row.is_active !== true ||
      row.media_type !== "video" || row.upload_status !== "uploaded" || row.mime_type !== "video/mp4" ||
      Number(row.size_bytes) !== sizeBytes || row.bucket_name !== BUCKET ||
      typeof row.storage_path !== "string" || !row.storage_path.startsWith("users/" + userId + "/") ||
      row.storage_path.includes("..") || /[\\%?#]/.test(row.storage_path)) return null;

  // Verify the whole bounded object before returning even the first byte.
  // A changed file cannot be spliced into an earlier range or HEAD response.
  const download = await supabaseAdmin.storage.from(BUCKET).download(row.storage_path).asStream();
  if (download.error || !download.data) return null;
  const reader = download.data.getReader();
  const bytes = new Uint8Array(sizeBytes);
  let offset = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!(value instanceof Uint8Array) || offset + value.byteLength > sizeBytes) {
        await reader.cancel();
        return null;
      }
      bytes.set(value, offset);
      offset += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  if (offset !== sizeBytes || Buffer.from(bytes.subarray(4, 8)).toString("latin1") !== "ftyp" ||
      createHash("sha256").update(bytes).digest("hex") !== sha256.toLowerCase()) return null;
  return bytes;
}

export async function servePrivateVideo(request: Request, includeBody: boolean): Promise<Response> {
  const headers = new Headers(PRIVATE_HEADERS);
  const claims = verify(request.url);
  if (!claims) return new Response(null, { status: 403, headers });
  try {
    const bytes = await loadVerifiedBytes(claims);
    if (!bytes) return new Response(null, { status: 404, headers });
    if (Date.now() >= claims.expiresAt) return new Response(null, { status: 403, headers });
    const range = request.headers.get("range");
    const size = bytes.length;
    const part = range === null ? { start: 0, end: size - 1 } : byteRange(range, size);
    headers.set("Accept-Ranges", "bytes");
    if (!part) {
      headers.set("Content-Range", "bytes */" + size);
      return new Response(null, { status: 416, headers });
    }
    const { start, end } = part;
    if (range) headers.set("Content-Range", "bytes " + start + "-" + end + "/" + size);
    headers.set("Content-Type", "video/mp4");
    headers.set("Content-Length", String(end - start + 1));
    return new Response(includeBody ? bytes.subarray(start, end + 1) : null, { status: range ? 206 : 200, headers });
  } catch {
    return new Response(null, { status: 503, headers });
  }
}
