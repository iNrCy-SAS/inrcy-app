import { authenticateNativeGateway, gatewayHex, NativeGatewayError, nativeGatewayPrincipals, nativeGatewaySignedResponse } from "@/lib/sites/nativeGatewayProtocol";
import { processNativeGateway } from "@/lib/sites/nativeGatewayService";
import { enforceRateLimit } from "@/lib/rateLimit";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
export async function POST(request: Request) {
  try {
    const timestamp = request.headers.get("X-Inrcy-Gateway-Timestamp") ?? "", nonce = request.headers.get("X-Inrcy-Gateway-Request") ?? "";
    if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json" || !/^[0-9]{10,12}$/u.test(timestamp) || Math.abs(Number(timestamp) - Math.floor(Date.now() / 1000)) > 30 || !/^[a-f0-9]{32}$/u.test(nonce) || !gatewayHex(request.headers.get("X-Inrcy-Gateway-Signature")) || Number(request.headers.get("content-length")) > 65536) throw new NativeGatewayError();
    const reader = request.body?.getReader(); if (!reader) throw new NativeGatewayError();
    const chunks: Uint8Array[] = []; let size = 0;
    try { for (;;) { const part = await reader.read(); if (part.done) break; size += part.value.byteLength; if (size > 65536) { void reader.cancel().catch(() => {}); throw new NativeGatewayError(); } chunks.push(part.value); } }
    finally { reader.releaseLock(); }
    const auth = authenticateNativeGateway(Buffer.concat(chunks).toString("utf8"), request.headers, nativeGatewayPrincipals());
    const limited = await enforceRateLimit({ name: "site_native_gateway", identifier: auth.principal.authorityId, limit: 600, window: "1 m", fallbackLimit: 120, failClosed: true });
    if (limited) return limited;
    const result = await processNativeGateway(auth.envelope, auth.principal, auth.requestHash, request.signal);
    return nativeGatewaySignedResponse(auth, result);
  } catch (error) {
    const known = error instanceof NativeGatewayError ? error : new NativeGatewayError("SITE_SQL_GATEWAY_UNAVAILABLE", 503);
    return Response.json({ ok: false, code: known.code }, { status: known.status, headers: { "Cache-Control": "no-store, private" } });
  }
}
