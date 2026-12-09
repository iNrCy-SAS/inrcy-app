import "server-only";
import { assertCommonSqlCredentialPolicy } from "./commonSqlCredentialPolicy";
import type { CommonPoolWorkerDriver, CommonPoolJob, CommonPoolNativeObservation, CommonPoolPlacement } from "./commonPoolRefillEngine";
import { commonPoolInstallationHash } from "./commonPoolRefillEngine";
import type { createCommonPoolNativeTransport } from "./commonPoolNativeTransport";
import type { createCommonPoolRefillStore } from "./commonPoolRefillStore";
import type { CommonPoolRuntimeObservation } from "./commonSqlPoolContracts";
type Authority = { id: string; version: number; identityFingerprint: string; hostingKey: string; resourceKey?: string };
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
const hex=(v:unknown):v is string=>typeof v==="string"&&/^[a-f0-9]{64}$/u.test(v);
function policy(job:CommonPoolJob){assertCommonSqlCredentialPolicy(job);if(job.sqlCredentialPolicyVersion!==2)throw Error("SITE_SQL_CREDENTIAL_POLICY_REVIEW_REQUIRED");return{sqlCredentialPolicyVersion:2,sqlNamespaceBindingHash:job.sqlNamespaceBindingHash};}
function commandScope(job:CommonPoolJob){policy(job);if(!job.poolId||!job.placement)throw Error("SITE_SQL_PLACEMENT_REQUIRED");return{...policy(job),operationId:job.operationId,slotId:job.slotId,poolId:job.poolId,databaseAuthorityId:job.authorityId,authorityFingerprint:job.authorityFingerprint,namespaceMode:job.namespaceMode,schemaName:job.schemaName,sqlPrincipal:job.databaseUser,prefix:job.prefix,root:job.placement.root,technicalUrl:job.placement.technicalUrl,installationHash:commonPoolInstallationHash(job)};}
export function createCommonPoolNativeDriver(dependencies: {transport:ReturnType<typeof createCommonPoolNativeTransport>;store:ReturnType<typeof createCommonPoolRefillStore>;readAuthority(id:string):Promise<Authority>;readRuntime?(authority:Authority,native:Record<string,unknown>,signal:AbortSignal):Promise<CommonPoolRuntimeObservation> }):CommonPoolWorkerDriver {
 const {transport,store}=dependencies;
 const lease=(job:CommonPoolJob)=>({leaseId:job.fence,epoch:job.epoch,expiresAt:job.leaseExpiresAt,jobVersion:job.version});
 const native=async(operation:"inspect"|"verify",job:CommonPoolJob,signal:AbortSignal):Promise<CommonPoolNativeObservation>=>{const value=await transport.call(operation,{scope:commandScope(job),lease:lease(job)},signal);if(!object(value))throw Error("SITE_SQL_PROVIDER_INVALID_RESPONSE");return value as unknown as CommonPoolNativeObservation;};
 return{
  configured:transport.configured,
  async refreshCapacity(authorityId,signal){
   const a=await dependencies.readAuthority(authorityId);
   const value=await transport.call("capacity",{databaseAuthorityId:a.id,authorityFingerprint:a.identityFingerprint,hostingKey:a.hostingKey,policyVersion:a.version},signal);
   if(!object(value)||value.databaseAuthorityId!==a.id||value.authorityFingerprint!==a.identityFingerprint||value.tlsVerified!==true||!hex(value.proofHash)||!Number.isSafeInteger(value.managedBytes)||Number(value.managedBytes)<0||!Number.isSafeInteger(value.serverBytes)||Number(value.serverBytes)<Number(value.managedBytes)||!Number.isSafeInteger(value.tables)||Number(value.tables)<0||typeof value.observedAt!=="string")throw Error("SITE_SQL_CAPACITY_UNAVAILABLE");
   const hosting=value.hosting;
   if(!object(hosting)||hosting.hostingKey!==a.hostingKey||!Number.isSafeInteger(hosting.bytes)||Number(hosting.bytes)<0||!Number.isSafeInteger(hosting.slots)||Number(hosting.slots)<0||typeof hosting.observedAt!=="string"||!hex(hosting.proofHash)
    ||hosting.managedBytes!==undefined&&(!Number.isSafeInteger(hosting.managedBytes)||Number(hosting.managedBytes)<0||Number(hosting.managedBytes)>Number(hosting.bytes))
    ||hosting.managedSlots!==undefined&&(!Number.isSafeInteger(hosting.managedSlots)||Number(hosting.managedSlots)<0||Number(hosting.managedSlots)>Number(hosting.slots)))throw Error("SITE_SQL_CAPACITY_UNAVAILABLE");
   let runtime:unknown=value.runtime;
   if(dependencies.readRuntime){try{runtime=await dependencies.readRuntime(a,value,signal);}catch{signal.throwIfAborted();throw Error("SITE_SQL_RUNTIME_CAPACITY_UNAVAILABLE");}}
   if(runtime!==undefined&&(!object(runtime)||![runtime.memoryUsedBytes,runtime.memoryLimitBytes,runtime.connectionsUsed,runtime.connectionLimit].every(v=>Number.isSafeInteger(v)&&Number(v)>=0)||Number(runtime.memoryLimitBytes)<1||Number(runtime.connectionLimit)<1||typeof runtime.observedAt!=="string"||!Number.isFinite(Date.parse(runtime.observedAt))||!hex(runtime.proofHash)))throw Error("SITE_SQL_CAPACITY_UNAVAILABLE");
   await store.recordObservation({authorityId,expectedVersion:a.version,authorityFingerprint:a.identityFingerprint,managedBytes:Number(value.managedBytes),serverBytes:Number(value.serverBytes),tables:Number(value.tables),observedAt:value.observedAt,proofHash:value.proofHash,tlsVerified:true,hosting:{hostingKey:a.hostingKey,observedBytes:Number(hosting.bytes),observedSlots:Number(hosting.slots),observedAt:hosting.observedAt,proofHash:hosting.proofHash,...(hosting.managedBytes!==undefined?{observedManagedBytes:Number(hosting.managedBytes)}:{}),...(hosting.managedSlots!==undefined?{observedManagedSlots:Number(hosting.managedSlots)}:{})},...(object(runtime)?{runtime:{memoryUsedBytes:Number(runtime.memoryUsedBytes),memoryLimitBytes:Number(runtime.memoryLimitBytes),connectionsUsed:Number(runtime.connectionsUsed),connectionLimit:Number(runtime.connectionLimit),observedAt:String(runtime.observedAt),proofHash:String(runtime.proofHash)}}:{})});
  },
  async placement(job,signal){const value=await transport.call("placement",{...policy(job),slotId:job.slotId,operationId:job.operationId,databaseAuthorityId:job.authorityId,authorityFingerprint:job.authorityFingerprint,namespaceMode:job.namespaceMode,schemaName:job.schemaName,sqlPrincipal:job.databaseUser,prefix:job.prefix,planOnly:true,lease:lease(job)},signal);if(!object(value)||value.mutations!==0||!object(value.placement))throw Error("SITE_SQL_PLACEMENT_REQUIRED");return value.placement as unknown as CommonPoolPlacement;},
  inspect:(job,signal)=>native("inspect",job,signal),
  async prepare(job,nativeRevision,signal){await transport.call("prepare",{scope:commandScope(job),lease:lease(job),expectedRevision:nativeRevision},signal);},
  verify:(job,signal)=>native("verify",job,signal),
  async qualify(job,proof,signal){const value=await transport.call("qualify",{scope:commandScope(job),lease:lease(job),proof},signal);if(!object(value)||value.installationHash!==commonPoolInstallationHash(job)||value.proofHash!==proof.proofHash||value.poolId!==job.poolId||!Number.isSafeInteger(value.qualificationRevision)||Number(value.qualificationRevision)<1)throw Error("SITE_SQL_NATIVE_PROOF_REQUIRED");return Number(value.qualificationRevision);}
 };
}
