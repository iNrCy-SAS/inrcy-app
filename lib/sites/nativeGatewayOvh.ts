import "server-only";
import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { NativeGatewayError, gatewayExact, gatewayObject, gatewayUuid, type NativeGatewayPrincipal } from "./nativeGatewayProtocol";
import { sslRetryNotBefore } from "./sslPolicy";

/** Safe provider evidence only. No raw error body, headers, URL or credential. */
export class NativeGatewayOvhFailure extends NativeGatewayError {
  constructor(readonly providerStatus: number | null, readonly retryNotBefore: string | null, readonly mutationDispatched: boolean, readonly observedAt: string,
    readonly rejectionProof: { providerOrigin: string; providerErrorEnvelopeVerified: true; acceptanceReceiptAbsent: true; sourceHash: string; proofHash: string } | null = null) { super("SITE_SQL_GATEWAY_OUTCOME_UNKNOWN", 503); }
}
/** Conditional documented OVH refusal class. Other 429 formats remain unknown.
 * Exact allowlist excludes any task/id/receipt; never retain the error message.
 */
export function nativeGatewayKnownSslRejection(status: number, body: unknown, dispatched: boolean, observedAt: string) {
  if (!dispatched || status !== 429 || !gatewayObject(body) || body.class !== "Client::TooManyRequests::RateLimited"
    || typeof body.message !== "string" || body.message.length < 1 || body.message.length > 4096
    || Object.keys(body).some(k => !["class", "message", "retryAfterSeconds"].includes(k))
    || body.retryAfterSeconds !== undefined && (!Number.isSafeInteger(body.retryAfterSeconds) || Number(body.retryAfterSeconds) < 0)) return null;
  const sourceHash = createHash("sha256").update(JSON.stringify(body)).digest("hex"), providerOrigin = "https://api.eu.ovhcloud.com/1.0";
  const proofHash = createHash("sha256").update(JSON.stringify({ version: 1, purpose: "ovh-complete-429-refusal", providerOrigin, status, sourceHash, observedAt, errorClass: body.class, acceptanceReceiptAbsent: true })).digest("hex");
  return { providerOrigin, providerErrorEnvelopeVerified: true as const, acceptanceReceiptAbsent: true as const, sourceHash, proofHash };
}

