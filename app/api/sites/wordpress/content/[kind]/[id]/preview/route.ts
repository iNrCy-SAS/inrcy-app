import { readSiteChange, siteChangeDto } from "@/lib/sites/changeStore";
import { elementorChanges } from "@/lib/sites/wordpressElementor";
import { elementorReviewPages } from "@/lib/sites/wordpressPreviewDocument";
import { requireSiteAccess, siteId, SiteApiError, siteJson } from "@/lib/sites/access";
import { readWordPressContent } from "@/lib/sites/wordpressContent";
import { loadWordPressPublicPage } from "@/lib/sites/wordpressPreview";
import { resolveWorkspaceConnection, workspaceQueryTarget, siteContentId, siteContentKind, revalidateWorkspaceContext, workspaceError } from "@/lib/sites/workspaceAccess";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request, route: { params: Promise<{ kind: string; id: string }> }) {
  try {
    const access = await requireSiteAccess(request);
    const params = await route.params;
    const ref = { kind: siteContentKind(params.kind), id: siteContentId(params.id) };
    const context = await resolveWorkspaceConnection(access, workspaceQueryTarget(request));
    const document = await readWordPressContent(context.credentials, ref, { signal: request.signal });
    const preview = await loadWordPressPublicPage(document, { signal: request.signal });
    const reviewId=new URL(request.url).searchParams.get("review");
    if (reviewId && document.elementor) {
      const saved=await readSiteChange(context,siteId(reviewId));
      if (saved.connection_id!==context.connection.id || saved.content_id!==ref.id || saved.content_kind!==ref.kind
        || saved.base_revision!==document.revision || saved.status!=="proposed") throw new SiteApiError("SITE_CONTENT_CHANGED",409);
      const change=siteChangeDto(saved);
      const edits=change.before.content===document.content.raw && change.patch.content
        ? elementorChanges(document.elementor.items,change.patch.content) : null;
      const pages=edits && elementorReviewPages(preview,edits);
      await revalidateWorkspaceContext(request,context);
      return siteJson({ok:true,accountId:access.accountId,pages,revision:document.revision});
    }
    await revalidateWorkspaceContext(request, context);
    return siteJson({ ok: true, accountId: access.accountId, preview });
  } catch (error) { return workspaceError(error); }
}
