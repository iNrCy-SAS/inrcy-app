import type { SiteDesignSystem, SiteDesignSystemId } from "./siteDesignSystems";

// Style only the automatic sections. A local colour, layout or density edit
// deliberately removes data-edition-surface in the static renderer.
const section = ".isv2:not([data-page=contact],[data-page=faq]) #inrcy-site-main>.inrcy-site-sections>.inrcy-article[data-edition-surface]:not(.inrcy-article-opening)";
const display = '"iNrCy Site Editorial",Georgia,serif';
const indexTitle = {
  luxe: `font:500 clamp(2.1rem,4.4cqi,4.8rem)/1.01 ${display};letter-spacing:-.043em`,
  dynamique: "font:790 clamp(2rem,4.25cqi,4.6rem)/1.02 var(--site-font-body);letter-spacing:-.045em",
  authentique: `font:italic 500 clamp(2rem,4.1cqi,4.4rem)/1.03 ${display};letter-spacing:-.03em`,
};

// The text-only heading and its facts share a baseline when there is room.
// Otherwise the source reading order remains unchanged.
const directory = `
@container site-article (min-width:740px){
  & [data-frame=text]:not([data-copy-length=long])>.inrcy-article-copy:has(>h2:first-child:nth-last-child(2)){
    display:grid;grid-template-columns:minmax(0,.92fr) minmax(0,1.08fr);align-items:start;gap:4cqi;
    &>h2{margin:0}
    &>:last-child{max-width:66ch;justify-self:start}
  }
}
& .inrcy-offer-link{overflow-wrap:anywhere;line-height:1.35}
& .inrcy-offer-card figcaption{max-width:calc(100% - .8rem);left:.4rem;bottom:.4rem;white-space:normal;overflow-wrap:anywhere;padding:.25rem .4rem}
& .inrcy-offer-card:is(:hover,:focus-visible) strong{text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:.16em}
@media(prefers-reduced-motion:no-preference){
  & .inrcy-offer-card svg{transition:translate .24s ease}
  & .inrcy-offer-card:is(:hover,:focus-visible) svg{translate:2px -2px}
}
`;

// Each edition gets one treatment for the information that helps the visitor
// choose a service. No numbering or prices are inferred from the source text.
const choices: Record<SiteDesignSystemId, string> = {
  "luxe-4": `
    & .inrcy-offer-comparison>div{position:relative;padding-block-start:1.2em}
    & .inrcy-offer-comparison>div::before{content:"";position:absolute;inset:-.32em auto auto 0;width:.55em;aspect-ratio:1;rotate:45deg;background:currentColor}
    & .inrcy-offer-comparison :is(h2,h3){font-style:italic;letter-spacing:-.035em}
  `,
  "luxe-6": `
    & .inrcy-offer-card strong{font:500 clamp(1.7rem,2.7cqi,2.85rem)/1.04 ${display};letter-spacing:-.03em}
    & .inrcy-offer-caption{max-width:49ch}
  `,
  "luxe-8": `
    & ul[data-offer-view=mosaic] .inrcy-offer-card strong{font:500 clamp(1.55rem,2.6cqi,2.75rem)/1.04 ${display}}
    & ul[data-offer-view=mosaic]>li:first-child .inrcy-offer-card strong{font-size:clamp(2rem,3.8cqi,4.1rem);letter-spacing:-.035em}
    & ul[data-offer-view=mosaic]>li:first-child figure{outline:1px solid var(--site-rule);outline-offset:4px}
  `,
  "dynamique-4": `
    & .inrcy-offer-comparison{gap:1.25em}
    & .inrcy-offer-comparison>div{border:0;padding:0}
    & .inrcy-offer-comparison>div::before{content:"";display:block;width:100%;height:.55rem;margin-block-end:.8rem;background:linear-gradient(112deg,currentColor 0 42%,transparent 42%) 0 0/10px 100% repeat-x}
    & .inrcy-offer-comparison :is(h2,h3){font-style:italic;letter-spacing:-.03em}
  `,
  "dynamique-6": `
    & .inrcy-offer-card strong{font-weight:770;letter-spacing:-.035em}
    & .inrcy-offer-card .inrcy-offer-link{background:var(--print-solid);color:var(--print-solid-ink);border:0;border-radius:0 1rem 0 0}
    & .inrcy-offer-card:is(:hover,:focus-visible) .inrcy-offer-link{background:var(--print-dark);color:var(--print-dark-ink)}
  `,
  "dynamique-8": `
    & ul[data-offer-view=mosaic]>li:first-child .inrcy-offer-card strong{font:780 clamp(1.75rem,3.1cqi,3.4rem)/1.02 var(--site-font-body);letter-spacing:-.035em}
    & ul[data-offer-view=mosaic]>li:first-child figure{border-end-end-radius:clamp(1.5rem,5cqi,5rem)}
    & ul[data-offer-view=mosaic] .inrcy-offer-link svg{border-radius:50%;border:1px solid currentColor;width:2em;height:2em;padding:.34em}
  `,
  "authentique-4": `
    & .inrcy-offer-comparison{max-width:none}
    & .inrcy-offer-comparison :is(h2,h3){font:italic 500 clamp(1.6rem,2.5cqi,2.7rem)/1.09 ${display}}
    & .inrcy-offer-comparison>div{padding-block:1.15em}
  `,
  "authentique-6": `
    & .inrcy-offer-card strong{font:italic 500 clamp(1.7rem,2.8cqi,3rem)/1.03 ${display}}
    & .inrcy-offer-card figure{box-shadow:0 5px 0 var(--print-pop)}
    & .inrcy-offer-card .inrcy-offer-link{border-block-start:1px dashed currentColor}
  `,
  "authentique-8": `
    & .inrcy-offer-card strong{font:600 clamp(1.6rem,2.35cqi,2.6rem)/1.08 var(--site-font-body);letter-spacing:-.035em}
    & .inrcy-offer-card .inrcy-offer-link{background:var(--print-solid);color:var(--print-solid-ink);border-radius:.08em 1.4em .08em .08em;padding:.68em 1em}
  `,
};

