import { SiteApiError, siteError, siteId, siteJson } from "@/lib/sites/access";
import { requireSiteDraftReadAccess } from "@/lib/sites/preflightDrafts";
import { siteAdminDatabase } from "@/lib/sites/siteAdminDatabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const stages = ["direction", "writing", "seo"] as const;

export async function GET(request: Request) {
  try {
    const access = await requireSiteDraftReadAccess(request);
    const draftKey = siteId(new URL(request.url).searchParams.get("draftKey"));
    const result = await siteAdminDatabase.rpc("site_generation_progress", {
      p_account_id: access.accountId, p_actor_id: access.actorId, p_draft_key: draftKey,
    }).abortSignal(AbortSignal.any([request.signal, AbortSignal.timeout(8000)]));
    if (result.error || !Array.isArray(result.data)) throw new SiteApiError("SITE_STORAGE_UNAVAILABLE", 503);
    const observed: unknown[] = result.data;
    const completedStages = stages.filter(stage => observed.includes(stage));
    return siteJson({ ok: true, accountId: access.accountId, draftKey, completedStages });
  } catch (error) {
    return siteError(error);
  }
}
