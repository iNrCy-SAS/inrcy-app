import type { SiteDesignSystem } from "./siteDesignSystems";

// Keep the type on an opaque ink/paper pair. The cuts are applied to the
// artwork or to an empty margin so a longer translation can still reflow.
const opening = "#inrcy-site-main>.inrcy-system-opening:not([data-local-surface])";
const cover = "#inrcy-site-main>.inrcy-cover:not([data-local-surface])";
const field = "#inrcy-site-main .inrcy-article[data-edition-surface]";

const affiche = `
${opening}{margin-inline:calc(0px - var(--site-edge));padding:clamp(22px,3.8vw,60px) var(--site-edge) 0;background:var(--print-solid);color:var(--print-solid-ink);border:0;gap:clamp(16px,2.1vw,30px) 5%}
${opening} .inrcy-system-heading{isolation:isolate;padding:0 20% 0 0}
${opening} .inrcy-system-heading:after{content:"";position:absolute;inset:4% 1% 0 auto;width:17%;background:repeating-linear-gradient(124deg,var(--print-pop) 0 14%,transparent 14% 21%);border-radius:50%;pointer-events:none}
${opening} .inrcy-system-heading h1{max-width:none;color:inherit;font:850 clamp(46px,7.9vw,138px)/.92 var(--site-font-body);letter-spacing:-.072em;text-transform:uppercase;text-wrap:pretty}
${opening} .inrcy-system-text{align-self:center;max-width:40ch}
${opening} .inrcy-system-plates{align-self:stretch}
${opening} .inrcy-system-plates figure{aspect-ratio:2.55;clip-path:polygon(0 0,100% 0,100% 69%,91% 100%,0 100%)}
${opening} .inrcy-opening-index{margin-inline:calc(0px - var(--site-edge));padding:.7rem var(--site-edge);gap:0 1.65rem;background:var(--print-pop);color:var(--print-pop-ink)}
${opening} .inrcy-opening-index a{border:0;border-bottom:1px solid currentColor;border-radius:0;padding-inline:0}
${opening} .inrcy-opening-index b{font-size:1.55em}
@media(min-width:741px){${opening}[data-has-image=true]{grid-template-columns:minmax(0,1.42fr) minmax(0,.68fr);grid-template-areas:"head head" "art text"}}
@media(max-width:740px){${opening} .inrcy-system-plates figure{aspect-ratio:2}.inrcy-opening-index a{max-width:100%}}
`;

const trajectoire = `
${opening}{isolation:isolate;margin-inline:calc(0px - var(--site-edge));padding:clamp(28px,4.4vw,70px) var(--site-edge);gap:1.1rem 5%;background:var(--print-solid);color:var(--print-solid-ink)}
${opening} .inrcy-system-heading{padding:0}
${opening} .inrcy-system-heading h1{font:800 italic clamp(48px,6.8vw,115px)/.93 var(--site-font-body);letter-spacing:-.063em;max-width:12ch;color:inherit}
${opening} .inrcy-system-text{max-width:41ch;border:0}
${opening} .inrcy-system-plates{position:relative;align-self:stretch;align-content:center;isolation:isolate;padding:.65rem .65rem .65rem 0;background:var(--print-pop);clip-path:polygon(12% 0,100% 0,100% 77%,79% 100%,0 100%,0 16%)}
${opening} .inrcy-system-plates figure{aspect-ratio:1.39;max-height:62vh;clip-path:polygon(12% 0,100% 0,100% 76%,79% 100%,0 100%,0 15%)}
${opening} .inrcy-system-plates:after{content:"";position:absolute;right:0;bottom:0;width:30%;height:31%;pointer-events:none;background:repeating-linear-gradient(-44deg,var(--print-pop-ink) 0 2px,transparent 2px 9px);clip-path:polygon(100% 0,100% 100%,0 100%)}
@media(min-width:741px){${opening}[data-has-image=true]{grid-template-columns:minmax(0,.87fr) minmax(0,1.13fr);grid-template-areas:"head art" "text art"}}
@media(max-width:740px){${opening}[data-has-image=true]{grid-template-areas:"head" "art" "text"}${opening} .inrcy-system-plates figure{aspect-ratio:2.05}}
`;

