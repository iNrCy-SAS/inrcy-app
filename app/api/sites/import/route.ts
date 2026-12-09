import { importSiteFile } from "@/lib/sites/siteImportServer";
import { SiteImportError } from "@/lib/sites/siteImportErrors";
import { siteError, siteJson } from "@/lib/sites/access";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;
export async function POST(request: Request) {
  try { const result = await importSiteFile(request); return result instanceof Response ? result : siteJson(result); }
  catch (error) { return error instanceof SiteImportError ? siteJson({ ok: false, code: error.code }, error.status) : siteError(error); }
}
