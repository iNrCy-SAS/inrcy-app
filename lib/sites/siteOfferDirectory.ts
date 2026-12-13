import type { SiteDesignSystem } from "./siteDesignSystems";

export function offerDirectoryView(system: SiteDesignSystem) {
  if (system.pages === 4) return null;
  if (system.id === "luxe-6" || system.id === "authentique-8") return "catalogue";
  if (system.id === "luxe-8" || system.id === "dynamique-8") return "mosaic";
  return "comparison";
}

export function offerDirectoryStyles(system: SiteDesignSystem): string {
  const view = offerDirectoryView(system);
  if (!view) return "";
  const list = `#inrcy-site-main ul[data-offer-view=${view}]:has(.inrcy-offer-card)`;
  const row = `
    display:grid;grid-template-columns:clamp(72px,17%,185px) minmax(0,1fr) auto;grid-template-areas:"photo name action" "photo detail action";
    gap:.4rem clamp(14px,2.4vw,36px);align-items:center;align-content:center;padding-block:.85rem;min-height:80px;text-align:start
  `;
  const rowParts = (parent: string) => `
    ${parent}>figure{grid-area:photo;max-height:105px;aspect-ratio:1.75;margin:0}
    ${parent}>h3{grid-area:name;align-self:end}
    ${parent}>.inrcy-offer-caption{grid-area:detail;align-self:start;max-width:62ch}
    ${parent}>.inrcy-offer-link{grid-area:action;align-self:center;gap:.65em;margin:0;padding:0;border:0}
    ${parent}:not(:has(figure)){grid-template-columns:minmax(0,1fr) auto;grid-template-areas:"name action" "detail action"}
  `;
  if (view === "catalogue") {
    const card = list + " a.inrcy-offer-card";
    return `
      ${list}{grid-template-columns:minmax(0,1fr);gap:0}
      ${card}{${row};border-block-start:1px solid var(--offer-rule)}${rowParts(card)}
      ${system.style === "authentique" ? card+">figure{border-radius:1.5rem .15rem .15rem .15rem}" : card+" strong{font-family:'iNrCy Site Editorial',Georgia,serif}"}
      @media(max-width:740px){${card}{grid-template-columns:76px minmax(0,1fr);grid-template-areas:"photo name" "photo detail" ". action";gap:.45rem .8rem}${card}>.inrcy-offer-link{justify-self:start;min-height:32px}${card}>figure{align-self:start;aspect-ratio:1}}
    `;
  }
  if (view === "mosaic") {
    const companion = list + ">li:nth-child(n+2)>.inrcy-offer-card";
    return `
      @media(min-width:741px){
        ${list}{grid-template-columns:minmax(0,1.08fr) minmax(0,1fr);gap:.9rem clamp(18px,3vw,54px)}
        ${list}>li:first-child{grid-row:span 2}
        ${list}>li:first-child figure{aspect-ratio:2.1}
        ${companion}{${row};grid-template-columns:minmax(72px,.58fr) minmax(0,1fr);grid-template-areas:"photo name" "photo detail" "photo action";gap:.5rem 1rem}
        ${rowParts(companion)}
        ${companion}>figure{aspect-ratio:1.05;max-height:155px}
        ${companion}>.inrcy-offer-link{justify-self:start}
      }
    `;
  }
  return system.style === "dynamique" ? `
    ${list} a.inrcy-offer-card{border-block-start:4px solid var(--offer-rule)}
    ${list} .inrcy-offer-link{align-self:start;gap:1em;border:1px solid currentColor;border-radius:4px;padding:.5em .8em;min-height:44px}
  ` : `
    ${list} a.inrcy-offer-card{border-block-start:1px dashed var(--offer-rule)}
    ${list} a.inrcy-offer-card figure{padding:.32rem;background:var(--site-surface);outline:1px solid var(--site-rule);outline-offset:-1px}
    ${list} a.inrcy-offer-card figure img{inset:.32rem;width:calc(100% - .64rem);height:calc(100% - .64rem)}
  `;
}
