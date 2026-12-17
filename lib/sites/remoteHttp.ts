import "server-only";
import { Agent as HttpsAgent, request as requestHttps, type RequestOptions } from "node:https";
import type { IncomingMessage } from "node:http";
import { isIP, type Socket } from "node:net";
import { checkServerIdentity, type TLSSocket } from "node:tls";
import { resolveMailNetworkTarget } from "@/lib/mailNetworkTarget";

export type SitesRemoteHttpErrorCode =
  | "REMOTE_URL_INVALID" | "REMOTE_HOST_BLOCKED" | "REMOTE_DNS_UNAVAILABLE"
  | "REMOTE_TIMEOUT" | "REMOTE_ABORTED" | "REMOTE_NETWORK_UNAVAILABLE"
  | "REMOTE_TLS_FAILED" | "REMOTE_REDIRECT_REFUSED" | "REMOTE_RESPONSE_TOO_LARGE"
  | "REMOTE_RESPONSE_INVALID";
export type SitesRemoteHttpPhase = "dns" | "queue" | "connect" | "tls" | "headers" | "body";
export type SitesRemoteHttpDiagnostic = { phase: SitesRemoteHttpPhase; durationMs: number };

/** Fixed codes only: never retain request headers, remote bodies or provider errors. */
export class SitesRemoteHttpError extends Error {
  declare readonly diagnostic?: SitesRemoteHttpDiagnostic;
  constructor(readonly code: SitesRemoteHttpErrorCode, diagnostic?: SitesRemoteHttpDiagnostic) {
    super(code);
    this.name = "SitesRemoteHttpError";
    // Server-only metadata never joins serialized errors or public responses.
    if (diagnostic) Object.defineProperty(this, "diagnostic", { value: diagnostic });
  }
}

export type SitesRobotsHeaders = { lines: string[]; truncated: boolean };
export type SitesRemoteJsonResponse = { status: number; headers: Headers; data: unknown; robotsHeaders?: SitesRobotsHeaders };
export type SitesRemoteJsonOptions = {
  signal?: AbortSignal;
  authorization?: string;
  timeoutMs?: number;
  maxBytes?: number;
  method?: "GET" | "POST" | "DELETE";
  json?: Record<string, unknown>;
};

export function validatePublicHttpsUrl(input: string): URL {
  let url: URL;
  try { url = new URL(input); } catch { throw new SitesRemoteHttpError("REMOTE_URL_INVALID"); }
  if (url.protocol !== "https:" || url.username || url.password || url.hash
    || url.port && url.port !== "443" || /[\\\u0000-\u0020\u007f]/u.test(input)
    || !url.hostname || url.href.length > 2048) throw new SitesRemoteHttpError("REMOTE_URL_INVALID");
  return url;
}

function safeNetworkError(error: unknown, signal: AbortSignal, timedOut: boolean): SitesRemoteHttpError {
  if (signal.aborted) return new SitesRemoteHttpError(timedOut ? "REMOTE_TIMEOUT" : "REMOTE_ABORTED");
  if (error instanceof SitesRemoteHttpError) return error;
  const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
  if (["MAIL_DNS_FAILED", "MAIL_DNS_TIMEOUT", "ENOTFOUND", "EAI_AGAIN"].includes(code)) return new SitesRemoteHttpError("REMOTE_DNS_UNAVAILABLE");
  if (["MAIL_INVALID_HOST", "MAIL_BLOCKED_HOST", "MAIL_INVALID_PORT"].includes(code)) return new SitesRemoteHttpError("REMOTE_HOST_BLOCKED");
  if (/TLS|CERT|SELF_SIGNED|UNABLE_TO_VERIFY|DEPTH_ZERO/.test(code)) return new SitesRemoteHttpError("REMOTE_TLS_FAILED");
  return new SitesRemoteHttpError("REMOTE_NETWORK_UNAVAILABLE");
}

async function resolveTarget(hostname: string, signal: AbortSignal) {
  signal.throwIfAborted();
  let removeAbort = () => {};
  try {
    return await Promise.race([
      resolveMailNetworkTarget(hostname, 443),
      new Promise<never>((_resolve, reject) => {
        const abort = () => reject(new SitesRemoteHttpError("REMOTE_ABORTED"));
        signal.addEventListener("abort", abort, { once: true });
        removeAbort = () => signal.removeEventListener("abort", abort);
        if (signal.aborted) abort();
      }),
    ]);
  } finally { removeAbort(); }
}

/** Preserve only this allowlisted header's field boundaries: a global rule in
 * a later field must not inherit another field's crawler-specific prefix. */
