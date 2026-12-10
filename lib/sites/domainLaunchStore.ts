import "server-only";
import { withSiteSignal } from "./siteOperationSignal";
import { assertSiteCreationAccess } from "./creationAccess";
import { randomUUID } from "node:crypto";
import { siteAdminDatabase as supabaseAdmin } from "./siteAdminDatabase";
import { requireSiteAccess, type SiteAccess } from "./access";
import { readCurrentWordPressPoolReservation, readWordPressPoolUnit, type WordPressPoolReservation } from "./poolStore";
import { readWordPressStoredConnection } from "./store";
import { decryptSiteCredentials } from "./credentials";
import type { WordPressCredentials } from "./wordpress";
import { createDomainChallenge, domainUuid, launchScope, type DomainLaunchScope } from "./domainLaunchState";
import { SiteDomainLaunchError, type SiteDomainLaunch, type SiteDomainLaunchStatus } from "./domainLaunchContracts";
import type { SiteGeneratedProject } from "./generationContracts";
import type { DomainRoutingPlan, DomainRoutingStep } from "./ovhDomainRouting";

export type DomainLaunchPhase = "prepared" | "ownership_verified" | "routing_requested" | "routing_verified" | "wordpress_staging" | "wordpress_staged" | "activation_requested" | "live" | "needs_attention" | "cancelled";
export type DomainPoolRoute = { pool_id: string; technical_url: string; qualification_revision: number; ovh_service_name: string; document_root: string; base_identity: string; installation_fingerprint: string; verified_at: string };
export type DomainLaunchRow = { id: string; account_id: string; actor_id: string | null; assignment_id: string; pool_id: string; connection_id: string; publication_id: string;
  idempotency_key: string; domain: string; mode: "existing" | "choose" | "ai"; technical_url: string; public_url: string; expected_remote_version: number; project_hash: string;
  challenge_name: string; challenge_value: string; phase: DomainLaunchPhase; ownership_verified_at: string | null; route_plan: DomainRoutingPlan | null; routing_steps: DomainRoutingStep[];
  proof_hash: string | null; verification_hash: string | null; safe_status: SiteDomainLaunchStatus; instructions: SiteDomainLaunch["instructions"]; version: number; created_at: string; updated_at: string };
