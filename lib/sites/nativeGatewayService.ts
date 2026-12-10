import "server-only";
import { NativeGatewayError, gatewayCanonicalHash, gatewayExact, gatewayObject, nativeGatewayLease, type NativeGatewayEnvelope, type NativeGatewayPrincipal } from "./nativeGatewayProtocol";
import { nativeGatewayOvhPlan, nativeGatewayOvhIsMutation, nativeGatewayOvhFetch, nativeGatewayOvhSecret, nativeGatewayNonCdnHostingIp, type GatewayOvhAuthority, type GatewayOvhSlot } from "./nativeGatewayOvh";
import { gatewayLeaseArgs, nativeGatewayAssertLease, nativeGatewayAssertQualificationLease, nativeGatewayAuthority, nativeGatewayBegin, nativeGatewayFinish, nativeGatewayManagedSlots, nativeGatewayPeek, nativeGatewayPool, nativeGatewayRoute, nativeGatewayRpc, nativeGatewayTaskOwned } from "./nativeGatewayStore";
import { nativeGatewayEncryptedQualification, nativeGatewayQualification, nativeGatewayVerifyWordPress } from "./nativeGatewayQualification";
import { observeQualificationCertificate } from "./sslMonitor";
import { processNativeSsl, observeNativeSslRead, observeNativeSslTask } from "./nativeGatewaySsl";

import { processNativeAttachment, reconcileNativeAttachment, attachmentDeferredControl } from "./nativeGatewayAttachment";

export const nativeGatewayDependencies = { authority: nativeGatewayAuthority, assertLease: nativeGatewayAssertLease, assertQualificationLease: nativeGatewayAssertQualificationLease, managedSlots: nativeGatewayManagedSlots, pool: nativeGatewayPool, route: nativeGatewayRoute, begin: nativeGatewayBegin, finish: nativeGatewayFinish, peek: nativeGatewayPeek, taskOwned: nativeGatewayTaskOwned, rpc: nativeGatewayRpc, verifyWordPress: nativeGatewayVerifyWordPress, observeCertificate: observeQualificationCertificate, encryptQualification: nativeGatewayEncryptedQualification, ovhSecret: nativeGatewayOvhSecret, ovhFetch: nativeGatewayOvhFetch };
export type NativeGatewayDependencies = typeof nativeGatewayDependencies;
function bad(code = "SITE_SQL_GATEWAY_SCOPE_REJECTED"): never { throw new NativeGatewayError(code, 409); }
/** Redundant slot reads cannot expose unknown fields even if a future RPC expands its return type. */
function slotDto(s: GatewayOvhSlot) {
  return { id: s.id, authority_id: s.authority_id, operation_id: s.operation_id, pool_id: s.pool_id, prefix: s.prefix, schema_name: s.schema_name, database_user: s.database_user, kind: s.kind, phase: s.phase, placement: s.placement, sql_credential_policy_version: s.sql_credential_policy_version, sql_namespace_binding_hash: s.sql_namespace_binding_hash, epoch: s.epoch, fence: s.fence, version: s.version, lease_expires_at: s.lease_expires_at };
}
async function providerPrecondition(a: GatewayOvhAuthority, p: NativeGatewayPrincipal, s: GatewayOvhSlot | null, payload: Record<string, unknown>, signal: AbortSignal, d: NativeGatewayDependencies) {
  const secret = d.ovhSecret(a.id);
  const read = async (action: string, extra: Record<string, unknown> = {}) => d.ovhFetch(secret, nativeGatewayOvhPlan(a, p, s, { action, ...(s ? { slotId: s.id, lease: payload.lease } : {}), ...extra }), signal);
  const action = String(payload.action);
  let hostingIp: string | undefined;
  if (action === "dnsA") { const hosting = await d.ovhFetch(secret, nativeGatewayOvhPlan(a, p, null, { action: "hosting" }), signal); hostingIp = nativeGatewayNonCdnHostingIp(a, hosting); if ((await read("dnslistA") as unknown[])?.length !== 0) bad("SITE_SQL_DNS_COLLISION"); }
  if (action === "createDB" && await read("database") !== null) bad("SITE_SQL_FOREIGN_DATABASE_OR_USER_COLLISION");
  if (action === "createUser" && await read("user") !== null) bad("SITE_SQL_FOREIGN_DATABASE_OR_USER_COLLISION");
  if (["controlGrant", "runtimeGrant"].includes(action)) {
    if (await read("grant", { principal: action === "controlGrant" ? "control" : "runtime" }) !== null) bad("SITE_SQL_FOREIGN_DATABASE_OR_USER_COLLISION");
    if (action === "runtimeGrant") { const grants = await read("grants", { principal: "runtime" }); if (!Array.isArray(grants) || grants.length !== 0) bad("SITE_SQL_RUNTIME_GRANTS_NOT_EXCLUSIVE"); }
  }
  if (action === "attach" && await read("attachment") !== null) bad("SITE_SQL_ATTACHMENT_COLLISION");
  if (["sslcreate", "regenerate"].includes(action)) { const ssl = await read("ssl"); if (action === "sslcreate" ? ssl !== null : !gatewayObject(ssl) || ssl.provider !== "LETSENCRYPT" || ssl.status !== "created" || ssl.regenerable !== true) bad("SITE_SQL_SSL_NOT_READY"); }
  return { secret, plan: nativeGatewayOvhPlan(a, p, s, payload, hostingIp) };
}

