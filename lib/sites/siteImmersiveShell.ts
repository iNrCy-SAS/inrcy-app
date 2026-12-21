import type { SiteGeneratedPageId } from "./generationContracts";
import type { SiteDesignSystem } from "./siteDesignSystems";
import { staticSiteEscape as escape } from "./siteStaticRendererV1";

type Link = { id: SiteGeneratedPageId; url: string; label: string };
const arrow = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none"><path d="M5 19 19 5M5 5h14v14" stroke="currentColor" stroke-width="1.7"/></svg>';

/** URLs and images are the same validated, account-owned inputs used by the static renderer. */
export function immersiveSiteShell(input: {
  links: Link[]; current: SiteGeneratedPageId; brand: string; headerBrand: string; footerBrand: string;
  menuLabel: string; navigationLabel: string; backToTop: string; logoShape: string;
  headerStyle: string; footerStyle: string; logoSurface?: string; contacts: string; social?: string; legal: string;
  system: SiteDesignSystem | null; offerLabel: string; headerLayout: "minimal" | "framed" | "split";
}) {
  const { links, current } = input;
  const home = links.find(page => page.id === "home")!, contact = links.find(page => page.id === "contact")!;
  const sections = links.filter(page => page.id !== "home" && page.id !== "contact");
  const active = (id: SiteGeneratedPageId) => id === current ? ' aria-current="page"' : "";
  const pageLink = (page: Link, cta = false) => `<a href="${escape(page.url)}" data-site-page="${page.id}"${active(page.id)}${cta ? ' class="inrcy-mast-action"' : ""}>${escape(page.label)}${cta ? arrow : ""}</a>`;
  const menu = sections.map(page => `<li>${pageLink(page)}</li>`).join("");
  const navLabel = escape(input.navigationLabel);
  const nav = (expanded: boolean) => `<nav class="inrcy-mast-${expanded ? "panel" : "links"}" aria-label="${navLabel}"><ul>${menu}</ul></nav>`;
  const nameLength = Array.from(input.brand).length;
  const compact = nameLength > 30 || sections.reduce((sum,page) => sum + Array.from(page.label).length,0) > 85;
  const logoStyle = input.logoSurface ? ` style="--site-logo-surface:${escape(input.logoSurface)}"` : "";
  const brandLink = (footer: boolean) => `<a href="${escape(home.url)}" data-site-page="home"${active("home")} class="inrcy-${footer ? "end" : "mast"}-brand" data-name-length="${nameLength > 28 ? "long" : nameLength > 14 ? "medium" : "short"}"${input.logoShape}${logoStyle}>${footer ? input.footerBrand : input.headerBrand}</a>`;
  if(input.system){
    const system=input.system;
    const group=(pages:Link[],name:string)=>pages.length?`<ul aria-label="${escape(name)}">${pages.map(p=>`<li>${pageLink(p)}</li>`).join("")}</ul>`:"";
    const offers=sections.filter(p=>["services","service2","service3"].includes(p.id)),other=sections.filter(p=>!offers.includes(p));
    const list=(which:"all"|"offers"|"other"|"grouped")=>which==="grouped"?group(offers,input.offerLabel)+group(other,input.navigationLabel)
      :which==="offers"?group(offers,input.offerLabel):which==="other"?group(other,input.navigationLabel):`<ul>${menu}</ul>`;
    const desk=(which:Parameters<typeof list>[0])=>`<nav class="inrcy-mast-links mast-${which}" aria-label="${navLabel}">${list(which)}</nav>`;
    const signature=brandLink(false),action=pageLink(contact,true);
    const disclosure=`<details class="inrcy-mast-menu" data-site-menu><summary>${escape(input.menuLabel)}<i aria-hidden="true"></i></summary>${nav(true)}</details>`;
    const headers: Record<SiteDesignSystem["header"],()=>string>={
      signature:()=>desk("all")+signature+disclosure+action,
      galerie:()=>`<div class="inrcy-mast-cap">${signature}${action}</div>${desk("grouped")}${disclosure}`,
      manchette:()=>desk("other")+signature+disclosure+action+desk("offers"),
      barre:()=>signature+desk("all")+disclosure+action,
      rail:()=>signature+desk("offers")+disclosure+action+desk("other"),
      panoramique:()=>signature+desk("grouped")+disclosure+action,
      enseigne:()=>signature+`<div class="inrcy-mast-cap">${desk("all")}${disclosure}${action}</div>`,
      carnet:()=>desk("other")+signature+disclosure+action+desk("offers"),
      maison:()=>signature+desk("offers")+disclosure+action+desk("other"),
    };
    const custom=input.headerLayout==="minimal" ? null : input.headerLayout;
    const masthead=custom ? signature+desk("all")+disclosure+action : headers[system.header]();
    const header=`<header class="inrcy-site-header" data-system-shell="${system.header}"${custom ? ` data-header-override="${custom}"` : ""} data-nav-mode="${compact?"menu":"full"}" id="inrcy-site-header" tabindex="-1"${input.headerStyle}>${masthead}</header>`;
    const mark=`<div class="inrcy-end-signature">${brandLink(true)}</div>`,contactDetails=`<div class="inrcy-end-contact">${pageLink(contact)}${input.contacts}</div>`;
    const index=(which:Parameters<typeof list>[0])=>`<nav class="inrcy-end-links end-${which}" aria-label="${navLabel}">${list(which)}</nav>`;
    const utility=`<div class="inrcy-end-utility">${input.legal}<a href="#inrcy-site-header">${escape(input.backToTop)}<span aria-hidden="true"> ↑</span></a></div>`;
    const footers:Record<SiteDesignSystem["footer"],()=>string>={
      carte:()=>mark+contactDetails+index("all"), colophon:()=>mark+index("grouped")+contactDetails,
      sommaire:()=>index("offers")+mark+contactDetails+index("other"), signal:()=>contactDetails+mark+index("all"),
      relais:()=>index("offers")+mark+index("other")+contactDetails, index:()=>mark+contactDetails+index("grouped"),
      adresse:()=>`<div class="inrcy-end-address">${mark}${contactDetails}</div>${index("all")}`,
      correspondance:()=>mark+contactDetails+index("offers")+index("other"),
      repertoire:()=>index("grouped")+contactDetails+mark,
    };
    const footer=`<footer class="inrcy-site-footer" data-system-shell="${system.footer}"${input.footerStyle}>${footers[system.footer]()}${input.social ?? ""}${utility}</footer>`;
    return {header,footer};
  }
  const header = `<header class="inrcy-site-header" data-shell-immersive data-nav-mode="${compact ? "menu" : "full"}" id="inrcy-site-header" tabindex="-1"${input.headerStyle}>${brandLink(false)}${nav(false)}<details class="inrcy-mast-menu" data-site-menu><summary>${escape(input.menuLabel)}<i aria-hidden="true"></i></summary>${nav(true)}</details>${pageLink(contact,true)}</header>`;
  const footer = `<footer class="inrcy-site-footer" data-shell-immersive${input.footerStyle}><div class="inrcy-end-signature">${brandLink(true)}</div><div class="inrcy-end-contact">${pageLink(contact)}${input.contacts}</div><nav class="inrcy-end-links" aria-label="${navLabel}"><ul>${menu}</ul></nav>${input.social ?? ""}<div class="inrcy-end-utility">${input.legal}<a href="#inrcy-site-header">${escape(input.backToTop)}<span aria-hidden="true"> ↑</span></a></div></footer>`;
  return { header, footer };
}

