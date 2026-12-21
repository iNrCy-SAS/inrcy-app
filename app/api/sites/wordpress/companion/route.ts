import { requireSiteAccess, requireSiteMutation, readSiteBody, siteJson, SiteApiError } from "@/lib/sites/access";
import { wordPressCompanionStatus, enableWordPressCompanion } from "@/lib/sites/wordpressCompanion";
import { resolveWorkspaceConnection, workspaceTarget, workspaceQueryTarget, revalidateWorkspaceContext, workspaceError } from "@/lib/sites/workspaceAccess";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  try {
    const access = await requireSiteAccess(request);
    const context = await resolveWorkspaceConnection(access, workspaceQueryTarget(request),"setup");
    const result = await wordPressCompanionStatus(context.credentials, { signal: request.signal });
    await revalidateWorkspaceContext(request, context);
    return siteJson({ ok: true, accountId: access.accountId, ...result });
  } catch (error) { return workspaceError(error); }
}

export async function POST(request: Request) {
  try {
    const access = await requireSiteAccess(request);
    const limited = await requireSiteMutation(request, access);
    if (limited) return limited;
    const body = await readSiteBody(request, 4096);
    if (body.confirm !== true || body.action !== "install" && body.action !== "activate"
      || Object.keys(body).some(key => !["connectionId", "connectionVersion", "confirm", "action"].includes(key))) throw new SiteApiError("SITE_INVALID_REQUEST");
    const context = await resolveWorkspaceConnection(access, workspaceTarget(body),"setup");
    const action = await enableWordPressCompanion(context.credentials, body.action, {
      signal: request.signal, beforeWrite: () => revalidateWorkspaceContext(request, context),
    });
    await revalidateWorkspaceContext(request, context);
    return siteJson({ ok: true, accountId: access.accountId, action });
  } catch (error) { return workspaceError(error); }
}
