import "server-only";
import { SiteApiError, requireSiteAccess, siteError, siteId, siteVersion, type SiteAccess } from "./access";
import { decryptSiteCredentials } from "./credentials";
import { readWordPressStoredConnection, type WordPressStoredConnection } from "./store";
import type { WordPressCredentials } from "./wordpress";
import type { SiteContentKind, SiteWorkspaceTarget } from "./workspaceContracts";
import type { SiteErrorCode } from "./contracts";

export type SiteWorkspaceContext = SiteAccess & {
  connection: WordPressStoredConnection;
  credentials: WordPressCredentials;
  siteUrl: string;
};
export function workspaceTarget(input: Record<string, unknown>, fromQuery = false): SiteWorkspaceTarget {
  return { connectionId: siteId(input.connectionId), connectionVersion: siteVersion(fromQuery ? Number(input.connectionVersion) : input.connectionVersion) };
}
export function workspaceQueryTarget(request: Request) {
  return workspaceTarget(Object.fromEntries(new URL(request.url).searchParams), true);
}
export function siteContentKind(value: unknown): SiteContentKind {
  if (value !== "pages" && value !== "posts") throw new SiteApiError("SITE_INVALID_REQUEST");
  return value;
}
export function siteContentId(value: unknown): number {
  const id = typeof value === "string" && /^\d{1,15}$/u.test(value) ? Number(value) : value;
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 1) throw new SiteApiError("SITE_INVALID_REQUEST");
  return id;
}
export function siteRevision(value: unknown): string {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/u.test(value)) throw new SiteApiError("SITE_INVALID_REQUEST");
  return value;
}
export function workspacePage(value: unknown, fallback = 1): number {
  if (value === undefined || value === null || value === "") return fallback;
  const number = typeof value === "string" && /^\d{1,3}$/u.test(value) ? Number(value) : value;
  if (!Number.isSafeInteger(number) || Number(number) < 1 || Number(number) > 100) throw new SiteApiError("SITE_INVALID_REQUEST");
  return Number(number);
}
export async function resolveWorkspaceConnection(access: SiteAccess, target: SiteWorkspaceTarget, mode:"workspace"|"setup"="workspace"): Promise<SiteWorkspaceContext> {
  const connection = await readWordPressStoredConnection(access.accountId, true);
  if (!connection) throw new SiteApiError("SITE_NOT_CONNECTED", 404);
  if (connection.id !== target.connectionId || connection.version !== target.connectionVersion) throw new SiteApiError("SITE_CONNECTION_CHANGED", 409);
  if (!connection.credential_enc) throw new SiteApiError("SITE_ENCRYPTION_UNAVAILABLE", 503);
  const credentials = decryptSiteCredentials<WordPressCredentials>({ provider: "wordpress", accountId: access.accountId, connectionId: connection.id }, connection.credential_enc);
  if (credentials.siteUrl !== connection.snapshot.siteUrl) throw new SiteApiError("SITE_ENCRYPTION_UNAVAILABLE", 503);
  // Only installation and the connection test can run without the companion.
  return { ...access, connection, credentials: mode==="setup"?credentials:{...credentials,requireCompanion:true}, siteUrl: connection.snapshot.siteUrl };
}
export async function revalidateWorkspaceContext(request: Request, context: SiteWorkspaceContext): Promise<void> {
  const access = await requireSiteAccess(request);
  if (access.actorId !== context.actorId || access.accountId !== context.accountId) throw new SiteApiError("SITE_ACCOUNT_CHANGED", 409);
  const current = await readWordPressStoredConnection(access.accountId);
  if (!current || current.id !== context.connection.id || current.version !== context.connection.version || current.snapshot.siteUrl !== context.siteUrl) throw new SiteApiError("SITE_CONNECTION_CHANGED", 409);
}
const CONTENT_ERRORS: Record<string, { code: SiteErrorCode; status: number }> = {
  WP_CONTENT_WRITE_GUARD_REJECTED: { code: "SITE_ACCOUNT_CHANGED", status: 409 },
  WP_CONTENT_INVALID_INPUT: { code: "SITE_INVALID_REQUEST", status: 400 },
  WP_CONTENT_NOT_FOUND: { code: "SITE_CONTENT_UNAVAILABLE", status: 404 },
  WP_CONTENT_INVALID_RESPONSE: { code: "SITE_INVALID_RESPONSE", status: 502 },
  WP_CONTENT_REVISION_CONFLICT: { code: "SITE_CONTENT_CHANGED", status: 409 },
  WP_CONTENT_FIELD_UNAVAILABLE: { code: "SITE_CONTENT_UNSUPPORTED", status: 422 },
  WP_CONTENT_EDITOR_UNSUPPORTED: { code: "SITE_EDITOR_UNSUPPORTED", status: 422 },
  WP_CONTENT_MARKUP_CHANGE_REFUSED: { code: "SITE_INVALID_PATCH", status: 422 },
  WP_CONTENT_PUBLICATION_CONFIRMATION_REQUIRED: { code: "SITE_PUBLISHED_CONFIRMATION_REQUIRED", status: 409 },
  WP_CONTENT_WRITE_REJECTED: { code: "SITE_PERMISSION_DENIED", status: 422 },
  WP_CONTENT_WRITE_OUTCOME_UNKNOWN: { code: "SITE_RECONCILIATION_REQUIRED", status: 409 },
  WP_CONTENT_VERIFICATION_FAILED: { code: "SITE_RECONCILIATION_REQUIRED", status: 409 },
};
export function workspaceErrorCode(error: unknown): SiteErrorCode {
  if (error instanceof SiteApiError) return error.code;
  if (error && typeof error === "object" && "outcome" in error && (error.outcome === "unknown" || error.outcome === "applied-unverified")) return "SITE_RECONCILIATION_REQUIRED";
  const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
  return CONTENT_ERRORS[code]?.code ?? "SITE_UNAVAILABLE";
}
export function workspaceError(error: unknown) {
  const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
  if (error && typeof error === "object" && "outcome" in error && (error.outcome === "unknown" || error.outcome === "applied-unverified")) return siteError(new SiteApiError("SITE_RECONCILIATION_REQUIRED", 409));
  const mapped = CONTENT_ERRORS[code];
  return siteError(mapped ? new SiteApiError(mapped.code, mapped.status) : error);
}
