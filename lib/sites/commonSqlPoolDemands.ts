import "server-only";
import { SITE_PROJECT_MAX_BYTES } from "./siteProjectLimits";
import { createHash } from "node:crypto";
import { siteAdminDatabase as supabaseAdmin } from "./siteAdminDatabase";
import { requireSiteAccess, siteId, SiteApiError, type SiteAccess } from "@/lib/sites/access";
import { siteEncryptionReady } from "@/lib/sites/credentials";
import { WordPressPoolError } from "@/lib/sites/poolContracts";
import { poolDatabaseError } from "@/lib/sites/poolStore";
import type { CommonPoolDemand } from "./commonSqlPoolContracts";
import { createCommonPoolRecoveryStore, type CommonPoolRpcClient } from "./commonPoolRefillStore";
import { parseGeneratedSite } from "./generatedProject";
import { requireSiteCreationAccess } from "./creationAccess";

/** Private cron recovery; advances DB reservations only, without regenerating or publishing content. */
export async function resumeWaitingCommonPoolDemands(limit = 50) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw Error("SITE_SQL_INVALID_REQUEST");
  return createCommonPoolRecoveryStore(supabaseAdmin as unknown as CommonPoolRpcClient).resumeWaiting(limit);
}

export function commonPoolProjectHash(value: unknown): string {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/u.test(value)) throw new WordPressPoolError("SITE_POOL_INVALID_REQUEST", 400);
  return value;
}
function demand(value: unknown): CommonPoolDemand {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new WordPressPoolError("SITE_POOL_STORAGE_UNAVAILABLE", 503);
  const row = value as Record<string, unknown>;
  if (row.status !== "waiting" && row.status !== "reserved") throw new WordPressPoolError("SITE_POOL_RECONCILIATION_REQUIRED");
  const assignmentId = row.assignmentId == null ? null : siteId(row.assignmentId);
  if ((row.status === "reserved") !== Boolean(assignmentId)) throw new WordPressPoolError("SITE_POOL_RECONCILIATION_REQUIRED");
  const projectHash = commonPoolProjectHash(row.projectHash), project = row.project == null ? null : parseGeneratedSite(row.project);
  if (row.project != null && (!project || Buffer.byteLength(JSON.stringify(project))>SITE_PROJECT_MAX_BYTES || createHash("sha256").update(JSON.stringify(project)).digest("hex") !== projectHash)) throw new WordPressPoolError("SITE_POOL_RECONCILIATION_REQUIRED");
  const publicationKey = row.publicationKey == null ? null : siteId(row.publicationKey);
  const publicationExpectedVersion=row.publicationExpectedVersion==null?null:Number(row.publicationExpectedVersion);
  if(publicationExpectedVersion!==null&&(!Number.isSafeInteger(row.publicationExpectedVersion)||publicationExpectedVersion<0||publicationExpectedVersion>=2147483647)||publicationKey&&(!project||publicationExpectedVersion===null))throw new WordPressPoolError("SITE_POOL_RECONCILIATION_REQUIRED");
  return { id: siteId(row.id), status: row.status, projectHash, assignmentId,project,idempotencyKey:siteId(row.idempotencyKey),publicationKey,publicationExpectedVersion };
}
async function revalidate(request: Request, access: SiteAccess, creation = false) {
  const fresh = await (creation ? requireSiteCreationAccess(request) : requireSiteAccess(request));
  if (fresh.accountId !== access.accountId || fresh.actorId !== access.actorId) throw new SiteApiError("SITE_ACCOUNT_CHANGED", 409);
  if (request.signal.aborted) throw new WordPressPoolError("SITE_POOL_RESERVATION_EXPIRED");
}
/** Durable waiting record; no provider call, WordPress mutation or financial operation. */
export async function requestCommonPoolDemand(request: Request, idempotencyKey: string, project: unknown, snapshot?: {project?:unknown;publicationKey?:unknown;publicationExpectedVersion?:unknown}): Promise<CommonPoolDemand> {
  const access = await requireSiteCreationAccess(request), projectHash = commonPoolProjectHash(project), key = siteId(idempotencyKey);
  const normalized = snapshot?.project == null ? null : parseGeneratedSite(snapshot.project), publicationKey = snapshot?.publicationKey == null ? null : siteId(snapshot.publicationKey);
  const publicationExpectedVersion=snapshot?.publicationExpectedVersion==null?null:Number(snapshot.publicationExpectedVersion);
  if(publicationExpectedVersion!==null&&(!Number.isSafeInteger(snapshot?.publicationExpectedVersion)||publicationExpectedVersion<0||publicationExpectedVersion>=2147483647)||publicationKey&&publicationExpectedVersion===null)throw new WordPressPoolError("SITE_POOL_INVALID_REQUEST",400);
  if (snapshot?.project != null && !normalized || publicationKey && !normalized) throw new WordPressPoolError("SITE_POOL_INVALID_REQUEST",400);
  const serialized = normalized ? JSON.stringify(normalized) : null;
  if (serialized && (Buffer.byteLength(serialized)>SITE_PROJECT_MAX_BYTES || createHash("sha256").update(serialized).digest("hex")!==projectHash)) throw new WordPressPoolError("SITE_POOL_INVALID_REQUEST",400);
  if (!siteEncryptionReady()) throw new SiteApiError("SITE_ENCRYPTION_UNAVAILABLE", 503);
  await revalidate(request, access,true);
  const requestHash = createHash("sha256").update(JSON.stringify({version:1,purpose:"site_creation_common_pool",accountId:access.accountId,projectHash})).digest("hex");
  const result = await supabaseAdmin.rpc("site_sql_pool_request", {p_account_id:access.accountId,p_actor_id:access.actorId,p_idempotency_key:key,p_request_hash:requestHash,p_project_hash:projectHash,p_project_serialized:serialized,p_publication_idempotency_key:publicationKey,p_publication_expected_version:publicationExpectedVersion});
  poolDatabaseError(result.error);
  const checked = demand(result.data);
  if (checked.projectHash !== projectHash || checked.idempotencyKey !== key || publicationKey && (checked.publicationKey !== publicationKey || checked.publicationExpectedVersion !== publicationExpectedVersion)) throw new WordPressPoolError("SITE_POOL_RECONCILIATION_REQUIRED");
  await revalidate(request, access,true);
  return checked;
}
/** A GET only reads status. Reservation is advanced by the same POST key/project. */
export async function readCurrentCommonPoolDemand(request: Request, idempotencyKey?: string): Promise<CommonPoolDemand | null> {
  const access = await requireSiteAccess(request);
  const key = idempotencyKey === undefined ? null : siteId(idempotencyKey);
  let query = supabaseAdmin.from("site_sql_pool_demands").select("id,status,project_hash,assignment_id,project,idempotency_key,publication_idempotency_key,publication_expected_version").eq("account_id",access.accountId);
  if (key !== null) query = query.eq("idempotency_key", key);
  const result = await query.order("created_at",{ascending:false}).limit(1).maybeSingle();
  poolDatabaseError(result.error);
  await revalidate(request, access);
  if (!result.data) return null;
  const checked = demand({id:result.data.id,status:result.data.status,projectHash:result.data.project_hash,assignmentId:result.data.assignment_id,project:result.data.project,idempotencyKey:result.data.idempotency_key,publicationKey:result.data.publication_idempotency_key,publicationExpectedVersion:result.data.publication_expected_version});
  if (key !== null && checked.idempotencyKey !== key) throw new WordPressPoolError("SITE_POOL_RECONCILIATION_REQUIRED");
  return checked;
}
