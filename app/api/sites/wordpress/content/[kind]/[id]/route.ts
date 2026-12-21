import { requireSiteAccess, requireSiteMutation, readSiteBody, siteJson, SiteApiError } from "@/lib/sites/access";
import { readWordPressContent, trashWordPressContent } from "@/lib/sites/wordpressContent";
import { writeWordPressPage } from "@/lib/sites/wordpressPageReceipt";
import { loadWordPressPublicPage } from "@/lib/sites/wordpressPreview";
import { wordPressPreviewQuality } from "@/lib/sites/wordpressSeoInspection";
import { resolveWorkspaceConnection, workspaceQueryTarget, workspaceTarget, siteRevision, siteContentId, siteContentKind, revalidateWorkspaceContext, workspaceError } from "@/lib/sites/workspaceAccess";
import { siteWordPressTable } from "@/lib/sites/siteWordPressStorage";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request, route: { params: Promise<{ kind: string; id: string }> }) {
  const started = performance.now();
  try {
    const access = await requireSiteAccess(request);
    const params = await route.params;
    const ref = { kind: siteContentKind(params.kind), id: siteContentId(params.id) };
    const context = await resolveWorkspaceConnection(access, workspaceQueryTarget(request));
    const document = await readWordPressContent(context.credentials, ref, {
      signal: request.signal, interactiveRead: request.headers.get("purpose") !== "prefetch",
      knownApiStyle: context.connection?.snapshot?.apiStyle,
    });
    // A cold editor open already authenticated and read this exact revision.
    // Reuse it for the public rendering; list warmups and drafts stay private.
    let preview;
    if (new URL(request.url).searchParams.get("includePreview") === "1" && document.status === "publish" && document.url) {
      try {
        // The editor times out at 25s. Preserve time for the final permission
        // check and delivery when WordPress has already used most of it.
        const remaining = Math.min(6000, Math.floor(21_000 - (performance.now() - started)));
        if (remaining < 500) {
          preview = null;
        } else {
          const rendered = await loadWordPressPublicPage(document, {
            signal: AbortSignal.any([request.signal, AbortSignal.timeout(remaining)]),
          });
          const { html, elements, revision, scriptsDisabled } = rendered;
          preview = { html, elements, revision, scriptsDisabled, quality: wordPressPreviewQuality(document,rendered) };
        }
      } catch {
        request.signal.throwIfAborted();
        preview = null;
      }
    }
    await revalidateWorkspaceContext(request, context);
    return siteJson({ ok: true, accountId: access.accountId, document, preview });
  } catch (error) { return workspaceError(error); }
}

export async function DELETE(request: Request, route: { params: Promise<{ kind: string; id: string }> }) {
  return mutateContent(request, route, "trash");
}

export async function POST(request: Request, route: { params: Promise<{ kind: string; id: string }> }) {
  return mutateContent(request, route, "publish");
}

async function mutateContent(request: Request, route: { params: Promise<{ kind: string; id: string }> }, action: "publish" | "trash") {
  try {
    const access = await requireSiteAccess(request);
    const limited = await requireSiteMutation(request, access);
    if (limited) return limited;
    const body = await readSiteBody(request);
    const allowed = ["connectionId", "connectionVersion", "expectedRevision"];
    if (action === "publish") allowed.push("confirmPublish");
    if (Object.keys(body).some(key => !allowed.includes(key))) throw new SiteApiError("SITE_INVALID_REQUEST");
    const params = await route.params;
    const ref = { kind: siteContentKind(params.kind), id: siteContentId(params.id), expectedRevision: siteRevision(body.expectedRevision) };
    // Pages require /pages/trash. Core REST cannot prove that a page is
    // unrelated to the site's front, blog, privacy or WooCommerce settings.
    if (action === "trash" && ref.kind === "pages") throw new SiteApiError("SITE_CONTENT_UNSUPPORTED", 422);
    if (action === "publish" && (ref.kind !== "pages" || body.confirmPublish !== true)) throw new SiteApiError("SITE_PUBLISHED_CONFIRMATION_REQUIRED", 409);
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
    if (action === "publish") {
      const { document } = await writeWordPressPage(context, { action: "publish", id: ref.id, expectedRevision: ref.expectedRevision, confirmPublish: true }, request.signal, guard);
      await revalidateWorkspaceContext(request, context);
      return siteJson({ ok: true, accountId: access.accountId, document });
    }
    const result = await trashWordPressContent(context.credentials, ref, { signal: request.signal, beforeWrite: guard });
    await revalidateWorkspaceContext(request, context);
    return siteJson({ ok: true, accountId: access.accountId, result });
  } catch (error) { return workspaceError(error); }
}
