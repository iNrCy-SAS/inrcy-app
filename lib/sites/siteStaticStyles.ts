import type { SiteGeneratedProject } from "./generationContracts";
import { SITE_STATIC_CSS } from "./siteStaticStylesV1";
import { SITE_STATIC_V2_CSS } from "./siteStaticStylesV2";
export { SITE_STATIC_BASE_CSS, SITE_STATIC_ART_CSS, SITE_STATIC_CSS } from "./siteStaticStylesV1";

/** The historical export above remains byte-exact. Fonts and new compositions are V2 only. */
export function staticSiteStylesFor(project: SiteGeneratedProject): string {
  return project.artDirection?.version === 2 ? SITE_STATIC_V2_CSS : SITE_STATIC_CSS;
}
