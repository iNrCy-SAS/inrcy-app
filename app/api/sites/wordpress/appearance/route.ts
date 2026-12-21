import { readSiteBody, requireSiteAccess, requireSiteMutation, SiteApiError, siteJson } from "@/lib/sites/access";
import { siteWordPressTable } from "@/lib/sites/siteWordPressStorage";
import { parseAppearanceChange, readWordPressAppearanceSnapshot, wordPressAppearance } from "@/lib/sites/wordpressAppearance";
import { resolveWorkspaceConnection, revalidateWorkspaceContext, siteContentId, siteContentKind, workspaceError, workspaceQueryTarget, workspaceTarget } from "@/lib/sites/workspaceAccess";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  try {
    const access = await requireSiteAccess(request);
    const query = new URL(request.url).searchParams;
    if (query.size !== 4 || !/^[1-9]\d{0,14}$/u.test(query.get("connectionVersion") ?? "")) throw new SiteApiError("SITE_INVALID_REQUEST");
    const ref = { kind: siteContentKind(query.get("kind")), id: siteContentId(query.get("id")) };
    const context = await resolveWorkspaceConnection(access, workspaceQueryTarget(request));
    const { document, appearance } = await readWordPressAppearanceSnapshot(context, ref, request.signal);
    await revalidateWorkspaceContext(request, context);
    return siteJson({ ok: true, accountId: access.accountId, documentRevision: document.revision, appearance });
  } catch (error) { return workspaceError(error); }
}

export async function POST(request: Request) {
  try {
    const access = await requireSiteAccess(request);
    const limited = await requireSiteMutation(request, access);
    if (limited) return limited;
    const body = await readSiteBody(request, 2048);
    const ref = { kind: siteContentKind(body.kind), id: siteContentId(body.id) };
    const change = parseAppearanceChange(body);
    const context = await resolveWorkspaceConnection(access, workspaceTarget(body));
    const beforeWrite = async () => {
      const active = await siteWordPressTable(access.accountId, "changes").select("id")
        .eq("account_id", access.accountId).eq("site_url", context.siteUrl)
        .eq("content_kind", ref.kind).eq("content_id", ref.id).in("status", ["applying", "reconcile_required"]).limit(1);
      if (active.error || !Array.isArray(active.data)) throw new SiteApiError("SITE_STORAGE_UNAVAILABLE", 503);
      if (active.data.length) throw new SiteApiError("SITE_RECONCILIATION_REQUIRED", 409);
      await revalidateWorkspaceContext(request, context);
    };
    const appearance = await wordPressAppearance(context, ref, request.signal, { change, beforeWrite });
    await revalidateWorkspaceContext(request, context);
    return siteJson({ ok: true, accountId: access.accountId, appearance });
  } catch (error) { return workspaceError(error); }
}
