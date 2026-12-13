import type { SiteDesignSystem, SiteDesignSystemId } from "./siteDesignSystems";
import { siteInsideReadingStyles } from "./siteInsideReading";

// Each plate arranges the existing title, lead, artwork and continuation. Only
// the chosen edition ships. Short chapters, custom layouts and maps keep their
// original measures, as do paired chapters without enough horizontal space.
type Plate = {
  positions: readonly string[];
  columns: string;
  areas: string;
  smallAreas: string;
  title: string;
  picture: string;
};
const plates: Record<SiteDesignSystemId, Plate> = {
  "luxe-4": {
    positions: ["spread", "left"], columns: "1.1fr 1fr",
    areas: '"art title" "art lead" "art more"', smallAreas: '"title" "art" "lead" "more"',
    title: "padding-block-start:.45em;border-block-start:1px solid currentColor;font-style:italic;max-width:18ch",
    picture: "border-radius:48% 48% .15rem .15rem;aspect-ratio:1.26",
  },
  "luxe-6": {
    positions: ["right", "spread"], columns: ".84fr 1.22fr .84fr",
    areas: '"title title title" "lead art more"', smallAreas: '"title" "lead" "art" "more"',
    title: "justify-self:center;text-align:center;max-width:24ch",
    picture: "outline:1px solid var(--site-rule);outline-offset:5px;aspect-ratio:1.55",
  },
  "luxe-8": {
    positions: ["portrait", "spread"], columns: ".83fr 1.17fr",
    areas: '"title art" "lead art" "more art"', smallAreas: '"art" "title" "lead" "more"',
    title: "max-width:15ch;border-block-start:3px double currentColor;padding-block-start:.5em;letter-spacing:-.045em",
    picture: "aspect-ratio:1.66",
  },
  "dynamique-4": {
    positions: ["inset", "spread"], columns: "1.04fr 1fr",
    areas: '"art title" "art lead" "art more"', smallAreas: '"title" "art" "lead" "more"',
    title: "border-inline-start:.16em solid var(--site-accent);padding-inline-start:.35em;max-width:28ch;font-weight:720",
    picture: "aspect-ratio:1.85;border-end-end-radius:3.5rem",
  },
  "dynamique-6": {
    positions: ["panorama", "spread"], columns: ".79fr 1fr 1.18fr",
    areas: '"title lead art" "title more art"', smallAreas: '"title" "lead" "art" "more"',
    title: "padding-block-start:.42em;border-block-start:.16em solid var(--site-accent);max-width:14ch;font-weight:700",
    picture: "aspect-ratio:1.1;clip-path:polygon(5% 0,100% 0,100% 100%,0 100%)",
  },
  "dynamique-8": {
    positions: ["panorama", "portrait"], columns: "1.45fr 1fr",
    areas: '"art title" "art lead" "art more"', smallAreas: '"art" "title" "lead" "more"',
    title: "padding-block-start:.3em;border-block-start:.16em solid currentColor;max-width:17ch;font-weight:730",
    picture: "aspect-ratio:1.8",
  },
  "authentique-4": {
    positions: ["right", "portrait"], columns: ".95fr 1.05fr",
    areas: '"title art" "lead art" "more art"', smallAreas: '"title" "lead" "art" "more"',
    title: "max-width:19ch;font-style:italic",
    picture: "aspect-ratio:1.5;border-radius:4rem .3rem .3rem .3rem",
  },
  "authentique-6": {
    positions: ["left", "spread"], columns: ".95fr 1.05fr",
    areas: '"art title" "art lead" "more more"', smallAreas: '"title" "art" "lead" "more"',
    title: "max-width:17ch;padding-block-start:.35em;border-block-start:1px dashed currentColor",
    picture: "aspect-ratio:1.72;border:clamp(5px,.55vw,10px) solid var(--site-surface);outline:1px solid var(--site-rule)",
  },
  "authentique-8": {
    positions: ["spread", "right"], columns: "1.18fr .82fr",
    areas: '"title title" "lead art" "more art"', smallAreas: '"title" "art" "lead" "more"',
    title: "max-width:26ch;font-style:italic;line-height:1.01",
    picture: "aspect-ratio:1.6;border-start-end-radius:clamp(2rem,4vw,5rem)",
  },
};

const bandTexture: Record<SiteDesignSystemId, string> = {
  "luxe-4": "linear-gradient(90deg,transparent 71%,var(--grain) 71%,var(--grain) calc(71% + 1px),transparent calc(71% + 1px))",
  "luxe-6": "repeating-linear-gradient(90deg,transparent 0 39px,var(--grain) 39px 40px)",
  "luxe-8": "linear-gradient(118deg,transparent 68%,var(--grain) 68% 80%,transparent 80%)",
  "dynamique-4": "repeating-linear-gradient(125deg,transparent 0 19px,var(--grain) 19px 21px)",
  "dynamique-6": "linear-gradient(118deg,transparent 70%,var(--grain) 70% 72%,transparent 72% 74%,var(--grain) 74% 77%,transparent 77%)",
  "dynamique-8": "radial-gradient(var(--grain) 1.2px,transparent 1.4px)",
  "authentique-4": "radial-gradient(ellipse at 98% 20%,var(--grain),transparent 65%)",
  "authentique-6": "repeating-linear-gradient(0deg,transparent 0 27px,var(--grain) 27px 28px)",
  "authentique-8": "repeating-radial-gradient(ellipse at 100% 100%,transparent 0 37px,var(--grain) 37px 38px)",
};

