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
${opening}{padding:0;background:var(--print-solid);color:var(--print-solid-ink);gap:0;align-items:stretch}
${opening}[data-has-image=true]{grid-template-columns:minmax(0,1.02fr) minmax(0,1fr)}
${opening} .inrcy-system-heading{display:flex;flex-direction:column;align-items:center;text-align:center;padding:clamp(28px,4.4vw,70px) ${space} 0}
${opening} .inrcy-cover-mark{order:-1;width:clamp(68px,7vw,116px);margin-bottom:clamp(16px,1.7vw,28px);color:var(--print-pop)}
${opening} .inrcy-site-kicker:before{display:none}
${opening} .inrcy-system-heading h1{font-size:clamp(44px,7.55vw,132px);font-weight:500;line-height:.96;max-width:13ch;letter-spacing:-.059em}
${opening} .inrcy-system-text{justify-self:center;text-align:center;padding:1.55rem 2.8vw clamp(32px,5vw,82px);max-width:49ch}
${opening} .inrcy-site-lead{text-wrap:balance}
${opening} .inrcy-system-plates{position:relative;isolation:isolate;align-self:stretch;align-content:center;border:0;border-radius:0;
  padding:clamp(26px,4vw,76px);overflow:hidden;background:var(--print-solid)}
${opening} .inrcy-system-plates::before{content:"";position:absolute;inset:0;pointer-events:none;z-index:-1;background:repeating-radial-gradient(ellipse at 50% 108%,transparent 0 2.48%,var(--print-pop) 2.59%,transparent 2.75% 4%);opacity:.5}
${opening} .inrcy-system-plates figure{width:100%;max-height:min(65vh,44rem);border:clamp(4px,.5vw,9px) solid var(--print-solid);outline:1px solid var(--print-pop);outline-offset:3px;border-radius:50% 50% 2px 2px;aspect-ratio:1.04}
${opening} .inrcy-system-text .inrcy-site-cta{padding:.8em 1.45em;border:1px solid var(--print-pop);border-radius:2em;background:var(--print-pop);color:var(--print-pop-ink)}
${opening} .inrcy-system-text .inrcy-site-cta:hover{background:var(--print-solid);color:var(--print-solid-ink)}
@media(min-width:741px){${opening}[data-has-image=false] .inrcy-system-heading{padding-block-end:3.3rem}${opening}[data-has-image=false] .inrcy-system-text{align-self:center;padding-block:2rem}}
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
  ${opening} .inrcy-system-text{padding:1rem ${space} 1.2rem}
  ${opening} .inrcy-system-plates{max-height:none;padding:1.5rem 9% 1.25rem}
  ${opening} .inrcy-system-plates figure{aspect-ratio:1.5;max-height:38vh}
}
`;

// Headline, introduction and a panoramic print with a narrow engraved margin.
const collection = `
${opening}{padding:0;gap:0;background:var(--print-light);color:var(--print-light-ink);align-items:stretch}
${opening} .inrcy-system-heading{align-self:center;padding:clamp(24px,3vw,48px) ${space};border:0}
${opening} .inrcy-system-heading h1{max-width:15ch;font-size:clamp(48px,7.8vw,130px);line-height:.94;letter-spacing:-.055em}
${opening} .inrcy-system-heading h1::first-line{font-style:italic}
${opening} .inrcy-system-text{align-self:center;max-width:52ch;display:flex;flex-direction:column;align-items:flex-start;
  padding:.65rem ${space} .65rem clamp(20px,3vw,48px);border-inline-start:1px solid var(--site-rule)}
${opening} .inrcy-system-text .inrcy-site-cta{padding:.55em 1.2em;border:0;color:var(--print-dark-ink);background:var(--print-dark)}
${opening} .inrcy-system-plates{position:relative;isolation:isolate;padding:0 12% 0 0;outline:0;gap:0;background:var(--print-dark)}
${opening} .inrcy-system-plates::after{content:"";position:absolute;inset:0 0 0 auto;width:12%;pointer-events:none;
  background:repeating-radial-gradient(ellipse at 0 100%,transparent 0 3%,var(--print-pop) 3.32%,transparent 3.55% 5.5%),var(--print-solid)}
