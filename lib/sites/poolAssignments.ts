import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { siteAdminDatabase as supabaseAdmin } from "./siteAdminDatabase";
import { requireSiteAccess, siteId, SiteApiError, type SiteAccess } from "@/lib/sites/access";
import { inspectWordPressConnection, WordPressConnectorError, type WordPressConnectionInspection } from "@/lib/sites/wordpress";
import { encryptSiteCredentials, siteEncryptionReady } from "@/lib/sites/credentials";
import { readWordPressStoredConnection } from "@/lib/sites/store";
import { decryptWordPressPoolCredentials } from "./poolCredentials";
import { WordPressPoolError, type WordPressPoolAssignment } from "./poolContracts";
import { poolDatabaseError, readCurrentWordPressPoolReservation, readWordPressPoolReservation, readWordPressPoolUnit, wordPressPoolAssignmentDto, type WordPressPoolReservation } from "./poolStore";
import { createCommonPoolRecoveryStore, type CommonPoolRpcClient } from "./commonPoolRefillStore";
import { requireSiteCreationAccess } from "./creationAccess";

/** An authenticated read proved this unused candidate unsuitable; no assignment commit was attempted. */
export class WordPressPoolCandidateRejectedError extends WordPressPoolError {
  constructor(readonly reservation: WordPressPoolReservation, readonly evidenceHash: string) { super("SITE_POOL_NOT_READY"); }
}
/** This invocation made no assignment attempt; SQL still arbitrates every concurrent caller. */
export class WordPressPoolPrecommitInspectionUnavailableError extends WordPressPoolError {
  constructor(readonly reservation: WordPressPoolReservation, readonly evidenceHash: string) { super("SITE_POOL_NOT_READY"); }
}
function inspectionUnavailable(reservation:WordPressPoolReservation,source:string) {
  const evidenceHash=createHash("sha256").update(JSON.stringify({version:1,purpose:"precommit_inspection_unavailable",outcome:"precommit_not_attempted",assignmentId:reservation.id,poolId:reservation.pool_id,poolVersion:reservation.pool_version,qualificationRevision:reservation.qualification_revision,source})).digest("hex");
  return new WordPressPoolPrecommitInspectionUnavailableError(reservation,evidenceHash);
}
export async function deferUnavailableWordPressPoolCandidate(request:Request,unavailable:WordPressPoolPrecommitInspectionUnavailableError) {
  const access=await requireSiteCreationAccess(request);
  return deferUnavailableWordPressPoolCandidateForRecovery(access,unavailable,request.signal,()=>revalidate(request,access,true));
}
export async function deferUnavailableWordPressPoolCandidateForRecovery(access:SiteAccess,unavailable:WordPressPoolPrecommitInspectionUnavailableError,signal:AbortSignal,revalidateAccess:()=>Promise<void>) {
  const reservation=unavailable.reservation;
  signal.throwIfAborted();await revalidateAccess();
  if(reservation.account_id!==access.accountId||reservation.actor_id!==access.actorId)throw new SiteApiError("SITE_ACCOUNT_CHANGED",409);
  return createCommonPoolRecoveryStore(supabaseAdmin as unknown as CommonPoolRpcClient).deferAssignment({assignmentId:reservation.id,accountId:access.accountId,actorId:access.actorId,fence:reservation.fence,expectedPoolVersion:reservation.pool_version,qualificationRevision:reservation.qualification_revision,reason:"precommit_inspection_unavailable",evidenceHash:unavailable.evidenceHash,outcome:"precommit_not_attempted"});
}
export async function quarantineRejectedWordPressPoolCandidate(request: Request, rejected: WordPressPoolCandidateRejectedError) {
  const access = await requireSiteCreationAccess(request);
  await revalidate(request,access,true);
  return quarantineRejectedWordPressPoolCandidateForRecovery(access,rejected,request.signal,() => revalidate(request,access,true));
}
/** Internal worker boundary: its callback must freshly verify the original actor's account access. */
export async function quarantineRejectedWordPressPoolCandidateForRecovery(access: SiteAccess, rejected: WordPressPoolCandidateRejectedError, signal: AbortSignal, revalidateAccess: () => Promise<void>) {
  const reservation = rejected.reservation;
  signal.throwIfAborted(); await revalidateAccess();
  if (reservation.account_id !== access.accountId || reservation.actor_id !== access.actorId) throw new SiteApiError("SITE_ACCOUNT_CHANGED",409);
  return createCommonPoolRecoveryStore(supabaseAdmin as unknown as CommonPoolRpcClient).quarantineAssignment({assignmentId:reservation.id,accountId:access.accountId,actorId:access.actorId,fence:reservation.fence,expectedPoolVersion:reservation.pool_version,qualificationRevision:reservation.qualification_revision,reason:"AUTHENTICATED_INSPECTION_REJECTED",evidenceHash:rejected.evidenceHash,outcome:"known_invalid"});
}
/** Renew only the account's same reserved candidate; an unknown outcome is never released. */
export async function reconcileWordPressPoolReservation(request: Request, reservation: WordPressPoolReservation) {
  const access = await requireSiteCreationAccess(request);
  return reconcileWordPressPoolReservationForRecovery(access,reservation,request.signal,() => revalidate(request,access,true));
}
export async function reconcileWordPressPoolReservationForRecovery(access: SiteAccess, reservation: WordPressPoolReservation, signal: AbortSignal, revalidateAccess: () => Promise<void>) {
  signal.throwIfAborted(); await revalidateAccess();
  if (reservation.account_id !== access.accountId || reservation.actor_id !== access.actorId) throw new SiteApiError("SITE_ACCOUNT_CHANGED",409);
  const result = await createCommonPoolRecoveryStore(supabaseAdmin as unknown as CommonPoolRpcClient).reconcileReservation({assignmentId:reservation.id,accountId:access.accountId,actorId:access.actorId,fence:reservation.fence});
  await revalidateAccess(); signal.throwIfAborted(); return result;
}

