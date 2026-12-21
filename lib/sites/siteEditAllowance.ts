import "server-only";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { SiteApiError, type SiteAccess } from "./access";
import { isSiteAdminPilotAccount } from "./siteAdminPilotPrincipal";

import { SITE_EDIT_CREDITS, SITE_SEO_CREDITS, SITE_PAGE_CREDITS, siteGenerationCredits } from "./siteCreditPricing";

// Replaying a stored proposal can supply only its original actor and account.
type Actor = Pick<SiteAccess,"accountId"|"actorId"> & Partial<Pick<SiteAccess,"canManageInfrastructure">>;
function verifiedPilotOwner(access: Actor) {
  return access.canManageInfrastructure === true && isSiteAdminPilotAccount(access.accountId) && access.actorId === access.accountId;
}
// Only for servers awaiting the wallet migration. Historical quotes keep their unit.
const legacySiteCredits = { generationCost:40, editCost:1 };
export type SiteAiEditWindow = { wallet?:"studio"; unlimited?:boolean; limit:number; remaining:number; nextEligibleAt:string|null; generationCost:number; editCost:number };
export async function readSiteEditAllowance(access: SiteAccess, signal: AbortSignal): Promise<SiteAiEditWindow|null> {
  const {data:row,error} = await supabaseAdmin.rpc("inrcy_site_workspace_edit_window",{
    p_account_id:access.accountId,p_actor_id:access.actorId,
  }).abortSignal(AbortSignal.any([signal,AbortSignal.timeout(8000)]));
  signal.throwIfAborted();
  if (error?.message === "SITE_ACCESS_DENIED" || error?.message === "SITE_ADMIN_PILOT_SCOPE_DENIED") throw new SiteApiError("SITE_ACCESS_DENIED",403);
  if (error || !row || row.accountId !== access.accountId || row.unlimited !== undefined && typeof row.unlimited !== "boolean" || !Number.isSafeInteger(row.limit) || row.limit < 0
    || !Number.isSafeInteger(row.remaining) || row.wallet !== 'studio' && (row.remaining < 0 || row.remaining > row.limit || !row.limit)
    || (row.resetsAt !== null && (typeof row.resetsAt !== "string" || !Number.isFinite(Date.parse(row.resetsAt))))) return null;
  if (row.wallet !== undefined && row.wallet !== "studio") return null;
  if (row.unlimited === true) {
    // Both the freshly verified server identity and the account-scoped ledger must agree.
    if (!verifiedPilotOwner(access)) return null;
    return {...(row.wallet === "studio" && {wallet:"studio" as const}),unlimited:true,limit:row.limit,remaining:row.remaining,nextEligibleAt:null,generationCost:0,editCost:0};
  }
  return {
    unlimited:false,limit:row.limit,remaining:Math.max(0,row.remaining),
    nextEligibleAt:row.resetsAt === null ? null : new Date(row.resetsAt).toISOString(),
    ...(row.wallet === "studio"
      ? {wallet:"studio" as const,generationCost:siteGenerationCredits(4),editCost:SITE_EDIT_CREDITS}
      : legacySiteCredits),
  };
}

export async function siteEditOperation(access: Actor, key: string, inputHash: string, event: "reserve"|"release"|"complete", cost:number=SITE_EDIT_CREDITS) {
  if (cost !== SITE_EDIT_CREDITS && cost !== SITE_SEO_CREDITS && cost !== SITE_PAGE_CREDITS) throw new SiteApiError("SITE_INVALID_REQUEST",400);
  const args={p_account_id:access.accountId,p_actor_id:access.actorId,p_key:key,p_input_hash:inputHash,p_event:event};
  // Both SQL versions independently verify the pilot owner and record a zero-cost
  // operation through the five-argument RPC. Paid calls always carry their exact
  // price, including when a database has not yet migrated to the new tariff.
  const {data:row,error} = await supabaseAdmin.rpc("inrcy_site_workspace_edit_operation",
    verifiedPilotOwner(access) ? args : {...args,p_cost:cost},
  ).abortSignal(AbortSignal.timeout(10000));
  if (error?.message === "SITE_EDIT_WINDOW_EXHAUSTED") throw new SiteApiError("SITE_AI_EDITS_EXHAUSTED",429);
  if (error?.message === "SITE_EDIT_WINDOW_CONFLICT") throw new SiteApiError("SITE_CHANGE_STATE_CONFLICT",409);
  if (error?.message === "SITE_WORKSPACE_PATH_CONFLICT") throw new SiteApiError("SITE_WORKSPACE_PATH_CONFLICT",409);
  if (error?.message === "SITE_ACCESS_DENIED" || error?.message === "SITE_ADMIN_PILOT_SCOPE_DENIED") throw new SiteApiError("SITE_ACCESS_DENIED",403);
  if (error || !row || typeof row.claimed !== "boolean" || !["reserved","completed","released"].includes(row.state)) throw new SiteApiError("SITE_STORAGE_UNAVAILABLE",503);
  return {claimed:row.claimed as boolean,state:row.state as "reserved"|"completed"|"released"};
}
