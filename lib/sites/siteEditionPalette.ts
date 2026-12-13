import { generatedAccentText } from "./generatedProject";
import type { SiteGeneratedProject } from "./generationContracts";
import type { SiteDesignSystem } from "./siteDesignSystems";

export function siteColourLuminance(hex: string) {
  const [r,g,b] = [1,3,5].map(i=>Number.parseInt(hex.slice(i,i+2),16)/255)
    .map(v=>v<=.04045 ? v/12.92 : ((v+.055)/1.055)**2.4);
  return .2126*r + .7152*g + .0722*b;
}

export function readableSiteInk(background: string, candidate: string): string {
  const a = siteColourLuminance(background), b = siteColourLuminance(candidate);
  return (Math.max(a,b)+.05)/(Math.min(a,b)+.05)>=4.5 ? candidate : generatedAccentText(background);
}

export function mixSiteColours(a: string, b: string, weight: number) {
  return "#" + [1,3,5].map(i=>Math.round(Number.parseInt(a.slice(i,i+2),16)*(1-weight)
    + Number.parseInt(b.slice(i,i+2),16)*weight).toString(16).padStart(2,"0")).join("");
}

export function siteEditionPalette(p: SiteGeneratedProject["palette"], style: SiteDesignSystem["style"]) {
  const darkest = siteColourLuminance(p.text)<siteColourLuminance(p.background) ? p.text : p.background;
  const ink = generatedAccentText(darkest)==="#ffffff" ? darkest : mixSiteColours("#171717",p.accent,.06);
  const wash = mixSiteColours(p.background,p.accent,style==="luxe" ? .055 : .09);
  const band = style==="dynamique" ? ink : wash;
  const bandText = readableSiteInk(band,style==="dynamique" ? p.background : p.text);
  const texture = mixSiteColours(band,bandText,.07);
  return {
    ink, reversed:readableSiteInk(ink,p.background), wash, band,
    bandText, bandTexture:readableSiteInk(texture,bandText) === bandText ? texture : band,
    marks:[p.accent,mixSiteColours(p.accent,p.background,.37),ink],
  };
}

// Keep native editing sections and fragment targets while letting their prose
// sit on the page itself. Only the middle accent gets a background of its own.
export function siteEditionPaletteStyles(style: SiteDesignSystem["style"]): string {
  const flow = "#inrcy-site-main [data-edition-surface=flow]";
  const band = "#inrcy-site-main [data-edition-surface=band]";
  const silhouette = {
    luxe:"border-block:1px solid color-mix(in srgb,var(--edition-ink) 25%,var(--edition-band))",
    dynamique:"clip-path:polygon(0 0,100% 1.1rem,100% 100%,0 calc(100% - 1.1rem))",
    authentique:"border-radius:11% 0 12% 0 / 2.4rem 0 2.4rem 0",
  }[style];
  return `
${flow},${band}{position:relative;isolation:isolate;border:0;border-radius:0;box-shadow:none;background:none}
${flow}{padding-inline:0;color:var(--site-text)}
${flow}:before,${flow}:after,${band}:after{content:none}
${band}{color:var(--edition-band-text);padding-block:clamp(34px,4vw,70px)}
${band}:before{content:"";position:absolute;inset:0;z-index:-1;pointer-events:none;background:var(--edition-band);${silhouette}}
#inrcy-site-main>.inrcy-site-sections>[data-edition-surface=band]:before{inset-inline:calc(0px - var(--site-edge))}
${flow} .inrcy-site-answer{border:0;background:none;color:inherit;padding-inline:0}
@container site-article (max-width:660px){.inrcy-article-grid[data-frame=portrait] .inrcy-article-art{max-inline-size:17.6rem;margin-inline:auto}}
#inrcy-site-main .inrcy-contact-opening{padding-inline:0;background:none;color:var(--site-text)}
#inrcy-site-main .inrcy-offer-card:focus-visible{outline:2px solid currentColor;outline-offset:3px}
${style==="dynamique" ? ".isv2[data-design-system] :is(header,footer)[data-system-shell]{--ink:var(--edition-ink);--paper:var(--edition-reversed)}#inrcy-site-main>.inrcy-cover:not([data-local-surface]){--block-bg:var(--edition-ink);--block-text:var(--edition-reversed)}" : ""}
`;
}
