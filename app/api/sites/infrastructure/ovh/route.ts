import { requireSiteAccess, siteError, siteJson } from "@/lib/sites/access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function rejectCredentialMutation(request: Request) {
  try {
    await requireSiteAccess(request, true);
    // Retired credential endpoint: do not read a body, access storage or contact OVH.
    const response = siteJson({ ok: false, code: "SITE_INVALID_REQUEST", error: "Cette opération n’est pas disponible." }, 405);
    response.headers.set("Allow", "");
    return response;
  } catch (error) { return siteError(error); }
}

export async function POST(request: Request) { return rejectCredentialMutation(request); }
export async function PUT(request: Request) { return rejectCredentialMutation(request); }
export async function PATCH(request: Request) { return rejectCredentialMutation(request); }
export async function DELETE(request: Request) { return rejectCredentialMutation(request); }
