import { requireSiteAccess, siteError, siteJson } from "@/lib/sites/access";
import { readCommonPoolHealthAdminState } from "@/lib/sites/commonPoolHealthMonitor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const access = await requireSiteAccess(request, true);
    return siteJson(await readCommonPoolHealthAdminState(access.accountId));
  } catch (error) { return siteError(error); }
}
