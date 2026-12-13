import type { SiteGeneratedPage, SiteGeneratedProject, SiteGeneratedSection } from "./generationContracts";
import type { SiteDesignSystem, SiteDesignSystemId } from "./siteDesignSystems";
import { siteEditionArtStyles } from "./siteEditionArtStyles";
import { staticSiteEscape as escape } from "./siteStaticRendererV1";

type Interior = {
  about: "start" | "end" | "spread";
  plate: number;
  method: "rail" | "sequence" | "cards";
  form: "letter" | "desk" | "sheet";
};

// Each signed edition ships only its own interior composition.
const interiors: Record<SiteDesignSystemId, Interior> = {
  "luxe-4":       { about: "end",    plate: 37, method: "rail",     form: "letter" },
  "luxe-6":       { about: "spread", plate: 34, method: "cards",    form: "desk" },
  "luxe-8":       { about: "start",  plate: 48, method: "sequence", form: "sheet" },
  "dynamique-4":  { about: "spread", plate: 42, method: "cards",    form: "sheet" },
  "dynamique-6":  { about: "end",    plate: 52, method: "sequence", form: "desk" },
  "dynamique-8":  { about: "start",  plate: 55, method: "rail",     form: "letter" },
  "authentique-4":{ about: "start",  plate: 39, method: "sequence", form: "desk" },
  "authentique-6":{ about: "end",    plate: 43, method: "rail",     form: "sheet" },
  "authentique-8":{ about: "spread", plate: 39, method: "cards",    form: "letter" },
};

// Only an explicit heading separator in the author's text can introduce a heading.
export function siteItemHeading(text: string): RegExpExecArray | null {
  return /^([^\n]{3,56}?)(?:\s*:\s+|\s*：\s*|\s+[—–]\s+|\r?\n+)([\s\S]{24,})$/u.exec(text);
}

export function renderSiteMethod(
  system: SiteDesignSystem | null,
  section: SiteGeneratedSection,
  language: SiteGeneratedProject["language"],
  prose: (text: string) => string,
  heading: "h2" | "h3" = "h3",
): string {
  if (!system || section.type !== "process" || section.items.length < 2
    || section.presentation?.layout || section.presentation?.density) return "";
  const numeral = new Intl.NumberFormat(language, { minimumIntegerDigits: 2, useGrouping: false });
  return '<ol class="inrcy-method" role="list">' + section.items.map((item, index) => {
    const parts = siteItemHeading(item);
    const text = parts ? '<'+heading+'>' + escape(parts[1]) + '</'+heading+'>' + prose(parts[2]) : prose(item);
    return '<li><span class="inrcy-method-number" aria-hidden="true">' + numeral.format(index + 1)
      + '</span><div>' + text + '</div></li>';
  }).join("") + '</ol>';
}

export function renderSiteQuestionIndex(system: SiteDesignSystem | null, page: SiteGeneratedPage, browse: string, longForm: boolean): string {
  if (!system || page.id !== "faq" || !longForm) return "";
  const questions = page.sections.map((section, index) => ({ section, index })).filter(({ section }) => section.type !== "hero");
  if (questions.length < 4) return "";
  return '<nav class="inrcy-question-index" aria-label="' + escape(browse + ' — ' + page.title) + '"><ul role="list">'
    + questions.map(({ section, index }) => '<li><a href="#inrcy-question-' + (index + 1) + '"><span>'
      + escape(section.title) + '</span><span aria-hidden="true">↓</span></a></li>').join("") + '</ul></nav>';
}