${opening} .inrcy-system-plates figure{margin:0;align-self:center;aspect-ratio:2.86;min-height:clamp(170px,24vw,310px);max-height:55vh;border-radius:0;background:var(--print-dark)}
${opening} .inrcy-system-plates figure img{clip-path:inset(0)}
${chapter},${firstArticle}{padding:${space};background:var(--print-dark);color:var(--print-dark-ink);border-block-end:clamp(7px,1vw,17px) solid var(--print-pop)}
${chapter} .inrcy-visual-index a span{color:inherit}
${chapter} .inrcy-reel-track>a img{height:auto;max-height:24rem}
${band}{color:var(--print-light-ink)}
${band}::before{background:var(--print-light);border-inline-start:clamp(8px,1.1vw,20px) solid var(--print-solid)}
${main} [data-edition-surface=flow] .inrcy-offer-comparison>div{border-block-start:.45rem solid var(--print-pop)}
${contact}{background:var(--print-dark);color:var(--print-dark-ink);border-block-end:clamp(8px,1vw,18px) solid var(--print-pop)}
${contact} .inrcy-contact-heading{padding:clamp(14px,2vw,32px);background:var(--print-pop);color:var(--print-pop-ink)}
${contact} .inrcy-site-contact-form{border:0}
@media(min-width:741px){${opening}[data-has-image=true]{grid-template-columns:minmax(0,1.26fr) minmax(0,.74fr);row-gap:0}${opening} .inrcy-system-text{margin-block:2rem}}
@media(max-width:740px){
  ${opening}[data-has-image]{grid-template-columns:minmax(0,1fr);grid-template-areas:"head" "art" "text";gap:0}
  ${opening} .inrcy-system-heading{padding-block:1.6rem}
  ${opening} .inrcy-system-text{padding:1.4rem ${space};border:none}
  ${opening} .inrcy-system-plates figure{aspect-ratio:1.55;min-height:145px}
}
`;

// A magazine cover folds a dark photograph against a light title page; the
// solid-colour contents strip leads to the actual stories in this edition.
const revue = `
${opening}{gap:0;padding:0;background:var(--print-light);color:var(--print-light-ink);border-block-start:clamp(7px,.8vw,13px) solid var(--print-solid)}
${opening} .inrcy-system-heading{position:relative;align-self:end;margin:0;padding:clamp(24px,3.5vw,58px) ${space} 0;border:0}
${opening} .inrcy-system-heading::before{content:"";display:block;width:clamp(60px,7.5vw,144px);height:clamp(18px,2.4vw,40px);margin-bottom:1.1rem;
  background:radial-gradient(ellipse at 50% 100%,transparent 0 28%,var(--print-solid) 30% 46%,transparent 48%) 0 0/33.33% 100%}
${opening} .inrcy-system-heading h1{font-size:clamp(46px,6.65vw,112px);line-height:.97;max-width:13ch;font-weight:600;letter-spacing:-.052em}
${opening} .inrcy-system-text{align-self:start;margin:0;border:0;max-width:54ch;padding:1.35rem ${space} clamp(24px,3.2vw,54px)}
${opening} .inrcy-system-text .inrcy-site-cta{background:var(--site-accent);color:var(--site-button-text);padding:.66em 1.05em;border:0;border-radius:0}
${opening} .inrcy-system-plates{align-self:stretch;display:grid;align-content:stretch;gap:0;max-height:none;isolation:isolate;
  padding:0 clamp(8px,1vw,20px) clamp(8px,1vw,20px) 0;border:0;background:var(--print-pop)}
${opening} .inrcy-system-plates figure{align-self:stretch;width:100%;height:auto;min-height:0;max-height:none;aspect-ratio:auto}
${opening} .inrcy-system-plates figure:first-child::after{width:clamp(25px,4.4vw,78px);background:linear-gradient(45deg,transparent 49%,var(--print-pop) 50%)}
${opening} .inrcy-opening-index{display:grid;grid-template-columns:minmax(0,1fr);gap:0;counter-reset:chapter;margin:0;padding:0 ${space} clamp(12px,2vw,32px);border:0}
${opening} .inrcy-opening-index a{color:inherit;min-width:0;padding:.6rem 0;border-top:1px solid var(--site-rule);counter-increment:chapter}
${opening} .inrcy-opening-index a:before{content:counter(chapter,decimal-leading-zero);font:italic 600 1.3rem/1 var(--site-font-display);margin-inline-end:.4rem}
${opening} .inrcy-opening-index a span{flex:1}
${opening} .inrcy-opening-index b{font-size:1.4em}
@media(min-width:741px){${opening}[data-has-image=true] .inrcy-opening-index{grid-area:3/2;align-self:start}
  ${opening}[data-has-image=true] .inrcy-system-plates{grid-area:1/1/4/2}}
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
  ${opening} .inrcy-system-heading::before{height:18px;margin-bottom:.65em}
  ${opening} .inrcy-system-plates{padding:0}
  ${opening} .inrcy-system-plates figure{height:clamp(165px,51vw,350px);aspect-ratio:auto;max-height:38vh}
  ${opening} .inrcy-opening-index{padding-block-start:.7rem}
}
`;

export function luxeColourPrint(system: SiteDesignSystem): string {
  if (system.style !== "luxe") return "";
  return common + {4:signature, 6:collection, 8:revue}[system.pages];
}
