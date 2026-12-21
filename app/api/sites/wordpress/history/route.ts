import { requireSiteAccess, siteJson } from "@/lib/sites/access";
import { listSiteChanges } from "@/lib/sites/changeStore";
import { verifyWordPressCompanion } from "@/lib/sites/wordpress";
import { resolveWorkspaceConnection, workspaceQueryTarget, workspacePage, siteContentId, siteContentKind, revalidateWorkspaceContext, workspaceError } from "@/lib/sites/workspaceAccess";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  try {
    const access = await requireSiteAccess(request);
    const query = new URL(request.url).searchParams;
    const kind = siteContentKind(query.get("kind")), contentId = siteContentId(query.get("contentId"));
    const context = await resolveWorkspaceConnection(access, workspaceQueryTarget(request));
    await verifyWordPressCompanion(context.credentials, request.signal);
    const result = await listSiteChanges(context, kind, contentId, workspacePage(query.get("page")));
    await revalidateWorkspaceContext(request, context);
    return siteJson({ ok: true, accountId: access.accountId, ...result });
  } catch (error) { return workspaceError(error); }
}
