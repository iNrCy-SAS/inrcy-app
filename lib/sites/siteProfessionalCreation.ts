import "server-only";
import { siteProfessionalAccountAllowed, siteProfessionalRolloutEnabled } from "./siteProfessionalRollout";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { isSiteAdminPilotAccount } from "./siteAdminPilotPrincipal";

/** Omit the account only for global route and worker availability checks. */
export const professionalSiteCreationEnabled = (accountId?: string) =>
  process.env.INRCY_SITE_PREMIUM_CREATION_ENABLED === "true" &&
    (accountId === undefined ? siteProfessionalRolloutEnabled() : siteProfessionalAccountAllowed(accountId));

/** Deployed private schema, membership and active commercial contract are verified before paid work. */
export async function professionalSiteCreationReady(accountId: string, actorId: string, signal?: AbortSignal): Promise<boolean> {
  if (!professionalSiteCreationEnabled(accountId) || isSiteAdminPilotAccount(accountId)) return false;
  const deadline = AbortSignal.timeout(10000);
  try {
    const result = await supabaseAdmin.rpc("inrcy_pro_site_creation_ready", {p_account_id:accountId,p_actor_id:actorId})
      .abortSignal(signal ? AbortSignal.any([signal,deadline]) : deadline);
    signal?.throwIfAborted();
    return !result.error && result.data === true;
  } catch {
    signal?.throwIfAborted();
    return false;
  }
}
