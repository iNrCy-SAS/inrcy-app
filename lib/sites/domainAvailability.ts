import "server-only";
import { requireSiteCreationAccess } from "./creationAccess";
import { createHash } from "node:crypto";
import { SiteApiError, readSiteBody, requireSiteMutation } from "./access";
import { getOvhConfigurationStatus, OVH_ENDPOINTS, readOvhEnvironmentConfiguration, type OvhConfiguration } from "./ovh";
import { normalizeSiteDomain, type NormalizedSiteDomain } from "./domainName";
import type { SiteDomainAvailability, SiteDomainLookupResult } from "./domainContracts";

const ORIGIN = OVH_ENDPOINTS["ovh-eu"];
const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/iu;
const OBSERVATION_TTL_MS = 5 * 60000;
const UNKNOWN_TTL_MS = 30000;
const CART_TTL_MS = 15 * 60000;
const MAX_BODY_BYTES = 65536;
const MAX_CACHE_ENTRIES = 256;
const MAX_CONCURRENT_REQUESTS = 4;
type Cart = { id: string; expiresAt: number };
type ProviderReply = { data: unknown; status: number };
type Scope = { configuration: OvhConfiguration; key: string; fetcher: typeof fetch; now: () => number; signal: AbortSignal; timestamp: Promise<ProviderReply> | null };
export type SiteDomainLookupOptions = { configuration?: OvhConfiguration; fetcher?: typeof fetch; now?: () => number; signal?: AbortSignal };
type Operation = "cart" | "time" | "offers";
type OfferIssue = "invalid_offers" | "conflicting_offers" | "not_orderable" | "no_offers" | "unknown_offer";
type FailureCode = OfferIssue | "configuration" | "endpoint" | "capacity" | "timeout" | "network" | "http"
  | "oversize" | "invalid_json" | "invalid_timestamp" | "invalid_cart" | "cart_expiry" | "unexpected";
class DomainRegistrarError extends Error {
  constructor(readonly step: Operation, readonly code: FailureCode, readonly status: number | null = null) {
    super("Domain registrar lookup unavailable");
  }
}
/** Only closed codes and the HTTP status. Never include a URL, provider content, credential or exception text. */
function reportFailure(step: Operation | "configuration" | "lookup", code: FailureCode, status: number | null, configured: boolean) {
  try {
    console.warn(JSON.stringify({ event: "site_domain_availability_failure", step, status, code, configured }));
  } catch { /* Diagnostics must not interrupt a lookup. */ }
}
const carts = new Map<string, Cart>(), cartRequests = new Map<string, Promise<Cart>>();
const observations = new Map<string, SiteDomainAvailability>();
let activeRequests = 0;

