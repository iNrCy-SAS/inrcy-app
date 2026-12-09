import {listSiteMedia,selectSiteMedia} from "@/lib/sites/siteMedia";
import {siteImageError} from "@/lib/sites/siteImages";
import {siteJson} from "@/lib/sites/access";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export const maxDuration=120;
export async function GET(request:Request){try{return siteJson(await listSiteMedia(request));}catch(error){return siteImageError(error);}}
export async function POST(request:Request){try{const result=await selectSiteMedia(request);return result instanceof Response?result:siteJson(result);}catch(error){return siteImageError(error);}}
