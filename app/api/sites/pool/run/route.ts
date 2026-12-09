import { siteError, siteJson } from "@/lib/sites/access";
import { runAdminPoolRequest } from "@/lib/sites/adminPoolRuntime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function POST(request: Request) {
  try {
    const result = await runAdminPoolRequest(request);
    return result instanceof Response ? result : siteJson(result);
  } catch (error) {
    if (error instanceof Error && error.message === "SITE_ACCESS_DENIED") return siteJson({ ok: false, code: "SITE_ACCESS_DENIED" }, 403);
    if (error instanceof Error && /^SITE_SQL_[A-Z_]{3,80}$/u.test(error.message)) return siteJson({ ok: false, code: error.message,
      error: "La préparation de l’hébergement demande une nouvelle vérification." }, 503);
    return siteError(error);
  }
}