const methodStyles: Record<Interior["method"], string> = {
  rail: `
.inrcy-method{display:grid;max-width:76ch}
.inrcy-method>li{position:relative;display:grid;grid-template-columns:2.6rem minmax(0,1fr);align-items:baseline;gap:1em;padding-block:.6em}
.inrcy-method-number{border:1px solid currentColor;border-radius:50%;width:2.6rem;height:2.6rem;display:grid;place-items:center}
.inrcy-method>li:not(:last-child)::after{content:"";position:absolute;inset-inline-start:1.3rem;top:calc(.6em + 2.6rem);bottom:-.6em;border-inline-start:1px solid currentColor;opacity:.5}
`,
  sequence: `
.inrcy-method{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,14rem),1fr));gap:1.35rem 0}
.inrcy-method>li{padding-inline-end:1.15em}
.inrcy-method-number{display:flex;align-items:center;gap:.65em;font-size:1.4em;margin-bottom:.6em}
.inrcy-method-number::after{content:"";height:1px;background:currentColor;opacity:.55;flex:1}
`,
  cards: `
.inrcy-method{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,15rem),1fr));gap:1px;background:currentColor;border:1px solid currentColor}
.inrcy-method>li{padding:clamp(16px,2vw,30px);background:var(--article-bg,var(--block-bg,var(--site-surface)));color:var(--article-text,var(--block-text,var(--site-card-text)))}
.inrcy-method-number{display:block;width:fit-content;margin-bottom:.65em;border-block-end:2px solid currentColor;font-size:1.45em}
`,
};

const formStyles: Record<Interior["form"], string> = {
  // The actual form and its labels stay together in reading and tab order.
  letter: `
.inrcy-contact-options{display:grid;gap:.45em;padding-inline-start:1.15em;border-inline-start:2px solid currentColor}
@media(min-width:950px){.inrcy-site-contact-form{display:grid;grid-template-columns:minmax(0,.61fr) minmax(0,1.39fr);gap:clamp(24px,6vw,90px);align-items:start}.inrcy-site-contact-form>form{width:100%}}
`,
  desk: `
.inrcy-contact-options{display:flex;flex-wrap:wrap;align-items:center;gap:.75em 1.65em;padding-block:.85em;border-block:1px solid currentColor}.inrcy-contact-options .inrcy-site-contact-links{flex:1 1 14rem}
.inrcy-site-contact-form{border-block-start:5px solid var(--site-accent)}
@media(min-width:950px){.inrcy-site-contact-form>h2,.inrcy-site-contact-form>form{max-width:78ch}.inrcy-site-contact-form>h2{text-align:start}}
`,
  sheet: `
.inrcy-contact-options{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,13rem),1fr));align-items:center;gap:.55em 1em;padding:clamp(14px,1.65vw,24px);background:color-mix(in srgb,currentColor 7%,transparent)}
.inrcy-site-contact-form{border:1px solid var(--site-rule);border-inline-start:clamp(4px,.9vw,13px) solid var(--site-accent)}
@media(min-width:950px){.inrcy-site-contact-form>h2{border-block-end:1px solid currentColor;padding-bottom:.4em}}
`,
};

