import "server-only";
import { COMMON_POOL_MINIMUM_FREE_READY, isCommonPoolStockPolicy, type CommonPoolStockPolicy } from "./commonPoolStockPolicy";
import { assertCommonSqlCredentialPolicy } from "./commonSqlCredentialPolicy";
import type {
  CommonPoolEnsureResult, CommonPoolObservation, CommonPoolHostingObservation, CommonPoolHealthObservation,
  CommonPoolHealthState, CommonPoolResumeResult, CommonPoolQuarantineInput, CommonPoolQuarantineResult,
  CommonPoolReservationReconciliation,
  CommonPoolDeferAssignmentInput, CommonPoolDeferAssignmentResult,
  CommonPoolRuntimeObservation,
} from "@/lib/sites/commonSqlPoolContracts";
import type { CommonPoolJob, CommonPoolWorkerStore, CommonPoolPlacement } from "./commonPoolRefillEngine";

type RpcResult = { data: unknown; error: { code?: string; message?: string } | null };
type RpcQuery = PromiseLike<RpcResult> & { abortSignal(signal: AbortSignal): PromiseLike<RpcResult> };
export type CommonPoolRpcClient = { rpc(name: string, args: Record<string,unknown>): RpcQuery };
const uuid = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(v);
const hex = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{64}$/u.test(v);
const object = (v: unknown): v is Record<string,unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const count = (v: unknown): v is number => Number.isSafeInteger(v) && Number(v) >= 0;
const date = (v: unknown): v is string => typeof v === "string" && Number.isFinite(Date.parse(v));
async function privateRpc(client: CommonPoolRpcClient, name: string, args: Record<string,unknown>): Promise<unknown> {
  let result:RpcResult;
  try {result=await client.rpc(name,args).abortSignal(AbortSignal.timeout(20000));}catch {throw Error("SITE_SQL_STORAGE_UNAVAILABLE");}
  if(result.error){const code=result.error.message;if(typeof code==="string"&&/^SITE_(?:SQL|POOL)_[A-Z_]{3,80}$/u.test(code))throw Error(code);throw Error("SITE_SQL_STORAGE_UNAVAILABLE");}
  return result.data;
}
export function parseCommonPoolJob(value: unknown): CommonPoolJob {
  if (!object(value) || ![value.slotId,value.authorityId,value.operationId,value.fence].every(uuid) || !hex(value.authorityFingerprint)
    || value.namespaceMode !== "database_per_site" || typeof value.schemaName !== "string" || !/^[A-Za-z0-9_]{1,64}$/u.test(value.schemaName)
    || typeof value.databaseUser !== "string" || !/^[A-Za-z0-9_]{1,64}$/u.test(value.databaseUser) || typeof value.prefix !== "string" || !/^[A-Za-z0-9_]{1,48}$/u.test(value.prefix)
    || value.poolId !== null && !uuid(value.poolId) || !["provision_blank","migrate_blank"].includes(String(value.kind))
    || !["provisioning","verifying","reconciling","ready","blocked"].includes(String(value.phase))
    || !Number.isSafeInteger(value.epoch) || Number(value.epoch) < 1 || !Number.isSafeInteger(value.version) || Number(value.version) < 1
    || value.leaseExpiresAt !== null && (typeof value.leaseExpiresAt !== "string" || !Number.isFinite(Date.parse(value.leaseExpiresAt)))
    || value.nativeProof !== null && !object(value.nativeProof)) throw Error("SITE_SQL_INVALID_RESPONSE");
  if (value.placement !== null) {
    const p=value.placement;if(!object(p)||typeof p.root!=="string"||!/^\/home\/[a-z0-9]+\/[A-Za-z0-9_/-]+$/u.test(p.root)||p.root.includes("..")||typeof p.hostingKey!=="string"||!/^[a-z0-9.-]+$/u.test(p.hostingKey)||!hex(p.proofHash)||!hex(p.resourceKey))throw Error("SITE_SQL_INVALID_RESPONSE");
    try {const u=new URL(String(p.technicalUrl));if(u.protocol!=="https:"||u.username||u.password||u.port||u.pathname!=="/"||u.search||u.hash||u.href!==p.technicalUrl)throw Error();}catch{throw Error("SITE_SQL_INVALID_RESPONSE");}
  }
  if (![1,2].includes(Number(value.sqlCredentialPolicyVersion)) || value.sqlNamespaceBindingHash !== null && !hex(value.sqlNamespaceBindingHash)) throw Error("SITE_SQL_INVALID_RESPONSE");
  assertCommonSqlCredentialPolicy(value as unknown as CommonPoolJob);
  return value as unknown as CommonPoolJob;
}
const lease = (job: CommonPoolJob) => ({p_slot_id:job.slotId,p_epoch:job.epoch,p_fence:job.fence,p_expected_version:job.version});
export function createCommonPoolRefillStore(client: CommonPoolRpcClient): CommonPoolWorkerStore & {
  recordObservation(input: { authorityId: string; expectedVersion: number; authorityFingerprint: string; managedBytes: number; serverBytes: number; tables: number; observedAt: string; proofHash: string; tlsVerified: true; hosting?: CommonPoolHostingObservation; runtime?: CommonPoolRuntimeObservation }): Promise<CommonPoolObservation>;
  recordHealth(input: {authorityId: string; healthState: CommonPoolHealthState; observedAt: string; proofHash: string}): Promise<CommonPoolHealthObservation>;
} {
  const rpc = (name: string,args: Record<string,unknown>) => privateRpc(client,name,args);
  return {
    async ensure(authorityId,requestId){const value=await rpc("site_sql_pool_ensure",{p_authority_id:authorityId,p_request_id:requestId});if(object(value)&&value.status==="deferred"){
      if(value.authorityId!==authorityId||value.requestId!==requestId||value.reason!=="control_plane_busy"||!Array.isArray(value.queuedSlotIds)||value.queuedSlotIds.length||["readyFree","inFlight","capacityFresh"].some(key=>key in value))throw Error("SITE_SQL_INVALID_RESPONSE");
      return value as unknown as CommonPoolEnsureResult;
    }if(!object(value)||value.authorityId!==authorityId||value.requestId!==requestId||![value.readyFree,value.inFlight,value.targetFreeSlots].every(v=>Number.isSafeInteger(v)&&Number(v)>=0)||value.minimumFreeReady!==undefined&&(!Number.isSafeInteger(value.minimumFreeReady)||Number(value.minimumFreeReady)<COMMON_POOL_MINIMUM_FREE_READY||Number(value.minimumFreeReady)>Number(value.targetFreeSlots))||!Array.isArray(value.queuedSlotIds)||!value.queuedSlotIds.every(uuid)||typeof value.capacityFresh!=="boolean"||typeof value.capacityBlocked!=="boolean")throw Error("SITE_SQL_INVALID_RESPONSE");return value as unknown as CommonPoolEnsureResult;},
    async claim(authorityId,workerId){const value=await rpc("site_sql_pool_claim",{p_authority_id:authorityId,p_worker_id:workerId});if(value===null)return null;const job=parseCommonPoolJob(value);if(job.authorityId!==authorityId)throw Error("SITE_SQL_INVALID_RESPONSE");return job;},
    async renew(job){return parseCommonPoolJob(await rpc("site_sql_pool_renew",lease(job)));},
    async bindPlacement(job,placement:CommonPoolPlacement){return parseCommonPoolJob(await rpc("site_sql_pool_bind_placement",{...lease(job),p_placement:placement}));},
    async transition(job,phase,proof){return parseCommonPoolJob(await rpc("site_sql_pool_transition",{...lease(job),p_next:phase,p_proof:proof}));},
    async defer(job,notBefore,reason){
      if(!date(notBefore)||!["SSL_WAIT","SSL_ATTENTION"].includes(reason))throw Error("SITE_SQL_INVALID_REQUEST");
      const value=await rpc("site_ssl_defer_slot",{...lease(job),p_not_before:notBefore,p_reason:reason});
      if(!object(value)||value.slotId!==job.slotId||value.phase!=="reconciling"||!Number.isSafeInteger(value.version)||Number(value.version)<=job.version||!date(value.notBefore)||Date.parse(value.notBefore)<Date.parse(notBefore))throw Error("SITE_SQL_INVALID_RESPONSE");
    },
    async publishReady(job,revision){return parseCommonPoolJob(await rpc("site_sql_pool_publish_ready",{...lease(job),p_qualification_revision:revision}));},
    async recordObservation(input){
      const args:Record<string,unknown>={p_authority_id:input.authorityId,p_expected_version:input.expectedVersion,p_authority_fingerprint:input.authorityFingerprint,p_managed_bytes:input.managedBytes,p_server_bytes:input.serverBytes,p_tables:input.tables,p_observed_at:input.observedAt,p_proof_hash:input.proofHash,p_tls_verified:input.tlsVerified};
      if(input.hosting){const h=input.hosting;if(!/^[a-z0-9][a-z0-9.-]{2,253}$/u.test(h.hostingKey)||!count(h.observedBytes)||!count(h.observedSlots)||!date(h.observedAt)||!hex(h.proofHash)
        ||h.observedManagedBytes!==undefined&&(!count(h.observedManagedBytes)||h.observedManagedBytes>h.observedBytes)
        ||h.observedManagedSlots!==undefined&&(!count(h.observedManagedSlots)||h.observedManagedSlots>h.observedSlots))throw Error("SITE_SQL_OBSERVATION_REJECTED");
        args.p_hosting={hostingKey:h.hostingKey,observedBytes:h.observedBytes,observedSlots:h.observedSlots,observedAt:h.observedAt,proofHash:h.proofHash,
          ...(h.observedManagedBytes===undefined?{}:{observedManagedBytes:h.observedManagedBytes}),...(h.observedManagedSlots===undefined?{}:{observedManagedSlots:h.observedManagedSlots})};}
      if(input.runtime){const r=input.runtime;if(!input.hosting||![r.memoryUsedBytes,r.memoryLimitBytes,r.connectionsUsed,r.connectionLimit].every(count)||r.memoryLimitBytes<1||r.connectionLimit<1||!date(r.observedAt)||!hex(r.proofHash))throw Error("SITE_SQL_OBSERVATION_REJECTED");
        args.p_runtime={memoryUsedBytes:r.memoryUsedBytes,memoryLimitBytes:r.memoryLimitBytes,connectionsUsed:r.connectionsUsed,connectionLimit:r.connectionLimit,observedAt:r.observedAt,proofHash:r.proofHash};}
      const value=await rpc(input.hosting?"site_sql_pool_record_capacity":"site_sql_pool_record_observation",args);
      if(!object(value)||value.authorityId!==input.authorityId||!Number.isSafeInteger(value.version)||Number(value.version)<=input.expectedVersion||!date(value.observedAt))throw Error("SITE_SQL_INVALID_RESPONSE");return value as unknown as CommonPoolObservation;
    },
    async recordHealth(input){
      if(!uuid(input.authorityId)||!["unknown","healthy","degraded","unavailable"].includes(input.healthState)||!date(input.observedAt)||!hex(input.proofHash))throw Error("SITE_SQL_OBSERVATION_REJECTED");
      const value=await rpc("site_sql_pool_record_health",{p_authority_id:input.authorityId,p_health_state:input.healthState,p_observed_at:input.observedAt,p_proof_hash:input.proofHash});
      if(!object(value)||value.authorityId!==input.authorityId||value.healthState!==input.healthState||!Number.isSafeInteger(value.version)||Number(value.version)<1||!date(value.observedAt))throw Error("SITE_SQL_INVALID_RESPONSE");return value as unknown as CommonPoolHealthObservation;
    }
  };
}

