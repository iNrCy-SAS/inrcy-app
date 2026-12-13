import "server-only";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { SiteApiError, type SiteAccess } from "./access";

type Path = "create" | "connect";
export type SiteWorkspacePathAction = { action: "read" } | { action:"select"; path:Path; expectedRevision:number } | { action:"reset"; expectedRevision:number };
const validPath = (value: unknown): value is Path => value === "create" || value === "connect";
export function parseSiteWorkspacePathAction(body: Record<string,unknown>): SiteWorkspacePathAction {
  const { action,path,expectedRevision } = body;
  if (!Number.isSafeInteger(expectedRevision) || Number(expectedRevision)<0 || Object.keys(body).some(key=>!["action","expectedRevision",...(action==="select"?["path"]:[])].includes(key))) throw new SiteApiError("SITE_INVALID_REQUEST");
  if (action==="select" && validPath(path)) return {action,path,expectedRevision:Number(expectedRevision)};
  if (action==="reset") return {action,expectedRevision:Number(expectedRevision)};
  throw new SiteApiError("SITE_INVALID_REQUEST");
}
export async function siteWorkspacePath(access: SiteAccess, command: SiteWorkspacePathAction, signal: AbortSignal) {
  const result = await supabaseAdmin.rpc("inrcy_site_workspace_path",{
    p_account_id:access.accountId, p_actor_id:access.actorId, p_action:command.action,
    p_path:command.action==="select"?command.path:null, p_expected_revision:command.action==="read"?null:command.expectedRevision,
  }).abortSignal(AbortSignal.any([signal,AbortSignal.timeout(10000)]));
  if (result.error) {
    if (["SITE_ACCESS_DENIED","SITE_ADMIN_PILOT_SCOPE_DENIED"].includes(result.error.message)) throw new SiteApiError("SITE_ACCESS_DENIED",403);
    throw new SiteApiError("SITE_STORAGE_UNAVAILABLE",503);
  }
  const row = result.data;
  if (!row || typeof row.ok!=="boolean" || row.accountId!==access.accountId || row.path!==null&&!validPath(row.path)
    || !Number.isSafeInteger(row.revision) || row.revision<0) throw new SiteApiError("SITE_STORAGE_UNAVAILABLE",503);
  return {ok:row.ok as boolean,accountId:access.accountId,path:row.path as Path|null,revision:Number(row.revision)};
}
export async function requireWorkspacePath(access:SiteAccess,path:Path,signal:AbortSignal) {
  const current = await siteWorkspacePath(access,{action:"read"},signal);
  if (current.path!==path) throw new SiteApiError("SITE_WORKSPACE_PATH_CONFLICT",409);
}
