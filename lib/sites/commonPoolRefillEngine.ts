import "server-only";
import { isCommonPoolPublisherEvidence } from "./commonPoolPublisherEvidence";
import { assertCommonSqlCredentialPolicy } from "./commonSqlCredentialPolicy";
import { createHash } from "node:crypto";
import type { CommonPoolSlot, CommonPoolPlacement as PlacementContract, CommonPoolNativeProof as NativeProofContract } from "@/lib/sites/commonSqlPoolContracts";

export type CommonPoolPlacement = PlacementContract;
export type CommonPoolJob = CommonPoolSlot & { fence: string };
export type CommonPoolNativeProof = NativeProofContract & { installationHash: string };
export type CommonPoolNativeObservation = {
  status: "absent" | "resumable" | "preparing" | "verified" | "conflict";
  installationHash: string; nativeRevision: number; proofHash: string; proof?: CommonPoolNativeProof;
  retryNotBefore?: string; deferReason?: "SSL_WAIT" | "SSL_ATTENTION";
};
export type CommonPoolWorkerStore = {
  ensure(authorityId: string, requestId: string): Promise<unknown>;
  claim(authorityId: string, workerId: string): Promise<CommonPoolJob | null>;
  renew(job: CommonPoolJob): Promise<CommonPoolJob>;
  bindPlacement(job: CommonPoolJob, placement: CommonPoolPlacement): Promise<CommonPoolJob>;
  transition(job: CommonPoolJob, phase: "provisioning" | "verifying" | "reconciling" | "blocked", proof: Record<string, unknown>): Promise<CommonPoolJob>;
  publishReady(job: CommonPoolJob, qualificationRevision: number): Promise<CommonPoolJob>;
  defer(job: CommonPoolJob, notBefore: string, reason: "SSL_WAIT" | "SSL_ATTENTION"): Promise<void>;
};
export type CommonPoolWorkerDriver = {
  configured(): boolean;
  refreshCapacity(authorityId: string, signal: AbortSignal): Promise<void>;
  placement(job: CommonPoolJob, signal: AbortSignal): Promise<CommonPoolPlacement>;
  inspect(job: CommonPoolJob, signal: AbortSignal): Promise<CommonPoolNativeObservation>;
  prepare(job: CommonPoolJob, nativeRevision: number, signal: AbortSignal): Promise<void>;
  verify(job: CommonPoolJob, signal: AbortSignal): Promise<CommonPoolNativeObservation>;
  qualify(job: CommonPoolJob, proof: CommonPoolNativeProof, signal: AbortSignal): Promise<number>;
};
export type CommonPoolWorkerResult = { status: "ready" | "pending" | "blocked" | "idle" | "lease_lost"; slotId?: string };
const isDeferred = (value: unknown) => !!value && typeof value === "object" && "status" in value && value.status === "deferred" && "reason" in value && value.reason === "control_plane_busy";
const hex = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);
const uuid = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(value);
const stable = (value: unknown): string => JSON.stringify(normalize(value));
function normalize(value: unknown): unknown { return Array.isArray(value) ? value.map(normalize) : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).sort(([a],[b]) => a<b?-1:a>b?1:0).map(([key,v]) => [key,normalize(v)])) : value; }
function scope(job: CommonPoolJob) { return { slotId: job.slotId, authorityId: job.authorityId, authorityFingerprint: job.authorityFingerprint, operationId: job.operationId, prefix: job.prefix, namespaceMode: job.namespaceMode, schemaName: job.schemaName, databaseUser: job.databaseUser, poolId: job.poolId, placement: job.placement, kind: job.kind, ...(job.sqlCredentialPolicyVersion === 2 ? {sqlCredentialPolicyVersion:2,sqlNamespaceBindingHash:job.sqlNamespaceBindingHash} : {}) }; }
export function commonPoolInstallationHash(job: CommonPoolJob): string { return createHash("sha256").update(stable(scope(job))).digest("hex"); }
function checkedJob(job: CommonPoolJob, now: number, terminal = false): CommonPoolJob {
  if (!job || ![job.slotId,job.authorityId,job.operationId,job.fence].every(uuid) || !hex(job.authorityFingerprint)
    || !/^[A-Za-z0-9_]{1,48}$/u.test(job.prefix) || job.namespaceMode !== "database_per_site" || !/^[A-Za-z0-9_]{1,64}$/u.test(job.schemaName) || !/^[A-Za-z0-9_]{1,64}$/u.test(job.databaseUser)
    || job.poolId !== null && !uuid(job.poolId)
    || !Number.isSafeInteger(job.epoch) || job.epoch < 1 || !Number.isSafeInteger(job.version) || job.version < 1
    || !Number.isFinite(Date.parse(job.leaseExpiresAt ?? "")) || Date.parse(job.leaseExpiresAt!) <= now
    || !["provisioning", "verifying", "reconciling", ...(terminal ? ["blocked"] : [])].includes(job.phase)) throw Error("SITE_SQL_LEASE_CONFLICT");
  assertCommonSqlCredentialPolicy(job); return job;
}
function sameLease(before: CommonPoolJob, after: CommonPoolJob, now: number, binding = false, terminal = false): CommonPoolJob {
  checkedJob(after,now,terminal);
  const expected = binding ? { ...scope(before), poolId: after.poolId, placement: after.placement, ...(after.sqlCredentialPolicyVersion === 2 ? {sqlNamespaceBindingHash:after.sqlNamespaceBindingHash} : {}) } : scope(before);
  if (stable(expected) !== stable(scope(after)) || after.epoch !== before.epoch || after.fence !== before.fence || after.version <= before.version
    || binding && (!after.poolId || !after.placement)) throw Error("SITE_SQL_LEASE_CONFLICT");
  return after;
}
function checkedObservation(job: CommonPoolJob, observation: CommonPoolNativeObservation): CommonPoolNativeObservation {
  if (observation?.retryNotBefore !== undefined && (typeof observation.retryNotBefore !== "string" || observation.retryNotBefore.length > 40 || !Number.isFinite(Date.parse(observation.retryNotBefore)) || !["SSL_WAIT", "SSL_ATTENTION"].includes(String(observation.deferReason)))) throw Error("SITE_SQL_NATIVE_PROOF_REQUIRED");
  if (!observation || !["absent","resumable","preparing","verified","conflict"].includes(observation.status) || !Number.isSafeInteger(observation.nativeRevision)
    || observation.nativeRevision < 0 || !hex(observation.proofHash) || observation.installationHash !== commonPoolInstallationHash(job)) throw Error("SITE_SQL_NATIVE_PROOF_REQUIRED");
  return observation;
}
function verifiedProof(job: CommonPoolJob, observation: CommonPoolNativeObservation): CommonPoolNativeProof {
  checkedObservation(job,observation); const p = observation.proof;
  if (observation.status !== "verified" || !p || p.installationHash !== observation.installationHash || p.proofHash !== observation.proofHash
    || p.authorityFingerprint !== job.authorityFingerprint || p.prefix !== job.prefix || p.operationId !== job.operationId
    || p.sqlCredentialPolicyVersion !== 2 || p.sqlNamespaceBindingHash !== job.sqlNamespaceBindingHash
    || p.schemaName !== job.schemaName || p.databaseUser !== job.databaseUser || p.databaseCredentialsScopedVerified !== true
    || ![p.editorIdentityHash,p.editorApplicationPasswordHash,p.sqlPrincipalIdentityHash,p.sqlPasswordHash].every(hex) || p.blankVerified !== true || p.namespaceVerified !== true
    || !isCommonPoolPublisherEvidence(p) || p.tlsVerified !== true || p.publisherV4Verified !== true || p.exclusiveCredentialsVerified !== true) throw Error("SITE_SQL_NATIVE_PROOF_REQUIRED");
  return p;
}

