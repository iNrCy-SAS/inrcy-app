import type { SiteGeneratedProject } from "./generationContracts";
import { SITE_STATIC_CSS } from "./siteStaticStylesV1";
import { SITE_STATIC_V2_CSS, SITE_PROGRAM_V1_CSS } from "./siteStaticStylesV2";
import { SITE_DESIGN_IDENTITY_CSS, siteDesignIdentityStylesFor } from "./siteDesignIdentityStyles";
import { siteProgramShellStyles } from "./siteProgramShellStyles";
import { resolveSiteDesignSystem } from "./siteDesignSystems";
import { systemCompositionStyles } from "./siteSystemComposition";
import { SITE_IMMERSIVE_SHELL_CSS, siteDesignSystemShellStyles } from "./siteImmersiveShell";
import { SITE_IMMERSIVE_SECTIONS_CSS } from "./siteImmersiveSectionsStyles";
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

const immersiveCover = String.raw`
.inrcy-site[data-cover-style]{container-type:inline-size}
#inrcy-site-main>.inrcy-cover{--cover-ink:var(--block-bg,#101018);position:relative;isolation:isolate;display:grid;grid-template-columns:minmax(0,.88fr) minmax(0,1.12fr);grid-template-areas:none;align-items:center;gap:0;box-sizing:border-box;width:auto;max-width:none;min-height:clamp(530px,42vw,720px);margin:0 calc(50% - 50cqw);padding:clamp(55px,7vw,118px) max(var(--site-edge),calc(50cqw - var(--site-content)/2));background:var(--cover-ink);color:var(--block-text,#f7f5f2)}
#inrcy-site-main>.inrcy-cover:before,#inrcy-site-main>.inrcy-cover:after{content:none}
.inrcy-cover-copy{position:relative;z-index:1;min-width:0}
#inrcy-site-main .inrcy-cover h1{max-width:14ch;margin:0;font:650 clamp(56px,6.45vw,103px)/.99 var(--site-font-body);letter-spacing:-.06em;text-wrap:balance;color:inherit}
#inrcy-site-main .inrcy-cover .inrcy-site-kicker{margin:0 0 22px;color:inherit;font-weight:650;letter-spacing:.13em}
#inrcy-site-main .inrcy-cover .inrcy-site-kicker:before{width:24px;height:2px;background:var(--site-accent)}
.inrcy-cover-lead{max-width:42ch;margin:24px 0 0;font:400 clamp(16px,1.26vw,19px)/1.55 var(--site-font-body);white-space:pre-line}
#inrcy-site-main .inrcy-cover .inrcy-site-cta{margin:27px 0 0;padding:13px 22px;gap:22px;border-radius:4px;background:var(--site-accent);color:var(--site-button-text);border:1px solid currentColor}
#inrcy-site-main .inrcy-cover .inrcy-site-cta:focus-visible{outline:3px solid var(--block-text,#f7f5f2);outline-offset:4px}
.inrcy-cover-art{position:absolute;inset:0 0 0 41%;margin:0;overflow:hidden}
.inrcy-cover-art img{width:100%;height:100%;display:block;object-fit:cover;object-position:70% center;mask-image:linear-gradient(90deg,transparent,#000 22%)}
.inrcy-cover-art[data-image-shape=portrait] img{object-fit:contain}
#inrcy-site-main .inrcy-cover-art figcaption{left:auto;right:var(--site-edge);bottom:14px}
#inrcy-site-main>.inrcy-cover[data-has-image=false]{grid-template-columns:minmax(0,1fr);min-height:clamp(370px,34vw,520px)}
@media(max-width:780px){
 #inrcy-site-main>.inrcy-cover{display:flex;flex-direction:column;align-items:stretch;min-height:0;padding:38px 0 0}
 .inrcy-cover-copy{padding:0 var(--site-edge)}
 #inrcy-site-main .inrcy-cover h1{font-size:clamp(44px,11.8vw,76px);max-width:16ch}
 #inrcy-site-main .inrcy-cover .inrcy-site-kicker{margin-bottom:14px}
 .inrcy-cover-lead{margin-top:16px}
 #inrcy-site-main .inrcy-cover .inrcy-site-cta{margin-top:16px}
 .inrcy-cover-art{position:relative;inset:auto;aspect-ratio:1.75;max-height:350px;margin-top:8px}
 .inrcy-cover-art img{object-position:center;mask-image:linear-gradient(180deg,transparent,#000 18%)}
 #inrcy-site-main>.inrcy-cover[data-has-image=false]{padding-bottom:38px;min-height:0}
}
@media(prefers-reduced-motion:reduce){#inrcy-site-main .inrcy-cover .inrcy-site-cta{transition:none;transform:none}}
`;

