import type { SiteArtDirectionV2, SiteGeneratedImage, SiteGeneratedPageId, SiteGeneratedProject } from "./generationContracts";
import { siteCreationProgram, siteProgramPhotoSlots } from "./siteCreationPrograms";
import type { SiteCreationProgram } from "./siteCreationPrograms";
import { siteEditorialPhotoSlots } from "./siteEditorialMedia";
import { resolveSiteDesignSystem } from "./siteDesignSystems";

export type SiteCompositionLayout = SiteArtDirectionV2["sections"][number]["layouts"][number];
export type SiteCompositionDensity = SiteArtDirectionV2["sections"][number]["density"][number];
export type StaticSiteNewsWidget = { url: string };

/** Each approved image gets one automatic destination, even when a collection is
 * incomplete. The ordering is independent of edits to individual blocks. */
function programPhotos(program: SiteCreationProgram, pool: SiteGeneratedImage[], pageId: SiteGeneratedPageId) {
  const slots = siteProgramPhotoSlots(program, pool.length);
  const at = (role: "lead" | "companion") => pool[slots.findIndex(slot => slot.page.id === pageId && slot.role === role)] ?? null;
  return { lead: at("lead"), second: at("companion"), images: pool.filter((_, index) => slots[index].page.id === pageId) };
}

/** This argument is supplied by the scoped server factory, never by model/project JSON.
 * Renderer validation is a second URL-shape check; account/site authorization remains server-owned. */
export function staticSiteNewsWidgetUrl(value: StaticSiteNewsWidget | null | undefined): string | null {
  if (value == null) return null;
  const fail = (): never => { throw new Error("SITE_STATIC_INVALID_WIDGET"); };
  if (typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== 1 || typeof value.url !== "string" || value.url.length > 1024) return fail();
  let url: URL;
  try { url = new URL(value.url); } catch { return fail(); }
  if (url.origin !== "https://app.inrcy.com" || url.pathname !== "/embed/actus" || url.username || url.password || url.port || url.hash || url.href !== value.url) return fail();
  const names = ["site", "token", "source", "layout", "design", "theme", "accent", "limit", "frameId"];
  const keys = [...url.searchParams.keys()];
  const hasLanguage = url.searchParams.has("lang");
  if (keys.length !== names.length + Number(hasLanguage) || keys.some(key => !names.includes(key) && key !== "lang") || names.some(name => url.searchParams.getAll(name).length !== 1)) return fail();
  if (hasLanguage && (url.searchParams.getAll("lang").length !== 1 || !["fr", "en", "de", "es", "it", "nl", "pt", "th", "zh", "tr"].includes(url.searchParams.get("lang") ?? ""))) return fail();
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(url.searchParams.get("site") ?? "")
    || !/^s2\.[A-Za-z0-9_-]{43}$/u.test(url.searchParams.get("token") ?? "")
    || !/^#[a-f0-9]{6}$/iu.test(url.searchParams.get("accent") ?? "")) return fail();
  for (const [name, expected] of Object.entries({ source: "site_web", layout: "carousel", design: "elegant", theme: "custom", limit: "3", frameId: "inrcy-site-news" })) if (url.searchParams.get(name) !== expected) return fail();
  return value.url;
}

