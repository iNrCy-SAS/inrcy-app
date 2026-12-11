import { readSiteBody, requireSiteAccess, requireSiteMutation, siteError, siteJson } from "@/lib/sites/access";
import { StaticSiteError } from "@/lib/sites/siteStaticContracts";
import { resumeStaticSitePublication } from "@/lib/sites/siteStaticPublishing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;
export async function POST(request: Request) {
  try {
    const access = await requireSiteAccess(request), limited = await requireSiteMutation(request, access);
    if (limited) return limited;
    const body = await readSiteBody(request);
    if (Object.keys(body).some(k => k !== "publicationId")) throw new StaticSiteError("SITE_STATIC_INVALID_REQUEST", 400);
    return siteJson(await resumeStaticSitePublication(request, body.publicationId));
  } catch (error) { return error instanceof StaticSiteError ? siteJson({ ok: false, code: error.code }, error.status) : siteError(error); }
}