// The cover replaces programme-specific home openings. Keep every shared selector
// (including those also targeting About) and the original sheet for earlier sites.
const immersiveProgramStyles = SITE_PROGRAM_V1_CSS.replace(/^[ \t]*\.inrcy-site-v2 (?:\.inrcy-site-intro)?\[data-page-opening="(?:essential|local-guide|offer-collection|field-guide|decision-guide|magazine)"\][^{,\n]*\{[^{}\n]*\}\r?$/gmu, "");

// Signed systems use their own masthead. Omit only complete legacy navigation rules.
const articleBase = SITE_STATIC_V2_CSS.split("\n").filter(line => {
  const start = line.indexOf("{");
  return !line.trimStart().startsWith(".inrcy-site-v2") || start < 0 || !line.trimEnd().endsWith("}")
    || !line.slice(0,start).split(",").every(selector => /inrcy-site-mobile-menu|inrcy-site-nav\b|inrcy-site-footer-(?:nav|brand|contact|utility)|inrcy-site-colophon|data-nav-mode/u.test(selector));
}).join("\n");

const readingStyles = `
.inrcy-site-v2 .inrcy-reading{min-width:0;max-width:65ch;overflow-wrap:anywhere}
.inrcy-site-v2 .inrcy-reading>p{margin:0;white-space:pre-line}
.inrcy-site-v2 .inrcy-reading>p+p{margin-top:.9em}
.inrcy-section-heading>.inrcy-reading,.inrcy-edition-copy>.inrcy-reading{margin-top:1.2em}
.inrcy-site-v2 [data-layout=statement] .inrcy-reading{margin-left:auto;max-width:58ch}
.inrcy-site-v2 .inrcy-section-items h3+p{margin-top:.55em}
@media(min-width:781px){[data-layout=diptych]>.inrcy-section-heading>.inrcy-reading{grid-column:2;margin-top:0}}
`;

const articleStyles = `
.inrcy-site-v2 .inrcy-article{min-width:0;padding:clamp(22px,4vw,62px);background:var(--article-bg);color:var(--article-text);border:0;border-radius:0}
.inrcy-site-v2[data-design-identity=luxury] .inrcy-article{border-block-start:1px solid color-mix(in srgb,var(--article-text) 40%,transparent);background-image:linear-gradient(115deg,transparent 58%,color-mix(in srgb,var(--article-text) 5%,transparent))}
.inrcy-site-v2[data-design-identity=dynamic] .inrcy-article{border-inline-start:clamp(4px,.6vw,9px) solid color-mix(in srgb,var(--article-text) 55%,var(--article-bg))}
.inrcy-site-v2[data-design-identity=authentic] .inrcy-article{background-image:radial-gradient(circle at 97% 4%,color-mix(in srgb,var(--article-text) 9%,transparent),transparent 40%)}
@media(hover:hover) and (prefers-reduced-motion:no-preference){.inrcy-article .inrcy-site-cta{transition:transform .18s ease}.inrcy-article .inrcy-site-cta:hover{transform:translateY(-2px)}}
.inrcy-article[data-reading-layout],.inrcy-article [data-reading-layout]{display:grid;grid-template-columns:minmax(0,1.05fr) minmax(0,1fr);grid-template-areas:"head head" "art copy";gap:clamp(16px,3vw,48px);align-items:start}
.inrcy-article [data-reading-layout]{grid-template-areas:"art copy"}
.inrcy-site-v2 .inrcy-article h2{grid-area:head;max-width:32ch;font-size:clamp(28px,3.1vw,48px);line-height:1.13}
.inrcy-article-opening hgroup{grid-area:head;align-self:start;margin:0}
.inrcy-site-v2 .inrcy-article-opening h1{font-size:clamp(38px,5vw,76px);max-width:24ch;margin:0}
.inrcy-site-v2 .inrcy-article-opening hgroup h2{font:500 clamp(17px,1.4vw,23px)/1.4 var(--site-font-body);letter-spacing:normal;margin-top:.7em}
.inrcy-site-v2 .inrcy-article-opening[data-illustrated=true]{grid-template-columns:minmax(0,1.12fr) minmax(0,1fr);grid-template-areas:"head art" "copy art";align-items:start}
.inrcy-site-v2 .inrcy-article-opening .inrcy-article-art figure{max-height:48vh}
.inrcy-article-art{grid-area:art;min-width:0}.inrcy-article-copy{grid-area:copy;min-width:0;max-width:70ch}
.inrcy-article-art>.inrcy-section-media,.inrcy-article-art>.inrcy-territory{margin:0}
.inrcy-article-art .inrcy-section-image{aspect-ratio:4/3}
.inrcy-article .inrcy-section-items{display:grid;gap:.8em;margin:1.2em 0;grid-template-columns:repeat(auto-fit,minmax(min(100%,230px),1fr))}
.inrcy-article .inrcy-section-items li{border:0;border-inline-start:2px solid currentColor;padding:.15em 0 .15em 1em;color:inherit;background:transparent;min-height:0}
.inrcy-article .inrcy-site-cta{margin-top:1.25em;background:var(--article-text);color:var(--article-bg)}
.inrcy-article[data-reading-layout=right],.inrcy-article [data-reading-layout=right]{grid-template-areas:"head head" "copy art"}
.inrcy-article[data-reading-layout=panorama],.inrcy-article [data-reading-layout=panorama]{grid-template-areas:"head head" "copy copy" "art art"}
.inrcy-article[data-reading-layout=inset],.inrcy-article [data-reading-layout=inset]{grid-template-columns:minmax(0,1.4fr) minmax(0,.6fr);grid-template-areas:"head art" "copy art"}
.inrcy-article[data-reading-layout=portrait],.inrcy-article [data-reading-layout=portrait]{grid-template-columns:minmax(0,.7fr) minmax(0,1.3fr);grid-template-areas:"art head" "art copy"}
.inrcy-article[data-reading-layout=spread],.inrcy-article [data-reading-layout=spread]{grid-template-areas:"head copy" "art art"}
.inrcy-article[data-reading-layout=spread] .inrcy-article-copy{justify-self:center}
[data-reading-layout=panorama] .inrcy-section-image,[data-reading-layout=spread] .inrcy-section-image{aspect-ratio:3.4;max-height:36vh}
[data-reading-layout=portrait] .inrcy-section-image{aspect-ratio:3/4}
@media(min-width:781px){.inrcy-article:is([data-reading-layout=portrait],[data-reading-layout=inset],.inrcy-article-opening)[data-illustrated=true]{grid-template-rows:max-content 1fr}.inrcy-article[data-reading-layout=portrait] .inrcy-section-image[data-image-shape=landscape]{aspect-ratio:1.5}}
.inrcy-article [data-illustrated=false],.inrcy-article[data-illustrated=false]{display:block}.inrcy-article[data-illustrated=false]>h2{margin-bottom:.55em}
.inrcy-article-tail,.inrcy-opening-tail{grid-column:1/-1;min-width:0}
.inrcy-site-v2 .inrcy-article-tail>.inrcy-reading,.inrcy-site-v2 .inrcy-opening-tail>.inrcy-reading{columns:34ch 2;column-gap:clamp(24px,4vw,70px);max-width:132ch;orphans:3;widows:3}
.inrcy-article .inrcy-section-number{margin-bottom:.4em}
.inrcy-article[data-offer-directory] .inrcy-program-offers{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));gap:18px}
.inrcy-article[data-offer-directory] .inrcy-program-offers a{display:grid;grid-template-columns:1fr auto;align-content:start;gap:7px;min-width:0}
.inrcy-article[data-offer-directory] .inrcy-program-offers :is(figure,span){grid-column:1/-1}
.inrcy-article[data-offer-directory] .inrcy-program-offers figure{aspect-ratio:2.4;max-height:150px;margin:0}
.inrcy-article[data-offer-directory] .inrcy-program-offers svg{width:20px;height:20px}
.inrcy-site-v2 .inrcy-site-sections:has(.inrcy-article){row-gap:clamp(20px,3vw,48px)}
.inrcy-site-v2 [data-system-opening]:has(.inrcy-opening-tail){align-items:start;gap:clamp(16px,2.4vw,32px) 5%}
.inrcy-site-v2 .inrcy-opening-tail{position:relative;z-index:1;margin-top:1em}
.inrcy-site-v2 .inrcy-cover:has(.inrcy-opening-tail) .inrcy-cover-art{position:relative;inset:auto;grid-area:1/2;aspect-ratio:1.4}
@media(max-width:780px){.inrcy-site-v2 .inrcy-opening-tail{padding-inline:var(--site-edge)}.inrcy-site-v2 .inrcy-opening-tail>.inrcy-reading,.inrcy-site-v2 .inrcy-article-tail>.inrcy-reading{columns:auto}}
@media(max-width:780px){.inrcy-article[data-reading-layout],.inrcy-article [data-reading-layout],.inrcy-site-v2 .inrcy-article-opening[data-illustrated=true]{grid-template-columns:minmax(0,1fr);grid-template-areas:"head" "copy" "art";gap:18px}.inrcy-article .inrcy-article-art figure{max-height:46vh}}
`;

export function staticSiteStylesFor(project: SiteGeneratedProject): string {
  if (project.artDirection?.version !== 2) return SITE_STATIC_CSS;
  const legal = project.creationProgram?.version === 2 || project.legalProfile ? legalStyles : "";
  if (!project.creationProgram) return SITE_STATIC_V2_CSS + legal;
  const identityStyles = project.designIdentity
    ? project.creationProgram.version === 2 ? siteDesignIdentityStylesFor(project.designIdentity) : SITE_DESIGN_IDENTITY_CSS
    : "";
  const system = resolveSiteDesignSystem(project);
  if (system) {
    const shell = siteDesignSystemShellStyles(system);
    const longForm = project.editorialVolume === "long-form-v1";
    const composition = system.opening === "immersive" ? immersiveCover + (longForm ? "" : SITE_IMMERSIVE_SECTIONS_CSS) : systemCompositionStyles(system);
    const territory = project.serviceAreas?.length && project.pages.some(page=>page.id==="area")
      ? ".inrcy-territory{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,290px),1fr));align-items:center;gap:clamp(20px,5vw,84px);margin:clamp(24px,5vw,74px) 0}.inrcy-territory-art{overflow:hidden}.inrcy-territory svg{display:block;width:100%;height:auto}.inrcy-territory ul{list-style:none;padding:0}.inrcy-territory li{padding:.65em 0;border-bottom:1px solid currentColor;overflow-wrap:anywhere}" : "";
    const sheet = (longForm ? articleBase : SITE_STATIC_V2_CSS) + immersiveProgramStyles + identityStyles + SITE_PROGRAM_V2_MEDIA_CSS + shell + composition + territory + legal;
    const reading = project.pages.some(page => page.sections.some(block => /\n[\t \r]*\n/u.test(block.body) || block.items.some(item => /\n[\t \r]*\n/u.test(item))));
    // Whitespace between rule boundaries is optional. Retain the host's raw byte budget even for the illustrated edition.
    return longForm || reading ? (sheet + readingStyles + (longForm ? articleStyles : "")).replace(/\}\r?\n[ \t]*/gu, "}") : sheet;
  }
  const extendedReading = project.editorialVolume === "long-form-v1" ? readingStyles : "";
  if (project.coverStyle === "immersive") return SITE_STATIC_V2_CSS + immersiveProgramStyles + identityStyles + SITE_PROGRAM_V2_MEDIA_CSS
    + SITE_IMMERSIVE_SHELL_CSS + immersiveCover + SITE_IMMERSIVE_SECTIONS_CSS + legal + extendedReading;
  return SITE_STATIC_V2_CSS + SITE_PROGRAM_V1_CSS + identityStyles
    + (project.creationProgram.version === 2 ? SITE_PROGRAM_V2_MEDIA_CSS + siteProgramShellStyles(project) : "") + legal + extendedReading;
}
