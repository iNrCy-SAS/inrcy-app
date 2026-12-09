import { readSiteGenerationJournal, reconcileSiteGenerationJournal, abandonSiteGenerationJournal } from "@/lib/sites/siteGenerationJournal";
import { readSiteBody, requireSiteMutation, siteError, siteJson } from "@/lib/sites/access";
import { requireSiteCreationAccess } from "@/lib/sites/creationAccess";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;
export async function GET(request: Request) { try { return siteJson(await readSiteGenerationJournal(request)); } catch (error) { return siteError(error); } }
export async function POST(request: Request) {
  try { const access = await requireSiteCreationAccess(request), limited = await requireSiteMutation(request, access); if (limited) return limited;
    const body = await readSiteBody(request, 2048); if (!["reconcile", "abandon"].includes(String(body.action)) || Object.keys(body).some(key => !["action", "draftKey", "acknowledged"].includes(key)) || body.action === "abandon" && body.acknowledged !== true) return siteJson({ ok: false, code: "SITE_INVALID_REQUEST" }, 400);
    return siteJson(await (body.action === "reconcile" ? reconcileSiteGenerationJournal(request, body.draftKey) : abandonSiteGenerationJournal(request, body.draftKey)));
  } catch (error) { return siteError(error); }
}
