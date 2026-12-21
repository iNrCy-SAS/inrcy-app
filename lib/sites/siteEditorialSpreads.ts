import type { SiteGeneratedPageId, SiteGeneratedProject, SiteGeneratedSection } from "./generationContracts";
import type { SiteDesignSystem } from "./siteDesignSystems";
import type { resolveStaticSiteComposition } from "./siteStaticPresentation";
import { staticSiteEscape as escape } from "./siteStaticRendererV1";

type Chapter = ReturnType<typeof resolveStaticSiteComposition>["sections"][number];
const labels = {
  fr: ["Dans cette page", "Voir le détail", "Vue entière"], en: ["On this page", "Show detail", "Full image"],
  de: ["Auf dieser Seite", "Detailansicht", "Ganzes Bild"], es: ["En esta página", "Ver detalle", "Imagen completa"],
  it: ["In questa pagina", "Mostra dettaglio", "Immagine intera"], nl: ["Op deze pagina", "Detail bekijken", "Hele afbeelding"],
  pt: ["Nesta página", "Ver detalhe", "Imagem completa"], th: ["ในหน้านี้", "ดูรายละเอียด", "ดูภาพเต็ม"], tr: ["Bu sayfada", "Ayrıntıyı göster", "Tam görsel"], zh: ["本页导览", "查看细节", "查看全图"],
} as const;
type Language = SiteGeneratedProject["language"];

/** The same editable chapters provide the index captions and the link targets. */
export function visualChapterIndex(page: SiteGeneratedPageId, chapters: Chapter[], language: Language, system?: SiteDesignSystem): string {
  if (!["services", "service2", "service3", "approach"].includes(page)) return "";
  const reel = system && ["luxe-6", "dynamique-8", "authentique-6"].includes(system.id);
  const pictures = new Set<string>();
  const entries: string[] = [];
  for (const { section, images, index } of chapters) {
    const image = images.find(photo => !pictures.has(photo.url));
    if (!image || section.type === "cta" || section.type === "contact") continue;
    pictures.add(image.url);
    const title = escape(section.title);
    const slideId = reel ? ` id="inrcy-spread-${page}-${entries.length + 1}"` : "";
    // Keep the approved description on every copy. The visible title names the link.
    entries.push(`<a${slideId} href="#inrcy-section-${page}-${index + 1}" data-inrcy-unguarded-navigation="true"><img src="${escape(image.url)}" alt="${escape(image.alt)}" aria-hidden="true" width="${image.width}" height="${image.height}" loading="lazy" decoding="async"><span>${title}</span><b aria-hidden="true">↘</b></a>`);
    if (entries.length === 3) break;
  }
  if (entries.length < 2) return "";
  const heading = labels[language][0];
  if (reel) {
    const controls = entries.map((_, i) => `<a href="#inrcy-spread-${page}-${i + 1}" data-inrcy-unguarded-navigation="true" aria-label="${heading} · ${i + 1} / ${entries.length}">${i + 1}</a>`).join("");
    return `<nav class="inrcy-chapter-reel" id="inrcy-chapters-${page}" aria-label="${heading}"><div class="inrcy-reel-bar"><p>${heading}</p><div>${controls}</div></div><div class="inrcy-reel-track" tabindex="0" role="group" aria-label="${heading}">${entries.join("")}</div></nav>`;
  }
  return `<nav class="inrcy-visual-index" id="inrcy-chapters-${page}" aria-label="${heading}"><p>${heading}</p><div>${entries.join("")}</div></nav>`;
}

/** One facing pair per page. Never group a manually composed block or a task such as Contact. */
export function facingChapters(page: SiteGeneratedPageId, chapters: Chapter[]): number {
  if (page === "contact" || page === "faq" || page === "area") return -1;
  const eligible = (item: Chapter) => ["story", "values", "process"].includes(item.section.type)
    && !item.section.presentation?.layout && !item.section.presentation?.density && !item.section.cta
    && !item.section.items.length && item.images.length < 2;
  const start = chapters.findIndex((entry, pos) => pos > 0 && pos + 1 < chapters.length
    && eligible(entry) && eligible(chapters[pos + 1]) && entry.images.length === chapters[pos + 1].images.length
    && chapters[pos + 1].index === entry.index + 1);
  return start < 0 ? -1 : chapters[start].index;
}

