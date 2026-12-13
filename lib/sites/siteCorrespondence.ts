import type { SiteDesignSystem } from "./siteDesignSystems";

// Pure line art. No external font, image request or business information.
const engravings = {
  luxe: `<path d="M66 144V84a80 80 0 0 1 160 0v60M73 144V84a73 73 0 0 1 146 0v60M80 144V84a66 66 0 0 1 132 0v60M87 144V84a59 59 0 0 1 118 0v60M2 144h286M10 150h270"/>
    <path d="M35 116h59m-80 8h80m-72 8h72m105-16h77m-77 8h60m-60 8h86M106 94V65h80v29" />
    <path d="M94 144V86l52-34 52 34v58Zm0-58 52 35 52-35m-104 58 42-30m62 30-42-30M126 84h40m-33 7h26" fill="var(--post-paper)" stroke-width="1.8"/>
    <circle cx="146" cy="117" r="8" fill="currentColor"/>`,
  dynamique: `<path d="M12 114q59-49 90-18c23 24-20 50-32 25C55 92 126 80 151 81M7 84l46-25m-1 75 13 9m47-108 50-11m30 104 33-19" stroke-width="3" stroke-dasharray="7 6"/>
    <path d="m105 62 174-52-66 132-51-48-26 26 6-42Z" stroke-width="4" stroke-linejoin="round"/>
    <path d="m142 78 137-68-117 84-26 26Z" fill="currentColor"/><path d="M246 105h31m-16-15v31M33 35h36M51 17v36" stroke-width="3"/>`,
  authentique: `<g transform="rotate(-7 145 80)" stroke-width="1.7"><path d="M55 27h178v106H55Zm89 17v71M160 82h54m-54 12h54m-54 12h43M190 39h28v29h-28Z"/>
    <path d="M80 116q45-28 29-78m-7 54q-23-8-27-36 29 10 27 36Zm8-20q21-10 18-31-15 9-18 31Zm-19 35q27 3 39-23-26 4-39 23Z" fill="currentColor"/></g>
    <circle cx="216" cy="47" r="25"/><circle cx="216" cy="47" r="21"/>
    <path d="M221 38c25-14 40 14 67 0m-67 9c25-14 40 14 67 0m-67 9c25-14 40 14 67 0M3 119l31-5m-18 16 21-4M7 95l26 7"/>`,
};

export function correspondenceArt(style: SiteDesignSystem["style"]): string {
  return `<svg class="inrcy-postmark" aria-hidden="true" focusable="false" viewBox="0 0 292 156" fill="none" stroke="currentColor" stroke-linecap="round">${engravings[style]}</svg>`;
}

export const correspondenceStyles = `
#inrcy-site-main>.inrcy-contact-opening{
  --post-paper:transparent;
  &>.inrcy-site-contact-form{padding:clamp(20px,3vw,48px)!important}
  & .inrcy-site-cta{margin:0}
  & button[disabled]+p{font-size:.875rem;line-height:1.45;margin:.8rem 0 0}
}
.inrcy-postmark{display:none}
@media(min-width:741px){
  #inrcy-site-main>.inrcy-contact-opening{grid-template-rows:auto auto 1fr;grid-template-areas:"heading form" "channels form" "art form"}
  .inrcy-postmark{display:block;grid-area:art;align-self:end;width:min(78%,21rem);justify-self:center;opacity:.86}
}
.inrcy-question-index ul{counter-reset:topic}
.inrcy-question-index li{counter-increment:topic}
.inrcy-question-index li a{font-size:clamp(.95rem,1.15vw,1.15rem);text-wrap:pretty}
.inrcy-question-index li a::before{content:counter(topic,decimal-leading-zero);font:500 .84em/1.2 var(--site-font-body);font-variant-numeric:tabular-nums;opacity:.85}
.inrcy-question-index li a span:first-child{flex:1}
@media(min-width:960px){
  #inrcy-site-main .inrcy-article-opening:has(>.inrcy-question-index){display:grid;grid-template-columns:minmax(0, .8fr) minmax(0, 1.2fr);column-gap:5%;align-items:start}
  .inrcy-article-opening>.inrcy-question-index{margin-top:0}
  .inrcy-article-opening>.inrcy-question-index ul{grid-template-columns:minmax(0,1fr)}
  .inrcy-article-opening:has(>.inrcy-question-index)>.inrcy-site-answer{grid-column:1/-1}
}`;