const panorama = `
${cover}{--block-bg:var(--print-dark);--block-text:var(--print-dark-ink);margin-inline:calc(0px - var(--site-edge));background:var(--print-dark);color:var(--print-dark-ink);border:0;border-bottom:clamp(10px,1.3vw,20px) solid var(--print-pop)}
${cover} .inrcy-cover-copy{padding:0;width:100%;min-width:0;align-self:center;container-type:inline-size}
${cover} .inrcy-cover-copy h1{font:850 clamp(43px,13.2cqi,106px)/.93 var(--site-font-body);letter-spacing:-.062em;text-transform:uppercase;max-width:none;color:inherit}
${cover} .inrcy-site-kicker{display:inline-flex;width:fit-content;margin-block:0 .9rem;padding:.38em .8em;border-radius:3em;background:var(--print-pop);color:var(--print-pop-ink)}
${cover} .inrcy-site-kicker:before{display:none}
${cover} .inrcy-cover-art{position:relative;isolation:isolate;inset:auto;margin:0;width:100%;min-width:0;max-width:100%;overflow:hidden;background:var(--print-pop);border-radius:46% 0 0 0 / 65% 0 0 0;align-self:stretch}
${cover} .inrcy-cover-art img{position:absolute;inset:0;object-fit:cover;object-position:center;mask-image:none;clip-path:polygon(0 0,100% 0,100% 79%,81% 100%,0 100%)}
@media(min-width:781px){${cover}[data-has-image=true]{display:grid;grid-template-columns:minmax(0,.88fr) minmax(0,1.12fr);gap:4%;padding:clamp(30px,4vw,68px) var(--site-edge);min-height:clamp(430px,37vw,650px)}}
@media(min-width:781px){${cover}:has(.inrcy-opening-tail) .inrcy-cover-art{align-self:center;max-height:70vh;aspect-ratio:1.4}}
@media(max-width:780px){${cover}{gap:1.25rem;padding:1.6rem var(--site-edge) 0}${cover} .inrcy-cover-art{width:100%;aspect-ratio:1.95;min-height:0}}
`;

export function dynamiqueColourPrint(system: SiteDesignSystem): string {
  if (system.style !== "dynamique") return "";
  const four = system.pages === 4, six = system.pages === 6;
  const chapter = "#inrcy-site-main .inrcy-chapter-opening";
  const contact = "#inrcy-site-main>.inrcy-contact-opening";
  const major = four ? "solid" : six ? "light" : "dark";
  const accent = four ? "pop" : six ? "dark" : "solid";
  const feature = four ? "process" : six ? "values" : "services";
  const shape = four ? "0" : six ? "0 clamp(22px,4vw,68px) 0 0" : "0 0 clamp(24px,5vw,82px) 0";
  return (four ? affiche : six ? trajectoire : panorama) + `
${chapter},${contact}{background:var(--print-${major});color:var(--print-${major}-ink);padding:clamp(18px,3.4vw,54px);border:0;border-radius:${shape}}
${chapter} h1,${contact} h1{color:inherit;font-family:var(--site-font-body);font-weight:800;letter-spacing:-.055em;line-height:.98}
${chapter} :is(.inrcy-visual-index,.inrcy-visual-index a,.inrcy-chapter-reel,.inrcy-reel-bar a){color:inherit}
${chapter} .inrcy-reel-track>a img{display:block;width:100%;height:auto;max-height:clamp(150px,21vw,290px);aspect-ratio:2.05;object-fit:cover}
${contact} .inrcy-site-contact-form{--site-surface:var(--print-light);--site-card-text:var(--print-light-ink);--site-bg:var(--print-paper);--site-text:var(--print-paper-ink);border:0;border-block-start:5px solid var(--print-pop)}
${contact} .inrcy-site-contact-links a{background:transparent;color:inherit;border-color:currentColor}
${field}[data-section=${feature}],${field}[data-section=cta],${field}[data-edition-surface=band]{--panel:var(--print-light);--panel-ink:var(--print-light-ink);background:var(--panel);color:var(--panel-ink);padding:clamp(20px,3.2vw,52px);border:0;border-radius:${shape}}
${field}[data-edition-surface=band]{--panel:var(--print-${accent});--panel-ink:var(--print-${accent}-ink)}
${field}[data-section=cta]{--panel:var(--print-${major});--panel-ink:var(--print-${major}-ink)}
${field}[data-edition-surface=band]:before{content:none}
${field} :is(.inrcy-article-grid,.inrcy-article-tail){--article-bg:var(--panel,var(--print-paper));--article-text:var(--panel-ink,var(--print-paper-ink))}
${field} .inrcy-article-copy h2{font-family:var(--site-font-body);font-weight:780;line-height:1.04}
${field} .inrcy-decision-link{border-inline-start:5px solid currentColor}
#inrcy-site-main :is(.inrcy-system-opening,.inrcy-cover):not([data-local-surface]) .inrcy-site-cta,${chapter} .inrcy-site-cta,${field}[data-section=cta] .inrcy-site-cta{padding:.75em 1.12em;background:var(--print-pop);color:var(--print-pop-ink);border:1px solid currentColor;border-radius:${six ? "0 .8em 0 0" : four ? "0" : "3em"};font-weight:720}
.isv2[data-page=faq] ${field}.inrcy-article-opening{background:var(--print-light);color:var(--print-light-ink);padding:clamp(18px,3.3vw,52px);border-block-start:8px solid var(--print-solid)}
.isv2[data-page=faq] ${field} .inrcy-question-index a{background:var(--print-dark);color:var(--print-dark-ink);border:0;padding:.65em 1em}
.isv2[data-page=faq] ${field} .inrcy-question-index a span:last-child{font-size:1.25em}
@media(max-width:740px){${contact}{padding:12px;gap:12px}${contact} h1{font-size:clamp(28px,7vw,46px)}}
`;
}
