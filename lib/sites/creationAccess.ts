import "server-only";
import { isSiteAdminPilotIdentityAllowed } from "./adminPilotAccess";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { ADMIN_USER_IDS } from "@/lib/roles";
import { getApprovedAccountSubscription } from "@/lib/accountBillingSubscriptionServer";
import { requireSiteAccess, SiteApiError, type SiteAccess } from "./access";
import { evaluateSiteCreationAccess, SITE_CREATION_OFFER, type SiteCreationAccessDecision, type SiteCreationSubscription } from "./creationAccessPolicy";

const uuid = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(v);
const timeout = () => AbortSignal.timeout(15_000);

/** Re-read membership, authoritative roles and the owner's actual contract for every sensitive action. */
async function readCreationDecision(accountId: string, actorId: string): Promise<{ access: SiteAccess; decision: SiteCreationAccessDecision }> {
  if (!uuid(accountId) || !uuid(actorId) || !await isSiteAdminPilotIdentityAllowed(accountId, actorId)) throw new SiteApiError("SITE_ACCESS_DENIED", 403);
  const [members, profiles] = await Promise.all([
    supabaseAdmin.from("inrcy_account_members").select("account_id,auth_user_id,role").eq("account_id", accountId).limit(501).abortSignal(timeout()),
    supabaseAdmin.from("profiles").select("user_id,role").in("user_id", [...new Set([accountId, actorId])]).abortSignal(timeout()),
  ]);
  if (members.error || profiles.error || !Array.isArray(members.data) || members.data.length > 500) throw new SiteApiError("SITE_ACCESS_DENIED", 403);
  const actorIsMember = members.data.some(row => row.account_id === accountId && row.auth_user_id === actorId && ["owner", "admin", "member"].includes(String(row.role)));
  if (!actorIsMember) throw new SiteApiError("SITE_ACCESS_DENIED", 403);
  const admin = (id: string) => ADMIN_USER_IDS.some(allowed => allowed === id) || (profiles.data ?? []).some(row => row.user_id === id && row.role === "admin");
  const actorIsAdmin = admin(actorId), accountIsAdmin = admin(accountId);
  const access: SiteAccess = { accountId, actorId, canManageInfrastructure: actorIsAdmin && accountIsAdmin };
  if (access.canManageInfrastructure) return { access, decision: evaluateSiteCreationAccess({ actorIsMember, actorIsAdmin, accountIsAdmin, subscription: null, paidOption: null }) };
  const owners = [...new Set(members.data.filter(row => row.account_id === accountId && row.role === "owner" && uuid(row.auth_user_id)).map(row => String(row.auth_user_id)))];
  if (owners.length !== 1) throw new SiteApiError("SITE_ACCESS_DENIED", 403);
  const ownerId = owners[0];
  let subscription: SiteCreationSubscription | null;
  try {
    const approved = await getApprovedAccountSubscription(accountId, ownerId);
    if (approved) subscription = approved;
    else {
      const { data, error } = await supabaseAdmin.from("subscriptions").select("user_id,plan,status,start_date,end_date").eq("user_id", ownerId).abortSignal(timeout()).maybeSingle();
      if (error || data && data.user_id !== ownerId) throw Error("SUBSCRIPTION_UNAVAILABLE");
      subscription = data;
    }
  } catch { throw new SiteApiError("SITE_ACCESS_DENIED", 403); }
  const base = evaluateSiteCreationAccess({ actorIsMember, actorIsAdmin, accountIsAdmin, subscription, paidOption: null });
  return { access, decision: base };
}

export async function assertSiteCreationAccess(access: SiteAccess): Promise<void> {
  const fresh = await readCreationDecision(access.accountId, access.actorId);
  if (!fresh.decision.allowed) throw new SiteApiError("SITE_PRESTIGE_REQUIRED", 403);
}
export async function requireSiteCreationAccess(request: Request): Promise<SiteAccess> {
  const current = await requireSiteAccess(request);
  const fresh = await readCreationDecision(current.accountId, current.actorId);
  if (!fresh.decision.allowed) throw new SiteApiError("SITE_PRESTIGE_REQUIRED", 403);
  return fresh.access;
}
export async function requireSiteCreationRecoveryAccess(accountId: string, actorId: string): Promise<SiteAccess> {
  const fresh = await readCreationDecision(accountId, actorId);
  if (!fresh.decision.allowed) throw new SiteApiError("SITE_PRESTIGE_REQUIRED", 403);
  return fresh.access;
}
export type SiteCreationAccessState = { ok: true; accountId: string; allowed: boolean; reason: SiteCreationAccessDecision["reason"]; requiredPlan: "prestige"; offer: typeof SITE_CREATION_OFFER };
export async function readSiteCreationAccessState(request: Request): Promise<SiteCreationAccessState> {
  const current = await requireSiteAccess(request), fresh = await readCreationDecision(current.accountId, current.actorId);
  return { ok: true, accountId: current.accountId, ...fresh.decision, offer: SITE_CREATION_OFFER };
}
