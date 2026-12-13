import { generatedAccentText } from "./generatedProject";
import { blockAppearanceStyles } from "./siteBlockAppearance";
import { correspondenceStyles } from "./siteCorrespondence";
import type { SiteGeneratedProject } from "./generationContracts";
import { SITE_STATIC_CSS } from "./siteStaticStylesV1";
import { SITE_STATIC_V2_CSS, SITE_STATIC_V2_LAYOUT_CSS, SITE_PROGRAM_V1_CSS } from "./siteStaticStylesV2";
import { SITE_TYPOGRAPHY_V2_CSS } from "./siteTypographyV2Fonts";
import { SITE_DESIGN_IDENTITY_CSS, siteDesignIdentityStylesFor } from "./siteDesignIdentityStyles";
import { siteProgramShellStyles } from "./siteProgramShellStyles";
import { resolveSiteDesignSystem } from "./siteDesignSystems";
import { sitePageArchitectureStyles } from "./sitePageArchitecture";
import { offerDirectoryStyles } from "./siteOfferDirectory";
import { siteColourPrintStyles } from "./siteColourPrint";
import { siteEditionPaletteStyles } from "./siteEditionPalette";
import { siteReadingCompositionStyles } from "./siteReadingComposition";
import { siteDecisionLinkStyles } from "./siteDecisionLink";
import { systemCompositionStyles } from "./siteSystemComposition";
import { SITE_IMMERSIVE_SHELL_CSS, siteDesignSystemShellStyles } from "./siteImmersiveShell";
import { SITE_IMMERSIVE_SECTIONS_CSS } from "./siteImmersiveSectionsStyles";
import { editorialCollectionStyles, SITE_EDITORIAL_SPREAD_CSS } from "./siteEditorialSpreads";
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
const signedBase = SITE_STATIC_V2_LAYOUT_CSS.split("\n").filter(line => {
  const start = line.indexOf("{");
  return !line.trimStart().startsWith(".inrcy-site-v2") || start < 0 || !line.trimEnd().endsWith("}")
    || !line.slice(0,start).split(",").every(selector => /inrcy-site-mobile-menu|inrcy-site-nav\b|inrcy-site-footer-(?:nav|brand|contact|utility)|inrcy-site-colophon|data-nav-mode/u.test(selector));
}).join("\n");

// Each signed project carries a finite set of root attributes across its pages.
// Keep every local hero choice and mixed selector list that can still match.
function signedBaseFor(project: SiteGeneratedProject): string {
  const art = project.artDirection;
  if (art?.version !== 2) return signedBase;
  const heroLayouts = new Set<string>([art.hero]);
  for (const page of project.pages) for (const {presentation} of page.sections) {
    if (presentation?.heroLayout) heroLayouts.add(presentation.heroLayout);
  }
  const chosen: Record<string,string> = {"art-concept":art.concept,rhythm:art.rhythm,signature:art.signature,grid:art.grid,
    header:art.header,detail:art.detail,spacing:art.spacing,typography:art.typography,"image-frame":art.imageFrame,"image-position":art.imagePosition};
  return signedBase.split("\n").filter(line => {
    const opening = line.indexOf("{"), closing = line.indexOf("}");
    if (opening < 0 || !line.trimStart().startsWith(".inrcy-site-v2[") || closing !== line.trimEnd().length-1) return true;
    return !line.slice(0,opening).split(",").every(selector => {
      const root = /^\s*\.inrcy-site-v2((?:\[data-[\w-]+(?:="[\w-]+")?\])+)/u.exec(selector)?.[1];
      if (!root) return false;
      return [...root.matchAll(/\[data-([\w-]+)="([\w-]+)"\]/gu)].some(([,name,value]) => name === "hero-layout"
        ? !heroLayouts.has(value)
        : Object.hasOwn(chosen,name) && value !== chosen[name]);
    });
  }).join("\n");
}

