import "server-only";
import { withSiteSignal } from "./siteOperationSignal";
import { randomUUID } from "node:crypto";
import { siteAdminDatabase as supabaseAdmin } from "./siteAdminDatabase";
import { SiteApiError, siteId, siteVersion, type SiteAccess } from "@/lib/sites/access";
import { normalizeWordPressSiteUrl, type WordPressCredentials } from "@/lib/sites/wordpress";
import { wordPressConnectionDto, type WordPressStoredConnection } from "@/lib/sites/store";
import { encryptWordPressPoolCredentials } from "./poolCredentials";
import { WordPressPoolError, type WordPressPoolErrorCode, type WordPressPoolAssignment, type WordPressPoolAssignmentStatus, type WordPressPoolQualificationProof } from "./poolContracts";

export type WordPressPoolUnit = {
  id: string; technical_url: string; qualification_status: "pending" | "ready" | "blocked";
  qualification_revision: number; qualification_fingerprint: string | null; version: number; credential_enc?: string | null;
};
export type WordPressPoolReservation = {
  id: string; pool_id: string; account_id: string; actor_id: string | null;
  idempotency_key: string; request_hash: string; status: WordPressPoolAssignmentStatus;
  qualification_revision: number; pool_version: number; fence: string; lease_expires_at: string;
  connection_id: string | null;
};
const UNIT_COLUMNS = "id,technical_url,qualification_status,qualification_revision,qualification_fingerprint,version";
const OP_COLUMNS = "id,pool_id,account_id,actor_id,idempotency_key,request_hash,status,qualification_revision,pool_version,fence,lease_expires_at,connection_id";
const CODES = new Set<WordPressPoolErrorCode>(["SITE_POOL_INVALID_REQUEST", "SITE_POOL_UNAVAILABLE", "SITE_POOL_CONFLICT", "SITE_POOL_RESERVATION_EXPIRED", "SITE_POOL_NOT_READY", "SITE_POOL_STORAGE_UNAVAILABLE", "SITE_POOL_CREDENTIALS_UNAVAILABLE", "SITE_POOL_RECONCILIATION_REQUIRED"]);
export function poolDatabaseError(error: { code?: string; message?: string } | null): void {
  if (!error) return;
  if (error.code === "23505") throw new WordPressPoolError("SITE_POOL_CONFLICT");
  if (CODES.has(error.message as WordPressPoolErrorCode)) throw new WordPressPoolError(error.message as WordPressPoolErrorCode);
  throw new WordPressPoolError("SITE_POOL_STORAGE_UNAVAILABLE", 503);
}
function administrator(access: SiteAccess) { if (!access.canManageInfrastructure) throw new SiteApiError("SITE_ACCESS_DENIED", 403); }
function fingerprint(value: string) { if (!/^[a-f0-9]{64}$/u.test(value)) throw new WordPressPoolError("SITE_POOL_INVALID_REQUEST", 400); return value; }
function qualificationProof(value: WordPressPoolQualificationProof): WordPressPoolQualificationProof {
  if (value?.version !== 1 || typeof value.proofId !== "string" || !/^[a-zA-Z0-9._:-]{1,120}$/u.test(value.proofId)
    || value.backupVerified !== true || value.installationScopeVerified !== true || value.blankWordPressVerified !== true
    || value.exclusiveCredentialsVerified !== true || value.technicalUrlVerified !== true) throw new WordPressPoolError("SITE_POOL_NOT_READY");
  return { version: 1, proofId: value.proofId, backupVerified: true, installationScopeVerified: true, blankWordPressVerified: true, exclusiveCredentialsVerified: true, technicalUrlVerified: true };
}
/** Registers an explicitly reviewed installation; registration alone never makes it available. */
export async function registerWordPressPoolCandidate(access: SiteAccess, input: { resourceKey: string; technicalUrl: string; displayName: string }): Promise<WordPressPoolUnit> {
  administrator(access);
  if (!/^Base [1-9][0-9]{0,2}$/u.test(input.displayName)) throw new WordPressPoolError("SITE_POOL_INVALID_REQUEST", 400);
  const result = await supabaseAdmin.from("site_wordpress_pool").insert({ id: randomUUID(), display_name: input.displayName, resource_key: fingerprint(input.resourceKey), technical_url: normalizeWordPressSiteUrl(input.technicalUrl), created_by: access.actorId })
    .select(UNIT_COLUMNS).single();
  poolDatabaseError(result.error);
  if (!result.data) throw new WordPressPoolError("SITE_POOL_STORAGE_UNAVAILABLE", 503);
  return result.data as unknown as WordPressPoolUnit;
}
/** No remote call: accepts only the controlled process's whitelist proof and a scoped credential. */
export async function qualifyWordPressPoolCandidate(access: SiteAccess, input: { id: string; expectedVersion: number; expectedQualificationRevision: number; technicalUrl: string; fingerprint: string; proof: WordPressPoolQualificationProof; credentials: WordPressCredentials }): Promise<void> {
  administrator(access);
  const id = siteId(input.id), expectedVersion = siteVersion(input.expectedVersion), proof = qualificationProof(input.proof);
  if (!Number.isSafeInteger(input.expectedQualificationRevision) || input.expectedQualificationRevision < 0 || input.expectedQualificationRevision >= 2147483647) throw new WordPressPoolError("SITE_POOL_INVALID_REQUEST", 400);
  const technicalUrl = normalizeWordPressSiteUrl(input.technicalUrl);
  const encrypted = encryptWordPressPoolCredentials({ poolId: id, qualificationRevision: input.expectedQualificationRevision + 1, technicalUrl }, input.credentials);
  const result = await supabaseAdmin.rpc("site_wordpress_pool_qualify", { p_pool_id: id, p_expected_version: expectedVersion, p_expected_qualification_revision: input.expectedQualificationRevision,
    p_technical_url: technicalUrl, p_fingerprint: fingerprint(input.fingerprint), p_proof: proof, p_credential_enc: encrypted, p_actor_id: access.actorId });
  poolDatabaseError(result.error);
  if (result.data !== true) throw new WordPressPoolError("SITE_POOL_CONFLICT");
}
export async function readWordPressPoolReservation(access: SiteAccess, id: string): Promise<WordPressPoolReservation> {
  const result = await supabaseAdmin.from("site_wordpress_pool_assignments").select(OP_COLUMNS).eq("id", siteId(id)).eq("account_id", access.accountId).maybeSingle();
  poolDatabaseError(result.error);
  if (!result.data) throw new WordPressPoolError("SITE_POOL_CONFLICT");
  return result.data as unknown as WordPressPoolReservation;
}
export async function readCurrentWordPressPoolReservation(access: SiteAccess, signal?: AbortSignal): Promise<WordPressPoolReservation | null> {
  const result = await withSiteSignal(supabaseAdmin.from("site_wordpress_pool_assignments").select(OP_COLUMNS).eq("account_id", access.accountId).in("status", ["reserved", "assigned"]), signal).maybeSingle();
  signal?.throwIfAborted();
  poolDatabaseError(result.error);
  return result.data as unknown as WordPressPoolReservation | null;
}
export async function readWordPressPoolUnit(reservation: WordPressPoolReservation, includeSecret = false, signal?: AbortSignal): Promise<WordPressPoolUnit> {
  const result = await withSiteSignal(supabaseAdmin.from("site_wordpress_pool").select(UNIT_COLUMNS + (includeSecret ? ",credential_enc" : "")).eq("id", reservation.pool_id), signal).maybeSingle();
  signal?.throwIfAborted();
  poolDatabaseError(result.error);
  if (!result.data) throw new WordPressPoolError("SITE_POOL_NOT_READY");
  return result.data as unknown as WordPressPoolUnit;
}
/** Only this DTO should cross a route boundary; the current connection is fetched account-scoped. */
export function wordPressPoolAssignmentDto(reservation: WordPressPoolReservation, unit: WordPressPoolUnit, connection: WordPressStoredConnection | null): WordPressPoolAssignment {
  if (unit.id !== reservation.pool_id || (reservation.status === "assigned" && (!connection || connection.id !== reservation.connection_id || connection.account_id !== reservation.account_id))) throw new WordPressPoolError("SITE_POOL_RECONCILIATION_REQUIRED");
  const expiresAt = Date.parse(reservation.lease_expires_at);
  const status = reservation.status === "reserved" && (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) ? "needs_attention" : reservation.status;
  return { id: reservation.id, status, technicalUrl: unit.technical_url, connection: reservation.status === "assigned" && connection ? wordPressConnectionDto(connection) : null, publicationAllowed: reservation.status === "assigned", domainConnectionAllowed: false };
}
export async function releaseWordPressPoolReservation(access: SiteAccess, reservation: WordPressPoolReservation): Promise<void> {
  if (reservation.account_id !== access.accountId || reservation.actor_id !== access.actorId) throw new SiteApiError("SITE_ACCOUNT_CHANGED", 409);
  const result = await supabaseAdmin.rpc("site_wordpress_pool_release", { p_assignment_id: reservation.id, p_account_id: access.accountId, p_actor_id: access.actorId, p_fence: reservation.fence });
  poolDatabaseError(result.error);
  if (result.data !== true) throw new WordPressPoolError("SITE_POOL_CONFLICT");
}
