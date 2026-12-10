import "server-only";
import { NativeGatewayError, gatewayObject, gatewayUuid, gatewayCanonicalHash, type NativeGatewayEnvelope, type NativeGatewayLease } from "./nativeGatewayProtocol";
import { NativeGatewayOvhFailure } from "./nativeGatewayOvh";
import { sslControlResult, sslDate, type SslControlledResult } from "./sslPolicy";

type Rpc = (name: string, args: Record<string, unknown>) => Promise<unknown>;
type Dto = { state: "admitted" | "deferred" | "inspect" | "completed"; generation: number; permitId: string | null; permitExpiresAt: string | null; notBefore: string | null; reason: string | null; result: unknown; taskId: number | null; attemptState: string; effectId?: string; action?: string };
function dto(value: unknown): Dto {
  if (!gatewayObject(value) || !["admitted", "deferred", "inspect", "completed"].includes(String(value.state)) || !Number.isSafeInteger(value.generation) || Number(value.generation) < 1
    || value.permitId !== null && !gatewayUuid(value.permitId) || value.permitExpiresAt !== null && !sslDate(value.permitExpiresAt) || value.notBefore !== null && !sslDate(value.notBefore)
    || value.taskId !== null && (!Number.isSafeInteger(value.taskId) || Number(value.taskId) < 1) || typeof value.attemptState !== "string") throw new NativeGatewayError("SITE_SQL_SSL_INVALID_RESPONSE", 503);
  return value as unknown as Dto;
}
const scopeArgs = (authorityId: string, lease: NativeGatewayLease, effectId: string, action: string) => ({ p_authority_id: authorityId, p_effect_id: effectId, p_slot_id: lease.slotId,
  p_epoch: lease.lease.epoch, p_fence: lease.lease.leaseId, p_expected_version: lease.lease.jobVersion, p_action: action });
const notBefore = (d: Dto, now: number) => d.notBefore ?? new Date(now + 60000).toISOString(); // Local inspection cadence, not provider quota.
function control(effectId: string, d: Dto, now: number): SslControlledResult {
  const noDispatch = d.attemptState === "not_dispatched", state = noDispatch ? "deferred" : d.attemptState === "unknown" ? "attention" : "pending";
  return sslControlResult(effectId, state, !noDispatch, notBefore(d, now), noDispatch ? ["SSL_LOCAL_WINDOW_FULL", "local_attempt_limit"].includes(d.reason ?? "") ? "local_attempt_limit" : ["SSL_WIRE_BUSY", "network_permit_busy"].includes(d.reason ?? "") ? "network_permit_busy" : "domain_cooldown" : d.attemptState === "unknown" ? "issuance_unknown" : "effect_reconciliation", d.taskId ?? undefined);
}
async function reconcile(input: { authorityId: string; slotId: string; effectId: string; technicalUrl: string; admission: Dto; rpc: Rpc; readSsl(): Promise<unknown>; readTask(taskId: number): Promise<unknown>; now: () => number }) {
  const raw = await input.readSsl();
  let taskId = input.admission.taskId, taskDone = false;
  if (gatewayObject(raw) && Number.isSafeInteger(raw.taskId) && Number(raw.taskId) > 0) taskId = Number(raw.taskId);
  // Regeneration cannot be confirmed by an old certificate still saying created.
  if (taskId !== null) { const task = await input.readTask(taskId); taskDone = gatewayObject(task) && task.id === taskId && task.status === "done"; }
  const status = raw === null ? "absent" : gatewayObject(raw) && raw.provider === "LETSENCRYPT" && raw.status === "created" ? "created"
    : gatewayObject(raw) && raw.provider === "LETSENCRYPT" && ["creating", "regenerating"].includes(String(raw.status)) ? "creating" : "unknown";
  const observedAt = new Date(input.now()).toISOString(), sourceHash = gatewayCanonicalHash(raw);
  const verifiedRead = { technicalUrl: input.technicalUrl, status, observedAt, sourceHash, taskId, taskDone,
    providerOrigin: "https://api.eu.ovhcloud.com/1.0", source: "scoped_ovh_read",
    proofHash: gatewayCanonicalHash({ authorityId: input.authorityId, slotId: input.slotId, technicalUrl: input.technicalUrl, status, sourceHash, observedAt, taskId, taskDone }) };
  const result = await input.rpc("site_ssl_reconcile", { p_authority_id: input.authorityId, p_effect_id: input.effectId, p_slot_id: input.slotId,
    p_expected_generation: input.admission.generation, p_verified_read: verifiedRead, p_result: raw });
  return { admission: dto(result), raw };
}

