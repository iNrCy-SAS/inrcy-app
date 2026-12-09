import { requireSiteAccess, requireSiteMutation, readSiteBody, siteError, siteJson } from "@/lib/sites/access";
import { readFounderOption } from "@/lib/sites/founderOptions";
import { FounderSiteOptionError } from "@/lib/sites/founderOptionPayments";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export const maxDuration=120;
function failure(error:unknown){return error instanceof FounderSiteOptionError?siteJson({ok:false,code:error.code,error:error.code==="SITE_ENTITLEMENT_GRANTS_CLOSED"?"La création et l’hébergement nécessitent Prestige pour tous les comptes. Les anciennes options Founder restent en lecture seule.":"L’historique des options Founder est indisponible."},error.status):siteError(error);}
export async function GET(request:Request){try{const access=await requireSiteAccess(request,true),state=await readFounderOption(request,new URL(request.url).searchParams.get("accountId"));return siteJson({ok:true,accountId:access.accountId,state});}catch(error){return failure(error);}}
export async function POST(request:Request){try{const access=await requireSiteAccess(request,true),limited=await requireSiteMutation(request,access);if(limited)return limited;await readSiteBody(request);throw new FounderSiteOptionError("SITE_ENTITLEMENT_GRANTS_CLOSED",409);}catch(error){return failure(error);}}
