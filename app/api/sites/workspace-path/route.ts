import { readSiteBody, requireSiteAccess, requireSiteMutation, siteError, siteJson } from "@/lib/sites/access";
import { parseSiteWorkspacePathAction, siteWorkspacePath } from "@/lib/sites/siteWorkspacePath";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request:Request) {
  try {
    const access = await requireSiteAccess(request);
    return siteJson(await siteWorkspacePath(access,{action:"read"},request.signal));
  } catch (error) { return siteError(error); }
}
export async function POST(request:Request) {
  try {
    const access = await requireSiteAccess(request);
    const limited = await requireSiteMutation(request,access);
    if (limited) return limited;
    const command = parseSiteWorkspacePathAction(await readSiteBody(request,1024));
    const current = await siteWorkspacePath(access,command,request.signal);
    return current.ok ? siteJson(current) : siteJson({...current,code:"SITE_WORKSPACE_PATH_CONFLICT"},409);
  } catch (error) { return siteError(error); }
}
