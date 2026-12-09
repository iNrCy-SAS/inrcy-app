import "server-only";
import { isCommonPoolStockPolicy } from "./commonPoolStockPolicy";
import { createHash, randomUUID } from "node:crypto";
import { siteAdminDatabase as supabaseAdmin } from "./siteAdminDatabase";
import { refillCommonPoolFleet } from "./commonPoolRefillEngine";
import { createCommonPoolRefillStore, type CommonPoolRpcClient } from "./commonPoolRefillStore";
import { createCommonPoolNativeTransport, commonPoolTransportConfiguration } from "./commonPoolNativeTransport";
import { createCommonPoolNativeDriver } from "./commonPoolNativeDriver";
import { readConfiguredCommonPoolRuntimeMetrics } from "./commonPoolRuntimeMetrics";

const uuid = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(value);
/** Private cron entry. Each verified authority has an explicitly bound native endpoint. */
export async function runConfiguredCommonPoolRefill(signal: AbortSignal) {
  const transport = createCommonPoolNativeTransport(commonPoolTransportConfiguration());
  if (!transport.configured()) return {status:"configuration_required" as const,workers:[],authorities:[]};
  signal.throwIfAborted();
  // Missing/stale installation metadata cannot authorize a native provisioning run.
  const policy = await supabaseAdmin.from("site_sql_pool_policy").select("target_free_slots,minimum_free_ready,global_max_parallel").eq("id",1).abortSignal(AbortSignal.any([signal,AbortSignal.timeout(15000)])).maybeSingle();
  if (policy.error || !isCommonPoolStockPolicy({targetFreeSlots:policy.data?.target_free_slots,minimumFreeReady:policy.data?.minimum_free_ready,globalMaxParallel:policy.data?.global_max_parallel})) return {status:"configuration_required" as const,workers:[],authorities:[]};
  const authorities = await supabaseAdmin.from("site_sql_authorities").select("id").eq("state","verified").order("id").abortSignal(AbortSignal.any([signal,AbortSignal.timeout(15000)]));
  if (authorities.error || !Array.isArray(authorities.data) || !authorities.data.length || !authorities.data.every(row => uuid(row.id))) throw Error("SITE_SQL_AUTHORITY_REQUIRED");
  const store = createCommonPoolRefillStore(supabaseAdmin as unknown as CommonPoolRpcClient);
  const driver = createCommonPoolNativeDriver({transport,store,readRuntime:readConfiguredCommonPoolRuntimeMetrics,async readAuthority(id) {
    const result = await supabaseAdmin.from("site_sql_authorities").select("id,version,identity_fingerprint,state,tls_verified,hosting_key,resource_key").eq("id",id).abortSignal(AbortSignal.any([signal,AbortSignal.timeout(15000)])).maybeSingle();
    const row = result.data;
    if (result.error || !row || row.id !== id || row.state !== "verified" || row.tls_verified !== true || !Number.isSafeInteger(row.version) || !/^[a-f0-9]{64}$/u.test(row.identity_fingerprint) || typeof row.hosting_key !== "string" || !/^[a-z0-9.-]+$/u.test(row.hosting_key) || typeof row.resource_key !== "string" || !/^[a-z0-9][a-z0-9.-]{0,127}$/u.test(row.resource_key)) throw Error("SITE_SQL_AUTHORITY_REQUIRED");
    return {id:row.id,version:row.version,identityFingerprint:row.identity_fingerprint,hostingKey:row.hosting_key,resourceKey:row.resource_key};
  }});
  return refillCommonPoolFleet({authorityIds:authorities.data.map(row => String(row.id)),requestId:randomUUID(),signal},{store,driver,newWorkerId:randomUUID,async recordUnavailable(authorityId) {
    const observedAt = new Date().toISOString();
    const proofHash = createHash("sha256").update(JSON.stringify({version:1,purpose:"native_authority_unavailable",authorityId,observedAt})).digest("hex");
    await store.recordHealth({authorityId,healthState:"unavailable",observedAt,proofHash});
  }});
}