function readRobotsHeaders(incoming: IncomingMessage): SitesRobotsHeaders {
  const result: SitesRobotsHeaders = { lines: [], truncated: false };
  const raw = incoming.rawHeaders;
  const values: string[] = [];
  if (Array.isArray(raw)) {
    for (let index = 0; index + 1 < raw.length; index += 2) if (raw[index].toLowerCase() === "x-robots-tag") values.push(raw[index + 1]);
  } else {
    const merged = incoming.headers["x-robots-tag"];
    if (typeof merged === "string") { values.push(merged); result.truncated = true; }
  }
  let total = 0;
  for (const value of values) {
    if (result.lines.length >= 16 || total >= 4096 || /[\r\n\0]/u.test(value)) { result.truncated = true; continue; }
    const clean = value.trim();
    let bounded = clean.slice(0, Math.min(512, 4096 - total));
    if (bounded.length !== clean.length) {
      result.truncated = true;
      // Do not turn a cut-off token such as "noindex-other" into "noindex".
      bounded = bounded.slice(0, Math.max(0, bounded.lastIndexOf(",")));
    }
    result.lines.push(bounded); total += bounded.length;
  }
  return result;
}

/** Bounded HTTPS GET/explicit JSON POST. Every A/AAAA answer is validated, then the socket is pinned
 * to one numeric address. Host, SNI and certificate validation retain the
 * original hostname. Redirects are never followed, including same-origin ones. */