export type DomainPublicationRow = { id: string; account_id: string; assignment_id: string; status: string; project_hash: string; project: SiteGeneratedProject; expected_remote_version: number; receipt: unknown };
const COLUMNS = "id,account_id,actor_id,assignment_id,pool_id,connection_id,publication_id,idempotency_key,domain,mode,technical_url,public_url,expected_remote_version,project_hash,challenge_name,challenge_value,phase,ownership_verified_at,route_plan,routing_steps,proof_hash,verification_hash,safe_status,instructions,version,created_at,updated_at";
const PUB_COLUMNS = "id,account_id,assignment_id,status,project_hash,project,expected_remote_version,receipt";
const CODES = new Set(["SITE_DOMAIN_INVALID_REQUEST","SITE_DOMAIN_CONFLICT","SITE_DOMAIN_NOT_PREPARED","SITE_DOMAIN_CONFIGURATION_REQUIRED","SITE_DOMAIN_RECONCILIATION_REQUIRED"]);
function dbError(error: { code?: string; message?: string } | null) { if (!error) return; if (error.code === "23505") throw new SiteDomainLaunchError("SITE_DOMAIN_CONFLICT"); if (CODES.has(error.message ?? "")) throw new SiteDomainLaunchError(error.message as ConstructorParameters<typeof SiteDomainLaunchError>[0]); throw new SiteDomainLaunchError("SITE_DOMAIN_UNAVAILABLE",503); }
export async function domainRevalidate(request: Request, access: SiteAccess) { const current = await requireSiteAccess(request); if (current.accountId !== access.accountId || current.actorId !== access.actorId) throw new SiteDomainLaunchError("SITE_DOMAIN_CONFLICT"); request.signal.throwIfAborted(); }
export async function readDomainLaunch(access: SiteAccess, id: string, signal?: AbortSignal): Promise<DomainLaunchRow> {
  const result = await withSiteSignal(supabaseAdmin.from("site_domain_launches").select(COLUMNS).eq("id",domainUuid(id)).eq("account_id",access.accountId), signal).maybeSingle(); signal?.throwIfAborted(); dbError(result.error);
  if (!result.data) throw new SiteDomainLaunchError("SITE_DOMAIN_CONFLICT"); return result.data as unknown as DomainLaunchRow;
}
export async function readCurrentDomainLaunch(access: SiteAccess): Promise<DomainLaunchRow | null> {
  const assignment = await readCurrentWordPressPoolReservation(access); if (!assignment || assignment.status !== "assigned") return null;
  const result = await supabaseAdmin.from("site_domain_launches").select(COLUMNS).eq("account_id",access.accountId).eq("assignment_id",assignment.id).neq("phase","cancelled").maybeSingle(); dbError(result.error);
  return result.data as unknown as DomainLaunchRow | null;
}
export async function domainLaunchAllowed(access:SiteAccess):Promise<boolean>{
  try { await assertSiteCreationAccess(access); } catch { return false; }
  const result=await supabaseAdmin.rpc("site_wordpress_pool_domain_launch_allowed",{p_account_id:access.accountId,p_actor_id:access.actorId});
  if(result.error){if(["42P01","42883","PGRST202","PGRST205"].includes(result.error.code??""))return false;dbError(result.error);}
  return result.data===true;
}
export async function latestDomainPublication(access: SiteAccess, assignmentId: string, signal?: AbortSignal): Promise<DomainPublicationRow | null> {
  const result = await withSiteSignal(supabaseAdmin.from("site_creation_publications").select(PUB_COLUMNS).eq("account_id",access.accountId).eq("assignment_id",assignmentId).order("created_at",{ascending:false}).limit(1), signal).maybeSingle(); signal?.throwIfAborted(); dbError(result.error); return result.data as unknown as DomainPublicationRow | null;
}
export async function domainContext(access: SiteAccess, row: DomainLaunchRow, signal?: AbortSignal): Promise<{ assignment: WordPressPoolReservation; route: DomainPoolRoute; credentials: WordPressCredentials; publication: DomainPublicationRow }> {
  signal?.throwIfAborted();
  if (row.account_id !== access.accountId || row.phase === "cancelled") throw new SiteDomainLaunchError("SITE_DOMAIN_CONFLICT");
  const assignment = await readCurrentWordPressPoolReservation(access, signal);
  if (!assignment || assignment.status !== "assigned" || assignment.id !== row.assignment_id || assignment.pool_id !== row.pool_id || assignment.connection_id !== row.connection_id) throw new SiteDomainLaunchError("SITE_DOMAIN_NOT_PREPARED");
  const unit = await readWordPressPoolUnit(assignment, false, signal), routeResult = await withSiteSignal(supabaseAdmin.from("site_wordpress_pool_routes").select("*").eq("pool_id",row.pool_id), signal).maybeSingle(); signal?.throwIfAborted(); dbError(routeResult.error);
  const route = routeResult.data as DomainPoolRoute | null;
  if (!route || unit.qualification_status !== "ready" || route.technical_url !== row.technical_url || unit.technical_url !== row.technical_url || route.qualification_revision !== unit.qualification_revision || assignment.qualification_revision !== unit.qualification_revision) throw new SiteDomainLaunchError("SITE_DOMAIN_CONFIGURATION_REQUIRED");
  const connection = await readWordPressStoredConnection(access.accountId,true,signal);
  if (!connection?.credential_enc || connection.id !== row.connection_id) throw new SiteDomainLaunchError("SITE_DOMAIN_NOT_PREPARED");
  const credentials = decryptSiteCredentials<WordPressCredentials>({provider:"wordpress",accountId:access.accountId,connectionId:connection.id},connection.credential_enc);
  if (credentials.siteUrl !== row.technical_url) throw new SiteDomainLaunchError("SITE_DOMAIN_CONFLICT");
  const publication = await latestDomainPublication(access,assignment.id,signal);
  if (!publication || publication.status !== "applied" || row.phase !== "live" && (publication.id !== row.publication_id || publication.project_hash !== row.project_hash || publication.expected_remote_version+1 !== row.expected_remote_version)) throw new SiteDomainLaunchError("SITE_DOMAIN_NOT_PREPARED");
  return {assignment,route,credentials,publication};
}
export async function beginDomainLaunch(access: SiteAccess, input: { domain: string; mode: "existing"|"choose"|"ai"; idempotencyKey: string }): Promise<DomainLaunchRow> {
  await assertSiteCreationAccess(access);
  const id = randomUUID(), challenge = createDomainChallenge(access.accountId,id,input.domain);
  const result = await supabaseAdmin.rpc("site_domain_launch_begin",{p_id:id,p_account_id:access.accountId,p_actor_id:access.actorId,p_idempotency_key:domainUuid(input.idempotencyKey),p_domain:input.domain,p_mode:input.mode,p_challenge_value:challenge.value}); dbError(result.error);
  return readDomainLaunch(access,domainUuid(result.data));
}
export async function saveDomainLaunch(access: SiteAccess, row: DomainLaunchRow, patch: Partial<Pick<DomainLaunchRow,"phase"|"ownership_verified_at"|"route_plan"|"routing_steps"|"proof_hash"|"verification_hash"|"safe_status"|"instructions">>, signal?: AbortSignal): Promise<DomainLaunchRow> {
  signal?.throwIfAborted();
  const result = await withSiteSignal(supabaseAdmin.from("site_domain_launches").update({...patch,version:row.version+1,updated_at:new Date().toISOString()}).eq("id",row.id).eq("account_id",access.accountId).eq("version",row.version).select(COLUMNS), signal).maybeSingle(); signal?.throwIfAborted(); dbError(result.error);
  if (!result.data) throw new SiteDomainLaunchError("SITE_DOMAIN_CONFLICT"); return result.data as unknown as DomainLaunchRow;
}
export function domainLaunchScope(row: DomainLaunchRow): DomainLaunchScope { return launchScope({operationId:row.id,accountId:row.account_id,assignmentId:row.assignment_id,poolId:row.pool_id,expectedVersion:row.expected_remote_version,projectHash:row.project_hash,technicalUrl:row.technical_url,publicUrl:row.public_url,proofHash:row.proof_hash ?? "0".repeat(64)}); }
export function domainLaunchDto(row: DomainLaunchRow, latest: DomainPublicationRow | null = null): SiteDomainLaunch {
  return {id:row.id,domain:row.domain,publicUrl:row.public_url,projectHash:row.phase === "live" ? latest?.status === "applied" ? latest.project_hash : null : row.project_hash,
    publicationId:row.phase === "live" ? latest?.status === "applied" ? latest.id : null : row.publication_id,status:row.safe_status,updatedAt:row.updated_at,ownership:row.ownership_verified_at ? "verified":"unverified",live:row.phase === "live",
    verification:row.ownership_verified_at || row.safe_status === "needs_registration" ? null : {type:"TXT",name:row.challenge_name,value:row.challenge_value},instructions:row.instructions};
}
