import type { SiteDesignSystem } from "./siteDesignSystems";

// The marks are decorative ink on the page. Section IDs, editable contents and
// the professional's locally chosen backgrounds remain in their original DOM.
const opening = ".inrcy-system-opening:not([data-local-surface])";
const chapter = ".inrcy-site-sections>[data-edition-surface=flow]";
const band = ".inrcy-site-sections [data-edition-surface=band]";
const interior = ".inrcy-chapter-opening";
const contact = ".inrcy-contact-opening";

const clay = `
  &>${opening}{
    background:var(--print-solid);color:var(--print-solid-ink);padding:clamp(22px,3.8vw,64px);
    border-radius:.3rem clamp(36px,7vw,125px) .3rem .3rem;isolation:isolate;
    & a.inrcy-site-cta{background:var(--site-accent);color:var(--site-button-text)}
    &::before{content:"";position:absolute;inset:auto 0 0;height:12px;z-index:-1;background:radial-gradient(ellipse at 50% 100%,var(--print-paper) 49%,transparent 55%) center bottom / 30px 11px repeat-x}
    & .inrcy-system-heading h1{font-style:italic;max-width:14ch;line-height:.98}
    & .inrcy-system-plates{position:relative;padding:.45rem 0 1.15rem;isolation:isolate;border:0}
    & .inrcy-system-plates::before{content:"";position:absolute;z-index:-1;inset:10% 3% 0 -1.4%;background:var(--print-pop);border-radius:4rem .3rem 18% 0 / 3rem .3rem 2rem 0;transform:rotate(-1deg)}
    & .inrcy-system-plates::after{content:"";position:absolute;inset:auto 2.4% 2% auto;width:clamp(42px,8vw,104px);aspect-ratio:1.28;border:5px solid var(--print-paper);border-radius:58% 42% 51% 49%;pointer-events:none;transform:rotate(-21deg);background:repeating-radial-gradient(ellipse at 31% 70%,var(--print-dark) 0 2px,var(--print-pop) 3px 7px)}
    & .inrcy-system-plates figure{border-radius:clamp(35px,8vw,130px) .3rem clamp(20px,4vw,70px) .3rem}
  }
  & ${band}{padding:clamp(24px,3.3vw,54px);color:var(--print-solid-ink);
    &::before{inset:0;background:var(--print-solid);border-radius:clamp(38px,7vw,120px) .4rem clamp(30px,5vw,85px) .4rem}
  }
  & ${chapter}:nth-child(3n+1){padding:clamp(22px,3vw,52px);background:var(--print-light);color:var(--print-light-ink);border-radius:.3rem 3.5rem .3rem .3rem}
  & ${interior},& ${contact}{background:var(--print-pop);color:var(--print-pop-ink);padding:clamp(18px,3.2vw,58px);border:0;border-radius:clamp(22px,3vw,52px) .3rem .3rem .3rem}
  & ${interior} .inrcy-visual-index{color:inherit;border-color:currentColor}
  & ${contact} .inrcy-contact-heading{border-top:0}
  & ${contact} .inrcy-contact-heading h1{font-style:italic}
  & .inrcy-site-sections [data-edition-surface] .inrcy-reading-list[data-compact]>li{border-radius:1.75em 1.4em 1.7em 1.2em / 1.1em 1.3em 1.2em 1.4em;padding:.45em 1.15em;background:var(--print-pop);color:var(--print-pop-ink);border:1px solid currentColor}
  @media(min-width:741px){
    &>${opening}[data-has-image=true]{grid-template-columns:minmax(0,.82fr) minmax(0,1.18fr);grid-template-areas:"head art" "text art";row-gap:1.35rem}
    &>${opening} .inrcy-system-text{align-self:start;max-width:43ch}
    &>${opening} .inrcy-system-plates figure{aspect-ratio:1.3}
  }
`;