async function requestPublicHttpsData(input: string, options: SitesRemoteJsonOptions = {}, format: "json" | "text" | "json-text" | "css" = "json", agent?: HttpsAgent): Promise<SitesRemoteJsonResponse> {
  const url = validatePublicHttpsUrl(input);
  const timeoutMs = options.timeoutMs ?? 10_000;
  const maxBytes = options.maxBytes ?? 2 * 1024 * 1024;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 10 || timeoutMs > 15_000
    || !Number.isInteger(maxBytes) || maxBytes < 1 || maxBytes > 2 * 1024 * 1024
    || options.authorization !== undefined && (!/^Basic [A-Za-z0-9+/]+=*$/u.test(options.authorization) || options.authorization.length > 2048)) {
    throw new SitesRemoteHttpError("REMOTE_URL_INVALID");
  }
  const method = options.method ?? "GET";
  let requestBody: Buffer | undefined;
  if (method !== "GET" && method !== "POST" && method !== "DELETE" || method !== "POST" && options.json !== undefined
    || method === "POST" && (!options.json || typeof options.json !== "object" || Array.isArray(options.json))) {
    throw new SitesRemoteHttpError("REMOTE_URL_INVALID");
  }
  if (method === "POST") {
    try { requestBody = Buffer.from(JSON.stringify(options.json), "utf8"); }
    catch { throw new SitesRemoteHttpError("REMOTE_URL_INVALID"); }
    if (requestBody.byteLength > 512 * 1024) throw new SitesRemoteHttpError("REMOTE_RESPONSE_TOO_LARGE");
  }
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(), timeoutMs);
  const signal = options.signal ? AbortSignal.any([deadline.signal, options.signal]) : deadline.signal;
  let incoming: IncomingMessage | undefined;
  const started = performance.now();
  let phase: SitesRemoteHttpPhase = "dns";
  try {
    const hostname = url.hostname.replace(/^\[|\]$/g, "");
    const target = await resolveTarget(hostname, signal);
    signal.throwIfAborted();
    phase = agent ? "queue" : "connect";
    let removeHeaderAbort = () => {};
    incoming = await new Promise<IncomingMessage>((resolve, reject) => {
      const requestOptions: RequestOptions = {
        protocol: "https:",
        hostname: target.address,
        family: target.family,
        port: 443,
        path: `${url.pathname}${url.search}`,
        method,
        headers: {
          Host: url.host,
          Accept: format === "css" ? "text/css" : format !== "text" ? "application/json" : "text/html, application/xml, text/xml;q=0.9",
          "Accept-Encoding": "identity",
          "User-Agent": "iNrCy-WordPress-Connector/1.0",
          ...(requestBody ? { "Content-Type": "application/json; charset=utf-8", "Content-Length": String(requestBody.byteLength) } : {}),
          ...(options.authorization ? { Authorization: options.authorization } : {}),
        },
        servername: isIP(target.hostname) ? "" : target.hostname,
        checkServerIdentity: (agent?.options as RequestOptions | undefined)?.checkServerIdentity
          ?? ((_hostname, certificate) => checkServerIdentity(target.hostname, certificate)),
        rejectUnauthorized: true,
        minVersion: "TLSv1.2",
        maxHeaderSize: 16 * 1024,
        agent: agent ?? false,
        signal,
      };
      if (agent) {
        // A newly validated DNS address must not wait behind an idle socket
        // belonging to a former IP/TLS pool key. Never reuse that old address.
        const key = agent.getName({ ...requestOptions, host: target.address });
        for (const [other, sockets] of Object.entries(agent.freeSockets)) if (other !== key) {
          for (const socket of sockets ?? []) socket.destroy();
        }
      }
      const request = requestHttps(requestOptions, response => { phase = "headers"; resolve(response); });
      request.once("socket", socket => {
        const secure = socket as TLSSocket;
        // A direct handoff to an Agent queue may omit reusedSocket even though
        // its TLS handshake and certificate validation have already completed.
        if (request.reusedSocket || secure.encrypted === true && secure.authorized === true) {
          phase = "headers"; return;
        }
        phase = socket.connecting === false ? "tls" : "connect";
        if (socket.connecting !== false) socket.once("connect", () => { phase = "tls"; });
        socket.once("secureConnect", () => { phase = "headers"; });
      });
      request.once("error", reject);
      if (agent) {
        // Node can defer an aborted queued ClientRequest's error until a socket
        // is assigned. Reject now; its deadline includes time in the queue.
        const abort = () => { request.destroy(); reject(new SitesRemoteHttpError("REMOTE_ABORTED")); };
        signal.addEventListener("abort", abort, { once: true });
        removeHeaderAbort = () => signal.removeEventListener("abort", abort);
        if (signal.aborted) abort();
      }
      request.end(requestBody);
    }).finally(() => removeHeaderAbort());
    const status = incoming.statusCode ?? 0;
    if (status >= 300 && status < 400) throw new SitesRemoteHttpError("REMOTE_REDIRECT_REFUSED");
    if (status < 200 || status > 599) throw new SitesRemoteHttpError("REMOTE_RESPONSE_INVALID");
    const contentType = String(incoming.headers["content-type"] || "").split(";", 1)[0].trim().toLowerCase();
    const encoding = String(incoming.headers["content-encoding"] || "identity").trim().toLowerCase();
    if ((format === "css" ? contentType !== "text/css" : format !== "text" ? !/^application\/(?:[a-z0-9.+-]+\+)?json$/u.test(contentType) : !["text/html","application/xhtml+xml","application/xml","text/xml","text/plain"].includes(contentType)) || encoding !== "identity") throw new SitesRemoteHttpError("REMOTE_RESPONSE_INVALID");
    const contentLength = incoming.headers["content-length"];
    if (contentLength !== undefined && (!/^\d+$/u.test(String(contentLength)) || Number(contentLength) > maxBytes)) throw new SitesRemoteHttpError("REMOTE_RESPONSE_TOO_LARGE");
    const chunks: Buffer[] = [];
    let bytes = 0;
    phase = "body";
    for await (const chunk of incoming) {
      signal.throwIfAborted();
      const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      bytes += part.byteLength;
      if (bytes > maxBytes) throw new SitesRemoteHttpError("REMOTE_RESPONSE_TOO_LARGE");
      chunks.push(part);
    }
    signal.throwIfAborted();
    let data: unknown;
    try {
      if (format === "json-text" || format === "css") {
        // Preserve the exact UTF-8 manifest, including whitespace/newline, for its persisted digest.
        const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks));
        if (format === "json-text") JSON.parse(text); data = text;
      } else {
        const text = Buffer.concat(chunks).toString("utf8").replace(/^\uFEFF/u, ""); data = format === "text" ? text : JSON.parse(text);
      }
    }
    catch { throw new SitesRemoteHttpError("REMOTE_RESPONSE_INVALID"); }
    // Only the WordPress pagination headers survive; cookies, location and
    // arbitrary response headers never leave this server transport.
    const headers = new Headers();
    for (const key of ["x-wp-total", "x-wp-totalpages"]) {
      const value = incoming.headers[key];
      if (typeof value === "string" && /^\d{1,9}$/u.test(value)) headers.set(key, value);
    }
    if (format === "text") { const robots = incoming.headers["x-robots-tag"]; if (typeof robots === "string" && robots.length <= 512 && !/[\r\n\0]/u.test(robots)) headers.set("x-robots-tag",robots); }
    return { status, headers, data, ...(format === "text" ? { robotsHeaders: readRobotsHeaders(incoming) } : {}) };
  } catch (error) {
    const safe = safeNetworkError(error, signal, deadline.signal.aborted);
    const elapsed = performance.now() - started;
    throw new SitesRemoteHttpError(safe.code, { phase, durationMs: Number.isFinite(elapsed) ? Math.min(60_000, Math.max(0, Math.round(elapsed))) : 0 });
  } finally {
    clearTimeout(timer);
    incoming?.destroy();
  }
}

