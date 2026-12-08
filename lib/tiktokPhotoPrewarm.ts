const PHOTO_PREFIX_BYTES = 12;
const MAX_PHOTO_BYTES = 20_000_000;
const DEFAULT_TIMEOUT_MS = 30_000;

export type TiktokPhotoPrewarmResult = {
  ok: boolean;
  status: number;
  contentType: string;
  contentLength: number;
  contentLengthKnown: boolean;
  method: "HEAD" | "GET";
  bytesRead: number;
  verification: "headers" | "body_prefix" | null;
  error?: string;
};

type PhotoPrewarmOptions = {
  rangeGet?: boolean;
  fetcher?: typeof fetch;
  timeoutMs?: number;
};

function supportedPhotoType(contentType: string) {
  return contentType === "image/jpeg" || contentType === "image/webp";
}

function matchesPhotoPrefix(prefix: Uint8Array, length: number, contentType: string) {
  if (contentType === "image/jpeg") {
    return length >= 3 && prefix[0] === 0xff && prefix[1] === 0xd8 && prefix[2] === 0xff;
  }
  return length >= 12 &&
    prefix[0] === 0x52 && prefix[1] === 0x49 && prefix[2] === 0x46 && prefix[3] === 0x46 &&
    prefix[8] === 0x57 && prefix[9] === 0x45 && prefix[10] === 0x42 && prefix[11] === 0x50;
}

/**
 * Check that a prepared photo can be delivered before sending its URL to TikTok.
 * HEAD metadata can lose Content-Length through a proxy. In that case, verify a
 * bounded prefix of the actual body instead of treating an absent header as an
 * empty image. Full image decoding remains the signed media route's job.
 */
export async function prewarmTiktokPhoto(
  imageUrl: string,
  options: PhotoPrewarmOptions = {},
): Promise<TiktokPhotoPrewarmResult> {
  const fetcher = options.fetcher || fetch;
  const timeoutMs = Number.isFinite(options.timeoutMs)
    ? Math.max(1, Math.min(30_000, options.timeoutMs!))
    : DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  let responseBody: ReadableStream<Uint8Array> | null = null;
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  let state: TiktokPhotoPrewarmResult = {
    ok: false,
    status: 0,
    contentType: "",
    contentLength: 0,
    contentLengthKnown: false,
    method: options.rangeGet ? "GET" : "HEAD",
    bytesRead: 0,
    verification: null,
  };

  // Cancellation is deliberately not awaited: a broken upstream must not keep
  // the publish request alive after the deadline, even if it ignores abort.
  function cancelBody() {
    if (reader) void reader.cancel().catch(() => undefined);
    else if (responseBody) void responseBody.cancel().catch(() => undefined);
  }

  async function request(method: "HEAD" | "GET") {
    state = { ...state, method };
    const response = await fetcher(imageUrl, {
      method,
      headers: method === "GET" ? { Range: `bytes=0-${PHOTO_PREFIX_BYTES - 1}` } : undefined,
      cache: "no-store",
      signal: controller.signal,
    });
    responseBody = response.body;
    if (controller.signal.aborted) {
      cancelBody();
      throw new Error("tiktok_photo_probe_timeout");
    }
    const rawLength = response.headers.get("content-length");
    const contentLengthKnown = rawLength !== null && /^\d+$/.test(rawLength.trim()) &&
      Number.isSafeInteger(Number(rawLength));
    state = {
      ...state,
      status: response.status,
      contentType: String(response.headers.get("content-type") || "").split(";", 1)[0].trim().toLowerCase(),
      contentLength: contentLengthKnown ? Number(rawLength) : 0,
      contentLengthKnown,
    };
    return response;
  }

  async function probe(): Promise<TiktokPhotoPrewarmResult> {
    if (!options.rangeGet) {
      const head = await request("HEAD");
      cancelBody();
      responseBody = null;
      if (!head.ok || !supportedPhotoType(state.contentType) || state.contentLength > MAX_PHOTO_BYTES) return state;
      if (state.contentLengthKnown && state.contentLength > 0) {
        return { ...state, ok: true, verification: "headers" };
      }
    }

    const response = await request("GET");
    if (!response.ok || !supportedPhotoType(state.contentType) || state.contentLength > MAX_PHOTO_BYTES) return state;
    // A partial response must start with the image header, not a later range.
    if (response.status === 206) {
      const range = /^bytes 0-\d+\/(\d+|\*)$/i.exec(response.headers.get("content-range") || "");
      if (!range || (range[1] !== "*" && Number(range[1]) > MAX_PHOTO_BYTES)) return state;
    }
    if (!responseBody) return state;

    reader = responseBody.getReader();
    const prefix = new Uint8Array(PHOTO_PREFIX_BYTES);
    while (state.bytesRead < PHOTO_PREFIX_BYTES) {
      const next = await reader.read();
      if (next.done) break;
      const count = Math.min(next.value.byteLength, PHOTO_PREFIX_BYTES - state.bytesRead);
      prefix.set(next.value.subarray(0, count), state.bytesRead);
      state = { ...state, bytesRead: state.bytesRead + count };
    }
    return {
      ...state,
      ok: matchesPhotoPrefix(prefix, state.bytesRead, state.contentType),
      verification: state.bytesRead > 0 ? "body_prefix" : null,
    };
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      cancelBody();
      reject(new Error("tiktok_photo_probe_timeout"));
    }, timeoutMs);
  });
  try {
    return await Promise.race([probe(), deadline]);
  } catch {
    return {
      ...state,
      ok: false,
      error: controller.signal.aborted ? "tiktok_photo_probe_timeout" : "tiktok_photo_probe_failed",
    };
  } finally {
    clearTimeout(timer);
    controller.abort();
    cancelBody();
  }
}
