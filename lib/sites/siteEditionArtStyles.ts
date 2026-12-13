import type { SiteDesignSystem, SiteDesignSystemId } from "./siteDesignSystems";
import { luxeEditionMotion } from "./siteLuxeMotion";
import { dynamiqueEditionMotion } from "./siteDynamiqueMotion";
import { authentiqueEditionMotion } from "./siteAuthentiqueMotion";
import { editionOpeningStyles } from "./siteEditionOpening";

// Each palette comes from the professional. The pair of colours used for a
// scene and its actions is already contrast-checked by the renderer.
const opening = ".inrcy-system-opening";
const plate = ".inrcy-system-plates";
const title = ".inrcy-system-heading";
const deck = ".inrcy-system-text";
const edition: Record<SiteDesignSystemId,string> = {
  "luxe-4": `
    ${opening}{padding-inline:clamp(10px,4vw,70px);border-block:1px solid var(--site-rule)}
    ${plate}{padding:clamp(8px,1.3vw,20px);border:1px solid var(--site-rule);border-radius:46% 46% 3px 3px}
    ${plate} figure:first-child{border-radius:46% 46% 2px 2px}
    ${title} h1{font-weight:450;letter-spacing:-.06em}
    @media(min-width:741px){${opening}{grid-template-columns:1.04fr .96fr}.inrcy-system-text{max-width:42ch}}
  `,
  "luxe-6": `
    ${opening}{padding:clamp(22px,3.8vw,64px);border-bottom:1px solid currentColor}
    ${opening}:not([data-local-surface]){background:var(--site-text);color:var(--site-bg)}
    ${title}{align-self:start;border-block-start:1px solid currentColor}
    ${plate}{padding:clamp(6px,.75vw,12px);outline:1px solid color-mix(in srgb,currentColor 45%,transparent);outline-offset:-1px}
    ${opening} ${deck} .inrcy-site-cta{border-bottom:1px solid currentColor;background:none;color:inherit}
  `,
  "luxe-8": `
    ${opening}{gap:clamp(16px,2vw,32px) 0}
    ${plate}{align-self:stretch}.inrcy-system-heading{padding-inline:clamp(16px,3.3vw,60px)}
    ${deck}{margin-inline:clamp(16px,3.3vw,60px);padding-top:1rem}
    @media(min-width:741px){${opening}[data-has-image=true]{grid-template-columns:minmax(0,1.2fr) minmax(0,.8fr);border-block:1px solid var(--site-rule);padding-block:clamp(16px,2.1vw,36px)}${opening} ${plate}{border-inline-end:double 4px var(--site-rule);padding-inline-end:clamp(6px,1vw,18px)}}
  `,
  "dynamique-4": `
    ${opening}{border-block-end:6px solid var(--site-accent);padding:clamp(16px,2.7vw,44px)}
    ${opening}:not([data-local-surface]){background:var(--site-tint);color:var(--site-tint-text)}
    ${opening} ${title}{border:0}.inrcy-system-heading h1{font-weight:750;line-height:.98}
    ${deck}{border-inline-start:4px solid currentColor;padding-inline-start:1rem}
    ${plate} figure{border-radius:0}
  `,
  "dynamique-6": `
    ${opening}{isolation:isolate;padding-inline:clamp(14px,3vw,48px)}
    @media(min-width:741px){${opening}[data-has-image=true]:not([data-local-surface]) ${plate}{background:var(--site-accent);padding:.35rem .7rem .35rem .35rem;clip-path:polygon(0 .2rem,100% 0,100% 100%,0 calc(100% - .2rem))}}
    ${plate}{align-self:center;gap:4px;padding-block:0}
    ${opening} ${title} h1{max-width:12ch;font-weight:720}
    @media(max-width:740px){${opening}:not([data-local-surface]) ${plate}{background:var(--site-accent);padding:.35rem}}
  `,
  "dynamique-8": `
    #inrcy-site-main>.inrcy-cover{border-block-end:7px solid var(--site-accent)}
    .inrcy-cover-copy{border-inline-start:3px solid currentColor;padding-inline-start:clamp(14px,2vw,34px)}
    .inrcy-cover-copy h1{font-weight:720}
    .inrcy-chapter-opening{border-block-start:4px solid var(--site-accent)}
    .inrcy-chapter-opening .inrcy-visual-index a{border-start-end-radius:clamp(18px,3vw,50px)}
  `,
  "authentique-4": `
    ${opening}{padding:clamp(16px,3.3vw,56px);border-radius:clamp(12px,2.3vw,36px) 0}
    ${opening}:not([data-local-surface]){background:var(--site-tint);color:var(--site-tint-text)}
    ${opening} ${plate}{padding-top:0;border:0}
    ${opening} ${plate} figure{border-radius:clamp(30px,5vw,86px) 4px 4px 4px}
    ${opening} ${title} h1{letter-spacing:-.055em;font-weight:520}
  `,
  "authentique-6": `
    ${opening}{border-block:1px solid var(--site-rule)}
    ${opening} ${plate}{padding:clamp(8px,1.1vw,18px);background:var(--site-surface);outline:1px solid var(--site-rule);outline-offset:-1px}
    ${deck}{padding-inline-start:1em;border-inline-start:3px solid var(--site-accent)}
    @media(min-width:741px){${opening} ${plate}{transform:rotate(.8deg);margin-inline:1.1%}}
  `,
  "authentique-8": `
    ${opening}{gap:0;align-items:start;padding-block:clamp(16px,2.2vw,40px)}
    ${opening} ${plate} figure{border-radius:clamp(18px,2.4vw,44px) clamp(18px,2.4vw,44px) 0 0}
    ${opening} :is(${title},${deck}){align-self:stretch;margin:0;padding:clamp(15px,2.2vw,36px);border:0}
    ${opening}:not([data-local-surface]) :is(${title},${deck}){max-width:none;background:var(--site-tint);color:var(--site-tint-text)}
    @media(min-width:741px){
      ${opening}[data-has-image=true] ${title}{grid-area:1/1;z-index:1;align-self:end;justify-self:start;max-width:min(100%,36rem);border-start-end-radius:1.5rem;background:var(--block-bg,var(--site-tint));color:var(--block-text,var(--site-tint-text))}
      ${opening}[data-has-image=true] ${plate}{grid-area:1/1/2/-1}
      ${opening}[data-has-image=true] ${plate} figure{max-height:40vh}
      ${opening}[data-has-image=true] ${plate} figcaption{left:auto;right:12px}
      ${opening}[data-has-image=true] ${deck}{grid-area:2/1/3/-1;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:1em}
      ${opening} ${deck}>.inrcy-site-lead{flex:1 1 36ch;max-width:72ch}${opening} ${deck}>.inrcy-site-cta{margin:0}
    }
  `,
};

