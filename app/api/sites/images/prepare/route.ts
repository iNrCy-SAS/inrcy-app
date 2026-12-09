import { prepareSiteImage, siteImageError } from "@/lib/sites/siteImages";
import { siteJson } from "@/lib/sites/access";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(request: Request) { try { const result = await prepareSiteImage(request); return result instanceof Response ? result : siteJson(result); } catch (error) { return siteImageError(error); } }
