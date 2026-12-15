import { readSiteBody, requireSiteAccess, requireSiteMutation, siteError, siteJson } from "@/lib/sites/access";
import { SiteDomainLaunchError } from "@/lib/sites/domainLaunchContracts";
import { StaticSiteError } from "@/lib/sites/siteStaticContracts";
import { advanceStaticDomain, cancelStaticDomain, prepareStaticDomain, readStaticDomainState } from "@/lib/sites/siteStaticDomains";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;
function errorResponse(error: unknown) {
  if (error instanceof SiteDomainLaunchError || error instanceof StaticSiteError)
    return siteJson({ ok: false, code: error.code, error: "La mise en ligne du domaine demande une vérification." }, error.status);
  return siteError(error);
}
export async function GET(request: Request) {
  try { return siteJson(await readStaticDomainState(request)); } catch (error) { return errorResponse(error); }
}
export async function POST(request: Request) {
  try {
    const access = await requireSiteAccess(request), limited = await requireSiteMutation(request, access);
    if (limited) return limited;
    const body = await readSiteBody(request, 4096);
    if (body.action === "cancel") return siteJson(await cancelStaticDomain(request, body));
    if (body.action !== "prepare" && body.action !== "advance") throw new SiteDomainLaunchError("SITE_DOMAIN_INVALID_REQUEST", 400);
    return siteJson(body.action === "prepare" ? await prepareStaticDomain(request, body) : await advanceStaticDomain(request, body));
  } catch (error) { return errorResponse(error); }
}
