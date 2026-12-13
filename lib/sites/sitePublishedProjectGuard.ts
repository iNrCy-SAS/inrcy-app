import "server-only";
import type { SiteAccess } from "./access";
import type { SiteGeneratedProject } from "./generationContracts";
import { isLegacyFileSite } from "./siteLegacyFileProject";

/** Unmarked native projects follow their existing admission. A historical site
 * must retain the identity and provenance of this account's applied snapshot. */
export async function publishedFileReference(access: Pick<SiteAccess,"accountId"|"actorId">, project: SiteGeneratedProject, signal: AbortSignal) {
  if (!isLegacyFileSite(project)) return undefined;
  const { readPublishedSiteImport } = await import("./sitePublishedImport");
  const published = await readPublishedSiteImport(access,project.id,signal);
  if (!published || published.id !== project.id || published.generatedAt !== project.generatedAt
    || JSON.stringify(published.importSource) !== JSON.stringify(project.importSource)) return null;
  return published;
}

export async function requirePublishedFileReference(access: Pick<SiteAccess,"accountId"|"actorId">, project: SiteGeneratedProject, signal: AbortSignal) {
  const published = await publishedFileReference(access,project,signal);
  if (published === null) {
    const { SiteApiError } = await import("./access");
    throw new SiteApiError("SITE_IMPORT_REFINEMENT_UNAVAILABLE",409);
  }
  return published;
}
