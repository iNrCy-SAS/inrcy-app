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
type Scope = { configuration: OvhConfiguration; key: string; fetcher: typeof fetch; now: () => number; signal: AbortSignal; timestamp: Promise<unknown> | null };
export type SiteDomainLookupOptions = { configuration?: OvhConfiguration; fetcher?: typeof fetch; now?: () => number; signal?: AbortSignal };
type ProviderFailure = "unavailable" | "unsupported";
class DomainRegistrarError extends Error {
  constructor(readonly reason: ProviderFailure) { super("Domain registrar lookup unavailable"); }
}
const carts = new Map<string, Cart>(), cartRequests = new Map<string, Promise<Cart>>();
const observations = new Map<string, SiteDomainAvailability>();
let activeRequests = 0;

function unknown(domain: NormalizedSiteDomain, now: number, reason: "provider_unavailable" | "unsupported" = "provider_unavailable"): SiteDomainAvailability {
  return { ...domain, status: "unknown", reason, checkedAt: new Date(now).toISOString(), expiresAt: new Date(now + UNKNOWN_TTL_MS).toISOString(), provider: "ovhcloud", evidence: null, premium: null, registrationAllowed: false };
}
async function boundedJson(response: Response): Promise<unknown> {
  const length = Number(response.headers.get("content-length"));
  if (Number.isFinite(length) && length > MAX_BODY_BYTES) { void response.body?.cancel().catch(() => undefined); throw new DomainRegistrarError("unavailable"); }
  const reader = response.body?.getReader();
  if (!reader) throw new DomainRegistrarError("unavailable");
  const chunks: Uint8Array[] = []; let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read(); if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) { void reader.cancel().catch(() => undefined); throw new DomainRegistrarError("unavailable"); }
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch { throw new DomainRegistrarError("unavailable"); }
  finally { reader.releaseLock(); }
}
/** Fixed provider URLs only. This function cannot assign a cart, add an item or check out. */
async function providerJson(scope: Scope, operation: "cart" | "time" | "offers", domain?: string, cartId?: string): Promise<unknown> {
  if (activeRequests >= MAX_CONCURRENT_REQUESTS || scope.signal.aborted) throw new DomainRegistrarError("unavailable");
  const url = new URL(ORIGIN + (operation === "cart" ? "/order/cart" : operation === "time" ? "/auth/time" : "/order/cart/" + cartId + "/domain"));
  if (operation === "offers") {
    if (!cartId || !UUID.test(cartId) || !domain || normalizeSiteDomain(domain)?.asciiDomain !== domain) throw new DomainRegistrarError("unavailable");
    url.searchParams.set("domain", domain);
  }
  const headers: Record<string, string> = { Accept: "application/json" };
  let body: string | undefined;
  if (operation === "cart") {
    // Anonymous, empty and unassigned. No credential is sent on the only POST.
    headers["Content-Type"] = "application/json";
    body = JSON.stringify({ ovhSubsidiary: "FR", description: "iNrCy domain availability — empty cart, no order", expire: new Date(scope.now() + CART_TTL_MS).toISOString() });
  } else if (operation === "offers") {
    const timestamp = await (scope.timestamp ??= providerJson(scope, "time"));
    if (typeof timestamp !== "number" || !Number.isSafeInteger(timestamp) || timestamp <= 0) throw new DomainRegistrarError("unavailable");
    headers["X-Ovh-Application"] = scope.configuration.applicationKey;
    headers["X-Ovh-Consumer"] = scope.configuration.consumerKey;
    headers["X-Ovh-Timestamp"] = String(timestamp);
    headers["X-Ovh-Signature"] = "$1$" + createHash("sha1").update([scope.configuration.applicationSecret, scope.configuration.consumerKey, "GET", url.href, "", String(timestamp)].join("+")).digest("hex");
  }
  const signal = AbortSignal.any([scope.signal, AbortSignal.timeout(8000)]);
  if (activeRequests >= MAX_CONCURRENT_REQUESTS || signal.aborted) throw new DomainRegistrarError("unavailable");
  activeRequests += 1;
  try {
    const response = await scope.fetcher(url.href, { method: operation === "cart" ? "POST" : "GET", headers, ...(body ? { body } : {}), credentials: "omit", redirect: "error", cache: "no-store", signal });
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      throw new DomainRegistrarError(operation === "offers" && [400, 404, 422].includes(response.status) ? "unsupported" : "unavailable");
    }
    return await boundedJson(response);
  } catch (error) { if (error instanceof DomainRegistrarError) throw error; throw new DomainRegistrarError("unavailable"); }
  finally { activeRequests -= 1; }
}
async function emptyCart(scope: Scope): Promise<Cart> {
  const cached = carts.get(scope.key);
  if (cached && cached.expiresAt > scope.now() + 30000) return cached;
  const pending = cartRequests.get(scope.key);
  if (pending) return pending;
  const request = (async () => {
    const value = await providerJson(scope, "cart");
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new DomainRegistrarError("unavailable");
    const row = value as Record<string, unknown>, expiresAt = typeof row.expire === "string" ? Date.parse(row.expire) : NaN;
    if (typeof row.cartId !== "string" || !UUID.test(row.cartId) || !Array.isArray(row.items) || row.items.length || !Number.isFinite(expiresAt) || expiresAt <= scope.now() || expiresAt > scope.now() + CART_TTL_MS + 60000) throw new DomainRegistrarError("unavailable");
    const result = { id: row.cartId, expiresAt };
    if (carts.size >= 4) carts.delete(carts.keys().next().value!);
    carts.set(scope.key, result); return result;
  })().finally(() => { cartRequests.delete(scope.key); });
  cartRequests.set(scope.key, request);
  return request;
}