export function requestPublicHttpsJson(input: string, options: SitesRemoteJsonOptions = {}): Promise<SitesRemoteJsonResponse> { return requestPublicHttpsData(input,options,"json"); }

/** One explicit read operation only. No global pool, identity cache or retry. */
export function createPublicHttpsJsonSession() {
  const lifetime = new AbortController();
  class ReadAgent extends HttpsAgent {
    override keepSocketAlive(socket: Socket) {
      // When DNS rotates while a request is active, free its old socket once
      // another pool key is queued instead of retaining the only socket slot.
      return !lifetime.signal.aborted && !Object.values(this.requests).some(requests => requests?.length)
        && super.keepSocketAlive(socket);
    }
  }
  let pool: { origin: string; agent: ReadAgent } | undefined;
  return {
    async requestJson(input: string, options: SitesRemoteJsonOptions = {}): Promise<SitesRemoteJsonResponse> {
      if (lifetime.signal.aborted) throw new SitesRemoteHttpError("REMOTE_ABORTED");
      if (options.method !== undefined && options.method !== "GET" || options.json !== undefined) throw new SitesRemoteHttpError("REMOTE_URL_INVALID");
      const url = validatePublicHttpsUrl(input);
      if (pool && pool.origin !== url.origin) throw new SitesRemoteHttpError("REMOTE_URL_INVALID");
      if (!pool) {
        const hostname = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/u, "");
        // Node keys custom identity callbacks. One stable callback explicitly
        // verifies the original hostname, never the pinned numerical address.
        const verifyIdentity: typeof checkServerIdentity = (_hostname, certificate) => checkServerIdentity(hostname, certificate);
        pool = { origin: url.origin, agent: new ReadAgent({ keepAlive: true, maxSockets: 1, maxTotalSockets: 1,
          maxFreeSockets: 1, maxCachedSessions: 0, checkServerIdentity: verifyIdentity }) };
      }
      const signal = options.signal ? AbortSignal.any([lifetime.signal, options.signal]) : lifetime.signal;
      return requestPublicHttpsData(input, { ...options, signal }, "json", pool.agent);
    },
    close() { lifetime.abort(); pool?.agent.destroy(); },
  };
}
/** Public frontend audit only: GET and no Authorization, including after domain ownership is verified. */
export async function requestPublicHttpsText(input: string, options: Pick<SitesRemoteJsonOptions,"signal"|"timeoutMs"|"maxBytes"> = {}): Promise<{status:number;headers:Headers;text:string;robotsHeaders?:SitesRobotsHeaders}> {
  const result = await requestPublicHttpsData(input,{method:"GET",signal:options.signal,timeoutMs:options.timeoutMs,maxBytes:options.maxBytes},"text");
  if(typeof result.data !== "string")throw new SitesRemoteHttpError("REMOTE_RESPONSE_INVALID");
  return {status:result.status,headers:result.headers,text:result.data,...(result.robotsHeaders ? {robotsHeaders:result.robotsHeaders} : {})};
}

/** Public JSON artifact, returned byte-faithful as UTF-8 text. GET only, no credentials. */
export async function requestPublicHttpsJsonText(input: string, options: Pick<SitesRemoteJsonOptions,"signal"|"timeoutMs"|"maxBytes"> = {}): Promise<{status:number;headers:Headers;text:string}> {
  const result = await requestPublicHttpsData(input,{method:"GET",signal:options.signal,timeoutMs:options.timeoutMs,maxBytes:options.maxBytes},"json-text");
  if(typeof result.data !== "string")throw new SitesRemoteHttpError("REMOTE_RESPONSE_INVALID");
  return {status:result.status,headers:result.headers,text:result.data};
}

/** Publication CSS only: strict text/css and exact UTF-8 bytes, GET without Authorization. */
export async function requestPublicHttpsCssText(input: string, options: Pick<SitesRemoteJsonOptions,"signal"|"timeoutMs"|"maxBytes"> = {}): Promise<{status:number;headers:Headers;text:string}> {
  const result = await requestPublicHttpsData(input,{method:"GET",signal:options.signal,timeoutMs:options.timeoutMs,maxBytes:options.maxBytes},"css");
  if(typeof result.data !== "string")throw new SitesRemoteHttpError("REMOTE_RESPONSE_INVALID");
  return {status:result.status,headers:result.headers,text:result.data};
}
