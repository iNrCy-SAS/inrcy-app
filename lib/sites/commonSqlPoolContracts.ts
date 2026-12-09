import type { SiteGeneratedProject } from "./generationContracts";

/** Internal worker contracts. Never return infrastructure objects from a browser API. */
export type CommonPoolPhase = "queued" | "provisioning" | "verifying" | "reconciling" | "ready" | "blocked";
export type CommonPoolHealthState = "unknown" | "healthy" | "degraded" | "unavailable";
export type CommonPoolPlacement = { root: string; technicalUrl: string; hostingKey: string; proofHash: string; resourceKey: string };
export type CommonPoolNativeProof = import("./commonPoolPublisherEvidence").CommonPoolPublisherEvidence & {
  sqlCredentialPolicyVersion?: 1 | 2; sqlNamespaceBindingHash?: string;
  operationId: string; authorityFingerprint: string; prefix: string; schemaName: string; databaseUser: string; proofHash: string; installationHash: string;
  blankVerified: true; namespaceVerified: true; tlsVerified: true; publisherV4Verified: true; exclusiveCredentialsVerified: true;
  databaseCredentialsScopedVerified: true; sqlPrincipalIdentityHash: string; sqlPasswordHash: string;
  editorIdentityHash: string; editorApplicationPasswordHash: string;
};
export type CommonPoolSlot = {
  slotId: string; authorityId: string; authorityFingerprint: string; operationId: string;
  sqlCredentialPolicyVersion: 1 | 2; sqlNamespaceBindingHash: string | null;
  schemaName: string; databaseUser: string; namespaceMode: "database_per_site"; prefix: string;
  poolId: string | null; kind: "provision_blank" | "migrate_blank"; phase: CommonPoolPhase;
  placement: CommonPoolPlacement | null; nativeProof: CommonPoolNativeProof | null;
  epoch: number; fence: string | null; leaseExpiresAt: string | null; version: number;
};
/** Counts are global across configured authorities, even when called with one authority ID. */
export type CommonPoolEnsureDeferred = {
  authorityId: string; requestId: string; status: "deferred"; reason: "control_plane_busy"; queuedSlotIds: [];
};
export type CommonPoolEnsureResult = CommonPoolEnsureDeferred | {
  authorityId: string; requestId: string; readyFree: number; inFlight: number; targetFreeSlots: number;
  /** Absent only in historical refill journal entries. */
  minimumFreeReady?: number;
  queuedSlotIds: string[]; capacityBlocked: boolean; capacityFresh: boolean; waiting?: number; global?: true;
};
/** Safe account-scoped response; includes the durable project, no credential or worker fence. */
export type CommonPoolDemand = {
  id: string; status: "waiting" | "reserved"; projectHash: string; assignmentId: string | null;
  project: SiteGeneratedProject | null; idempotencyKey: string; publicationKey: string | null; publicationExpectedVersion: number | null;
};
export type CommonPoolObservation = { authorityId: string; version: number; observedAt: string };
export type CommonPoolHostingObservation = {
  hostingKey: string; observedBytes: number; observedSlots: number; observedAt: string; proofHash: string;
  /** Attested pool usage already included in the totals; omission budgets all commitments conservatively. */
  observedManagedBytes?: number; observedManagedSlots?: number;
};
export type CommonPoolHealthObservation = CommonPoolObservation & { healthState: CommonPoolHealthState };
export type CommonPoolRuntimeObservation = {
  memoryUsedBytes: number; memoryLimitBytes: number; connectionsUsed: number; connectionLimit: number; observedAt: string; proofHash: string;
};
export type CommonPoolLease = { slotId: string; epoch: number; fence: string; expectedVersion: number };
export type CommonPoolResumeResult = { processed: number; reserved: number; waiting: number };
export type CommonPoolQuarantineInput = {
  assignmentId: string; accountId: string; actorId: string; fence: string; expectedPoolVersion: number;
  qualificationRevision: number; reason: string; evidenceHash: string; outcome: "known_invalid";
};
export type CommonPoolQuarantineResult = {
  demandId: string; status: "waiting" | "reserved"; quarantinedPoolId: string; replacementAssignmentId: string | null;
};
export type CommonPoolDeferAssignmentInput = Omit<CommonPoolQuarantineInput,"reason"|"outcome"> & {
  reason: "precommit_inspection_unavailable"; outcome: "precommit_not_attempted";
};
export type CommonPoolDeferAssignmentResult = {
  demandId: string; status: "waiting" | "reserved"; deferredPoolId: string; unavailableUntil: string; replacementAssignmentId: string | null;
};
export type CommonPoolReservationReconciliation = {
  assignmentId: string; status: "reserved" | "assigned"; leaseExpiresAt: string; poolVersion: number; connectionId: string | null;
};
export type CommonPoolAuthorityStatus = {
  id: string; resourceKey: string; hostingKey: string | null; state: "pending" | "verified" | "paused";
  healthState: CommonPoolHealthState; healthObservedAt: string | null; observedAt: string | null; maxObservationAgeSeconds: number;
  observedServerBytes: number | null; providerQuotaBytes: number; serverHeadroomBytes: number; slotBudgetBytes: number;
  maxSlots: number; activeSlots: number; readyFree: number; inFlight: number; capacityFresh: boolean; canProvision: boolean; availableSlots: number | null;
  provisioningEnabled?: boolean; runtimeConfigured?: boolean; runtimeFresh?: boolean; workerConfigured?: boolean; runtimeObservedAt?: string | null;
  memoryUsedBytes?: number | null; memoryLimitBytes?: number | null; memoryHeadroomBytes?: number | null; workerMemoryBudgetBytes?: number | null;
  connectionsUsed?: number | null; connectionLimit?: number | null; connectionHeadroom?: number | null; workerConnectionBudget?: number | null; canAllocate?: boolean;
  nativeActiveWorkers?: number; publicationActivePermits?: number; combinedActiveWorkers?: number; maxParallel?: number;
};
export type CommonPoolHostingStatus = {
  hostingKey: string; state: "pending" | "verified" | "paused"; observedAt: string | null; maxObservationAgeSeconds: number;
  observedBytes: number | null; observedSlots: number | null; observedManagedBytes: number | null; observedManagedSlots: number | null;
  quotaBytes: number; headroomBytes: number; slotBudgetBytes: number; maxSlots: number; activeSlots: number; capacityFresh: boolean; availableSlots: number | null;
};
export type CommonPoolStatus = {
  observedAt: string; monitoringLastSeenAt: string | null;
  global: {
    /** Absent means the safety policy has not been attested by this schema. */
    minimumFreeReady?: number;
    targetFreeSlots: number; policyVersion: number; globalMaxParallel: number; readyFree: number; inFlight: number;
    waiting: number; waitingOldestAt: string | null; blocked: number; reconciling: number; reconcilingOldestAt: string | null; certificatePending?: number; certificatePendingOldestAt?: string | null; certificatePendingOldestAgeSeconds?: number | null;
    waitingTotal?: number; waitingIneligible?: number;
    publicationWaiting?: number; publicationProcessing?: number; publicationNeedsAttention?: number; publicationOldestAt?: string | null;
    publicationActivePermits?: number; publicationQueuedPermits?: number; publicationUnknownPermits?: number; publicationPermitOldestAt?: string | null;
    nativeActiveWorkers?: number; combinedActiveWorkers?: number; configuredGlobalMaxParallel?: number;
  };
  authorities: CommonPoolAuthorityStatus[]; hostings: CommonPoolHostingStatus[];
  // Certificate inventory backlog is not ready stock or an active worker.
  sslDomains?: import("./sslHealthPolicy").PoolSslDomain[];
  sslCertificates?: import("./sslHealthPolicy").PoolSslCertificates;
};
export type CommonPoolIncident = {
  id: string; episode: number; state: "open" | "resolved"; severity: "warning" | "critical";
  transition: "opened" | "escalated" | "resolved" | "unchanged";
};
export type CommonPoolPublicationJob = {
  demandId: string; accountId: string; actorId: string; assignmentId: string; status: "reserved";
  assignmentStatus: "reserved" | "assigned"; jobStatus: "processing"; project: SiteGeneratedProject; projectHash: string;
  idempotencyKey: string; publicationKey: string; publicationExpectedVersion: number; epoch: number; fence: string; leaseExpiresAt: string; attempts: number;
};
export type CommonPoolPublicationSettlement = {
  demandId: string; status: "waiting" | "completed" | "needs_attention"; nextAttemptAt: string; completedAt: string | null;
};
export type CommonPoolPublicationPermit = {
  publicationId: string; authorityId: string; epoch: number; fence: string; leaseExpiresAt: string | null;
  reconciliationRequired: boolean; postStarted: boolean; status: "waiting" | "leased" | "unknown" | "released" | "completed";
};
