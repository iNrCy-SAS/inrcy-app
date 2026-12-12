import type { SiteGeneratedProject } from "./generationContracts";

/** Some historical sites were published before the provenance field existed. */
export function isLegacyFileSite(project: Pick<SiteGeneratedProject, "id" | "importSource"> | null | undefined): boolean {
  return Boolean(project && (project.id.startsWith("import-") || project.importSource));
}
