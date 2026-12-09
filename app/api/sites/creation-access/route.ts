import { siteError, siteJson } from "@/lib/sites/access";
import { readSiteCreationAccessState } from "@/lib/sites/creationAccess";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  try { return siteJson(await readSiteCreationAccessState(request)); }
  catch (error) { return siteError(error); }
}
