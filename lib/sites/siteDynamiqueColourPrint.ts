import type { SiteDesignSystem } from "./siteDesignSystems";

// Keep the type on an opaque ink/paper pair. The cuts are applied to the
// artwork or to an empty margin so a longer translation can still reflow.
const opening = "#inrcy-site-main>.inrcy-system-opening:not([data-local-surface])";
const cover = "#inrcy-site-main>.inrcy-cover:not([data-local-surface])";
const field = "#inrcy-site-main .inrcy-article[data-edition-surface]";

const affiche = `
${opening}{margin-inline:calc(0px - var(--site-edge));padding:clamp(22px,3vw,54px) var(--site-edge) 0;background:var(--print-solid);color:var(--print-solid-ink);border:0;gap:clamp(16px,2.1vw,30px) 5%}
${opening} .inrcy-system-heading{isolation:isolate;padding:0 20% 0 0}
${opening} .inrcy-cover-mark{position:absolute;inset:50% 1% auto auto;width:16%;transform:translateY(-42%);color:var(--print-pop)}
${opening} .inrcy-system-heading h1{max-width:none;color:inherit;font:850 clamp(45px,9.7vw,185px)/.91 var(--site-font-body);letter-spacing:-.071em;text-transform:uppercase}
${opening} .inrcy-system-text{align-self:center;max-width:40ch}
${opening} .inrcy-system-plates{align-self:stretch}
${opening} .inrcy-system-plates figure{aspect-ratio:2.28;clip-path:polygon(0 0,100% 0,100% 76%,89% 100%,0 100%)}
${opening} .inrcy-opening-index{margin-inline:calc(0px - var(--site-edge));padding:.75rem var(--site-edge);gap:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,16rem),1fr));counter-reset:stop;background:var(--print-pop);color:var(--print-pop-ink)}
${opening} .inrcy-opening-index a{min-width:0;border:0;border-radius:0;padding:.6rem 1.25rem .6rem 0;counter-increment:stop}
${opening} .inrcy-opening-index a:before{content:counter(stop,decimal-leading-zero);font:800 clamp(18px,2.3vw,38px)/1 var(--site-font-body);letter-spacing:-.06em}
${opening} .inrcy-opening-index span{flex:1}
${opening} .inrcy-opening-index b{font-size:1.55em}
@media(min-width:741px){${opening}[data-has-image=true]{grid-template-columns:minmax(0,1.42fr) minmax(0,.68fr);grid-template-areas:"head head" "art text"}}
@media(max-width:740px){${opening} .inrcy-system-plates figure{aspect-ratio:1.75}${opening} .inrcy-opening-index{grid-template-columns:minmax(0,1fr)}${opening} .inrcy-opening-index a+a{border-top:1px solid currentColor}}
@media(prefers-reduced-motion:no-preference) and (hover:hover){${opening} .inrcy-cover-mark{transition:translate .3s ease}${opening}:has(.inrcy-site-cta:hover) .inrcy-cover-mark{translate:5%}}
`;

