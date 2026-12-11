import { SITE_PROJECT_HTTP_MAX_BYTES } from "@/lib/sites/siteProjectLimits";
import { readSiteBody, requireSiteAccess, requireSiteMutation, siteError, siteJson } from "@/lib/sites/access";
import { StaticSiteError } from "@/lib/sites/siteStaticContracts";
import { publishStaticSite, readStaticSiteState } from "@/lib/sites/siteStaticPublishing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;
const failure = (error: unknown) => error instanceof StaticSiteError ? siteJson({ ok: false, code: error.code }, error.status) : siteError(error);
export async function GET(request: Request) {
  try { return siteJson(await readStaticSiteState(request)); } catch (error) { return failure(error); }
}
export async function POST(request: Request) {
  try {
    const access = await requireSiteAccess(request), limited = await requireSiteMutation(request, access);
    if (limited) return limited;
    return siteJson(await publishStaticSite(request, await readSiteBody(request, SITE_PROJECT_HTTP_MAX_BYTES)));
  } catch (error) { return failure(error); }
}