export const NATIVE_GATEWAY_OVH_ACTIONS = ["identity", "databases", "database", "user", "grants", "grant", "task", "hosting", "capabilities", "attachment", "ssl", "webtask", "dnslistA", "dnsrecord", "quotaRefresh", "quotaRefreshTasks", "createDB", "createUser", "controlGrant", "runtimeGrant", "dnsA", "refreshZone", "attach", "sslcreate", "regenerate"] as const;
export type GatewayOvhAuthority = { id: string; resource_key: string; hosting_key: string; host: string; port: number; identity_fingerprint: string; control_principal_hash: string; state: "verified"; namespace_mode: "database_per_site" };
export type GatewayOvhSlot = { id: string; operation_id: string; authority_id: string; schema_name: string; database_user: string; prefix: string; pool_id: string | null; kind: string; phase: string; placement: { root: string; technicalUrl: string; hostingKey: string } | null; native_proof: Record<string, unknown> | null; sql_credential_policy_version: number; sql_namespace_binding_hash: string | null; epoch: number; fence: string; version: number; lease_expires_at: string };
export type GatewayOvhPlan = { action: string; method: "GET" | "POST"; path: string; body: Record<string, unknown> | null; allow404: boolean; mutation: boolean; resultFields: readonly string[] | "names" | "ids"; fqdn: string | null; schemaName: string | null };
const META = ["id", "serviceName", "databaseName", "userName", "databases", "users", "grant", "state", "status", "function", "startDate", "doneDate", "lastCheck", "type", "version", "hostname", "port", "ram", "quotaSize", "quotaUsed", "existingWebsites", "allowedWebsites", "maximumWebsites", "canCreateWebsite", "availableWebsites", "reason", "domain", "path", "ssl", "hasHostedSsl", "multipleSSL", "hostingIp", "hostingIpv6", "cluster", "clusterIp", "clusterIpv6", "countriesIp", "hasCdn", "cdn", "ipLocation", "provider", "regenerable", "taskId", "zone", "fieldType", "subDomain", "target", "ttl", "isUnderMaintenance", "tlsCa"] as const;
/** Keep the provider's exact synchronization timestamp; GET time cannot replace it. */
function assertProviderLastCheck(value: unknown, now: number): void {
  if (typeof value !== "string") bad("SITE_SQL_GATEWAY_PROVIDER_INVALID_RESPONSE");
  const match = /^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})(?:\.([0-9]{1,6}))?(Z|[+-](?:0[0-9]|1[0-4]):[0-5][0-9])$/u.exec(value);
  if (!match) bad("SITE_SQL_GATEWAY_PROVIDER_INVALID_RESPONSE");
  const [, year, month, day, hour, minute, second, fraction = "", zone] = match;
  const y = Number(year), mo = Number(month), d = Number(day), leap = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (mo < 1 || mo > 12 || d < 1 || d > days[mo - 1] || Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59) bad("SITE_SQL_GATEWAY_PROVIDER_INVALID_RESPONSE");
  const offset = zone === "Z" ? 0 : (zone[0] === "+" ? 1 : -1) * (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(4, 6))) * 60_000;
  const sourceAt = Date.parse(`${year}-${month}-${day}T${hour}:${minute}:${second}Z`) - offset + (fraction ? Number("0." + fraction) * 1000 : 0);
  if (!Number.isFinite(now) || !Number.isFinite(sourceAt) || sourceAt > now) bad("SITE_SQL_GATEWAY_PROVIDER_INVALID_RESPONSE");
}
export const NATIVE_GATEWAY_ATTACHMENT_POLICY = { cdn: "none", ipLocation: "FR" } as const;
function bad(code = "SITE_SQL_GATEWAY_SCOPE_REJECTED"): never { throw new NativeGatewayError(code, 409); }
const id = (v: unknown) => Number.isSafeInteger(v) && Number(v) > 0 && Number(v) <= Number.MAX_SAFE_INTEGER ? Number(v) : bad();
/** hostingIp may designate a CDN. Our explicit CDN-free FR attachment must use the matching country IP. */
export function nativeGatewayNonCdnHostingIp(authority: GatewayOvhAuthority, value: unknown): string {
  const unavailable = (): never => { throw new NativeGatewayError("SITE_SQL_GATEWAY_HOSTING_IP_UNAVAILABLE", 503); };
  if (!gatewayObject(value) || value.serviceName !== authority.hosting_key || value.cluster !== authority.hosting_key.split(".")[1] || !Array.isArray(value.countriesIp)) return unavailable();
  const countries = value.countriesIp.filter((row: unknown) => gatewayObject(row) && row.country === NATIVE_GATEWAY_ATTACHMENT_POLICY.ipLocation);
  if (countries.length !== 1 || typeof countries[0].ip !== "string" || isIP(countries[0].ip) !== 4) return unavailable();
  const octets = countries[0].ip.split(".").map(Number);
  if ([0, 10, 127].includes(octets[0]) || octets[0] >= 224 || octets[0] === 169 && octets[1] === 254 || octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31 || octets[0] === 192 && octets[1] === 168) return unavailable();
  return countries[0].ip;
}
export function nativeGatewayOvhIsMutation(action: string) { return ["quotaRefresh", "createDB", "createUser", "controlGrant", "runtimeGrant", "dnsA", "refreshZone", "attach", "sslcreate", "regenerate"].includes(action); }
/** Path/body are always derived from authoritative bindings, never supplied by the native host. */
export function nativeGatewayOvhPlan(authority: GatewayOvhAuthority, principal: NativeGatewayPrincipal, slot: GatewayOvhSlot | null, payload: Record<string, unknown>, hostingIp?: string): GatewayOvhPlan {
  gatewayExact(payload, ["action", "slotId", "lease", "schemaName", "principal", "taskId", "recordId", "idempotencyKey", "sqlPassword"]);
  if (!NATIVE_GATEWAY_OVH_ACTIONS.includes(payload.action as typeof NATIVE_GATEWAY_OVH_ACTIONS[number]) || authority.id !== principal.authorityId || !/^[a-z0-9][a-z0-9.-]{0,127}$/u.test(authority.resource_key) || !/^[a-z][a-z0-9]{2,31}\.cluster[0-9]{1,4}\.hosting\.ovh\.net$/u.test(authority.hosting_key)) bad();
  const action = String(payload.action), w = `/hosting/privateDatabase/${authority.resource_key}`, h = `/hosting/web/${authority.hosting_key}`, zone = `/domain/zone/${principal.zone}`;
  const mutation = nativeGatewayOvhIsMutation(action);
  const capacityRead = ["identity", "databases", "hosting", "capabilities", "quotaRefreshTasks"].includes(action);
  if (capacityRead && Object.keys(payload).some(k => k !== "action")) bad();
  if (action === "quotaRefresh" && (!principal.allowQuotaRefresh || !gatewayUuid(payload.idempotencyKey) || Object.keys(payload).some(k => !["action", "idempotencyKey"].includes(k)))) bad();
  if (payload.sqlPassword !== undefined && action !== "createUser") bad();
  if (payload.principal !== undefined && (!["grants", "grant"].includes(action) || !["control", "runtime"].includes(String(payload.principal)))) bad();
  if (slot && (slot.authority_id !== authority.id || payload.slotId !== slot.id || slot.placement?.hostingKey !== authority.hosting_key)) bad();
  const scoped = !!slot?.placement;
  if (!capacityRead && action !== "quotaRefresh" && !scoped && !(["database", "grants", "task"].includes(action))) bad();
  if (mutation && action !== "quotaRefresh" && (!slot || slot.kind !== "provision_blank" || slot.sql_credential_policy_version !== 2 || !/^inrcy_site_[a-f0-9]{10}$/u.test(slot.schema_name) || !/^inrcy_s_[a-f0-9]{8}$/u.test(slot.database_user))) bad();
  let fqdn: string | null = null, sub: string | null = null;
  if (slot?.placement) {
    let url: URL; try { url = new URL(slot.placement.technicalUrl); } catch { bad(); }
    if (url.protocol !== "https:" || url.port || url.username || url.password || url.pathname !== "/" || url.search || url.hash) bad();
    fqdn = url.hostname; sub = fqdn.slice(0, -principal.zone.length - 1);
    if (mutation && (fqdn !== `s-${slot.id.replaceAll("-", "")}.${principal.zone}` || slot.placement.root !== `/home/${authority.hosting_key.split(".")[0]}/inrcy-site-${slot.id}`)) bad();
  }
  const schema = slot?.schema_name ?? (typeof payload.schemaName === "string" && /^[A-Za-z0-9_]{1,48}$/u.test(payload.schemaName) ? payload.schemaName : null);
  if (slot && payload.schemaName !== undefined && payload.schemaName !== slot.schema_name) bad();
  const user = slot?.database_user ?? principal.controlUser;
  let path: string, body: Record<string, unknown> | null = null, allow404 = false;
  const method: "GET" | "POST" = mutation ? "POST" : "GET";
  let fields: GatewayOvhPlan["resultFields"] = META;
  switch (action) {
    case "identity": path = w; break;
    case "databases": path = `${w}/database`; fields = "names"; break;
    case "database": if (!schema) bad(); path = `${w}/database/${schema}`; allow404 = true; break;
    case "user": if (!slot) bad(); path = `${w}/user/${user}`; allow404 = true; break;
    case "grants": if (!slot && payload.principal === "runtime") bad(); path = `${w}/user/${payload.principal === "control" ? principal.controlUser : user}/grant`; fields = "names"; break;
    case "grant": if (!slot) bad(); path = `${w}/user/${payload.principal === "control" ? principal.controlUser : user}/grant/${schema}`; allow404 = true; break;
    case "task": path = `${w}/tasks/${id(payload.taskId)}`; allow404 = true; break;
    case "hosting": path = h; break;
    case "capabilities": path = `${h}/websiteCreationCapabilities`; break;
    case "attachment": path = `${h}/attachedDomain/${fqdn}`; allow404 = true; break;
    case "ssl": path = principal.sslMode === "legacy-global-reviewed" ? `${h}/ssl` : `${h}/attachedDomain/${fqdn}/ssl`; allow404 = true; break;
    case "webtask": path = `${h}/tasks/${id(payload.taskId)}`; allow404 = true; break;
    case "dnslistA": path = `${zone}/record?fieldType=A&subDomain=${sub}`; fields = "ids"; break;
    case "dnsrecord": path = `${zone}/record/${id(payload.recordId)}`; break;
    case "quotaRefreshTasks": path = `${w}/tasks?function=quotaRefresh`; fields = "ids"; break;
    case "quotaRefresh": path = `${w}/quotaRefresh`; break;
    case "createDB": path = `${w}/database`; body = { databaseName: schema }; break;
    case "createUser": if (typeof payload.sqlPassword !== "string" || !/^(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9])[A-Za-z0-9]{30}$/u.test(payload.sqlPassword)) bad(); path = `${w}/user`; body = { userName: user, password: payload.sqlPassword }; break;
    case "controlGrant": path = `${w}/user/${principal.controlUser}/grant`; body = { databaseName: schema, grant: "ro" }; break;
    case "runtimeGrant": path = `${w}/user/${user}/grant`; body = { databaseName: schema, grant: "admin" }; break;
    case "dnsA": if (!hostingIp || isIP(hostingIp) !== 4) bad(); path = `${zone}/record`; body = { fieldType: "A", subDomain: sub, target: hostingIp, ttl: 300 }; break;
    case "refreshZone": path = `${zone}/refresh`; break;
    // The ssl:false payload is immutable; OVH may still issue SSL implicitly.
    case "attach": path = `${h}/attachedDomain`; body = { domain: fqdn, path: slot!.placement!.root.split("/").at(-1), ssl: false, bypassDNSConfiguration: true, ...NATIVE_GATEWAY_ATTACHMENT_POLICY }; break;
    case "sslcreate": path = principal.sslMode === "legacy-global-reviewed" ? `${h}/ssl` : `${h}/attachedDomain/${fqdn}/ssl`; break;
    case "regenerate": path = principal.sslMode === "legacy-global-reviewed" ? `${h}/ssl/regenerate` : `${h}/attachedDomain/${fqdn}/ssl/regenerate`; break;
    default: bad();
  }
  return { action, method, path, body, allow404, mutation, resultFields: fields, fqdn, schemaName: schema };
}
/** Deliberately discard graph endpoints, tokens, credentials and provider error bodies. */
export function nativeGatewayOvhResult(value: unknown, plan: GatewayOvhPlan, now = Date.now()): unknown {
  if (value === null && plan.allow404) return null;
  if (plan.resultFields === "names" || plan.resultFields === "ids") {
    if (!Array.isArray(value) || value.length > 1000 || value.some(v => plan.resultFields === "names" ? typeof v !== "string" || !/^[A-Za-z0-9_]{1,64}$/u.test(v) : !Number.isSafeInteger(v) || Number(v) < 1)) bad("SITE_SQL_GATEWAY_PROVIDER_INVALID_RESPONSE");
    return value;
  }
  if (value === null && ["refreshZone", "sslcreate", "regenerate"].includes(plan.action)) return null;
  if (!gatewayObject(value)) bad("SITE_SQL_GATEWAY_PROVIDER_INVALID_RESPONSE");
  const safe = Object.fromEntries(plan.resultFields.filter(k => Object.hasOwn(value, k)).map(k => [k, value[k]]));
  if (plan.action === "identity") assertProviderLastCheck(safe.lastCheck, now);
  // Nested fields are projected too; no provider object is copied wholesale.
  for (const [k, v] of Object.entries(safe)) {
    if (["quotaSize", "quotaUsed", "ram"].includes(k)) { if (!gatewayObject(v) || typeof v.value !== "number" || typeof v.unit !== "string") bad(); safe[k] = { value: v.value, unit: v.unit }; }
    else if (k === "countriesIp") { if (!Array.isArray(v) || v.length > 32) bad(); safe[k] = v.map(x => { if (!gatewayObject(x) || typeof x.country !== "string" || !/^[A-Z]{2}$/u.test(x.country) || x.ip !== null && (typeof x.ip !== "string" || isIP(x.ip) !== 4) || x.ipv6 !== null && (typeof x.ipv6 !== "string" || isIP(x.ipv6) !== 6)) bad(); return { country: x.country, ip: x.ip, ipv6: x.ipv6 }; }); }
    else if (Array.isArray(v)) { if (v.length > 1000) bad(); safe[k] = v.map(x => { if (typeof x === "string" || typeof x === "number") return x; if (["users", "databases"].includes(k) && gatewayObject(x)) return Object.fromEntries(["userName", "databaseName", "grant"].filter(f => typeof x[f] === "string").map(f => [f, x[f]])); bad(); }); }
    else if (v !== null && !["string", "number", "boolean"].includes(typeof v)) bad();
  }
  if (plan.action === "dnsrecord" && (safe.zone !== "inrcy.fr" || safe.subDomain !== plan.fqdn?.slice(0, -".inrcy.fr".length) || safe.fieldType !== "A")) bad();
  if (plan.action === "task" && !plan.fqdn && safe.function !== "quotaRefresh") bad();
  return safe;
}

