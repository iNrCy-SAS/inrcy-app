import type { SiteGeneratedProject } from "./generationContracts";
import { SITE_STATIC_CSS } from "./siteStaticStylesV1";
import { SITE_STATIC_V2_CSS, SITE_PROGRAM_V1_CSS } from "./siteStaticStylesV2";
import { SITE_DESIGN_IDENTITY_CSS } from "./siteDesignIdentityStyles";
export { SITE_STATIC_BASE_CSS, SITE_STATIC_ART_CSS, SITE_STATIC_CSS } from "./siteStaticStylesV1";

/** The historical export above remains byte-exact. Fonts and new compositions are V2 only. */
export function staticSiteStylesFor(project: SiteGeneratedProject): string {
  if (project.artDirection?.version !== 2) return SITE_STATIC_CSS;
  if (project.creationProgram?.version !== 1) return SITE_STATIC_V2_CSS;
  return SITE_STATIC_V2_CSS + SITE_PROGRAM_V1_CSS + (project.designIdentity ? SITE_DESIGN_IDENTITY_CSS : "");
}