export async function processNativeGateway(envelope: NativeGatewayEnvelope, principal: NativeGatewayPrincipal, requestHash: string, signal: AbortSignal, d: NativeGatewayDependencies = nativeGatewayDependencies): Promise<unknown> {
  const { operation, payload } = envelope;
  const authority = await d.authority(principal.authorityId);
  if (authority.id !== envelope.authorityId || authority.id !== principal.authorityId || authority.resource_key !== principal.resourceKey || authority.hosting_key !== principal.hostingKey || authority.identity_fingerprint !== principal.identityFingerprint) bad();
  let slot: GatewayOvhSlot | null = null;
  const needsLease = ["slot", "pool", "route", "qualify", "record_route"].includes(operation) || operation === "ovh" && payload.slotId !== undefined;
  const lease = needsLease ? nativeGatewayLease(payload) : null;
  const mutation = operation === "ovh" && nativeGatewayOvhIsMutation(String(payload.action));
  if (lease) slot = ["qualify", "record_route"].includes(operation) ? await d.assertQualificationLease(authority.id, lease) : await d.assertLease(authority.id, lease, mutation);
  if (["authority", "managed_slots"].includes(operation)) gatewayExact(payload, []);
  if (["slot", "pool", "route"].includes(operation)) gatewayExact(payload, ["slotId", "lease"]);
  if (operation === "ovh" && payload.action === "database" && !slot) {
    const managed = await d.managedSlots(authority.id); if (!managed.some(s => s.schema_name === payload.schemaName)) bad();
  }
  if (operation === "ovh" && ["task", "webtask"].includes(String(payload.action)) && slot) await d.taskOwned(authority.id, slot, Number(payload.taskId));
  if (operation === "ovh" && !mutation) nativeGatewayOvhPlan(authority, principal, slot, payload);
  const stablePayload = Object.fromEntries(Object.entries(payload).filter(([k]) => !["lease"].includes(k)));
  let effectKey = `${operation}:${envelope.requestId}`;
  if (operation === "qualify") effectKey = `${slot!.operation_id}:qualify`;
  if (operation === "ovh" && mutation) effectKey = payload.action === "quotaRefresh" ? `quotaRefresh:${String(payload.idempotencyKey)}` : `${slot?.operation_id}:ovh:${String(payload.action)}`;
  const payloadHash = gatewayCanonicalHash({ operation, authorityId: authority.id, payload: stablePayload });
  if (operation === "ovh" && payload.action === "attach" && slot && lease) {
    nativeGatewayOvhPlan(authority, principal, slot, payload);
    const secret = d.ovhSecret(authority.id);
    return processNativeAttachment({ envelope, requestHash, payloadHash, effectKey, authorityId: authority.id, slotId: slot.id, lease,
      technicalUrl: slot.placement!.technicalUrl, signal, rpc: d.rpc,
      readAttachment: () => d.ovhFetch(secret, nativeGatewayOvhPlan(authority, principal, slot, { action: "attachment", slotId: slot!.id, lease: payload.lease }), signal),
      readSsl: () => d.ovhFetch(secret, nativeGatewayOvhPlan(authority, principal, slot, { action: "ssl", slotId: slot!.id, lease: payload.lease }), signal),
      readTask: taskId => d.ovhFetch(secret, nativeGatewayOvhPlan(authority, principal, slot, { action: "webtask", slotId: slot!.id, lease: payload.lease, taskId }), signal),
      prepareDispatch: async () => { const provider = await providerPrecondition(authority, principal, slot, payload, signal, d); await d.assertLease(authority.id, lease, true); return () => d.ovhFetch(provider.secret, provider.plan, signal); },
    });
  }
  if (operation === "ovh" && ["sslcreate", "regenerate"].includes(String(payload.action)) && slot && lease) {
    nativeGatewayOvhPlan(authority, principal, slot, payload); // Validate exact wire payload before the journal.
    const secret = d.ovhSecret(authority.id);
    return processNativeSsl({ envelope, requestHash, payloadHash, effectKey, authorityId: authority.id, lease,
      action: payload.action as "sslcreate" | "regenerate", technicalUrl: slot.placement!.technicalUrl, signal, rpc: d.rpc,
      readSsl: () => d.ovhFetch(secret, nativeGatewayOvhPlan(authority, principal, slot, { action: "ssl", slotId: slot!.id, lease: payload.lease }), signal),
      readTask: taskId => d.ovhFetch(secret, nativeGatewayOvhPlan(authority, principal, slot, { action: "webtask", slotId: slot!.id, lease: payload.lease, taskId }), signal),
      prepareDispatch: async () => { const provider = await providerPrecondition(authority, principal, slot, payload, signal, d); await d.assertLease(authority.id, lease, true); return () => d.ovhFetch(provider.secret, provider.plan, signal); },
    });
  }
  // Peek avoids repeating preflight GETs against resources created by a completed request.
  const prior = await d.peek(authority.id, effectKey);
  let provider: Awaited<ReturnType<typeof providerPrecondition>> | null = null;
  let qualification: { input: ReturnType<typeof nativeGatewayQualification>; pool: Awaited<ReturnType<typeof nativeGatewayPool>> } | null = null;
  if (!prior || operation === "qualify" && ["processing", "unknown"].includes(String(prior.state))) {
    if (operation === "ovh" && mutation) provider = await providerPrecondition(authority, principal, slot, payload, signal, d);
    if (operation === "qualify") {
      const pool = await d.pool(slot!); const input = nativeGatewayQualification(authority, slot!, pool, payload);
      await d.verifyWordPress(input, signal); await d.observeCertificate(pool.id, pool.technical_url, signal); qualification = { input, pool };
    }
  }
  const claim = await d.begin(envelope, requestHash, effectKey, payloadHash, slot?.id ?? null);
  const reconcileQualification = !claim.claimed && operation === "qualify" && !!qualification;
  if (!claim.claimed) { if (claim.state === "completed") return claim.result; if (!reconcileQualification) bad("SITE_SQL_GATEWAY_OUTCOME_UNKNOWN"); }
  try {
    signal.throwIfAborted(); let result: unknown;
    if (operation === "authority") result = authority;
    else if (operation === "managed_slots") result = await d.managedSlots(authority.id);
    else if (operation === "slot") result = slotDto(slot!);
    else if (operation === "pool") result = await d.pool(slot!);
    else if (operation === "route") result = await d.route(slot!);
    else if (operation === "record_route") {
      gatewayExact(payload, ["slotId", "lease", "baseIdentity"]);
      const route = await d.route(slot!); if (!route || route.base_identity !== payload.baseIdentity) bad(); result = { recorded: true };
    } else if (operation === "qualify") {
      if (!qualification || !lease) bad();
      await d.assertQualificationLease(authority.id, lease);
      const intent = await d.rpc("site_native_gateway_qualification_intent", { ...gatewayLeaseArgs(authority.id, lease), p_effect_id: claim.id, p_pool_version: qualification.pool.version, p_qualification_revision: qualification.pool.qualification_revision, p_technical_url: qualification.pool.technical_url, p_fingerprint: qualification.input.proof.proofHash, p_base_identity: qualification.input.baseIdentity });
      if (!gatewayObject(intent) || !Number.isSafeInteger(intent.poolVersion) || !Number.isSafeInteger(intent.qualificationRevision) || !Number.isSafeInteger(intent.targetRevision)) bad();
      const encrypted = d.encryptQualification(slot!, qualification.pool, qualification.input);
      if (encrypted.revision !== intent.targetRevision) bad("SITE_SQL_GATEWAY_OUTCOME_UNKNOWN");
      result = await d.rpc("site_native_gateway_qualify", { ...gatewayLeaseArgs(authority.id, lease), p_effect_id: claim.id, p_pool_version: intent.poolVersion, p_qualification_revision: intent.qualificationRevision, p_technical_url: qualification.pool.technical_url, p_fingerprint: qualification.input.proof.proofHash, p_qualification_proof: encrypted.proof, p_credential_enc: encrypted.encrypted, p_base_identity: qualification.input.baseIdentity, p_ack: encrypted.ack, p_reconcile: reconcileQualification });
      return result; // Qualification, route and effect completion committed together.
    } else if (operation === "ovh") {
      if (mutation && lease) await d.assertLease(authority.id, lease, true);
      const plan = provider?.plan ?? nativeGatewayOvhPlan(authority, principal, slot, payload), secret = provider?.secret ?? d.ovhSecret(authority.id);
      result = await d.ovhFetch(secret, plan, signal);
      if (!mutation && ["attachment", "ssl"].includes(String(payload.action)) && slot) { const observed = await reconcileNativeAttachment({ authorityId: authority.id, slotId: slot.id,
        technicalUrl: slot.placement!.technicalUrl, rpc: d.rpc,
        readAttachment: () => payload.action === "attachment" ? Promise.resolve(result) : d.ovhFetch(secret, nativeGatewayOvhPlan(authority, principal, slot, { action: "attachment", slotId: slot!.id, lease: payload.lease }), signal),
        readSsl: () => payload.action === "ssl" ? Promise.resolve(result) : d.ovhFetch(secret, nativeGatewayOvhPlan(authority, principal, slot, { action: "ssl", slotId: slot!.id, lease: payload.lease }), signal),
        readTask: taskId => d.ovhFetch(secret, nativeGatewayOvhPlan(authority, principal, slot, { action: "webtask", slotId: slot!.id, lease: payload.lease, taskId }), signal) });
        if (payload.action === "attachment" && observed?.retryTransition && observed.attemptState === "not_dispatched") result = attachmentDeferredControl(observed);
      }
      if (!mutation && payload.action === "ssl" && slot) result = await observeNativeSslRead({ authorityId: authority.id, slotId: slot.id,
        technicalUrl: slot.placement!.technicalUrl, raw: result, rpc: d.rpc,
        readTask: taskId => d.ovhFetch(secret, nativeGatewayOvhPlan(authority, principal, slot, { action: "webtask", slotId: slot!.id, lease: payload.lease, taskId }), signal) });
      if (!mutation && payload.action === "webtask" && slot) await observeNativeSslTask({ authorityId: authority.id, slotId: slot.id, technicalUrl: slot.placement!.technicalUrl,
        taskId: Number(payload.taskId), raw: result, rpc: d.rpc });
    } else bad();
    await d.finish(authority.id, claim.id, "completed", result); return result;
  } catch (error) {
    await d.finish(authority.id, claim.id, "unknown").catch(() => undefined);
    if (error instanceof NativeGatewayError) throw error;
    throw new NativeGatewayError("SITE_SQL_GATEWAY_OUTCOME_UNKNOWN", 503);
  }
}
