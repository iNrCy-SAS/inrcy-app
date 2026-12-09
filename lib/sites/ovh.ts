import "server-only";

import { createHash } from "node:crypto";

/** Official API v1 endpoints. Never accept a caller-supplied API origin. */
export const OVH_ENDPOINTS = {
  "ovh-eu": "https://api.eu.ovhcloud.com/1.0",
  "ovh-ca": "https://api.ca.ovhcloud.com/1.0",
  "ovh-us": "https://api.us.ovhcloud.com/1.0",
} as const;
export type OvhEndpoint = keyof typeof OVH_ENDPOINTS;
export type OvhConfiguration = {
  endpoint: OvhEndpoint;
  applicationKey: string;
  applicationSecret: string;
  consumerKey: string;
};
export type OvhConfigurationStatus = {
  ready: boolean;
  configured: boolean;
  endpoint: OvhEndpoint | null;
  missing: string[];
  invalid: string[];
};
export type OvhEnvironment = Record<string, string | undefined>;
export type OvhErrorCode = "not_configured" | "invalid_configuration" | "forbidden_path" | "timeout" | "credentials_rejected" | "access_denied" | "rate_limited" | "unavailable" | "invalid_response" | "response_too_large" | "request_limit";

/** Safe errors intentionally omit provider response text, credentials and URLs. */
export class OvhApiError extends Error {
  readonly code: OvhErrorCode;
  readonly status: number | null;
  constructor(code: OvhErrorCode, status: number | null = null) {
    super(`OVHcloud inventory: ${code}`);
    this.name = "OvhApiError";
    this.code = code;
    this.status = status;
  }
}

export function readOvhEnvironmentConfiguration(environment: OvhEnvironment = process.env): OvhConfiguration {
  return {
    endpoint: (environment.OVH_ENDPOINT?.trim() || "ovh-eu") as OvhEndpoint,
    applicationKey: environment.OVH_APPLICATION_KEY?.trim() || "",
    applicationSecret: environment.OVH_APPLICATION_SECRET?.trim() || "",
    consumerKey: environment.OVH_CONSUMER_KEY?.trim() || "",
  };
}

export function getOvhConfigurationStatus(configuration: Partial<OvhConfiguration> = readOvhEnvironmentConfiguration()): OvhConfigurationStatus {
  const missing: string[] = [];
  const invalid: string[] = [];
  const credentials = [
    ["applicationKey", "OVH_APPLICATION_KEY"],
    ["applicationSecret", "OVH_APPLICATION_SECRET"],
    ["consumerKey", "OVH_CONSUMER_KEY"],
  ] as const;
  for (const [field, variable] of credentials) {
    const value = configuration[field];
    if (typeof value !== "string" || !value.trim()) missing.push(variable);
    else if (value.length > 1024 || /[\r\n\0]/u.test(value)) invalid.push(variable);
  }
  const endpoint = configuration.endpoint ?? "ovh-eu";
  if (!Object.hasOwn(OVH_ENDPOINTS, endpoint)) invalid.push("OVH_ENDPOINT");
  const ready = missing.length === 0 && invalid.length === 0;
  return { ready, configured: ready, endpoint: Object.hasOwn(OVH_ENDPOINTS, endpoint) ? endpoint : null, missing, invalid };
}

export type OvhClientOptions = {
  fetcher?: typeof fetch;
  now?: () => number;
  signal?: AbortSignal;
  timeoutMs?: number;
  maxResponseBytes?: number;
};
export type OvhReadOnlyClient = {
  readonly endpoint: OvhEndpoint;
  get: <T = unknown>(path: string) => Promise<T>;
};

function bounded(value: number | undefined, fallback: number, min: number, max: number) {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.floor(value))) : fallback;
}

