import "server-only";

import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { INR_MEDIA_VIDEO_PUBLISH_MAX_BYTES } from "@/lib/mediaRules";
import { canAccountUseStorageReference } from "@/lib/storageDeliveryPolicy";
import { hostedVideoKey } from "@/lib/tiktokMediaUrl";

const PREFIX = "https://app.inrcy.com/api/media/tiktok?video=";
const MAX_URL = 2048;
const TTL_MS = 90 * 60 * 1000;
const LIBRARY = "inrcy-pro-media";
const MIME_BY_EXTENSION = new Map([
  ["mp4", "video/mp4"], ["m4v", "video/mp4"], ["mov", "video/quicktime"], ["webm", "video/webm"],
]);

type Video = {
  userId: string;
  bucket: string;
  storagePath: string;
  sizeBytes: number;
  contentType: string;
  etag?: string | null;
};
type Claims = Video & { expiresAt: number };
type Part = { start: number; end: number };

export function isTiktokVideoStoragePath(userId: string, bucket: string, storagePath: string): boolean {
  return typeof userId === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(userId) &&
    (bucket === LIBRARY || bucket === "booster") &&
    typeof storagePath === "string" && storagePath.length <= 1024 &&
    storagePath.split("/").every(segment => /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(segment)) &&
    canAccountUseStorageReference(bucket, storagePath, userId);
}

function mime(value: unknown): string {
  const type = typeof value === "string" ? value.split(";", 1)[0].trim().toLowerCase() : "";
  return type === "application/mp4" || type === "video/x-m4v" ? "video/mp4" : type;
}

function extensionType(path: string) {
  const ext = /\.([a-z0-9]+)$/i.exec(path);
  return ext ? MIME_BY_EXTENSION.get(ext[1].toLowerCase()) : null;
}

function valid(input: Video) {
  if (!isTiktokVideoStoragePath(input.userId, input.bucket, input.storagePath) ||
      !Number.isSafeInteger(input.sizeBytes) || input.sizeBytes < 1 || input.sizeBytes > INR_MEDIA_VIDEO_PUBLISH_MAX_BYTES ||
      (input.etag != null && (typeof input.etag !== "string" || !/^[\x21-\x7e]{1,256}$/.test(input.etag)))) return false;
  const type = extensionType(input.storagePath);
  return ["video/mp4", "video/quicktime", "video/webm"].includes(input.contentType) &&
    (type === null || type === input.contentType);
}

function sign(payload: string) {
  return createHmac("sha256", hostedVideoKey("sign")).update(payload).digest("base64url");
}

// A capability names an owned object, never an arbitrary URL or a Storage credential.
export function buildTiktokHostedVideoUrl({ userId, bucket, storagePath, sizeBytes, contentType, etag }: Video): string {
  const claims = { userId, bucket, storagePath, sizeBytes, contentType: mime(contentType), etag, expiresAt: Date.now() + TTL_MS };
  if (!valid(claims)) throw new Error("tiktok_hosted_video_invalid");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", hostedVideoKey("seal"), iv);
  const body = cipher.update(JSON.stringify(claims), "utf8");
  const payload = Buffer.concat([iv, body, cipher.final(), cipher.getAuthTag()]).toString("base64url");
  const url = PREFIX + payload + "." + sign(payload);
  if (url.length > MAX_URL) throw new Error("tiktok_hosted_video_url_too_long");
  return url;
}

function verify(url: string): Claims | null {
  if (typeof url !== "string" || url.length > MAX_URL || !url.startsWith(PREFIX)) return null;
  const match = /^([a-zA-Z0-9_-]+)\.([a-zA-Z0-9_-]{43})$/.exec(url.slice(PREFIX.length));
  if (!match) return null;
  try {
    const [, payload, signature] = match;
    if (!timingSafeEqual(Buffer.from(signature), Buffer.from(sign(payload)))) return null;
    const bytes = Buffer.from(payload, "base64url");
    const decipher = createDecipheriv("aes-256-gcm", hostedVideoKey("seal"), bytes.subarray(0, 12));
    decipher.setAuthTag(bytes.subarray(-16));
    const claims = JSON.parse(Buffer.concat([decipher.update(bytes.subarray(12, -16)), decipher.final()]).toString("utf8")) as Claims;
    const now = Date.now();
    return valid(claims) && Number.isSafeInteger(claims.expiresAt) &&
      claims.expiresAt > now && claims.expiresAt <= now + TTL_MS ? claims : null;
  } catch {
    return null;
  }
}

export function isTiktokHostedVideoUrl(url: string): boolean {
  return verify(url) !== null;
}

function parseRange(range: string, size: number): Part | null {
  const match = /^bytes=(\d{0,16})-(\d{0,16})$/i.exec(range);
  if (!match || (!match[1] && !match[2])) return null;
  const first = Number(match[1]);
  const last = Number(match[2]);
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last)) return null;
  const start = match[1] ? first : Math.max(0, size - last);
  const end = match[1] && match[2] ? Math.min(last, size - 1) : size - 1;
  return start <= end ? { start, end } : null;
}

function matchesMime(video: Video, value: unknown) {
  const type = mime(value);
  return type === video.contentType ||
    (type === "application/octet-stream" && extensionType(video.storagePath) === video.contentType);
}

