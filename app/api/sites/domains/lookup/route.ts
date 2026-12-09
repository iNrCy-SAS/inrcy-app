import { readSiteDomainAvailability } from "@/lib/sites/domainAvailability";
import { siteError, siteJson } from "@/lib/sites/access";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 40;
export async function POST(request: Request) {
  try {
    const result = await readSiteDomainAvailability(request);
    return result instanceof Response ? result : siteJson(result);
  } catch (error) { return siteError(error); }
}
