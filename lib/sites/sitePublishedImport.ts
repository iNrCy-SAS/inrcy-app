import "server-only";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { SiteApiError, type SiteAccess } from "./access";
import { parseGeneratedSite } from "./generatedProject";

/** The database verifies membership, canonical account base and an applied publication. */
export async function readPublishedSiteImport(access: Pick<SiteAccess,"accountId"|"actorId">, projectId: string, signal: AbortSignal) {
  const {data,error} = await supabaseAdmin.rpc("inrcy_site_workspace_published_import",{
    p_account_id:access.accountId,p_actor_id:access.actorId,p_project_id:projectId,
  }).abortSignal(AbortSignal.any([signal,AbortSignal.timeout(10000)]));
  if (error) {
    if (["SITE_ACCESS_DENIED","SITE_ADMIN_PILOT_SCOPE_DENIED"].includes(error.message)) throw new SiteApiError("SITE_ACCESS_DENIED",403);
    throw new SiteApiError("SITE_STORAGE_UNAVAILABLE",503);
  }
  if (data===null) return null;
  const project=parseGeneratedSite(data);
  if (!project || project.id!==projectId || project.importSource && project.importSource.accountId!==access.accountId) throw new SiteApiError("SITE_STORAGE_UNAVAILABLE",503);
  return project;
}
