export { SITE_PROJECT_MAX_BYTES as SITE_PREFLIGHT_PROJECT_MAX_BYTES } from "./siteProjectLimits";
import type { SiteGeneratedProject } from "./generationContracts";
import { parseGeneratedSite } from "./generatedProject";
import { normalizeSiteDomain } from "./domainName";

export type SitePreflightDomainContext = { version: 1; domain: string; mode: "existing" | "choose" | "ai" };
export type SitePreflightDraft = {
  id: string; draftKey: string; prepareKey: string; version: number; project: SiteGeneratedProject; projectHash: string;
  domainContext: SitePreflightDomainContext | null; publicationKey: string; publicationExpectedVersion: number | null;
  createdAt: string; updatedAt: string;
};
export type SitePreflightCheckpoint = { draftKey: string; version: number; snapshotHash: string };
export type SitePreflightDomainDraft = Omit<SitePreflightDraft, "domainContext"> & { domainContext: SitePreflightDomainContext };
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
export const preflightUuid = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(v);
export const preflightHash = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{64}$/u.test(v);
export const preflightVersion = (v: unknown): v is number => Number.isSafeInteger(v) && Number(v) >= 0 && Number(v) < 2147483647;
const date = (v: unknown): v is string => typeof v === "string" && v.length <= 64 && Number.isFinite(Date.parse(v));

/** A retained name is syntax only; never restore cached ownership, registrar availability or a live flag. */
export function parseSitePreflightDomainContext(v: unknown): SitePreflightDomainContext | null {
  if (!object(v) || !["version", "domain", "mode"].every(key => Object.hasOwn(v, key))
    || Object.keys(v).some(key => !["version", "domain", "mode"].includes(key))
    || v.version !== 1 || typeof v.domain !== "string" || normalizeSiteDomain(v.domain)?.asciiDomain !== v.domain
    || !["existing", "choose", "ai"].includes(String(v.mode))) return null;
  return { version: 1, domain: v.domain, mode: v.mode as SitePreflightDomainContext["mode"] };
}
export function parseSitePreflightCheckpoint(v: unknown): SitePreflightCheckpoint | null {
  return object(v) && preflightUuid(v.draftKey) && preflightVersion(v.version) && preflightHash(v.snapshotHash)
    ? { draftKey: v.draftKey, version: v.version, snapshotHash: v.snapshotHash } : null;
}
export function parseSitePreflightDraft(v: unknown): SitePreflightDraft | null {
  if (!object(v) || ![v.id, v.draftKey, v.prepareKey, v.publicationKey].every(preflightUuid) || !preflightVersion(v.version) || Number(v.version) < 1
    || !preflightHash(v.projectHash) || v.publicationExpectedVersion !== null && !preflightVersion(v.publicationExpectedVersion)
    || !date(v.createdAt) || !date(v.updatedAt) || !Object.hasOwn(v, "domainContext")) return null;
  const project = parseGeneratedSite(v.project), domainContext = v.domainContext === null ? null : parseSitePreflightDomainContext(v.domainContext);
  if (!project || v.domainContext !== null && !domainContext) return null;
  return { id: String(v.id), draftKey: String(v.draftKey), prepareKey: String(v.prepareKey), version: Number(v.version), project, projectHash: v.projectHash,
    domainContext, publicationKey: String(v.publicationKey), publicationExpectedVersion: v.publicationExpectedVersion as number | null,
    createdAt: v.createdAt, updatedAt: v.updatedAt };
}
/** A saved project without a selected name is never a domain approval or final launch precondition. */
export function isSitePreflightDomainDraft(draft: SitePreflightDraft | null | undefined): draft is SitePreflightDomainDraft {
  return !!draft && parseSitePreflightDomainContext(draft.domainContext) !== null;
}
