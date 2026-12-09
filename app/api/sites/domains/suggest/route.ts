import { suggestSiteDomains } from "@/lib/sites/domainSuggestions";
import { siteError, siteJson } from "@/lib/sites/access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const result = await suggestSiteDomains(request);
    return result instanceof Response ? result : siteJson(result);
  } catch (error) { return siteError(error); }
}
