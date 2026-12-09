import { readSiteBody, requireSiteAccess, requireSiteMutation, siteError, siteJson } from "@/lib/sites/access";
import { advanceSiteDomainLaunch, prepareSiteDomainLaunch, readSiteDomainLaunch } from "@/lib/sites/domainLaunch";
import { SiteDomainLaunchError } from "@/lib/sites/domainLaunchContracts";
import { domainLaunchAllowed, domainRevalidate } from "@/lib/sites/domainLaunchStore";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export const maxDuration=120;
function errorResponse(error:unknown){return error instanceof SiteDomainLaunchError?siteJson({ok:false,code:error.code,error:"La mise en ligne du domaine demande une vérification."},error.status):siteError(error);}
export async function GET(request:Request){try{const access=await requireSiteAccess(request),launch=await readSiteDomainLaunch(request),launchAllowed=await domainLaunchAllowed(access);await domainRevalidate(request,access);return siteJson({ok:true,accountId:access.accountId,launch,launchAllowed});}catch(error){return errorResponse(error);}}
export async function POST(request:Request){try{const access=await requireSiteAccess(request),limited=await requireSiteMutation(request,access);if(limited)return limited;const body=await readSiteBody(request,4096);if(body.action!=="prepare"&&body.action!=="advance")throw new SiteDomainLaunchError("SITE_DOMAIN_INVALID_REQUEST",400);const launch=body.action==="prepare"?await prepareSiteDomainLaunch(request,body):await advanceSiteDomainLaunch(request,body);return siteJson({ok:true,accountId:access.accountId,launch});}catch(error){return errorResponse(error);}}
