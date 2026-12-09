import { requireSiteAccess, siteError, siteJson } from "@/lib/sites/access";
import { readSiteInfrastructure } from "@/lib/sites/infrastructure";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  try {
    const access = await requireSiteAccess(request, true);
    return siteJson(await readSiteInfrastructure(access, request.signal));
  } catch (error) { return siteError(error); }
}
