import { requireSiteAccess, requireSiteMutation, readSiteBody, siteJson, SiteApiError } from "@/lib/sites/access";
import { requireWorkspacePath } from "@/lib/sites/siteWorkspacePath";
import { siteWordPressTable } from "@/lib/sites/siteWordPressStorage";
import { changeWordPressPageTrash } from "@/lib/sites/wordpressPageTrash";
import { resolveWorkspaceConnection, workspaceTarget, siteContentId, siteRevision, revalidateWorkspaceContext, workspaceError } from "@/lib/sites/workspaceAccess";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 90;

export async function POST(request: Request) {
  try {
    const access = await requireSiteAccess(request);
    const limited = await requireSiteMutation(request, access);
    if (limited) return limited;
    const body = await readSiteBody(request, 2048);
    const { operation, confirm } = body;
    const allowed = ["connectionId", "connectionVersion", "contentId", "operation", "expectedRevision", "confirm"];
    if (Object.keys(body).some(key => !allowed.includes(key)) || typeof body.contentId !== "number"
      || operation !== "trash" && operation !== "restore") throw new SiteApiError("SITE_INVALID_REQUEST");
    if (confirm !== true) throw new SiteApiError("SITE_PUBLISHED_CONFIRMATION_REQUIRED", 409);
    const id = siteContentId(body.contentId), expectedRevision = siteRevision(body.expectedRevision);
    const context = await resolveWorkspaceConnection(access, workspaceTarget(body));
    const guard = async () => {
      await revalidateWorkspaceContext(request, context);
      await requireWorkspacePath(context, "connect", request.signal);
      const active = await siteWordPressTable(access.accountId, "changes").select("id").eq("account_id", access.accountId)
        .eq("site_url", context.siteUrl).eq("content_kind", "pages").eq("content_id", id)
        .in("status", ["applying", "reconcile_required"]).limit(1);
      if (active.error || !Array.isArray(active.data)) throw new SiteApiError("SITE_STORAGE_UNAVAILABLE", 503);
      if (active.data.length) throw new SiteApiError("SITE_RECONCILIATION_REQUIRED", 409);
    };
    const result = await changeWordPressPageTrash(context, { id, operation, expectedRevision, confirm }, request.signal, guard);
    await revalidateWorkspaceContext(request, context);
    return siteJson({ ok: true, accountId: access.accountId, result });
  } catch (error) { return workspaceError(error); }
}
