import "server-only";
import { isInternalStorageReference, normalizeStorageDeliveryPath } from "@/lib/storageDeliveryPolicy";

type Media = { storagePath: string; signedUrl: string };
const mediaHeaders = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow",
  "Content-Security-Policy": "default-src 'none'; sandbox",
};

function failure(status: number) {
  return new Response(null, { status, headers: mediaHeaders });
}

function matchesRange(range: string, upstream: Headers) {
  const parsed = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(upstream.get("content-range") || "");
  if (!parsed) return false;
  const [start, end, size] = parsed.slice(1).map(Number);
  const [first, last] = range.slice(6).split("-");
  const length = upstream.get("content-length");
  return Number.isSafeInteger(size) && start <= end && end < size &&
    start === (first ? Number(first) : Math.max(0, size - Number(last))) &&
    end === (first && last ? Math.min(Number(last), size - 1) : size - 1) &&
    (length === null || Number(length) === end - start + 1);
}

function verifiedTarget(media: Media) {
  try {
    const origin = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL || "");
    const url = new URL(media.signedUrl);
    const path = normalizeStorageDeliveryPath(media.storagePath);
    if (!path || path !== media.storagePath || isInternalStorageReference("inrcy-pro-media", path)
      || (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname)))
      || url.origin !== origin.origin || url.username || url.password || url.hash
      || decodeURIComponent(url.pathname) !== "/storage/v1/object/sign/inrcy-pro-media/" + path
      || !url.searchParams.get("token")) return null;
    return url;
  } catch { return null; }
}

/** Call only after the public page or signed widget has authorized this exact
 * object. Stream bytes, never the temporary Location or upstream diagnostics. */
export async function streamPublishedMedia(request: Request, media: Media) {
  const url = verifiedTarget(media);
  if (!url) return failure(404);
  const head = request.method === "HEAD";
  // Signed objects can reject HEAD. Probe exactly one byte and return the
  // total object length, without exposing the upstream partial response.
  const range = head ? "bytes=0-0" : request.headers.get("range");
  if (range !== null && !/^bytes=(?:\d{1,16}-\d{0,16}|-\d{1,16})$/i.test(range)) return failure(416);

  let upstream: Response;
  try {
    upstream = await fetch(url, {
      method: "GET",
      headers: { "Accept-Encoding": "identity", ...(range ? { Range: range } : {}) },
      redirect: "error", cache: "no-store", credentials: "omit", signal: request.signal,
    });
  } catch { return failure(502); }

  const discard = () => upstream.body?.cancel().catch(() => undefined);
  const contentRange = upstream.headers.get("content-range");
  const headers = new Headers(mediaHeaders);
  if (upstream.status === 416 && range) {
    await discard();
    if (contentRange && /^bytes \*\/\d+$/.test(contentRange)) headers.set("Content-Range", contentRange);
    return new Response(null, { status: 416, headers });
  }
  const mime = (upstream.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  const type = mime === "application/mp4" ? "video/mp4" : mime;
  if (upstream.redirected || upstream.status !== (range ? 206 : 200) ||
      (upstream.headers.get("content-encoding") || "identity").toLowerCase() !== "identity" ||
      (range && !matchesRange(range, upstream.headers)) ||
      !/^(?:image\/(?:jpeg|png|gif|webp|avif)|video\/(?:mp4|webm|quicktime|x-m4v))$/.test(type)) {
    await discard();
    return failure([400, 403, 404].includes(upstream.status) ? 404 : 502);
  }
  headers.set("Content-Type", type);
  headers.set("Accept-Ranges", "bytes");
  const length = head ? contentRange?.split("/")[1] : upstream.headers.get("content-length");
  if (length && /^\d+$/.test(length)) headers.set("Content-Length", length);
  if (!head && range && contentRange) headers.set("Content-Range", contentRange);
  if (head) await discard();
  return new Response(head ? null : upstream.body, { status: head ? 200 : upstream.status, headers });
}