const trajectoire = `
${opening}{isolation:isolate;margin-inline:calc(0px - var(--site-edge));padding:clamp(26px,4vw,70px) clamp(22px,4.6vw,82px);gap:1.45rem 6%;background:var(--print-solid);color:var(--print-solid-ink)}
${opening} .inrcy-system-heading{padding:0}
${opening} .inrcy-site-kicker:before{width:3.3em;height:.78em;transform:skewX(-32deg);background:repeating-linear-gradient(90deg,currentColor 0 .45em,transparent .46em .83em)}
${opening} .inrcy-system-heading h1{font:800 italic clamp(48px,7.6vw,140px)/.95 var(--site-font-body);letter-spacing:-.058em;max-width:11ch;color:inherit;text-decoration:none}
${opening} .inrcy-system-text{max-width:41ch;border:0}
${opening} .inrcy-system-plates{position:relative;align-self:stretch;align-content:center;isolation:isolate;padding:.58rem;background:var(--print-pop);clip-path:polygon(15% 0,100% 0,100% 74%,80% 100%,0 100%,0 19%)}
${opening} .inrcy-system-plates figure{aspect-ratio:1.36;max-height:68vh;clip-path:polygon(15% 0,100% 0,100% 74%,80% 100%,0 100%,0 19%)}
${opening} .inrcy-system-plates:after{content:"";position:absolute;right:0;bottom:0;width:30%;height:34%;pointer-events:none;background:repeating-linear-gradient(-44deg,var(--print-pop-ink) 0 2px,transparent 2px 9px);clip-path:polygon(100% 0,100% 100%,0 100%)}
@media(min-width:741px){
  ${opening}[data-has-image=true]{grid-template-columns:minmax(0,.83fr) minmax(0,1.17fr);grid-template-areas:"head art" "text art"}
  ${opening}[data-has-image=true]:before{content:"";position:absolute;pointer-events:none;z-index:-1;inset:0 0 0 34%;background:linear-gradient(112deg,transparent 28%,var(--print-pop) 28% 28.5%,transparent 28.5% 30%,var(--print-dark) 30% 31%,transparent 31% 32%,var(--print-dark) 32%);clip-path:polygon(27% 0,100% 0,100% 100%,9% 100%)}
}
@media(max-width:740px){
  ${opening}[data-has-image=true]{grid-template-areas:"head" "art" "text"}
  ${opening} .inrcy-system-heading h1{font-size:clamp(42px,11vw,70px)}
  ${opening} .inrcy-system-plates figure{aspect-ratio:1.76}
  ${opening} .inrcy-system-plates{padding:.32rem}
}
`;

const panorama = `
${cover}{--block-bg:var(--print-dark);--block-text:var(--print-dark-ink);margin-inline:calc(0px - var(--site-edge));background:var(--print-dark);color:var(--print-dark-ink);border:0}
${cover} .inrcy-cover-copy{padding:0;width:100%;min-width:0;align-self:center;container-type:inline-size}
${cover} .inrcy-cover-copy h1{font:850 clamp(34px,13.4cqi,111px)/.95 var(--site-font-body);letter-spacing:-.058em;text-transform:uppercase;max-width:none;color:inherit}
${cover} .inrcy-site-kicker{display:inline-flex;align-items:center;width:fit-content;margin-block:0 1.25rem;background:none;color:inherit}
${cover} .inrcy-site-kicker:before{display:block;flex-shrink:0;width:.85rem;height:.85rem;border-radius:50%;background:var(--print-pop);box-shadow:0 0 0 4px var(--print-dark),0 0 0 5px var(--print-pop)}
${cover} .inrcy-cover-art{position:relative;isolation:isolate;inset:auto;margin:0;width:100%;min-width:0;max-width:100%;overflow:hidden;background:var(--print-pop);align-self:stretch}
${cover} .inrcy-cover-art img{position:absolute;inset:0;object-fit:cover;object-position:center;mask-image:none}
${cover} .inrcy-cover-art:after{inset:auto 0 0;height:clamp(8px,.72vw,12px)}
${cover} .inrcy-cover-art figcaption{bottom:1.35rem}
@media(min-width:781px){
  ${cover}[data-has-image=false]{padding:0;min-height:0}
  ${cover}[data-has-image=false] .inrcy-cover-copy{max-width:76rem;margin-inline:auto;padding-inline:var(--site-edge)}
  ${cover}[data-has-image=true]{display:grid;grid-template-columns:minmax(0,.81fr) minmax(0,1.19fr);gap:0;padding:0;min-height:clamp(440px,42vw,730px)}
  ${cover} .inrcy-cover-copy{padding:clamp(35px,5.3vw,98px) 1vw clamp(35px,5.3vw,98px) clamp(24px,3.8vw,72px)}
  ${cover} .inrcy-cover-art{border-radius:43% 0 0 0 / 60% 0 0 0}
  ${cover}:has(.inrcy-opening-tail) .inrcy-cover-art{align-self:center;max-height:70vh;aspect-ratio:1.4}
  ${cover} .inrcy-opening-tail{margin:0;padding:0 3.8vw 2rem}
}
@media(max-width:780px){
  ${cover}{gap:1.25rem;padding:1.9rem 0 0}
  ${cover} .inrcy-cover-copy{padding-inline:var(--site-edge)}
  ${cover} .inrcy-cover-art{width:100%;aspect-ratio:1.85;min-height:0;border-radius:22% 0 0 0 / 40% 0 0 0}
}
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
