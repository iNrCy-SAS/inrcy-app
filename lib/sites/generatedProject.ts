import { BLOCK_STYLE_KEYS, readBlockAppearance } from "./siteBlockAppearance";
import type { SiteGeneratedProject, SiteGeneratedPage, SiteGeneratedSection, SiteGenerationResult, SiteGeneratedImage, SiteBlockTarget } from "@/lib/sites/generationContracts";
import { parseSiteArtDirection, SITE_ART_V2_CHOICES, SITE_ART_V2_DENSITY, SITE_ART_V2_LAYOUTS } from "./siteArtDirection";
import type { SiteBlockPresentation, SiteSharedRegions } from "./generationContracts";
import { parseSiteImportSource } from "./siteImportProvenanceContracts";
import { parseSiteProgramReference } from "./siteCreationPrograms";
import { isSiteDesignIdentity } from "./siteDesignIdentity";
import { siteDesignSystemFor } from "./siteDesignSystems";
import { parseSiteLegalProfile } from "./siteLegalProfile";
import { SITE_LONG_FORM_SECTION_LIMITS } from "./siteProjectLimits";

const legacyPageIds = new Set(["home", "services", "about", "approach", "faq", "contact"]);
const pageIds = new Set([...legacyPageIds, "service2", "service3", "area"]);
const sectionTypes = new Set(["hero", "services", "story", "values", "process", "contact", "cta"]);
const actions = new Set(["contact", "services", "quote", "booking"]);
const languages = new Set(["fr", "en", "de", "es", "it", "nl", "pt", "th", "zh", "tr"]);
const tones = new Set(["serious", "warm", "fun", "premium", "direct"]);
const designs = new Set(["editorial", "organic", "bold", "precise", "studio"]);
const object = (value: unknown): Record<string, unknown> | null => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const text = (value: unknown, max: number, min = 0): value is string => typeof value === "string" && value.length >= min && value.length <= max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value);
const metaText = (value: unknown, max: number): value is string => text(value, max, 1) && !!value.trim() && !/[<>\r\n\u202a-\u202e\u2066-\u2069]/u.test(value);
/** Mirrored in siteImagePolicy.ts and PHP; one fixed application storage origin, no URL normalization shortcuts. */
const imageUrl = /^https:\/\/jksufvtiyoexnouzlpdp\.supabase\.co\/storage\/v1\/object\/public\/booster\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\/site-assets\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\.webp$/u;
const videoUrl = /^https:\/\/jksufvtiyoexnouzlpdp\.supabase\.co\/storage\/v1\/object\/public\/booster\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\/site-assets\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\.mp4$/u;
function parseVideo(value: unknown): NonNullable<SiteGeneratedProject["video"]> | null {
  const raw = object(value), match = typeof raw?.url === "string" && raw.url.length <= 300 ? videoUrl.exec(raw.url) : null;
  if (!raw || typeof raw.id !== "string" || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu.test(raw.id) || !match || match[2] !== raw.id.toLowerCase()
    || !metaText(raw.alt, 200) || !Number.isInteger(raw.width) || Number(raw.width) < 1 || Number(raw.width) > 1920 || !Number.isInteger(raw.height) || Number(raw.height) < 1 || Number(raw.height) > 1920
    || typeof raw.durationSeconds !== "number" || !Number.isFinite(raw.durationSeconds) || raw.durationSeconds < .01 || raw.durationSeconds > 90
    || Math.abs(raw.durationSeconds * 100 - Math.round(raw.durationSeconds * 100)) > .0000001 || raw.source !== "upload") return null;
  return { id: raw.id.toLowerCase(), url: raw.url as string, alt: raw.alt, width: raw.width as number, height: raw.height as number, durationSeconds: Math.round(raw.durationSeconds * 100) / 100, source: "upload" };
}
function parseVisuals(value: unknown): NonNullable<SiteGeneratedProject["visuals"]> | null {
  const raw = object(value);
  if (!raw || !Object.hasOwn(raw, "hero") || !Array.isArray(raw.gallery) || raw.gallery.length > 49) return null;
  const ids = new Set<string>(); let account: string | null = null;
  const image = (value: unknown): NonNullable<NonNullable<SiteGeneratedProject["visuals"]>["hero"]> | null => {
    const item = object(value), match = typeof item?.url === "string" && item.url.length <= 300 ? imageUrl.exec(item.url) : null;
    if (!item || typeof item.id !== "string" || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu.test(item.id) || !match || match[2] !== item.id.toLowerCase()
      || account !== null && account !== match[1] || ids.has(item.id.toLowerCase()) || !Number.isInteger(item.width) || Number(item.width) < 1 || Number(item.width) > 1920
      || !Number.isInteger(item.height) || Number(item.height) < 1 || Number(item.height) > 1920 || !metaText(item.alt, 200) || !["ai", "upload"].includes(String(item.source))) return null;
    account = match[1]; ids.add(item.id.toLowerCase());
    return { id: item.id.toLowerCase(), url: item.url as string, width: item.width as number, height: item.height as number, alt: item.alt, source: item.source as "ai" | "upload" };
  };
  const hero = raw.hero === null ? null : image(raw.hero); if (raw.hero !== null && !hero) return null;
  const gallery: SiteGeneratedImage[] = [];
  for (const rawImage of raw.gallery) { const parsed = image(rawImage); if (!parsed) return null; gallery.push(parsed); }
  const logo = Object.hasOwn(raw, "logo") ? image(raw.logo) : undefined;
  if (Object.hasOwn(raw, "logo") && (!logo || logo.source !== "upload")) return null;
  const surface = object(raw.logo)?.logoSurface;
  if (surface !== undefined) {
    if (!logo || typeof surface !== "string" || !/^#[a-f0-9]{6}$/iu.test(surface)) return null;
    logo.logoSurface = surface;
  }
  const blockOnlyIds = raw.blockOnlyIds;
  if (Object.hasOwn(raw,"blockOnlyIds") && (!Array.isArray(blockOnlyIds) || !blockOnlyIds.length || blockOnlyIds.length > gallery.length
    || new Set(blockOnlyIds).size !== blockOnlyIds.length || blockOnlyIds.some(id => !gallery.some(photo => photo.id === id)))) return null;
  return { hero, gallery, ...(logo ? { logo } : {}), ...(Array.isArray(blockOnlyIds) ? { blockOnlyIds:[...blockOnlyIds] as string[] } : {}) };
}

export function withSiteBlockImage(project: SiteGeneratedProject, target: Pick<SiteBlockTarget,"pageId"|"sectionIndex">, image: SiteGeneratedImage | null): SiteGeneratedProject | null {
  const page = project.pages.find(item => item.id === target.pageId), section = page?.sections[target.sectionIndex];
  if (project.artDirection?.version !== 2 || !page || !section) return null;
  const pages = project.pages.map(current => current !== page ? current : {...current,sections:current.sections.map(block =>
    block !== section ? block : {...block,presentation:{...block.presentation,imageIds:image?[image.id]:[]}})});
  const visuals = project.visuals ?? {hero:null,gallery:[]}, exclusive = new Set(visuals.blockOnlyIds);
  let gallery = visuals.gallery;
  if (image && image.id !== visuals.hero?.id && !gallery.some(photo => photo.id === image.id)) {
    gallery = [...gallery,image]; exclusive.add(image.id);
  }
  const used = new Set(pages.flatMap(item => item.sections.flatMap(block => block.presentation?.imageIds ?? [])));
  gallery = gallery.filter(photo => !exclusive.has(photo.id) || used.has(photo.id));
  const blockOnlyIds = [...exclusive].filter(id => used.has(id));
  const updated = {...visuals,gallery}; delete updated.blockOnlyIds;
  return parseGeneratedSite({...project,pages,...(project.visuals || image ? {visuals:{...updated,...(blockOnlyIds.length?{blockOnlyIds}:{})}}:{})});
}

function parseSharedRegions(value: unknown): SiteSharedRegions | null {
  const regions = object(value);
  if (!regions || !Object.keys(regions).length || Object.keys(regions).some(key => key !== "footer" && key !== "news")) return null;
  const result: SiteSharedRegions = {};
  const hex = (color: unknown): color is string => typeof color === "string" && /^#[a-f0-9]{6}$/iu.test(color);
  if (Object.hasOwn(regions, "footer")) {
    const footer = object(regions.footer);
    if (!footer || Object.keys(footer).length !== 1 || !hex(footer.background)) return null;
    result.footer = { background: footer.background };
  }
  if (Object.hasOwn(regions, "news")) {
    const news = object(regions.news);
    if (!news || !Object.keys(news).length || Object.keys(news).some(key => key !== "background" && key !== "title")
      || Object.hasOwn(news, "background") && !hex(news.background) || Object.hasOwn(news, "title") && !metaText(news.title, 120)) return null;
    result.news = { ...(news.background ? { background: news.background as string } : {}), ...(news.title ? { title: news.title as string } : {}) };
  }
  return result;
}
function parseBlockPresentation(value: unknown, hero: boolean): SiteBlockPresentation | null {
  const raw = object(value);
  if (!raw || !Object.keys(raw).length || Object.keys(raw).some(key => ![...BLOCK_STYLE_KEYS, "background", ...(hero ? ["heroLayout", "heroHeading"] : ["layout"]), "density", "imageIds", "hideDefaultCta"].includes(key))) return null;
  const appearance = readBlockAppearance(raw);
  if (!appearance) return null;
  const { background, layout, heroLayout, heroHeading, density, imageIds, hideDefaultCta } = raw;
  if (background !== undefined && (typeof background !== "string" || !/^#[a-f0-9]{6}$/iu.test(background))
    || layout !== undefined && !(SITE_ART_V2_LAYOUTS as readonly unknown[]).includes(layout)
    || heroHeading !== undefined && !metaText(heroHeading, 120)
    || heroLayout !== undefined && !(SITE_ART_V2_CHOICES.hero as readonly unknown[]).includes(heroLayout)
    || density !== undefined && !(SITE_ART_V2_DENSITY as readonly unknown[]).includes(density)
    || hideDefaultCta !== undefined && hideDefaultCta !== true
    || imageIds !== undefined && (!Array.isArray(imageIds) || imageIds.length > (hero ? 1 : 6) || new Set(imageIds).size !== imageIds.length
      || imageIds.some(id => typeof id !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(id)))) return null;
  return { ...(background !== undefined ? { background } : {}), ...(layout !== undefined ? { layout } : {}),
    ...(heroLayout !== undefined ? { heroLayout } : {}), ...(heroHeading !== undefined ? { heroHeading } : {}), ...(density !== undefined ? { density } : {}),
    ...(imageIds !== undefined ? { imageIds: [...imageIds as string[]] } : {}), ...(hideDefaultCta === true ? {hideDefaultCta} : {}), ...appearance } as SiteBlockPresentation;
}

/** Local drafts are untrusted. Return a bounded whitelist; never render remote HTML or code. */
export function parseGeneratedSite(value: unknown): SiteGeneratedProject | null {
  const source = object(value), palette = object(source?.palette), contact = object(source?.contact);
  const isV2 = object(source?.artDirection)?.version === 2;
  const longForm = source?.editorialVolume === "long-form-v1";
  if (source && Object.hasOwn(source, "editorialVolume") && (!longForm || !isV2)) return null;
  if (!source || !palette || !contact || source.publicationAllowed !== false || !text(source.id, 100, 1)
    || !text(source.generatedAt, 64, 1) || !Number.isFinite(Date.parse(source.generatedAt))
    || !text(source.title, 120, 1) || !text(source.tagline, 240) || !languages.has(String(source.language)) || !tones.has(String(source.tone))
    || !["background", "surface", "text", "accent"].every(key => typeof palette[key] === "string" && /^#[a-f0-9]{6}$/iu.test(palette[key] as string))
    || ![contact.email, contact.phone].every((item, index) => item === null || text(item, index === 0 ? 254 : 40))
    || !Array.isArray(source.pages) || source.pages.length < 3 || source.pages.length > (isV2 ? 8 : 6)) return null;
  const pages: SiteGeneratedPage[] = [], seen = new Set<string>();
  for (const rawPage of source.pages) {
    const page = object(rawPage);
    if (!page || !(isV2 ? pageIds : legacyPageIds).has(String(page.id)) || seen.has(String(page.id)) || !text(page.title, 80, 1)
      || isV2 && Object.hasOwn(page, "navLabel") && !metaText(page.navLabel, 28)
      || !Array.isArray(page.sections) || page.sections.length < (object(source.artDirection)?.version === 2 ? 2 : 3) || page.sections.length > 6) return null;
    seen.add(String(page.id));
    const sections: SiteGeneratedSection[] = [];
    for (const rawSection of page.sections) {
      const section = object(rawSection), cta = section?.cta === null ? null : object(section?.cta);
      if (!section || !sectionTypes.has(String(section.type)) || !text(section.title, 120, 1) || !text(section.body, longForm ? SITE_LONG_FORM_SECTION_LIMITS.body : 1200)
        || !Array.isArray(section.items) || section.items.length > 6 || !section.items.every(item => text(item, longForm ? SITE_LONG_FORM_SECTION_LIMITS.item : 180))
        || (section.cta !== null && (!cta || !text(cta.label, 60, 1) || !actions.has(String(cta.action))))) return null;
      const presentation = Object.hasOwn(section, "presentation") ? parseBlockPresentation(section.presentation, section.type === "hero") : undefined;
      if (presentation === null || presentation && !isV2) return null;
      sections.push({ type: section.type as SiteGeneratedSection["type"], title: section.title, body: section.body,
        items: [...section.items] as string[], cta: cta ? { label: cta.label as string, action: cta.action as NonNullable<SiteGeneratedSection["cta"]>["action"] } : null,
        ...(presentation ? { presentation } : {}) });
    }
    pages.push({ id: page.id as SiteGeneratedPage["id"], title: page.title,
      ...(isV2 && Object.hasOwn(page, "navLabel") ? { navLabel: page.navLabel as string } : {}), sections });
  }
  if (!["home", "services", "contact"].every(id => seen.has(id))) return null;
  if (Object.hasOwn(source, "design") && (typeof source.design !== "string" || !designs.has(source.design))) return null;
  const artDirection = Object.hasOwn(source, "artDirection") ? parseSiteArtDirection(source.artDirection, pages) : undefined;
  if (artDirection === null) return null;
  const creationProgram = Object.hasOwn(source, "creationProgram") ? parseSiteProgramReference(source.creationProgram, pages.map(page => page.id)) : undefined;
  if (creationProgram === null || creationProgram && !isV2) return null;
  const designIdentity = source.designIdentity;
  if (Object.hasOwn(source, "designIdentity") && (!creationProgram || !isSiteDesignIdentity(designIdentity))) return null;
  const designSystem = creationProgram?.version === 2 && isSiteDesignIdentity(designIdentity) ? siteDesignSystemFor(pages.length, designIdentity) : null;
  if (Object.hasOwn(source, "designSystem") && (!designSystem || source.designSystem !== designSystem.id)) return null;
  const photoStyle = source.photoStyle;
  if (Object.hasOwn(source, "photoStyle") && (!source.designSystem || typeof photoStyle !== "string" || !["simple", "dynamic", "expert", "coulisses", "local_humain", "premium"].includes(photoStyle))) return null;
  const coverStyle = source.coverStyle;
  if (Object.hasOwn(source, "coverStyle") && (coverStyle !== "immersive" || creationProgram?.version !== 2 || designIdentity !== "dynamic")) return null;
  const sharedRegions = Object.hasOwn(source, "sharedRegions") ? parseSharedRegions(source.sharedRegions) : undefined;
  if (sharedRegions === null || sharedRegions && !isV2) return null;
  const importSource = Object.hasOwn(source, "importSource") ? parseSiteImportSource(source.importSource) : undefined;
  const legalProfile = Object.hasOwn(source, "legalProfile") ? parseSiteLegalProfile(source.legalProfile) : undefined;
  if (legalProfile === null) return null;
  if (importSource === null) return null;
  const visuals = Object.hasOwn(source, "visuals") ? parseVisuals(source.visuals) : undefined;
  if (visuals === null) return null;
  const hasVideo = Object.hasOwn(source, "video"), video = hasVideo && source.video !== null ? parseVideo(source.video) : null;
  if (hasVideo && source.video !== null && !video) return null;
  if (video && visuals) {
    const photos = [...(visuals.hero ? [visuals.hero] : []), ...visuals.gallery, ...(visuals.logo ? [visuals.logo] : [])], account = photos.length ? imageUrl.exec(photos[0].url)?.[1] : null;
    if (photos.some(photo => photo.id === video.id) || account && account !== videoUrl.exec(video.url)?.[1]) return null;
  }
  let serviceAreas: string[] | undefined;
  if (Object.hasOwn(source, "serviceAreas")) {
    if (!Array.isArray(source.serviceAreas) || source.serviceAreas.length > 12 || !source.serviceAreas.every(area => metaText(area, 160))) return null;
    serviceAreas = [...new Set(source.serviceAreas.map(area => (area as string).trim()))];
  }
  let seo: SiteGeneratedProject["seo"];
  if (Object.hasOwn(source, "seo")) {
    const rawSeo = object(source.seo);
    if (!rawSeo || Object.hasOwn(rawSeo, "version") && rawSeo.version !== 2 || !Array.isArray(rawSeo.pages) || rawSeo.pages.length !== pages.length) return null;
    const byId = new Map<string, NonNullable<SiteGeneratedProject["seo"]>["pages"][number]>();
    for (const raw of rawSeo.pages) {
      const meta = object(raw);
      if (!meta || typeof meta.id !== "string" || !seen.has(meta.id) || byId.has(meta.id) || !metaText(meta.title, 70) || !metaText(meta.description, 170)) return null;
      byId.set(meta.id, { id: meta.id as SiteGeneratedPage["id"], title: meta.title, description: meta.description });
    }
    seo = { ...(rawSeo.version === 2 ? {version:2 as const} : {}), pages: pages.map(page => byId.get(page.id)!) };
  }
  return { id: source.id, generatedAt: source.generatedAt, title: source.title, tagline: source.tagline,
    language: source.language as SiteGeneratedProject["language"], tone: source.tone as SiteGeneratedProject["tone"], ...(source.design ? { design: source.design as SiteGeneratedProject["design"] } : {}), ...(artDirection ? { artDirection } : {}),
    ...(creationProgram ? { creationProgram } : {}), ...(isSiteDesignIdentity(designIdentity) ? { designIdentity } : {}),
    ...(coverStyle === "immersive" ? { coverStyle } : {}),
    ...(designSystem && source.designSystem === designSystem.id ? { designSystem: designSystem.id } : {}),
    ...(longForm ? { editorialVolume: "long-form-v1" as const } : {}),
    ...(photoStyle ? { photoStyle: photoStyle as SiteGeneratedProject["photoStyle"] } : {}),
    ...(sharedRegions ? { sharedRegions } : {}), palette: { background: palette.background as string, surface: palette.surface as string, text: palette.text as string, accent: palette.accent as string },
    pages, contact: { email: contact.email as string | null, phone: contact.phone as string | null }, ...(serviceAreas ? { serviceAreas } : {}), ...(seo ? { seo } : {}), ...(visuals ? { visuals } : {}), ...(hasVideo ? { video } : {}), ...(importSource ? { importSource } : {}), ...(legalProfile ? { legalProfile } : {}), publicationAllowed: false };
}
export function parseSiteGenerationResult(value: unknown, accountId: string): SiteGenerationResult | null {
  const source = object(value), project = parseGeneratedSite(source?.project);
  if (!source || !project || source.ok !== true || source.accountId !== accountId || source.version !== 1 || typeof source.persisted !== "boolean"
    || typeof source.dnaRevision !== "string" || !/^[a-f0-9]{64}$/u.test(source.dnaRevision)) return null;
  return { ok: true, accountId, version: 1, dnaRevision: source.dnaRevision, persisted: source.persisted, project };
}

export function generatedAccentText(hex: string): string {
  if (!/^#[a-f0-9]{6}$/iu.test(hex)) return "#000000";
  const rgb = [1,3,5].map(index => Number.parseInt(hex.slice(index,index+2),16) / 255).map(channel => channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4);
  const luminance = .2126 * rgb[0] + .7152 * rgb[1] + .0722 * rgb[2];
  return 1.05 / (luminance + .05) >= (luminance + .05) / .05 ? "#ffffff" : "#000000";
}
