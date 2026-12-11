import "server-only";
import { siteAdminDatabase } from "./siteAdminDatabase";
import type { SiteAccess } from "./access";
import { domainHash, domainRecord } from "./domainLaunchState";
import { SiteDomainLaunchError } from "./domainLaunchContracts";
import { DomainRoutingMutationError, normalizeDomainAttachment, hostingPath, type DomainRoutingAction, type DomainRoutingPlan, type OvhDomainClient } from "./ovhDomainRouting";

type StaticSslEffect = { id: string; state: string; generation: number; task_id: number | null; permit_id: string | null; retry_not_before: string | null; admitted?: boolean };
function fail(): never { throw new SiteDomainLaunchError("SITE_DOMAIN_RECONCILIATION_REQUIRED", 503); }
const positive = (v: unknown): v is number => Number.isSafeInteger(v) && Number(v) > 0;
function effect(value: unknown): StaticSslEffect {
  const row = domainRecord(value);
  if (!row || typeof row.id !== "string" || typeof row.state !== "string" || !positive(row.generation)
    || row.task_id !== null && !positive(row.task_id) || row.permit_id !== null && typeof row.permit_id !== "string"
    || row.retry_not_before !== null && (typeof row.retry_not_before !== "string" || !Number.isFinite(Date.parse(row.retry_not_before)))) fail();
  return row as unknown as StaticSslEffect;
}
async function rpc(name: string, args: Record<string, unknown>, signal: AbortSignal) {
  signal.throwIfAborted(); const result = await siteAdminDatabase.rpc(name, args).abortSignal(signal);
  if (result.error) fail(); return result.data as unknown;
}
/** Shared CA/network budget; immutable dispatch generations retain every retry. UNKNOWN is read-only. */
export async function advanceStaticDomainSsl(input: {
  access: SiteAccess; launchId: string; plan: DomainRoutingPlan; action: DomainRoutingAction; signal: AbortSignal;
  client: OvhDomainClient; revalidate(): Promise<void>; freshProof(): Promise<Record<string, unknown>>;
  verifyPublicTls(): Promise<boolean>; readOnly?: boolean;
}): Promise<boolean> {
  if (!["attachment", "ssl"].includes(input.action.key)) fail();
  const { access, signal, plan, client } = input;
  const scope = { p_account_id: access.accountId, p_actor_id: access.actorId, p_launch_id: input.launchId };
  const base = hostingPath(plan.target), alias = `${base}/attachedDomain/${encodeURIComponent(plan.target.domain)}`;
  async function current(): Promise<StaticSslEffect | null> {
    const stored = await siteAdminDatabase.from("site_static_ssl_effects").select("id,state,generation,task_id,permit_id,retry_not_before")
      .eq("launch_id", input.launchId).eq("account_id", access.accountId).eq("action", input.action.key).abortSignal(signal).maybeSingle();
    if (stored.error) fail(); return stored.data ? effect(stored.data) : null;
  }
  async function facts() {
    const rawAttachment = await client.get(alias), attachment = normalizeDomainAttachment(rawAttachment), rawSsl = await client.get(alias + "/ssl");
    if (rawAttachment !== null && (!attachment || attachment.domain !== plan.target.domain || attachment.path !== plan.target.documentRoot
      || attachment.status !== "created" || attachment.cdn !== "none" || attachment.ipLocation !== "FR")) throw new SiteDomainLaunchError("SITE_DOMAIN_ROUTING_CONFLICT");
    return { attachment, rawSsl };
  }
  type Facts = Awaited<ReturnType<typeof facts>>;
  const absent = (value: Facts) => value.rawSsl === null && (input.action.key === "attachment" ? value.attachment === null : value.attachment !== null);
  function absenceProof(value: Facts, row: StaticSslEffect | null) {
    const body = { effectId: row?.id ?? null, generation: row?.generation ?? 1, hostname: plan.target.domain,
      attachmentAbsent: value.attachment === null, attachmentVerified: value.attachment !== null, sslAbsent: value.rawSsl === null, observedAt: new Date().toISOString() };
    return { ...body, proofHash: domainHash({ ...body, attachment: value.attachment, ssl: value.rawSsl }) };
  }
  async function reconcile(row: StaticSslEffect, known?: Facts): Promise<boolean> {
    if (row.state === "completed") return true;
    if (!["not_dispatched", "dispatching", "accepted", "unknown", "known_rejected"].includes(row.state)) return false;
    const value = known ?? await facts(); if (!value.attachment) return false;
    const ssl = domainRecord(value.rawSsl);
    const sslStatus = value.rawSsl === null ? "absent" : ssl?.provider === "LETSENCRYPT" && ssl.status === "created" && await input.verifyPublicTls() ? "verified" : "unknown";
    const task = row.task_id === null ? null : domainRecord(await client.get(`${base}/tasks/${row.task_id}`));
    const observation = { observedAt: new Date().toISOString(), generation: row.generation, hostname: plan.target.domain, attachmentVerified: true,
      existingOnly: row.state === "not_dispatched", taskId: row.task_id, taskDone: task?.id === row.task_id && task?.status === "done", sslStatus, sslPresent: value.rawSsl !== null,
      proofHash: domainHash({ effectId: row.id, generation: row.generation, attachment: value.attachment, ssl: value.rawSsl, task, sslStatus }) };
    await input.revalidate();
    return await rpc("site_static_ssl_observe", { p_account_id: access.accountId, p_actor_id: access.actorId, p_effect_id: row.id, p_observation: observation }, signal) === true;
  }
  let retained = await current();
  if (retained && await reconcile(retained)) return true;
  if (input.readOnly || retained && !["not_dispatched", "known_rejected"].includes(retained.state)) return false;
  if (retained?.state === "known_rejected" && retained.retry_not_before && Date.parse(retained.retry_not_before) > Date.now()) return false;
  await input.revalidate(); const before = await facts();
  if (input.action.key === "ssl" && !retained) {
    const ssl = domainRecord(before.rawSsl);
    if (ssl?.provider === "LETSENCRYPT" && ssl.status === "created" && before.attachment && await input.verifyPublicTls()) return true;
    if (before.rawSsl !== null) return false;
  }
  const proof = { ...await input.freshProof(), providerRead: absenceProof(before, retained) };
  retained = effect(await rpc("site_static_ssl_admit", { ...scope, p_action: input.action.key, p_action_hash: domainHash(input.action), p_proof: proof }, signal));
  if (retained.state === "completed") return true;
  if (!absent(before) && await reconcile(retained, before)) return true;
  if (retained.admitted !== true || !retained.permit_id) return false;
  const permit = retained.permit_id;
  let marked = false, settling = false, existingSettled = false, existingResult = false;
  try {
    const raw = await client.mutate(input.action, async () => {
      await input.revalidate(); const fresh = await input.freshProof(), observed = await facts();
      if (!absent(observed)) {
        existingResult = await reconcile(retained!, observed);
        if (!observed.attachment) await rpc("site_static_ssl_finish", { p_account_id: access.accountId, p_actor_id: access.actorId,
          p_effect_id: retained!.id, p_permit_id: permit, p_outcome: "not_dispatched", p_task_id: null, p_result: null, p_safe_reason: "SSL_NOT_DISPATCHED" }, signal);
        existingSettled = true; throw new Error("STATIC_SSL_EXISTING_READ_ONLY");
      }
      if (await rpc("site_static_ssl_dispatch", { ...scope, p_effect_id: retained!.id, p_permit_id: permit,
        p_proof: { ...fresh, providerRead: absenceProof(observed, retained) } }, signal) !== true) throw new SiteDomainLaunchError("SITE_DOMAIN_UNAVAILABLE", 503);
      marked = true;
    });
    const response = domainRecord(raw), taskId = positive(response?.id) ? response.id : positive(response?.taskId) ? response.taskId : null;
    if (input.action.key === "attachment" && taskId === null) fail();
    settling = true;
    await rpc("site_static_ssl_finish", { p_account_id: access.accountId, p_actor_id: access.actorId, p_effect_id: retained.id,
      p_permit_id: permit, p_outcome: "accepted", p_task_id: taskId, p_result: taskId === null ? null : { taskId }, p_safe_reason: null }, signal);
  } catch (error) {
    if (existingSettled) return existingResult;
    if (settling) fail();
    const provider = error instanceof DomainRoutingMutationError ? error : null;
    const dispatched = provider ? provider.mutationDispatched : marked;
    const outcome = !dispatched ? "not_dispatched" : provider?.rejectionProof ? "known_rejected" : "unknown";
    const result = outcome === "known_rejected" ? { providerStatus: 429, rejection: provider!.rejectionProof,
      retryNotBefore: provider!.retryNotBefore, observedAt: new Date().toISOString() } : null;
    await rpc("site_static_ssl_finish", { p_account_id: access.accountId, p_actor_id: access.actorId, p_effect_id: retained.id,
      p_permit_id: permit, p_outcome: outcome, p_task_id: null, p_result: result,
      p_safe_reason: outcome === "unknown" ? "SSL_OUTCOME_UNKNOWN" : outcome === "known_rejected" ? "SSL_PROVIDER_RATE_LIMITED" : "SSL_NOT_DISPATCHED" }, signal);
    return false;
  }
  const latest = await current(); return latest ? reconcile(latest) : fail();
}