/** Presentation references only assets already present in the parsed project. No I/O or new facts. */
export function resolveStaticSiteComposition(project: SiteGeneratedProject, pageId: SiteGeneratedPageId) {
  if (project.artDirection?.version !== 2) throw new Error("SITE_STATIC_INVALID_PROJECT");
  const art = project.artDirection, page = project.pages.find(item => item.id === pageId);
  const plan = art.sections.find(item => item.pageId === pageId);
  if (!page || !plan) throw new Error("SITE_STATIC_INVALID_PAGE");
  const program = project.creationProgram ? siteCreationProgram(project.pages.length, project.creationProgram.version) : null;
  const programPage = program?.pages.find(item => item.id === pageId);
  const pageOpening = programPage && program ? pageId === "home" ? program.id : pageId : null;
  const heroIndex = page.sections.findIndex(section => section.type === "hero");
  const byId = new Map([project.visuals?.hero, ...(project.visuals?.gallery ?? [])].filter((image): image is SiteGeneratedImage => !!image).map(image => [image.id,image]));
  const pool = [...byId.values()].filter(image => !project.visuals?.blockOnlyIds?.includes(image.id));
  const editorialSlots = siteEditorialPhotoSlots(project);
  const blockPhoto = (sectionIndex: number) => editorialSlots
    ? pool[editorialSlots.findIndex(slot => slot.pageId === pageId && slot.sectionIndex === sectionIndex)] ?? null : null;
  const pageIndex = project.pages.findIndex(item => item.id === pageId);
  // A complete collection belongs to the whole site: each page receives its own
  // contiguous subject group (3–4 photos for a fresh collection), never all 30 on home.
  // Smaller historical selections retain their previous distribution.
  const collection = pool.length >= project.pages.length * 3;
  const base = Math.floor(pool.length / project.pages.length), extra = pool.length % project.pages.length;
  const start = pageIndex * base + Math.min(pageIndex, extra), count = base + Number(pageIndex < extra);
  const allocation = program ? programPhotos(program, pool, pageId) : null;
  const rotated = allocation ? allocation.images : collection ? pool.slice(start, start + count)
    : pool.length ? [...pool.slice(pageIndex % pool.length), ...pool.slice(0, pageIndex % pool.length)] : [];
  // On task pages the collection illustrates answers or later blocks. Leave room
  // at the top for verified contact details, real territories and questions.
  const heroImage = editorialSlots ? blockPhoto(heroIndex) : allocation ? allocation.lead : collection ? rotated[0] ?? null
    : pageId === "home" ? project.visuals?.hero ?? null : plan.opening === "lead" ? rotated[0] ?? null : null;
  const companion = editorialSlots ? null : allocation?.second ?? null;
  const used = new Set([heroImage?.id, companion?.id].filter(Boolean));
  // Reserve a usable pair for each explicit carousel or diptych before an earlier ordinary
  // gallery can consume the page's assets. Exhaustion gives later sections 1/0
  // photos deterministically; no asset is fetched, invented, or used twice.
  const reservations = new Map<number, SiteGeneratedImage[]>();
  const reservePool = rotated.filter(image => !used.has(image.id));
  let reserveIndex = 0;
  for (const [index] of page.sections.entries()) {
    if (index === heroIndex || !["carousel", "diptych"].includes(plan.layouts[index])) continue;
    reservations.set(index, reservePool.slice(reserveIndex, reserveIndex + 2));
    reserveIndex += 2;
  }
  const reservedIds = new Set([...reservations.values()].flat().map(image => image.id));
  const sections = page.sections.flatMap((section, index) => {
    if (index === heroIndex) return [];
    if (editorialSlots) {
      const photo = blockPhoto(index);
      return [{ section, index, layout: plan.layouts[index], density: plan.density[index], images: photo ? [photo] : [] }];
    }
    const available = rotated.filter(image => !used.has(image.id) && !reservedIds.has(image.id));
    const reserved = reservations.get(index);
    // A carousel is itself a gallery intent, independent of an older media flag.
    const images = reserved ? [...reserved]
      : plan.media[index] === "gallery" ? available.slice(0, 3) : plan.media[index] === "feature" ? available.slice(0, 1) : [];
    if (reserved && plan.layouts[index] === "carousel") images.push(...available.slice(0, 3 - reserved.length));
    for (const image of images) used.add(image.id);
    return [{ section, index, layout: plan.layouts[index], density: plan.density[index], images }];
  });
  // Selection may happen after the text model chose media intentions. Preserve approved home assets,
  // placing the unused photographs into one real narrative block rather than creating fake case studies.
  if (!editorialSlots && (collection || allocation)) {
    const preferred = sections.filter(item => item.section.type !== "cta" && item.section.type !== "contact");
    const destinations = preferred.length ? preferred : sections;
    rotated.filter(image => !used.has(image.id)).forEach((image, index) => destinations[index % destinations.length]?.images.push(image));
  } else if (!editorialSlots && pageId === "home") {
    const remaining = rotated.filter(image => !used.has(image.id));
    const destination = sections.find(item => !item.images.length && (item.layout === "showcase" || item.section.type === "story"))
      ?? sections.find(item => !item.images.length)
      ?? sections.find(item => item.layout === "showcase" || item.section.type === "story")
      ?? sections[0];
    if (destination) destination.images.push(...remaining);
  }
  // Apply local choices after the original allocation. A local gallery cannot consume
  // or release a sibling's assets, including after switching to or from a carousel.
  const selectedPhotos = (ids: string[]) => ids.flatMap(id => { const photo = byId.get(id); return photo ? [photo] : []; });
  const hero = heroIndex >= 0 ? page.sections[heroIndex] : null;
  const assigned = new Set([heroImage?.id, companion?.id, ...sections.flatMap(item => item.images.map(image => image.id))]);
  for (const item of sections) {
    const overrides = item.section.presentation;
    if (!overrides) continue;
    item.layout = overrides.layout ?? item.layout;
    item.density = overrides.density ?? item.density;
    if (overrides.imageIds) {
      item.images = selectedPhotos(overrides.imageIds);
    } else if ((overrides.layout === "carousel" || overrides.layout === "diptych") && item.images.length < 2) {
      // The local composition needs a pair. Prefer unused approved photos and retain
      // the original allocations of every other block, even on a later refinement.
      const candidates = [...new Set([...rotated, ...pool])].filter(photo => !item.images.includes(photo));
      candidates.sort((a, b) => Number(assigned.has(a.id)) - Number(assigned.has(b.id))
        || Number(a.id === heroImage?.id) - Number(b.id === heroImage?.id));
      item.images = [...item.images, ...candidates.slice(0, 2 - item.images.length)];
    }
  }
  const chosenHero = hero?.presentation?.imageIds;
  const customHero = Boolean(hero?.presentation?.heroLayout || program && pageId === "home" && art.hero !== program.hero);
  return { art, page, plan, heroIndex, hero, heroImage: chosenHero ? selectedPhotos(chosenHero)[0] ?? null : heroImage, sections,
    program, programPage, pageOpening: customHero ? null : pageOpening,
    companion: chosenHero || customHero ? null : companion };
}

