import type { SiteGeneratedPageId, SiteGeneratedProject } from "./generationContracts";

export type StaticSiteState = "preparing" | "ready" | "needs_attention";
export type StaticDomainState = "unconfigured" | "pending" | "live";
export type StaticPublicationStatus = "pending" | "applied" | "needs_attention";
export type StaticPublicationPhase = "pending" | "preparing" | "prepared" | "dispatching" | "unknown" | "applied";
export type StaticSitePage = { key: SiteGeneratedPageId; path: string; url: string };
/** Public metadata only. Hosting roots, transport endpoints, keys and leases stay private. */
export type StaticSite = {
  id: string; accountId: string; provider: "ovh_static"; hostId: string; technicalUrl: string;
  version: number; publicationId: string | null; state: StaticSiteState;
  publicDomain: string | null; publicUrl: string | null; domainState: StaticDomainState;
};
export type StaticPublication = {
  id: string; siteId: string; idempotencyKey: string; status: StaticPublicationStatus;
  phase: StaticPublicationPhase; projectHash: string; expectedVersion: number; version: number;
  manifestHash: string | null; technicalUrl: string; pages: StaticSitePage[];
  baseUrl: string; indexable: boolean;
  projectSnapshot: SiteGeneratedProject;
};
export type StaticSiteResponse = { ok: true; accountId: string; site: StaticSite | null; publication: StaticPublication | null };
export type StaticSiteRow = {
  id: string; account_id: string; actor_id: string; provider: "ovh_static"; host_id: string;
  technical_url: string; version: number; current_publication_id: string | null; state: StaticSiteState;
  public_domain: string | null; public_url: string | null; domain_state: StaticDomainState;
  domain_proof_hash: string | null; row_version: number;
};
export type StaticPublicationRow = {
  id: string; site_id: string; account_id: string; actor_id: string; idempotency_key: string;
  project_hash: string; project_serialized: string; project: SiteGeneratedProject;
  expected_version: number; version: number; status: StaticPublicationStatus; phase: StaticPublicationPhase;
  base_url: string; indexable: boolean; domain_launch_id: string | null;
  manifest_hash: string | null; pages: StaticSitePage[]; receipt: Record<string, unknown> | null;
  bundle_files: { path: string; content: string }[] | null;
  prepare_started: boolean; publish_started: boolean; lease_epoch: number;
  lease_worker: string | null; lease_fence: string | null; lease_expires_at: string | null;
};
export type StaticPublicationLease = { publicationId: string; workerId: string; epoch: number; fence: string };
export type StaticSiteErrorCode = "SITE_BASE_ALREADY_EXISTS" | "SITE_IMPORT_REFINEMENT_UNAVAILABLE" | "SITE_STATIC_INVALID_REQUEST" | "SITE_STATIC_CONFLICT" | "SITE_STATIC_UNAVAILABLE"
  | "SITE_STATIC_RECONCILIATION_REQUIRED" | "SITE_STATIC_LEASE_CONFLICT";
export class StaticSiteError extends Error {
  constructor(readonly code: StaticSiteErrorCode, readonly status = 409) { super(code); }
}
export const staticSiteUuid = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(v);
export const staticSiteHash = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{64}$/u.test(v);