/** Stable logical effect + retained attempts. No new UUID/POST is invented on timeout. */
export async function processNativeSsl(input: { envelope: NativeGatewayEnvelope; requestHash: string; payloadHash: string; effectKey: string; authorityId: string;
  lease: NativeGatewayLease; action: "sslcreate" | "regenerate"; technicalUrl: string; signal: AbortSignal; rpc: Rpc;
  readSsl(): Promise<unknown>; readTask(taskId: number): Promise<unknown>; prepareDispatch(): Promise<() => Promise<unknown>>; now?: () => number;
}): Promise<unknown> {
  const now = input.now ?? Date.now;
  const begin = await input.rpc("site_ssl_begin", { p_authority_id: input.authorityId, p_request_id: input.envelope.requestId, p_request_hash: input.requestHash,
    p_effect_key: input.effectKey, p_payload_hash: input.payloadHash, p_operation: "ovh", p_slot_id: input.lease.slotId,
    p_epoch: input.lease.lease.epoch, p_fence: input.lease.lease.leaseId, p_expected_version: input.lease.lease.jobVersion, p_action: input.action });
  if (!gatewayObject(begin) || !gatewayUuid(begin.id) || typeof begin.tracked !== "boolean") throw new NativeGatewayError("SITE_SQL_SSL_INVALID_RESPONSE", 503);
  if (begin.state === "completed") return begin.result;
  if (!begin.tracked) return sslControlResult(begin.id, "attention", true, new Date(now() + 300000).toISOString(), "issuance_unknown"); // Legacy untracked effect: no proof of non-dispatch.
  const args = scopeArgs(input.authorityId, input.lease, begin.id, input.action);
  const admitted = dto(await input.rpc("site_ssl_admit", args));
  if (admitted.state === "completed") return admitted.result;
  if (admitted.state === "deferred" || admitted.notBefore && Date.parse(admitted.notBefore) > now() && admitted.state === "inspect") return control(begin.id, admitted, now());
  if (admitted.state === "inspect") {
    const observed = await reconcile({ authorityId: input.authorityId, slotId: input.lease.slotId, effectId: begin.id, technicalUrl: input.technicalUrl, admission: admitted, rpc: input.rpc, readSsl: input.readSsl, readTask: input.readTask, now });
    return observed.admission.state === "completed" ? observed.admission.result : control(begin.id, observed.admission, now());
  }
  if (!admitted.permitId || !admitted.permitExpiresAt) throw new NativeGatewayError("SITE_SQL_SSL_INVALID_RESPONSE", 503);
  let started = false, settlementOnly = false;
  try {
    // Reconcile desired state first; a completed auto-issued certificate needs no POST.
    const raw = await input.readSsl();
    const existingRenewable = input.action === "regenerate" && gatewayObject(raw) && raw.provider === "LETSENCRYPT" && raw.status === "created" && raw.regenerable === true;
    // A first regeneration starts from an existing certificate. Only the
    // not-dispatched/admitted head may reach here; an unknown head is inspect-only.
    if (raw !== null && !existingRenewable) {
      settlementOnly = true;
      const observed = await reconcile({ authorityId: input.authorityId, slotId: input.lease.slotId, effectId: begin.id, technicalUrl: input.technicalUrl, admission: admitted, rpc: input.rpc, readSsl: async () => raw, readTask: input.readTask, now });
      return observed.admission.state === "completed" ? observed.admission.result : control(begin.id, observed.admission, now());
    }
    const dispatch = await input.prepareDispatch(); input.signal.throwIfAborted();
    const marked = await input.rpc("site_ssl_dispatch", { ...args, p_permit_id: admitted.permitId });
    if (gatewayObject(marked) && marked.dispatchMarked === false) return control(begin.id, dto(marked), now());
    if (!gatewayObject(marked) || marked.effectId !== begin.id || marked.generation !== admitted.generation || marked.permitId !== admitted.permitId || marked.dispatchMarked !== true) throw new NativeGatewayError("SITE_SQL_SSL_INVALID_RESPONSE", 503);
    if (!admitted.permitId || !admitted.permitExpiresAt || Date.parse(admitted.permitExpiresAt) - now() < 15000) throw Error("SSL_PERMIT_TOO_CLOSE");
    input.signal.throwIfAborted(); started = true;
    const result = await dispatch();
    const taskId = gatewayObject(result) ? Number.isSafeInteger(result.taskId) ? Number(result.taskId) : Number.isSafeInteger(result.id) ? Number(result.id) : undefined : undefined;
    const ack = gatewayObject(result) && result.provider === "LETSENCRYPT" && result.status === "created" ? result : sslControlResult(begin.id, "pending", true, notBefore(admitted, now()), "effect_reconciliation", taskId);
    settlementOnly = true;
    await input.rpc("site_ssl_finish", { p_authority_id: input.authorityId, p_effect_id: begin.id, p_permit_id: admitted.permitId, p_outcome: "accepted", p_result: ack, p_safe_failure: null });
    return ack; // API acceptance is not certificate/TLS readiness.
  } catch (issue) {
    // A lost ACK of settlement is not evidence that dispatch failed. Let the
    // same head reconcile its durable state, never overwrite a committed ACK.
    if (settlementOnly) throw new NativeGatewayError("SITE_SQL_GATEWAY_OUTCOME_UNKNOWN", 503);
    const upstream = issue instanceof NativeGatewayOvhFailure ? issue : null;
    const dispatched = upstream ? upstream.mutationDispatched : started;
    const reason = !dispatched ? "SSL_NOT_DISPATCHED" : upstream?.rejectionProof ? "SSL_PROVIDER_RATE_LIMITED" : "SSL_OUTCOME_UNKNOWN";
    const safe = { httpStatus: upstream?.providerStatus ?? null, retryNotBefore: upstream?.retryNotBefore ?? null, mutationDispatched: dispatched, reason,
      ...(upstream?.rejectionProof ?? {}), proofHash: upstream?.rejectionProof?.proofHash ?? gatewayCanonicalHash({ authorityId: input.authorityId, effectId: begin.id, generation: admitted.generation, dispatched, reason, observedAt: upstream?.observedAt ?? new Date(now()).toISOString() }) };
    const outcome = !dispatched ? "not_dispatched" : upstream?.rejectionProof ? "known_rejected" : "unknown";
    const finished = dto(await input.rpc("site_ssl_finish", { p_authority_id: input.authorityId, p_effect_id: begin.id, p_permit_id: admitted.permitId, p_outcome: outcome, p_result: null, p_safe_failure: safe }));
    return control(begin.id, finished, now());
  }
}

