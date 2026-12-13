import { siteError } from "@/lib/sites/access";
import { generateSitePhoto } from "@/lib/sites/sitePhotoGeneration";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 800;

export async function POST(request: Request) {
  try { return await generateSitePhoto(request); }
  catch (error) { return siteError(error); }
}