export function detailView(figure: string, language: Language, id: string, title: string): string {
  const [, action, full] = labels[language];
  const glass = '<svg aria-hidden="true" focusable="false" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="10" cy="10" r="7"/><path d="M15 15l6 6M7 10h6"/><path d="M10 7v6"/></svg>';
  return `<div class="inrcy-detail-view"><input type="checkbox" id="${id}" aria-label="${escape(action + ' — ' + title)}"><label for="${id}">${glass}<span>${action}</span><small>${full}</small></label>${figure}</div>`;
}

/** Some sites put several services on a single page. Keep their supplied names and descriptions together. */
export function offerComparison(section: SiteGeneratedSection, prose: (text: string) => string, heading: "h2" | "h3" = "h3"): string {
  if (section.type !== "services" || section.items.length < 2 || section.presentation?.layout || section.presentation?.density) return "";
  const entries = [];
  for (const item of section.items) {
    const parts = /^([^\n]{2,76}?)(?:\s+[—–]\s+|\s*:\s+|\r?\n+)([\s\S]+)$/u.exec(item);
    if (!parts) return "";
    entries.push('<div><'+heading+'>' + escape(parts[1]) + '</'+heading+'>' + prose(parts[2]) + '</div>');
  }
  return '<div class="inrcy-offer-comparison">' + entries.join("") + '</div>';
}

export function editorialCollectionStyles(style: SiteDesignSystem["style"]): string {
  const offers = `
.inrcy-offer-comparison{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,14rem),1fr));gap:clamp(16px,2.4vw,36px);margin:1.5rem 0 0}
.inrcy-offer-comparison>div{border-block-start:2px solid currentColor;padding-block-start:.8em;min-width:0}
.inrcy-offer-comparison :is(h2,h3){margin:0;font:650 clamp(20px,2vw,32px)/1.12 var(--site-font-body);overflow-wrap:anywhere}
.inrcy-offer-comparison p{margin:.65em 0 0}
`;
  const paper = `
.inrcy-visual-index a{color:inherit;background:transparent;border-radius:0}
.inrcy-visual-index a:after{display:none}.inrcy-visual-index a img{position:static;z-index:auto}
.inrcy-visual-index a:focus-visible{outline:2px solid currentColor;outline-offset:2px;box-shadow:none}
`;
  if (style === "dynamique") return offers + paper + `
.inrcy-visual-index a{align-content:start;align-items:start;min-height:0;padding:0;gap:.55em}
.inrcy-visual-index a img{grid-column:1/-1;aspect-ratio:1.85;height:auto;clip-path:polygon(0 0,100% 0,100% 100%,0 92%)}
.inrcy-visual-index a span{font-weight:680}
`;
  if (style === "luxe") return offers + paper + `
.inrcy-visual-index a{flex:1;align-content:start;min-height:0;padding:0 0 .65em;gap:.7em;border-bottom:1px solid currentColor}
.inrcy-visual-index a img{grid-column:1/-1;aspect-ratio:1.9;height:auto}
.inrcy-visual-index a span{font-family:var(--site-font-display);font-weight:500}
`;
  return offers + paper + `
.inrcy-visual-index>div{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,21rem),1fr))}
.inrcy-visual-index a,.inrcy-visual-index a:first-child{grid-column:auto;grid-template-columns:30% 1fr auto;align-content:center;align-items:center;min-height:0;border-top:1px solid currentColor;padding:.65em 0;gap:.8em}
.inrcy-visual-index a img{aspect-ratio:1.2;height:auto;border-radius:2px}
`;
}

