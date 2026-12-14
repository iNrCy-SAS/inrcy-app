import type { SiteDesignSystem, SiteDesignSystemId } from "./siteDesignSystems";
import type { SiteGeneratedPage, SiteGeneratedProject } from "./generationContracts";
import { staticSiteEscape as escape } from "./siteStaticRendererV1";

const contentsLabel: Record<SiteGeneratedProject["language"], string> = {
  fr: "Dans cette page", en: "On this page", de: "Auf dieser Seite", es: "En esta página",
  it: "In questa pagina", nl: "Op deze pagina", pt: "Nesta página", th: "ในหน้านี้", tr: "Bu sayfada", zh: "本页导览",
};

/** Links remain attached to the original editable sections, even after reordering. */
export function homeContents(system: SiteDesignSystem, page: SiteGeneratedPage, language: SiteGeneratedProject["language"]): string {
  if (!["luxe-8", "dynamique-4", "authentique-6"].includes(system.id)) return "";
  const entries = page.sections.flatMap((section, index) =>
    ["story", "values", "process"].includes(section.type) && section.title
      ? [`<a href="#inrcy-section-home-${index + 1}" data-inrcy-unguarded-navigation="true"><span>${escape(section.title)}</span><b aria-hidden="true">↘</b></a>`]
      : []);
  if (entries.length < 2) return "";
  return `<nav class="inrcy-opening-index" aria-label="${contentsLabel[language]}">${entries.slice(0, 3).join("")}</nav>`;
}

// Each site ships only its own opening. Decorative surfaces sit behind the type.
const opening: Record<SiteDesignSystemId, string> = {
  "luxe-4": `
    .inrcy-system-opening{row-gap:1.15rem;align-content:center}
    .inrcy-system-opening .inrcy-system-heading{align-self:end}
    .inrcy-system-opening .inrcy-system-text{align-self:start;max-width:38ch}
    .inrcy-system-opening .inrcy-system-heading h1{font-style:italic;line-height:.96}
    .inrcy-system-opening .inrcy-system-plates{border-radius:48% 48% 2px 2px;padding:clamp(5px,.8vw,13px)}
  `,
  "luxe-6": `
    .inrcy-system-opening .inrcy-system-heading h1{max-width:12ch;font-size:clamp(48px,6.6vw,99px)}
    .inrcy-system-opening .inrcy-system-text{align-self:end}
    @media(min-width:741px){.inrcy-system-opening[data-has-image=true]{grid-template-columns:minmax(0,1.3fr) minmax(0,.7fr);row-gap:1.3rem}.inrcy-system-opening .inrcy-system-plates figure{aspect-ratio:3.2}}
  `,
  "luxe-8": `
    .inrcy-system-opening .inrcy-system-heading{border-block-start:3px double currentColor;padding-block-start:.8rem}
    .inrcy-system-opening .inrcy-system-heading h1{max-width:13ch;line-height:.98}
    .inrcy-opening-index{border-block:1px solid var(--site-rule)}
  `,
  "dynamique-4": `
    .inrcy-system-opening .inrcy-system-heading h1{max-width:22ch;line-height:.92;letter-spacing:-.068em}
    .inrcy-system-opening .inrcy-system-text{border:0;padding:0}
    .inrcy-opening-index a{border:1px solid currentColor;border-radius:4px;padding-inline:.85em}
    @media(min-width:741px){.inrcy-system-opening[data-has-image=true]{grid-template-columns:minmax(0,1.48fr) minmax(0,.77fr);align-items:end}.inrcy-system-opening .inrcy-system-plates figure{aspect-ratio:2.2}}
  `,
  "dynamique-6": `
    .inrcy-system-opening:not([data-local-surface]){background:linear-gradient(112deg,transparent 58%,var(--site-tint) 58%)}
    .inrcy-system-opening .inrcy-system-heading{align-self:end}
    .inrcy-system-opening .inrcy-system-text{align-self:start}
    .inrcy-system-opening .inrcy-system-heading h1{line-height:.94}
  `,
  "dynamique-8": `
    #inrcy-site-main>.inrcy-cover{align-items:end}
    #inrcy-site-main .inrcy-cover-copy{border:0;padding-inline-start:0}
    #inrcy-site-main .inrcy-cover h1{max-width:13ch;line-height:.94}
    @media(min-width:781px){#inrcy-site-main>.inrcy-cover{padding-block:clamp(60px,6vw,94px);min-height:clamp(480px,42vw,650px)}}
  `,
  "authentique-4": `
    .inrcy-system-opening:not([data-local-surface]){background:var(--site-bg);color:var(--site-text)}
    .inrcy-system-opening .inrcy-system-heading h1{font-family:var(--site-font-display);font-weight:550;letter-spacing:-.045em;line-height:1}
    .inrcy-system-opening .inrcy-system-plates figure{border-radius:16% 2px 2px 2px / 18% 2px 2px 2px}
  `,
  "authentique-6": `
    .inrcy-system-opening .inrcy-system-heading h1{max-width:12ch;font-family:var(--site-font-display);font-style:italic;line-height:.96}
    .inrcy-system-opening .inrcy-system-text{align-self:start}
    .inrcy-system-opening .inrcy-system-heading{align-self:end}
    .inrcy-opening-index a{border-bottom:1px dashed currentColor}
  `,
  "authentique-8": `
    .inrcy-system-opening .inrcy-system-heading h1{font-family:var(--site-font-display);font-weight:550;letter-spacing:-.04em}
    @media(min-width:741px){.inrcy-system-opening[data-has-image=true] .inrcy-system-heading{border-radius:0 2.6rem 0 0}.inrcy-system-opening[data-has-image=true] .inrcy-system-plates figure{max-height:48vh}}
  `,
};

