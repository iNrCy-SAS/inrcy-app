import { createHash, randomBytes } from "node:crypto";
import { normalizeSiteDomain } from "./domainName";
import { SiteDomainLaunchError } from "./domainLaunchContracts";
/** PostgreSQL jsonb reorders object keys. Hash only this domain protocol canonically; project hashes keep their existing wire contract. */
function canonicalDomainValue(value: unknown): unknown {
  if(Array.isArray(value))return value.map(canonicalDomainValue);
  if(value!==null&&typeof value==="object")return Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonicalDomainValue((value as Record<string,unknown>)[key])]));
  return value;
}
export const domainHash = (value: unknown) => createHash("sha256").update(JSON.stringify(canonicalDomainValue(value))).digest("hex");
export const domainRecord = (value: unknown): Record<string, unknown> | null => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
export function domainUuid(value: unknown): string { if (typeof value !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(value)) throw new SiteDomainLaunchError("SITE_DOMAIN_INVALID_REQUEST", 400); return value.toLowerCase(); }
export function domainSha(value: unknown): string { if (typeof value !== "string" || !/^[a-f0-9]{64}$/u.test(value)) throw new SiteDomainLaunchError("SITE_DOMAIN_INVALID_REQUEST", 400); return value; }
export function publicDomain(value: unknown): string {
  const parsed = normalizeSiteDomain(value); if (!parsed) throw new SiteDomainLaunchError("SITE_DOMAIN_INVALID_REQUEST", 400);
  return parsed.asciiDomain;
}
export type DomainLaunchScope = { operationId: string; accountId: string; assignmentId: string; poolId: string; expectedVersion: number; projectHash: string; technicalUrl: string; publicUrl: string; proofHash: string };
export type DomainLaunchReceipt = { schemaVersion: 1; baseIdentity: string; technicalUrl: string; publicUrl: string | null;
  domain: (DomainLaunchScope & { status: "staged" | "live"; verificationHash: string | null }) | null;
  publisher: { version: number; projectHash: string; pages: { key: string; id: number; slug: string; url: string; owned: true }[]; noindex: boolean; lastOperation: unknown } };
export function launchScope(input: DomainLaunchScope): DomainLaunchScope {
  const ids = { operationId: domainUuid(input.operationId), accountId: domainUuid(input.accountId), assignmentId: domainUuid(input.assignmentId), poolId: domainUuid(input.poolId) };
  if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1 || input.expectedVersion >= 2147483647) throw new SiteDomainLaunchError("SITE_DOMAIN_INVALID_REQUEST", 400);
  const urls = [input.technicalUrl, input.publicUrl].map(value => { let url: URL; try { url = new URL(value); } catch { throw new SiteDomainLaunchError("SITE_DOMAIN_INVALID_REQUEST", 400); }
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || url.port || url.pathname !== "/" || url.href !== value || !normalizeSiteDomain(url.hostname)) throw new SiteDomainLaunchError("SITE_DOMAIN_INVALID_REQUEST", 400); return url.href; });
  if (urls[0] === urls[1]) throw new SiteDomainLaunchError("SITE_DOMAIN_INVALID_REQUEST", 400);
  return { ...ids, expectedVersion: input.expectedVersion, projectHash: domainSha(input.projectHash), technicalUrl: urls[0], publicUrl: urls[1], proofHash: domainSha(input.proofHash) };
}
export function createDomainChallenge(accountId: string, operationId: string, domain: string) {
  const nonce = randomBytes(24).toString("hex");
  return { name: `_inrcy-verification.${publicDomain(domain)}`, value: `inrcy-v1=${domainHash([domainUuid(accountId), domainUuid(operationId), domain, nonce])}` };
}
/** Strict authenticated receipt. The expected base identity comes from the controlled pool route registry. */
export function parseDomainLaunchReceipt(value: unknown, scope: DomainLaunchScope, baseIdentity: string): DomainLaunchReceipt {
  const source = domainRecord(value), publisher = domainRecord(source?.publisher), domain = source?.domain === null ? null : domainRecord(source?.domain);
  if (!source || source.schemaVersion !== 1 || source.baseIdentity !== domainSha(baseIdentity) || source.technicalUrl !== scope.technicalUrl
    || !publisher || !Number.isSafeInteger(publisher.version) || Number(publisher.version) < 1 || !Array.isArray(publisher.pages) || publisher.pages.length < 3 || publisher.pages.length > 6
    || typeof publisher.noindex !== "boolean") throw new SiteDomainLaunchError("SITE_DOMAIN_RECONCILIATION_REQUIRED");
  domainSha(publisher.projectHash);
  if (domain) {
    if (!Object.entries(scope).every(([key,expected]) => domain[key] === expected) || !["staged", "live"].includes(String(domain.status))
      || source.publicUrl !== scope.publicUrl || (domain.status === "staged" ? domain.verificationHash !== null : typeof domain.verificationHash !== "string" || !/^[a-f0-9]{64}$/u.test(domain.verificationHash))
      || domain.status === "staged" && publisher.noindex !== true || domain.status === "live" && publisher.noindex !== false) throw new SiteDomainLaunchError("SITE_DOMAIN_RECONCILIATION_REQUIRED");
  } else if (source.publicUrl !== null || publisher.noindex !== true) throw new SiteDomainLaunchError("SITE_DOMAIN_RECONCILIATION_REQUIRED");
  const origin = domain ? scope.publicUrl : scope.technicalUrl, seen = new Set<string>();
  const pages = publisher.pages.map(item => {
    const page = domainRecord(item); if (!page || typeof page.key !== "string" || !["home","services","about","approach","faq","contact"].includes(page.key) || seen.has(page.key) || page.owned !== true || !Number.isSafeInteger(page.id) || Number(page.id) < 1 || typeof page.slug !== "string" || typeof page.url !== "string") throw new SiteDomainLaunchError("SITE_DOMAIN_RECONCILIATION_REQUIRED");
    let url: URL; try { url = new URL(page.url); } catch { throw new SiteDomainLaunchError("SITE_DOMAIN_RECONCILIATION_REQUIRED"); }
    if (url.origin !== new URL(origin).origin || url.protocol !== "https:" || url.username || url.password || url.search || url.hash) throw new SiteDomainLaunchError("SITE_DOMAIN_RECONCILIATION_REQUIRED");
    seen.add(page.key); return { key: page.key, id: Number(page.id), slug: page.slug, url: url.href, owned: true as const };
  });
  if (!["home","services","contact"].every(key=>seen.has(key))) throw new SiteDomainLaunchError("SITE_DOMAIN_RECONCILIATION_REQUIRED");
  return { schemaVersion: 1, baseIdentity, technicalUrl: scope.technicalUrl, publicUrl: domain ? scope.publicUrl : null,
    domain: domain ? { ...scope, status: domain.status as "staged"|"live", verificationHash: domain.verificationHash as string|null } : null,
    publisher: { version: Number(publisher.version), projectHash: String(publisher.projectHash), pages, noindex: publisher.noindex, lastOperation: publisher.lastOperation ?? null } };
}
