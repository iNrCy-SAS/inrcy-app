import type { SiteGeneratedProject } from "./generationContracts";

export const BLOCK_COLORS = ["headingColor", "bodyColor", "ctaColor"] as const;
export const BLOCK_ALIGNMENT = ["headingAlign", "bodyAlign", "ctaAlign"] as const;
export const BLOCK_STYLE_KEYS = [...BLOCK_COLORS, ...BLOCK_ALIGNMENT, "mediaSide", "headingSize"] as const;
export type SiteBlockAppearance = Partial<Record<typeof BLOCK_COLORS[number], string>
  & Record<typeof BLOCK_ALIGNMENT[number], "left" | "center" | "right">
  & { mediaSide:"left" | "right"; headingSize:"small" | "medium" | "large" }>;

export function readBlockAppearance(raw: Record<string,unknown>): SiteBlockAppearance | null {
  const values: SiteBlockAppearance = {};
  for (const key of BLOCK_COLORS) {
    const value = raw[key];
    if (value === undefined) continue;
    if (typeof value !== "string" || !/^#[a-f0-9]{6}$/iu.test(value)) return null;
    values[key] = value;
  }
  for (const key of BLOCK_ALIGNMENT) {
    const value = raw[key];
    if (value === undefined) continue;
    if (value !== "left" && value !== "center" && value !== "right") return null;
    values[key] = value;
  }
  const { mediaSide, headingSize } = raw;
  if (mediaSide !== undefined) {
    if (mediaSide !== "left" && mediaSide !== "right") return null;
    values.mediaSide = mediaSide;
  }
  if (headingSize !== undefined) {
    if (headingSize !== "small" && headingSize !== "medium" && headingSize !== "large") return null;
    values.headingSize = headingSize;
  }
  return values;
}

function alignment(value: "left" | "center" | "right" | undefined) {
  if (!value) return "";
  return `text-align:${value}!important;margin-left:${value==="left"?"0":"auto"}!important;margin-right:${value==="right"?"0":"auto"}!important;justify-self:${value}!important;`;
}

// Data-only style choices are shared by the preview and the static export.
// All selectors are local to the chosen page and section, including the home hero.
export function blockAppearanceStyles(project: SiteGeneratedProject, ink: (hex:string)=>string, pageId?: string) {
  let css = "";
  for (const page of project.pages) {
    if ((pageId && page.id !== pageId) || !/^[a-z0-9]+$/u.test(page.id)) continue;
    for (const [index, section] of page.sections.entries()) {
      if (!section.presentation) continue;
      const style = readBlockAppearance(section.presentation);
      if (!style || !Object.keys(style).length) continue;
      const scope = `#inrcy-site-main #inrcy-section-${page.id}-${index+1}`;
      const title = section.type === "hero" ? "h1" : section.title === page.title ? ":is(h2,.inrcy-article-heading>h1:only-child)" : "h2";
      const size = style.headingSize && ({
        small:"clamp(1.35rem,2.4vw,2.25rem)", medium:"clamp(1.8rem,3.8vw,3.6rem)",large:"clamp(2.1rem,5.6vw,5.2rem)",
      })[style.headingSize];
      const heading = alignment(style.headingAlign) + (style.headingColor ? `color:${style.headingColor}!important;` : "")
        + (size ? `font-size:${size}!important;line-height:1.08;overflow-wrap:anywhere;` : "");
      if (heading) css += `${scope} ${title}{${heading}}`;
      const body = alignment(style.bodyAlign) + (style.bodyColor ? `color:${style.bodyColor}!important;` : "");
      if (body) css += `${scope} p:not(.inrcy-site-kicker){${body}}`;
      const button = (style.ctaAlign ? "display:flex!important;width:fit-content!important;max-width:100%;" + alignment(style.ctaAlign) : "")
        + (style.ctaColor ? `background:${style.ctaColor}!important;border-color:${style.ctaColor}!important;color:${ink(style.ctaColor)}!important;` : "");
      if (button) css += `${scope} :is(.inrcy-site-cta,.inrcy-decision-link){${button}}`;
      if (style.mediaSide) {
        const left = style.mediaSide === "left";
        const image = left ? 1 : 2, copy = left ? 2 : 1;
        const article = `${scope} .inrcy-article-grid:has(>.inrcy-article-art)`;
        // Only swap real media. Leave the normal stacked reading order on phones.
        css += `@media(min-width:920px){` +
          `${scope}:has(>:is(.inrcy-system-plates,.inrcy-cover-art,.inrcy-program-art,.inrcy-site-art)){display:grid!important;grid-template-columns:repeat(2,minmax(0,1fr))!important;grid-template-areas:none!important;align-items:center}` +
          `${scope}>:is(.inrcy-system-plates,.inrcy-cover-art,.inrcy-program-art,.inrcy-site-art){position:relative!important;inset:auto!important;grid-area:1/${image}/3/${image+1}!important;max-width:100%;min-width:0}` +
          `${scope}>:is(.inrcy-system-heading,.inrcy-cover-copy,.inrcy-site-intro-copy){grid-area:1/${copy}/auto/${copy+1}!important;min-width:0;max-width:100%}` +
          `${scope}>.inrcy-system-text{grid-area:2/${copy}/auto/${copy+1}!important;min-width:0}` +
          `${article}{display:grid!important;grid-template-rows:auto 1fr!important;grid-template-columns:repeat(2,minmax(0,1fr))!important;grid-template-areas:${left?'"art copy" "art more"':'"copy art" "more art"'}!important}` +
          `${article}>.inrcy-article-copy{display:block!important;grid-area:copy!important;min-width:0}` +
          `${article}>.inrcy-article-art{grid-area:art!important;min-width:0;margin-inline:0!important}` +
          `${article}>:is(.inrcy-article-more,.inrcy-article-action){grid-area:more!important;min-width:0}}`;
      }
    }
  }
  return css;
}
