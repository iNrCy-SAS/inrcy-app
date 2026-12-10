import "server-only";
import { NativeGatewayError, gatewayObject, gatewayUuid, gatewayCanonicalHash, type NativeGatewayEnvelope, type NativeGatewayLease } from "./nativeGatewayProtocol";
import { NativeGatewayOvhFailure } from "./nativeGatewayOvh";
import { sslControlResult, sslDate } from "./sslPolicy";

type Rpc = (name: string, args: Record<string, unknown>) => Promise<unknown>;
type Head = { effectId: string; generation: number; attemptState: string; taskId: number | null; sslTaskId: number | null; result: unknown; notBefore?: string | null; retryTransition?: boolean };
type Admission = { state: string; generation: number; permitId: string | null; permitExpiresAt: string | null; notBefore: string | null; reason: string | null; result: unknown; taskId: number | null; attemptState: string };
function invalid(): never { throw new NativeGatewayError("SITE_SQL_SSL_INVALID_RESPONSE", 503); }
const taskId = (value: unknown) => Number.isSafeInteger(value) && Number(value) > 0 ? Number(value) : null;
function head(value: unknown): Head | null {
  if (value === null) return null;
  if (!gatewayObject(value) || !gatewayUuid(value.effectId) || !Number.isSafeInteger(value.generation) || Number(value.generation) < 1
    || typeof value.attemptState !== "string" || value.taskId !== null && taskId(value.taskId) === null || value.sslTaskId !== null && taskId(value.sslTaskId) === null) invalid();
  return value as unknown as Head;
}
function admission(value: unknown): Admission {
  if (!gatewayObject(value) || !["admitted", "deferred", "inspect", "completed"].includes(String(value.state)) || !Number.isSafeInteger(value.generation) || Number(value.generation) < 1
    || value.permitId !== null && !gatewayUuid(value.permitId) || value.permitExpiresAt !== null && !sslDate(value.permitExpiresAt)
    || value.notBefore !== null && !sslDate(value.notBefore) || typeof value.attemptState !== "string" || value.taskId !== null && taskId(value.taskId) === null) invalid();
  return value as unknown as Admission;
}
function control(effectId: string, value: Admission, now: number) {
  const unsent = value.attemptState === "not_dispatched";
  return sslControlResult(effectId, unsent ? "deferred" : "pending", !unsent, value.notBefore ?? new Date(now + 60000).toISOString(),
    unsent ? value.reason === "SSL_LOCAL_WINDOW_FULL" ? "local_attempt_limit" : value.reason === "SSL_WIRE_BUSY" ? "network_permit_busy" : "domain_cooldown" : "effect_reconciliation", value.taskId ?? undefined);
}
export function attachmentDeferredControl(value: Head, now = Date.now()) {
  return sslControlResult(value.effectId, "deferred", false, value.notBefore ?? new Date(now + 60000).toISOString(), "domain_cooldown");
}
type Observation = { authorityId: string; slotId: string; technicalUrl: string; rpc: Rpc; readAttachment(): Promise<unknown>; readSsl(): Promise<unknown>; readTask(id: number): Promise<unknown>; now?: () => number };

/** Attachment and certificate task IDs are separate provider facts. A created
 * attachment alone cannot release the retained implicit issuance reservation. */
export async function reconcileNativeAttachment(input: Observation) {
  const current = head(await input.rpc("site_ssl_attachment_status", { p_authority_id: input.authorityId, p_slot_id: input.slotId }));
  if (!current || current.attemptState === "completed") return current;
  const attachment = await input.readAttachment();
  if (attachment === null && current.attemptState === "known_rejected") {
    // Only the existing complete HTTP429 refusal proof can reach this branch.
    // Fresh paired absences after its backoff allow another retained attempt;
    // absence after an unknown outcome never does.
    const ssl = await input.readSsl();
    if (ssl === null) {
      const observedAt = new Date((input.now ?? Date.now)()).toISOString(), sourceHash = gatewayCanonicalHash({ attachment, ssl });
      await input.rpc("site_ssl_reconcile", { p_authority_id: input.authorityId, p_effect_id: current.effectId, p_slot_id: input.slotId,
        p_expected_generation: current.generation, p_verified_read: { technicalUrl: input.technicalUrl, status: "absent", observedAt, sourceHash, taskId: null, taskDone: false,
          providerOrigin: "https://api.eu.ovhcloud.com/1.0", source: "scoped_ovh_read", proofHash: gatewayCanonicalHash({ purpose: "rejected-attachment-paired-absence", authorityId: input.authorityId, effectId: current.effectId, sourceHash, observedAt }) }, p_result: null });
      const next = head(await input.rpc("site_ssl_attachment_status", { p_authority_id: input.authorityId, p_slot_id: input.slotId }));
      return next?.attemptState === "not_dispatched" ? { ...next, retryTransition: true } : next;
    }
  }
  if (!gatewayObject(attachment) || attachment.status !== "created") return current;
  const ssl = await input.readSsl();
  const attachmentTask = current.taskId === null ? null : await input.readTask(current.taskId);
  const attachmentTaskDone = gatewayObject(attachmentTask) && attachmentTask.id === current.taskId && attachmentTask.status === "done";
  const observedAt = new Date((input.now ?? Date.now)()).toISOString(), attachmentHash = gatewayCanonicalHash(attachment), sslHash = gatewayCanonicalHash(ssl);
  const verifiedRead = { technicalUrl: input.technicalUrl, providerOrigin: "https://api.eu.ovhcloud.com/1.0", source: "scoped_ovh_attachment_and_ssl_read",
    observedAt, attachmentHash, sslHash, attachmentTaskId: current.taskId, attachmentTaskDone, sslTaskId: gatewayObject(ssl) ? taskId(ssl.taskId) : null,
    proofHash: gatewayCanonicalHash({ authorityId: input.authorityId, slotId: input.slotId, effectId: current.effectId, attachmentHash, sslHash, observedAt, attachmentTaskId: current.taskId, attachmentTaskDone }) };
  return head(await input.rpc("site_ssl_attachment_reconcile", { p_authority_id: input.authorityId, p_effect_id: current.effectId, p_slot_id: input.slotId,
    p_expected_generation: current.generation, p_verified_read: verifiedRead, p_attachment: attachment, p_ssl: ssl }));
}