const notebook = `
  &>${opening},& ${contact}{
    background:var(--print-dark);color:var(--print-dark-ink);border:0;isolation:isolate;position:relative;
    padding:clamp(22px,3.5vw,56px) clamp(20px,3.5vw,58px) clamp(22px,3.5vw,56px) clamp(30px,5.2vw,84px);
    &::before{content:"";position:absolute;inset:0 auto 0 0;width:clamp(15px,2.1vw,30px);pointer-events:none;border-inline-end:1px dashed var(--print-pop);background:radial-gradient(ellipse,var(--print-paper) 0 26%,transparent 30%) center 0 / 15px 25px repeat-y}
  }
  &>${opening}{
    & .inrcy-system-heading h1{max-width:12ch;line-height:.96;font-style:italic}
    & .inrcy-system-text{border-inline-start:2px solid var(--print-pop);padding-inline-start:1rem}
    & .inrcy-system-plates{position:relative;align-self:center;gap:8px;outline:0;background:var(--print-light);padding:clamp(8px,1vw,15px) clamp(8px,1vw,15px) clamp(19px,2.6vw,42px);box-shadow:5px 5px 0 var(--print-solid)}
    & .inrcy-system-plates::before,& .inrcy-system-plates::after{content:"";position:absolute;z-index:1;pointer-events:none;inset-block-start:-.4rem;width:clamp(35px,6.6vw,94px);height:clamp(13px,1.7vw,24px);background:repeating-linear-gradient(90deg,transparent 0 4px,color-mix(in srgb,var(--print-pop-ink) 14%,transparent) 4px 5px),var(--print-pop)}
    & .inrcy-system-plates::before{inset-inline-start:5%;transform:rotate(-10deg)}
    & .inrcy-system-plates::after{inset-inline-end:8%;transform:rotate(6deg)}
    & .inrcy-opening-index{border:0;gap:.45rem;background:transparent}
    & .inrcy-opening-index a{padding:.35rem .7rem;border:0;background:var(--print-pop);color:var(--print-pop-ink);border-radius:2px 6px 2px 2px}
  }
  & ${interior}{background:var(--print-solid);color:var(--print-solid-ink);padding:clamp(18px,3vw,46px);border:0;border-inline-start:8px solid var(--print-pop)}
  & ${chapter}:nth-child(3n+2){background:var(--print-light);color:var(--print-light-ink);padding:clamp(20px,2.8vw,44px);border-inline-start:5px solid var(--print-solid)}
  & ${band}{color:var(--print-dark-ink);padding:clamp(24px,3vw,48px);
    &::before{inset:0;background:var(--print-dark);border-radius:0}
    &::after{content:"";position:absolute;inset:auto 0 0;z-index:-1;height:9px;background:linear-gradient(135deg,transparent 49%,var(--print-paper) 52%) center/16px 9px repeat-x}
  }
  & .inrcy-site-sections [data-edition-surface] .inrcy-reading-list dt{border-inline-start:3px solid var(--print-pop);padding-inline-start:.55em}
  & ${contact} .inrcy-contact-heading{border:0;border-block-start:3px double currentColor}
  & ${contact} .inrcy-site-contact-form{border-radius:.15rem;box-shadow:4px 4px 0 var(--print-pop)}
  @media(min-width:741px){
    &>${opening} .inrcy-system-plates{transform:rotate(-1.3deg);margin:1% 1.8%}
    &>${opening} .inrcy-system-plates figure:only-child{aspect-ratio:1.65}
  }
`;

