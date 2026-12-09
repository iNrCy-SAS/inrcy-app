import "server-only";
import { siteAdminDatabase as supabaseAdmin } from "./siteAdminDatabase";
import { inspectTechnicalTls, technicalTlsReady, type TechnicalTlsObservation } from "./sslCertificates";
import { gatewayObject, gatewayUuid, NativeGatewayError } from "./nativeGatewayProtocol";

export async function persistTechnicalTls(observation: TechnicalTlsObservation, signal?: AbortSignal) {
  const { data, error } = await supabaseAdmin.rpc("site_ssl_record_certificate", { p_pool_id: observation.poolId, p_technical_url: observation.technicalUrl,
    p_observed_at: observation.observedAt, p_valid_until: observation.validUntil, p_tls_verified: observation.tlsVerified,
    p_certificate_sha256: observation.certificateSha256, p_proof_hash: observation.proofHash }).abortSignal(signal ? AbortSignal.any([signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000));
  if (error || !gatewayObject(data) || data.poolId !== observation.poolId) throw new NativeGatewayError("SITE_SQL_SSL_OBSERVATION_UNAVAILABLE", 503);
  return data;
}
async function bounded<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  let remove = () => {};
  try { return await Promise.race([work, new Promise<never>((_, reject) => {
    const abort = () => reject(Error("SITE_SQL_SSL_MONITOR_DEADLINE"));
    signal.addEventListener("abort", abort, { once: true }); remove = () => signal.removeEventListener("abort", abort); if (signal.aborted) abort();
  })]); } finally { remove(); }
}
/** Registry-bound TLS-only evidence is persisted before a pool can be qualified/allocated. */
export async function observeQualificationCertificate(poolId: string, technicalUrl: string, signal: AbortSignal) {
  const observation = await inspectTechnicalTls(poolId, technicalUrl, signal);
  await persistTechnicalTls(observation);
  if (!technicalTlsReady(observation)) throw new NativeGatewayError("SITE_SQL_SSL_NOT_ELIGIBLE", 409);
}
/** Bounded cron pass, not one SSL worker per reserve. No HTTP body/customer data. */
export async function refreshTechnicalTlsInventory(options: { signal?: AbortSignal; limit?: number } = {}, dependencies = {
  readDue: async (limit: number, signal?: AbortSignal) => {
    const { data, error } = await supabaseAdmin.rpc("site_ssl_certificate_due", { p_limit: limit }).abortSignal(signal ? AbortSignal.any([signal, AbortSignal.timeout(5000)]) : AbortSignal.timeout(5000));
    if (error || !Array.isArray(data) || data.length > limit) throw Error("SITE_SQL_SSL_INVENTORY_UNAVAILABLE");
    return data as unknown[];
  }, inspect: inspectTechnicalTls, persist: persistTechnicalTls,
}) {
  const limit = options.limit ?? 20;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 20) throw Error("SITE_SQL_SSL_INVALID_LIMIT");
  const deadline = AbortSignal.timeout(10000), signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
  signal.throwIfAborted();
  const due = await bounded(dependencies.readDue(limit, signal), signal);
  if (due.some(row => !gatewayObject(row) || !gatewayUuid(row.poolId) || typeof row.technicalUrl !== "string")) throw Error("SITE_SQL_SSL_INVALID_RESPONSE");
  let cursor = 0, persisted = 0, failed = 0;
  const worker = async () => { while (!signal.aborted) {
    const index = cursor++; if (index >= due.length) return;
    const row = due[index] as { poolId: string; technicalUrl: string };
    try { const observation = await bounded(dependencies.inspect(row.poolId, row.technicalUrl, signal), signal); signal.throwIfAborted(); await bounded(dependencies.persist(observation, signal), signal); persisted++; }
    catch { failed++; }
  } };
  await Promise.all([worker(), worker()]);
  return { status: failed || signal.aborted ? "degraded" as const : "completed" as const, inspected: persisted + failed, persisted, failed };
}