/** The exact ssl:false payload and stable logical effect remain unchanged.
 * Shared admission and a durable mark precede the only possible provider POST. */
export async function processNativeAttachment(input: Observation & { envelope: NativeGatewayEnvelope; requestHash: string; payloadHash: string; effectKey: string;
  lease: NativeGatewayLease; signal: AbortSignal; prepareDispatch(): Promise<() => Promise<unknown>> }) {
  const now = input.now ?? Date.now, args = { p_authority_id: input.authorityId, p_slot_id: input.slotId, p_epoch: input.lease.lease.epoch,
    p_fence: input.lease.lease.leaseId, p_expected_version: input.lease.lease.jobVersion, p_action: "attach" };
  const begun = await input.rpc("site_ssl_begin", { ...args, p_request_id: input.envelope.requestId, p_request_hash: input.requestHash,
    p_effect_key: input.effectKey, p_payload_hash: input.payloadHash, p_operation: "ovh" });
  if (!gatewayObject(begun) || !gatewayUuid(begun.id) || typeof begun.tracked !== "boolean") invalid();
  if (begun.state === "completed") return begun.result;
  if (!begun.tracked) return sslControlResult(begun.id, "attention", true, new Date(now() + 300000).toISOString(), "issuance_unknown");
  const scoped = { ...args, p_effect_id: begun.id }, admitted = admission(await input.rpc("site_ssl_admit", scoped));
  if (admitted.state === "completed") return admitted.result;
  if (admitted.state === "deferred" || admitted.state === "inspect" && admitted.notBefore && Date.parse(admitted.notBefore) > now()) return control(begun.id, admitted, now());
  if (admitted.state === "inspect") {
    const observed = await reconcileNativeAttachment(input);
    if (observed?.attemptState === "not_dispatched") return attachmentDeferredControl(observed, now());
    return observed?.result ?? control(begun.id, admitted, now());
  }
  if (!admitted.permitId || !admitted.permitExpiresAt) invalid();
  let started = false, settlementOnly = false;
  try {
    const dispatch = await input.prepareDispatch(); input.signal.throwIfAborted();
    const marked = await input.rpc("site_ssl_dispatch", { ...scoped, p_permit_id: admitted.permitId });
    if (gatewayObject(marked) && marked.dispatchMarked === false) return control(begun.id, admission(marked), now());
    if (!gatewayObject(marked) || marked.effectId !== begun.id || marked.permitId !== admitted.permitId || marked.generation !== admitted.generation || marked.dispatchMarked !== true) invalid();
    if (Date.parse(admitted.permitExpiresAt) - now() < 15000) throw Error("SSL_PERMIT_TOO_CLOSE");
    input.signal.throwIfAborted(); started = true;
    const result = await dispatch();
    // This is the attachment receipt, never a certificate task receipt.
    if (!gatewayObject(result) || taskId(result.id) === null) invalid();
    const receipt = { ...result, taskId: Number(result.id) };
    settlementOnly = true;
    await input.rpc("site_ssl_finish", { p_authority_id: input.authorityId, p_effect_id: begun.id, p_permit_id: admitted.permitId, p_outcome: "accepted", p_result: receipt, p_safe_failure: null });
    return receipt;
  } catch (issue) {
    if (settlementOnly) throw new NativeGatewayError("SITE_SQL_GATEWAY_OUTCOME_UNKNOWN", 503);
    const upstream = issue instanceof NativeGatewayOvhFailure ? issue : null, dispatched = upstream ? upstream.mutationDispatched : started;
    const reason = !dispatched ? "SSL_NOT_DISPATCHED" : upstream?.rejectionProof ? "SSL_PROVIDER_RATE_LIMITED" : "SSL_OUTCOME_UNKNOWN";
    const safe = { httpStatus: upstream?.providerStatus ?? null, retryNotBefore: upstream?.retryNotBefore ?? null, mutationDispatched: dispatched, reason,
      ...(upstream?.rejectionProof ?? {}), proofHash: upstream?.rejectionProof?.proofHash ?? gatewayCanonicalHash({ authorityId: input.authorityId, effectId: begun.id, dispatched, reason, observedAt: new Date(now()).toISOString() }) };
    const finished = admission(await input.rpc("site_ssl_finish", { p_authority_id: input.authorityId, p_effect_id: begun.id, p_permit_id: admitted.permitId,
      p_outcome: !dispatched ? "not_dispatched" : upstream?.rejectionProof ? "known_rejected" : "unknown", p_result: null, p_safe_failure: safe }));
    return control(begun.id, finished, now());
  }
}
