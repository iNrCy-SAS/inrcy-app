import type { SiteCreationProjectRequest } from "./step4Contracts";

/** A registrar observation is temporary; it never reserves or purchases a domain. */
export type SiteDomainAvailabilityStatus = "available" | "unavailable" | "unknown";
export type SiteDomainAvailabilityReason = "registrable" | "already_registered" | "aftermarket" | "not_orderable" | "unsupported" | "provider_unavailable";
export type SiteDomainAvailability = {
  domain: string;
  asciiDomain: string;
  status: SiteDomainAvailabilityStatus;
  reason: SiteDomainAvailabilityReason;
  checkedAt: string;
  expiresAt: string;
  provider: "ovhcloud";
  evidence: "registrar_offer" | null;
  premium: boolean | null;
  registrationAllowed: false;
};
export type SiteDomainLookupRequest = { domains: string[] };
export type SiteDomainLookupResult = {
  ok: true;
  accountId: string;
  checkedAt: string;
  results: SiteDomainAvailability[];
  registrationAllowed: false;
};
export type SiteDomainSuggestRequest = SiteCreationProjectRequest & { previousDomains?: string[] };
export type SiteDomainSuggestion = { domain: string; rationale: string };
export type SiteDomainSuggestResult = {
  ok: true;
  accountId: string;
  dnaRevision: string;
  persisted: false;
  suggestions: SiteDomainSuggestion[];
  registrationAllowed: false;
};
/** Local project association; an existing domain's ownership is never assumed verified. */
export type SiteDomainChoice = {
  mode: "existing" | "choose" | "ai";
  domain: string;
  asciiDomain: string;
  selectedAt: string;
  ownership: "unverified";
  availability: SiteDomainAvailability | null;
  registrationAllowed: false;
};