// Only immersive projects ship this sheet. Each element uses the existing professional logo and colour variables.
export const SITE_IMMERSIVE_SHELL_CSS = `
.inrcy-site-v2 .inrcy-site-header[data-shell-immersive],.inrcy-site-v2 .inrcy-site-footer[data-shell-immersive]{--ink:#101018;--paper:#f7f5f2;--edge:color-mix(in srgb,currentColor 27%,transparent);width:100%;margin:0;border:0;border-radius:0;box-shadow:none;padding-inline:max(var(--site-edge),calc((100% - var(--site-content))/2));color:var(--paper);background:var(--ink)}
.inrcy-site-v2 :is(header,footer)[data-shell-immersive]:before,.inrcy-site-v2 :is(header,footer)[data-shell-immersive]:after{display:none}
.inrcy-site-v2 .inrcy-site-header[data-shell-immersive]{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:clamp(16px,2.4vw,36px);align-items:center;min-height:80px;padding-block:12px;background:var(--site-header-bg,var(--ink));color:var(--site-header-text,var(--paper));border-bottom:1px solid var(--edge)}
[data-shell-immersive] :is(ul,li){list-style:none;padding:0;margin:0}
[data-shell-immersive] :is(a,summary):focus-visible{outline:2px solid currentColor;outline-offset:3px}
[data-shell-immersive] :is(.inrcy-mast-brand,.inrcy-end-brand){display:inline-flex;align-items:center;gap:.32em;min-width:0;width:fit-content;max-width:100%;line-height:1.04;font-family:var(--site-font-display);font-weight:620;letter-spacing:-.045em}
[data-shell-immersive] .inrcy-mast-brand{font-size:clamp(22px,2vw,33px);min-height:44px}
[data-shell-immersive] .inrcy-mast-brand img{max-height:42px;max-width:min(165px,100%);background:var(--site-logo-surface,var(--site-bg))}
[data-shell-immersive] :is([data-logo-shape=symbol],[data-logo-shape=portrait]) img{border-radius:24%}
[data-shell-immersive] :is(.inrcy-mast-links,.inrcy-end-links) ul{display:flex;align-items:center;flex-wrap:wrap;gap:0 clamp(14px,1.8vw,30px)}
[data-shell-immersive] :is(.inrcy-mast-links,.inrcy-mast-panel,.inrcy-end-links) a{display:inline-flex;align-items:center;min-height:42px;font:550 14px/1.35 var(--site-font-body)}
[data-shell-immersive] :is(.inrcy-mast-links,.inrcy-mast-panel,.inrcy-end-links) a:is(:hover,[aria-current]),[data-shell-immersive] .inrcy-end-utility>a:hover{text-decoration:underline;text-underline-offset:.36em}
.inrcy-site-v2 .inrcy-mast-action{display:inline-flex;justify-content:center;align-items:center;gap:.85em;border:1px solid currentColor;border-radius:50px;padding:8px 17px;min-height:44px;max-width:26ch;background:var(--site-accent);color:var(--site-button-text);border-color:transparent;font:620 14px/1.3 var(--site-font-body)}
.inrcy-mast-action svg,.inrcy-end-contact svg{width:16px;height:16px;flex-shrink:0}
.inrcy-mast-action:is(:hover,[aria-current]){text-decoration:underline;text-underline-offset:.2em}
.inrcy-mast-menu{display:none}.inrcy-mast-menu summary{cursor:pointer;list-style:none;display:flex;align-items:center;justify-content:center;gap:8px;min-height:44px;font:550 14px/1.2 var(--site-font-body)}
.inrcy-mast-menu summary::-webkit-details-marker{display:none}.inrcy-mast-menu i{width:14px;height:7px;border-block:1.5px solid currentColor}
.inrcy-mast-panel{position:absolute;z-index:2;inset:auto var(--site-edge) auto auto;top:100%;width:min(380px,calc(100% - var(--site-edge)*2));padding:10px 24px;border:1px solid var(--edge);background:var(--site-header-bg,var(--ink));color:var(--site-header-text,var(--paper));box-shadow:0 12px 25px #0003}
[data-shell-immersive] .inrcy-mast-panel a{display:flex;min-height:44px;border-bottom:1px solid var(--edge)}
[data-shell-immersive][data-nav-mode=menu] .inrcy-mast-links{display:none}[data-shell-immersive][data-nav-mode=menu] .inrcy-mast-menu{display:block}
.inrcy-site-v2 .inrcy-site-footer[data-shell-immersive]{display:grid;grid-template-columns:minmax(0,1.35fr) minmax(0,1fr);align-items:start;gap:clamp(14px,1.9vw,28px) clamp(24px,4vw,60px);padding-block:clamp(28px,3.8vw,52px) 12px;border-top:4px solid var(--site-accent)}
.inrcy-end-signature{align-self:start;min-width:0}
[data-shell-immersive] .inrcy-end-brand{font-size:clamp(22px,2.1vw,32px);letter-spacing:-.035em;font-weight:600;line-height:1.15;min-height:44px;gap:12px;overflow-wrap:anywhere}
[data-shell-immersive] .inrcy-end-brand[data-name-length=medium]{font-size:clamp(21px,1.9vw,29px)}
[data-shell-immersive] .inrcy-end-brand[data-name-length=long]{font-size:clamp(19px,1.65vw,25px)}
.inrcy-site-v2 [data-shell-immersive] .inrcy-end-brand .inrcy-brand-name{font:inherit;letter-spacing:inherit;min-width:0}
[data-shell-immersive] .inrcy-end-brand img{width:revert;height:revert;max-width:min(172px,100%);max-height:46px;object-fit:contain;flex:0 0 auto;background:var(--site-logo-surface,var(--site-bg))}
[data-shell-immersive] [data-logo-shape=wordmark] img{padding:4px 8px;border-radius:4px}
.inrcy-end-contact{min-width:0}.inrcy-end-contact>a{display:inline-flex;min-height:38px;align-items:center;font:550 14px/1.4 var(--site-font-body);text-decoration:underline;text-underline-offset:.3em}
.inrcy-end-contact .inrcy-site-contact-links{display:grid;gap:0;background:none;color:inherit;margin:0;padding:0}
.inrcy-site-v2 .inrcy-end-contact .inrcy-site-contact-links a{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:2px 8px;min-height:45px;padding:9px 0;margin:0;border:0;border-bottom:1px solid var(--edge);color:inherit;background:transparent}
.inrcy-end-contact .inrcy-site-contact-links span{grid-column:1;font-size:12px;line-height:1.4}.inrcy-end-contact .inrcy-site-contact-links svg{grid-column:2;grid-row:1/3}
.inrcy-site-v2 .inrcy-end-contact .inrcy-site-contact-links strong{font:500 clamp(15px,1.15vw,18px)/1.35 var(--site-font-body);letter-spacing:normal;overflow-wrap:anywhere}
.inrcy-end-links,.inrcy-end-utility{grid-column:1/-1;border-top:1px solid var(--edge)}
[data-shell-immersive] .inrcy-end-links ul{padding-top:8px;gap:0 clamp(18px,2.9vw,50px)}
.inrcy-end-utility{display:flex;justify-content:space-between;align-items:baseline;gap:8px 20px;flex-wrap:wrap;padding-top:5px;font:500 13px/1.5 var(--site-font-body)}
.inrcy-end-utility>a{display:inline-flex;align-items:center;gap:5px;min-height:44px}
@media(max-width:1100px){[data-shell-immersive] .inrcy-mast-links{display:none}.inrcy-mast-menu{display:block}}
@media(max-width:650px){.inrcy-site-v2 .inrcy-site-header[data-shell-immersive]{min-height:68px;gap:12px;padding:9px var(--site-edge)}[data-shell-immersive] .inrcy-mast-brand{font-size:21px}[data-shell-immersive] .inrcy-mast-brand img{max-width:min(100%,108px);max-height:36px}.inrcy-site-v2 .inrcy-mast-action{max-width:max(11ch,110px);padding-inline:10px;gap:5px}.inrcy-mast-action svg{width:13px;height:13px}.inrcy-site-v2 .inrcy-site-footer[data-shell-immersive]{grid-template-columns:minmax(0,1fr);gap:14px;padding-block:26px 8px}.inrcy-end-signature{order:-2}.inrcy-end-contact{grid-column:1;order:-1}[data-shell-immersive] .inrcy-end-links ul{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 12px}}
@media(max-width:370px){.inrcy-mast-menu i,.inrcy-mast-action svg{display:none}.inrcy-site-v2 .inrcy-site-header[data-shell-immersive]{gap:7px}}
`;

