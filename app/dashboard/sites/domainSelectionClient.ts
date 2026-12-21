import type { SiteDomainAvailability, SiteDomainChoice, SiteDomainLookupResult, SiteDomainSuggestResult } from "@/lib/sites/domainContracts";
import { normalizeSiteDomain } from "@/lib/sites/domainName";
import type { CreationAnswers } from "./siteCreationDraft";
import { requestSiteJson, SiteConnectionRequestError } from "./siteConnectionClient";

export type DomainSelectionMode = SiteDomainChoice["mode"];
export type RetainedDomainSelection = SiteDomainChoice & { version: 1; accountId: string };
const modes = new Set(["existing", "choose", "ai"]);
const statuses = new Set(["available", "unavailable", "unknown"]);
const reasons = new Set(["registrable", "already_registered", "aftermarket", "not_orderable", "unsupported", "provider_unavailable"]);
const object = (value: unknown): Record<string, unknown> | null => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const date = (value: unknown): value is string => typeof value === "string" && value.length <= 64 && Number.isFinite(Date.parse(value));

/** Syntax only: the shared IDNA rules never imply ownership or availability. */
export const normalizeDomainName = (value: unknown): string | null => normalizeSiteDomain(value)?.asciiDomain ?? null;

export const domainSelectionStorageKey = (preparationKey: string | null) => preparationKey ? `${preparationKey}:domain-selection:v1` : null;

/** A local selection preserves the name only. Cached browser data is never registrar proof. */
export function parseStoredDomainSelection(value: unknown, accountId: string): RetainedDomainSelection | null {
  const source = object(value), asciiDomain = normalizeDomainName(source?.asciiDomain), domain = normalizeDomainName(source?.domain);
  if (!source || source.version !== 1 || source.accountId !== accountId || !modes.has(String(source.mode)) || !domain || asciiDomain !== domain
    || !date(source.selectedAt) || source.ownership !== "unverified" || source.registrationAllowed !== false) return null;
  return { version: 1, accountId, domain, asciiDomain, mode: source.mode as DomainSelectionMode, selectedAt: source.selectedAt,
    ownership: "unverified", availability: null, registrationAllowed: false };
}

export function isFreshDomainAvailability(value: SiteDomainAvailability | null, now = Date.now()): value is SiteDomainAvailability {
  return Boolean(value && Date.parse(value.checkedAt) <= now + 60000 && Date.parse(value.expiresAt) > now
    && Date.parse(value.expiresAt) - Date.parse(value.checkedAt) <= 30 * 60 * 1000);
}

export function parseDomainLookupResult(value: unknown, accountId: string, expectedDomain: string): SiteDomainAvailability | null {
  const source = object(value), expected = normalizeDomainName(expectedDomain);
  if (!source || source.ok !== true || source.accountId !== accountId || source.registrationAllowed !== false || !date(source.checkedAt)
    || !expected || !Array.isArray(source.results) || source.results.length < 1 || source.results.length > 5) return null;
  const matches = source.results.filter(item => normalizeDomainName(object(item)?.asciiDomain) === expected);
  if (matches.length !== 1) return null;
  const item = object(matches[0]);
  if (!item || normalizeDomainName(item.domain) !== expected || !statuses.has(String(item.status)) || !reasons.has(String(item.reason))
    || !date(item.checkedAt) || !date(item.expiresAt) || Date.parse(item.expiresAt) <= Date.parse(item.checkedAt)
    || Date.parse(item.expiresAt) - Date.parse(item.checkedAt) > 30 * 60 * 1000
    || item.provider !== "ovhcloud" || ![null, "registrar_offer"].includes(item.evidence as null | string)
    || ![true, false, null].includes(item.premium as boolean | null) || item.registrationAllowed !== false
    || item.status === "available" && (item.reason !== "registrable" || item.evidence !== "registrar_offer")) return null;
  return { domain: expected, asciiDomain: expected, status: item.status as SiteDomainAvailability["status"], reason: item.reason as SiteDomainAvailability["reason"],
    checkedAt: item.checkedAt, expiresAt: item.expiresAt, provider: "ovhcloud", evidence: item.evidence as SiteDomainAvailability["evidence"], premium: item.premium as boolean | null, registrationAllowed: false };
}

export function parseDomainSuggestResult(value: unknown, accountId: string, dnaRevision: string): SiteDomainSuggestResult | null {
  const source = object(value);
  if (!source || source.ok !== true || source.accountId !== accountId || source.dnaRevision !== dnaRevision || source.persisted !== false
    || source.registrationAllowed !== false || !Array.isArray(source.suggestions) || source.suggestions.length !== 3) return null;
  const suggestions: SiteDomainSuggestResult["suggestions"] = [], seen = new Set<string>();
  for (const raw of source.suggestions) {
    const item = object(raw), domain = normalizeDomainName(item?.domain);
    if (!item || !domain || seen.has(domain) || typeof item.rationale !== "string" || !item.rationale.trim() || item.rationale.length > 240 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(item.rationale)) return null;
    seen.add(domain); suggestions.push({ domain, rationale: item.rationale });
  }
  return { ok: true, accountId, dnaRevision, persisted: false, suggestions, registrationAllowed: false };
}

export async function lookupDomain(accountId: string, domain: string, signal: AbortSignal): Promise<SiteDomainAvailability> {
  const result = await requestSiteJson<SiteDomainLookupResult>("/api/sites/domains/lookup", accountId, signal, "POST", { domains: [domain] });
  const parsed = parseDomainLookupResult(result, accountId, domain);
  if (!parsed) throw new SiteConnectionRequestError("SITE_INVALID_RESPONSE");
  return parsed;
}

export async function suggestDomains(accountId: string, dnaRevision: string, answers: CreationAnswers, signal: AbortSignal, previousDomains: string[] = []): Promise<SiteDomainSuggestResult> {
  const result = await requestSiteJson<SiteDomainSuggestResult>("/api/sites/domains/suggest", accountId, signal, "POST", {
    dnaRevision, answers, ...(previousDomains.length ? { previousDomains } : {}),
  });
  const parsed = parseDomainSuggestResult(result, accountId, dnaRevision);
  if (!parsed) throw new SiteConnectionRequestError("SITE_INVALID_RESPONSE");
  return parsed;
}