/** Durable recovery is a private server operation; unknown native outcomes never release a candidate. */
export function createCommonPoolRecoveryStore(client: CommonPoolRpcClient) {
  const rpc = (name: string,args: Record<string,unknown>) => privateRpc(client,name,args);
  return {
    async resumeWaiting(limit=20): Promise<CommonPoolResumeResult> {
      if(!Number.isSafeInteger(limit)||limit<1||limit>100)throw Error("SITE_SQL_INVALID_REQUEST");
      const value=await rpc("site_sql_pool_resume_waiting",{p_limit:limit});
      if(!object(value)||![value.processed,value.reserved,value.waiting].every(count)||Number(value.reserved)>Number(value.processed))throw Error("SITE_SQL_INVALID_RESPONSE");return value as unknown as CommonPoolResumeResult;
    },
    async quarantineAssignment(input: CommonPoolQuarantineInput): Promise<CommonPoolQuarantineResult> {
      if(![input.assignmentId,input.accountId,input.actorId,input.fence].every(uuid)||!Number.isSafeInteger(input.expectedPoolVersion)||input.expectedPoolVersion<1
        ||!Number.isSafeInteger(input.qualificationRevision)||input.qualificationRevision<1||!/^[A-Z_]{3,80}$/u.test(input.reason)||!hex(input.evidenceHash)||input.outcome!=="known_invalid")throw Error("SITE_SQL_RECONCILIATION_REQUIRED");
      const value=await rpc("site_sql_pool_quarantine_assignment",{p_assignment_id:input.assignmentId,p_account_id:input.accountId,p_actor_id:input.actorId,p_fence:input.fence,p_expected_pool_version:input.expectedPoolVersion,p_qualification_revision:input.qualificationRevision,p_reason:input.reason,p_evidence_hash:input.evidenceHash,p_outcome:input.outcome});
      if(!object(value)||!uuid(value.demandId)||!uuid(value.quarantinedPoolId)||!["waiting","reserved"].includes(String(value.status))
        ||value.replacementAssignmentId!==null&&!uuid(value.replacementAssignmentId)||value.status==="waiting"&&value.replacementAssignmentId!==null
        ||value.status==="reserved"&&!uuid(value.replacementAssignmentId))throw Error("SITE_SQL_INVALID_RESPONSE");return value as unknown as CommonPoolQuarantineResult;
    },
    async deferAssignment(input: CommonPoolDeferAssignmentInput): Promise<CommonPoolDeferAssignmentResult> {
      if(![input.assignmentId,input.accountId,input.actorId,input.fence].every(uuid)||!Number.isSafeInteger(input.expectedPoolVersion)||input.expectedPoolVersion<1
        ||!Number.isSafeInteger(input.qualificationRevision)||input.qualificationRevision<1||!hex(input.evidenceHash)
        ||input.reason!=="precommit_inspection_unavailable"||input.outcome!=="precommit_not_attempted")throw Error("SITE_SQL_RECONCILIATION_REQUIRED");
      const value=await rpc("site_sql_pool_defer_assignment",{p_assignment_id:input.assignmentId,p_account_id:input.accountId,p_actor_id:input.actorId,p_fence:input.fence,p_expected_pool_version:input.expectedPoolVersion,p_qualification_revision:input.qualificationRevision,p_reason:input.reason,p_evidence_hash:input.evidenceHash,p_outcome:input.outcome});
      if(!object(value)||!uuid(value.demandId)||!uuid(value.deferredPoolId)||!date(value.unavailableUntil)||!["waiting","reserved"].includes(String(value.status))
        ||value.status==="waiting"&&value.replacementAssignmentId!==null||value.status==="reserved"&&!uuid(value.replacementAssignmentId))throw Error("SITE_SQL_INVALID_RESPONSE");return value as unknown as CommonPoolDeferAssignmentResult;
    },
    async reconcileReservation(input:{assignmentId:string;accountId:string;actorId:string;fence:string}): Promise<CommonPoolReservationReconciliation> {
      if(![input.assignmentId,input.accountId,input.actorId,input.fence].every(uuid))throw Error("SITE_SQL_INVALID_REQUEST");
      const value=await rpc("site_sql_pool_reconcile_reservation",{p_assignment_id:input.assignmentId,p_account_id:input.accountId,p_actor_id:input.actorId,p_fence:input.fence});
      if(!object(value)||value.assignmentId!==input.assignmentId||!["reserved","assigned"].includes(String(value.status))||!date(value.leaseExpiresAt)
        ||!Number.isSafeInteger(value.poolVersion)||Number(value.poolVersion)<1||value.status==="assigned"&&!uuid(value.connectionId)||value.status==="reserved"&&value.connectionId!==null)throw Error("SITE_SQL_INVALID_RESPONSE");return value as unknown as CommonPoolReservationReconciliation;
    },
    async setPolicy(input:{expectedVersion:number;targetFreeSlots:number;minimumFreeReady?:number;globalMaxParallel:number}):Promise<CommonPoolStockPolicy & {version:number}> {
      const policy = {targetFreeSlots:input.targetFreeSlots,minimumFreeReady:input.minimumFreeReady ?? COMMON_POOL_MINIMUM_FREE_READY,globalMaxParallel:input.globalMaxParallel};
      if(!Number.isSafeInteger(input.expectedVersion)||input.expectedVersion<1||!isCommonPoolStockPolicy(policy))throw Error("SITE_SQL_INVALID_REQUEST");
      const value=await rpc("site_sql_pool_set_policy",{p_expected_version:input.expectedVersion,p_target_free_slots:policy.targetFreeSlots,p_minimum_free_ready:policy.minimumFreeReady,p_global_max_parallel:policy.globalMaxParallel});
      if(!object(value)||!Number.isSafeInteger(value.version)||Number(value.version)<=input.expectedVersion||!isCommonPoolStockPolicy(value)||value.targetFreeSlots!==policy.targetFreeSlots||value.minimumFreeReady!==policy.minimumFreeReady||value.globalMaxParallel!==policy.globalMaxParallel)throw Error("SITE_SQL_INVALID_RESPONSE");
      return value as CommonPoolStockPolicy & {version:number};
    }
  };
}