const mast=".inrcy-site-v2 .inrcy-site-header[data-system-shell]", end=".inrcy-site-v2 .inrcy-site-footer[data-system-shell]";
const commissionedBase=SITE_IMMERSIVE_SHELL_CSS.replaceAll("data-shell-immersive","data-system-shell")+`
.inrcy-mast-cap,.inrcy-end-address{display:contents}
.inrcy-site-v2 .inrcy-end-links ul+ul{border-left:1px solid var(--edge);padding-left:clamp(12px,2vw,30px)}
.inrcy-end-links.end-grouped{display:flex;flex-wrap:wrap;column-gap:clamp(16px,3vw,46px)}
@media(min-width:1101px){[data-system-shell][data-nav-mode=full] .mast-grouped{display:flex;align-items:center;gap:24px}.mast-grouped ul+ul{padding-left:24px;border-left:1px solid var(--edge)}}
@media(max-width:650px){.inrcy-site-v2 .inrcy-end-links ul+ul{padding:0;border:0}.inrcy-end-links.end-grouped{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}[data-system-shell] .end-grouped ul{display:block}}
`;
const shellPalette:Record<SiteDesignSystem["style"],string>={
  luxe:`${mast},${end}{--ink:var(--site-bg);--paper:var(--site-text)}${mast} .inrcy-mast-action{border:1px solid currentColor;background:transparent;color:inherit;border-radius:0}${end}{border-top:1px solid currentColor}${end} .inrcy-end-brand{font-weight:500;letter-spacing:-.05em}`,
  dynamique:"",
  authentique:`${mast},${end}{--ink:var(--site-surface);--paper:var(--site-card-text)}${mast} .inrcy-mast-action{border-radius:1em .3em 1em .3em}${end}{border-top-width:2px}${end} .inrcy-end-brand{font-weight:550;letter-spacing:-.045em}`,
};
const desktop=(css:string)=>`@media(min-width:1101px){${css}}`;
const footerWide=(css:string)=>`@media(min-width:651px){${css}}`;
const full=mast+"[data-nav-mode=full]";
const systems:Record<SiteDesignSystem["id"],string>={
  "luxe-4":desktop(`${full}{grid-template-columns:minmax(0,1fr) auto minmax(0,1fr)}${full} .inrcy-mast-links ul{justify-content:flex-start}${full} .inrcy-mast-brand{justify-self:center}${full} .inrcy-mast-action{justify-self:end}`)
    +footerWide(`${end}{grid-template-columns:1fr minmax(0,1fr);padding-block:42px 12px}${end} .inrcy-end-signature{border-inline-end:1px solid var(--edge);padding:4px 6% 4px 0}${end} .inrcy-end-contact{max-width:40ch}`),
  "luxe-6":desktop(`${full}{grid-template-columns:1fr;gap:6px;padding-block:17px 4px}${full} .inrcy-mast-cap{display:flex;align-items:center;justify-content:space-between}${full} .mast-grouped{justify-content:space-between;border-top:1px solid var(--edge)}${full} .mast-grouped ul+ul{border:0}`)
    +footerWide(`${end}{grid-template-columns:1.15fr .7fr 1fr;gap:3%}${end} .inrcy-end-links{grid-column:auto;border:0;display:block}${end} .inrcy-end-links ul{display:block;padding:0;border:0}${end} .inrcy-end-utility{margin-top:6px}`),
  "luxe-8":desktop(`${full}{grid-template-columns:1fr minmax(0,auto) 1fr;gap:0 20px;min-height:110px}${full} .inrcy-mast-brand{justify-self:center;font-size:36px}${full} .inrcy-mast-action{justify-self:end}${full} .mast-other ul{gap:14px}${full} .mast-offers{grid-column:1/-1;border-block:1px solid var(--edge)}${full} .mast-offers ul{justify-content:center;gap:8%}`)
    +footerWide(`${end} .end-offers ul{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));align-items:baseline}${end} .end-offers a{font:500 clamp(17px,1.5vw,22px)/1.3 var(--site-font-display);padding-block:12px}`),
  "dynamique-4":`${mast}{border-top:5px solid var(--site-accent)}${mast} .inrcy-mast-action{border-radius:2px}${end}:not([data-local-surface]){background:var(--site-accent);color:var(--site-button-text)}`
    +footerWide(`${end}{grid-template-columns:minmax(0,1fr) minmax(0,1.35fr)}${end} .inrcy-end-signature{justify-self:end}`),
  "dynamique-6":desktop(`${full}{grid-template-columns:minmax(0,1fr) auto auto;gap:0 28px;border-top:4px solid var(--site-accent)}${full} .mast-offers ul{gap:20px}${full} .mast-other{grid-column:1/-1;border-top:1px solid var(--edge)}${full} .mast-other a{min-height:32px}`)
    +footerWide(`${end}{grid-template-columns:1.2fr 1fr}${end} .end-offers ul{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:2px}${end} .end-offers a{background:var(--site-accent);color:var(--site-button-text);padding:14px;display:flex;min-height:60px}${end} .end-other{grid-column:1;grid-row:3}${end} .inrcy-end-contact{grid-column:2;grid-row:2/4}`),
  "dynamique-8":`${mast} .inrcy-mast-brand{font-weight:690}${end} .inrcy-end-links{padding-top:8px}`
    +footerWide(`${end} .end-grouped{display:grid;grid-template-columns:1.35fr 1fr}${end} .end-grouped ul{justify-content:space-between}`),
  "authentique-4":desktop(`${full}{grid-template-columns:minmax(0,1fr) auto}${full} .inrcy-mast-cap{display:flex;align-items:center;gap:30px}`)
    +footerWide(`${end}{grid-template-columns:minmax(0,2fr) minmax(0,1fr)}${end} .inrcy-end-address{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(0,1fr);gap:30px;align-items:center;border:1px solid var(--edge);padding:clamp(14px,2vw,28px);border-radius:2px 24px}${end} .end-all{grid-column:2;border-top:0}${end} .end-all ul{display:grid}`),
  "authentique-6":desktop(`${full}{grid-template-columns:1fr auto 1fr;gap:0 20px}${full} .inrcy-mast-action{justify-self:end}${full} .mast-offers{grid-column:1/-1;border-top:1px dashed var(--edge)}${full} .mast-offers ul{justify-content:center;gap:8%}`)
    +footerWide(`${end}{grid-template-columns:1.1fr 1fr .8fr;gap:20px 4%}${end} .inrcy-end-signature{grid-column:1;grid-row:1/3}${end} .inrcy-end-contact{grid-column:2/4;max-width:55ch}${end} .end-offers,.inrcy-site-v2 .inrcy-site-footer[data-system-shell] .end-other{grid-column:auto;border-top:1px dashed var(--edge)}${end} .inrcy-end-links ul{display:block}`),
  "authentique-8":desktop(`${full}{gap:0 26px}${full} .mast-other{grid-column:1/-1;border-block-start:1px solid var(--edge)}${full} .mast-other ul{justify-content:flex-end;gap:24px}${full} .mast-other a{min-height:34px}`)
    +footerWide(`${end}{grid-template-columns:minmax(0,1fr) minmax(0,1.1fr)}${end} .end-grouped{grid-column:1;display:grid;grid-template-columns:1fr 1fr;border:0}${end} .end-grouped ul{display:block;margin:0;padding:0;border:0}${end} .inrcy-end-signature{grid-column:1/-1;border-top:1px solid var(--edge);padding-top:26px}`),
};
export function siteDesignSystemShellStyles(system: SiteDesignSystem): string {
  return commissionedBase + shellPalette[system.style] + systems[system.id] + `
${mast}[data-header-override=framed]{width:calc(100% - var(--site-edge)*2);margin:8px auto;padding:10px clamp(12px,2vw,28px);border:1px solid currentColor;border-radius:12px}
${mast}[data-header-override=split]{border-bottom:3px solid var(--site-accent)}
@media(min-width:1101px){${full}[data-header-override]{grid-template-columns:minmax(0,1fr) auto auto;gap:12px 24px}${full}[data-header-override=split]{grid-template-columns:minmax(0,1fr) auto}${full}[data-header-override=split] .inrcy-mast-action{grid-area:1/2}${full}[data-header-override=split] .mast-all{grid-area:2/1/3/3;border-top:1px solid var(--edge)}}
`;
}
