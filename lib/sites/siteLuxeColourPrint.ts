import type { SiteDesignSystem } from "./siteDesignSystems";

const main = "#inrcy-site-main";
const opening = main + ">.inrcy-system-opening:not([data-local-surface])";
const chapter = main + " .inrcy-chapter-opening";
const firstArticle = main + " .inrcy-article-opening[data-edition-surface]";
const band = main + " [data-edition-surface=band]";
const contact = main + ">.inrcy-contact-opening";
const display = '"iNrCy Site Editorial",Georgia,serif';
const space = "clamp(18px,3.8vw,64px)";

const common = `
${opening}{position:relative;isolation:isolate;border:0}
${opening} :is(.inrcy-system-heading,.inrcy-system-text,.inrcy-system-plates){min-width:0}
${opening} h1{font-family:${display};overflow-wrap:anywhere}
${opening} .inrcy-site-kicker{color:inherit}
${main} :is(.inrcy-chapter-opening,.inrcy-contact-heading) h1,${firstArticle} h1{font-family:${display};letter-spacing:-.055em}
${chapter} .inrcy-visual-index{color:inherit}
${band}{color:var(--print-solid-ink)}
${main} [data-edition-surface=band]::before{background:var(--print-solid);border:0;clip-path:none;border-radius:0}
${contact}{--site-surface:var(--print-paper);--site-card-text:var(--print-paper-ink);--site-bg:var(--print-paper);--site-text:var(--print-paper-ink);--site-accent:var(--print-solid);--site-button-text:var(--print-solid-ink);padding:${space};gap:clamp(16px,2.1vw,36px)}
${contact} .inrcy-contact-heading{border:0;padding:0}
${contact} .inrcy-contact-heading h1{margin:.12em 0;max-width:16ch}
${contact} .inrcy-site-contact-links{color:inherit}
${contact} .inrcy-site-contact-links a{border-color:currentColor}
${main} .inrcy-site-cta:focus-visible{outline-offset:3px}
@media(max-width:740px){${opening} a.inrcy-site-cta{min-height:44px}}
`;

// A large die-cut arch surrounds the portrait. The same curved profile frames a
// chapter opening and the correspondence desk, without touching authored colour.
const signature = `
${opening}{padding:0;background:var(--print-solid);color:var(--print-solid-ink);grid-template-columns:minmax(0,1.04fr) minmax(0,1fr);gap:0;align-items:stretch}
${opening} .inrcy-system-heading{padding:clamp(28px,5.4vw,86px) 2vw 0 ${space}}
${opening} .inrcy-system-heading h1{font-size:clamp(48px,7.65vw,134px);font-weight:500;line-height:.91;max-width:13ch;letter-spacing:-.068em}
${opening} .inrcy-system-text{padding:1.55rem 2vw clamp(28px,5vw,82px) ${space};max-width:55ch}
${opening} .inrcy-system-plates{position:relative;isolation:isolate;align-self:stretch;align-content:center;border:0;border-radius:0;
  padding:clamp(22px,3.6vw,58px) clamp(22px,4.2vw,72px);background:var(--print-light);overflow:hidden}
${opening} .inrcy-system-plates::before{content:"";position:absolute;z-index:-1;inset:0;pointer-events:none;
  background:repeating-radial-gradient(ellipse at 50% 110%,transparent 0 11%,var(--print-pop) 11.2% 14%,transparent 14.2% 18%)}
${opening} .inrcy-system-plates figure{width:100%;max-height:62vh;border:clamp(4px,.55vw,10px) solid var(--print-solid);border-radius:49% 49% .12rem .12rem;aspect-ratio:1.05}
${opening} .inrcy-system-text .inrcy-site-cta{padding:.75em 1.15em;border:0;border-radius:2em;background:var(--print-pop);color:var(--print-pop-ink)}
${chapter},${firstArticle}{padding:${space};background:var(--print-light);color:var(--print-light-ink);border-block-start:5px solid var(--print-solid)}
${chapter} h1,${firstArticle} h1{font-style:italic}
${chapter} .inrcy-visual-index a img{border-radius:4rem 4rem .1rem .1rem}
${main} .inrcy-editorial-pair:has(>[data-edition-surface=flow]){padding-block:clamp(16px,2.5vw,40px);border-block:3px double var(--print-solid)}
${band}::before{border-start-end-radius:clamp(36px,6vw,108px);border-end-start-radius:clamp(36px,6vw,108px)}
${band} .inrcy-article-copy>h2{font-family:${display};font-style:italic}
${contact}{background:var(--print-solid);color:var(--print-solid-ink);border-end-start-radius:clamp(16px,3vw,54px)}
${contact} .inrcy-contact-heading{border-block-end:3px double currentColor;padding-block-end:.8em}
${contact} .inrcy-contact-heading h1{font-style:italic}
${contact} .inrcy-site-contact-form{border-start-start-radius:clamp(22px,3vw,54px);border:0}
@media(max-width:740px){
  ${opening}[data-has-image]{grid-template-columns:minmax(0,1fr);grid-template-areas:"head" "text" "art"}
  ${opening} .inrcy-system-text{padding:1rem ${space} 1.5rem}
  ${opening} .inrcy-system-plates{max-height:none;padding:1.1rem 11%}
  ${opening} .inrcy-system-plates figure{aspect-ratio:1.86;max-height:36vh}
}
`;