/** One already-budgeted namespace. Every network retry begins with a fresh inspection. */
export async function provisionCommonPoolJob(initial: CommonPoolJob, dependencies: { store: CommonPoolWorkerStore; driver: CommonPoolWorkerDriver; signal: AbortSignal; now?: () => number }): Promise<CommonPoolWorkerResult> {
  const {store,driver,signal} = dependencies, now = dependencies.now ?? Date.now; let job = checkedJob(initial,now());
  if (job.sqlCredentialPolicyVersion !== 2) return {status:"blocked",slotId:job.slotId};
  const renew = async () => { signal.throwIfAborted(); job = sameLease(job,await store.renew(job),now()); };
  const transition = async (phase: "provisioning" | "verifying" | "reconciling" | "blocked", proof: Record<string,unknown>) => { signal.throwIfAborted(); job = sameLease(job,await store.transition(job,phase,proof),now(),false,phase === "blocked"); };
  const pending = async (observation?: CommonPoolNativeObservation) => {
    if (observation?.retryNotBefore && Date.parse(observation.retryNotBefore) > now()) {
      await store.defer(job,observation.retryNotBefore,observation.deferReason!);
      return {status:"pending" as const,slotId:job.slotId}; // Lease released atomically; no further work with this fence.
    }
    if (job.phase !== "reconciling") await transition("reconciling", {operationId:job.operationId,reason:"native_inspection_required"}); return {status:"pending" as const,slotId:job.slotId};
  };
  try {
    if (!job.placement) { await renew(); const placement = await driver.placement(job,signal); signal.throwIfAborted(); const bound = await store.bindPlacement(job,placement); if (stable(bound.placement) !== stable(placement)) throw Error("SITE_SQL_CONFLICT"); job = sameLease(job,bound,now(),true); }
    if (!job.poolId || !job.placement) throw Error("SITE_SQL_PLACEMENT_REQUIRED");
    await renew(); let inspection = checkedObservation(job,await driver.inspect(job,signal)); signal.throwIfAborted();
    if (inspection.retryNotBefore && Date.parse(inspection.retryNotBefore)>now()) return await pending(inspection);
    if (inspection.status === "conflict") { await transition("blocked", {operationId:job.operationId,inspection:"conflict",proofHash:inspection.proofHash}); return {status:"blocked",slotId:job.slotId}; }
    if (inspection.status === "preparing") return await pending(inspection);
    if (inspection.status === "absent" || inspection.status === "resumable") {
      if (job.phase === "verifying") { await transition("blocked", {operationId:job.operationId,inspection:"absent_after_verification",proofHash:inspection.proofHash}); return {status:"blocked",slotId:job.slotId}; }
      if (job.phase === "reconciling") await transition("provisioning", {operationId:job.operationId,inspection:inspection.status,proofHash:inspection.proofHash,nativeRevision:inspection.nativeRevision,installationHash:inspection.installationHash});
      await renew();
      // The claimed/bound provisioning journal is durable before the native adapter's first DDL.
      try { await driver.prepare(job,inspection.nativeRevision,signal); } catch { return await pending(); }
    }
    await renew(); inspection = checkedObservation(job,await driver.verify(job,signal)); signal.throwIfAborted();
    if (inspection.status === "preparing" || inspection.status === "absent" || inspection.status === "resumable") return await pending(inspection);
    if (inspection.status === "conflict") { await transition("blocked", {operationId:job.operationId,inspection:"conflict",proofHash:inspection.proofHash}); return {status:"blocked",slotId:job.slotId}; }
    const proof = verifiedProof(job,inspection);
    if (job.phase !== "verifying") await transition("verifying",proof);
    await renew(); const qualificationRevision = await driver.qualify(job,proof,signal); signal.throwIfAborted();
    if (!Number.isSafeInteger(qualificationRevision) || qualificationRevision < 1) throw Error("SITE_SQL_NATIVE_PROOF_REQUIRED");
    const result = await store.publishReady(job,qualificationRevision);
    if (result.phase !== "ready" || stable(scope(result)) !== stable(scope(job)) || result.epoch !== job.epoch || result.fence !== job.fence || result.version <= job.version) throw Error("SITE_SQL_RECONCILIATION_REQUIRED");
    return {status:"ready",slotId:job.slotId};
  } catch (issue) {
    if (signal.aborted || issue instanceof Error && issue.message === "SITE_SQL_LEASE_CONFLICT") return {status:"lease_lost",slotId:job.slotId};
    if (issue instanceof Error && issue.message === "SITE_SQL_NATIVE_PROOF_REQUIRED") { try { await transition("blocked",{operationId:job.operationId,reason:"native_proof_rejected"}); return {status:"blocked",slotId:job.slotId}; } catch { return {status:"lease_lost",slotId:job.slotId}; } }
    try { return await pending(); } catch { return {status:"lease_lost",slotId:job.slotId}; }
  }
}

