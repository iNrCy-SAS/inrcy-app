import { listSiteImages, selectSiteImage, siteImageError } from "@/lib/sites/siteImages";
import { siteJson } from "@/lib/sites/access";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
export async function GET(request: Request) { try { return siteJson(await listSiteImages(request)); } catch (error) { return siteImageError(error); } }
export async function POST(request: Request) { try { const result = await selectSiteImage(request); return result instanceof Response ? result : siteJson(result); } catch (error) { return siteImageError(error); } }