/** This client only needs the inventory GETs. Even a GET to other APIs is denied. */
function assertInventoryPath(path: string) {
  if (typeof path !== "string" || path.length > 2048 || /[?#\\\s]/u.test(path)) throw new OvhApiError("forbidden_path");
  const parts = path.split("/");
  if (parts[0] !== "" || parts[1] !== "hosting" || !["web", "privateDatabase"].includes(parts[2])) throw new OvhApiError("forbidden_path");
  if (parts.length === 3) return;
  if (parts.length < 4 || parts.length > 6) throw new OvhApiError("forbidden_path");
  for (const encoded of parts.slice(3)) {
    let value: string;
    try { value = decodeURIComponent(encoded); } catch { throw new OvhApiError("forbidden_path"); }
    if (!value || value === "." || value === ".." || /[/\\?#\0-\x1f]/u.test(value)) throw new OvhApiError("forbidden_path");
  }
  if (parts[2] === "web" && parts.length === 5 && parts[4] === "websiteCreationCapabilities") return;
  if (parts.length >= 5 && !["attachedDomain", "database", "dump", "serviceInfos"].includes(parts[4])) throw new OvhApiError("forbidden_path");
  if (parts.length === 6 && parts[4] !== "database") throw new OvhApiError("forbidden_path");
  if (parts[2] === "privateDatabase" && parts[4] === "attachedDomain") throw new OvhApiError("forbidden_path");
}

async function readJson(response: Response, maxBytes: number): Promise<unknown> {
  const length = Number(response.headers.get("content-length"));
  if (Number.isFinite(length) && length > maxBytes) { void response.body?.cancel().catch(() => {}); throw new OvhApiError("response_too_large"); }
  const reader = response.body?.getReader();
  if (!reader) throw new OvhApiError("invalid_response");
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) { void reader.cancel().catch(() => {}); throw new OvhApiError("response_too_large"); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const buffer = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { buffer.set(chunk, offset); offset += chunk.byteLength; }
  try { return JSON.parse(new TextDecoder().decode(buffer)); } catch { throw new OvhApiError("invalid_response"); }
}

/**
 * Signature and time protocol: https://docs.ovhcloud.com/en/guides/manage-and-operate/api/first-steps
 * No mutation method is exposed. Dependencies are server-only test injection points.
 */
export function createOvhReadOnlyClient(configuration: OvhConfiguration = readOvhEnvironmentConfiguration(), options: OvhClientOptions = {}): OvhReadOnlyClient {
  const status = getOvhConfigurationStatus(configuration);
  if (!status.ready || !status.endpoint) throw new OvhApiError(status.invalid.length ? "invalid_configuration" : "not_configured");
  const endpoint = status.endpoint;
  const origin = OVH_ENDPOINTS[endpoint];
  const applicationKey = configuration.applicationKey.trim();
  const applicationSecret = configuration.applicationSecret.trim();
  const consumerKey = configuration.consumerKey.trim();
  const fetcher = options.fetcher ?? fetch;
  const now = options.now ?? Date.now;
  const timeoutMs = bounded(options.timeoutMs, 10_000, 250, 15_000);
  const maxBytes = bounded(options.maxResponseBytes, 1_048_576, 128, 2_097_152);
  let clock: { offset: number; readAt: number } | null = null;
  let clockRequest: Promise<number> | null = null;

  async function request(url: string, headers: HeadersInit = {}): Promise<unknown> {
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
    let response: Response;
    try {
      response = await fetcher(url, { method: "GET", headers: { Accept: "application/json", ...headers }, redirect: "error", credentials: "omit", cache: "no-store", signal });
      if (!response.ok) {
        // A cloned/custom stream can keep its cancellation promise pending.
        // Cleanup must never delay the bounded, redacted error response.
        void response.body?.cancel().catch(() => {});
        throw new OvhApiError(response.status === 401 ? "credentials_rejected" : response.status === 403 ? "access_denied" : response.status === 429 ? "rate_limited" : "unavailable", response.status);
      }
      return await readJson(response, maxBytes);
    } catch (error) {
      if (error instanceof OvhApiError) throw error;
      throw new OvhApiError(signal.aborted ? "timeout" : "unavailable");
    }
  }

  async function serverTimestamp(): Promise<number> {
    if (clock && now() - clock.readAt < 300_000) return Math.floor(now() / 1000) + clock.offset;
    if (!clockRequest) {
      clockRequest = (async () => {
        const remoteTime = await request(`${origin}/auth/time`);
        if (typeof remoteTime !== "number" || !Number.isSafeInteger(remoteTime) || remoteTime <= 0) throw new OvhApiError("invalid_response");
        clock = { offset: remoteTime - Math.floor(now() / 1000), readAt: now() };
        return remoteTime;
      })().finally(() => { clockRequest = null; });
    }
    return clockRequest;
  }

  return {
    endpoint,
    async get<T = unknown>(path: string): Promise<T> {
      assertInventoryPath(path);
      const timestamp = await serverTimestamp();
      if (options.signal?.aborted) throw new OvhApiError("timeout");
      const url = `${origin}${path}`;
      const signature = "$1$" + createHash("sha1").update([applicationSecret, consumerKey, "GET", url, "", String(timestamp)].join("+")).digest("hex");
      return request(url, { "X-Ovh-Application": applicationKey, "X-Ovh-Consumer": consumerKey, "X-Ovh-Timestamp": String(timestamp), "X-Ovh-Signature": signature }) as Promise<T>;
    },
  };
}