/** Configured bounded workers; PostgreSQL admits and fences every instance. */
export async function refillCommonPool(input: { authorityId: string; workerId: string; requestId: string; signal: AbortSignal; capacityRefreshed?: boolean; planned?: boolean; maxWorkers?: number }, dependencies: { store: CommonPoolWorkerStore; driver: CommonPoolWorkerDriver; now?: () => number }) {
  if (![input.authorityId,input.workerId,input.requestId].every(uuid)) throw Error("SITE_SQL_INVALID_REQUEST");
  const maximum = input.maxWorkers ?? 2;
  if (!Number.isSafeInteger(maximum) || maximum < 1 || maximum > 16) throw Error("SITE_SQL_INVALID_REQUEST");
  if (!dependencies.driver.configured()) return {status:"configuration_required" as const,workers:[]};
  input.signal.throwIfAborted();
  if (!input.capacityRefreshed) await dependencies.driver.refreshCapacity(input.authorityId,input.signal);
  input.signal.throwIfAborted();
  if (!input.planned && isDeferred(await dependencies.store.ensure(input.authorityId,input.requestId))) return {status:"deferred" as const,workers:[]};
  const secondKey = createHash("sha256").update("inrcy-common-pool-second-claim-v1|"+input.authorityId+"|"+input.workerId).digest().subarray(0,16);
  secondKey[6]=(secondKey[6]&15)|64;secondKey[8]=(secondKey[8]&63)|128;
  const secondHex=secondKey.toString("hex"),secondWorkerId=[secondHex.slice(0,8),secondHex.slice(8,12),secondHex.slice(12,16),secondHex.slice(16,20),secondHex.slice(20)].join("-");
  const work = async (workerId: string): Promise<CommonPoolWorkerResult> => { input.signal.throwIfAborted(); const claimed = await dependencies.store.claim(input.authorityId,workerId); if (!claimed) return {status:"idle"}; if (claimed.authorityId !== input.authorityId) throw Error("SITE_SQL_CONFLICT"); if(claimed.phase==="ready"||claimed.phase==="blocked")return{status:claimed.phase,slotId:claimed.slotId}; return provisionCommonPoolJob(claimed,{...dependencies,signal:input.signal}); };
  const workerIds = [input.workerId, secondWorkerId];
  for (let index = 2; index < maximum; index++) {
    const bytes = createHash("sha256").update(`inrcy-common-pool-claim-v2|${input.authorityId}|${input.workerId}|${index}`).digest().subarray(0,16);
    bytes[6]=(bytes[6]&15)|64; bytes[8]=(bytes[8]&63)|128;
    const hex=bytes.toString("hex"); workerIds.push([hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join("-"));
  }
  const outcomes = await Promise.allSettled(workerIds.slice(0,maximum).map(work));
  return {status:"processed" as const,workers:outcomes.map(outcome => outcome.status === "fulfilled" ? outcome.value : {status:"lease_lost" as const})};
}

export type CommonPoolAuthorityResult = { authorityId: string; status: "completed" | "unavailable" | "deferred"; workers: CommonPoolWorkerResult[] };

/** Probe every authority before planning; one failed dependency cannot hide a healthy alternative. */
export async function refillCommonPoolFleet(input: { authorityIds: string[]; requestId: string; signal: AbortSignal; workerLimits?: Record<string,number> }, dependencies: {
  store: CommonPoolWorkerStore; driver: CommonPoolWorkerDriver; newWorkerId: () => string; now?: () => number;
  recordUnavailable?: (authorityId: string) => Promise<void>;
}) {
  if (!uuid(input.requestId) || !input.authorityIds.length || !input.authorityIds.every(uuid) || new Set(input.authorityIds).size !== input.authorityIds.length) throw Error("SITE_SQL_AUTHORITY_REQUIRED");
  if (!dependencies.driver.configured()) return {status:"configuration_required" as const,workers:[] as CommonPoolWorkerResult[],authorities:[] as CommonPoolAuthorityResult[]};
  const authorities = input.authorityIds.map(authorityId => ({authorityId,status:"completed",workers:[]} as CommonPoolAuthorityResult));
  const unavailable = async (result: CommonPoolAuthorityResult, nativeObservationFailed = false) => {
    result.status = "unavailable";
    if (nativeObservationFailed && !input.signal.aborted) { try { await dependencies.recordUnavailable?.(result.authorityId); } catch { /* An alert-storage failure never hides the other authorities. */ } }
  };
  // Two outstanding provider requests at most, including when a third authority is added.
  const bounded = async (action: (authority: CommonPoolAuthorityResult) => Promise<void>) => {
    let cursor = 0;
    const worker = async () => { for (;;) { const current = cursor++; if (current >= authorities.length) return; input.signal.throwIfAborted(); await action(authorities[current]); } };
    await Promise.all([worker(),worker()]);
  };
  await bounded(async authority => {
    try { await dependencies.driver.refreshCapacity(authority.authorityId,input.signal); input.signal.throwIfAborted(); }
    catch (issue) {
      if (input.signal.aborted) throw issue;
      // A stale CAS or unavailable control database is not evidence that the hosting/WCD failed.
      const nativeFailed=issue instanceof Error&&/^SITE_SQL_(?:PROVIDER_[A-Z_]+|(?:RUNTIME_)?CAPACITY_UNAVAILABLE)$/u.test(issue.message);
      await unavailable(authority,nativeFailed);
    }
  });
  // Ensure is globally serialized by SQL. All observations are available to its placement policy.
  for (const authority of authorities) {
    if (authority.status !== "completed") continue;
    input.signal.throwIfAborted();
    try { if (isDeferred(await dependencies.store.ensure(authority.authorityId,input.requestId))) authority.status = "deferred"; }
    catch (issue) { if (input.signal.aborted) throw issue; await unavailable(authority); }
  }
  await bounded(async authority => {
    if (authority.status !== "completed") return;
    try {
      const result = await refillCommonPool({authorityId:authority.authorityId,workerId:dependencies.newWorkerId(),requestId:input.requestId,signal:input.signal,capacityRefreshed:true,planned:true,maxWorkers:input.workerLimits?.[authority.authorityId] ?? 1},dependencies);
      authority.workers = result.workers;
    } catch (issue) { if (input.signal.aborted) throw issue; await unavailable(authority); }
  });
  return {status:authorities.some(authority => authority.status === "unavailable") ? "degraded" as const : authorities.every(authority => authority.status === "deferred") ? "deferred" as const : "processed" as const,workers:authorities.flatMap(authority => authority.workers),authorities};
}
