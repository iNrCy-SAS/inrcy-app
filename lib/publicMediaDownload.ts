import "server-only";
import { request as requestHttp, type IncomingMessage } from "node:http";
import { request as requestHttps } from "node:https";
import { isIP } from "node:net";
import { pipeline } from "node:stream";
import { ReadableStream as NodeReadableStream } from "node:stream/web";
import { createBrotliDecompress, createUnzip } from "node:zlib";
import { resolveMailNetworkTarget } from "@/lib/mailNetworkTarget";

const MAX_REDIRECTS = 5;
const DOWNLOAD_TIMEOUT_MS = 60_000;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

function parseMediaUrl(input: string) {
  let url: URL;
  try { url = new URL(input); } catch { throw new Error("video_source_url_untrusted"); }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw new Error("video_source_url_untrusted");
  }
  url.hash = "";
  return url;
}

async function resolveMediaTarget(hostname: string, port: string | number, signal: AbortSignal) {
  signal.throwIfAborted();
  let onAbort: (() => void) | undefined;
  try {
    return await Promise.race([
      resolveMailNetworkTarget(hostname, port),
      new Promise<never>((_resolve, reject) => {
        onAbort = () => reject(signal.reason);
        signal.addEventListener("abort", onAbort, { once: true });
      }),
    ]);
  } catch (error) {
    signal.throwIfAborted();
    const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
    throw new Error(["MAIL_DNS_FAILED", "MAIL_DNS_TIMEOUT"].includes(code)
      ? "video_source_dns_unavailable" : "video_source_url_untrusted", { cause: error });
  } finally {
    if (onAbort) signal.removeEventListener("abort", onAbort);
  }
}

/** Stream an external media response without ever connecting to unvalidated DNS. */
export async function fetchPublicMediaResponse(input: string, options?: { signal?: AbortSignal }): Promise<Response> {
  const deadlineSignal = AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS);
  const signal = options?.signal ? AbortSignal.any([deadlineSignal, options.signal]) : deadlineSignal;
  let url = parseMediaUrl(input);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    signal.throwIfAborted();
    // Reuse the existing public-address policy (all A/AAAA answers checked).
    // Connect to its selected numeric IP, preserving Host and TLS SNI instead
    // of allowing a second DNS lookup between validation and connection.
    const hostname = url.hostname.replace(/^\[|\]$/g, "");
    const target = await resolveMediaTarget(
      hostname, url.port || (url.protocol === "https:" ? 443 : 80), signal,
    );
    signal.throwIfAborted();
    const incoming = await new Promise<IncomingMessage>((resolve, reject) => {
      const request = (url.protocol === "https:" ? requestHttps : requestHttp)({
        protocol: url.protocol,
        hostname: target.address,
        port: target.port,
        method: "GET",
        path: `${url.pathname}${url.search}`,
        headers: { Host: url.host, Accept: "*/*", "Accept-Encoding": "identity" },
        ...(url.protocol === "https:" ? {
          servername: isIP(target.hostname) ? "" : target.hostname,
          rejectUnauthorized: true,
        } : {}),
        agent: false,
        signal,
      }, resolve);
      request.once("error", reject);
      request.end();
    });
    const status = incoming.statusCode || 0;
    if (REDIRECT_STATUSES.has(status)) {
      incoming.destroy();
      const location = incoming.headers.location;
      if (!location || hop === MAX_REDIRECTS) throw new Error("video_source_redirect_untrusted");
      url = parseMediaUrl(new URL(location, url).href);
      continue;
    }
    if (status < 200 || status > 599) {
      incoming.destroy();
      throw new Error("video_source_response_invalid");
    }
    const headers = new Headers();
    for (const [key, value] of Object.entries(incoming.headers)) {
      if (value !== undefined) for (const item of Array.isArray(value) ? value : [value]) headers.append(key, item);
    }
    const encoding = String(incoming.headers["content-encoding"] || "").toLowerCase();
    const decoded = encoding === "br" ? createBrotliDecompress()
      : ["gzip", "deflate"].includes(encoding) ? createUnzip() : null;
    const readable = decoded || incoming;
    // Node 22's toWeb can enqueue buffered data after cancellation (#64529).
    // The iterator bridge avoids that adapter; explicitly destroy on return
    // even when a consumer cancels before the iterator's first next().
    const body = [204, 205, 304].includes(status) ? null
      : NodeReadableStream.from({
          [Symbol.asyncIterator]() {
            const iterator = readable[Symbol.asyncIterator]();
            return {
              next: () => iterator.next(),
              return: async () => {
                readable.destroy();
                incoming.destroy();
                return iterator.return ? iterator.return() : { done: true, value: undefined };
              },
            };
          },
        }) as ReadableStream<Uint8Array>;
    if (!body) incoming.destroy();
    else if (decoded) {
      // Match fetch's transparent decompression without buffering the video;
      // the caller meters the decoded bytes and enforces the media size cap.
      headers.delete("content-encoding");
      headers.delete("content-length");
      pipeline(incoming, decoded, () => undefined);
    }
    return new Response(body, { status, headers });
  }
  throw new Error("video_source_redirect_untrusted");
}
