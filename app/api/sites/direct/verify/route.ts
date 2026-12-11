import { siteError, siteJson } from "@/lib/sites/access";
import { StaticSiteError } from "@/lib/sites/siteStaticContracts";
import { verifyStaticSiteAvailability } from "@/lib/sites/siteStaticAvailability";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 25;
export async function GET(request: Request) {
  try { return siteJson(await verifyStaticSiteAvailability(request)); }
  catch (error) { return error instanceof StaticSiteError ? siteJson({ ok: false, code: error.code }, error.status) : siteError(error); }
}
