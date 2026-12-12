import "server-only";
import { createHash } from "node:crypto";
import { siteAdminDatabase } from "./siteAdminDatabase";
import { staticActorMatches, staticStorageName } from "./siteProfessionalPublicationPolicy";
import { parseGeneratedSite } from "./generatedProject";
import type { SiteAccess } from "./access";
import { StaticSiteError, staticSiteHash, staticSiteUuid, type StaticSiteRow, type StaticPublicationRow, type StaticPublicationLease, type StaticSite, type StaticPublication } from "./siteStaticContracts";

type RpcError = { message?: string; code?: string } | null;
type RpcClient = { rpc(name: string, args: Record<string, unknown>): { abortSignal(signal: AbortSignal): PromiseLike<{ data: unknown; error: RpcError }> } };
const database = siteAdminDatabase as unknown as RpcClient;
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
function invalid(): never { throw new StaticSiteError("SITE_STATIC_RECONCILIATION_REQUIRED", 503); }
const scoped = (access: SiteAccess) => ({ p_account_id: access.accountId, p_actor_id: access.actorId });
const integer = (v: unknown) => Number.isSafeInteger(v) && Number(v) >= 0;
export function staticHttpsUrl(v: unknown): v is string {
  if (typeof v !== "string") return false;
  try { const u = new URL(v); return u.protocol === "https:" && !u.username && !u.password && !u.port && !u.search && !u.hash && u.pathname.endsWith("/") && u.href === v; } catch { return false; }
}
function parseSite(value: unknown, access: SiteAccess): StaticSiteRow {
  if (!object(value) || !staticSiteUuid(value.id) || value.account_id !== access.accountId || !staticActorMatches(access.accountId, access.actorId, value.actor_id) || value.provider !== "ovh_static"
    || typeof value.host_id !== "string" || !/^[a-z0-9][a-z0-9_-]{0,63}$/u.test(value.host_id) || !staticHttpsUrl(value.technical_url) || !integer(value.version) || !Number.isSafeInteger(value.row_version) || Number(value.row_version) < 1
    || !["preparing", "ready", "needs_attention"].includes(String(value.state)) || !["unconfigured", "pending", "live"].includes(String(value.domain_state))
    || value.current_publication_id !== null && !staticSiteUuid(value.current_publication_id) || value.public_domain !== null && typeof value.public_domain !== "string"
    || value.public_url !== null && !staticHttpsUrl(value.public_url) || value.domain_state === "live" && (!value.public_domain || value.public_url !== `https://${value.public_domain}/` || !staticSiteHash(value.domain_proof_hash))) invalid();
  return value as unknown as StaticSiteRow;
}
function parsePublication(value: unknown, access: SiteAccess, site: StaticSiteRow): StaticPublicationRow {
  if (!object(value) || !staticSiteUuid(value.id) || value.site_id !== site.id || value.account_id !== access.accountId || !staticActorMatches(access.accountId, access.actorId, value.actor_id)
    || !staticSiteUuid(value.idempotency_key) || !staticSiteHash(value.project_hash) || typeof value.project_serialized !== "string"
    || !integer(value.expected_version) || value.version !== Number(value.expected_version) + 1 || !staticHttpsUrl(value.base_url) || typeof value.indexable !== "boolean"
    || value.domain_launch_id !== null && !staticSiteUuid(value.domain_launch_id) || !["pending", "applied", "needs_attention"].includes(String(value.status))
    || !["pending", "preparing", "prepared", "dispatching", "unknown", "applied"].includes(String(value.phase)) || value.manifest_hash !== null && !staticSiteHash(value.manifest_hash)
    || value.bundle_files !== null && (!Array.isArray(value.bundle_files) || value.bundle_files.length > 64)
    || !Array.isArray(value.pages) || value.pages.length > 8 || typeof value.prepare_started !== "boolean" || typeof value.publish_started !== "boolean" || !integer(value.lease_epoch)) invalid();
  const project = parseGeneratedSite(value.project);
  if (!project || JSON.stringify(project) !== value.project_serialized || createHash("sha256").update(value.project_serialized).digest("hex") !== value.project_hash
    || (value.status === "applied") !== (value.phase === "applied") || value.status === "applied" && !object(value.receipt)) invalid();
  return { ...value, project } as unknown as StaticPublicationRow;
}
async function rpc(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
  if (!staticSiteUuid(args.p_account_id)) return invalid();
  const result = await database.rpc(staticStorageName(args.p_account_id, name), args).abortSignal(signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000));
  if (result.error) {
    const message = result.error.message;
    if (message === "SITE_BASE_ALREADY_EXISTS") throw new StaticSiteError("SITE_BASE_ALREADY_EXISTS",409);
    if (["SITE_STATIC_INVALID_REQUEST", "SITE_STATIC_CONFLICT", "SITE_STATIC_RECONCILIATION_REQUIRED", "SITE_STATIC_LEASE_CONFLICT"].includes(message ?? "")) throw new StaticSiteError(message as ConstructorParameters<typeof StaticSiteError>[0]);
    throw new StaticSiteError("SITE_STATIC_UNAVAILABLE", 503);
  }
  return result.data;
}
export async function readStaticState(access: SiteAccess, signal?: AbortSignal, publicationId: string | null = null, key: string | null = null) {
  const result = await rpc("site_static_state", { ...scoped(access), p_publication_id: publicationId, p_idempotency_key: key }, signal);
  if (!object(result) || !Object.hasOwn(result, "site") || !Object.hasOwn(result, "publication")) invalid();
  const site = result.site === null ? null : parseSite(result.site, access);
  if (!site && result.publication !== null) invalid();
  return { site, publication: site && result.publication !== null ? parsePublication(result.publication, access, site) : null };
}
export async function authorizeStaticDomainRelease(access: SiteAccess, siteId: string, key: string, hash: string, baseUrl: string, indexable: boolean, signal: AbortSignal) {
  const result = await rpc("site_static_domain_release_authorize", { ...scoped(access), p_site_id: siteId, p_key: key, p_hash: hash, p_base_url: baseUrl, p_indexable: indexable }, signal);
  if (!staticSiteUuid(result)) invalid();
  return result;
}
export async function ensureStaticSite(access: SiteAccess, candidate: { id: string; hostId: string; technicalUrl: string }, signal: AbortSignal) {
  return parseSite(await rpc("site_static_site_ensure", { ...scoped(access), p_candidate_id: candidate.id, p_host_id: candidate.hostId, p_technical_url: candidate.technicalUrl }, signal), access);
}
export async function beginStaticPublication(access: SiteAccess, site: StaticSiteRow, input: { key: string; serialized: string; hash: string; expectedVersion: number; baseUrl: string; indexable: boolean; domainLaunchId: string | null }, signal: AbortSignal) {
  return parsePublication(await rpc("site_static_publication_begin", { ...scoped(access), p_site_id: site.id, p_idempotency_key: input.key, p_project_serialized: input.serialized, p_project_hash: input.hash,
    p_expected_version: input.expectedVersion, p_base_url: input.baseUrl, p_indexable: input.indexable, p_domain_launch_id: input.domainLaunchId }, signal), access, site);
}
export async function claimStaticPublication(access: SiteAccess, site: StaticSiteRow, publication: StaticPublicationRow, workerId: string, signal: AbortSignal) {
  const result = await rpc("site_static_publication_claim", { ...scoped(access), p_publication_id: publication.id, p_worker_id: workerId }, signal);
  if (!object(result) || typeof result.claimed !== "boolean") invalid();
  const row = parsePublication(result.publication, access, site);
  if (!result.claimed) return { publication: row, lease: null };
  if (row.lease_worker !== workerId || !staticSiteUuid(row.lease_fence) || typeof row.lease_expires_at !== "string" || Date.parse(row.lease_expires_at) <= Date.now()) invalid();
  return { publication: row, lease: { publicationId: row.id, workerId, epoch: row.lease_epoch, fence: row.lease_fence } satisfies StaticPublicationLease };
}
const fenced = (access: SiteAccess, lease: StaticPublicationLease) => ({ ...scoped(access), p_publication_id: lease.publicationId, p_worker_id: lease.workerId, p_epoch: lease.epoch, p_fence: lease.fence });
export async function stepStaticPublication(access: SiteAccess, site: StaticSiteRow, lease: StaticPublicationLease, step: "bundle" | "prepare" | "prepared" | "publish" | "publish_retry" | "release", signal: AbortSignal, options: { manifestHash?: string; pages?: unknown; files?: unknown; errorCode?: string; hostProof?: unknown } = {}) {
  return parsePublication(await rpc("site_static_publication_step", { ...fenced(access, lease), p_step: step, p_manifest_hash: options.manifestHash ?? null, p_pages: options.pages ?? null, p_files: options.files ?? null, p_error_code: options.errorCode ?? null, p_host_proof: options.hostProof ?? null }, signal), access, site);
}
export async function completeStaticPublication(access: SiteAccess, site: StaticSiteRow, lease: StaticPublicationLease, receipt: unknown, signal: AbortSignal) {
  return parsePublication(await rpc("site_static_publication_complete", { ...fenced(access, lease), p_receipt: receipt }, signal), access, site);
}
export function staticSiteDto(row: StaticSiteRow): StaticSite {
  return { id: row.id, accountId: row.account_id, provider: row.provider, hostId: row.host_id, technicalUrl: row.technical_url, version: row.version, publicationId: row.current_publication_id,
    state: row.state, publicDomain: row.public_domain, publicUrl: row.public_url, domainState: row.domain_state };
}
export function staticPublicationDto(row: StaticPublicationRow, site: StaticSiteRow): StaticPublication {
  return { id: row.id, siteId: row.site_id, idempotencyKey: row.idempotency_key, status: row.status, phase: row.phase, projectHash: row.project_hash,
    expectedVersion: row.expected_version, version: row.version, manifestHash: row.manifest_hash, technicalUrl: site.technical_url, pages: row.pages, baseUrl: row.base_url, indexable: row.indexable, projectSnapshot: row.project };
}