/** Ordinary GET SSL also reconciles lost POST acknowledgements under the same head. */
export async function observeNativeSslRead(input: { authorityId: string; slotId: string; technicalUrl: string; raw: unknown; rpc: Rpc; readTask(taskId: number): Promise<unknown>; now?: () => number }) {
  const current = await input.rpc("site_ssl_current_effect", { p_authority_id: input.authorityId, p_slot_id: input.slotId });
  if (current === null || gatewayObject(current) && current.action === "attach") return input.raw;
  const admission = dto(current);
  if (!gatewayObject(current) || !gatewayUuid(current.effectId) || admission.attemptState === "completed") return input.raw;
  // This real GET has already completed. Do not discard a verified created
  // postcondition just because the next issuance POST is still cooling down.
  const observed = await reconcile({ ...input, effectId: current.effectId, admission, readSsl: async () => input.raw, now: input.now ?? Date.now });
  if (observed.admission.state === "completed") return input.raw;
  // Only a signed server attestation may release the native pre-dispatch effect.
  if (observed.admission.attemptState === "not_dispatched" || input.raw === null) return control(current.effectId, observed.admission, (input.now ?? Date.now)());
  return input.raw;
}

/** Async task errors are not an HTTP rejection and never authorize another POST. */
export async function observeNativeSslTask(input: { authorityId: string; slotId: string; technicalUrl: string; taskId: number; raw: unknown; rpc: Rpc; now?: () => number }) {
  if (!gatewayObject(input.raw) || input.raw.id !== input.taskId || !["error", "cancelled"].includes(String(input.raw.status))) return;
  const current = await input.rpc("site_ssl_current_effect", { p_authority_id: input.authorityId, p_slot_id: input.slotId });
  if (!gatewayObject(current) || !gatewayUuid(current.effectId) || current.action === "attach") return;
  const admission = dto(current); if (admission.taskId !== input.taskId || admission.attemptState === "completed") return;
  const observedAt = new Date((input.now ?? Date.now)()).toISOString(), sourceHash = gatewayCanonicalHash(input.raw);
  await input.rpc("site_ssl_reconcile", { p_authority_id: input.authorityId, p_effect_id: current.effectId, p_slot_id: input.slotId, p_expected_generation: admission.generation,
    p_verified_read: { technicalUrl: input.technicalUrl, status: "error", observedAt, sourceHash, taskId: input.taskId, taskDone: false, providerOrigin: "https://api.eu.ovhcloud.com/1.0", source: "scoped_ovh_read",
      proofHash: gatewayCanonicalHash({ purpose: "owned-ssl-task-failed", authorityId: input.authorityId, effectId: current.effectId, sourceHash, observedAt }) }, p_result: null });
}
