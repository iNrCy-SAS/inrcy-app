import "server-only";
import { requireSiteCreationAccess } from "./creationAccess";
import { SiteApiError, type SiteAccess } from "./access";
import { normalizeSiteImage } from "./siteImages";
import { parseGeneratedSite } from "./generatedProject";
import { enforceRateLimit } from "@/lib/rateLimit";
import { importSiteFileWith } from "./siteImportService";
import { attestSiteImport } from "./siteImportProvenance";
import { claimImportedSiteBase } from "./siteAccountBase";

export async function importSiteFile(request: Request) {
  return importSiteFileWith(request, {
    requireAccess: requireSiteCreationAccess,
    async assertMutation(request: Request, access: SiteAccess) {
      let origin: URL; try { origin = new URL(request.headers.get("origin") || ""); } catch { throw new SiteApiError("SITE_ORIGIN_REJECTED", 403); }
      if (origin.origin !== new URL(request.url).origin || request.headers.get("sec-fetch-site") === "cross-site") throw new SiteApiError("SITE_ORIGIN_REJECTED", 403);
      return enforceRateLimit({ name: "site_file_import", identifier: `${access.actorId}:${access.accountId}`, limit: 12, window: "10 m", fallbackLimit: 6, failClosed: true });
    },
    async revalidate(request: Request, access: SiteAccess) {
      request.signal.throwIfAborted(); const current = await requireSiteCreationAccess(request);
      if (current.actorId !== access.actorId || current.accountId !== access.accountId) throw new SiteApiError("SITE_ACCOUNT_CHANGED", 409);
    },
    normalizeRaster: normalizeSiteImage, validateProject: parseGeneratedSite, attestApprovedProject: attestSiteImport, claimBase: claimImportedSiteBase,
  });
}
