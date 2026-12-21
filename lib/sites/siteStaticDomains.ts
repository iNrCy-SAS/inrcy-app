import "server-only";
import { siteAdminDatabase } from "./siteAdminDatabase";
import { requireSiteCreationAccess, requireSiteCreationRecoveryAccess } from "./creationAccess";
import type { SiteAccess } from "./access";
import { SiteDomainLaunchError, type SiteDomainLaunch } from "./domainLaunchContracts";
import { createDomainChallenge, domainHash, domainRecord, domainUuid, publicDomain } from "./domainLaunchState";
import { createOvhDomainClient, planDomainRouting, parseDomainRoutingPlan, assertDomainRoutingBefore, routingActionApplied,
  type DomainRoutingPlan, type DomainRoutingStep, type DomainRouteTarget } from "./ovhDomainRouting";
import { resolveDomainOwnership, resolveDomainRouting } from "./domainLaunchNetwork";
import { readOvhDomainConfiguration } from "./ovhDomainConfiguration";
import { getOvhConfigurationStatus } from "./ovh";
import { getStaticHost, readStaticHosts } from "./siteStaticHost";
import { readStaticState } from "./siteStaticStore";
import { publishStaticDomainRelease } from "./siteStaticPublishing";
import { auditStaticDomainPublication, verifyStaticDomainIdentity } from "./siteStaticAudit";
import { advanceStaticDomainSsl } from "./siteStaticSsl";
import type { StaticPublicationRow, StaticSiteRow } from "./siteStaticContracts";
import { readIncludedDomainAttestation } from "./domainRegistrationService";
import { pilotDemo } from "./sitePilotDemo";

