import type { SiteGeneratedSection } from "./generationContracts";
import type { SiteDesignSystem, SiteDesignSystemId } from "./siteDesignSystems";
import type { SiteCompositionLayout } from "./siteStaticPresentation";

// Each edition supplies a physical grid for the heading, image and introduction, plus
// a sequence of existing semantic block templates. Only the selected recipe ships.
type Composition = {
  columns: string;
  grid: string;
  mobile: string;
  measure: string;
  ratio: string;
  space: number;
  layouts: readonly SiteCompositionLayout[];
};

const recipes: Record<SiteDesignSystemId, Composition> = {
  "luxe-4": {columns:"1fr .82fr", grid:'"head art" "text art"', mobile:'"head" "art" "text"', measure:"14ch", ratio:"4/5", space:80, layouts:["diptych","split","statement"]},
  "luxe-6": {columns:"1.3fr .7fr", grid:'"head text" "art art"', mobile:'"head" "text" "art"', measure:"17ch", ratio:"2.65", space:66, layouts:["showcase","index","diptych"]},
  "luxe-8": {columns:"1.13fr 1fr", grid:'"art head" "art text"', mobile:'"head" "art" "text"', measure:"12ch", ratio:"1", space:94, layouts:["statement","diptych","index"]},
  "dynamique-4": {columns:"1.55fr .78fr", grid:'"head head" "art text"', mobile:'"head" "text" "art"', measure:"19ch", ratio:"1.82", space:42, layouts:["bento","statement","steps"]},
  "dynamique-6": {columns:"1fr 1.28fr", grid:'"head art" "text art"', mobile:'"head" "text" "art"', measure:"12ch", ratio:"1.1", space:60, layouts:["index","showcase","split"]},
  "dynamique-8": {columns:"1fr 1fr", grid:'"head art" "text art"', mobile:'"head" "text" "art"', measure:"14ch", ratio:"1.6", space:48, layouts:["showcase","bento","statement"]},
  "authentique-4": {columns:"1fr 1fr", grid:'"head text" "art art"', mobile:'"head" "art" "text"', measure:"15ch", ratio:"2.28", space:56, layouts:["split","showcase","inset"]},
  "authentique-6": {columns:".78fr 1.22fr", grid:'"head art" "text art"', mobile:'"head" "art" "text"', measure:"13ch", ratio:"1.34", space:70, layouts:["steps","diptych","split"]},
  "authentique-8": {columns:"1fr .48fr", grid:'"art art" "head text"', mobile:'"art" "head" "text"', measure:"17ch", ratio:"2.9", space:82, layouts:["diptych","inset","index"]},
};

type ReadingLayout = "left" | "right" | "panorama" | "inset" | "portrait" | "spread";
const readingSequences: Record<SiteDesignSystemId, readonly ReadingLayout[]> = {
  "luxe-4": ["portrait","spread","right","panorama","left","inset"],
  "luxe-6": ["panorama","right","portrait","spread","inset","left"],
  "luxe-8": ["spread","portrait","panorama","left","inset","right"],
  "dynamique-4": ["panorama","inset","left","spread","right","portrait"],
  "dynamique-6": ["right","panorama","spread","inset","portrait","left"],
  "dynamique-8": ["left","panorama","right","portrait","spread","inset"],
  "authentique-4": ["left","right","inset","portrait","panorama","spread"],
  "authentique-6": ["portrait","left","spread","right","panorama","inset"],
  "authentique-8": ["inset","spread","portrait","panorama","right","left"],
};

export function readingBlockLayout(system: SiteDesignSystem, pageId: string, index: number) {
  const offset = ["home","services","about","area","service2","contact","service3","faq","approach"].indexOf(pageId);
  return readingSequences[system.id][(Math.max(0,offset)+index)%6];
}

export function systemBlockLayout(system: SiteDesignSystem, index: number, type: SiteGeneratedSection["type"], inherited?: SiteCompositionLayout): SiteCompositionLayout {
  if (type === "hero" || inherited === "accordion") return inherited ?? "split";
  if (type === "contact") return "contact";
  if (type === "cta") return system.style === "luxe" ? "statement" : system.style === "authentique" ? "inset" : "split";
  if (type === "process" && system.style === "authentique") return "steps";
  const layouts = recipes[system.id].layouts;
  return layouts[index % layouts.length];
}