/** Automatic service cards can borrow a photograph from their destination.
 * The block editor and the HTML renderer must agree on which ones are shown. */
export function resolveStaticSiteOffers(project: SiteGeneratedProject, composition: ReturnType<typeof resolveStaticSiteComposition>) {
  const { page, sections, program } = composition;
  const offerPages = program && page.id === "home" ? project.pages.filter(item => ["services", "service2", "service3"].includes(item.id)) : [];
  const offerSection = offerPages.length === 3 ? sections.find(item => item.section.type === "services") : undefined;
  const shown = new Set<string>();
  const style = offerSection?.section.presentation;
  const inherited = !style?.layout && !style?.density;
  const illustrated = project.editorialVolume === "long-form-v1";
  const system = offerSection && resolveSiteDesignSystem(project);
  const illustratedDirectory = Boolean(offerSection && system && illustrated && inherited && offerSection.images.length >= offerPages.length);
  const immersive = !illustrated && project.coverStyle === "immersive" && inherited && offerSection?.layout !== "accordion";
  const pictures = offerSection && (system || immersive) ? offerPages.map((offer, position) => {
    // A manual selection on this directory supersedes the destination's approved visual.
    const target = style?.imageIds || illustratedDirectory ? null : resolveStaticSiteComposition(project, offer.id);
    const candidates = target ? [target.heroImage, target.companion, ...target.sections.flatMap(block => block.images)] : [offerSection.images[position]];
    const picture = candidates.find(image => image && !shown.has(image.id));
    if (picture) shown.add(picture.id);
    return picture;
  }) : [];
  return { offerPages, offerSection, illustratedDirectory, shown, pictures };
}
