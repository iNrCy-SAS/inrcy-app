import type { SiteGeneratedProject } from "./generationContracts";

type Identity = NonNullable<SiteGeneratedProject["designIdentity"]>;

// Keeping the fragments in source order preserves the complete historical stylesheet.
const rules: readonly (readonly [Identity | "shared", string])[] = [
  ["shared", String.raw`
`],
  ["luxury", String.raw`.inrcy-site-v2[data-design-identity="luxury"][data-spacing="airy"]{--site-gap:clamp(82px,10.5vw,160px)}
`],
  ["dynamic", String.raw`.inrcy-site-v2[data-design-identity="dynamic"][data-spacing="compact"]{--site-gap:clamp(46px,6.1vw,88px)}
`],
  ["authentic", String.raw`.inrcy-site-v2[data-design-identity="authentic"][data-spacing="balanced"]{--site-gap:clamp(58px,7.9vw,118px)}

`],
  ["luxury", String.raw`/* A fine-rule editorial spread, with negative space around each plate. */
.inrcy-site-v2[data-design-identity="luxury"][data-typography="serif-sans"] :is([data-page-opening] h1,.inrcy-project-section h2){font-family:var(--site-font-display);font-weight:400;line-height:1.04;letter-spacing:-.03em}
.inrcy-site-v2[data-design-identity="luxury"] [data-page-opening] .inrcy-site-kicker{font-size:10px;letter-spacing:.18em}
.inrcy-site-v2[data-design-identity="luxury"] [data-page-opening] h1:after{display:none}
.inrcy-site-v2[data-design-identity="luxury"] [data-page-opening] .inrcy-program-art figure{border-radius:0}
.inrcy-site-v2[data-design-identity="luxury"] [data-page-opening]>.inrcy-program-art{width:88%;justify-self:end}
.inrcy-site-v2[data-design-identity="luxury"] [data-page-opening] .inrcy-site-cta{padding:10px 0;border:0;border-bottom:1px solid currentColor;border-radius:0;background:transparent;color:inherit;gap:26px}
.inrcy-site-v2[data-design-identity="luxury"] .inrcy-project-section[data-color-block="tint"]:not([data-local-surface],[data-local-layout]):before{inset:-18px 0;border-radius:0;background:transparent;border-block:1px solid var(--site-rule)}
.inrcy-site-v2[data-design-identity="luxury"] .inrcy-project-section[data-color-block="tint"]:not([data-local-surface],[data-local-layout]){color:var(--site-text)}
.inrcy-site-v2[data-design-identity="luxury"] .inrcy-project-section:not([data-local-layout]) .inrcy-section-heading>p{max-width:51ch}
.inrcy-site-v2[data-design-identity="luxury"] [data-page-opening="field-guide"][data-has-image="true"]>.inrcy-site-intro-copy{justify-self:end;width:min(49%,590px);border-top:1px solid var(--site-rule)}
.inrcy-site-v2[data-design-identity="luxury"] .inrcy-site-intro[data-page-opening="magazine"]{grid-template-columns:minmax(0,.82fr) minmax(0,1.18fr);grid-template-areas:"heading art" "deck art";align-items:end;gap:24px 6%;padding-block:clamp(44px,6vw,92px)}
.inrcy-site-v2[data-design-identity="luxury"] [data-page-opening="magazine"] .inrcy-program-deck{align-self:start}
.inrcy-site-v2[data-design-identity="luxury"] [data-page-opening="magazine"] .inrcy-program-art figure{aspect-ratio:6/5}
.inrcy-site-v2[data-design-identity="luxury"] .inrcy-site-intro[data-page-opening="magazine"][data-has-image="false"]{grid-template-areas:"heading deck"}

`],
  ["dynamic", String.raw`/* Large geometric type, sharp picture edges and close transitions between sections. */
.inrcy-site-v2[data-design-identity="dynamic"][data-typography="architectural"] :is([data-page-opening] h1,.inrcy-project-section h2){font-family:var(--site-font-body);font-weight:650;line-height:1.01;letter-spacing:-.048em}
.inrcy-site-v2[data-design-identity="dynamic"] [data-page-opening] .inrcy-program-art figure{border-radius:0}
.inrcy-site-v2[data-design-identity="dynamic"] .inrcy-site-intro:is([data-page-opening="essential"],[data-page-opening="decision-guide"]){grid-template-columns:minmax(0,.85fr) minmax(0,1.15fr)}
.inrcy-site-v2[data-design-identity="dynamic"] :is([data-page-opening="essential"],[data-page-opening="decision-guide"])>.inrcy-program-art{order:-1;width:100%}
.inrcy-site-v2[data-design-identity="dynamic"] [data-page-opening="decision-guide"] .inrcy-program-art figure{aspect-ratio:5/4}
.inrcy-site-v2[data-design-identity="dynamic"] [data-page-opening="offer-collection"] .inrcy-program-art[data-paired="true"]{grid-template-columns:repeat(2,minmax(0,1fr));gap:4px;align-items:stretch}
.inrcy-site-v2[data-design-identity="dynamic"] [data-page-opening="offer-collection"] .inrcy-program-art[data-paired="true"] figure{height:clamp(190px,29vw,425px);aspect-ratio:auto}
.inrcy-site-v2[data-design-identity="dynamic"] [data-page-opening] .inrcy-site-cta{border-radius:3px}
.inrcy-site-v2[data-design-identity="dynamic"] .inrcy-project-section[data-color-block="accent"]:not([data-local-surface],[data-local-layout]):before{border-radius:0}
.inrcy-site-v2[data-design-identity="dynamic"] .inrcy-project-section[data-color-block="tint"]:not([data-local-surface],[data-local-layout]):before{border-radius:0;border-top:3px solid var(--site-accent)}

`],
  ["authentic", String.raw`/* A reading column with warm serif prose and softly cropped photographs. */
.inrcy-site-v2[data-design-identity="authentic"][data-typography="modern-sans"] :is([data-page-opening] h1,.inrcy-project-section h2){font-family:var(--site-font-body);font-weight:500;line-height:1.12;letter-spacing:-.025em}
.inrcy-site-v2[data-design-identity="authentic"][data-typography="modern-sans"]:not(:lang(th)):not(:lang(zh)) :is(.inrcy-site-lead,.inrcy-section-heading>p,.inrcy-section-copy>p){font-family:"iNrCy Site Editorial",Georgia,serif;font-size:clamp(18px,1.55vw,22px);line-height:1.55}
.inrcy-site-v2[data-design-identity="authentic"] [data-page-opening] h1:after{display:none}
.inrcy-site-v2[data-design-identity="authentic"] [data-page-opening] .inrcy-program-art figure{border-radius:clamp(14px,2.4vw,36px)}
.inrcy-site-v2[data-design-identity="authentic"] [data-page-opening]>.inrcy-program-art{width:94%;justify-self:start}
.inrcy-site-v2[data-design-identity="authentic"] .inrcy-program-deck{max-width:54ch}
.inrcy-site-v2[data-design-identity="authentic"] .inrcy-site-intro[data-page-opening="essential"]{grid-template-columns:minmax(0,.85fr) minmax(0,1.15fr)}
.inrcy-site-v2[data-design-identity="authentic"] .inrcy-site-intro[data-page-opening="field-guide"][data-has-image="true"]{grid-template-columns:minmax(0,1.12fr) minmax(0,.88fr);align-items:center;gap:5%;padding-block:32px}
.inrcy-site-v2[data-design-identity="authentic"] [data-page-opening="field-guide"][data-has-image="true"]>.inrcy-program-art{grid-area:1/1}
.inrcy-site-v2[data-design-identity="authentic"] [data-page-opening="field-guide"][data-has-image="true"]>.inrcy-site-intro-copy{grid-area:1/2;width:100%;margin:0;padding:0;align-self:center;background:transparent;color:inherit}
.inrcy-site-v2[data-design-identity="authentic"] [data-page-opening="field-guide"] .inrcy-program-art figure{aspect-ratio:1.2;min-height:0}
.inrcy-site-v2[data-design-identity="authentic"] .inrcy-site-intro[data-page-opening="magazine"]{grid-template-columns:minmax(0,1.15fr) minmax(0,.85fr);grid-template-areas:"art heading" "art deck";align-items:end;gap:16px 5%;padding-block:clamp(32px,4vw,64px)}
.inrcy-site-v2[data-design-identity="authentic"] [data-page-opening="magazine"] .inrcy-program-deck{align-self:start}
.inrcy-site-v2[data-design-identity="authentic"] [data-page-opening="magazine"] .inrcy-program-art figure{aspect-ratio:1.2}
.inrcy-site-v2[data-design-identity="authentic"] .inrcy-site-intro[data-page-opening="magazine"][data-has-image="false"]{grid-template-areas:"heading deck"}
.inrcy-site-v2[data-design-identity="authentic"] .inrcy-project-section[data-color-block="tint"]:not([data-local-surface],[data-local-layout]){padding:clamp(18px,3vw,42px)}
.inrcy-site-v2[data-design-identity="authentic"] .inrcy-project-section[data-color-block="tint"]:not([data-local-surface],[data-local-layout]):before{inset:0;border-radius:clamp(16px,2.5vw,35px)}
`],
  ["shared", String.raw`.inrcy-site-v2[data-design-identity] .inrcy-site-intro[data-page-opening][data-local-surface] .inrcy-site-intro-copy{color:var(--block-text)}
.inrcy-site-v2[data-design-identity]:is(:lang(th),:lang(zh)) [data-page-opening] h1{letter-spacing:normal;line-height:1.3}

@media(max-width:780px){
`],
  ["luxury", String.raw` .inrcy-site-v2[data-design-identity="luxury"][data-spacing="airy"]{--site-gap:78px}
`],
  ["dynamic", String.raw` .inrcy-site-v2[data-design-identity="dynamic"][data-spacing="compact"]{--site-gap:44px}
`],
  ["authentic", String.raw` .inrcy-site-v2[data-design-identity="authentic"][data-spacing="balanced"]{--site-gap:62px}
`],
  ["luxury", String.raw` .inrcy-site-v2[data-design-identity="luxury"] [data-page-opening]>.inrcy-program-art{width:82%;align-self:end}
 .inrcy-site-v2[data-design-identity="luxury"] [data-page-opening="field-guide"][data-has-image="true"]>.inrcy-site-intro-copy{width:90%;margin-top:-16px;align-self:start}
`],
  ["dynamic", String.raw` .inrcy-site-v2[data-design-identity="dynamic"] [data-page-opening="decision-guide"]>.inrcy-program-art{width:100%;order:0}
 .inrcy-site-v2[data-design-identity="dynamic"] [data-page-opening="decision-guide"] .inrcy-program-art figure{aspect-ratio:1.75}
 .inrcy-site-v2[data-design-identity="dynamic"] [data-page-opening="offer-collection"] .inrcy-program-art[data-paired="true"] figure{height:clamp(150px,43vw,235px)}
`],
  ["authentic", String.raw` .inrcy-site-v2[data-design-identity="authentic"] [data-page-opening]>.inrcy-program-art{width:94%;align-self:start}
 .inrcy-site-v2[data-design-identity="authentic"] .inrcy-site-intro[data-page-opening="field-guide"][data-has-image="true"]{gap:20px;padding:24px 0}
 .inrcy-site-v2[data-design-identity="authentic"] [data-page-opening="field-guide"][data-has-image="true"]>.inrcy-site-intro-copy{order:0}
 .inrcy-site-v2[data-design-identity="authentic"] [data-page-opening="field-guide"] .inrcy-program-art figure{aspect-ratio:1.5}
`],
  ["luxury", String.raw` .inrcy-site-v2[data-design-identity="luxury"] .inrcy-site-intro[data-page-opening="magazine"]{grid-template-columns:minmax(0,1fr);grid-template-areas:"heading" "art" "deck";gap:20px;padding-block:32px}
`],
  ["authentic", String.raw` .inrcy-site-v2[data-design-identity="authentic"] .inrcy-site-intro[data-page-opening="magazine"]{grid-template-columns:minmax(0,1fr);grid-template-areas:"heading" "art" "deck";gap:16px;padding-block:26px}
`],
  ["shared", String.raw` .inrcy-site-v2[data-design-identity]:is([data-design-identity="luxury"],[data-design-identity="authentic"]) .inrcy-site-intro[data-page-opening="magazine"][data-has-image="false"]{grid-template-areas:"heading" "deck"}
}
`],
];

export const SITE_DESIGN_IDENTITY_CSS = rules.map(([, css]) => css).join("");

export function siteDesignIdentityStylesFor(identity: Identity): string {
  return rules.filter(([scope]) => scope === "shared" || scope === identity).map(([, css]) => css).join("");
}
