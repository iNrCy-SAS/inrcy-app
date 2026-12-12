import { requireSiteCreationAccess } from "@/lib/sites/creationAccess";
import { readSiteBody,requireSiteMutation,SiteApiError,siteError,siteJson } from "@/lib/sites/access";
import { confirmSitePages,quoteSitePages,readSitePageSubscription } from "@/lib/sites/sitePageSubscription";

export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function GET(request:Request) {
  try { return siteJson(await readSitePageSubscription(await requireSiteCreationAccess(request))); }
  catch(error){ return siteError(error); }
}
export async function POST(request:Request) {
  try {
    const access=await requireSiteCreationAccess(request),limited=await requireSiteMutation(request,access);
    if(limited)return limited;
    const body=await readSiteBody(request,1024);
    if(body.action==="quote"&&(body.pages===4||body.pages===6||body.pages===8))return siteJson(await quoteSitePages(access,body.pages));
    if(body.action==="confirm"&&typeof body.quoteId==="string"&&/^[a-f0-9-]{36}$/.test(body.quoteId))return siteJson(await confirmSitePages(access,body.quoteId));
    throw new SiteApiError("SITE_INVALID_REQUEST");
  }catch(error){ return siteError(error); }
}