// Recheck private media on every read so an archived or reassigned asset stops being available.
async function resolveSource(video: Video): Promise<string | null> {
  const { supabaseAdmin } = await import("@/lib/supabaseAdmin");
  const { bucket, storagePath, userId, sizeBytes } = video;
  const url = new URL(supabaseAdmin.storage.from(bucket).getPublicUrl(storagePath).data.publicUrl);
  const objectName = bucket + "/" + storagePath;
  if (url.protocol !== "https:" || url.username || url.password ||
      url.pathname !== "/storage/v1/object/public/" + objectName) return null;
  if (bucket === "booster") return url.href;

  const normalized = storagePath.startsWith("users/" + userId + "/normalized/video/");
  if (normalized) {
    const { data: row, error } = await supabaseAdmin.from("media_variants")
      .select("account_id,bucket_name,storage_path,status,mime_type,size_bytes")
      .eq("account_id", userId).eq("bucket_name", bucket).eq("storage_path", storagePath).maybeSingle();
    if (error || !row || row.account_id !== userId || row.bucket_name !== bucket || row.storage_path !== storagePath ||
        row.status !== "ready" || !matchesMime(video, row.mime_type) || Number(row.size_bytes) !== sizeBytes) return null;
  } else {
    const { data: row, error } = await supabaseAdmin.from("pro_media_library")
      .select("user_id,bucket_name,storage_path,media_type,mime_type,size_bytes,is_active,upload_status")
      .eq("user_id", userId).eq("bucket_name", bucket).eq("storage_path", storagePath).maybeSingle();
    if (error || !row || row.user_id !== userId || row.bucket_name !== bucket || row.storage_path !== storagePath ||
        row.is_active !== true || row.upload_status !== "uploaded" || row.media_type !== "video" ||
        !matchesMime(video, row.mime_type) || Number(row.size_bytes) !== sizeBytes) return null;
  }

  const { createSafeStorageSignedUrl } = await import("@/lib/safeStorageSignedUrl");
  const signedUrl = await createSafeStorageSignedUrl(bucket, storagePath, 15 * 60);
  if (!signedUrl) return null;
  const signed = new URL(signedUrl);
  return signed.origin === url.origin && !signed.username && !signed.password &&
    signed.pathname === "/storage/v1/object/sign/" + objectName ? signed.href : null;
}

function contentRange(part: Part, size: number) {
  return "bytes " + part.start + "-" + part.end + "/" + size;
}

function checkedBody(source: ReadableStream<Uint8Array>, length: number) {
  let remaining = length;
  const reader = source.getReader();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          if (remaining !== 0) throw new Error();
          controller.close();
          return;
        }
        remaining -= value.byteLength;
        if (remaining < 0) throw new Error();
        controller.enqueue(value);
      } catch {
        // Fetch errors can include the signed Storage URL.
        controller.error(new Error("tiktok_hosted_video_stream_failed"));
        await reader.cancel().catch(() => undefined);
      }
    },
    cancel: () => reader.cancel().catch(() => undefined),
  });
}

export async function serveTiktokHostedVideo(request: Request, includeBody: boolean): Promise<Response> {
  const headers = new Headers({
    "Cache-Control": "private, no-store, no-transform",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex, nofollow",
  });
  const denied = (status: number) => new Response(null, { status, headers });
  const claims = verify(request.url);
  if (!claims) return denied(403);
  const { sizeBytes, contentType, etag } = claims;
  const range = request.headers.get("range");
  const part = range === null ? { start: 0, end: sizeBytes - 1 } : parseRange(range, sizeBytes);
  headers.set("Accept-Ranges", "bytes");
  if (!part) {
    headers.set("Content-Range", "bytes */" + sizeBytes);
    return denied(416);
  }

  try {
    const source = await resolveSource(claims);
    if (!source) return denied(404);
    // Signed Storage can reject HEAD. Probe one byte and return the metadata
    // of the GET requested by TikTok, including any client-specified range.
    const read = includeBody ? part : { start: 0, end: 0 };
    const partial = range !== null || !includeBody;
    const upstream = await fetch(source, {
      method: "GET", credentials: "omit", redirect: "error", cache: "no-store",
      headers: { "Accept-Encoding": "identity", ...(partial ? { Range: "bytes=" + read.start + "-" + read.end } : {}) },
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(180_000)]),
    });
    const length = upstream.headers.get("content-length");
    const encoding = upstream.headers.get("content-encoding");
    const sourceRange = upstream.headers.get("content-range");
    const validHeaders = (!encoding || encoding.toLowerCase() === "identity") &&
      matchesMime(claims, upstream.headers.get("content-type")) &&
      (etag == null || upstream.headers.get("etag") === etag) &&
      (partial ? sourceRange === contentRange(read, sizeBytes) : !sourceRange) &&
      (length === null || length === String(read.end - read.start + 1));
    const expired = claims.expiresAt <= Date.now();
    const validStatus = upstream.status === (partial ? 206 : 200) && !upstream.redirected;
    if (expired || !validStatus || !validHeaders || !upstream.body || !includeBody) {
      await upstream.body?.cancel().catch(() => undefined);
      if (expired) return denied(403);
      if ([401, 403, 404, 410].includes(upstream.status)) return denied(404);
      // Changed source. Do not retry with a different transport.
      if ([409, 412, 416].includes(upstream.status) || (upstream.ok && !validHeaders)) return denied(409);
      if (!validStatus || !upstream.body) return denied(502);
    }

    const lengthToSend = part.end - part.start + 1;
    if (range) headers.set("Content-Range", contentRange(part, sizeBytes));
    headers.set("Content-Type", contentType);
    headers.set("Content-Length", String(lengthToSend));
    return new Response(includeBody ? checkedBody(upstream.body, lengthToSend) : null, {
      status: range ? 206 : 200, headers,
    });
  } catch {
    return denied(503);
  }
}
