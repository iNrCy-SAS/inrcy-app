import { requireSiteAccess, SiteApiError, siteJson } from "@/lib/sites/access";
import { withWordPressRestSession, WordPressConnectorError } from "@/lib/sites/wordpress";
import { readWordPressContentInSession } from "@/lib/sites/wordpressContent";
import { inspectWordPressSeo } from "@/lib/sites/wordpressSeoInspection";
import { resolveWorkspaceConnection, workspaceQueryTarget, siteContentId, siteContentKind, revalidateWorkspaceContext, workspaceError } from "@/lib/sites/workspaceAccess";
import type { SiteContentSeoScores } from "@/lib/sites/workspaceContracts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, route: { params: Promise<{ kind: string }> }) {
  try {
    const access = await requireSiteAccess(request);
    const kind = siteContentKind((await route.params).kind);
    const raw = new URL(request.url).searchParams.get("ids") ?? "";
    // At most one page of the content list, sharing only this request's WordPress identity.
    if (!/^\d{1,15}(?:,\d{1,15}){0,9}$/u.test(raw)) throw new SiteApiError("SITE_INVALID_REQUEST");
    const ids = raw.split(",").map(siteContentId);
    if (new Set(ids).size !== ids.length) throw new SiteApiError("SITE_INVALID_REQUEST");
    const target = workspaceQueryTarget(request);
    const context = await resolveWorkspaceConnection(access, target);
    const scores: SiteContentSeoScores["scores"] = [];
    const retryableIds: number[] = [];
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(40_000)]);
    await withWordPressRestSession(context.credentials, { signal }, async session => {
      const remaining = ids.values();
      const worker = async () => {
        for (const id of remaining) {
          signal.throwIfAborted();
          try {
            const document = await readWordPressContentInSession(session, { kind, id });
            const audit = await inspectWordPressSeo(document, signal);
            scores.push({ id, revision: audit.contentRevision, modifiedAt: document.modifiedAt, status: document.status, score: audit.score, quality: audit.quality });
          } catch (error) {
            signal.throwIfAborted();
            if (error instanceof WordPressConnectorError && error.code === "WP_AUTH_FAILED") throw error;
            if (error instanceof WordPressConnectorError && ["WP_TIMEOUT", "WP_NETWORK_UNAVAILABLE", "WP_DNS_UNAVAILABLE"].includes(error.code)) retryableIds.push(id);
            // A deleted or inaccessible item must not hide the rest or expose the remote error.
          }
        }
      };
      await Promise.all([worker(), worker()]);
    });
    await revalidateWorkspaceContext(request, context);
    return siteJson({ ok: true, accountId: access.accountId, ...target, kind, scores,
      ...(retryableIds.length ? { retryableIds } : {}) } satisfies SiteContentSeoScores);
  } catch (error) { return workspaceError(error); }
}
