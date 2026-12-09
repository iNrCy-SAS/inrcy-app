import "server-only";
import { createHash } from "node:crypto";
import { connect as connectTls, checkServerIdentity, type TLSSocket } from "node:tls";
import { resolveMailNetworkTarget } from "@/lib/mailNetworkTarget";
import { SSL_CERTIFICATE_MAX_AGE_MS, SSL_MINIMUM_READY_VALIDITY_MS, sslDate } from "./sslPolicy";

export type TechnicalTlsObservation = { poolId: string; technicalUrl: string; observedAt: string; validUntil: string | null; tlsVerified: boolean; certificateSha256: string | null; proofHash: string };
type Target = Awaited<ReturnType<typeof resolveMailNetworkTarget>>;
type Probe = { validUntil: string; certificateSha256: string };
const uuid = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(v);
export function technicalTlsScope(poolId: string, technicalUrl: string) {
  if (!uuid(poolId) || typeof technicalUrl !== "string" || technicalUrl.length > 2048) throw Error("SITE_SQL_SSL_SCOPE_REJECTED");
  let url: URL; try { url = new URL(technicalUrl); } catch { throw Error("SITE_SQL_SSL_SCOPE_REJECTED"); }
  // The caller must take this exact pair from the private registry. Legacy
  // technical URLs have their own domains; never infer they share inrcy.fr quota.
  if (url.protocol !== "https:" || url.port || url.username || url.password || url.search || url.hash || !url.hostname || /[\\\u0000-\u0020\u007f]/u.test(technicalUrl)) throw Error("SITE_SQL_SSL_SCOPE_REJECTED");
  return { poolId, technicalUrl, hostname: url.hostname };
}
/** TLS handshake only: no HTTP request, Authorization, WordPress bootstrap or customer page. */
async function probe(target: Target, hostname: string, signal: AbortSignal): Promise<Probe> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    let settled = false;
    const fail = () => { if (settled) return; settled = true; signal.removeEventListener("abort", fail); socket?.destroy(); reject(Error("SITE_SQL_TECHNICAL_TLS_UNAVAILABLE")); };
    const socket: TLSSocket = connectTls({ host: target.address, port: 443, servername: hostname, rejectUnauthorized: true, minVersion: "TLSv1.2", checkServerIdentity: (_name, certificate) => checkServerIdentity(hostname, certificate) });
    signal.addEventListener("abort", fail, { once: true });
    socket.once("error", fail);
    socket.once("close", () => { if (!settled) fail(); else signal.removeEventListener("abort", fail); });
    socket.once("secureConnect", () => {
      try {
        if (!socket.authorized) throw Error();
        const cert = socket.getPeerCertificate(), until = Date.parse(cert.valid_to);
        const fingerprint = String(cert.fingerprint256 ?? "").replaceAll(":", "").toLowerCase();
        if (!Number.isFinite(until) || !/^[a-f0-9]{64}$/u.test(fingerprint)) throw Error();
        settled = true; signal.removeEventListener("abort", fail); socket.end(); socket.destroy(); resolve({ validUntil: new Date(until).toISOString(), certificateSha256: fingerprint });
      } catch { fail(); }
    });
  });
}
async function bounded<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  let remove = () => {};
  try { return await Promise.race([work, new Promise<never>((_, reject) => { const abort = () => reject(Error("SITE_SQL_TECHNICAL_TLS_UNAVAILABLE")); signal.addEventListener("abort", abort, { once: true }); remove = () => signal.removeEventListener("abort", abort); if (signal.aborted) abort(); })]); }
  finally { remove(); }
}
export async function inspectTechnicalTls(poolId: string, technicalUrl: string, signal: AbortSignal, dependencies: {
  now?: () => number; resolve?: (hostname: string, port: number) => Promise<Target>; probe?: (target: Target, hostname: string, signal: AbortSignal) => Promise<Probe>;
} = {}): Promise<TechnicalTlsObservation> {
  const scope = technicalTlsScope(poolId, technicalUrl), timeout = AbortSignal.timeout(5000), deadline = AbortSignal.any([signal, timeout]);
  let verified: Probe | null = null;
  try {
    const target = await bounded((dependencies.resolve ?? resolveMailNetworkTarget)(scope.hostname, 443), deadline);
    deadline.throwIfAborted(); verified = await bounded((dependencies.probe ?? probe)(target, scope.hostname, deadline), deadline); deadline.throwIfAborted();
  } catch { signal.throwIfAborted(); }
  const value = { poolId, technicalUrl, observedAt: new Date((dependencies.now ?? Date.now)()).toISOString(), validUntil: verified?.validUntil ?? null, tlsVerified: !!verified, certificateSha256: verified?.certificateSha256 ?? null };
  return { ...value, proofHash: createHash("sha256").update(JSON.stringify({ version: 1, purpose: "technical-tls-handshake", ...value })).digest("hex") };
}
export function technicalTlsReady(observation: TechnicalTlsObservation, now = Date.now()) {
  return observation.tlsVerified && sslDate(observation.observedAt) && sslDate(observation.validUntil) && Date.parse(observation.observedAt) <= now + 5000 && now - Date.parse(observation.observedAt) <= SSL_CERTIFICATE_MAX_AGE_MS && Date.parse(observation.validUntil) - now >= SSL_MINIMUM_READY_VALIDITY_MS;
}