// A pair is two real chapters with independently editable contents. Keep the
// ensemble in chronological order, including when a narrow screen folds it.
function facingPageStyles(system: SiteDesignSystem): string {
  if (system.pages !== 4) return "";
  const pair = "#inrcy-site-main .inrcy-editorial-pair";
  const chapter = ">[data-edition-surface=flow]";
  if (system.style === "luxe") return `
    ${pair}{border-block-start:1px solid var(--site-rule);padding-block-start:1em}
    ${pair}${chapter} .inrcy-article-copy>h2{font-style:italic;letter-spacing:-.04em}
    @media(min-width:1100px){${pair}{grid-template-columns:minmax(0,1.04fr) minmax(0,.96fr);column-gap:clamp(32px,5vw,85px)}}
  `;
  if (system.style === "dynamique") return `
    ${pair}{gap:clamp(18px,3vw,54px);align-items:start}
    ${pair}${chapter}:first-child{padding:clamp(18px,2.4vw,36px);background:var(--edition-ink);color:var(--edition-reversed);border-block-start:6px solid var(--site-accent)}
    ${pair}${chapter}:first-child .inrcy-article-copy>h2{font:740 clamp(1.95rem,3.8vw,4.3rem)/.98 var(--site-font-body);max-width:16ch;margin-block-end:.35em}
    ${pair}${chapter}:first-child .inrcy-site-cta{background:var(--edition-reversed);color:var(--edition-ink)}
    ${pair}${chapter}:last-child{border-block-start:2px solid currentColor;padding-block-start:.9em}
    @media(min-width:1100px){${pair}{grid-template-columns:minmax(0,1.12fr) minmax(0,.88fr)}}
  `;
  const plate = `${pair}${chapter} .inrcy-article-grid:has(>.inrcy-article-art [data-gallery-layout=single])`;
  return `
    ${pair}{grid-template-columns:minmax(0,1fr);gap:clamp(24px,3.2vw,52px);align-items:start}
    ${pair}${chapter}{padding:0}
    ${pair}${chapter} .inrcy-article-copy>h2{font:italic 500 clamp(1.95rem,3.7vw,4rem)/1.07 "iNrCy Site Editorial",Georgia,serif;letter-spacing:-.025em;max-width:22ch}
    ${pair}${chapter} .inrcy-article-art figure{border:6px solid var(--site-bg);outline:1px solid var(--site-rule)}
    ${pair}${chapter}+.inrcy-article{border-block-start:1px dashed var(--site-rule);padding-block-start:clamp(16px,2.7vw,40px)}
    @media(min-width:850px){
      ${plate}{display:grid;grid-template-columns:minmax(0,.88fr) minmax(0,1.12fr);grid-template-areas:"art copy" "art more";grid-template-rows:max-content 1fr;gap:1em clamp(24px,4vw,66px)}
      ${plate}>.inrcy-article-copy{display:block;grid-area:copy;max-width:64ch}
      ${plate}>.inrcy-article-art{grid-area:art;margin:0}
      ${plate}>.inrcy-article-more{grid-area:more;margin:0}
    }
  `;
}

function listStyles(system: SiteDesignSystem): string {
  const list = ".inrcy-reading-list";
  const shape = {
    luxe: "width:.44em;height:.44em;transform:rotate(45deg);border:1px solid currentColor",
    dynamique: "width:.65em;height:.31em;transform:skewX(-18deg);background:currentColor",
    authentique: "width:.49em;height:.49em;border-radius:50%;background:currentColor",
  }[system.style];
  const bubbles = ["luxe-4", "dynamique-4", "dynamique-8", "authentique-4", "authentique-8"].includes(system.id);
  const comparison = {
    luxe: `.inrcy-offer-comparison>div{border-block-start:1px solid currentColor}.inrcy-offer-comparison :is(h2,h3){font-family:var(--site-font-display);font-weight:500;font-size:clamp(1.45rem,2.4vw,2.35rem)}`,
    dynamique: `.inrcy-offer-comparison>div{border:0;border-inline-start:4px solid currentColor;padding:.15em 1em}.inrcy-offer-comparison :is(h2,h3){line-height:1.04;font-weight:720}`,
    authentique: `.inrcy-offer-comparison{grid-template-columns:1fr;gap:0;max-width:76rem}.inrcy-offer-comparison>div{display:grid;align-items:baseline;gap:.45em 2em;border-block-start:1px dashed currentColor;padding-block:.85em}.inrcy-offer-comparison p{margin:0}@container site-article (min-width:620px){.inrcy-offer-comparison>div{grid-template-columns:minmax(0,.8fr) minmax(0,1.2fr)}}`,
  }[system.style];
  return `
.inrcy-site-v2 ${list}{min-width:0;margin:1em 0;max-width:82ch;padding:0;line-height:1.48}
ul${list}{list-style:none;display:grid;gap:.45em}
ul${list}>li{position:relative;min-width:0;padding-inline-start:1.25em}
ul${list}>li::before{content:"";position:absolute;inset-inline-start:.15em;inset-block-start:.56em;${shape}}
dl${list}{display:grid;gap:.65em}
dl${list}>div{min-width:0;display:grid;gap:.12em;border-block-start:1px solid color-mix(in srgb,currentColor 30%,transparent);padding-block-start:.55em}
dl${list} dt{font-weight:680;overflow-wrap:anywhere}dl${list} dd{margin:0;overflow-wrap:anywhere}
${comparison}
@container site-article (min-width:820px){.inrcy-article-tail>dl${list}{max-width:none;grid-template-columns:repeat(auto-fit,minmax(min(100%,16rem),1fr));column-gap:clamp(18px,3vw,34px)}}
${bubbles ? `ul${list}[data-compact]{display:flex;flex-wrap:wrap;gap:.42em;align-items:flex-start}ul${list}[data-compact]>li{max-width:100%;padding:.28em .83em;border:1px solid color-mix(in srgb,currentColor 45%,transparent);border-radius:2em}ul${list}[data-compact]>li::before{content:none}` : ""}
`;
}

