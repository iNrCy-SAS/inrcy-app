import "server-only";
import { siteProfessionalAccountAllowed, siteProfessionalRolloutEnabled } from "./siteProfessionalRollout";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getApprovedAccountSubscription } from "@/lib/accountBillingSubscriptionServer";
import { getCurrentInrcyAccountScope } from "@/lib/multicompte/server";
import { isSiteAdminPilotAccount } from "./siteAdminPilotPrincipal";
import { isSiteAdminPilotConfigured, isSiteAdminPilotIdentityAllowed } from "./adminPilotAccess";
import { evaluateSiteCreationAccess } from "./creationAccessPolicy";

const uuid = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(value);
export { siteProfessionalRolloutEnabled } from "./siteProfessionalRollout";

/** Re-read the current establishment's membership and exact payer contract, including on behalf of deferred work. */
export async function siteProfessionalAccess(accountId: string, actorId: string, signal?: AbortSignal): Promise<boolean> {
  signal?.throwIfAborted();
  if (!siteProfessionalAccountAllowed(accountId) || !uuid(accountId) || !uuid(actorId) || isSiteAdminPilotAccount(accountId)) return false;
  const timeout = signal ? AbortSignal.any([signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000);
  try {
    const membership = () => supabaseAdmin.from("inrcy_account_members").select("account_id,auth_user_id,role,is_default").eq("account_id", accountId);
    const [actor, owner] = await Promise.all([
      membership().eq("auth_user_id", actorId).limit(2).abortSignal(timeout),
      membership().eq("role", "owner").limit(2).abortSignal(timeout),
    ]);
    if (actor.error || actor.data?.length !== 1 || actor.data[0].account_id !== accountId || actor.data[0].auth_user_id !== actorId
      || !["owner", "admin", "member"].includes(actor.data[0].role) || owner.error || owner.data?.length !== 1
      || owner.data[0].account_id !== accountId || owner.data[0].role !== "owner" || !uuid(owner.data[0].auth_user_id)) return false;
    const payer = owner.data[0].auth_user_id;
    let subscription = await getApprovedAccountSubscription(accountId, payer);
    if (!subscription) {
      if (owner.data[0].is_default !== true) return false;
      const legacy = await supabaseAdmin.from("subscriptions").select("user_id,plan,app_edition,status,start_date,end_date")
        .eq("user_id", payer).abortSignal(timeout).maybeSingle();
      if (legacy.error || !legacy.data || legacy.data.user_id !== payer) return false;
      subscription = legacy.data;
    }
    timeout.throwIfAborted();
    return evaluateSiteCreationAccess({actorIsMember:true, actorIsAdmin:false, accountIsAdmin:false, subscription, paidOption:null}).allowed;
  } catch { signal?.throwIfAborted(); return false; }
}

export async function canOpenSiteWorkspace(accountId: string, actorId: string): Promise<boolean> {
  return await isSiteAdminPilotIdentityAllowed(accountId, actorId) || await siteProfessionalAccess(accountId, actorId);
}

export async function readCurrentSiteWorkspaceIdentity() {
  if (!isSiteAdminPilotConfigured() && !siteProfessionalRolloutEnabled()) return null;
  try {
    const current = await getCurrentInrcyAccountScope();
    if (!current) return null;
    const accountId = current.scope.activeAccount.id, actorId = current.user.id;
    return await canOpenSiteWorkspace(accountId, actorId) ? { accountId, actorId } : null;
  } catch { return null; }
}
