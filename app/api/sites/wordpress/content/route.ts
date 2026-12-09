import { requireSiteAccess, siteJson } from "@/lib/sites/access";
import { listWordPressContent } from "@/lib/sites/wordpressContent";
import { resolveWorkspaceConnection, workspaceQueryTarget, workspacePage, siteContentKind, revalidateWorkspaceContext, workspaceError } from "@/lib/sites/workspaceAccess";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  try {
    const access = await requireSiteAccess(request);
    const query = new URL(request.url).searchParams;
    const kind = siteContentKind(query.get("kind") || "pages"), page = workspacePage(query.get("page"));
    const perPage = Math.min(10, workspacePage(query.get("perPage"), 6));
    const context = await resolveWorkspaceConnection(access, workspaceQueryTarget(request));
    const collection = await listWordPressContent(context.credentials, { kind, page, perPage, search: (query.get("search") || "").slice(0, 120) }, { signal: request.signal });
    await revalidateWorkspaceContext(request, context);
    return siteJson({ ok: true, accountId: access.accountId, kind, items: collection.items, page: collection.page,
      perPage: collection.perPage, total: collection.total, totalPages: collection.totalPages, nextPage: collection.nextPage });
  } catch (error) { return workspaceError(error); }
}
