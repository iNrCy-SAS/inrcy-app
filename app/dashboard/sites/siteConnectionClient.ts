import { siteReadDeadline } from "./siteReadDeadline";

export class SiteConnectionRequestError extends Error {
  readonly code: string;
  constructor(code: string) { super(code); this.name = "SiteConnectionRequestError"; this.code = code; }
}

/** Only our finite error codes reach the interface; remote error text is never shown. */
export function siteConnectionErrorKey(code: string | null): string {
  if (!code) return "connectionErrorGeneric";
  if (code === "SITE_SQL_CAPACITY_UNAVAILABLE") return "launchWaitingCapacity";
  const keys: Partial<Record<SiteErrorCode, string>> = {
    SITE_AUTH_REQUIRED: "connectionErrorAccess", SITE_ACCESS_DENIED: "connectionErrorAccess", SITE_PREMIUM_REQUIRED: "connectionErrorAccess", SITE_PRESTIGE_REQUIRED: "creationPrestigeRequired", SITE_ORIGIN_REJECTED: "connectionErrorAccess",
    SITE_ACCOUNT_CHANGED: "connectionErrorConflict", SITE_CONFLICT: "connectionErrorConflict", SITE_NOT_CONNECTED: "connectionErrorConflict",
    SITE_STORAGE_UNAVAILABLE: "connectionErrorStorage", SITE_ENCRYPTION_UNAVAILABLE: "connectionErrorStorage",
    SITE_INVALID_URL: "connectionErrorInvalidUrl", SITE_UNSAFE_URL: "connectionErrorInvalidUrl", SITE_REDIRECT_REQUIRED: "connectionErrorRedirect",
    SITE_INVALID_CREDENTIALS: "connectionErrorAuth", SITE_AUTH_FAILED: "connectionErrorAuth", SITE_APP_PASSWORD_REQUIRED: "connectionErrorAppPassword",
    SITE_PERMISSION_DENIED: "connectionErrorPermissions", SITE_TIMEOUT: "connectionErrorTimeout", SITE_TLS_FAILED: "connectionErrorTls",
    SITE_REST_UNAVAILABLE: "connectionErrorUnavailable", SITE_NETWORK_UNAVAILABLE: "connectionErrorUnavailable", SITE_INVALID_RESPONSE: "connectionErrorUnavailable", SITE_UNAVAILABLE: "connectionErrorUnavailable",
    SITE_CONNECTION_CHANGED: "workspaceErrorChanged", SITE_CONTENT_CHANGED: "workspaceErrorChanged",
    SITE_CONTENT_UNAVAILABLE: "workspaceErrorContent", SITE_CONTENT_UNSUPPORTED: "workspaceErrorContent", SITE_CONTENT_TOO_LARGE: "workspaceErrorContent",
    SITE_EDITOR_UNSUPPORTED: "workspaceErrorEditor", SITE_INVALID_PATCH: "workspaceErrorEditor",
    SITE_WORDPRESS_REQUEST_UNCLEAR: "wordpressNeedsPrecision", SITE_WORDPRESS_REQUEST_UNSUPPORTED: "wordpressUnsupportedEdit",
    SITE_CHANGE_NOT_FOUND: "workspaceErrorProposal", SITE_CHANGE_STATE_CONFLICT: "workspaceErrorProposal",
    SITE_PUBLISHED_CONFIRMATION_REQUIRED: "workspaceErrorPublished", SITE_RECONCILIATION_REQUIRED: "workspaceErrorReconcile",
    SITE_AI_UNAVAILABLE: "workspaceErrorAi", SITE_AI_INVALID_RESPONSE: "workspaceErrorAi", SITE_AI_QUOTA_EXCEEDED: "workspaceErrorQuota", SITE_NOTHING_TO_APPLY: "workspaceErrorEmpty",
  };
  return keys[code as SiteErrorCode] || "connectionErrorGeneric";
}

/** One interactive pass; capacity waiting preserves the caller's saved intent. */
export async function requestAdminPoolPreparation(accountId: string, signal: AbortSignal): Promise<string> {
  let result: { status: string; workers: unknown[] };
  try { result = await requestSiteJson("/api/sites/pool/run", accountId, signal, "POST", {}); }
  catch (error) {
    // A fresh capacity refusal can race the probe. It is the same queued wait,
    // including the legacy HTTP503 response, and must not stop automatic resume.
    if (!signal.aborted && error instanceof SiteConnectionRequestError && error.code === "SITE_SQL_CAPACITY_UNAVAILABLE") return "waiting_capacity";
    throw error;
  }
  if (!["ready", "pending", "idle", "busy", "waiting_capacity", "configuration_required"].includes(result.status)
    || !Array.isArray(result.workers) || result.workers.length > 32) throw new SiteConnectionRequestError("SITE_INVALID_RESPONSE");
  if (result.status === "configuration_required") throw new SiteConnectionRequestError("SITE_POOL_NOT_READY");
  return result.status;
}