type DomainRow = {
  id: string; account_id: string; actor_id: string; site_id: string; initial_publication_id: string; project_hash: string;
  idempotency_key: string; domain: string; public_url: string; mode: "existing" | "choose" | "ai";
  challenge_name: string; challenge_value: string; ownership_verified_at: string | null; phase: string;
  purchase_claimed?: boolean; safe_status: SiteDomainLaunch["status"]; route_plan: DomainRoutingPlan | null; routing_steps: DomainRoutingStep[];
  instructions: SiteDomainLaunch["instructions"]; stage_key: string; activate_key: string;
  stage_publication_id: string | null; activation_publication_id: string | null;
  stage_verification_hash: string | null; verification_hash: string | null; version: number; updated_at: string;
};
const COLUMNS = "id,account_id,actor_id,site_id,initial_publication_id,project_hash,idempotency_key,domain,public_url,mode,challenge_name,challenge_value,ownership_verified_at,phase,safe_status,route_plan,routing_steps,instructions,stage_key,activate_key,stage_publication_id,activation_publication_id,stage_verification_hash,verification_hash,version,updated_at";
function unavailable(): never { throw new SiteDomainLaunchError("SITE_DOMAIN_UNAVAILABLE", 503); }
function conflict(): never { throw new SiteDomainLaunchError("SITE_DOMAIN_CONFLICT"); }
const scope = (access: SiteAccess) => ({ p_account_id: access.accountId, p_actor_id: access.actorId });
async function rpc(name: string, args: Record<string, unknown>, signal: AbortSignal) {
  signal.throwIfAborted(); const result = await siteAdminDatabase.rpc(name, args).abortSignal(signal);
  if (result.error) {
    if (["SITE_DOMAIN_CONFLICT", "SITE_DOMAIN_NOT_PREPARED", "SITE_DOMAIN_INVALID_REQUEST"].includes(result.error.message))
      throw new SiteDomainLaunchError(result.error.message as "SITE_DOMAIN_CONFLICT");
    unavailable();
  }
  return result.data as unknown;
}
function parse(value: unknown, access: SiteAccess): DomainRow {
  const row = domainRecord(value);
  if (!row || row.account_id !== access.accountId || row.actor_id !== access.actorId || !Number.isSafeInteger(row.version) || Number(row.version) < 1
    || !Array.isArray(row.routing_steps) || !Array.isArray(row.instructions) || row.public_url !== `https://${publicDomain(row.domain)}/`) unavailable();
  for (const key of ["id", "site_id", "initial_publication_id", "idempotency_key", "stage_key", "activate_key"]) domainUuid(row[key]);
  return row as unknown as DomainRow;
}
async function read(access: SiteAccess, signal: AbortSignal, id?: string): Promise<DomainRow | null> {
  let query = siteAdminDatabase.from("site_static_domain_launches").select(access.canManageInfrastructure ? COLUMNS : COLUMNS + ",purchase_claimed").eq("account_id", access.accountId).eq("actor_id", access.actorId).neq("phase", "cancelled");
  if (id) query = query.eq("id", id);
  const result = await query.order("created_at", { ascending: false }).limit(1).abortSignal(signal).maybeSingle();
  if (result.error) unavailable(); return result.data ? parse(result.data, access) : null;
}
async function save(access: SiteAccess, row: DomainRow, patch: Record<string, unknown>, signal: AbortSignal): Promise<DomainRow> {
  const version = await rpc("site_static_domain_save", { ...scope(access), p_id: row.id, p_version: row.version, p_patch: patch }, signal);
  const saved = await read(access, signal, row.id); if (!saved || saved.version !== version) conflict(); return saved;
}
async function dto(access: SiteAccess, row: DomainRow, signal: AbortSignal): Promise<SiteDomainLaunch> {
  let projectHash = row.project_hash, publicationId = row.initial_publication_id;
  if (row.phase === "live") {
    let state = await readStaticState(access, signal);
    if (state.site?.current_publication_id && state.publication?.id !== state.site.current_publication_id)
      state = await readStaticState(access, signal, state.site.current_publication_id);
    if (!state.site || state.site.id !== row.site_id || !state.publication || state.publication.status !== "applied"
      || state.site.current_publication_id !== state.publication.id || !state.publication.indexable || state.publication.base_url !== row.public_url) conflict();
    projectHash = state.publication.project_hash; publicationId = state.publication.id;
  }
  const purchasePending = !access.canManageInfrastructure && row.mode !== "existing" && !row.ownership_verified_at;
  return { id: row.id, domain: row.domain, publicUrl: row.public_url, projectHash, publicationId, mode: row.mode,
    canCancel: !row.purchase_claimed && row.phase === "prepared" && !row.ownership_verified_at && !row.route_plan && !row.routing_steps.length,
    status: row.safe_status, updatedAt: row.updated_at, ownership: row.ownership_verified_at ? "verified" : "unverified", live: row.phase === "live",
    verification: purchasePending || row.ownership_verified_at && row.safe_status !== "needs_attention" ? null : { type: "TXT", name: row.challenge_name, value: row.challenge_value }, instructions: row.instructions };
}
function configured() {
  try { return readStaticHosts().length > 0 && getOvhConfigurationStatus(readOvhDomainConfiguration()).ready; } catch { return false; }
}
/** Only the account-scoped registrar service can supply this alternative to public TXT. */
function includedDomainOwned(value: unknown, access: SiteAccess, row: DomainRow, now = Date.now()): boolean {
  const proof = domainRecord(value);
  if (!proof || proof.accountId !== access.accountId || proof.launchId !== row.id || proof.domain !== row.domain
    || !Number.isSafeInteger(proof.orderId) || Number(proof.orderId) < 1
    || typeof proof.contactHash !== "string" || !/^[a-f0-9]{64}$/u.test(proof.contactHash)
    || typeof proof.proofHash !== "string" || !/^[a-f0-9]{64}$/u.test(proof.proofHash)
    || typeof proof.observedAt !== "string" || typeof proof.registeredAt !== "string" || typeof proof.expiresAt !== "string") return false;
  const observed = Date.parse(proof.observedAt), registered = Date.parse(proof.registeredAt), expires = Date.parse(proof.expiresAt);
  return Number.isFinite(observed) && observed >= now - 30000 && observed <= now + 5000
    && Number.isFinite(registered) && registered <= observed + 5000 && Number.isFinite(expires) && expires > now;
}
async function checkOwner(access: SiteAccess, signal: AbortSignal, purchase = false) {
  if (!access.canManageInfrastructure) {
    const { requireSiteDomainOwner } = await import("./siteProfessionalDomains");
    await requireSiteDomainOwner(access, signal, purchase);
  }
}
async function requestAccess(request: Request, purchase = false) {
  const access = await requireSiteCreationAccess(request);
  await checkOwner(access, request.signal, purchase);
  const revalidate = async () => { request.signal.throwIfAborted(); const current = await requireSiteCreationAccess(request);
    if (current.accountId !== access.accountId || current.actorId !== access.actorId || current.canManageInfrastructure !== access.canManageInfrastructure) conflict();
    await checkOwner(current, request.signal, purchase); };
  return { access, revalidate };
}
export async function readStaticDomainState(request: Request) {
  const { access, revalidate } = await requestAccess(request), row = await read(access, request.signal);
  await revalidate(); return { ok: true, accountId: access.accountId, launch: row ? await dto(access, row, request.signal) : null, launchAllowed: configured() };
}
export async function prepareStaticDomain(request: Request, body: Record<string, unknown>) {
  if (Object.keys(body).some(key => !["action", "domain", "mode", "idempotencyKey", "publicationId"].includes(key))
    || !["existing", "choose", "ai"].includes(String(body.mode))) throw new SiteDomainLaunchError("SITE_DOMAIN_INVALID_REQUEST", 400);
  const { access, revalidate } = await requestAccess(request, body.mode !== "existing"), domain = publicDomain(body.domain), key = domainUuid(body.idempotencyKey);
  if (body.mode !== "existing" && !access.canManageInfrastructure && !await (await import("./siteProfessionalDomains")).professionalPurchaseConfigured())
    throw new SiteDomainLaunchError("SITE_DOMAIN_CONFIGURATION_REQUIRED", 503);
  if (("_inrcy-verification." + domain).length > 253) throw new SiteDomainLaunchError("SITE_DOMAIN_INVALID_REQUEST", 400);
  const publicationId = domainUuid(body.publicationId), state = await readStaticState(access, request.signal, publicationId);
  if (!state.site || !state.publication || state.publication.status !== "applied" || state.site.current_publication_id !== publicationId) conflict();
  const demo = pilotDemo(access.accountId, state.publication.project_hash);
  if (demo && (body.mode !== "existing" || domain !== demo.domain)) conflict();
  await revalidate();
  const id = await rpc("site_static_domain_begin", { ...scope(access), p_site_id: state.site.id, p_publication_id: publicationId,
    p_idempotency_key: key, p_domain: domain, p_mode: body.mode, p_challenge_value: createDomainChallenge(access.accountId, key, domain).value }, request.signal);
  const row = await read(access, request.signal, domainUuid(id)); if (!row) unavailable();
  await revalidate(); return { ok: true, accountId: access.accountId, launch: await dto(access, row, request.signal), launchAllowed: configured() };
}
export async function advanceStaticDomain(request: Request, body: Record<string, unknown>) {
  if (Object.keys(body).some(key => !["action", "id"].includes(key))) throw new SiteDomainLaunchError("SITE_DOMAIN_INVALID_REQUEST", 400);
  const { access, revalidate } = await requestAccess(request), id = domainUuid(body.id);
  const launch = await advance(access, id, request.signal, revalidate);
  return { ok: true, accountId: access.accountId, launch, launchAllowed: configured() };
}
export async function cancelStaticDomain(request: Request, body: Record<string, unknown>) {
  if (Object.keys(body).some(key => !["action", "id"].includes(key))) throw new SiteDomainLaunchError("SITE_DOMAIN_INVALID_REQUEST", 400);
  const {access, revalidate} = await requestAccess(request);
  const row = await read(access, request.signal, domainUuid(body.id));
  if (!row || row.phase !== "prepared" || row.ownership_verified_at || row.route_plan || row.routing_steps.length) conflict();
  await revalidate();
  const cancelled = await rpc("site_static_domain_cancel", { ...scope(access), p_id: row.id, p_version: row.version }, request.signal);
  if (cancelled !== true) conflict();
  return { ok: true, accountId: access.accountId, launch: null, launchAllowed: configured() };
}
export async function recoverStaticDomain(accountId: string, actorId: string, launchId: string, signal: AbortSignal) {
  const verify = async () => {
    const access = await requireSiteCreationRecoveryAccess(accountId, actorId, { signal, professionalCreation: true });
    await checkOwner(access, signal);
    return access;
  };
  return advance(await verify(), domainUuid(launchId), signal, async () => { await verify(); });
}
async function advance(access: SiteAccess, id: string, signal: AbortSignal, revalidate: () => Promise<void>): Promise<SiteDomainLaunch> {
  let row = await read(access, signal, id); if (!row) conflict();
  const initial = await readStaticState(access, signal, row.initial_publication_id);
  if (!initial.site || !initial.publication || initial.site.id !== row.site_id || initial.publication.status !== "applied"
    || initial.publication.project_hash !== row.project_hash) conflict();
  const site: StaticSiteRow = initial.site, publication: StaticPublicationRow = initial.publication;
  const demo = pilotDemo(access.accountId, publication.project_hash);
  if (demo && (row.mode !== "existing" || row.domain !== demo.domain)) conflict();
  const host = getStaticHost(site.host_id);
  const target: DomainRouteTarget = { serviceName: host.hostingKey, documentRoot: host.getDocumentRoot(site.id), technicalUrl: new URL(host.endpoint).origin + "/",
    domain: row.domain, staticSite: { id: site.id, platformRoot: host.platformRoot } };
  const client = createOvhDomainClient(target, undefined, { signal });
  const update = async (patch: Record<string, unknown>) => { await revalidate(); row = await save(access, row!, patch, signal); };
  const own = async () => {
    if (["choose", "ai"].includes(row!.mode)) {
      try {
        await revalidate();
        const proof = await readIncludedDomainAttestation(access, { launchId: row!.id, domain: row!.domain }, signal);
        await revalidate();
        if (includedDomainOwned(proof, access, row!)) return true;
      } catch {
        // A provider refusal cannot become ownership. A fresh role revocation or abort still stops work.
        signal.throwIfAborted(); await revalidate();
      }
      if (!access.canManageInfrastructure) return false;
    }
    return resolveDomainOwnership(row!.challenge_name, row!.challenge_value, signal);
  };
  const pending = async (status: SiteDomainLaunch["status"]) => { await update({ safe_status: status }); return dto(access, row!, signal); };
  const currentPublication = async (publicationId: string) => {
    const value = await readStaticState(access, signal, publicationId); if (!value.publication || value.publication.site_id !== site.id) conflict(); return value.publication;
  };
  if (row.phase === "live") {
    let current = await readStaticState(access, signal);
    if (current.site?.current_publication_id && current.publication?.id !== current.site.current_publication_id)
      current = await readStaticState(access, signal, current.site.current_publication_id);
    if (!current.publication) conflict();
    await auditStaticDomainPublication(row.public_url, current.publication, signal); return dto(access, row, signal);
  }
  if (!await own()) return pending(row.ownership_verified_at ? "needs_attention" :
    !access.canManageInfrastructure && row.mode !== "existing" ? "needs_registration" : "needs_verification");
  if (!row.ownership_verified_at) await update({ ownership_verified_at: new Date().toISOString(), safe_status: "preparing" });
  if (!row.route_plan) {
    await revalidate(); const plan = await planDomainRouting(target, client); await revalidate();
    await update({ route_plan: plan, phase: "routing_requested", safe_status: "preparing" });
  }
  const plan = parseDomainRoutingPlan(row.route_plan!, target);
  const waitingForDns = async () => {
    await update({ safe_status: "waiting_dns", instructions: plan.zone ? [] : [
      ...(plan.externalControl ? [{ type: "TXT", ...plan.externalControl }] : []),
      { type: "A", name: row!.domain, value: plan.ipv4 }, ...(plan.ipv6 ? [{ type: "AAAA", name: row!.domain, value: plan.ipv6 }] : []),
    ] });
    return dto(access, row!, signal);
  };
  if (row.phase === "routing_requested") {
    if (!plan.zone && !await resolveDomainRouting(plan, signal)) return waitingForDns();
    for (const action of plan.actions) {
      const requestHash = domainHash(action), step = row.routing_steps.find(item => item.key === action.key);
      if (step && step.requestHash !== requestHash) conflict();
      if (step?.status === "applied") continue;
      if (["attachment", "ssl"].includes(action.key)) {
        if (!await resolveDomainRouting(plan, signal)) return waitingForDns();
        if (!step) await update({ routing_steps: [...row.routing_steps, { key: action.key, requestHash, status: "requested" }] });
        const freshProof = async () => {
          await revalidate(); const ownershipVerified = await own(), routingVerified = await resolveDomainRouting(plan, signal);
          if (!ownershipVerified || !routingVerified) throw new SiteDomainLaunchError("SITE_DOMAIN_OWNERSHIP_REQUIRED");
          return { domain: row!.domain, routeFingerprint: plan.fingerprint, registeredDomain: plan.sslBudgetScope,
            ownershipVerified, routingVerified, observedAt: new Date().toISOString() };
        };
        const applied = await advanceStaticDomainSsl({ access, launchId: row.id, plan, action, signal, client, revalidate, freshProof,
          verifyPublicTls: () => verifyStaticDomainIdentity(row!.public_url, publication, signal) });
        if (!applied) {
          await update({ safe_status: "waiting_tls", instructions: [] });
          return dto(access, row, signal);
        }
      } else if (step) {
        if (!await routingActionApplied(action, plan, client)) throw new SiteDomainLaunchError("SITE_DOMAIN_RECONCILIATION_REQUIRED");
      } else {
        await revalidate(); if (!await own()) throw new SiteDomainLaunchError("SITE_DOMAIN_OWNERSHIP_REQUIRED");
        await assertDomainRoutingBefore(action, plan, client);
        await update({ routing_steps: [...row.routing_steps, { key: action.key, requestHash, status: "requested" }] });
        await revalidate(); if (!await own()) throw new SiteDomainLaunchError("SITE_DOMAIN_OWNERSHIP_REQUIRED");
        await client.mutate(action); await revalidate();
        if (action.key !== "refresh" && !await routingActionApplied(action, plan, client)) return pending("waiting_dns");
      }
      await update({ routing_steps: row.routing_steps.map(item => item.key === action.key ? { ...item, status: "applied" } : item) });
    }
    if (!await verifyStaticDomainIdentity(row.public_url, publication, signal)) return pending("waiting_tls");
    await update({ phase: "routing_verified", instructions: [], safe_status: "preparing" });
  }
  if (row.phase === "routing_verified") await update({ phase: "staging", safe_status: "preparing" });
  // An interrupted publication may resume much later. HTTPS on one address
  // cannot establish that the full DNS route still matches the approved plan.
  if ((row.phase === "staging" || row.phase === "staged") && !await resolveDomainRouting(plan, signal)) return waitingForDns();
  if (row.phase === "staging") {
    const staged = await publishStaticDomainRelease(access, { siteId: site.id, project: publication.project, idempotencyKey: row.stage_key,
      expectedVersion: publication.version, baseUrl: row.public_url, indexable: false }, signal, revalidate);
    if (staged.publication?.status !== "applied") return pending("preparing");
    await update({ phase: "staged", stage_publication_id: staged.publication.id, instructions: [], safe_status: "preparing" });
  }
  if (row.phase === "staged") {
    if (!row.stage_publication_id) conflict();
    const staged = await currentPublication(row.stage_publication_id);
    const proof = await auditStaticDomainPublication(row.public_url, staged, signal);
    await update({ phase: "activating", stage_verification_hash: proof, instructions: [], safe_status: "preparing" });
  }
  if (row.phase === "activating") {
    if (!row.stage_publication_id) conflict();
    const staged = await currentPublication(row.stage_publication_id);
    if (!await own()) return pending("needs_attention");
    if (!await resolveDomainRouting(plan, signal)) return waitingForDns();
    const activated = await publishStaticDomainRelease(access, { siteId: site.id, project: publication.project, idempotencyKey: row.activate_key,
      expectedVersion: staged.version, baseUrl: row.public_url, indexable: true }, signal, revalidate);
    if (activated.publication?.status !== "applied") return pending("preparing");
    const proof = await auditStaticDomainPublication(row.public_url, await currentPublication(activated.publication.id), signal);
    await update({ phase: "live", safe_status: "live", instructions: [], activation_publication_id: activated.publication.id, verification_hash: proof });
  }
  return dto(access, row, signal);
}