// A printmaker’s ink / paper / ochre registration study. The grid separates
// headline, introduction and panoramic plate; the rail carries no information.
const collection = `
${opening}{padding:0;gap:0;background:var(--print-dark);color:var(--print-dark-ink);align-items:stretch}
${opening} .inrcy-system-heading{align-self:stretch;padding:${space};border:0}
${opening} .inrcy-system-heading h1{max-width:14ch;font-size:clamp(48px,7.25vw,124px);line-height:.91;letter-spacing:-.062em}
${opening} .inrcy-system-text{align-self:stretch;max-width:none;display:flex;flex-direction:column;justify-content:center;align-items:flex-start;
  padding:${space};background:var(--print-pop);color:var(--print-pop-ink)}
${opening} .inrcy-system-text .inrcy-site-cta{padding:.55em 1em;border:1px solid currentColor;color:inherit;background:transparent}
${opening} .inrcy-system-plates{position:relative;isolation:isolate;padding:0 clamp(56px,12vw,205px) 0 0;outline:0;gap:0;background:var(--print-light)}
${opening} .inrcy-system-plates::after{content:"";position:absolute;inset:0 0 0 auto;width:clamp(56px,12vw,205px);pointer-events:none;
  background:radial-gradient(circle at 0 0,var(--print-solid) 0 49%,transparent 49.5%) top left / 100% 50% no-repeat,
  linear-gradient(135deg,transparent 50%,var(--print-dark) 50%) bottom / 100% 50% no-repeat,var(--print-pop)}
${opening} .inrcy-system-plates figure{margin:0;align-self:stretch;aspect-ratio:3.1;max-height:52vh;background:var(--print-paper)}
${chapter},${firstArticle}{padding:${space};background:var(--print-dark);color:var(--print-dark-ink);border-block-end:clamp(7px,1vw,17px) solid var(--print-pop)}
${chapter} .inrcy-visual-index a span{color:inherit}
${chapter} .inrcy-reel-track>a img{height:auto;max-height:24rem}
${band}{color:var(--print-light-ink)}
${band}::before{background:var(--print-light);border-inline-start:clamp(8px,1.1vw,20px) solid var(--print-solid)}
${main} [data-edition-surface=flow] .inrcy-offer-comparison>div{border-block-start:.45rem solid var(--print-pop)}
${contact}{background:var(--print-dark);color:var(--print-dark-ink);border-block-end:clamp(8px,1vw,18px) solid var(--print-pop)}
${contact} .inrcy-contact-heading{padding:clamp(14px,2vw,32px);background:var(--print-pop);color:var(--print-pop-ink)}
${contact} .inrcy-site-contact-form{border:0}
@media(min-width:741px){${opening}[data-has-image=true]{grid-template-columns:minmax(0,1.35fr) minmax(0,.65fr);row-gap:0}}
@media(max-width:740px){
  ${opening}[data-has-image]{grid-template-columns:minmax(0,1fr);grid-template-areas:"head" "text" "art";gap:0}
  ${opening} .inrcy-system-heading{padding-block:1.6rem}
  ${opening} .inrcy-system-text{padding:1rem ${space}}
  ${opening} .inrcy-system-plates figure{aspect-ratio:1.7}
}
`;

