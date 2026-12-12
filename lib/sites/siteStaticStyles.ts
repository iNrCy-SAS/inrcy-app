import type { SiteGeneratedProject } from "./generationContracts";
import { SITE_STATIC_CSS } from "./siteStaticStylesV1";
import { SITE_STATIC_V2_CSS, SITE_PROGRAM_V1_CSS } from "./siteStaticStylesV2";
import { SITE_DESIGN_IDENTITY_CSS, siteDesignIdentityStylesFor } from "./siteDesignIdentityStyles";
import { siteProgramShellStyles } from "./siteProgramShellStyles";
export { SITE_STATIC_BASE_CSS, SITE_STATIC_ART_CSS, SITE_STATIC_CSS } from "./siteStaticStylesV1";

const legalStyles = `
.inrcy-legal{display:flex;flex-wrap:wrap;gap:0 18px;max-width:100%;margin-inline-end:auto}
.inrcy-legal:has([open]),.inrcy-legal details[open]{width:100%}
.inrcy-legal summary{cursor:pointer;padding:12px 0;font:500 13px/1.5 var(--site-font-body);text-decoration:underline;text-underline-offset:.2em}
.inrcy-legal summary:focus-visible{outline:2px solid currentColor;outline-offset:2px}
.inrcy-legal details>div{max-width:75ch;font:400 15px/1.6 var(--site-font-body);letter-spacing:normal;padding:0 0 16px}
.inrcy-legal p,.inrcy-legal dl{margin:0 0 .7em}.inrcy-legal dt{font-weight:650}.inrcy-legal dd{margin:0 0 .6em;white-space:pre-line}.inrcy-legal p{white-space:pre-line}
`;

const SITE_PROGRAM_V2_MEDIA_CSS = `
.inrcy-image-enlarge{display:none}
@media(min-width:781px){
 .inrcy-site-v2 [data-page-opening="service3"] .inrcy-program-heading{container-type:inline-size}
 .inrcy-site-v2 [data-page-opening="service3"] h1{font-size:clamp(34px,11cqi,80px)}
}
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
  const legal = project.creationProgram?.version === 2 || project.legalProfile ? legalStyles : "";
  if (!project.creationProgram) return SITE_STATIC_V2_CSS + legal;
  const identityStyles = project.designIdentity
    ? project.creationProgram.version === 2 ? siteDesignIdentityStylesFor(project.designIdentity) : SITE_DESIGN_IDENTITY_CSS
    : "";
  return SITE_STATIC_V2_CSS + SITE_PROGRAM_V1_CSS + identityStyles
    + (project.creationProgram.version === 2 ? SITE_PROGRAM_V2_MEDIA_CSS + siteProgramShellStyles(project) : "") + legal;
}