const actions = {
  // The accent is attached to the existing action target. No extra controls.
  luxe: `.inrcy-system-opening .inrcy-site-cta{border-radius:0;background:transparent;color:inherit;border:0;border-bottom:1px solid currentColor;padding:8px 0;gap:1.5em}
.inrcy-chapter-opening .inrcy-visual-index a:hover span{text-decoration:underline;text-underline-offset:.2em}`,
  dynamique: `:is(.inrcy-system-opening,.inrcy-cover-copy) a.inrcy-site-cta{gap:1em;border-radius:4px;padding:.55em .65em .55em 1.1em}
:is(.inrcy-system-opening,.inrcy-cover-copy) a.inrcy-site-cta svg{box-sizing:border-box;width:2em;height:2em;padding:.35em;border:1px solid currentColor;border-radius:50%}`,
  authentique: `.inrcy-system-opening .inrcy-site-cta{border-radius:.5em;gap:1em}.inrcy-system-opening a.inrcy-site-cta svg{width:1.2em;height:1.2em}
.inrcy-chapter-opening .inrcy-visual-index a:hover span{text-decoration:underline;text-underline-offset:.2em}`,
};

export function siteEditionArtStyles(system: SiteDesignSystem, hasIllustratedChapters: boolean): string {
  const motion = { luxe: luxeEditionMotion, dynamique: dynamiqueEditionMotion, authentique: authentiqueEditionMotion };
  return edition[system.id] + actions[system.style] + motion[system.style](system.id) + editionOpeningStyles(system, hasIllustratedChapters);
}