export function editionOpeningStyles(system: SiteDesignSystem, hasIllustratedChapters: boolean): string {
  const index = ["luxe-8", "dynamique-4", "authentique-6"].includes(system.id) ? `
    .inrcy-opening-index{grid-column:1/-1;display:flex;flex-wrap:wrap;gap:.45rem 1.65rem;align-items:center;padding-block:.55rem;color:inherit}
    .inrcy-opening-index a{display:inline-flex;align-items:center;justify-content:space-between;gap:.7em;min-height:44px;font:550 .9rem/1.35 var(--site-font-body);color:inherit;text-decoration:none}
    .inrcy-opening-index a:hover span{text-decoration:underline;text-underline-offset:.2em}
    .inrcy-opening-index b{font-weight:400}.inrcy-opening-index a:focus-visible{outline:2px solid currentColor;outline-offset:2px}
    @media(max-width:740px){.inrcy-opening-index{gap:.15rem .8rem}}
  ` : "";
  const reel = hasIllustratedChapters && ["luxe-6", "dynamique-8", "authentique-6"].includes(system.id) ? `
    .inrcy-chapter-reel{min-width:0;max-width:100%;padding-block:.65rem}
    .inrcy-reel-bar,.inrcy-reel-bar>div{display:flex;align-items:center;gap:.45rem}
    .inrcy-reel-bar{justify-content:space-between;margin-bottom:.6rem;gap:.9rem;flex-wrap:wrap}
    .inrcy-reel-bar p{margin:0;font:600 1rem/1.3 var(--site-font-body)}
    .inrcy-reel-bar a{display:grid;place-items:center;min-width:44px;min-height:44px;border:1px solid currentColor;border-radius:50%;font:550 .9rem var(--site-font-body);text-decoration:none}
    .inrcy-reel-track{display:flex;gap:.9rem;min-width:0;overflow-x:auto;overscroll-behavior-x:contain;scroll-snap-type:x mandatory;scrollbar-width:thin;padding-bottom:.6rem}
    .inrcy-reel-track>a{position:relative;display:grid;grid-template-columns:1fr auto;align-content:start;flex:0 0 76%;min-width:0;gap:.55rem .8rem;scroll-snap-align:start;color:inherit;text-decoration:none}
    .inrcy-reel-track>a img{grid-column:1/-1;width:100%;height:auto;aspect-ratio:2.05;object-fit:cover}
    .inrcy-reel-track>a span{font:600 clamp(17px,1.5vw,24px)/1.18 var(--site-font-heading,var(--site-font-body))}
    .inrcy-reel-track>a:target img,.inrcy-reel-track>a:focus-visible img{outline:2px solid currentColor;outline-offset:-3px}
    .inrcy-reel-bar a:focus-visible,.inrcy-reel-track:focus-visible{outline:2px solid currentColor;outline-offset:1px}
    @media(prefers-reduced-motion:no-preference){.inrcy-reel-track{scroll-behavior:smooth}}
  ` : "";
  const thumbnails = system.pages === 6 ? `
    .isv2 .inrcy-photo-controls[data-filmstrip]{justify-content:start;gap:8px;margin-block-start:.45rem}
    .isv2 .inrcy-photo-controls[data-filmstrip] a{width:72px;height:50px;min-height:44px;padding:2px;border:1px solid currentColor;border-radius:0}
    .isv2 .inrcy-photo-controls[data-filmstrip] a img{position:static;display:block;width:100%;height:100%;object-fit:cover}
  ` : "";
  return index + opening[system.id] + reel + thumbnails;
}
