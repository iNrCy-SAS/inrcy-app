import { SITE_PROJECT_HTTP_MAX_BYTES } from "@/lib/sites/siteProjectLimits";
import { readSiteBody, requireSiteAccess, requireSiteMutation, siteError, siteJson } from "@/lib/sites/access";
import { publishSiteProject, readSitePublication, resumeSitePublication } from "@/lib/sites/publishing";
import { SitePublishError } from "@/lib/sites/publishingContracts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET(request: Request) {
  try {
    const access = await requireSiteAccess(request);
    const result = await readSitePublication(request);
    return siteJson({ ok: true, accountId: access.accountId, ...result });
  } catch (error) { return siteError(error); }
}
export async function POST(request: Request) {
  try {
    const access = await requireSiteAccess(request), limited = await requireSiteMutation(request, access);
    if (limited) return limited;
    const body = await readSiteBody(request, SITE_PROJECT_HTTP_MAX_BYTES);
    if (body.action !== undefined && body.action !== "publish" && body.action !== "resume") throw new SitePublishError("SITE_PUBLISH_INVALID_REQUEST", 400);
    const publication = body.action === "resume" ? await resumeSitePublication(request, body.id) : await publishSiteProject(request, body);
    return siteJson({ ok: true, accountId: access.accountId, publication, liveBinding: publication.liveBinding ?? null });
  } catch (error) { return siteError(error); }
}