export function siteReadingCompositionStyles(system: SiteDesignSystem, longForm: boolean): string {
  const example = {
    luxe: "padding-inline-start:1em;border-inline-start:2px solid currentColor;font-style:italic",
    dynamique: "padding-block:.42em;border-block:2px solid currentColor;font-weight:650",
    authentique: "padding:.65em .9em;border-radius:1.2em 1.2em 1.2em .12em;background:var(--site-tint);color:var(--site-tint-text)",
  }[system.style];
  const surfaces = `#inrcy-site-main [data-edition-surface=band]:before{--grain:var(--edition-grain,var(--edition-band));background-image:${bandTexture[system.id]};${system.id === "dynamique-8" ? "background-size:12px 12px" : ""}}`;
  const shared = listStyles(system) + surfaces + (longForm ? `.inrcy-article .inrcy-article-copy>p.inrcy-quoted-example{width:fit-content;max-width:min(100%,36ch);margin-block:.65em .45em;font:500 clamp(20px,2.2vw,34px)/1.2 var(--site-font-heading,var(--site-font-body));${example}}` : "");
  if (!longForm) return shared;
  const plate = plates[system.id];
  // Give any height left by a tall image to the final text row, so the
  // introduction and its next paragraph stay together.
  const rows = plate.areas.split('" "').length === 3 ? "auto auto 1fr" : "auto 1fr";
  const layouts = plate.positions.map(position => `[data-reading-layout=${position}]`).join(",");
  const grid = `.inrcy-article[data-edition-surface]:not(.inrcy-article-opening):is(${layouts})>.inrcy-article-grid:is([data-frame=landscape],[data-frame=wide]):not([data-wrap-art]):has(>.inrcy-article-more):has(>.inrcy-article-copy>h2:first-child:nth-last-child(2))`;
  // The title and lead occupy separate grid cells only when the original copy
  // has exactly these two children. Extra authored content stays in normal flow.
  return shared + facingPageStyles(system) + siteInsideReadingStyles(system) + `
${grid}{
  display:grid;grid-template-columns:minmax(0,1fr);grid-template-areas:${plate.smallAreas};grid-template-rows:auto;align-items:start;gap:.78rem;
  &>.inrcy-article-copy{display:contents}
  &>.inrcy-article-copy>h2{grid-area:title;margin:0;font-size:clamp(1.75rem,4vw,4.35rem);${plate.title}}
  &>.inrcy-article-copy>:last-child{grid-area:lead;margin:0;max-width:62ch}
  &>.inrcy-article-more{grid-area:more;margin:0;max-width:66ch}
  &>.inrcy-article-art{grid-area:art;align-self:start;margin:0}
  & [data-gallery-layout=single] .inrcy-section-image{${plate.picture};margin:0}
  & [data-gallery-layout=single] figure[data-image-source=upload]{aspect-ratio:auto;max-height:none;clip-path:none;border-radius:0}
  & [data-gallery-layout=single] figure[data-image-source=upload] img{position:static;display:block;width:100%;height:auto}
  @container site-article (min-width:620px) and (max-width:849px){
    grid-template-columns:1fr 1fr;grid-template-areas:"title title" "art lead" "art more";grid-template-rows:auto auto 1fr;gap:1em 1.5em
  }
  @container site-article (min-width:850px){
    grid-template-columns:${plate.columns};grid-template-areas:${plate.areas};grid-template-rows:${rows};gap:clamp(10px,1.3vw,22px) clamp(22px,3vw,52px);
    &>.inrcy-article-copy>h2{align-self:end}
  }
}
`;
}
