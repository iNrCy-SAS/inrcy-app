import { createHash } from "node:crypto";

const PRIVATE_VIDEO_URL = /^https:\/\/app\.inrcy\.com\/api\/media\/tiktok\?private_video=[A-Za-z0-9._-]+$/;
const MAX_VIDEO_BYTES = 4 * 1024 * 1024;
const TIMEOUT_MS = 15_000;
const PREFIX_BYTES = 32;

/** Verify the signed URL exactly as a remote downloader would, before submitting it. */
export async function verifyPrivateVideoUrl(
  videoUrl: string,
  expected: { sizeBytes: number; sha256: string },
): Promise<void> {
  const { sizeBytes, sha256 } = expected;
  if (typeof videoUrl !== "string" || videoUrl.length > 1024 || !PRIVATE_VIDEO_URL.test(videoUrl) || !Number.isSafeInteger(sizeBytes) ||
      sizeBytes < PREFIX_BYTES || sizeBytes > MAX_VIDEO_BYTES || !/^[a-f0-9]{64}$/i.test(sha256)) {
    throw new Error("tiktok_private_video_preflight_invalid_input");
  }

  const controller = new AbortController();
  let stage: "head" | "range" | "download" | "integrity" = "head";
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  async function request(method: "HEAD" | "GET", partial = false) {
    controller.signal.throwIfAborted();
    const response = await fetch(videoUrl, {
      method,
      signal: controller.signal,
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      headers: { "Accept-Encoding": "identity", ...(partial ? { Range: "bytes=0-31" } : {}) },
    });
    const length = partial ? PREFIX_BYTES : sizeBytes;
    const type = response.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
    // Next.js can strip Content-Length, including on HEAD. The GET bodies must
    // still match both expected lengths and the SHA-256 below.
    const declared = response.headers.get("content-length");
    if (controller.signal.aborted || response.redirected || response.status !== (partial ? 206 : 200) ||
        type !== "video/mp4" || (declared !== null && declared !== String(length)) ||
        (partial && response.headers.get("content-range") !== `bytes 0-31/${sizeBytes}`)) {
      void response.body?.cancel().catch(() => undefined);
      throw new Error("unexpected_video_response");
    }
    if (method === "HEAD") {
      void response.body?.cancel().catch(() => undefined);
      return;
    }
    if (!response.body) throw new Error("missing_video_body");
    reader = response.body.getReader();
    // Reject extra bytes even if an upstream sends a misleading Content-Length.
    const bytes = Buffer.alloc(length);
    let offset = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (offset + value.byteLength > length) throw new Error("video_too_large");
      bytes.set(value, offset);
      offset += value.byteLength;
    }
    reader.releaseLock();
    reader = undefined;
    if (offset !== length) throw new Error("video_truncated");
    return bytes;
  }

  async function verify() {
    await request("HEAD");
    stage = "range";
    const prefix = await request("GET", true);
    stage = "download";
    const video = await request("GET");
    stage = "integrity";
    if (!prefix || !video || !prefix.equals(video.subarray(0, PREFIX_BYTES)) ||
        createHash("sha256").update(video).digest("hex") !== sha256.toLowerCase()) {
      throw new Error("video_mismatch");
    }
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error("video_timeout"));
    }, TIMEOUT_MS);
  });
  try {
    await Promise.race([verify(), deadline]);
  } catch {
    // Network exceptions can contain the signed URL. Never expose them as a cause.
    throw new Error(`tiktok_private_video_preflight_${controller.signal.aborted ? "timeout" : stage}`);
  } finally {
    clearTimeout(timer);
    controller.abort();
    void reader?.cancel().catch(() => undefined);
  }
}
