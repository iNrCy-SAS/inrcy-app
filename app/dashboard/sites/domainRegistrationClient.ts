import type { DomainRegistrationState, DomainRegistrant, DomainRegistrationApproval } from "@/lib/sites/domainRegistrationContracts";
import { parseDomainRegistrant, registrationHash, registrationObject, registrationUuid } from "@/lib/sites/domainRegistrationContracts";
import type { SiteDomainLaunch } from "@/lib/sites/domainLaunchContracts";
import type { DomainSelectionMode } from "./domainSelectionClient";
import { requestSiteJson, SiteConnectionRequestError } from "./siteConnectionClient";

const endpoint = "/api/sites/direct/domains/registration";
const bad = (): never => { throw new SiteConnectionRequestError("SITE_INVALID_RESPONSE"); };
const date = (value: unknown) => typeof value === "string" && value.length <= 64 && Number.isFinite(Date.parse(value));
const cents = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0 && Number(value) <= 100_000_000;
export function canShowDomainRegistration(launch: SiteDomainLaunch | null, mode: DomainSelectionMode | undefined, domain: string | undefined): boolean {
  return Boolean(launch && !launch.live && mode !== "existing" && (mode === "choose" || mode === "ai") && launch.domain === domain
    && launch.ownership === "unverified" && ["needs_verification", "needs_registration", "needs_attention"].includes(launch.status));
}
/** A DTO can describe a pending order; it can never authorize a purchase by itself. */
export function parseDomainRegistrationState(value: unknown, accountId: string, launchId: string, domain: string): DomainRegistrationState {
  if (!registrationObject(value) || value.ok !== true || value.accountId !== accountId || typeof value.registrationAllowed !== "boolean") return bad();
  const q = value.quote, o = value.order;
  if (q !== null) {
    if (!registrationObject(q) || !registrationUuid(q.id) || q.launchId !== launchId || q.domain !== domain || !registrationUuid(q.idempotencyKey)
      || !["building", "quoted", "unknown", "failed"].includes(String(q.phase)) || !registrationHash(q.policyHash) || !Array.isArray(q.contracts) || q.contracts.length > 16) return bad();
    try { parseDomainRegistrant(q.registrant); } catch { return bad(); }
    for (const contract of q.contracts) {
      if (!registrationObject(contract) || typeof contract.name !== "string" || !contract.name.trim() || contract.name.length > 255 || typeof contract.url !== "string" || contract.url.length > 2048) return bad();
      let url: URL; try { url = new URL(contract.url); } catch { return bad(); }
      if (url.protocol !== "https:" || url.username || url.password || url.port || url.hash || !["ovh.com", "ovhcloud.com"].some(host => url.hostname === host || url.hostname.endsWith("." + host))) return bad();
    }
    const quote = q.quote;
    if (q.phase === "quoted" && !registrationObject(quote)) return bad();
    if (quote !== null) {
      if (!registrationObject(quote) || quote.version !== 1 || quote.id !== q.id || quote.accountId !== accountId || quote.launchId !== launchId || quote.domain !== domain
        || quote.currency !== "EUR" || quote.duration !== "P1Y" || !date(quote.quotedAt) || !date(quote.expiresAt)
        || ![quote.quoteHash, quote.registrantHash, quote.contractsHash].every(registrationHash)
        || ![quote.registrationExclTaxCents, quote.registrationInclTaxCents, quote.taxCents, quote.renewalExclTaxCents].every(cents)
        || Number(quote.registrationExclTaxCents) + Number(quote.taxCents) !== quote.registrationInclTaxCents || !q.contracts.length) return bad();
    }
  }
  if (o !== null) {
    if (!registrationObject(o) || !registrationUuid(o.id) || !registrationUuid(o.quoteId) || o.launchId !== launchId || o.domain !== domain || !Number.isSafeInteger(o.version) || Number(o.version) < 0
      || !["approved", "checkout_requested", "unknown", "ordered", "registered", "cancelled", "needs_attention"].includes(String(o.phase))
      || typeof o.renewalReady !== "boolean" || !["pending", "requested", "ready", "needs_configuration"].includes(String(o.renewalState))
      || !(o.orderId === null || Number.isSafeInteger(o.orderId) && Number(o.orderId) > 0)) return bad();
    if (o.renewalReady && o.renewalState !== "ready") return bad();
    if (o.phase !== "cancelled" && registrationObject(q) && o.quoteId !== q.id) return bad();
    if (o.receipt !== null && (!registrationObject(o.receipt) || o.receipt.version !== 1 || o.receipt.domain !== domain || o.receipt.orderId !== o.orderId
      || o.receipt.orderStatus !== "delivered" || !date(o.receipt.observedAt) || !registrationHash(o.receipt.proofHash)
      || ![o.receipt.registrationExclTaxCents, o.receipt.registrationInclTaxCents, o.receipt.taxCents, o.receipt.renewalQuotedExclTaxCents].every(cents))) return bad();
    if (o.phase === "registered" && !o.receipt) return bad();
  }
  return value as unknown as DomainRegistrationState;
}
export type DomainRegistrationAction = { action: "quote"; idempotencyKey: string; registrant: DomainRegistrant }
  | { action: "resumeQuote"; quoteId: string } | { action: "approve"; quoteId: string; approval: DomainRegistrationApproval }
  | { action: "resume"; orderId: string } | { action: "cancel"; orderId: string; expectedVersion: number };
export async function readDomainRegistration(accountId: string, launchId: string, domain: string, signal: AbortSignal): Promise<DomainRegistrationState> {
  if (!registrationUuid(accountId) || !registrationUuid(launchId)) return bad();
  return parseDomainRegistrationState(await requestSiteJson(endpoint + "?launchId=" + encodeURIComponent(launchId), accountId, signal), accountId, launchId, domain);
}
export async function actDomainRegistration(accountId: string, launchId: string, domain: string, signal: AbortSignal, action: DomainRegistrationAction): Promise<DomainRegistrationState> {
  if (!registrationUuid(accountId) || !registrationUuid(launchId)) return bad();
  return parseDomainRegistrationState(await requestSiteJson(endpoint, accountId, signal, "POST", { ...action, launchId }), accountId, launchId, domain);
}
export function domainRegistrationErrorKey(error: unknown): string {
  const code = error instanceof SiteConnectionRequestError ? error.code : "";
  const keys: Record<string, string> = {
    SITE_DOMAIN_REGISTRATION_UNAVAILABLE: "registrationUnavailable", SITE_DOMAIN_REGISTRATION_NOT_ELIGIBLE: "registrationNotEligible",
    SITE_DOMAIN_REGISTRATION_CONFLICT: "registrationConflict", SITE_DOMAIN_REGISTRATION_PRICE_CHANGED: "registrationPriceChanged",
    SITE_DOMAIN_REGISTRATION_CONTACT_INVALID: "registrationContactInvalid", SITE_DOMAIN_REGISTRATION_RECONCILIATION_REQUIRED: "registrationUncertain",
  };
  return keys[code] ?? "registrationError";
}