async function revalidate(request: Request, expected: SiteAccess, creation = false) {
  const current = await (creation ? requireSiteCreationAccess(request) : requireSiteAccess(request));
  if (current.actorId !== expected.actorId || current.accountId !== expected.accountId) throw new SiteApiError("SITE_ACCOUNT_CHANGED", 409);
  if (request.signal.aborted) throw new WordPressPoolError("SITE_POOL_RESERVATION_EXPIRED");
}
/** Server resume after reload or a lost commit response; no caller-supplied pool/account ID. */
export async function readCurrentWordPressPoolAssignment(request: Request): Promise<WordPressPoolAssignment | null> {
  const access = await requireSiteAccess(request), reservation = await readCurrentWordPressPoolReservation(access);
  if (!reservation) return null;
  const unit = await readWordPressPoolUnit(reservation), connection = reservation.status === "assigned" ? await readWordPressStoredConnection(access.accountId) : null;
  await revalidate(request, access);
  return wordPressPoolAssignmentDto(reservation, unit, connection);
}
/** Invoke after requireSiteMutation and bounded body parsing. No WordPress write or OVH request. */
export async function reserveWordPressPoolAssignment(request: Request, idempotencyKey: string): Promise<WordPressPoolAssignment> {
  const access = await requireSiteCreationAccess(request);
  if (!siteEncryptionReady()) throw new SiteApiError("SITE_ENCRYPTION_UNAVAILABLE", 503);
  if (request.signal.aborted) throw new WordPressPoolError("SITE_POOL_RESERVATION_EXPIRED");
  const key = siteId(idempotencyKey);
  const requestHash = createHash("sha256").update(JSON.stringify({ version: 1, purpose: "site_creation_pool", accountId: access.accountId })).digest("hex");
  const result = await supabaseAdmin.rpc("site_wordpress_pool_reserve", { p_account_id: access.accountId, p_actor_id: access.actorId, p_idempotency_key: key, p_request_hash: requestHash });
  poolDatabaseError(result.error);
  const returnedId = typeof result.data === "string" ? result.data : "";
  const reservation = await readWordPressPoolReservation(access, siteId(returnedId)), unit = await readWordPressPoolUnit(reservation);
  await revalidate(request, access,true);
  const connection = reservation.status === "assigned" ? await readWordPressStoredConnection(access.accountId) : null;
  return wordPressPoolAssignmentDto(reservation, unit, connection);
}
/** Read-only authentication/inspection outside DB locks, then one fenced DB-only commit. */
export async function finalizeWordPressPoolAssignment(request: Request, assignmentId: string): Promise<WordPressPoolAssignment> {
  const access = await requireSiteCreationAccess(request);
  return finalizeWordPressPoolAssignmentForRecovery(access,assignmentId,request.signal,() => revalidate(request,access,true));
}
/** Shared by authenticated requests and the private, freshly revalidated recovery worker. */
export async function finalizeWordPressPoolAssignmentForRecovery(access: SiteAccess, assignmentId: string, signal: AbortSignal, revalidateAccess: () => Promise<void>): Promise<WordPressPoolAssignment> {
  signal.throwIfAborted(); await revalidateAccess();
  const reservation = await readWordPressPoolReservation(access, assignmentId);
  if (!siteEncryptionReady()) throw new SiteApiError("SITE_ENCRYPTION_UNAVAILABLE", 503);
  if (reservation.status === "assigned") {
    const unit = await readWordPressPoolUnit(reservation), connection = await readWordPressStoredConnection(access.accountId);
    await revalidateAccess(); signal.throwIfAborted();
    return wordPressPoolAssignmentDto(reservation, unit, connection);
  }
  const lease = Date.parse(reservation.lease_expires_at);
  if (reservation.status !== "reserved" || reservation.actor_id !== access.actorId || signal.aborted || !Number.isFinite(lease) || lease <= Date.now()) throw new WordPressPoolError("SITE_POOL_RESERVATION_EXPIRED");
  const unit = await readWordPressPoolUnit(reservation, true);
  if (unit.qualification_status !== "ready" || unit.qualification_revision !== reservation.qualification_revision || unit.version !== reservation.pool_version || !unit.credential_enc) throw new WordPressPoolError("SITE_POOL_NOT_READY");
  const credentials = decryptWordPressPoolCredentials({ poolId: unit.id, qualificationRevision: unit.qualification_revision, technicalUrl: unit.technical_url }, unit.credential_enc);
  let inspection:WordPressConnectionInspection;
  try { inspection=await inspectWordPressConnection(credentials,{signal}); }
  catch(issue) {
    if(signal.aborted)throw new WordPressPoolError("SITE_POOL_RESERVATION_EXPIRED");
    if(issue instanceof WordPressConnectorError&&["WP_NETWORK_UNAVAILABLE","WP_DNS_UNAVAILABLE","WP_TIMEOUT","WP_TLS_FAILED","WP_REST_UNAVAILABLE"].includes(issue.code))throw inspectionUnavailable(reservation,issue.code);
    throw issue;
  }
  // An incomplete read is not proof of a defective site: retain the operation for reconciliation.
  if(inspection.capabilities.editPages===null||inspection.capabilities.manageOptions===null
    ||[inspection.inventory.pages,inspection.inventory.posts,inspection.inventory.media].some(collection=>collection.access==="unavailable"||collection.access==="available"&&collection.total===null))throw inspectionUnavailable(reservation,"incomplete_authenticated_read");
  if (inspection.siteUrl !== unit.technical_url || inspection.authentication !== "application-password" || inspection.capabilities.editPages !== true
    || inspection.capabilities.manageOptions !== false || inspection.connectedAs.roles.length !== 1 || inspection.connectedAs.roles[0] !== "editor"
    || [inspection.inventory.pages, inspection.inventory.posts, inspection.inventory.media].some(collection => collection.access !== "available" || collection.total !== 0 || collection.items.length !== 0)) {
    const evidenceHash = createHash("sha256").update(JSON.stringify({version:1,purpose:"unused_candidate_rejected",poolId:unit.id,poolVersion:unit.version,qualificationRevision:unit.qualification_revision,inspection})).digest("hex");
    throw new WordPressPoolCandidateRejectedError(reservation,evidenceHash);
  }
  await revalidateAccess(); signal.throwIfAborted();
  const connectionId = randomUUID(), encrypted = encryptSiteCredentials({ provider: "wordpress", accountId: access.accountId, connectionId }, credentials);
  const result = await supabaseAdmin.rpc("site_wordpress_pool_assign", { p_assignment_id: reservation.id, p_account_id: access.accountId, p_actor_id: access.actorId,
    p_fence: reservation.fence, p_connection_id: connectionId, p_credential_enc: encrypted, p_snapshot: inspection });
  // Unknown transport outcome is never auto-released or retried with another base.
  try { poolDatabaseError(result.error); }
  catch (error) {
    if (error instanceof WordPressPoolError && error.code === "SITE_POOL_STORAGE_UNAVAILABLE") throw new WordPressPoolError("SITE_POOL_RECONCILIATION_REQUIRED");
    throw error;
  }
  if (typeof result.data !== "string") throw new WordPressPoolError("SITE_POOL_RECONCILIATION_REQUIRED");
  const current: WordPressPoolReservation = await readWordPressPoolReservation(access, reservation.id);
  const connection = await readWordPressStoredConnection(access.accountId);
  await revalidateAccess(); signal.throwIfAborted();
  if (current.status !== "assigned" || current.connection_id !== result.data) throw new WordPressPoolError("SITE_POOL_RECONCILIATION_REQUIRED");
  return wordPressPoolAssignmentDto(current, unit, connection);
}
