import { requireSiteAccess, requireSiteMutation, readSiteBody, siteJson, siteError, SiteApiError } from "@/lib/sites/access";
import { insertSiteChange, listSiteChanges, normalizeSitePatch, siteChangeDto } from "@/lib/sites/changeStore";
import { readWordPressAlignmentFormat, readWordPressContent, type AlignmentProof } from "@/lib/sites/wordpressContent";
import { generateSiteImprovement } from "@/lib/sites/siteImprovementAi";
import { resolveWorkspaceConnection, workspaceTarget, siteContentId, siteContentKind, siteRevision, revalidateWorkspaceContext, workspaceError } from "@/lib/sites/workspaceAccess";
import { reserveAiCredits, commitAiCredits, rollbackAiCredits, type AiCreditReservation } from "@/lib/aiUsageQuota";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 90;
export async function POST(request: Request) {
  let reservation: AiCreditReservation | null = null;
  try {
    const access = await requireSiteAccess(request);
    const limited = await requireSiteMutation(request, access);
    if (limited) return limited;
    const body = await readSiteBody(request, 262144);
    if (body.mode !== "manual" && body.mode !== "ai") throw new SiteApiError("SITE_INVALID_REQUEST");
    const ref = { kind: siteContentKind(body.kind), id: siteContentId(body.contentId) };
    const revision = siteRevision(body.revision);
    const context = await resolveWorkspaceConnection(access, workspaceTarget(body));
    // Verify persistence before attempting a paid generation or preparing an external write.
    await listSiteChanges(context, ref.kind, ref.id, 1, 1);
    const document = await readWordPressContent(context.credentials, ref, { signal: request.signal });
    if (document.revision !== revision) throw new SiteApiError("SITE_CONTENT_CHANGED", 409);
    let patch, alignment: AlignmentProof | undefined, summary = typeof body.instruction === "string" ? body.instruction.slice(0, 800) : "";
    if (body.mode === "ai") {
      const quota = await reserveAiCredits({ supabase: supabaseAdmin, userId: access.accountId, action: "site", credits: 1 });
      if (quota.errorResponse) {
        const response = siteError(new SiteApiError(quota.errorResponse.status === 429 ? "SITE_AI_QUOTA_EXCEEDED" : "SITE_AI_UNAVAILABLE", quota.errorResponse.status));
        const retryAfter = quota.errorResponse.headers.get("Retry-After");
        if (retryAfter) response.headers.set("Retry-After", retryAfter);
        return response;
      }
      reservation = quota.reservation;
      const generated = await generateSiteImprovement(access.accountId, document,
        typeof body.instruction === "string" && body.instruction.trim() ? body.instruction.slice(0, 2000) : "Améliore la clarté et la précision des textes, sans changer les faits ni la structure.",
        typeof body.locale === "string" ? body.locale.slice(0, 12) : undefined,
        block => readWordPressAlignmentFormat(context.credentials, block, request.signal));
      patch = generated.patch; summary = generated.summary; alignment = generated.alignment;
    } else patch = normalizeSitePatch(body.patch);
    request.signal.throwIfAborted();
    await revalidateWorkspaceContext(request, context);
    const current = await readWordPressContent(context.credentials, ref, { signal: request.signal });
    if (current.revision !== revision) throw new SiteApiError("SITE_CONTENT_CHANGED", 409);
    await revalidateWorkspaceContext(request, context);
    const row = await insertSiteChange(context, document, patch, body.mode, summary, null, alignment);
    await commitAiCredits(reservation); reservation = null;
    return siteJson({ ok: true, accountId: access.accountId, change: siteChangeDto(row) });
  } catch (error) { return workspaceError(error); }
  finally { if (reservation) await rollbackAiCredits(reservation).catch(() => undefined); }
}
