import "server-only";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { isSiteAdminPilotIdentityAllowed } from "./adminPilotAccess";
import { requireSiteAccess, SiteApiError, type SiteAccess } from "./access";
import { SITE_CREATION_OFFER, type SiteCreationAccessDecision } from "./creationAccessPolicy";
import { professionalSiteCreationReady } from "./siteProfessionalCreation";
import { isSiteAdminPilotAccount } from "./siteAdminPilotPrincipal";
import { siteProfessionalPublicationEnabled } from "./siteProfessionalPublicationPolicy";
import { readSiteEditAllowance, type SiteAiEditWindow } from "./siteEditAllowance";

type RecoveryAccessOptions = { signal?: AbortSignal; infrastructureOnly?: boolean; professionalCreation?: boolean };

/** Re-read the exact establishment and commercial right after waiting on a lease or a provider.
 * Legacy infrastructure workers retain their dedicated administrator scope. */
export async function requireSiteCreationRecoveryAccess(accountId: string, actorId: string, options: RecoveryAccessOptions = {}): Promise<SiteAccess> {
  const { signal } = options;
  if (options.professionalCreation && !options.infrastructureOnly && !isSiteAdminPilotAccount(accountId)) {
    if (await professionalSiteCreationReady(accountId,actorId,signal)) return {accountId,actorId,canManageInfrastructure:false};
    throw new SiteApiError("SITE_ACCESS_DENIED",403);
  }
  if (!await isSiteAdminPilotIdentityAllowed(accountId, actorId, signal)) throw new SiteApiError("SITE_ACCESS_DENIED", 403);
  const deadline = signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000);
  const [members, profiles] = await Promise.all([
    supabaseAdmin.from("inrcy_account_members").select("account_id,auth_user_id,role,is_default").eq("account_id", accountId).eq("auth_user_id", actorId).limit(2).abortSignal(deadline),
    supabaseAdmin.from("profiles").select("user_id,role").in("user_id", [actorId]).abortSignal(deadline),
  ]);
  deadline.throwIfAborted();
  const member = members.data?.[0], profile = profiles.data?.[0];
  if (members.error || members.data?.length !== 1 || member?.account_id !== accountId || member?.auth_user_id !== actorId || member?.role !== "owner" || member.is_default !== true
    || profiles.error || profiles.data?.length !== 1 || profile?.user_id !== actorId || profile?.role !== "admin") throw new SiteApiError("SITE_ACCESS_DENIED", 403);
  return { accountId, actorId, canManageInfrastructure: true };
}

export async function assertSiteCreationAccess(access: SiteAccess): Promise<void> {
  await requireSiteCreationRecoveryAccess(access.accountId, access.actorId);
}
export async function requireSiteCreationAccess(request: Request): Promise<SiteAccess> {
  const current = await requireSiteAccess(request);
  return requireSiteCreationRecoveryAccess(current.accountId, current.actorId, { signal: request.signal, professionalCreation: !current.canManageInfrastructure });
}
export type SiteGenerationWindow = { available: boolean; nextEligibleAt: string | null; pending: boolean; reason:"pending"|"cooldown"|"insufficient_credits"|null };
export type SiteCreationAccessState = SiteCreationAccessDecision & { ok: true; accountId: string; entitled: boolean; canPublishTechnical: boolean; canSelectDomain: boolean; canManageDomains: boolean; canPurchaseDomains: boolean; offer: typeof SITE_CREATION_OFFER; generationWindow: SiteGenerationWindow | null; aiEdits: SiteAiEditWindow | null };

/** Availability is advisory in the studio. The database enforces it in journal admission. */
export async function readGenerationWindow(access: SiteAccess, signal: AbortSignal): Promise<Omit<SiteGenerationWindow,"reason"> | null> {
  const {data: row,error} = await supabaseAdmin.rpc("inrcy_site_workspace_generation_window",{
    p_account_id:access.accountId,p_actor_id:access.actorId,
  }).abortSignal(AbortSignal.any([signal,AbortSignal.timeout(8000)]));
  signal.throwIfAborted();
  if (error?.message === "SITE_ACCESS_DENIED" || error?.message === "SITE_ADMIN_PILOT_SCOPE_DENIED") throw new SiteApiError("SITE_ACCESS_DENIED",403);
  if (error || !row || row.accountId !== access.accountId || typeof row.available !== "boolean" || typeof row.pending !== "boolean"
    || row.available && row.pending || (row.nextEligibleAt !== null && (typeof row.nextEligibleAt !== "string" || !Number.isFinite(Date.parse(row.nextEligibleAt))))
    || !row.available && !row.pending && row.nextEligibleAt === null) return null;
  return {available:row.available,nextEligibleAt:row.nextEligibleAt === null ? null : new Date(row.nextEligibleAt).toISOString(),pending:row.pending};
}

async function readDomainAccess(current: SiteAccess, allowed: boolean, signal: AbortSignal) {
  if (current.canManageInfrastructure) return { canManageDomains: true, canPurchaseDomains: true };
  if (!allowed || !siteProfessionalPublicationEnabled()) return { canManageDomains: false, canPurchaseDomains: false };
  const domains = await import("./siteProfessionalDomains");
  const canManageDomains = await domains.siteDomainOwnerReady(current, signal);
  return { canManageDomains, canPurchaseDomains: canManageDomains && await domains.professionalPurchaseConfigured() };
}

export async function readSiteCreationAccessState(request: Request): Promise<SiteCreationAccessState> {
  const current = await requireSiteAccess(request);
  if (current.canManageInfrastructure) await requireSiteCreationRecoveryAccess(current.accountId, current.actorId, { signal: request.signal });
  const allowed = current.canManageInfrastructure || await professionalSiteCreationReady(current.accountId,current.actorId,request.signal);
  const [timing,aiEdits,{canManageDomains,canPurchaseDomains}] = await Promise.all([
    allowed ? readGenerationWindow(current,request.signal) : null,
    readSiteEditAllowance(current,request.signal),
    readDomainAccess(current,allowed,request.signal),
  ]);
  let generationWindow: SiteGenerationWindow | null = null;
  if (timing && aiEdits) {
    const insufficient = !aiEdits.unlimited && aiEdits.remaining < aiEdits.generationCost;
    const reason = timing.pending ? "pending" : !aiEdits.unlimited && !timing.available ? "cooldown" : insufficient ? "insufficient_credits" : null;
    const dates = [timing.nextEligibleAt,insufficient ? aiEdits.nextEligibleAt : null].filter((date):date is string=>date!==null);
    generationWindow = {available:reason === null,reason,pending:timing.pending,nextEligibleAt:timing.pending || aiEdits.unlimited ? null : dates.sort().at(-1) ?? null};
  }
  return { ok: true, accountId: current.accountId, entitled: true, allowed, generationWindow, aiEdits, canPublishTechnical: current.canManageInfrastructure || allowed && siteProfessionalPublicationEnabled(), canSelectDomain: allowed, canManageDomains, canPurchaseDomains,
    reason: current.canManageInfrastructure ? "internal_admin" : allowed ? "premium" : "deployment_pending", requiredPlan: "premium", offer: SITE_CREATION_OFFER };
}