function unknown(domain: NormalizedSiteDomain, now: number, reason: "provider_unavailable" | "unsupported" = "provider_unavailable"): SiteDomainAvailability {
  return { ...domain, status: "unknown", reason, checkedAt: new Date(now).toISOString(), expiresAt: new Date(now + UNKNOWN_TTL_MS).toISOString(), provider: "ovhcloud", evidence: null, premium: null, registrationAllowed: false };
}
async function boundedJson(response: Response, step: Operation): Promise<unknown> {
  const length = Number(response.headers.get("content-length"));
  if (Number.isFinite(length) && length > MAX_BODY_BYTES) { void response.body?.cancel().catch(() => undefined); throw new DomainRegistrarError(step, "oversize", response.status); }
  const reader = response.body?.getReader();
  if (!reader) throw new DomainRegistrarError(step, "invalid_json", response.status);
  const chunks: Uint8Array[] = []; let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read(); if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) { void reader.cancel().catch(() => undefined); throw new DomainRegistrarError(step, "oversize", response.status); }
      chunks.push(value);
    }
    try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
    catch { throw new DomainRegistrarError(step, "invalid_json", response.status); }
  } finally { reader.releaseLock(); }
}
/** Fixed provider URLs only. This function cannot assign a cart, add an item or check out. */
async function providerJson(scope: Scope, operation: Operation, domain?: string, cartId?: string): Promise<ProviderReply> {
  if (activeRequests >= MAX_CONCURRENT_REQUESTS || scope.signal.aborted) throw new DomainRegistrarError(operation, scope.signal.aborted ? "timeout" : "capacity");
  const url = new URL(ORIGIN + (operation === "cart" ? "/order/cart" : operation === "time" ? "/auth/time" : "/order/cart/" + cartId + "/domain"));
  if (operation === "offers") {
    if (!cartId || !UUID.test(cartId) || !domain || normalizeSiteDomain(domain)?.asciiDomain !== domain) throw new DomainRegistrarError(operation, "invalid_cart");
    url.searchParams.set("domain", domain);
  }
  const headers: Record<string, string> = { Accept: "application/json" };
  let body: string | undefined;
  if (operation === "cart") {
    // Anonymous, empty and unassigned. No credential is sent on the only POST.
    headers["Content-Type"] = "application/json";
    body = JSON.stringify({ ovhSubsidiary: "FR", description: "iNrCy domain availability — empty cart, no order", expire: new Date(scope.now() + CART_TTL_MS).toISOString() });
  } else if (operation === "offers") {
    const { data: timestamp, status } = await (scope.timestamp ??= providerJson(scope, "time"));
    if (typeof timestamp !== "number" || !Number.isSafeInteger(timestamp) || timestamp <= 0 || Math.abs(timestamp - scope.now() / 1000) > 90) throw new DomainRegistrarError("time", "invalid_timestamp", status);
    headers["X-Ovh-Application"] = scope.configuration.applicationKey;
    headers["X-Ovh-Consumer"] = scope.configuration.consumerKey;
    headers["X-Ovh-Timestamp"] = String(timestamp);
    headers["X-Ovh-Signature"] = "$1$" + createHash("sha1").update([scope.configuration.applicationSecret, scope.configuration.consumerKey, "GET", url.href, "", String(timestamp)].join("+")).digest("hex");
  }
  const signal = AbortSignal.any([scope.signal, AbortSignal.timeout(8000)]);
  if (activeRequests >= MAX_CONCURRENT_REQUESTS || signal.aborted) throw new DomainRegistrarError(operation, signal.aborted ? "timeout" : "capacity");
  let status: number | null = null;
  activeRequests += 1;
  try {
    const response = await scope.fetcher(url.href, { method: operation === "cart" ? "POST" : "GET", headers, ...(body ? { body } : {}), credentials: "omit", redirect: "error", cache: "no-store", signal });
    status = response.status;
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      throw new DomainRegistrarError(operation, "http", status);
    }
    return { data: await boundedJson(response, operation), status };
  } catch (error) {
    if (error instanceof DomainRegistrarError) throw error;
    throw new DomainRegistrarError(operation, signal.aborted ? "timeout" : "network", status);
  }
  finally { activeRequests -= 1; }
}
async function emptyCart(scope: Scope): Promise<Cart> {
  const cached = carts.get(scope.key);
  if (cached && cached.expiresAt > scope.now() + 30000) return cached;
  const pending = cartRequests.get(scope.key);
  if (pending) return pending;
  const request = (async () => {
    const { data: value, status } = await providerJson(scope, "cart");
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new DomainRegistrarError("cart", "invalid_cart", status);
    const row = value as Record<string, unknown>, expiresAt = typeof row.expire === "string" ? Date.parse(row.expire) : NaN;
    if (typeof row.cartId !== "string" || !UUID.test(row.cartId) || !Array.isArray(row.items) || row.items.length) throw new DomainRegistrarError("cart", "invalid_cart", status);
    if (!Number.isFinite(expiresAt) || expiresAt <= scope.now() || expiresAt > scope.now() + CART_TTL_MS + 60000) throw new DomainRegistrarError("cart", "cart_expiry", status);
    const result = { id: row.cartId, expiresAt };
    if (carts.size >= 4) carts.delete(carts.keys().next().value!);
    carts.set(scope.key, result); return result;
  })().finally(() => { cartRequests.delete(scope.key); });
  cartRequests.set(scope.key, request);
  return request;
}

