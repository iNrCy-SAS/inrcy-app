import "server-only";
import { isCommonPoolStockPolicy } from "./commonPoolStockPolicy";
import { createHash, randomUUID } from "node:crypto";
import { siteAdminDatabase as supabaseAdmin } from "./siteAdminDatabase";
import { refillCommonPoolFleet } from "./commonPoolRefillEngine";
import { createCommonPoolRefillStore, parseCommonPoolJob, type CommonPoolRpcClient } from "./commonPoolRefillStore";
import { createCommonPoolNativeTransport, commonPoolTransportConfiguration } from "./commonPoolNativeTransport";
import { createCommonPoolNativeDriver } from "./commonPoolNativeDriver";
import { readConfiguredCommonPoolRuntimeMetrics } from "./commonPoolRuntimeMetrics";
import { requireSiteCreationRecoveryAccess } from "./creationAccess";
import { isSiteAdminPilotIdentityAllowed } from "./adminPilotAccess";

const uuid = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(value);
/** Private cron entry. Each verified authority has an explicitly bound native endpoint. */
export type AdminPoolRunScope = { accountId: string; actorId: string; demandId?: string };
export async function runConfiguredCommonPoolRefill(signal: AbortSignal, options?: { adminScope: AdminPoolRunScope }) {
  if (options) return runConfiguredAdminPoolRefill(signal, options.adminScope);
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

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
async function adminPoolRpc(name: string, args: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
  const result = await supabaseAdmin.rpc(name, args).abortSignal(AbortSignal.any([signal, AbortSignal.timeout(20_000)]));
  if (result.error) {
    if (result.error.code === "42501") throw Error("SITE_ACCESS_DENIED");
    throw Error(/^SITE_SQL_[A-Z_]{3,80}$/u.test(result.error.message ?? "") ? result.error.message : "SITE_SQL_STORAGE_UNAVAILABLE");
  }
  return result.data;
}

type AdminQueuePlan = { accountId: string; actorId: string; demandId: string; authorityId: string; slotId: string | null; status: string };
/** Server-bound hostings and durable demand queue with configured worker limits.
 * Uses the existing fleet probe/worker engine, never its global stock ensure. */
async function runConfiguredAdminPoolRefill(signal: AbortSignal, scope: AdminPoolRunScope) {
  if (![scope.accountId, scope.actorId, ...(scope.demandId ? [scope.demandId] : [])].every(uuid)) throw Error("SITE_SQL_INVALID_REQUEST");
  const assertCaller = async () => {
    signal.throwIfAborted();
    const current = await requireSiteCreationRecoveryAccess(scope.accountId, scope.actorId);
    if (!current.canManageInfrastructure || !await isSiteAdminPilotIdentityAllowed(scope.accountId, scope.actorId)) throw Error("SITE_ACCESS_DENIED");
  };
  const assertJob = async (plan: AdminQueuePlan) => {
    await assertCaller();
    const current = await requireSiteCreationRecoveryAccess(plan.accountId, plan.actorId);
    if (current.accountId !== plan.accountId || current.actorId !== plan.actorId) throw Error("SITE_ACCESS_DENIED");
  };
  await assertCaller();
  const transport = createCommonPoolNativeTransport(commonPoolTransportConfiguration());
  if (!transport.configured()) return { status: "configuration_required" as const, workers: [] };
  const configured = await supabaseAdmin.from("site_sql_authorities").select("id,max_parallel").eq("state", "verified").order("id").limit(33)
    .abortSignal(AbortSignal.any([signal, AbortSignal.timeout(15_000)]));
  if (configured.error || !Array.isArray(configured.data) || configured.data.length > 32 || !configured.data.every(row => uuid(row.id))) throw Error("SITE_SQL_AUTHORITY_REQUIRED");
  const authorityIds = configured.data.map(row => String(row.id)).filter(id => transport.configured(id));
  if (!authorityIds.length || authorityIds.length > 2) return { status: "configuration_required" as const, workers: [] };
  const workerLimits: Record<string, number> = {};
  for (const row of configured.data) if (authorityIds.includes(String(row.id))) {
    if (!Number.isSafeInteger(row.max_parallel) || row.max_parallel < 1 || row.max_parallel > 16) throw Error("SITE_SQL_INVALID_RESPONSE");
    workerLimits[String(row.id)] = row.max_parallel;
  }
  const store = createCommonPoolRefillStore(supabaseAdmin as unknown as CommonPoolRpcClient);
  const baseDriver = createCommonPoolNativeDriver({ transport, store, readRuntime: readConfiguredCommonPoolRuntimeMetrics, async readAuthority(id) {
    if (!authorityIds.includes(id)) throw Error("SITE_SQL_AUTHORITY_REQUIRED");
    const result = await supabaseAdmin.from("site_sql_authorities").select("id,version,identity_fingerprint,state,tls_verified,hosting_key,resource_key").eq("id", id)
      .abortSignal(AbortSignal.any([signal, AbortSignal.timeout(15_000)])).maybeSingle();
    const row = result.data;
    if (result.error || !row || row.id !== id || row.state !== "verified" || row.tls_verified !== true || !Number.isSafeInteger(row.version)
      || !/^[a-f0-9]{64}$/u.test(row.identity_fingerprint) || typeof row.hosting_key !== "string" || !/^[a-z0-9.-]+$/u.test(row.hosting_key)
      || typeof row.resource_key !== "string" || !/^[a-z0-9][a-z0-9.-]{0,127}$/u.test(row.resource_key)) throw Error("SITE_SQL_AUTHORITY_REQUIRED");
    return { id: row.id, version: row.version, identityFingerprint: row.identity_fingerprint, hostingKey: row.hosting_key, resourceKey: row.resource_key };
  } });
  const plans = new Map<string, AdminQueuePlan>();
  let capacityRefused = false;
  const boundedStore = { ...store,
    ensure: async () => { await assertCaller(); }, // No stock calculation or provider mutation.
    async claim(authorityId: string, workerId: string) {
      await assertCaller();
      let value: unknown;
      for (let attempt=0;attempt<3;attempt++) {
        value = await adminPoolRpc("site_admin_pool_claim_next", { p_account_id: scope.accountId, p_actor_id: scope.actorId,
          p_authority_id: authorityId, p_worker_id: workerId }, signal);
        if (!object(value) || !["claimed","busy","ready","idle","waiting_capacity"].includes(String(value.status))) throw Error("SITE_SQL_INVALID_RESPONSE");
        if (value.status !== "busy") break;
      }
      if (!object(value)) throw Error("SITE_SQL_INVALID_RESPONSE");
      if (value.status === "waiting_capacity") capacityRefused = true;
      if (value.plan != null && (value.status === "claimed" || value.status === "ready")) {
        const plan = value.plan;
        if (!object(plan) || ![plan.accountId,plan.actorId,plan.demandId,plan.authorityId].every(uuid)
          || plan.authorityId !== authorityId || plan.slotId !== null && !uuid(plan.slotId)) throw Error("SITE_SQL_INVALID_RESPONSE");
        await assertJob(plan as unknown as AdminQueuePlan);
        plans.set(String(plan.slotId ?? plan.demandId),plan as unknown as AdminQueuePlan);
      }
      if (value.status !== "claimed") return null;
      const job = parseCommonPoolJob(value.job),plan=plans.get(job.slotId);
      if (!plan || job.authorityId !== authorityId || plan.slotId !== job.slotId) throw Error("SITE_SQL_INVALID_RESPONSE");
      return job;
    },
  };
  const jobAccess = async (job: { authorityId: string; slotId: string }) => {
    const plan = plans.get(job.slotId); if (!plan || plan.slotId !== job.slotId) throw Error("SITE_ACCESS_DENIED"); await assertJob(plan);
  };
  const driver = { ...baseDriver,
    async placement(...input: Parameters<typeof baseDriver.placement>) { await jobAccess(input[0]); return baseDriver.placement(...input); },
    async inspect(...input: Parameters<typeof baseDriver.inspect>) { await jobAccess(input[0]); return baseDriver.inspect(...input); },
    async prepare(...input: Parameters<typeof baseDriver.prepare>) { await jobAccess(input[0]); return baseDriver.prepare(...input); },
    async verify(...input: Parameters<typeof baseDriver.verify>) { await jobAccess(input[0]); return baseDriver.verify(...input); },
    async qualify(...input: Parameters<typeof baseDriver.qualify>) { await jobAccess(input[0]); return baseDriver.qualify(...input); },
  };
  const result = await refillCommonPoolFleet({ authorityIds, requestId: randomUUID(), signal, workerLimits }, { store: boundedStore, driver, newWorkerId: randomUUID });
  const uniquePlans = [...new Map([...plans.values()].map(plan => [plan.demandId, plan])).values()];
  const resumed = await Promise.all(uniquePlans.map(async plan => {
    await assertJob(plan);
    const value = await adminPoolRpc("site_admin_pool_resume", { p_account_id: plan.accountId, p_actor_id: plan.actorId, p_demand_id: plan.demandId }, signal);
    if (!object(value) || value.id !== plan.demandId || !["waiting", "reserved"].includes(String(value.status))) throw Error("SITE_SQL_INVALID_RESPONSE");
    return { id: plan.demandId, status: value.status };
  }));
  await assertCaller();
  const request = resumed.find(value => value.id === scope.demandId);
  if (request?.status !== "reserved" && capacityRefused && result.workers.every(worker => worker.status === "idle" || worker.status === "lease_lost")) return { status: "waiting_capacity" as const, workers: [] };
  return { status: request?.status === "reserved" ? "ready" as const : "pending" as const, workers: result.workers, ...(request ? { request } : {}) };
}
