import "server-only";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { SiteApiError, type SiteAccess } from "./access";

type Actor = Pick<SiteAccess,"accountId"|"actorId">;
export const SITE_GLOBAL_CREDITS = 40;
export const SITE_EDIT_CREDITS = 1;
export type SiteAiEditWindow = { limit:number; remaining:number; nextEligibleAt:string|null; generationCost:number; editCost:number };
export async function readSiteEditAllowance(access: Actor, signal: AbortSignal): Promise<SiteAiEditWindow|null> {
  const {data:row,error} = await supabaseAdmin.rpc("inrcy_site_workspace_edit_window",{
    p_account_id:access.accountId,p_actor_id:access.actorId,
  }).abortSignal(AbortSignal.any([signal,AbortSignal.timeout(8000)]));
  signal.throwIfAborted();
  if (error?.message === "SITE_ACCESS_DENIED" || error?.message === "SITE_ADMIN_PILOT_SCOPE_DENIED") throw new SiteApiError("SITE_ACCESS_DENIED",403);
  if (error || !row || row.accountId !== access.accountId || !Number.isSafeInteger(row.limit) || row.limit < 1
    || !Number.isSafeInteger(row.remaining) || row.remaining < 0 || row.remaining > row.limit
    || (row.resetsAt !== null && (typeof row.resetsAt !== "string" || !Number.isFinite(Date.parse(row.resetsAt))))) return null;
  return {limit:row.limit,remaining:row.remaining,nextEligibleAt:row.resetsAt === null ? null : new Date(row.resetsAt).toISOString(),generationCost:SITE_GLOBAL_CREDITS,editCost:SITE_EDIT_CREDITS};
}

export async function siteEditOperation(access: Actor, key: string, inputHash: string, event: "reserve"|"release"|"complete") {
  const {data:row,error} = await supabaseAdmin.rpc("inrcy_site_workspace_edit_operation",{
    p_account_id:access.accountId,p_actor_id:access.actorId,p_key:key,p_input_hash:inputHash,p_event:event,
  }).abortSignal(AbortSignal.timeout(10000));
  if (error?.message === "SITE_EDIT_WINDOW_EXHAUSTED") throw new SiteApiError("SITE_AI_EDITS_EXHAUSTED",429);
  if (error?.message === "SITE_EDIT_WINDOW_CONFLICT") throw new SiteApiError("SITE_CHANGE_STATE_CONFLICT",409);
  if (error?.message === "SITE_WORKSPACE_PATH_CONFLICT") throw new SiteApiError("SITE_WORKSPACE_PATH_CONFLICT",409);
  if (error?.message === "SITE_ACCESS_DENIED" || error?.message === "SITE_ADMIN_PILOT_SCOPE_DENIED") throw new SiteApiError("SITE_ACCESS_DENIED",403);
  if (error || !row || typeof row.claimed !== "boolean" || !["reserved","completed","released"].includes(row.state)) throw new SiteApiError("SITE_STORAGE_UNAVAILABLE",503);
  return {claimed:row.claimed as boolean,state:row.state as "reserved"|"completed"|"released"};
}