export function sitePageArchitectureStyles(system: SiteDesignSystem, hasIllustratedChapters: boolean): string {
  const { about, plate, method, form } = interiors[system.id];
  const aboutPage = '[data-page=about] #inrcy-site-main';
  const aboutGrid = aboutPage + ' .inrcy-article-opening .inrcy-article-grid:not([data-frame=text])';
  const aboutIntro = aboutPage + ' .inrcy-site-intro[data-page-opening=about][data-has-image=true]';
  const columns = about === "start" ? plate + '% minmax(0,1fr)' : 'minmax(0,1fr) ' + plate + '%';
  const areas = about === "start" ? '"art copy" "art more"' : '"copy art" "more art"';
  const mapFirst = system.style === "luxe";
  const mapColumns = mapFirst ? "minmax(0,1.2fr) minmax(0,.8fr)" : "minmax(0,.85fr) minmax(0,1.15fr)";
  const aboutComposition = about === "spread"
    ? `${aboutGrid}{grid-template-columns:minmax(0,1fr) ${plate}%;grid-template-areas:"copy copy" "art more";align-items:start;row-gap:1.3rem}
${aboutGrid}:has(>.inrcy-article-more)>.inrcy-article-copy{display:grid;grid-template-columns:minmax(0,1fr) ${plate}%;column-gap:inherit;align-items:end}
${aboutGrid}:not(:has(.inrcy-article-more)){grid-template-areas:"copy art"}
${aboutIntro}{grid-template-columns:minmax(0,1fr);gap:1.25rem}
${aboutIntro}>.inrcy-program-art{width:100%}`
    : `${aboutGrid}{grid-template-columns:${columns};grid-template-areas:${areas}}
${aboutIntro}{grid-template-columns:${columns};grid-template-areas:"${about === "start" ? "art copy" : "copy art"}"}
${aboutIntro}>.inrcy-program-art{grid-area:art;width:100%}${aboutIntro}>.inrcy-site-intro-copy{grid-area:copy}`;
  const direction = {
    luxe: `.inrcy-question-index a{border-block-end:1px solid currentColor}.inrcy-method-number{font-family:var(--site-font-display);font-weight:500}.inrcy-site-contact-form{border-block-start:1px solid currentColor}`,
    dynamique: `.inrcy-question-index a{padding-inline:.85em;border-inline-start:4px solid currentColor;background:color-mix(in srgb,currentColor 7%,transparent)}.inrcy-method-number{font-weight:750}.inrcy-site-contact-form button{min-height:48px}`,
    authentique: `.inrcy-question-index a{padding-inline:.75em;border:1px solid color-mix(in srgb,currentColor 45%,transparent);border-radius:.32em}.inrcy-method-number{font-weight:600}.inrcy-site-contact-form{border-radius:1rem}`,
  }[system.style];
  return `
.inrcy-method{min-width:0;grid-column:1/-1;list-style:none;padding:0;margin:1.25em 0;align-items:stretch}
.inrcy-method>li{min-width:0;line-height:1.5}.inrcy-method>li>div{min-width:0;overflow-wrap:anywhere;white-space:pre-line}.inrcy-method p{margin:0}.inrcy-method-number{font-variant-numeric:tabular-nums;line-height:1.2}
.inrcy-method :is(h2,h3){margin:0 0 .45em;font-size:clamp(18px,1.55vw,25px)}
${methodStyles[method]}
.inrcy-question-index{margin-block:1.25rem 1.65rem;min-width:0}
.inrcy-question-index ul{list-style:none;padding:0;margin:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,25rem),1fr));gap:.5em 1.4em}
.inrcy-question-index li{min-width:0}
.inrcy-question-index a{display:flex;height:100%;min-height:44px;align-items:center;justify-content:space-between;gap:.75em;padding-block:.62em;font-size:1em;line-height:1.4;color:inherit}
.inrcy-question-index a:is(:hover,:focus-visible) span:first-child{text-decoration:underline;text-underline-offset:.2em}
[data-page=faq] .inrcy-site-answer>summary:target{outline:2px solid currentColor;outline-offset:-2px;scroll-margin-block-start:1rem}
[data-page=faq] .inrcy-site-answer>summary{min-height:48px}
[data-page=about] .inrcy-article-heading h2{max-width:52ch}
[data-page=area] .inrcy-article-grid[data-frame=map] .inrcy-article-art{align-self:start}
[data-page=contact] .inrcy-site-contact-links{min-width:0}
[data-page=contact] .inrcy-site-contact-links a{overflow-wrap:anywhere}
.inrcy-contact-options{margin:1em 0;max-width:54rem;break-inside:avoid}
#inrcy-site-main .inrcy-contact-options>.inrcy-site-cta{align-self:center;justify-self:start;max-width:100%;margin:0}
#inrcy-site-main .inrcy-contact-options .inrcy-site-contact-links a{padding:.5em 0;border:0}
[data-page=approach] .inrcy-method{margin-block:1.6em}
@media(min-width:900px){${aboutComposition}
[data-page=area] #inrcy-site-main .inrcy-article-grid[data-frame=map]{grid-template-columns:${mapColumns};grid-template-areas:${mapFirst ? '"art copy" "art more"' : '"copy art" "more art"'}}
}
${formStyles[form]}${direction}${siteEditionArtStyles(system, hasIllustratedChapters)}
`;
}