function signedProgramStyles(project: SiteGeneratedProject): string {
  const openings = new Set<string>();
  if (project.creationProgram) openings.add(project.creationProgram.id);
  for (const page of project.pages) {
    const first = page.sections[0]?.presentation;
    const hero = page.sections.find(block=>block.type==="hero");
    if (hero?.presentation?.heroLayout) continue;
    // On these pages the first long article replaces the legacy programme opening.
    if (project.editorialVolume !== "long-form-v1" || page.id === "home" || first?.layout || first?.density || hero) openings.add(page.id);
  }
  return immersiveProgramStyles.split("\n").filter(line=>{
    const opening = line.indexOf("{");
    if (opening<0 || line.indexOf("}")!==line.trimEnd().length-1) return true;
    return !line.slice(0,opening).split(",").every(selector=>{
      const match = /^\s*\.inrcy-site-v2 (?:\.inrcy-site-intro)?\[data-page-opening="([\w-]+)"\]/u.exec(selector);
      return match && !openings.has(match[1]);
    });
  }).join("\n");
}

const signedFrame = `
.inrcy-related{display:flex;flex-wrap:wrap;align-items:baseline;gap:8px clamp(18px,3vw,44px);margin-block:clamp(20px,4vw,54px);padding-block:14px;border-block:1px solid var(--site-rule);color:var(--site-text)}
.inrcy-related h2{margin:0;font:650 1.05rem/1.4 var(--site-font-body)}
.inrcy-related ul{display:flex;flex:1 1 32rem;flex-wrap:wrap;align-items:center;gap:0 1.5rem;list-style:none;margin:0;padding:0}
.inrcy-related li{min-width:0}.inrcy-related li>a{display:inline-flex;align-items:center;min-height:44px;overflow-wrap:anywhere}
.inrcy-related a:not(.inrcy-site-cta){color:inherit;text-decoration:underline;text-underline-offset:.2em}
.inrcy-related a:focus-visible{outline:2px solid currentColor;outline-offset:3px}

.inrcy-site-v2[data-design-system]{--site-content:100%;--site-edge:clamp(16px,2.4vw,48px)}
#inrcy-site-main>.inrcy-site-sections{grid-template-columns:minmax(0,1fr)}
#inrcy-site-main>.inrcy-site-sections>:where(section,article,.inrcy-editorial-pair,.inrcy-visual-index){box-sizing:border-box;min-width:0;width:100%;max-width:none;margin-inline:0;justify-self:stretch}
#inrcy-site-main .inrcy-project-section[data-color-block]:before{inset-inline:0}
.inrcy-site-contact-form>:is(h2,form){max-width:920px;margin-inline:auto}
.inrcy-site-contact-form>h2{width:min(100%,920px)}
.inrcy-contact-opening{display:grid;grid-template:"heading form" auto "channels form" 1fr / minmax(0,.8fr) minmax(0,1.2fr);align-items:start;gap:clamp(16px,2.4vw,36px);padding:clamp(20px,4vw,64px);background:var(--site-tint);color:var(--site-tint-text)}
.inrcy-contact-heading{grid-area:heading;border-top:2px solid currentColor;padding-top:1em}
.inrcy-contact-heading h1{font:600 clamp(2rem,4.4vw,5rem)/1.06 var(--site-font-display);letter-spacing:-.035em;margin:.2em 0 0;overflow-wrap:anywhere}
.inrcy-contact-opening>.inrcy-site-contact-form{grid-area:form;display:block;min-width:0;width:100%;max-width:980px;box-sizing:border-box;justify-self:end}
.inrcy-contact-opening .inrcy-site-contact-form>h2{font-size:clamp(1.35rem,2.4vw,2.25rem);line-height:1.15;letter-spacing:-.02em}
.inrcy-contact-opening .inrcy-site-contact-links{grid-area:channels;display:grid;align-self:start;gap:8px;min-width:0;margin:0}
.inrcy-contact-opening .inrcy-site-contact-links a{min-width:0;overflow-wrap:anywhere}
.inrcy-contact-opening :is(input,textarea,button,a):focus-visible{outline:2px solid currentColor;outline-offset:3px}
@media(max-width:740px){.inrcy-contact-opening{grid-template:"heading" auto "form" auto "channels" auto / minmax(0,1fr);padding:16px;gap:16px}.inrcy-contact-heading h1{font-size:clamp(1.7rem,6.6vw,2.8rem)}}
#inrcy-site-main :is(.inrcy-program-offers,.inrcy-edition-offers):has(.inrcy-offer-card){display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:clamp(12px,1.8vw,32px);width:100%;list-style:none;padding:0}
#inrcy-site-main li:has(>.inrcy-offer-card){display:flex;min-width:0;padding:0;border:0;background:none}
#inrcy-site-main a.inrcy-offer-card{display:flex;flex-direction:column;align-items:stretch;justify-content:start;flex:1;gap:12px;padding:clamp(8px,1vw,18px) 0 0;background:none;color:inherit;border:0;border-top:3px solid var(--offer-rule);border-radius:0;text-decoration:none;text-align:start}
#inrcy-site-main .inrcy-offer-card h3{margin:0}
#inrcy-site-main .inrcy-offer-card strong{display:block;color:inherit;line-height:1.13;border:0;padding:0}
#inrcy-site-main .inrcy-offer-card figure{position:relative;width:100%;aspect-ratio:1.9;height:auto;max-height:none;overflow:hidden;margin:0 0 6px}
#inrcy-site-main .inrcy-offer-card img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
#inrcy-site-main .inrcy-offer-card .inrcy-offer-link{display:flex;gap:10px;justify-content:space-between;align-items:center;margin-top:auto;padding-top:16px;border-top:1px solid currentColor;font-weight:600}
#inrcy-site-main .inrcy-offer-card svg{flex:none;width:20px;height:20px}
.inrcy-offer-card:is(:hover,:focus-visible) .inrcy-offer-link{text-decoration:underline;text-underline-offset:.2em}
@media(max-width:740px){#inrcy-site-main :is(.inrcy-program-offers,.inrcy-edition-offers):has(.inrcy-offer-card){grid-template-columns:minmax(0,1fr)}}
`;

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
.inrcy-site-v2 .inrcy-article{container:site-article/inline-size;min-width:0;padding:clamp(22px,4vw,62px);background:var(--article-bg);color:var(--article-text);border:0;border-radius:0}
.inrcy-site-v2[data-design-identity=luxury] .inrcy-article{border-block-start:1px solid color-mix(in srgb,var(--article-text) 40%,transparent);background-image:linear-gradient(115deg,transparent 58%,color-mix(in srgb,var(--article-text) 5%,transparent))}
.inrcy-site-v2[data-design-identity=dynamic] .inrcy-article{border-inline-start:clamp(4px,.6vw,9px) solid color-mix(in srgb,var(--article-text) 55%,var(--article-bg))}
.inrcy-site-v2[data-design-identity=authentic] .inrcy-article{background-image:radial-gradient(circle at 97% 4%,color-mix(in srgb,var(--article-text) 9%,transparent),transparent 40%)}
@media(hover:hover) and (prefers-reduced-motion:no-preference){.inrcy-article .inrcy-site-cta{transition:transform .18s ease}.inrcy-article .inrcy-site-cta:hover{transform:translateY(-2px)}}
.inrcy-article-grid{--plate:39%;display:grid;grid-template-columns:minmax(0,1fr) var(--plate);grid-template-rows:max-content 1fr;grid-template-areas:"copy art" "more art";column-gap:clamp(22px,3.5vw,60px);align-items:start}
.inrcy-article-grid[data-side=start]{grid-template-columns:var(--plate) minmax(0,1fr);grid-template-areas:"art copy" "art more"}
.inrcy-article-grid[data-frame=portrait]{--plate:32%}.inrcy-article-grid[data-frame=wide],.inrcy-article-grid[data-frame=gallery]{--plate:46%}
.inrcy-article-grid[data-copy-length=short]{--plate:32%}.inrcy-article-grid[data-frame=text]{display:block}
.inrcy-article-grid[data-wrap-art]{display:flow-root;max-width:100ch}.inrcy-article-grid[data-wrap-art] .inrcy-article-art{float:inline-end;width:36%;margin:0 0 .75em 1em}.inrcy-site-v2 .inrcy-article [data-wrap-art] .inrcy-article-copy>p{max-width:none}
.inrcy-site-v2 .inrcy-article h2{max-width:32ch;margin:0 0 .45em;font-size:clamp(27px,2.65vw,44px);line-height:1.12;text-wrap:balance}
.inrcy-article-heading{margin:0 0 .8em;break-inside:avoid}
.inrcy-site-v2 .inrcy-article-opening h1{font-size:clamp(38px,5vw,76px);max-width:24ch;margin:0}
.inrcy-site-v2 .inrcy-article-heading h2{font:500 clamp(17px,1.4vw,23px)/1.4 var(--site-font-body);letter-spacing:normal;margin-top:.7em}
.inrcy-article-art{grid-area:art;min-width:0}.inrcy-article-copy{grid-area:copy;min-width:0}.inrcy-article-more{grid-area:more;min-width:0;margin-top:1em}
.inrcy-site-v2 .inrcy-article :is(.inrcy-section-media,.inrcy-territory){margin:0}
.inrcy-site-v2 .inrcy-article [data-gallery-layout=single] figure{width:100%;aspect-ratio:1.5;margin:0;max-height:28rem}
.inrcy-site-v2 .inrcy-article-grid[data-frame=portrait] [data-gallery-layout=single] .inrcy-section-image:first-of-type{aspect-ratio:4/5}
.inrcy-site-v2 .inrcy-article [data-frame=wide] figure{aspect-ratio:2}
.inrcy-site-v2 .inrcy-article [data-copy-length=short] figure{max-height:15rem}
.inrcy-site-v2 .inrcy-article :is(.inrcy-article-copy,.inrcy-article-more,.inrcy-article-tail)>p{margin:0;max-width:72ch;white-space:pre-line;overflow-wrap:anywhere}
.inrcy-article h2,.inrcy-article-heading{break-after:avoid}
.inrcy-article .inrcy-section-items{display:grid;gap:.8em;margin:1.2em 0;grid-template-columns:repeat(auto-fit,minmax(min(100%,230px),1fr))}
.inrcy-article .inrcy-section-items li{border:0;border-inline-start:2px solid currentColor;padding:.15em 0 .15em 1em;color:inherit;background:transparent;min-height:0}
.inrcy-article .inrcy-site-cta{margin-top:1.25em;background:var(--article-text);color:var(--article-bg)}
.inrcy-article-tail{min-width:0;margin-top:clamp(18px,2.3vw,34px)}.inrcy-opening-tail{grid-column:1/-1;min-width:0}
.inrcy-site-v2 .inrcy-article-tail>.inrcy-reading,.inrcy-site-v2 .inrcy-opening-tail>.inrcy-reading,.inrcy-article [data-frame=text][data-copy-length=long] .inrcy-reading{columns:34ch 2;column-gap:clamp(24px,4vw,62px);max-width:140ch;orphans:3;widows:3}
.inrcy-site-v2 .inrcy-article [data-frame=text] .inrcy-reading>p+p{margin-block-start:1em}
.inrcy-site-v2 .inrcy-article[data-section=story][data-illustrated=false]:not(.inrcy-article-opening,[data-local-surface]){background:var(--article-bg);border:0;border-top:1px solid color-mix(in srgb,currentColor 28%,transparent)}
@container site-article (min-width:800px){.inrcy-article[data-section=story]:not(.inrcy-article-opening) [data-frame=text] .inrcy-article-copy{display:grid;grid-template-columns:minmax(14ch,.8fr) minmax(0,1.4fr);gap:clamp(20px,4vw,64px);align-items:start}.inrcy-article[data-section=story] [data-frame=text] .inrcy-article-copy>.inrcy-reading{columns:auto;max-width:76ch}}
.inrcy-article .inrcy-section-number{margin-bottom:.4em}
.inrcy-site-v2 .inrcy-site-sections:has(.inrcy-article){row-gap:clamp(20px,3vw,48px)}
.inrcy-site-v2 [data-system-opening]:has(.inrcy-opening-tail){align-items:start;gap:clamp(16px,2.4vw,32px) 5%}
.inrcy-site-v2 .inrcy-opening-tail{position:relative;z-index:1;margin-top:1em}
.inrcy-site-v2 .inrcy-cover:has(.inrcy-opening-tail) .inrcy-cover-art{position:relative;inset:auto;grid-area:1/2;aspect-ratio:1.4}
@container site-article (max-width:660px){.inrcy-article .inrcy-article-grid{display:block}.inrcy-article-copy+.inrcy-article-art{margin-top:1em}.inrcy-site-v2 .inrcy-article-tail>.inrcy-reading,.inrcy-article [data-frame=text][data-copy-length=long] .inrcy-reading{columns:auto}.inrcy-site-v2 .inrcy-article-grid[data-frame=portrait] [data-gallery-layout=single] .inrcy-section-image:first-of-type{max-height:22rem}}
@media(max-width:780px){.inrcy-site-v2 .inrcy-opening-tail{padding-inline:var(--site-edge)}.inrcy-site-v2 .inrcy-opening-tail>.inrcy-reading{columns:auto}}
`;

export function staticSiteStylesFor(project: SiteGeneratedProject, embeddedFonts = true): string {
  const base = baseSiteStyles(project, embeddedFonts);
  return project.artDirection?.version === 2 ? base + blockAppearanceStyles(project, generatedAccentText) : base;
}

export function baseSiteStyles(project: SiteGeneratedProject, embeddedFonts = true): string {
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
    const sheet = signedBaseFor(project) + signedProgramStyles(project) + identityStyles + SITE_PROGRAM_V2_MEDIA_CSS + shell + composition + territory + legal + signedFrame;
    const reading = project.pages.some(page => page.sections.some(block => /\n[\t \r]*\n/u.test(block.body) || block.items.some(item => /\n[\t \r]*\n/u.test(item))));
    // Whitespace between rule boundaries is optional. Retain the host's raw byte budget even for the illustrated edition.
    const hasIllustratedChapters = longForm && (project.visuals?.gallery.length ?? 0) > 0;
    const interior = sitePageArchitectureStyles(system, hasIllustratedChapters) + editorialCollectionStyles(system.style) + siteDecisionLinkStyles(system.style);
    const styles = sheet + (longForm || reading ? readingStyles : "") + (longForm ? articleStyles + SITE_EDITORIAL_SPREAD_CSS + offerDirectoryStyles(system) : "") + interior + siteEditionPaletteStyles(system.style) + siteReadingCompositionStyles(system,longForm) + siteColourPrintStyles(system,longForm) + (longForm ? correspondenceStyles : "");
    // Both names belong to the same signed root. Compact only the emitted CSS:
    // specificity, external editor hooks, embedded fonts and their notices survive.
    const layout = styles.replace(/\.inrcy-site-v2(?![\w-])/gu,".isv2").replace(/\}\r?\n[ \t]*/gu,"}");
    return embeddedFonts ? SITE_TYPOGRAPHY_V2_CSS + layout : layout;
  }
  const extendedReading = project.editorialVolume === "long-form-v1" ? readingStyles : "";
  if (project.coverStyle === "immersive") return SITE_STATIC_V2_CSS + immersiveProgramStyles + identityStyles + SITE_PROGRAM_V2_MEDIA_CSS
    + SITE_IMMERSIVE_SHELL_CSS + immersiveCover + SITE_IMMERSIVE_SECTIONS_CSS + legal + extendedReading;
  return SITE_STATIC_V2_CSS + SITE_PROGRAM_V1_CSS + identityStyles
    + (project.creationProgram.version === 2 ? SITE_PROGRAM_V2_MEDIA_CSS + siteProgramShellStyles(project) : "") + legal + extendedReading;
}
