import { requireSiteAccess, requireSiteMutation, readSiteBody, siteJson, SiteApiError } from "@/lib/sites/access";
import { readWordPressContent, trashWordPressContent } from "@/lib/sites/wordpressContent";
import { resolveWorkspaceConnection, workspaceQueryTarget, workspaceTarget, siteRevision, siteContentId, siteContentKind, revalidateWorkspaceContext, workspaceError } from "@/lib/sites/workspaceAccess";
import { siteWordPressTable } from "@/lib/sites/siteWordPressStorage";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request, route: { params: Promise<{ kind: string; id: string }> }) {
  try {
    const access = await requireSiteAccess(request);
    const params = await route.params;
    const ref = { kind: siteContentKind(params.kind), id: siteContentId(params.id) };
    const context = await resolveWorkspaceConnection(access, workspaceQueryTarget(request));
    const document = await readWordPressContent(context.credentials, ref, { signal: request.signal });
    await revalidateWorkspaceContext(request, context);
    return siteJson({ ok: true, accountId: access.accountId, document });
  } catch (error) { return workspaceError(error); }
}

export async function DELETE(request: Request, route: { params: Promise<{ kind: string; id: string }> }) {
  try {
    const access = await requireSiteAccess(request);
    const limited = await requireSiteMutation(request, access);
    if (limited) return limited;
    const body = await readSiteBody(request);
    if (Object.keys(body).some(key => !["connectionId", "connectionVersion", "expectedRevision"].includes(key))) throw new SiteApiError("SITE_INVALID_REQUEST");
    const params = await route.params;
    const ref = { kind: siteContentKind(params.kind), id: siteContentId(params.id), expectedRevision: siteRevision(body.expectedRevision) };
    const context = await resolveWorkspaceConnection(access, workspaceTarget(body));
    const guard = async () => {
      await revalidateWorkspaceContext(request, context);
      const active = await siteWordPressTable(access.accountId, "changes").select("id").eq("account_id", access.accountId)
        .eq("site_url", context.siteUrl).eq("content_kind", ref.kind).eq("content_id", ref.id)
        .in("status", ["applying", "reconcile_required"]).limit(1);
      if (active.error) throw new SiteApiError("SITE_STORAGE_UNAVAILABLE", 503);
      if (active.data?.length) throw new SiteApiError("SITE_RECONCILIATION_REQUIRED", 409);
    };
    await guard();
    const result = await trashWordPressContent(context.credentials, ref, { signal: request.signal, beforeWrite: guard });
    await revalidateWorkspaceContext(request, context);
    return siteJson({ ok: true, accountId: access.accountId, result });
  } catch (error) { return workspaceError(error); }
}
