import { correspondenceArt } from "./siteCorrespondence";
import type { SiteGeneratedImage, SiteGeneratedPageId, SiteGeneratedProject, SiteGeneratedSection } from "./generationContracts";
import { generatedAccentText } from "./generatedProject";
import { renderSiteSocialLinks, type SiteSocialLink } from "./siteSocialLinks";
import { staticSiteBaseUrl, staticSiteEscape, staticSitePreviewUrls, staticSiteProject, type StaticSiteUrls } from "./siteStaticRendererV1";
import { resolveStaticSiteComposition, staticSiteNewsWidgetUrl, type SiteCompositionLayout, type StaticSiteNewsWidget } from "./siteStaticPresentation";
import { siteSurfaceTint } from "./siteArtDirection";
import { readableSiteInk as foreground, siteEditionPalette } from "./siteEditionPalette";
import { renderSiteAreaMap } from "./siteAreaPresentation";
import { renderSiteContactForm } from "./siteContactForm";
import { siteProgramShell } from "./siteProgramShellStyles";
import { renderSiteLegalDocuments } from "./siteLegalDocuments";
import { resolveSiteDesignSystem } from "./siteDesignSystems";
import { readingBlockLayout, systemBlockLayout } from "./siteSystemComposition";
import { renderSiteMethod, renderSiteQuestionIndex, siteItemHeading } from "./sitePageArchitecture";
import { immersiveSiteShell } from "./siteImmersiveShell";
import { homeContents } from "./siteEditionOpening";
import { coverEngraving, coverTitleSize } from "./siteEditionCovers";
import { sitePrintVariables } from "./sitePrintPalette";
import { siteGalleryControls } from "./siteGalleryControls";
import { offerDirectoryView } from "./siteOfferDirectory";
import { detailView, facingChapters, offerComparison, visualChapterIndex } from "./siteEditorialSpreads";
import { renderSiteQuotedLead, renderSiteReadingBody, renderSiteReadingList } from "./siteReadingLists";
import { renderSiteRelatedPages, siteReadingActions } from "./siteRelatedPages";
import { textSentenceSegments } from "../textSegmentation";

const language = {
  fr: ["Accueil", "Services", "À propos", "Notre approche", "Questions fréquentes", "Contact", "Aller au contenu", "Menu", "Parcourir", "Écrivez-nous", "Appelez-nous", "Illustration", "Actualités", "Images", "Agrandir l’image"],
  en: ["Home", "Services", "About", "Our approach", "FAQ", "Contact", "Skip to content", "Menu", "Explore", "Email us", "Call us", "Illustration", "News", "Images", "Enlarge image"],
  de: ["Start", "Leistungen", "Über uns", "Unser Vorgehen", "Fragen & Antworten", "Kontakt", "Zum Inhalt", "Menü", "Entdecken", "Schreiben Sie uns", "Rufen Sie uns an", "Illustration", "Aktuelles", "Bilder", "Bild vergrößern"],
  es: ["Inicio", "Servicios", "Nosotros", "Nuestro enfoque", "Preguntas frecuentes", "Contacto", "Ir al contenido", "Menú", "Explorar", "Escríbenos", "Llámanos", "Ilustración", "Novedades", "Imágenes", "Ampliar imagen"],
  it: ["Home", "Servizi", "Chi siamo", "Il nostro metodo", "Domande frequenti", "Contatti", "Vai al contenuto", "Menu", "Esplora", "Scrivici", "Chiamaci", "Illustrazione", "Novità", "Immagini", "Ingrandisci immagine"],
  nl: ["Home", "Diensten", "Over ons", "Onze aanpak", "Veelgestelde vragen", "Contact", "Naar inhoud", "Menu", "Ontdekken", "Mail ons", "Bel ons", "Illustratie", "Nieuws", "Afbeeldingen", "Afbeelding vergroten"],
  pt: ["Início", "Serviços", "Sobre", "A nossa abordagem", "Perguntas frequentes", "Contacto", "Ir para o conteúdo", "Menu", "Explorar", "Escreva-nos", "Ligue-nos", "Ilustração", "Novidades", "Imagens", "Ampliar imagem"],
  th: ["หน้าหลัก", "บริการ", "เกี่ยวกับเรา", "แนวทางของเรา", "คำถามที่พบบ่อย", "ติดต่อ", "ข้ามไปเนื้อหา", "เมนู", "สำรวจ", "ส่งอีเมลถึงเรา", "โทรหาเรา", "ภาพประกอบ", "ข่าวสาร", "รูปภาพ", "ขยายภาพ"],
  tr: ["Ana sayfa", "Hizmetler", "Hakkımızda", "Yaklaşımımız", "Sık sorulan sorular", "İletişim", "İçeriğe geç", "Menü", "Keşfet", "Bize e-posta gönderin", "Bizi arayın", "Temsilî görsel", "Haberler", "Görseller", "Görseli büyüt"],
  zh: ["首页", "服务", "关于我们", "我们的方法", "常见问题", "联系", "跳转到内容", "菜单", "浏览", "发送邮件", "致电我们", "插图", "动态", "图片", "放大图片"],
} as const;
const pageKeys = ["home", "services", "about", "approach", "faq", "contact"] as const;
export function staticSiteRouteLabel(locale: SiteGeneratedProject["language"], id: SiteGeneratedPageId): string {
  const index = (pageKeys as readonly string[]).indexOf(id);
  if (index >= 0) return language[locale][index];
  const extra = { fr: ["Prestation 2", "Prestation 3", "Zone d’intervention"], en: ["Service 2", "Service 3", "Service area"], de: ["Leistung 2", "Leistung 3", "Einsatzgebiet"], es: ["Servicio 2", "Servicio 3", "Zona de servicio"], it: ["Servizio 2", "Servizio 3", "Zona operativa"], nl: ["Dienst 2", "Dienst 3", "Werkgebied"], pt: ["Serviço 2", "Serviço 3", "Área de intervenção"], th: ["บริการที่ 2", "บริการที่ 3", "พื้นที่ให้บริการ"], tr: ["Hizmet 2", "Hizmet 3", "Hizmet bölgemiz"], zh: ["服务二", "服务三", "服务区域"] }[locale];
  return id === "service2" ? extra[0] : id === "service3" ? extra[1] : extra[2];
}
const backToTop = { fr: "Haut de page", en: "Back to top", de: "Zum Seitenanfang", es: "Volver arriba", it: "Torna all’inizio", nl: "Terug naar boven", pt: "Voltar ao topo", th: "กลับไปด้านบน", tr: "Başa dön", zh: "返回页首" } as const;
const arrow = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 19 19 5M5 5h14v14" stroke="currentColor" stroke-width="1.5"/></svg>';
const plus = '<span class="inrcy-site-plus" aria-hidden="true"></span>';
/** A decorative editorial device, never an invented company logo or a factual badge. */
const burst = '<svg class="inrcy-site-burst" viewBox="0 0 120 120" fill="none" aria-hidden="true"><path d="m60 0 9 37 33-19-19 33 37 9-37 9 19 33-33-19-9 37-9-37-33 19 19-33L0 60l37-9-19-33 33 19Z" fill="currentColor"/></svg>';
const e = staticSiteEscape;
const paragraphBreak = /(?:\r?\n[\t ]*){2,}/u;