/** Only explicit registrar offers count as evidence. DNS and RDAP are deliberately unused. */
export function interpretDomainRegistrarOffers(value: unknown, domain: NormalizedSiteDomain, now: number, onIssue?: (code: OfferIssue) => void): SiteDomainAvailability {
  if (!Array.isArray(value) || value.length > 32 || value.some(offer => !offer || typeof offer !== "object" || Array.isArray(offer))) {
    onIssue?.("invalid_offers");
    return unknown(domain, now);
  }
  const offers = value as Record<string, unknown>[];
  const validPhase = (offer: Record<string, unknown>) => !Object.hasOwn(offer, "phase") || typeof offer.phase === "string" && offer.phase.length > 0 && offer.phase.length <= 32;
  const createMode = (offer: Record<string, unknown>) => typeof offer.pricingMode === "string" && ["default", "premium", "create-default", "create-premium"].includes(offer.pricingMode);
  const transferMode = (offer: Record<string, unknown>) => typeof offer.pricingMode === "string" && ["default", "premium", "transfer-default", "transfer-premium", "aftermarket1", "aftermarket2", "transfer-aftermarket1", "transfer-aftermarket2"].includes(offer.pricingMode);
  const create = offers.find(offer => offer.action === "create" && offer.orderable === true && createMode(offer) && (!Object.hasOwn(offer, "phase") || offer.phase === "ga"));
  const transfer = offers.find(offer => offer.action === "transfer" && typeof offer.orderable === "boolean" && transferMode(offer) && validPhase(offer));
  // An explicitly disabled transfer is not a competing offer. Check every
  // transfer so a later active one still prevents an ambiguous creation.
  if (create && offers.some(offer => offer.action === "transfer" && offer.orderable !== false)) {
    onIssue?.("conflicting_offers");
    return unknown(domain, now);
  }
  if (!create && !transfer) {
    const deferred = offers.find(offer => offer.action === "create" && typeof offer.orderable === "boolean" && createMode(offer) && validPhase(offer));
    onIssue?.(deferred ? "not_orderable" : offers.length ? "unknown_offer" : "no_offers");
    return deferred ? { ...unknown(domain, now), reason: "not_orderable", evidence: "registrar_offer" } : unknown(domain, now, offers.length ? "provider_unavailable" : "unsupported");
  }
  const offer = create || transfer!, pricingMode = offer.pricingMode as string, premium = pricingMode.includes("premium"), aftermarket = pricingMode.includes("aftermarket");
  return { ...domain, status: create ? "available" : "unavailable", reason: create ? "registrable" : aftermarket ? "aftermarket" : "already_registered",
    checkedAt: new Date(now).toISOString(), expiresAt: new Date(now + OBSERVATION_TTL_MS).toISOString(), provider: "ovhcloud", evidence: "registrar_offer", premium: aftermarket ? null : premium, registrationAllowed: false };
}

// The registrar account already reads this GET for quotes. Inventory keys can
// lack this permission. Do not mix credentials or retry a refusal with another
// identity. Only the fixed offers URL in providerJson receives a signature.
function offersConfiguration(options: SiteDomainLookupOptions): OvhConfiguration | null {
  if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0") return null;
  if (options.configuration) return options.configuration;
  if (options.fetcher) return null;
  const { OVH_REGISTRAR_ENDPOINT: endpoint, OVH_REGISTRAR_APPLICATION_KEY: applicationKey,
    OVH_REGISTRAR_APPLICATION_SECRET: applicationSecret, OVH_REGISTRAR_CONSUMER_KEY: consumerKey } = process.env;
  if ([endpoint, applicationKey, applicationSecret, consumerKey].every(value => value === undefined)) {
    return readOvhEnvironmentConfiguration();
  }
  if (endpoint !== "ovh-eu" || !applicationKey || !applicationSecret || !consumerKey ||
    [applicationKey, applicationSecret, consumerKey].some(v => v.length > 1024 || /[\u0000-\u0020\u007f]/u.test(v))) return null;
  return { endpoint, applicationKey, applicationSecret, consumerKey };
}

