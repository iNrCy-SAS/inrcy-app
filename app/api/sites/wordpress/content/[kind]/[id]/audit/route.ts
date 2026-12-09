import { requireSiteAccess, siteJson } from "@/lib/sites/access";
import { readWordPressContent } from "@/lib/sites/wordpressContent";
import { auditWordPressSeo } from "@/lib/sites/wordpressSeo";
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
    const audit = auditWordPressSeo(document);
    await revalidateWorkspaceContext(request, context);
    return siteJson({ ok: true, accountId: access.accountId, audit });
  } catch (error) { return workspaceError(error); }
}
