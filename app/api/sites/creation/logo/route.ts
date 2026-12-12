import { prepareSiteBrandLogo } from "@/lib/sites/siteBrandLogo";
import { siteImageError } from "@/lib/sites/siteImages";
import { siteJson } from "@/lib/sites/access";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
export async function POST(request: Request) { try { const result = await prepareSiteBrandLogo(request); return result instanceof Response ? result : siteJson(result); } catch (error) { return siteImageError(error); } }
