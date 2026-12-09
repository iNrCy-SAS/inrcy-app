import { requireSiteAccess, siteId, siteJson } from "@/lib/sites/access";
import { readSiteChange, siteChangeDto } from "@/lib/sites/changeStore";
import { resolveWorkspaceConnection, workspaceQueryTarget, revalidateWorkspaceContext, workspaceError } from "@/lib/sites/workspaceAccess";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request, route: { params: Promise<{ id: string }> }) {
  try {
    const access = await requireSiteAccess(request);
    const context = await resolveWorkspaceConnection(access, workspaceQueryTarget(request));
    const row = await readSiteChange(context, siteId((await route.params).id));
    await revalidateWorkspaceContext(request, context);
    return siteJson({ ok: true, accountId: access.accountId, change: siteChangeDto(row) });
  } catch (error) { return workspaceError(error); }
}
