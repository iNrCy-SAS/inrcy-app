import { requireSiteAccess, siteJson } from "@/lib/sites/access";
import { readWordPressContent } from "@/lib/sites/wordpressContent";
import { inspectWordPressSeo } from "@/lib/sites/wordpressSeoInspection";
import { resolveWorkspaceConnection, workspaceQueryTarget, siteContentId, siteContentKind, revalidateWorkspaceContext, workspaceError } from "@/lib/sites/workspaceAccess";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request, route: { params: Promise<{ kind: string; id: string }> }) {
  try {
    const access = await requireSiteAccess(request);
    const params = await route.params;
    const ref = { kind: siteContentKind(params.kind), id: siteContentId(params.id) };
    const context = await resolveWorkspaceConnection(access, workspaceQueryTarget(request));
    const includeDocument = new URL(request.url).searchParams.get("includeDocument") === "1";
    const document = await readWordPressContent(context.credentials, ref, {
      signal: request.signal, interactiveRead: includeDocument && request.headers.get("purpose") !== "prefetch",
      knownApiStyle: context.connection?.snapshot?.apiStyle,
    });
    const audit = await inspectWordPressSeo(document, request.signal);
    await revalidateWorkspaceContext(request, context);
    // Opening SEO directly needs the editable fields as well. Use the same
    // authenticated revision for both, without a second trip to WordPress.
    return siteJson({ ok: true, accountId: access.accountId, audit, ...(includeDocument ? { document } : {}) });
  } catch (error) { return workspaceError(error); }
}
