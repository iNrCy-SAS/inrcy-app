import { readSiteBody, requireSiteMutation, siteError, siteJson } from "@/lib/sites/access";
import { requireSiteCreationAccess } from "@/lib/sites/creationAccess";
import { deleteGeneratedSite, readSiteDeletion, SiteDeletionError } from "@/lib/sites/siteDeletion";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

function failure(error: unknown) {
  return error instanceof SiteDeletionError ? siteJson({ ok: false, code: error.code }, error.status) : siteError(error);
}

export async function GET(request: Request) {
  try {
    const access = await requireSiteCreationAccess(request);
    return siteJson(await readSiteDeletion(access, request.signal));
  } catch (error) { return failure(error); }
}

export async function POST(request: Request) {
  try {
    const access = await requireSiteCreationAccess(request);
    const limited = await requireSiteMutation(request, access);
    if (limited) return limited;
    return siteJson(await deleteGeneratedSite(request, access, await readSiteBody(request, 2048)));
  } catch (error) { return failure(error); }
}
