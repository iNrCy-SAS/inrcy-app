import {readSiteBody,requireSiteAccess,requireSiteMutation,siteError,siteJson} from "@/lib/sites/access";
import {DomainPurchaseError} from "@/lib/sites/domainRegistrationContracts";
import {readDomainRegistrationState,mutateDomainRegistration} from "@/lib/sites/domainRegistrationService";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export const maxDuration=120;
function errorResponse(error:unknown){if(error instanceof DomainPurchaseError)return siteJson({ok:false,code:error.code,error:"La demande de nom de domaine nécessite une vérification."},error.status);return siteError(error);}
export async function GET(request:Request){try{const p=new URL(request.url).searchParams;if([...p.keys()].some(k=>k!=="launchId")||p.getAll("launchId").length!==1)throw new DomainPurchaseError("SITE_DOMAIN_REGISTRATION_INVALID_REQUEST",400);return siteJson(await readDomainRegistrationState(request,p.get("launchId")!));}catch(error){return errorResponse(error);}}
export async function POST(request:Request){try{const access=await requireSiteAccess(request),limited=await requireSiteMutation(request,access);if(limited)return limited;return siteJson(await mutateDomainRegistration(request,await readSiteBody(request,16384)));}catch(error){return errorResponse(error);}}