/** Only explicit registrar offers count as evidence. DNS and RDAP are deliberately unused. */
export function interpretDomainRegistrarOffers(value: unknown, domain: NormalizedSiteDomain, now: number): SiteDomainAvailability {
  if (!Array.isArray(value) || value.length > 32 || value.some(offer => !offer || typeof offer !== "object" || Array.isArray(offer))) return unknown(domain, now);
  const offers = value as Record<string, unknown>[];
  const validPhase = (offer: Record<string, unknown>) => !Object.hasOwn(offer, "phase") || typeof offer.phase === "string" && offer.phase.length > 0 && offer.phase.length <= 32;
  const createMode = (offer: Record<string, unknown>) => typeof offer.pricingMode === "string" && ["default", "premium", "create-default", "create-premium"].includes(offer.pricingMode);
  const transferMode = (offer: Record<string, unknown>) => typeof offer.pricingMode === "string" && ["default", "premium", "transfer-default", "transfer-premium", "aftermarket1", "aftermarket2", "transfer-aftermarket1", "transfer-aftermarket2"].includes(offer.pricingMode);
  const create = offers.find(offer => offer.action === "create" && offer.orderable === true && createMode(offer) && (!Object.hasOwn(offer, "phase") || offer.phase === "ga"));
  const transfer = offers.find(offer => offer.action === "transfer" && typeof offer.orderable === "boolean" && transferMode(offer) && validPhase(offer));
  if (create && transfer) return unknown(domain, now);
  if (!create && !transfer) {
    const deferred = offers.find(offer => offer.action === "create" && typeof offer.orderable === "boolean" && createMode(offer) && validPhase(offer));
    return deferred ? { ...unknown(domain, now), reason: "not_orderable", evidence: "registrar_offer" } : unknown(domain, now, offers.length ? "provider_unavailable" : "unsupported");
  }
  const offer = create || transfer!, pricingMode = offer.pricingMode as string, premium = pricingMode.includes("premium"), aftermarket = pricingMode.includes("aftermarket");
  return { ...domain, status: create ? "available" : "unavailable", reason: create ? "registrable" : aftermarket ? "aftermarket" : "already_registered",
    checkedAt: new Date(now).toISOString(), expiresAt: new Date(now + OBSERVATION_TTL_MS).toISOString(), provider: "ovhcloud", evidence: "registrar_offer", premium: aftermarket ? null : premium, registrationAllowed: false };
}

export async function lookupSiteDomains(domains: readonly NormalizedSiteDomain[], options: SiteDomainLookupOptions = {}): Promise<SiteDomainAvailability[]> {
  if (!domains.length || domains.length > 5 || domains.some(domain => normalizeSiteDomain(domain.asciiDomain)?.asciiDomain !== domain.asciiDomain)) throw new SiteApiError("SITE_INVALID_REQUEST");
  const configuration = options.configuration ?? readOvhEnvironmentConfiguration(), state = getOvhConfigurationStatus(configuration), now = options.now ?? Date.now;
  if (!state.ready || state.endpoint !== "ovh-eu") return domains.map(domain => unknown(domain, now()));
  const key = createHash("sha256").update([configuration.endpoint, configuration.applicationKey, configuration.applicationSecret, configuration.consumerKey].join("\0")).digest("hex");
  const scope: Scope = { configuration, key, fetcher: options.fetcher ?? fetch, now, signal: options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(25000)]) : AbortSignal.timeout(25000), timestamp: null };
  const results: SiteDomainAvailability[] = Array(domains.length); let next = 0;
  async function worker() {
    while (next < domains.length) {
      const index = next++, domain = domains[index], cacheKey = key + ":" + domain.asciiDomain, cached = observations.get(cacheKey);
      if (cached && Date.parse(cached.expiresAt) > now()) { results[index] = { ...cached, domain: domain.domain }; continue; }
      try {
        const cart = await emptyCart(scope), offers = await providerJson(scope, "offers", domain.asciiDomain, cart.id);
        results[index] = interpretDomainRegistrarOffers(offers, domain, now());
      } catch (error) { results[index] = unknown(domain, now(), error instanceof DomainRegistrarError && error.reason === "unsupported" ? "unsupported" : "provider_unavailable"); }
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