type OvhSecret = { applicationKey: string; applicationSecret: string; consumerKey: string };
export function nativeGatewayOvhSecret(authorityId: string, env: Record<string, string | undefined> = process.env): OvhSecret {
  try { const raw: unknown = JSON.parse(env.INRCY_WCD_NATIVE_GATEWAY_OVH_JSON ?? "{}"); const c = gatewayObject(raw) ? raw[authorityId] : null;
    if (gatewayObject(c) && c.endpoint === "ovh-eu" && [c.applicationKey, c.applicationSecret, c.consumerKey].every(v => typeof v === "string" && v.length >= 8 && v.length <= 1024 && !/[\p{C}\s]/u.test(v))) return { applicationKey: String(c.applicationKey), applicationSecret: String(c.applicationSecret), consumerKey: String(c.consumerKey) };
  } catch { /* No unsafe fallback credential. */ }
  throw new NativeGatewayError("SITE_SQL_GATEWAY_OVH_NOT_CONFIGURED", 503);
}
export async function nativeGatewayOvhFetch(secret: OvhSecret, plan: GatewayOvhPlan, signal: AbortSignal, fetcher: typeof fetch = fetch): Promise<unknown> {
  const origin = "https://api.eu.ovhcloud.com/1.0";
  const sslMutation = plan.mutation && ["attach", "sslcreate", "regenerate"].includes(plan.action);
  let mutationDispatched = false;
  const failure = (response?: Response, body?: unknown) => {
    const observedAt = new Date().toISOString(), retryHeader = response?.headers.get("Retry-After") ?? null;
    const rejection = response ? nativeGatewayKnownSslRejection(response.status, body, mutationDispatched, observedAt) : null;
    const retry = retryHeader ?? (rejection && gatewayObject(body) && Number.isSafeInteger(body.retryAfterSeconds) ? String(body.retryAfterSeconds) : null);
    return new NativeGatewayOvhFailure(response?.status ?? null, sslRetryNotBefore(retry, Date.now()), mutationDispatched, observedAt, rejection);
  };
  async function bounded(response: Response, allowVoidRefresh = false) {
    const reader = response.body?.getReader();
    if (!reader) {
      if (allowVoidRefresh && response.status === 204) return null;
      throw new NativeGatewayError("SITE_SQL_GATEWAY_PROVIDER_UNAVAILABLE", 503);
    }
    const chunks: Uint8Array[] = []; let size = 0;
    try { for (;;) { const part = await reader.read(); if (part.done) break; size += part.value.byteLength; if (size > 1048576) { void reader.cancel().catch(() => {}); throw new NativeGatewayError("SITE_SQL_GATEWAY_RESPONSE_LIMIT", 503); } chunks.push(part.value); } }
    finally { reader.releaseLock(); }
    const text = Buffer.concat(chunks).toString("utf8"); if (!text && response.status === 204) return null;
    try { return JSON.parse(text); } catch { throw new NativeGatewayError("SITE_SQL_GATEWAY_PROVIDER_INVALID_RESPONSE", 503); }
  }
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(15_000)]);
  try {
    const clockResponse = await fetcher(`${origin}/auth/time`, { method: "GET", redirect: "error", credentials: "omit", cache: "no-store", signal: deadline });
    if (!clockResponse.ok) { void clockResponse.body?.cancel().catch(() => {}); if (sslMutation) throw failure(clockResponse); throw Error(); } const clock = await bounded(clockResponse);
    if (!Number.isSafeInteger(clock) || Math.abs(Number(clock) - Date.now() / 1000) > 90) throw Error();
    const timestamp = String(clock), body = plan.body === null ? "" : JSON.stringify(plan.body), url = origin + plan.path;
    const signature = "$1$" + createHash("sha1").update([secret.applicationSecret, secret.consumerKey, plan.method, url, body, timestamp].join("+")).digest("hex");
    mutationDispatched = plan.mutation;
    const response = await fetcher(url, { method: plan.method, redirect: "error", credentials: "omit", cache: "no-store", signal: deadline,
      headers: { Accept: "application/json", "Content-Type": "application/json", "X-Ovh-Application": secret.applicationKey, "X-Ovh-Consumer": secret.consumerKey, "X-Ovh-Timestamp": timestamp, "X-Ovh-Signature": signature }, ...(plan.body === null ? {} : { body }) });
    if (plan.allow404 && response.status === 404) { void response.body?.cancel().catch(() => {}); return null; }
    if (!response.ok) {
      if (sslMutation) {
        let errorBody: unknown;
        if (response.status === 429 && response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() === "application/json") {
          try { errorBody = await bounded(response); } catch { /* Incomplete/invalid body cannot attest a refusal. */ }
        } else void response.body?.cancel().catch(() => {});
        throw failure(response, errorBody);
      }
      void response.body?.cancel().catch(() => {}); throw Error();
    }
    return nativeGatewayOvhResult(await bounded(response, plan.action === "refreshZone" && plan.method === "POST" && plan.mutation), plan);
  } catch (error) { if (error instanceof NativeGatewayError) throw error; if (sslMutation) throw failure(); throw new NativeGatewayError(plan.mutation ? "SITE_SQL_GATEWAY_OUTCOME_UNKNOWN" : "SITE_SQL_GATEWAY_PROVIDER_UNAVAILABLE", 503); }
}
