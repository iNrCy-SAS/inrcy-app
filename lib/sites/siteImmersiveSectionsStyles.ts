/** Exclusive to the opt-in immersive edition. The static host stores a single CSS file per site. */
export const SITE_IMMERSIVE_SECTIONS_CSS = String.raw`
.inrcy-site-v2[data-cover-style=immersive] .inrcy-site-sections:has(.inrcy-edition-scene){gap:0}
.inrcy-edition-scene{--paper:var(--site-bg);--type:var(--site-text);position:relative;display:grid;grid-template-columns:repeat(12,minmax(0,1fr));align-items:center;gap:clamp(20px,3vw,48px);padding:clamp(40px,6.8vw,104px) clamp(18px,4vw,70px);background:var(--paper);color:var(--type)}
.inrcy-edition-scene[data-tone=ink]{--paper:color-mix(in srgb,#161921 91%,var(--site-accent));--type:white}
.inrcy-edition-scene[data-tone=tint]{--paper:var(--site-tint);--type:var(--site-tint-text)}
.inrcy-edition-scene[data-tone=brand]{--paper:var(--site-accent);--type:var(--site-button-text)}
.inrcy-edition-scene .inrcy-edition-copy{grid-column:span 5;min-width:0}
.inrcy-edition-copy h2{margin:0;max-width:23ch;font-size:clamp(32px,3.8vw,67px);line-height:1.04;letter-spacing:-.043em;text-wrap:balance;overflow-wrap:break-word}
.inrcy-edition-copy p{overflow-wrap:anywhere;max-width:57ch;margin:18px 0 0;font-size:clamp(16px,1.3vw,20px);line-height:1.56}
.inrcy-edition-plates{grid-column:span 7;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px;min-width:0}
.inrcy-edition-scene figure.inrcy-section-image{margin:0;min-width:0;position:relative;overflow:hidden;border-radius:0}
.inrcy-edition-scene figure img{display:block;width:100%;height:auto;max-height:58vh;object-fit:contain}
.inrcy-edition-plates figure:first-child:last-child,.inrcy-edition-plates figure:first-child:nth-last-child(odd){grid-column:1/-1}
.inrcy-edition-scene[data-scene=reverse] .inrcy-edition-plates{order:-1}
.inrcy-edition-scene[data-scene=gallery] .inrcy-edition-plates,.inrcy-edition-scene[data-scene=offers]>*{grid-column:1/-1}
.inrcy-edition-list,.inrcy-edition-offers{grid-column:1/-1;min-width:0;margin:0;padding:0;list-style:none}
.inrcy-edition-list{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(204px,100%),1fr));gap:16px 30px}
.inrcy-edition-list li{padding-top:12px;border-top:1px solid currentColor;font-size:clamp(16px,1.5vw,24px);line-height:1.4}
ol.inrcy-edition-list{list-style:decimal inside}
.inrcy-edition-copy:has(+.inrcy-edition-list),.inrcy-edition-copy:only-child{grid-column:1/-1}
.inrcy-edition-offers{display:grid;grid-template-columns:1.18fr 1fr 1fr;gap:clamp(12px,2vw,32px)}
.inrcy-edition-offers a{display:grid;gap:12px;color:inherit;text-decoration:none}
.inrcy-edition-offers figure{aspect-ratio:1.6;background:var(--site-surface)}
.inrcy-edition-offers figure img{width:100%;height:100%;object-fit:cover}
.inrcy-edition-offers strong{display:flex;justify-content:space-between;align-items:center;gap:8px;border-top:1px solid currentColor;padding-top:12px;font-size:clamp(22px,2.2vw,36px);line-height:1.12}
.inrcy-edition-offers a:hover strong{text-decoration:underline;text-underline-offset:.18em}
.inrcy-edition-offers svg{width:21px;flex:none}
.inrcy-edition-offers span{line-height:1.5}
.inrcy-edition-scene[data-scene=close] .inrcy-site-contact-links{grid-column:span 7}
.inrcy-edition-scene .inrcy-site-cta{border:1px solid currentColor;border-radius:0;background:transparent;color:inherit}
.inrcy-edition-scene a:focus-visible{outline:3px solid currentColor;outline-offset:3px}
@media(min-width:741px){.inrcy-edition-copy:only-child{display:grid;grid-template-columns:1.15fr 1fr;gap:12px 6%}.inrcy-edition-copy:only-child p{margin:0}.inrcy-edition-copy:only-child a{grid-column:2;justify-self:start}}
@media(max-width:740px){.inrcy-edition-scene,.inrcy-edition-offers{grid-template-columns:minmax(0,1fr)}.inrcy-edition-scene>*{grid-column:1/-1!important}.inrcy-edition-scene[data-scene=reverse] .inrcy-edition-plates{order:0}.inrcy-edition-offers{gap:28px}}
`;
