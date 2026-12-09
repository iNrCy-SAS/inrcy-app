import { generateSiteProject } from "@/lib/sites/siteGeneration";
import { siteError, siteJson } from "@/lib/sites/access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(request: Request) {
  try {
    const result = await generateSiteProject(request);
    return result instanceof Response ? result : siteJson(result);
  } catch (error) { return siteError(error); }
}