const screenprint = `
  &>${opening}{padding:clamp(14px,2vw,34px);background:var(--print-solid);color:var(--print-solid-ink);gap:0;isolation:isolate}
  &>${opening} .inrcy-system-plates{position:relative;border:0}
  &>${opening} .inrcy-system-plates figure{border-radius:0 clamp(42px,8vw,130px) 0 0}
  &>${opening} .inrcy-system-plates::after{content:"";position:absolute;inset:4% 1% auto auto;width:clamp(42px,8vw,114px);aspect-ratio:1;pointer-events:none;background:var(--print-pop);mask:repeating-linear-gradient(125deg,#000 0 5px,transparent 5px 9px);border-radius:50%}
  &>${opening} .inrcy-system-heading{background:var(--print-pop);color:var(--print-pop-ink);border:0;border-radius:0;padding:clamp(14px,2.2vw,36px)}
  &>${opening} .inrcy-system-heading h1{max-width:14ch;font-weight:650;line-height:.94}
  &>${opening} .inrcy-system-text{background:var(--print-solid);color:var(--print-solid-ink);border:0;padding:clamp(16px,2vw,32px) 0 0}
  & ${interior}{padding:clamp(18px,3vw,46px);background:var(--print-light);color:var(--print-light-ink);border-block:0;border-inline-start:clamp(6px,.8vw,14px) solid var(--print-solid)}
  & ${chapter}:nth-child(3n+1){background:var(--print-pop);color:var(--print-pop-ink);padding:clamp(21px,3vw,48px);border-radius:.2rem clamp(36px,6vw,100px) .2rem .2rem}
  & ${band}{padding:clamp(23px,3vw,48px);color:var(--print-dark-ink);
    &::before{inset:0;border-radius:0;background:var(--print-dark)}
    &::after{content:"";position:absolute;inset:0 0 auto auto;width:clamp(42px,10vw,130px);height:9px;background:repeating-linear-gradient(120deg,var(--print-pop) 0 4px,transparent 4px 7px);pointer-events:none}
  }
  & ${contact}{background:var(--print-solid);color:var(--print-solid-ink);padding:clamp(18px,3vw,46px);border-radius:0}
  & ${contact} .inrcy-contact-heading{background:var(--print-pop);color:var(--print-pop-ink);border:0;padding:clamp(15px,2vw,34px);border-radius:.1rem 2.4rem .1rem .1rem}
  & ${contact} .inrcy-site-contact-form{border-radius:0;border-block-start:6px solid var(--print-pop)}
  & .inrcy-site-sections [data-edition-surface] .inrcy-reading-list[data-compact]>li{background:var(--print-solid);color:var(--print-solid-ink);border:0;border-radius:0 .9rem 0 0}
  @media(min-width:741px){
    &>${opening}[data-has-image=true] .inrcy-system-heading{max-width:min(100%,36rem);margin-block-end:clamp(6px,1vw,15px);border-radius:0 clamp(24px,3.5vw,54px) 0 0}
    &>${opening}[data-has-image=true] .inrcy-system-plates figure{max-height:49vh;aspect-ratio:2.55}
  }
`;

export function authentiqueColourPrint(system: SiteDesignSystem): string {
  if (system.style !== "authentique") return "";
  const design = system.pages === 4 ? clay : system.pages === 6 ? notebook : screenprint;
  return `.isv2[data-design-system="${system.id}"] #inrcy-site-main{
    &>${opening} :is(.inrcy-site-kicker,.inrcy-site-lead){color:inherit}
    &>${opening} .inrcy-site-cta{background:var(--print-pop);color:var(--print-pop-ink);border:1px solid currentColor}
    & ${contact}{--site-surface:var(--print-light);--site-card-text:var(--print-light-ink);--site-bg:var(--print-paper);--site-text:var(--print-paper-ink);--site-accent:var(--print-solid);--site-button-text:var(--print-solid-ink)}
    & ${contact} .inrcy-contact-heading .inrcy-site-kicker{color:inherit}
    & [data-edition-surface] a.inrcy-site-cta,& ${interior} a.inrcy-site-cta{background:var(--print-dark);color:var(--print-dark-ink);border:1px solid currentColor}
    & [data-edition-surface=band] a.inrcy-site-cta{background:var(--print-pop);color:var(--print-pop-ink)}
    & [data-edition-surface] .inrcy-method{--article-bg:var(--print-light);--article-text:var(--print-light-ink)}
    ${design}
  }`;
}
