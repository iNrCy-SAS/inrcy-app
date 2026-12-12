import type { SiteGeneratedProject } from "./generationContracts";
import { SITE_STATIC_CSS } from "./siteStaticStylesV1";
import { SITE_STATIC_V2_CSS, SITE_PROGRAM_V1_CSS } from "./siteStaticStylesV2";
import { SITE_DESIGN_IDENTITY_CSS } from "./siteDesignIdentityStyles";
export { SITE_STATIC_BASE_CSS, SITE_STATIC_ART_CSS, SITE_STATIC_CSS } from "./siteStaticStylesV1";

const SITE_PROGRAM_V2_MEDIA_CSS = `
.inrcy-image-enlarge{display:none}
@media(max-width:600px){
 .inrcy-site-v2 [data-page-opening] .inrcy-program-art[data-paired][data-wide-pair]{width:100%;grid-template-columns:minmax(0,1fr);gap:16px}
 .inrcy-site-v2 [data-page-opening] .inrcy-program-art[data-wide-pair] figure[data-image-shape]{height:auto;max-height:none;aspect-ratio:auto;margin:0}
 .inrcy-site-v2 [data-wide-pair] figure[data-image-shape] img{position:static;height:auto;transform:none}
 .inrcy-site-v2 .inrcy-image-enlarge{display:flex;align-items:center;justify-content:flex-end;gap:8px;min-height:44px;padding:4px 12px;font:500 14px/1.35 var(--site-font-body);text-decoration:underline;background:var(--site-surface);color:var(--site-card-text)}
 .inrcy-image-enlarge svg{width:16px;height:16px}
 .inrcy-site-v2 .inrcy-image-enlarge:focus-visible{outline:2px solid currentColor;outline-offset:-3px}
}`;

/** The historical export above remains byte-exact. Fonts and new compositions are V2 only. */
export function staticSiteStylesFor(project: SiteGeneratedProject): string {
  if (project.artDirection?.version !== 2) return SITE_STATIC_CSS;
  if (!project.creationProgram) return SITE_STATIC_V2_CSS;
  return SITE_STATIC_V2_CSS + SITE_PROGRAM_V1_CSS + (project.designIdentity ? SITE_DESIGN_IDENTITY_CSS : "")
    + (project.creationProgram.version === 2 ? SITE_PROGRAM_V2_MEDIA_CSS : "");
}
