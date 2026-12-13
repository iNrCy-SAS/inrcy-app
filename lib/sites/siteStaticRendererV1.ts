import type { SiteGeneratedPageId, SiteGeneratedProject } from "./generationContracts";
import { generatedAccentText, parseGeneratedSite } from "./generatedProject";

/** No I/O, WordPress, model HTML, or executable client code. Shared by preview and export. */
export type StaticSitePage = { key: SiteGeneratedPageId; path: string; url: string };
export type StaticSiteUrls = Partial<Record<SiteGeneratedPageId, string>>;
const labels = {
  fr: ["Accueil", "Services", "À propos", "Notre approche", "Questions fréquentes", "Contact", "Aller au contenu"],
  en: ["Home", "Services", "About", "Our approach", "FAQ", "Contact", "Skip to content"],
  de: ["Start", "Leistungen", "Über uns", "Unser Vorgehen", "Fragen & Antworten", "Kontakt", "Zum Inhalt"],
  es: ["Inicio", "Servicios", "Nosotros", "Nuestro enfoque", "Preguntas frecuentes", "Contacto", "Ir al contenido"],
  it: ["Home", "Servizi", "Chi siamo", "Il nostro metodo", "Domande frequenti", "Contatti", "Vai al contenuto"],
  nl: ["Home", "Diensten", "Over ons", "Onze aanpak", "Veelgestelde vragen", "Contact", "Naar inhoud"],
  pt: ["Início", "Serviços", "Sobre", "A nossa abordagem", "Perguntas frequentes", "Contacto", "Ir para o conteúdo"],
  th: ["หน้าหลัก", "บริการ", "เกี่ยวกับเรา", "แนวทางของเรา", "คำถามที่พบบ่อย", "ติดต่อ", "ข้ามไปเนื้อหา"],
  tr: ["Ana sayfa", "Hizmetler", "Hakkımızda", "Yaklaşımımız", "Sık sorulan sorular", "İletişim", "İçeriğe geç"],
  zh: ["首页", "服务", "关于我们", "我们的方法", "常见问题", "联系", "跳转到内容"],
} as const;
const pageKeys = ["home", "services", "about", "approach", "faq", "contact"] as const;
const tones = { editorial: "premium", organic: "warm", bold: "fun", precise: "direct", studio: "serious" } as const;
export function staticSiteEscape(value: string): string {
  return value.replace(/[&<>"']/gu, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);
}
export function staticSiteProject(value: unknown): SiteGeneratedProject {
  const project = parseGeneratedSite(value);
  if (!project) throw new Error("SITE_STATIC_INVALID_PROJECT");
  return project;
}
/** HTTPS only, no credentials/query/fragment/port, and a canonical, traversal-free directory. */
export function staticSiteBaseUrl(value: string): string {
  if (typeof value !== "string" || value.length > 2048 || /[\\\s\u0000-\u001f\u007f%]/u.test(value)) throw new Error("SITE_STATIC_INVALID_URL");
  let url: URL;
  try { url = new URL(value); } catch { throw new Error("SITE_STATIC_INVALID_URL"); }
  const inputPath = /^https:\/\/[^/]+(\/[^?#]*)?/u.exec(value)?.[1] ?? "/";
  if (url.protocol !== "https:" || url.username || url.password || url.port || url.search || url.hash
    || !/^[a-z0-9.-]+$/u.test(url.hostname) || !url.hostname.includes(".")
    || !/^(?:\/[a-zA-Z0-9_-]+)*\/?$/u.test(inputPath) || inputPath !== url.pathname) throw new Error("SITE_STATIC_INVALID_URL");
  return url.origin + (url.pathname.endsWith("/") ? url.pathname : url.pathname + "/");
}
export function staticSitePages(project: SiteGeneratedProject, baseUrl: string): StaticSitePage[] {
  const base = staticSiteBaseUrl(baseUrl);
  return staticSiteProject(project).pages.map(page => ({ key: page.id, path: page.id === "home" ? "index.html" : `${page.id}/index.html`, url: base + (page.id === "home" ? "" : `${page.id}/`) }));
}
export function staticSitePreviewUrls(project: SiteGeneratedProject): StaticSiteUrls {
  return Object.fromEntries(project.pages.map(page => [page.id, page.id === "home" ? "/" : `/${page.id}/`]));
}
function safeHref(value: string | undefined): string {
  if (!value || /[\\\s<>"'\u0000-\u001f\u007f]/u.test(value)) throw new Error("SITE_STATIC_INVALID_URL");
  if (/^\/(?:[a-z0-9_-]+\/)*$/u.test(value)) return value;
  if (staticSiteBaseUrl(value) !== value) throw new Error("SITE_STATIC_INVALID_URL");
  return value;
}
function foreground(background: string, candidate: string): string {
  const light = (hex: string) => {
    const rgb = [1, 3, 5].map(index => Number.parseInt(hex.slice(index, index + 2), 16) / 255)
      .map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
    return .2126 * rgb[0] + .7152 * rgb[1] + .0722 * rgb[2];
  };
  const a = light(background), b = light(candidate);
  return (Math.max(a, b) + .05) / (Math.min(a, b) + .05) >= 4.5 ? candidate : generatedAccentText(background);
}
export function staticSiteMetadata(project: SiteGeneratedProject, key: SiteGeneratedPageId): { title: string; description: string } {
  const page = project.pages.find(item => item.id === key);
  if (!page) throw new Error("SITE_STATIC_INVALID_PAGE");
  const seo = project.seo?.pages.find(item => item.id === key);
  const clip = (value: string, maximum: number) => Array.from(value.replace(/\s+/gu, " ").trim()).slice(0, maximum).join("");
  return seo ?? { title: clip(page.title === project.title ? page.title : `${page.title} — ${project.title}`, 70), description: clip(page.sections[0]?.body || project.tagline, 170) };
}
/** Every project value is parsed and escaped; urls are application-built, never model supplied. */
export function renderStaticSiteBody(input: { project: SiteGeneratedProject; pageId: SiteGeneratedPageId; urls?: StaticSiteUrls }): string {
  const project = staticSiteProject(input.project), page = project.pages.find(item => item.id === input.pageId);
  if (!page) throw new Error("SITE_STATIC_INVALID_PAGE");
  const e = staticSiteEscape, urls = input.urls ?? staticSitePreviewUrls(project);
  const links = Object.fromEntries(project.pages.map(item => [item.id, safeHref(urls[item.id])])) as Record<SiteGeneratedPageId, string>;
  const lang = labels[project.language], label = (id: SiteGeneratedPageId) => lang[(pageKeys as readonly SiteGeneratedPageId[]).indexOf(id)];
  const brand = project.title.split(/\s[–—|]\s/u)[0].trim(), mark = Array.from(brand)[0] ?? "";
  const p = project.palette, tone = project.design ? tones[project.design] : project.tone;
  const art = project.artDirection;
  const artAttributes = art ? ` data-art-version="1" data-art-concept="${art.concept}" data-hero-layout="${art.hero}" data-typography="${art.typography}" data-spacing="${art.spacing}" data-grid="${art.grid}" data-rhythm="${art.rhythm}" data-image-frame="${art.imageFrame}" data-image-position="${art.imagePosition}" data-detail="${art.detail}"` : "";
  const style = `--site-bg:${p.background};--site-surface:${p.surface};--site-text:${foreground(p.background, p.text)};--site-card-text:${foreground(p.surface, p.text)};--site-accent:${p.accent};--site-button-text:${generatedAccentText(p.accent)}`;
  const anchor = (target: SiteGeneratedPageId, text: string, className = "") => `<a${className ? ` class="${className}"` : ""} href="${e(links[target])}" data-site-page="${target}">${e(text)}</a>`;
  const image = (item: NonNullable<NonNullable<SiteGeneratedProject["visuals"]>["hero"]>, hero = false) => `<img src="${e(item.url)}" alt="${e(item.alt)}" width="${item.width}" height="${item.height}" decoding="async"${hero ? ' fetchpriority="high"' : ' loading="lazy"'}>`;
  let html = `<div class="inrcy-site" data-design="2" data-tone="${tone}"${artAttributes} data-page="${page.id}" lang="${project.language}" style="${e(style)}"><a class="inrcy-site-skip" href="#inrcy-site-main">${e(lang[6])}</a><header class="inrcy-site-header"><a class="inrcy-site-brand" title="${e(project.title)}" href="${e(links.home)}" data-site-page="home"><span class="inrcy-site-mark" aria-hidden="true">${e(mark)}</span><span>${e(brand)}</span></a><nav aria-label="Navigation"><ul>`;
  for (const item of project.pages) html += `<li><a href="${e(links[item.id])}" data-site-page="${item.id}"${item.id === page.id ? ' aria-current="page"' : ""}>${e(label(item.id))}</a></li>`;
  html += `</ul></nav></header><main id="inrcy-site-main" tabindex="-1"><div class="inrcy-site-intro"><div class="inrcy-site-intro-copy"><span class="inrcy-site-kicker">${e(brand)}</span><h1>${e(page.title)}</h1><p>${e(project.tagline)}</p>`;
  const heroCta = page.id === "home" ? page.sections.find(section => section.type === "hero" && section.cta)?.cta : null;
  if (heroCta) html += anchor(heroCta.action === "services" ? "services" : "contact", heroCta.label, "inrcy-site-cta");
  const hero = project.visuals?.hero;
  html += hero ? `</div><div class="inrcy-site-art" data-photo="true">${image(hero, true)}</div>` : `</div><div class="inrcy-site-art" aria-hidden="true"><div class="inrcy-site-art-grid"></div><div class="inrcy-site-art-ring"></div><div class="inrcy-site-art-orbit"></div><div class="inrcy-site-art-sculpture"></div><div class="inrcy-site-art-tile"><span>${e(mark)}</span><i></i><i></i><i></i></div><span class="inrcy-site-art-spark">✦</span><div class="inrcy-site-art-caption">${e(brand)}</div></div>`;
  html += '</div><div class="inrcy-site-sections">';
  const layouts = art?.sections.find(item => item.pageId === page.id)?.layouts;
  for (const [index, section] of page.sections.entries()) {
    html += `<section class="inrcy-project-section" data-section="${section.type}"${layouts ? ` data-layout="${layouts[index]}"` : ""}><h2>${e(section.title)}</h2><p>${e(section.body)}</p>`;
    if (section.items.length) html += `<ul>${section.items.map(item => `<li>${e(item)}</li>`).join("")}</ul>`;
    if (section.cta) html += anchor(section.cta.action === "services" ? "services" : "contact", section.cta.label, "inrcy-site-cta");
    html += "</section>";
  }
  if (page.id === "home" && project.visuals?.gallery.length) html += `<div class="inrcy-site-gallery">${project.visuals.gallery.map(item => `<figure>${image(item)}</figure>`).join("")}</div>`;
  if (page.id === "home" && project.video) {
    const video = project.video;
    html += `<figure class="inrcy-site-video"><video src="${e(video.url)}" controls playsinline preload="metadata" width="${video.width}" height="${video.height}" aria-label="${e(video.alt)}"></video><figcaption>${e(video.alt)}</figcaption></figure>`;
  }
  if (page.id === "contact") {
    html += '<section class="inrcy-site-contact" aria-label="Contact">';
    for (const [kind, value] of Object.entries(project.contact)) if (value) {
      const phone = value.replace(/[^+0-9]/gu, "");
      const href = kind === "email" && /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,}$/iu.test(value) ? `mailto:${encodeURIComponent(value).replace(/%40/gu, "@")}` : kind === "phone" && /^\+?[0-9]{7,16}$/u.test(phone) ? `tel:${phone}` : null;
      html += `<p>${href ? `<a href="${e(href)}">${e(value)}</a>` : e(value)}</p>`;
    }
    html += "</section>";
  }
  return html + `</div></main><footer class="inrcy-site-footer">${anchor("home", brand)}<span>iNrCy</span></footer></div>`;
}
