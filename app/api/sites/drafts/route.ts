import { SITE_PROJECT_HTTP_MAX_BYTES } from "@/lib/sites/siteProjectLimits";
import { requireSiteMutation, readSiteBody, siteError, siteJson } from "@/lib/sites/access";
import { requireSiteCreationAccess } from "@/lib/sites/creationAccess";
import { readSitePreflightDraft, saveSitePreflightDraft } from "@/lib/sites/preflightDrafts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** Membership-scoped history, including projects saved before a domain was selected. */
export async function GET(request: Request) {
  try { return siteJson({ ok: true, ...await readSitePreflightDraft(request) }); }
  catch (error) { return siteError(error); }
}
export async function POST(request: Request) {
  try {
    const access = await requireSiteCreationAccess(request), limited = await requireSiteMutation(request, access);
    if (limited) return limited;
    return siteJson({ ok: true, ...await saveSitePreflightDraft(request, await readSiteBody(request, SITE_PROJECT_HTTP_MAX_BYTES)) });
  } catch (error) { return siteError(error); }
}
