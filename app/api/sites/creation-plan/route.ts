import { siteError, siteJson } from "@/lib/sites/access";
import { prepareSiteCreationProject, readSiteCreationProject } from "@/lib/sites/siteCreationProject";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  try { return siteJson(await readSiteCreationProject(request)); }
  catch (error) { return siteError(error); }
}
export async function POST(request: Request) {
  try {
    const result = await prepareSiteCreationProject(request);
    return result instanceof Response ? result : siteJson(result);
  } catch (error) { return siteError(error); }
}