export const SITE_EDITORIAL_SPREAD_CSS = `
.inrcy-chapter-opening{display:grid;align-items:end;gap:clamp(16px,2.4vw,36px);padding-block:clamp(12px,2.4vw,36px);border-bottom:1px solid var(--site-rule,currentColor)}
.inrcy-site-v2 .inrcy-chapter-opening h1{max-width:18ch;margin:0;font:600 clamp(38px,5vw,82px)/1.01 var(--site-font-display);letter-spacing:-.04em;text-wrap:balance;overflow-wrap:anywhere}
.inrcy-chapter-opening .inrcy-visual-index{padding:0}
@media(min-width:1050px){.inrcy-chapter-opening{grid-template-columns:minmax(0,.72fr) minmax(0,1.28fr)}}
.inrcy-visual-index{padding-block:clamp(12px,2vw,24px);color:var(--site-text)}
.inrcy-visual-index>p{margin:0 0 .7em;font:650 clamp(16px,1.3vw,22px)/1.2 var(--site-font-body)}
.inrcy-visual-index>div{display:flex;gap:clamp(6px,1vw,16px)}
.inrcy-visual-index a{position:relative;isolation:isolate;flex:1;display:grid;grid-template-columns:1fr auto;align-content:end;align-items:end;gap:12px;min-width:0;min-height:clamp(160px,17vw,310px);padding:clamp(14px,2vw,32px);overflow:hidden;background:#191821;color:white;border-radius:4px}
.inrcy-visual-index a:first-child{flex:1.35}
.inrcy-visual-index a img,.inrcy-visual-index a:after{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;z-index:-2}
.inrcy-visual-index a:after{content:"";z-index:-1;background:linear-gradient(180deg,transparent 10%,#101018e8)}
.inrcy-visual-index a span{font:600 clamp(18px,2vw,32px)/1.1 var(--site-font-body);max-width:23ch;text-wrap:balance}
.inrcy-visual-index b{font:400 22px/1 var(--site-font-body)}
.inrcy-editorial-pair{display:grid;gap:clamp(12px,1.5vw,24px);min-width:0}
@media(min-width:1100px){.inrcy-editorial-pair{grid-template-columns:repeat(2,minmax(0,1fr));align-items:start}.inrcy-site-v2 .inrcy-editorial-pair>.inrcy-article{padding:clamp(24px,2.4vw,36px)}}
.inrcy-site-v2 .inrcy-editorial-pair>.inrcy-article{margin:0;width:100%;min-width:0}
.inrcy-detail-view{position:relative;isolation:isolate}
.inrcy-detail-view>input{position:absolute;right:18px;top:18px;width:1px;height:1px;opacity:0}
.inrcy-detail-view>label{display:flex;align-items:center;gap:5px;position:absolute;right:12px;top:12px;z-index:2;min-height:44px;padding:8px 14px;border:1px solid currentColor;border-radius:30px;background:var(--edition-ink);color:var(--edition-reversed);cursor:pointer;font:550 14px/1.2 var(--site-font-body)}
.inrcy-detail-view>label small{font:inherit}
.inrcy-detail-view input:not(:checked)+label small,.inrcy-detail-view input:checked+label :is(span,svg path:last-child){display:none}
.inrcy-detail-view input:focus-visible+label,.inrcy-visual-index a:focus-visible{outline:3px solid white;outline-offset:-5px;box-shadow:0 0 0 2px #171725}
.inrcy-detail-view input:checked+label{background:var(--site-bg);color:var(--site-text);border-color:currentColor}
.inrcy-site-v2 .inrcy-detail-view input:checked~figure img{transform:scale(1.65);transform-origin:50% var(--detail-origin,50%)}
.inrcy-site-v2[data-image-position=top] .inrcy-detail-view{--detail-origin:20%}
.inrcy-site-v2[data-image-position=bottom] .inrcy-detail-view{--detail-origin:80%}
@media(prefers-reduced-motion:no-preference){.inrcy-detail-view img,.inrcy-visual-index a img{transition:transform .38s cubic-bezier(.2,.7,.2,1)}.inrcy-visual-index a:is(:hover,:focus-visible) img{transform:scale(1.055)}
@supports(animation-timeline:view()){.inrcy-visual-index>a,.inrcy-visual-index>div>a{animation:inrcy-photo-entry linear both;animation-timeline:view();animation-range:entry 0% entry 80%}@keyframes inrcy-photo-entry{from{translate:0 12px}to{translate:0 0}}}}
@media(max-width:580px){.inrcy-visual-index>div{display:grid;grid-template-columns:1fr 1fr}.inrcy-visual-index a{min-height:144px;gap:4px;padding:12px}.inrcy-visual-index a:only-child,.inrcy-visual-index a:first-child:nth-last-child(3){grid-column:1/-1}.inrcy-visual-index b{font-size:15px}}
`;