export function systemCompositionStyles(system: SiteDesignSystem): string {
  const r = recipes[system.id];
  if (system.opening === "immersive") return "";
  const artistic = {
    portrait: ".inrcy-system-plates{padding:0 10%}.inrcy-system-plates figure{aspect-ratio:4/5}",
    galerie: ".inrcy-system-heading{border-top:1px solid currentColor;padding-top:16px}.inrcy-system-plates{gap:2.5%}",
    couverture: ".inrcy-system-heading{align-self:end}.inrcy-system-text{border-top:1px solid currentColor;padding-top:17px}",
    affiche: ".inrcy-system-heading{border-bottom:7px solid var(--site-accent);padding-bottom:18px}.inrcy-system-text{align-self:end}",
    diagonale: ".inrcy-system-plates{padding-block:26px 0}.inrcy-system-plates figure{clip-path:polygon(10% 0,100% 0,100% 100%,0 100%)}",
    scene: ".inrcy-system-heading,.inrcy-system-text{align-self:end}.inrcy-system-plates{border-top:1px solid var(--site-rule);padding-top:12px}",
    diptyque: ".inrcy-system-plates{gap:12px;padding:12px;background:var(--site-tint)}.inrcy-system-plates figure:nth-child(2){align-self:end;aspect-ratio:4/5}",
    reportage: ".inrcy-system-heading{border-top:1px solid var(--site-rule);padding-top:18px}.inrcy-system-text{align-self:start}",
  }[system.opening];
  const mobileGallery = system.opening === "galerie" ? ".inrcy-site-v2 .inrcy-system-plates figure{aspect-ratio:1.55;min-height:98px}" : "";
  return '.inrcy-system-opening{position:relative;display:grid;align-content:center;align-items:center;min-width:0;gap:clamp(16px,2.4vw,36px) 5%;grid-template-columns:'+r.columns+';grid-template-areas:'+r.grid+';padding-block:clamp(28px,4.6vw,78px);color:var(--site-text)}'
    +'.inrcy-system-heading{grid-area:head;min-width:0}.inrcy-system-text{grid-area:text;min-width:0;max-width:54ch}.inrcy-system-heading h1{max-width:'+r.measure+';margin:0;font:var(--site-title-weight,600) clamp(44px,6.35vw,103px)/1.01 var(--site-font-heading,var(--site-font-display,serif));letter-spacing:-.05em;text-wrap:balance;overflow-wrap:anywhere}.inrcy-system-opening .inrcy-site-kicker{margin:0 0 16px}.inrcy-system-opening .inrcy-site-lead{font:400 clamp(16px,1.36vw,22px)/1.55 var(--site-font-body);margin:0;white-space:pre-line}.inrcy-system-opening .inrcy-site-cta{margin-top:19px}.inrcy-system-heading,.inrcy-system-text{position:relative}'
    +'.inrcy-system-plates{grid-area:art;display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);align-items:stretch;gap:8px;min-width:0}.inrcy-site-v2 .inrcy-system-plates figure{position:relative;align-self:center;overflow:hidden;width:100%;min-width:0;max-height:62vh;box-shadow:none;aspect-ratio:'+r.ratio+';margin:0}.inrcy-system-plates img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}.inrcy-system-opening[data-has-image=false]{grid-template-areas:"head text";grid-template-columns:1.15fr 1fr;min-height:320px}'
    +'[data-design-system="'+system.id+'"] .inrcy-site-sections{row-gap:clamp(32px,'+(r.space/14).toFixed(2)+'vw,'+r.space+'px)}'
    +artistic
    +'@media(max-width:740px){.inrcy-system-opening{grid-template-columns:minmax(0,1fr);grid-template-areas:'+r.mobile+';gap:18px;padding-block:28px}.inrcy-system-opening[data-has-image=false]{grid-template-columns:minmax(0,1fr);grid-template-areas:"head" "text";min-height:0}.inrcy-system-heading h1{font-size:clamp(39px,10.7vw,68px)}.inrcy-site-v2 .inrcy-system-plates figure{max-height:38vh}.inrcy-system-plates{max-height:38vh}.inrcy-system-text .inrcy-site-cta{margin-top:14px}'+mobileGallery+'}';
}