// A pair of wide subjects shares a horizontal line of illustrations. A
// portrait, a long wrapped paragraph and a locally edited neighbour opt out.
function pairedIllustrations(system: SiteDesignSystem): string {
  if (system.pages === 4) return "";
  const picture = ">[data-edition-surface=flow]>.inrcy-article-grid:is([data-frame=landscape],[data-frame=wide]):not([data-wrap-art])";
  const pair = "#inrcy-site-main>.inrcy-site-sections>.inrcy-editorial-pair";
  const binding = {
    luxe:"padding-block-start:1.15rem;border-block-start:3px double var(--site-rule)",
    authentique:"padding-block-start:1.35rem;border-block-start:1px dashed var(--site-rule)",
    dynamique:"padding-block-start:1.2rem;border-block-start:.4rem solid var(--print-solid)",
  }[system.style];
  return `
@media(min-width:1100px){
  ${pair}:has(${picture}):not(:has(>.inrcy-article:not([data-edition-surface=flow]),.inrcy-article-grid:not([data-frame=landscape],[data-frame=wide]),[data-wrap-art])){
    gap:clamp(26px,3.2vw,60px);${binding};
    &>.inrcy-article>.inrcy-article-grid{
      display:grid;grid-template-columns:minmax(0,1fr);grid-template-areas:"art" "copy" "more";grid-template-rows:auto auto auto;gap:0;
      &>.inrcy-article-art{margin:0 0 1.3rem}
      &>.inrcy-article-copy{display:block;max-width:68ch}
      &>.inrcy-article-copy>h2{font-size:clamp(1.7rem,5.75cqi,3.3rem);margin:0 0 .45em;max-width:25ch;border:0;padding:0;text-align:start;justify-self:start}
      &>.inrcy-article-more{margin-top:.8em;max-width:68ch}
      & figure.inrcy-section-image{max-height:none;aspect-ratio:1.6;margin:0}
    }
  }
}
`;
}

export function siteInsideReadingStyles(system: SiteDesignSystem): string {
  const title = indexTitle[system.style];
  const rule = {luxe:"3px double", dynamique:"5px solid", authentique:"1px dashed"}[system.style];
  const actionShape = {luxe:"50%", dynamique:"0 36% 0 0", authentique:"42% 52% 47% 54%"}[system.style];
  return pairedIllustrations(system) + `
.inrcy-article-action{grid-area:more;min-width:0}
${section}{
  &[data-edition-surface=flow]{padding-block:clamp(18px,2.4vw,40px)}
  & :is(.inrcy-article-copy,.inrcy-article-more,.inrcy-article-tail) :is(p,dd){text-wrap:pretty}
  & .inrcy-article-tail:has(>a:only-child){margin-block-start:0}
  & .inrcy-article-tail>dl.inrcy-reading-list>div{gap:.4em;border-block-start:${rule} color-mix(in srgb,currentColor 50%,transparent);padding-block-start:.9em}
  & .inrcy-article-tail>dl.inrcy-reading-list dt{font-size:clamp(1.11rem,1.52cqi,1.5rem);line-height:1.19}
  & .inrcy-article-tail>dl.inrcy-reading-list dd>p{margin:0}
  & .inrcy-article-grid[data-frame=gallery]{--plate:47%}
  & :is(.inrcy-article-action,.inrcy-article-more,.inrcy-article-tail) a{min-height:44px;max-width:100%;overflow-wrap:anywhere}
  & :is(.inrcy-article-action,.inrcy-article-more,.inrcy-article-tail)>a:focus-visible{outline:2px solid currentColor;outline-offset:3px}
  & [data-frame=text][data-copy-length=short]>.inrcy-article-copy>h2{max-width:20ch;${title}}
  &[data-section=services]{${directory}${choices[system.id]}}
  &[data-section=cta]:has(>[data-frame=text][data-copy-length=short]):has(>.inrcy-article-tail>.inrcy-site-cta:only-child){
    display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:1.1rem 5%;
    &>.inrcy-article-grid{min-width:0;flex:1 1 32rem}
    &>.inrcy-article-tail{flex:0 1 auto;min-width:0;max-width:100%;margin:0}
    &>.inrcy-article-tail a.inrcy-site-cta{margin:0;gap:1.5rem;font-size:clamp(.95rem,1.3cqi,1.24rem);padding-block:.58em}
    &>.inrcy-article-tail a.inrcy-site-cta svg{width:2.5em;height:2.5em;border:1px solid currentColor;border-radius:${actionShape};padding:.5em}
    & .inrcy-quoted-example{font-size:clamp(1.15rem,1.8cqi,1.65rem);max-width:43ch}
    @container site-article (max-width:600px){&>.inrcy-article-tail a.inrcy-site-cta{gap:.75em;text-align:start}}
  }
  @media(prefers-reduced-motion:no-preference){
    & .inrcy-site-cta svg{transition:rotate .25s ease}
    & .inrcy-site-cta:is(:hover,:focus-visible) svg{rotate:12deg}
  }
}
`;
}