// A magazine cover folds a dark photograph against a light title page; the
// solid-colour contents strip leads to the actual stories in this edition.
const revue = `
${opening}{gap:0;padding:0;background:var(--print-light);color:var(--print-light-ink);border-block-start:clamp(7px,.8vw,13px) solid var(--print-solid)}
${opening} .inrcy-system-heading{position:relative;align-self:end;margin:0;padding:clamp(24px,3.5vw,58px) ${space} 0;border:0}
${opening} .inrcy-system-heading::before{content:"";display:block;width:clamp(48px,6vw,102px);height:clamp(13px,1.7vw,26px);margin-bottom:1.1rem;
  background:repeating-linear-gradient(124deg,var(--print-solid) 0 8px,transparent 8px 13px)}
${opening} .inrcy-system-heading h1{font-size:clamp(49px,7vw,120px);line-height:.91;max-width:13ch;font-weight:600;letter-spacing:-.065em}
${opening} .inrcy-system-text{align-self:start;margin:0;border:0;max-width:54ch;padding:1.35rem ${space} clamp(24px,3.2vw,54px)}
${opening} .inrcy-system-text .inrcy-site-cta{background:var(--site-accent);color:var(--site-button-text);padding:.66em 1.05em;border:0;border-radius:0}
${opening} .inrcy-system-plates{align-self:stretch;display:grid;align-content:stretch;gap:0;max-height:none;isolation:isolate;
  padding:0 clamp(8px,1vw,20px) clamp(8px,1vw,20px) 0;border:0;background:var(--print-pop)}
${opening} .inrcy-system-plates figure{align-self:stretch;width:100%;height:auto;min-height:0;max-height:none;aspect-ratio:auto}
${opening} .inrcy-system-plates figure:first-child::after{width:clamp(25px,4.4vw,78px);background:linear-gradient(45deg,transparent 49%,var(--print-pop) 50%)}
${opening} .inrcy-opening-index{margin:0;padding:.6em ${space};border:0;background:var(--print-solid);color:var(--print-solid-ink)}
${opening} .inrcy-opening-index a{color:inherit}
${chapter},${firstArticle}{padding:${space};background:var(--print-light);color:var(--print-light-ink);border-inline-start:clamp(8px,1.3vw,24px) solid var(--print-solid)}
${chapter} h1,${firstArticle} h1{font-size:clamp(38px,5.4vw,90px);line-height:1}
${band}{color:var(--print-dark-ink)}${band}::before{background:var(--print-dark);border-block-end:clamp(7px,.9vw,15px) solid var(--print-pop)}
${main} [data-edition-surface=flow] .inrcy-decision-link{border-inline-start:5px solid var(--print-pop);padding-inline-start:1em}
${contact}{background:var(--print-light);color:var(--print-light-ink);border-block-start:clamp(8px,1vw,17px) solid var(--print-solid)}
${contact} .inrcy-contact-heading{border-inline-start:clamp(6px,.8vw,14px) solid var(--print-solid);padding-inline-start:1.05em}
${contact} .inrcy-site-contact-form{--site-surface:var(--print-dark);--site-card-text:var(--print-dark-ink);--site-accent:var(--print-pop);--site-button-text:var(--print-pop-ink);border:0}
@media(min-width:741px){${opening}[data-has-image=true]{padding:0;border-block-end:0;grid-template-columns:minmax(0,1.1fr) minmax(0,.9fr);grid-template-rows:minmax(0,auto) auto auto}
  ${opening} .inrcy-system-plates{border:0;padding-inline-end:clamp(8px,1vw,20px);grid-template-rows:minmax(0,1fr)}
  ${opening}[data-has-image=true] .inrcy-system-plates figure{min-height:clamp(290px,32vw,510px)}
}
@media(max-width:740px){
  ${opening}[data-has-image]{grid-template-columns:minmax(0,1fr);grid-template-areas:"head" "text" "art";gap:0}
  ${opening} .inrcy-system-heading::before{height:10px;margin-bottom:.65em}
  ${opening} .inrcy-system-plates figure{height:clamp(155px,46vw,300px);aspect-ratio:auto;max-height:38vh}
}
`;

export function luxeColourPrint(system: SiteDesignSystem): string {
  if (system.style !== "luxe") return "";
  return common + {4:signature, 6:collection, 8:revue}[system.pages];
}
