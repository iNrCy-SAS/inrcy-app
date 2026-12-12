import "server-only";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { isSiteAdminPilotIdentityAllowed } from "./adminPilotAccess";
import { requireSiteAccess, SiteApiError, type SiteAccess } from "./access";
import { SITE_CREATION_OFFER, type SiteCreationAccessDecision } from "./creationAccessPolicy";
import { professionalSiteCreationReady } from "./siteProfessionalCreation";
import { isSiteAdminPilotAccount } from "./siteAdminPilotPrincipal";
import { siteProfessionalPublicationEnabled } from "./siteProfessionalPublicationPolicy";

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
export type SiteCreationAccessState = SiteCreationAccessDecision & { ok: true; accountId: string; entitled: boolean; canPublishTechnical: boolean; canManageDomains: boolean; offer: typeof SITE_CREATION_OFFER };

export async function readSiteCreationAccessState(request: Request): Promise<SiteCreationAccessState> {
  const current = await requireSiteAccess(request);
  if (current.canManageInfrastructure) await requireSiteCreationRecoveryAccess(current.accountId, current.actorId, { signal: request.signal });
  const allowed = current.canManageInfrastructure || await professionalSiteCreationReady(current.accountId,current.actorId,request.signal);
  return { ok: true, accountId: current.accountId, entitled: true, allowed, canPublishTechnical: current.canManageInfrastructure || allowed && siteProfessionalPublicationEnabled(), canManageDomains: current.canManageInfrastructure,
    reason: current.canManageInfrastructure ? "internal_admin" : allowed ? "premium" : "deployment_pending", requiredPlan: "premium", offer: SITE_CREATION_OFFER };
}
