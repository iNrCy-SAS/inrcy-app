import { requireSiteAccess, requireSiteMutation, siteError, siteJson } from "@/lib/sites/access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Obsolete creation entry point. Existing WordPress management has its own connector APIs. */
export async function POST(request: Request) {
  try {
    const access = await requireSiteAccess(request, true), limited = await requireSiteMutation(request, access);
    if (limited) return limited;
    return siteJson({ok:false,code:"SITE_CREATION_PROVIDER_RETIRED",error:"Les nouvelles créations sont publiées directement depuis iNrCy."},410);
  } catch (error) { return siteError(error); }
}
