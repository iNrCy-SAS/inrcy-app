import { authenticateNativeGateway, gatewayHex, NativeGatewayError, NATIVE_GATEWAY_OPERATIONS, nativeGatewayPrincipals, nativeGatewaySignedResponse } from "@/lib/sites/nativeGatewayProtocol";
import { processNativeGateway } from "@/lib/sites/nativeGatewayService";
import { enforceRateLimit } from "@/lib/rateLimit";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
type GatewayLogScope = { authorityId: string; operation: string | null; action: string | null };
const LOG_ACTIONS = new Set(["identity", "databases", "database", "user", "grants", "grant", "task", "hosting", "capabilities", "attachment", "ssl", "webtask", "dnslistA", "dnsrecord", "quotaRefreshTasks", "quotaRefresh", "createDB", "createUser", "controlGrant", "runtimeGrant", "dnsA", "refreshZone", "attach", "sslcreate", "regenerate"]);
function warnGatewayFailure(scope: GatewayLogScope, code: string, status: number) {
  const safeCode = code === "RATE_LIMITED" || /^SITE_SQL_[A-Z_]{3,72}$/u.test(code) && !/[\r\n]/u.test(code) ? code : "SITE_SQL_GATEWAY_UNAVAILABLE";
  // Only authenticated fixed metadata. Never log the request, payload, headers,
  // error object/message, provider response, credentials or URLs.
  try { console.warn("site_native_gateway_failure", { code: safeCode, status: Number.isInteger(status) && status >= 100 && status <= 599 ? status : 503, operation: scope.operation, action: scope.action, authorityId: scope.authorityId }); } catch { /* Diagnostics cannot change the gateway response. */ }
}
export async function POST(request: Request) {
  let logScope: GatewayLogScope | null = null;
  try {
    const timestamp = request.headers.get("X-Inrcy-Gateway-Timestamp") ?? "", nonce = request.headers.get("X-Inrcy-Gateway-Request") ?? "";
    if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json" || !/^[0-9]{10,12}$/u.test(timestamp) || Math.abs(Number(timestamp) - Math.floor(Date.now() / 1000)) > 30 || !/^[a-f0-9]{32}$/u.test(nonce) || !gatewayHex(request.headers.get("X-Inrcy-Gateway-Signature")) || Number(request.headers.get("content-length")) > 65536) throw new NativeGatewayError();
    const reader = request.body?.getReader(); if (!reader) throw new NativeGatewayError();
    const chunks: Uint8Array[] = []; let size = 0;
    try { for (;;) { const part = await reader.read(); if (part.done) break; size += part.value.byteLength; if (size > 65536) { void reader.cancel().catch(() => {}); throw new NativeGatewayError(); } chunks.push(part.value); } }
    finally { reader.releaseLock(); }
    const auth = authenticateNativeGateway(Buffer.concat(chunks).toString("utf8"), request.headers, nativeGatewayPrincipals());
    const operation = NATIVE_GATEWAY_OPERATIONS.includes(auth.envelope.operation) ? auth.envelope.operation : null;
    const action = auth.envelope.payload.action;
    logScope = { authorityId: auth.principal.authorityId, operation, action: operation === "ovh" && typeof action === "string" && LOG_ACTIONS.has(action) ? action : null };
    const limited = await enforceRateLimit({ name: "site_native_gateway", identifier: auth.principal.authorityId, limit: 600, window: "1 m", fallbackLimit: 120, failClosed: true });
    if (limited) { warnGatewayFailure(logScope, "RATE_LIMITED", limited.status); return limited; }
    const result = await processNativeGateway(auth.envelope, auth.principal, auth.requestHash, request.signal);
    return nativeGatewaySignedResponse(auth, result);
  } catch (error) {
    const known = error instanceof NativeGatewayError ? error : new NativeGatewayError("SITE_SQL_GATEWAY_UNAVAILABLE", 503);
    if (logScope) warnGatewayFailure(logScope, known.code, known.status);
    return Response.json({ ok: false, code: known.code }, { status: known.status, headers: { "Cache-Control": "no-store, private" } });
  }
}
