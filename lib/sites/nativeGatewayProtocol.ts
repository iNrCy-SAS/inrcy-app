import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const NATIVE_GATEWAY_OPERATIONS = ["authority", "managed_slots", "slot", "pool", "route", "qualify", "record_route", "ovh"] as const;
export type NativeGatewayOperation = typeof NATIVE_GATEWAY_OPERATIONS[number];
export type NativeGatewayPrincipal = { authorityId: string; key: Buffer; controlUser: string; zone: "inrcy.fr"; allowQuotaRefresh: boolean; sslMode: "per-domain" | "legacy-global-reviewed"; resourceKey: string; hostingKey: string; identityFingerprint: string };
export type NativeGatewayEnvelope = { version: 1; requestId: string; authorityId: string; operation: NativeGatewayOperation; payload: Record<string, unknown> };
export type NativeGatewayLease = { slotId: string; lease: { leaseId: string; epoch: number; jobVersion: number; expiresAt: string } };
export class NativeGatewayError extends Error { readonly code: string; readonly status: number; constructor(code = "SITE_SQL_GATEWAY_REJECTED", status = 403) { super(code); this.code = code; this.status = status; } }
export const gatewayUuid = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(v);
export const gatewayHex = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{64}$/u.test(v);
export const gatewayObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
export const gatewayHash = (v: string) => createHash("sha256").update(v).digest("hex");
export function gatewayCanonical(v: unknown): string {
  if (Array.isArray(v)) return JSON.stringify(v.map(x => JSON.parse(gatewayCanonical(x))));
  if (gatewayObject(v)) return JSON.stringify(Object.fromEntries(Object.keys(v).sort().map(k => [k, JSON.parse(gatewayCanonical(v[k]))])));
  const out = JSON.stringify(v); if (out === undefined) throw new NativeGatewayError(); return out;
}
export const gatewayCanonicalHash = (v: unknown) => gatewayHash(gatewayCanonical(v));
export function gatewayExact(v: Record<string, unknown>, fields: readonly string[]) { if (Object.keys(v).some(k => !fields.includes(k))) throw new NativeGatewayError("SITE_SQL_GATEWAY_INVALID_REQUEST", 400); }
function key(v: unknown): Buffer | null { if (typeof v !== "string") return null; const bytes = Buffer.from(v, "base64"); return bytes.length === 32 && bytes.toString("base64") === v ? bytes : null; }
/** No fallback to the app→native HMAC or app encryption key. Duplicate pair keys fail closed. */
export function nativeGatewayPrincipals(env: Record<string, string | undefined> = process.env): Map<string, NativeGatewayPrincipal> {
  const principals = new Map<string, NativeGatewayPrincipal>(), seen = new Set<string>();
  let forbidden = new Set<string>();
  try { const other: unknown = JSON.parse(env.INRCY_WCD_PROVISIONERS_JSON ?? "{}"); if (gatewayObject(other)) forbidden = new Set(Object.values(other).filter(gatewayObject).map(r => String(r.key ?? ""))); } catch { return principals; }
  if (env.INRCY_CREDENTIALS_SECRET) forbidden.add(env.INRCY_CREDENTIALS_SECRET);
  if (env.INRCY_WCD_PROVISIONER_KEY) forbidden.add(env.INRCY_WCD_PROVISIONER_KEY);
  try {
    const raw = env.INRCY_WCD_NATIVE_GATEWAY_AUTHORITIES_JSON;
    if (!raw || Buffer.byteLength(raw) > 65536 || env.NODE_TLS_REJECT_UNAUTHORIZED === "0") return principals;
    const value: unknown = JSON.parse(raw); if (!gatewayObject(value) || Object.keys(value).length > 32) return principals;
    for (const [id, route] of Object.entries(value)) {
      if (!gatewayUuid(id) || !gatewayObject(route) || route.enabled !== true) continue;
      const bytes = key(route.key);
      if (!bytes || forbidden.has(String(route.key)) || seen.has(String(route.key)) || route.zone !== "inrcy.fr" || typeof route.controlUser !== "string" || !/^[A-Za-z0-9_]{1,48}$/u.test(route.controlUser) || typeof route.resourceKey !== "string" || !/^[a-z0-9][a-z0-9.-]{0,127}$/u.test(route.resourceKey) || typeof route.hostingKey !== "string" || !/^[a-z][a-z0-9]{2,31}\.cluster[0-9]{1,4}\.hosting\.ovh\.net$/u.test(route.hostingKey) || !gatewayHex(route.identityFingerprint)) return new Map();
      seen.add(String(route.key)); principals.set(id.toLowerCase(), { authorityId: id.toLowerCase(), key: bytes, controlUser: route.controlUser, zone: "inrcy.fr", allowQuotaRefresh: route.allowQuotaRefresh === true, sslMode: route.sslMode === "legacy-global-reviewed" ? "legacy-global-reviewed" : "per-domain", resourceKey: route.resourceKey, hostingKey: route.hostingKey, identityFingerprint: route.identityFingerprint });
    }
  } catch { return new Map(); }
  return principals;
}
const mac = (key: Buffer, text: string) => createHmac("sha256", key).update(text).digest("hex");
export function authenticateNativeGateway(raw: string, headers: Headers, principals: Map<string, NativeGatewayPrincipal>, now = Date.now()): { envelope: NativeGatewayEnvelope; principal: NativeGatewayPrincipal; requestHash: string } {
  if (Buffer.byteLength(raw) > 65536 || headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") throw new NativeGatewayError();
  let parsed: unknown; try { parsed = JSON.parse(raw); } catch { throw new NativeGatewayError(); }
  if (!gatewayObject(parsed) || parsed.version !== 1 || !gatewayUuid(parsed.authorityId) || typeof parsed.requestId !== "string" || !/^[a-f0-9]{32}$/u.test(parsed.requestId) || !NATIVE_GATEWAY_OPERATIONS.includes(parsed.operation as NativeGatewayOperation) || !gatewayObject(parsed.payload)) throw new NativeGatewayError();
  gatewayExact(parsed, ["version", "requestId", "authorityId", "operation", "payload"]);
  const timestamp = headers.get("X-Inrcy-Gateway-Timestamp") ?? "", requestId = headers.get("X-Inrcy-Gateway-Request"), signature = headers.get("X-Inrcy-Gateway-Signature") ?? "";
  const principal = principals.get(parsed.authorityId.toLowerCase());
  if (!principal || requestId !== parsed.requestId || !/^[0-9]{10,12}$/u.test(timestamp) || Math.abs(Number(timestamp) - Math.floor(now / 1000)) > 30 || !gatewayHex(signature)) throw new NativeGatewayError();
  const requestHash = gatewayHash(raw), expected = mac(principal.key, `inrcy-native-gateway/request/v1\n${timestamp}\n${requestId}\n${requestHash}`);
  if (!timingSafeEqual(Buffer.from(signature, "hex"), Buffer.from(expected, "hex"))) throw new NativeGatewayError();
  return { envelope: parsed as NativeGatewayEnvelope, principal, requestHash };
}
export function nativeGatewaySignedResponse(auth: ReturnType<typeof authenticateNativeGateway>, result: unknown, now = Date.now()): Response {
  const body = JSON.stringify({ version: 1, requestId: auth.envelope.requestId, requestHash: auth.requestHash, ok: true, result });
  if (Buffer.byteLength(body) > 1048576) throw new NativeGatewayError("SITE_SQL_GATEWAY_RESPONSE_LIMIT", 503);
  const timestamp = String(Math.floor(now / 1000)), signature = mac(auth.principal.key, `inrcy-native-gateway/response/v1\n${timestamp}\n${auth.envelope.requestId}\n${gatewayHash(body)}\n${auth.requestHash}`);
  return new Response(body, { status: 200, headers: { "Content-Type": "application/json", "Cache-Control": "no-store, private", "X-Inrcy-Gateway-Timestamp": timestamp, "X-Inrcy-Gateway-Signature": signature } });
}
export function nativeGatewayLease(payload: Record<string, unknown>): NativeGatewayLease {
  const lease = payload.lease;
  if (!gatewayUuid(payload.slotId) || !gatewayObject(lease) || !gatewayUuid(lease.leaseId) || !Number.isSafeInteger(lease.epoch) || Number(lease.epoch) < 1 || !Number.isSafeInteger(lease.jobVersion) || Number(lease.jobVersion) < 1 || typeof lease.expiresAt !== "string" || !Number.isFinite(Date.parse(lease.expiresAt))) throw new NativeGatewayError("SITE_SQL_LEASE_CONFLICT", 409);
  gatewayExact(lease, ["leaseId", "epoch", "jobVersion", "expiresAt"]);
  return { slotId: payload.slotId, lease: { leaseId: lease.leaseId, epoch: Number(lease.epoch), jobVersion: Number(lease.jobVersion), expiresAt: lease.expiresAt } };
}