export async function lookupSiteDomains(domains: readonly NormalizedSiteDomain[], options: SiteDomainLookupOptions = {}): Promise<SiteDomainAvailability[]> {
  if (!domains.length || domains.length > 5 || domains.some(domain => normalizeSiteDomain(domain.asciiDomain)?.asciiDomain !== domain.asciiDomain)) throw new SiteApiError("SITE_INVALID_REQUEST");
  const configuration = offersConfiguration(options), now = options.now ?? Date.now;
  if (!configuration) {
    reportFailure("configuration", "configuration", null, false);
    return domains.map(domain => unknown(domain, now()));
  }
  const state = getOvhConfigurationStatus(configuration);
  if (!state.ready || state.endpoint !== "ovh-eu") {
    reportFailure("configuration", state.ready ? "endpoint" : "configuration", null, state.ready);
    return domains.map(domain => unknown(domain, now()));
  }
  const key = createHash("sha256").update([configuration.endpoint, configuration.applicationKey, configuration.applicationSecret, configuration.consumerKey].join("\0")).digest("hex");
  const scope: Scope = { configuration, key, fetcher: options.fetcher ?? fetch, now, signal: options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(25000)]) : AbortSignal.timeout(25000), timestamp: null };
  const results: SiteDomainAvailability[] = Array(domains.length); let next = 0;
  const reported = new Set<string>();
  const report = (step: Operation | "lookup", code: FailureCode, status: number | null) => {
    // A batch shares the cart and timestamp. Report a shared failure only once.
    const key = `${step}:${code}:${status}`;
    if (options.signal?.aborted || reported.has(key)) return;
    reported.add(key);
    reportFailure(step, code, status, true);
  };
  async function worker() {
    while (next < domains.length) {
      const index = next++, domain = domains[index], cacheKey = key + ":" + domain.asciiDomain, cached = observations.get(cacheKey);
      if (cached && Date.parse(cached.expiresAt) > now()) { results[index] = { ...cached, domain: domain.domain }; continue; }
      try {
        const cart = await emptyCart(scope), offers = await providerJson(scope, "offers", domain.asciiDomain, cart.id);
        results[index] = interpretDomainRegistrarOffers(offers.data, domain, now(), code => report("offers", code, offers.status));
      } catch (error) {
        const failure = error instanceof DomainRegistrarError ? error : null;
        report(failure?.step ?? "lookup", failure?.code ?? "unexpected", failure?.status ?? null);
        const unsupported = failure?.step === "offers" && failure.code === "http" && [400, 404, 422].includes(failure.status ?? 0);
        results[index] = unknown(domain, now(), unsupported ? "unsupported" : "provider_unavailable");
      }
      if (observations.size >= MAX_CACHE_ENTRIES) observations.delete(observations.keys().next().value!);
      observations.set(cacheKey, results[index]);
    }
  }
  await Promise.all([worker(), worker()]);
  return results;
}

export async function readSiteDomainAvailability(request: Request, options: Omit<SiteDomainLookupOptions, "signal"> = {}): Promise<SiteDomainLookupResult | Response> {
  const access = await requireSiteCreationAccess(request), limited = await requireSiteMutation(request, access);
  if (limited) return limited;
  const body = await readSiteBody(request, 4096);
  if (Object.keys(body).some(key => key !== "domains") || !Array.isArray(body.domains) || !body.domains.length || body.domains.length > 5) throw new SiteApiError("SITE_INVALID_REQUEST");
  const domains: NormalizedSiteDomain[] = [], seen = new Set<string>();
  for (const raw of body.domains) {
    const normalized = normalizeSiteDomain(raw);
    if (!normalized) throw new SiteApiError("SITE_INVALID_REQUEST");
    if (!seen.has(normalized.asciiDomain)) { seen.add(normalized.asciiDomain); domains.push(normalized); }
  }
  request.signal.throwIfAborted();
  const results = await lookupSiteDomains(domains, { ...options, signal: request.signal });
  const current = await requireSiteCreationAccess(request);
  if (current.actorId !== access.actorId || current.accountId !== access.accountId) throw new SiteApiError("SITE_ACCOUNT_CHANGED", 409);
  request.signal.throwIfAborted();
  return { ok: true, accountId: access.accountId, checkedAt: new Date().toISOString(), results, registrationAllowed: false };
}