export function siteRequestErrorCode(error: unknown): string {
  return error instanceof SiteConnectionRequestError ? error.code : "SITE_REQUEST_FAILED";
}

async function readProposalStream(response: Response, notify: (percent: number) => void) {
  const reader = response.body?.getReader();
  if (!reader) throw new SiteConnectionRequestError("SITE_REQUEST_FAILED");
  const decoder = new TextDecoder();
  let buffer = "", last = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) throw new SiteConnectionRequestError("SITE_REQUEST_FAILED");
      buffer += decoder.decode(chunk.value, { stream: true });
      let end: number;
      while ((end = buffer.indexOf("\n")) >= 0) {
        const event = JSON.parse(buffer.slice(0, end));
        buffer = buffer.slice(end + 1);
        if (event.result && typeof event.result === "object") return event.result;
        if (Number.isInteger(event.progress) && event.progress > last && event.progress < 100) {
          last = event.progress;
          notify(last);
        }
      }
    }
  } finally { reader.releaseLock(); }
}

export async function requestSiteJson<T>(endpoint: string, accountId: string, signal: AbortSignal, method = "GET", body?: unknown, readHeaders?: Record<string,string>, onProgress?: (percent: number) => void): Promise<T> {
  // A stalled preparation read must not leave the studio locked. Never time out or
  // replay a paid operation, a save or a publication through this read policy.
  if (method === "GET" && ["/api/sites/creation-plan", "/api/sites/generation-journal", "/api/sites/drafts", "/api/sites/direct"].includes(endpoint)) {
    const deadline = siteReadDeadline(signal, 25000);
    try {
      const result = await sendSiteJson<T>(endpoint, accountId, deadline.signal, method, body, readHeaders, onProgress);
      deadline.signal.throwIfAborted();
      return result;
    } catch (issue) {
      if (!signal.aborted && deadline.didTimeout()) throw new SiteConnectionRequestError("SITE_TIMEOUT");
      throw issue;
    } finally { deadline.dispose(); }
  }
  return sendSiteJson<T>(endpoint, accountId, signal, method, body, readHeaders, onProgress);
}

async function sendSiteJson<T>(endpoint: string, accountId: string, signal: AbortSignal, method: string, body?: unknown, readHeaders?: Record<string,string>, onProgress?: (percent: number) => void): Promise<T> {
  // React can immediately unmount the initial read (notably Strict Mode on
  // localhost). Let its cleanup cancel the request before it reaches WordPress.
  if (method === "GET" && (endpoint === "/api/sites/workspace-path" || endpoint === "/api/sites/creation-access" || endpoint === "/api/sites/creation-plan"
    || endpoint === "/api/sites/wordpress" || endpoint.startsWith("/api/sites/wordpress/content?"))) {
    await Promise.resolve();
    if (signal.aborted) throw signal.reason;
  }
  const response = await fetch(endpoint, {
    method,
    cache: "no-store",
    headers: { ...(method === "GET" ? readHeaders : {}), ...(onProgress ? { Accept: "application/x-ndjson" } : {}), "X-Inrcy-Account-Id": accountId, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    signal,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const payload = (onProgress && response.headers?.get?.("content-type")?.startsWith("application/x-ndjson")
    ? await readProposalStream(response, onProgress) : await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!response.ok || !payload || payload.ok !== true) {
    const fallback = response.status === 401 ? "SITE_AUTH_REQUIRED" : response.status === 403 ? "SITE_ACCESS_DENIED" : "SITE_REQUEST_FAILED";
    const code = typeof payload?.code === "string" && /^SITE_[A-Z0-9_]{1,100}$/.test(payload.code) ? payload.code : fallback;
    throw new SiteConnectionRequestError(code);
  }
  if (typeof payload.accountId === "string" && payload.accountId !== accountId) throw new SiteConnectionRequestError("SITE_ACCOUNT_CHANGED");
  onProgress?.(100);
  return payload as T;
}
import type { SiteErrorCode } from "@/lib/sites/contracts";