function safePageHref(value: string | undefined): string {
  if (!value || /[\\\s<>"'\u0000-\u001f\u007f]/u.test(value)) throw new Error("SITE_STATIC_INVALID_URL");
  if (/^\/(?:[a-z0-9_-]+\/)*$/u.test(value)) return value;
  if (staticSiteBaseUrl(value) !== value) throw new Error("SITE_STATIC_INVALID_URL");
  return value;
}
function imageMarkup(image: SiteGeneratedImage, illustration: string, hero: boolean | "cover" = false, target?: string, enlargeLabel?: string): string {
  const enlarge = enlargeLabel ? `<a class="inrcy-image-enlarge" href="${e(image.url)}" aria-label="${e(enlargeLabel + " — " + image.alt)}">${e(enlargeLabel)}${arrow}</a>` : "";
  return `<figure class="${hero === "cover" ? "inrcy-cover-art" : hero ? "inrcy-site-art" : "inrcy-section-image"}"${target ? ` id="${e(target)}" tabindex="-1"` : ''} data-image-source="${image.source}" data-image-shape="${image.width >= image.height ? "landscape" : "portrait"}"><img src="${e(image.url)}" alt="${e(image.alt)}" width="${image.width}" height="${image.height}" decoding="async"${hero ? ' fetchpriority="high"' : ' loading="lazy"'}>${image.source === "ai" ? `<figcaption>${e(illustration)}</figcaption>` : ""}${enlarge}</figure>`;
}
function contactMarkup(project: SiteGeneratedProject, words: readonly string[], compact = false): string {
  const links: string[] = [];
  const email = project.contact.email, phone = project.contact.phone;
  if (email) {
    const valid = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,}$/iu.test(email);
    links.push(valid ? `<a href="mailto:${e(encodeURIComponent(email).replace(/%40/gu, "@"))}"><span>${e(words[9])}</span><strong>${e(email)}</strong>${arrow}</a>` : `<p>${e(email)}</p>`);
  }
  if (phone) {
    const number = phone.replace(/[^+0-9]/gu, "");
    links.push(/^\+?[0-9]{7,16}$/u.test(number) ? `<a href="tel:${e(number)}"><span>${e(words[10])}</span><strong>${e(phone)}</strong>${arrow}</a>` : `<p>${e(phone)}</p>`);
  }
  return links.length ? `<div class="inrcy-site-contact-links"${compact ? ' data-compact="true"' : ""}>${links.join("")}</div>` : "";
}

/** Finite, semantic markup. All model text is escaped and all media comes from the parsed project. */
export function renderStaticSiteBodyV2(input: { project: SiteGeneratedProject; pageId: SiteGeneratedPageId; urls?: StaticSiteUrls; newsWidget?: StaticSiteNewsWidget | null; contactAction?: string; socialLinks?: SiteSocialLink[] }): string {
  const project = staticSiteProject(input.project), composition = resolveStaticSiteComposition(project, input.pageId);
  const designSystem = resolveSiteDesignSystem(project);
  const prose = (value: string, cssClass = "") => {
    const parts = designSystem || project.editorialVolume ? value.trim().split(paragraphBreak) : [value];
    if (parts.length < 2) return `<p${cssClass ? ` class="${cssClass}"` : ""}>${e(value)}</p>`;
    return `<div class="inrcy-reading${cssClass ? " " + cssClass : ""}">${parts.map(part => `<p>${e(part)}</p>`).join("")}</div>`;
  };
  const readingParts = (value: string) => {
    if (!designSystem || project.editorialVolume !== "long-form-v1" || value.length < 640) return [value,""];
    const [opening,...rest] = value.trim().split(paragraphBreak);
    return [opening,rest.join("\n\n")];
  };
  const newsUrl = staticSiteNewsWidgetUrl(input.newsWidget);
  const { art, page, plan, hero, heroIndex, heroImage, sections, program, programPage, pageOpening, companion } = composition;
  const surfaceStyle = (background: string | undefined) => {
    if (!background) return "";
    const text = foreground(background, project.palette.text);
    return ` data-local-surface="true" style="--block-bg:${background};--block-text:${text};background:var(--block-bg);color:var(--block-text)"`;
  };
  const blockSurface = (section: SiteGeneratedSection | null) => surfaceStyle(section?.presentation?.background);
  const words = language[project.language], urls = input.urls ?? staticSitePreviewUrls(project);
  const links = Object.fromEntries(project.pages.map(item => [item.id, safePageHref(urls[item.id])])) as Record<SiteGeneratedPageId, string>;
  const label = (id: SiteGeneratedPageId): string => {
    const item = project.pages.find(item => item.id === id);
    if (item && "navLabel" in item && typeof item.navLabel === "string" && item.navLabel.trim()) return item.navLabel;
    return staticSiteRouteLabel(project.language, id);
  };
  const anchor = (target: SiteGeneratedPageId, text: string, className = "") => `<a${className ? ` class="${className}"` : ""} href="${e(links[target])}" data-site-page="${target}">${e(text)}${className.includes("cta") ? arrow : ""}</a>`;
  const offerPages = program && page.id === "home" ? project.pages.filter(item => ["services", "service2", "service3"].includes(item.id)) : [];
  const offerSection = offerPages.length === 3 ? sections.find(item => item.section.type === "services") : undefined;
  const firstSection = sections[0]?.section;
  const reading = designSystem ? siteReadingActions(project,page,offerSection?.index) : null;
  const usedTargets = new Set<SiteGeneratedPageId>();
  let firstActionInOpening = false;
  const fragmentAction = (id: string, text: string) => `<a class="inrcy-site-cta" href="#${id}" data-inrcy-unguarded-navigation="true">${e(text)}${arrow}</a>`;
  const cta = (section: SiteGeneratedSection | null, placement: "opening" | "section" = "section") => {
    if (firstActionInOpening && section === firstSection && placement === "section") return "";
    if (section?.cta) {
      const target = section.cta.action === "services" ? "services" : "contact";
      if (reading && offerSection && target === "services" && placement === "opening") {
        const name = offerPages.find(offer => offer.id === target)?.navLabel?.trim();
        if (!name || !section.cta.label.toLocaleLowerCase(project.language).includes(name.toLocaleLowerCase(project.language))) {
          return fragmentAction(`inrcy-section-home-${offerSection.index+1}`,section.cta.label);
        }
      }
      if (designSystem && target === page.id) {
        if (target === "contact") return fragmentAction("inrcy-contact-title",section.cta.label);
        const detail = sections.find(item => item.section !== section);
        const index = detail?.index ?? heroIndex;
        if (index >= 0) return fragmentAction(`inrcy-section-${page.id}-${index+1}`,section.cta.label);
      }
      return anchor(target,section.cta.label,"inrcy-site-cta");
    }
    if (section?.presentation?.hideDefaultCta) return "";
    const index = section ? page.sections.indexOf(section) : -1;
    const decision = reading?.decision;
    if (placement === "section" && decision?.after === index) {
      const {to,verb,title} = decision;
      const content = `<span>${e(verb)}</span> <strong>${e(title)}</strong>${arrow}`;
      if ("section" in to) return `<a class="inrcy-decision-link" href="#inrcy-section-${page.id}-${to.section+1}" data-inrcy-unguarded-navigation="true">${content}</a>`;
      usedTargets.add(to.page);
      return `<a class="inrcy-decision-link" href="${e(links[to.page])}" data-site-page="${to.page}">${content}</a>`;
    }
    const action = placement === "opening" ? reading?.opening : reading?.sectionActions.get(index);
    if (!action) return "";
    if (action.target === "directory" && offerSection) return fragmentAction(`inrcy-section-home-${offerSection.index+1}`,action.label);
    if (action.target === "form") return fragmentAction("inrcy-contact-title",action.label);
    if (action.target === "directory" || !links[action.target]) return "";
    usedTargets.add(action.target);
    return anchor(action.target,action.label,"inrcy-site-cta");
  };
  const brand = project.title.split(/\s[–—|]\s/u)[0].trim();
  const logo = project.visuals?.logo;
  const shell = siteProgramShell(project);
  const shellAttr = shell ? ` data-site-shell="${shell}"` : "";
  const pairBrandName = Boolean(program && logo && logo.width / logo.height <= 1.3);
  // Print a logo-sized intrinsic box so the footer also stays compact before CSS or the image loads.
  const footerLogoScale = logo && shell ? Math.min(1, 172 / logo.width, 46 / logo.height) : 1;
  const brandMarkup = (footer = false) => logo
    ? `<img class="inrcy-site-logo${footer ? ' inrcy-site-logo--footer' : ''}" src="${e(logo.url)}" alt="${pairBrandName && (!footer || shell) ? "" : e(brand)}" width="${footer ? Math.max(1, Math.round(logo.width * footerLogoScale)) : logo.width}" height="${footer ? Math.max(1, Math.round(logo.height * footerLogoScale)) : logo.height}" decoding="async"${footer ? ' loading="lazy"' : ' fetchpriority="high"'}>${pairBrandName && (!footer || shell) ? `<span class="inrcy-brand-name">${e(brand)}</span>` : ""}`
    : `${footer || program ? '' : '<span class="inrcy-site-brand-symbol" aria-hidden="true">' + burst + '</span>'}<span>${e(brand)}</span>`;
  const p = project.palette;
  const editionPalette = designSystem ? siteEditionPalette(p, designSystem.style) : null;
  const soft = editionPalette?.wash ?? siteSurfaceTint(p.background, p.accent);
  const style = `--site-bg:${p.background};--site-surface:${p.surface};--site-text:${foreground(p.background, p.text)};--site-card-text:${foreground(p.surface, p.text)};--site-accent:${p.accent};--site-button-text:${generatedAccentText(p.accent)};--site-tint:${soft};--site-tint-text:${foreground(soft, p.text)}`
    + (editionPalette ? `;--edition-ink:${editionPalette.ink};--edition-reversed:${editionPalette.reversed};--edition-band:${editionPalette.band};--edition-band-text:${editionPalette.bandText};--edition-grain:${editionPalette.bandTexture}` : "");
  // Trusted, optional surface styles stay inside the header subtree. Missing preserves historical bytes.
  const headerBackground = art.headerBackground;
  const headerDeclarations = [
    ...(headerBackground ? [`--site-header-bg:${headerBackground};--site-header-text:${generatedAccentText(headerBackground)};background:var(--site-header-bg);color:var(--site-header-text)`] : []),
    ...(logo?.logoSurface ? [`--site-logo-surface:${logo.logoSurface}`] : []),
  ];
  const headerStyle = headerDeclarations.length ? ` style="${e(headerDeclarations.join(";"))}"` : "";
  const logoRatio = logo ? logo.width / logo.height : 0;
  const logoShape = logo ? ` data-logo-shape="${logoRatio >= 2.8 ? 'wordmark' : logoRatio <= .8 ? 'portrait' : logoRatio <= 1.3 ? 'symbol' : 'signature'}"` : "";
  const mobileHeaderStyle = headerBackground ? ' style="background:var(--site-header-bg);color:var(--site-header-text)"' : "";
  const navigation = (mobile = false) => `<nav class="inrcy-site-nav${mobile ? " inrcy-site-nav--mobile" : " inrcy-site-nav--desktop"}"${mobile ? mobileHeaderStyle : ""} aria-label="${e(words[8])}"><ul>${project.pages.map(item => `<li><a href="${e(links[item.id])}" data-site-page="${item.id}"${item.id === page.id ? ' aria-current="page"' : ""}>${e(label(item.id))}</a></li>`).join("")}</ul></nav>`;
  const designIdentity = project.designIdentity ? ` data-design-identity="${project.designIdentity}"` : "";
  const programIdentity = program ? ` data-program="${program.id}" data-program-version="${program.version}"${designIdentity}` : "";
  const immersiveEdition = designSystem ? designSystem.opening === "immersive" : project.coverStyle === "immersive";
  const cover = immersiveEdition && page.id === "home" && Boolean(pageOpening);
  let html = `<div class="inrcy-site inrcy-site-v2${designSystem ? " isv2" : ""}" data-art-version="2"${designSystem ? ` data-design-system="${designSystem.id}"` : ""}${programIdentity}${immersiveEdition ? ' data-cover-style="immersive"' : ''} data-page="${page.id}" data-art-concept="${art.concept}" data-hero-layout="${hero?.presentation?.heroLayout ?? art.hero}" data-header="${art.header}" data-signature="${art.signature}" data-typography="${art.typography}" data-spacing="${art.spacing}" data-grid="${art.grid}" data-rhythm="${art.rhythm}" data-image-frame="${art.imageFrame}" data-image-position="${art.imagePosition}" data-detail="${art.detail}" lang="${project.language}" style="${e(style)}">`;
  const navMode = project.pages.reduce((sum, item) => sum + Array.from(label(item.id)).length, 0) > 115 ? "menu" : "full";
  const legalLinks = shell || project.legalProfile ? renderSiteLegalDocuments(project, !!newsUrl) : "";
  const contacts = contactMarkup(project, words, true);
  const social = renderSiteSocialLinks(input.socialLinks, project.language, e);
  const immersiveShell = shell && (designSystem || project.coverStyle === "immersive") ? immersiveSiteShell({
    links: project.pages.map(item => ({ id: item.id, label: label(item.id), url: links[item.id] })), current: page.id,
    brand, headerBrand: brandMarkup(), footerBrand: brandMarkup(true), logoShape, logoSurface: logo?.logoSurface,
    menuLabel: words[7], navigationLabel: words[8], offerLabel: words[1], system: designSystem, headerLayout: art.header, backToTop: backToTop[project.language], headerStyle,
    footerStyle: surfaceStyle(project.sharedRegions?.footer?.background), contacts, social, legal: legalLinks,
  }) : null;
  html += `<a class="inrcy-site-skip" href="#inrcy-site-main">${e(words[6])}</a>`;
  html += immersiveShell?.header ?? `<header class="inrcy-site-header"${shell ? ' id="inrcy-site-header" tabindex="-1"' : ""}${shellAttr} data-nav-mode="${navMode}"${headerStyle}><a class="inrcy-site-brand" href="${e(links.home)}" data-site-page="home" data-has-logo="${Boolean(logo)}"${logoShape}>${brandMarkup()}</a>${navigation()}<details class="inrcy-site-mobile-menu" data-site-menu><summary>${e(words[7])}${plus}</summary>${navigation(true)}</details></header>`;
  const opening = pageOpening ? "program" : program && hero?.presentation?.heroLayout ? "lead" : plan.opening;
  const frame = pageOpening && programPage ? ` data-page-opening="${pageOpening}" data-crop="${programPage.crop}"` : "";
  const kicker = hero && hero.title !== page.title ? hero.title : page.id === "home" ? brand : label(page.id);
  const headingText = hero?.presentation?.heroHeading ?? page.title;
  const contactOpening = page.id === "contact" && Boolean(designSystem);
  const heading = contactOpening
    ? hero && hero.title !== headingText ? `<h2>${e(hero.title)}</h2>` : ""
    : (program && kicker.toLocaleLowerCase() === headingText.toLocaleLowerCase() ? "" : `<p class="inrcy-site-kicker">${e(kicker)}</p>`) + `<h1>${e(headingText)}</h1>`;
  const [lead, openingTail] = readingParts(hero?.body || (program && page.id !== "home" ? "" : project.tagline));
  const standaloneAction = () => {
    if (reading && !hero && firstSection?.cta && page.id !== "contact" && page.id !== "faq") {
      firstActionInOpening = true;
      return cta(firstSection,"opening");
    }
    return cta(hero,"opening");
  };
  const introduction = () => {
    const text = lead || !program ? prose(lead, "inrcy-site-lead") : "";
    const points = hero?.items.length ? `<ul class="inrcy-site-intro-points">${hero.items.map(item => `<li>${e(item)}</li>`).join("")}</ul>` : "";
    const action = standaloneAction();
    return text + (designSystem ? action + points : points + action);
  };
  html += designSystem
    ? `<main id="inrcy-site-main" tabindex="-1" data-print-edition="${designSystem.id}" style="${e(sitePrintVariables(p,designSystem))}">`
    : '<main id="inrcy-site-main" tabindex="-1">';
  const articleOpening = project.editorialVolume === "long-form-v1" && designSystem && page.id !== "home" && !hero
    && firstSection && !firstSection.presentation?.layout && !firstSection.presentation?.density;
  const directContact = !contactOpening && !articleOpening && pageOpening === "contact" ? contactMarkup(project, words) : "";
  const questionIndex = renderSiteQuestionIndex(designSystem, page, words[8], project.editorialVolume === "long-form-v1");
  if (contactOpening) {
    const navLabel = label("contact");
    const eyebrow = navLabel.toLocaleLowerCase() !== headingText.toLocaleLowerCase() ? `<p class="inrcy-site-kicker">${e(navLabel)}</p>` : "";
    html += `<div class="inrcy-contact-opening"><header class="inrcy-contact-heading">${eyebrow}<h1>${e(headingText)}</h1></header>${renderSiteContactForm(project,input.contactAction)}${contacts}${designSystem && project.editorialVolume === "long-form-v1" ? correspondenceArt(designSystem.style) : ""}</div>`;
  }
  // An authored hero remains a fully editable block below the contact desk.
  if (contactOpening ? hero : !articleOpening) {
  const systemHome = designSystem && page.id === "home" && !cover && !hero?.presentation?.heroLayout && pageOpening;
  const signedCover = designSystem && (systemHome || cover) && project.editorialVolume === "long-form-v1";
  const titleSize = signedCover ? ` data-cover-title="${coverTitleSize(headingText)}"` : "";
  if (systemHome) {
    const id = heroIndex >= 0 ? ` id="inrcy-section-home-${heroIndex + 1}" data-consumed-section="${heroIndex}"` : "";
    const gallery = [heroImage, companion].filter((photo): photo is SiteGeneratedImage => !!photo);
    const plates = gallery.map((photo, position) => imageMarkup(photo, words[11], position === 0)).join("");
    const text = introduction();
    const mark = signedCover && !hero?.presentation?.background ? coverEngraving(designSystem.id) : "";
    html += `<div class="inrcy-system-opening" data-system-opening="${designSystem.opening}" data-has-image="${gallery.length > 0}"${id}${blockSurface(hero)}><div class="inrcy-system-heading"${titleSize}>${heading}${mark}</div><div class="inrcy-system-text">${text}</div>${plates ? `<div class="inrcy-system-plates">${plates}</div>` : ""}`;
  } else {
    html += `<div class="inrcy-site-intro${cover ? " inrcy-cover" : ""}"${blockSurface(hero)} data-opening="${opening}"${frame} data-has-image="${Boolean(heroImage)}"${heroIndex >= 0 ? ` id="inrcy-section-${page.id}-${heroIndex + 1}" data-consumed-section="${heroIndex}"` : ""}><div class="${cover ? "inrcy-cover-copy" : "inrcy-site-intro-copy"}"${titleSize}>`;
    if (cover) html += heading + (lead ? prose(lead, "inrcy-cover-lead") : "")
      + (designSystem ? standaloneAction() : cta(hero) || anchor("services", label("services"), "inrcy-site-cta"))
      + (hero?.items.length ? `<ul class="inrcy-site-intro-points">${hero.items.map(text => `<li>${e(text)}</li>`).join("")}</ul>` : "") + "</div>";
    else {
      const intro = introduction();
      html += pageOpening ? `<div class="inrcy-program-heading">${heading}</div>${intro ? `<div class="inrcy-program-deck">${intro}</div>` : ""}</div>` : heading + intro + "</div>";
    }
    if (heroImage && cover) html += imageMarkup(heroImage, words[11], "cover");
    else if (heroImage) {
      const offerPage = pageOpening === "services" || pageOpening === "service2" || pageOpening === "service3";
      const widePair = program?.version === 2 && offerPage && companion && [heroImage, companion].every(image => image.source === "upload" && image.width > image.height);
      const enlarge = widePair ? words[14] : undefined;
      const picture = imageMarkup(heroImage, words[11], true, undefined, enlarge);
      html += pageOpening ? `<div class="inrcy-program-art" data-paired="${Boolean(companion)}"${widePair ? ' data-wide-pair' : ""}>${picture}${companion ? imageMarkup(companion, words[11], false, undefined, enlarge) : ""}</div>` : picture;
    }
  }
  html += directContact;
  if (openingTail) html += `<div class="inrcy-opening-tail">${prose(openingTail)}</div>`;
  if (systemHome && !hero?.items.length) html += homeContents(designSystem, page, project.language);
  html += `${!program && plan.opening === 'lead' && art.signature !== 'quiet' ? '<span class="inrcy-site-hero-signature" aria-hidden="true">' + burst + '</span>' : ''}</div>`;
  html += questionIndex;
  }
  const showChapters = page.id === "home" && (!program || !offerSection && (program.id === "offer-collection" || program.id === "decision-guide"));
  const chapters = showChapters ? project.pages.filter(item => !['home', 'contact', 'faq', 'about', 'area', 'approach'].includes(item.id)).slice(0, 3) : [];
  if (chapters.length) html += `<nav class="inrcy-site-chapters" aria-label="${e(words[8])}">${chapters.map((item, index) => `<a href="${e(links[item.id])}" data-site-page="${item.id}"><span class="inrcy-site-chapter-number" aria-hidden="true">${String(index + 1).padStart(2, '0')}</span><span>${e(label(item.id))}</span>${arrow}</a>`).join('')}</nav>`;
  const illustrated = project.editorialVolume === "long-form-v1";
  const signedEdition = Boolean(illustrated && designSystem);
  const pairedStart = signedEdition ? facingChapters(page.id, sections) : -1;
  const accents = sections.filter(({section,index}) => index !== sections[0].index && index !== offerSection?.index
    && (pairedStart < 0 || index < pairedStart || index > pairedStart + 1)
    && !section.presentation?.background && !section.presentation?.layout && !section.presentation?.density
    && section.type !== "cta" && section.type !== "contact");
  const accentSection = page.id !== "faq" && sections.length >= 3 ? accents[Math.floor(accents.length / 2)] : undefined;
  const chapterIndex = illustrated && designSystem ? visualChapterIndex(page.id, sections, project.language, designSystem) : "";
  const opensWithChapters = Boolean(articleOpening && chapterIndex);
  const mapIsSubsection = illustrated && (!articleOpening || opensWithChapters || firstSection?.title !== page.title);
  const territory = page.id === "area" ? renderSiteAreaMap(project, mapIsSubsection ? "h3" : "h2") : "";
  html += `${illustrated ? "" : territory}<div class="inrcy-site-sections">`;
  if (opensWithChapters) html += `<header class="inrcy-chapter-opening"><div><h1>${e(page.title)}</h1>${cta(firstSection,"opening")}</div>${chapterIndex}</header>`;
  let renderedContacts = contactOpening || Boolean(directContact), renderedVideo = false, renderedNews = false;
  const finalCtaIndex = sections.reduce((found, item) => item.section.type === "cta" ? item.index : found, -1);
  const newsMarkup = () => {
    if (renderedNews || page.id !== "home" || !newsUrl) return "";
    renderedNews = true;
    const newsTitle = project.sharedRegions?.news?.title ?? words[12];
    return `<section class="inrcy-site-news"${surfaceStyle(project.sharedRegions?.news?.background)} aria-labelledby="inrcy-site-news-title"><div class="inrcy-section-heading"><h2 id="inrcy-site-news-title">${e(newsTitle)}</h2></div><iframe id="inrcy-site-news" src="${e(newsUrl)}" title="${e(newsTitle + " — " + brand)}" loading="lazy" sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox" referrerpolicy="no-referrer" width="1200" height="560"></iframe></section>`;
  };
  const videoMarkup = () => {
    if (renderedVideo || page.id !== "home" || !project.video) return "";
    renderedVideo = true;
    const video = project.video;
    return `<figure class="inrcy-site-video"><video src="${e(video.url)}" controls playsinline preload="metadata" width="${video.width}" height="${video.height}" aria-label="${e(video.alt)}"></video><figcaption>${e(video.alt)}</figcaption></figure>`;
  };
  for (const item of sections) {
    if (item.index === pairedStart) html += '<div class="inrcy-editorial-pair">';
    if (!articleOpening && chapterIndex && item === sections[0]) html += chapterIndex;
    if (item.index === finalCtaIndex) html += videoMarkup() + newsMarkup();
    const { section, index, density, images } = item;
    const automaticSurface = Boolean(editionPalette && !section.presentation?.background && !section.presentation?.layout && !section.presentation?.density);
    const surfaceAttr = automaticSurface ? ` data-edition-surface="${item === accentSection ? "band" : "flow"}"` : "";
    const questionTarget = questionIndex ? ` id="inrcy-question-${index + 1}"` : "";
    const feature = illustrated && designSystem && !section.presentation?.layout && !section.presentation?.density ? readingBlockLayout(designSystem,page.id,index) : null;
    const drawing = illustrated && page.id === "area" && index === 0 && !section.presentation?.imageIds ? territory : "";
    const layout: SiteCompositionLayout = page.id === "faq" ? "accordion" : section.type === "contact" ? "contact" : item.layout;
    const opensPage = Boolean(feature && articleOpening && !contactOpening && !opensWithChapters && item === sections[0]);
    const subheading = opensPage && layout !== "accordion" && section.title === page.title ? "h2" : "h3";
    const defaultScene = !designSystem || item.layout === systemBlockLayout(designSystem, index, section.type, item.layout)
      && density === programPage?.blocks[index]?.density;
    const scene = !illustrated && immersiveEdition && defaultScene && layout !== "accordion" && !section.presentation?.layout && !section.presentation?.density;
    const automaticCarousel = !section.presentation?.layout && layout !== 'diptych' && layout !== 'index'
      && (layout === 'showcase' && art.concept === 'immersive' || art.rhythm === 'progressive' && index % 2 === 0);
    // A series explicitly selected for an editorial story stays together on its own track.
    const editorialSeries = feature && item !== offerSection && !drawing && ["story", "values", "process"].includes(section.type) && images.length > 1;
    const carousel = images.length > 1 && !scene && (item.layout === 'carousel' || automaticCarousel || editorialSeries);
    const colorBlock = section.presentation?.background ? 'local' : layout === 'accordion' || layout === 'inset' || layout === 'statement' && art.signature === 'contrast' ? 'plain'
      : index % 3 === 2 && art.signature !== 'quiet' ? 'accent' : index % 3 === 1 ? 'tint' : 'plain';
    const adjusted = project.designIdentity && (section.presentation?.layout || section.presentation?.density) ? ' data-local-layout="true"' : '';
    // Every chapter can be addressed directly from the site's local navigation.
    const focusTarget = designSystem ? ' tabindex="-1"' : "";
    const attrs = `class="${scene ? "inrcy-edition-scene" : "inrcy-project-section"}" id="inrcy-section-${page.id}-${index + 1}" data-section="${section.type}" data-layout="${layout}" data-density="${density}"${adjusted} data-has-media="${images.length > 0}" data-items="${section.items.length}" data-color-block="${colorBlock}" data-photo-flow="${carousel ? 'carousel' : 'mosaic'}"${surfaceAttr}${blockSurface(section)}${focusTarget}`;
    const autoReading = designSystem && !section.presentation?.layout && !section.presentation?.density;
    const sectionProse = autoReading ? (value: string) => renderSiteReadingBody(value, prose) : prose;
    const body = sectionProse(section.body);
    const cards = section.type === "services" && (layout === "cards" || layout === "bento");
    const method = renderSiteMethod(designSystem, section, project.language, prose, subheading);
    const comparison = designSystem && item !== offerSection ? offerComparison(section, prose, subheading) : "";
    const readingList = autoReading && !method && !comparison && item !== offerSection ? renderSiteReadingList(section.items, prose) : "";
    let items = method || comparison || readingList || (section.items.length ? `<${layout === "steps" ? "ol" : "ul"} class="inrcy-section-items">${section.items.map((text, position) => {
      const number = layout === "steps" || layout === "bento" ? `<span class="inrcy-section-number" aria-hidden="true">${String(position + 1).padStart(2, "0")}</span>` : "";
      const label = designSystem && cards ? siteItemHeading(text) : null;
      const content = label ? `<${subheading}>${e(label[1])}</${subheading}>${prose(label[2])}`
        : cards && (!designSystem || text.length <= 96) ? `<${subheading}>${e(text)}</${subheading}>` : prose(text);
      return `<li>${number}${content}</li>`;
    }).join("")}</${layout === "steps" ? "ol" : "ul"}>` : "");
    const shownInOffers = new Set<string>();
    const illustratedDirectory = Boolean(feature && item === offerSection && images.length >= offerPages.length);
    if (item === offerSection) {
      const entries = offerPages.map((offer, position) => {
        const name = label(offer.id), text = section.items[position] ?? "";
        const rest = text.slice(name.length);
        const hasLabel = text.toLowerCase().startsWith(name.toLowerCase()) && (!rest || /^\s*[:–—-]\s*/u.test(rest));
        const detail = hasLabel ? rest.replace(/^\s*[:–—-]\s*/u, "") : text;
        if (scene || designSystem) {
          // A manual selection on this directory supersedes the destination's approved visual.
          const target = section.presentation?.imageIds || illustratedDirectory ? null : resolveStaticSiteComposition(project, offer.id);
          const candidates = target ? [target.heroImage, target.companion, ...target.sections.flatMap(block => block.images)] : [images[position]];
          const picture = candidates.find(image => image && !shownInOffers.has(image.id));
          if (picture) shownInOffers.add(picture.id);
          const titleId = `inrcy-offer-${offer.id}`;
          const caption = detail || (offer.title !== name ? offer.title : "");
          if (designSystem) {
            const tone = editionPalette!.marks[position];
            return `<li><a class="inrcy-offer-card" style="--offer-rule:${tone}" href="${e(links[offer.id])}" data-site-page="${offer.id}" aria-labelledby="${titleId}">${picture ? imageMarkup(picture,words[11]) : ""}<h3 id="${titleId}"><strong>${e(name)}</strong></h3>${caption ? `<span class="inrcy-offer-caption">${e(caption)}</span>` : ""}<span class="inrcy-offer-link" aria-hidden="true">${e(reading!.card)}${arrow}</span></a></li>`;
          }
          return `<li><a href="${e(links[offer.id])}" data-site-page="${offer.id}" aria-labelledby="${titleId}">${picture ? imageMarkup(picture, words[11]) : ""}<strong id="${titleId}">${e(name)}${arrow}</strong>${caption ? `<span>${e(caption)}</span>` : ""}</a></li>`;
        }
        const thumb = illustratedDirectory ? imageMarkup(images[position],words[11]) : "";
        return `<li><a href="${e(links[offer.id])}" data-site-page="${offer.id}">${thumb}<strong>${e(name)}</strong>${arrow}${detail ? `<span>${e(detail)}</span>` : ""}</a></li>`;
      });
      const directoryView = illustrated && designSystem && !section.presentation?.layout && !section.presentation?.density ? offerDirectoryView(designSystem) : null;
      items = `<ul class="${scene ? "inrcy-edition-offers" : "inrcy-section-items inrcy-program-offers"}"${directoryView ? ` data-offer-view="${directoryView}"` : ""}>${entries.join("")}${section.items.slice(3).map(text => `<li><p>${e(text)}</p></li>`).join("")}</ul>`;
    }
    const target = (position: number) => `inrcy-photo-${page.id}-${index + 1}-${position + 1}`;
    const mediaImages = feature && shownInOffers.size ? images.filter(image => !shownInOffers.has(image.id)) : images;
    const hasCarousel = carousel && mediaImages.length > 1;
    let photos = mediaImages.map((image, position) => imageMarkup(image, words[11], false, hasCarousel ? target(position) : undefined)).join('');
    if (feature && mediaImages.length === 1 && section.type === "story" && page.id !== "faq" && page.id !== "contact") {
      photos = detailView(photos, project.language, `inrcy-detail-${page.id}-${index + 1}`, section.title);
    }
    const track = hasCarousel ? `<div class="inrcy-section-track" tabindex="0" role="region" aria-label="${e(section.title + ' — ' + words[13])}">${photos}</div>` + siteGalleryControls(mediaImages, target, words[13], designSystem) : photos;
    const media = drawing || (mediaImages.length ? `<div class="inrcy-section-media${hasCarousel ? ' inrcy-section-media--carousel' : ''}" data-image-count="${mediaImages.length}" data-gallery-layout="${hasCarousel ? 'carousel' : mediaImages.length > 1 ? 'mosaic' : 'single'}">${track}</div>` : "");
    if (feature) {
      const surface = section.presentation?.background ?? (item === accentSection ? editionPalette!.band : p.background);
      const articleInk = !section.presentation?.background && item === accentSection ? editionPalette!.bandText : foreground(surface,p.text);
      const hasContact = layout === "contact" && !renderedContacts;
      const art = media ? `<div class="inrcy-article-art">${media}</div>` : "";
      const ratio = mediaImages.length === 1 ? mediaImages[0].width / mediaImages[0].height : 1;
      const frame = !art ? "text" : drawing ? "map" : mediaImages.length > 1 ? "gallery" : ratio < .9 ? "portrait" : ratio >= 1.8 ? "wide" : "landscape";
      const paragraphs = section.body.trim().split(paragraphBreak).filter(Boolean);
      // When a single long paragraph supplies all of the copy, the first sentences
      // can accompany the image while the rest continues at the regular measure.
      if (art && paragraphs[0]?.length > 1000 && !paragraphs[0].includes("\n")) {
        const sentences = textSentenceSegments(paragraphs[0], project.language);
        const boundary = Array.from(sentences).find(sentence => sentence.index >= 300 && sentence.index <= 850)?.index;
        if (boundary) paragraphs.splice(0,1,paragraphs[0].slice(0,boundary).trim(),paragraphs[0].slice(boundary).trim());
      }
      const first = art || opensPage && layout !== "accordion" ? paragraphs.shift() ?? "" : paragraphs.splice(0).join("\n\n");
      const alongside: string[] = [];
      let characters = first.length;
      const measure = frame === "portrait" ? 1460 : frame === "map" || frame === "gallery" ? 900 : 720;
      while (paragraphs.length && characters + paragraphs[0].length <= measure) {
        const next = paragraphs.shift()!;
        alongside.push(next); characters += next.length;
      }
      const continuation = paragraphs.join("\n\n");
      const tailAction = opensPage || opensWithChapters && item === sections[0] ? "" : cta(section);
      // A standalone action belongs at the end of the copy, even when the
      // illustration is in the left column. Keep longer continuations in order.
      const byCopy = art && !drawing && !continuation && !items && !hasContact && !section.presentation?.background
        && page.id !== "contact" && layout !== "accordion" && first.length <= 1000 ? tailAction : "";
      const tailContent = (continuation ? sectionProse(continuation) : "") + items + (byCopy ? "" : tailAction) + (hasContact ? contactMarkup(project,words) : "");
      const tail = tailContent ? `<div class="inrcy-article-tail">${tailContent}</div>` : "";
      const block = `class="inrcy-article${opensPage ? " inrcy-article-opening" : ""}" id="inrcy-section-${page.id}-${index+1}" data-section="${section.type}" data-reading-layout="${feature}" data-illustrated="${Boolean(art)}"${focusTarget}${surfaceAttr}${illustratedDirectory ? ' data-offer-directory' : ''}${section.presentation?.background ? ' data-local-surface="true"' : ""} style="--article-bg:${surface};--article-text:${articleInk}"`;
      const title = `<h2>${e(section.title)}</h2>`;
      const opener = opensPage ? `<h1>${e(page.title)}</h1>` : "";
      const heading = layout === "accordion" ? "" : opensPage ? `<header class="inrcy-article-heading">${opener}${section.title === page.title ? "" : title}</header>` : title;
      const side = ["left","portrait","panorama"].includes(feature) && !opensPage ? "start" : "end";
      const size = section.body.length < 430 ? "short" : section.body.length > 800 ? "long" : "medium";
      // If the author provided one very long sentence, let it flow around the
      // image rather than break their sentence or reserve a whole empty column.
      const wrapArt = Boolean(art && first.length > 1000 && !section.presentation?.mediaSide);
      const firstText = section.type === "cta" ? renderSiteQuotedLead(first, sectionProse) : sectionProse(first);
      const copy = `<div class="inrcy-article-copy">${heading}${wrapArt ? art : ""}${first ? firstText : ""}${opensPage ? cta(section,"opening") : ""}</div>`;
      const more = alongside.length ? `<div class="inrcy-article-more">${sectionProse(alongside.join("\n\n"))}${byCopy}</div>`
        : byCopy ? `<div class="inrcy-article-action">${byCopy}</div>` : "";
      const grid = `<div class="inrcy-article-grid" data-frame="${frame}" data-side="${side}" data-copy-length="${size}"${wrapArt ? " data-wrap-art" : ""}>${copy}${wrapArt ? "" : art}${more}</div>`;
      html += layout === "accordion" ? `<section ${block}>${opener}${opensPage ? questionIndex : ""}<details class="inrcy-site-answer" open><summary${questionTarget}>${title}${plus}</summary>${grid}${tail}</details></section>`
        : `<section ${block}>${grid}${tail}</section>`;
      if (hasContact) renderedContacts = true;
    } else if (scene) {
      const closing = section.type === "cta" || section.type === "contact";
      const format = item === offerSection ? "offers" : closing ? "close" : page.id === "service2" ? "gallery" : page.id === "service3" ? "reverse" : "feature";
      const tone = closing ? "brand" : item === offerSection ? "ink" : (index + (page.id === "home" ? 2 : page.id === "service3" ? 1 : 0)) % 3 === 1 ? "ink" : index % 3 === 2 ? "tint" : "paper";
      const photos = images.filter(image => !shownInOffers.has(image.id));
      const plate = photos.length ? `<div class="inrcy-edition-plates">${photos.map(image => imageMarkup(image, words[11])).join("")}</div>` : "";
      const list = method || comparison || readingList || (item === offerSection ? items : section.items.length ? `<${section.type === "process" ? "ol" : "ul"} class="inrcy-edition-list">${section.items.map(value => `<li>${e(value)}</li>`).join("")}</${section.type === "process" ? "ol" : "ul"}>` : "");
      const closesContactPage = page.id === "contact" && closing && item === sections[sections.length - 1];
      const showContactLinks = !renderedContacts && (closesContactPage || layout === "contact");
      const contact = showContactLinks || closesContactPage && !designSystem ? contactMarkup(project, words) : "";
      const endOfOffer = !designSystem && ["services", "service2", "service3"].includes(page.id) && item === sections[sections.length - 1] && !page.sections.some(block => block.cta?.action === "contact");
      const action = (page.id === "contact" && !contactOpening && section.cta?.action === "contact" ? "" : cta(section))
        + (endOfOffer ? anchor("contact", label("contact"), "inrcy-site-cta") : "");
      html += `<section ${attrs} data-scene="${format}" data-tone="${tone}"><div class="inrcy-edition-copy"><h2>${e(section.title)}</h2>${body}${action}</div>${item === offerSection ? list + plate : plate + list}${contact}</section>`;
      if (contact) renderedContacts = true;
    } else if (layout === "accordion") {
      const rich = project.editorialVolume === "long-form-v1" || designSystem && paragraphBreak.test(section.body);
      const disclosure = rich ? " open" : ` name="inrcy-faq-${page.id}"`;
      html += `<section ${attrs}><details class="inrcy-site-answer"${disclosure}><summary${questionTarget}><h2>${e(section.title)}</h2>${plus}</summary><div class="inrcy-site-answer-body">${body}${items}${cta(section)}${media}</div></details></section>`;
    } else if (layout === "diptych" || layout === "index") {
      const copy = `<div class="inrcy-section-heading"><h2>${e(section.title)}</h2>${body}${cta(section)}</div>`;
      html += `<section ${attrs}>${copy}${layout === "diptych" ? media + items : items + media}</section>`;
    } else if (layout === "showcase" || layout === "carousel") {
      const copy = `<div class="inrcy-section-copy"><h2>${e(section.title)}</h2>${body}${items}${cta(section)}</div>`;
      html += `<section ${attrs}>${carousel ? copy + media : media + copy}</section>`;
    } else if (layout === "contact") {
      html += `<section ${attrs}><div class="inrcy-section-copy"><h2>${e(section.title)}</h2>${body}${cta(section)}</div>${!renderedContacts ? contactMarkup(project, words) : ""}${items}${media}</section>`;
      renderedContacts = true;
    } else if (layout === "split") {
      html += `<section ${attrs}><header class="inrcy-section-heading"><h2>${e(section.title)}</h2></header><div class="inrcy-section-copy">${body}${cta(section)}</div>${media}${items}</section>`;
    } else {
      html += `<section ${attrs}><div class="inrcy-section-heading"><h2>${e(section.title)}</h2>${body}${cta(section)}</div>${media}${items}</section>`;
    }
    if (pairedStart >= 0 && index === pairedStart + 1) html += "</div>";
    if ((pairedStart < 0 || index !== pairedStart) && (["showcase", "carousel"].includes(plan.layouts[index]) || section.type === "story")) html += videoMarkup();
  }
  html += videoMarkup() + newsMarkup();
  if (page.id === "contact" && !renderedContacts) html += `<section class="inrcy-project-section" data-layout="contact"><h2>${e(words[5])}</h2>${contactMarkup(project, words)}</section>`;
  const hasOfferNavigation = page.id === "home" && Boolean(offerSection || !hero?.cta && (cover || pageOpening && !hero?.presentation?.heroLayout));
  html += "</div>" + (designSystem ? renderSiteRelatedPages(project,page,anchor,hasOfferNavigation,usedTargets) : "");
  if (immersiveShell) return html + "</main>" + immersiveShell.footer + "</div>";
  const footerUtility = shell
    ? `<div class="inrcy-site-colophon inrcy-site-footer-utility">${legalLinks}<a href="#inrcy-site-header">${e(backToTop[project.language])}<span aria-hidden="true"> ↑</span></a></div>`
    : `<div class="inrcy-site-colophon"><span>${e(brand)}</span><span>iNrCy</span>${legalLinks}</div>`;
  html += `</main><footer class="inrcy-site-footer"${shellAttr}${surfaceStyle(project.sharedRegions?.footer?.background)}><div class="inrcy-site-footer-brand"><a href="${e(links.home)}" data-site-page="home" data-has-logo="${Boolean(logo)}">${brandMarkup(true)}</a><p>${e(project.tagline)}</p></div><div class="inrcy-site-footer-nav"><p class="inrcy-site-kicker">${e(words[8])}</p><ul>${project.pages.map(item => `<li>${anchor(item.id, label(item.id))}</li>`).join("")}</ul></div><div class="inrcy-site-footer-contact">${contacts || (shell && page.id !== "contact" ? anchor("contact", label("contact")) : "")}</div>${social}${footerUtility}</footer></div>`;
  return html;
}
