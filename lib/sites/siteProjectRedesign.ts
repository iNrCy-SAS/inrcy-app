import type { SiteArtDirectionV2, SiteGeneratedPage, SiteGeneratedProject } from "./generationContracts";
import type { SiteModelResult } from "./siteGenerationMultimodel";
import type { SiteProjectRedesign } from "./siteGenerationJournalContracts";
import { parseSiteProgramReference, siteCreationProgram } from "./siteCreationPrograms";
import { systemBlockLayout } from "./siteSystemComposition";
import { resolveSiteDesignSystem, siteDesignSystemFor } from "./siteDesignSystems";
import { planNewSitePages, SITE_PAGE_ORDER } from "./sitePagePlanning";

export type { SiteProjectRedesign } from "./siteGenerationJournalContracts";

/** Free-form edits cannot turn a one-credit request into a forty-credit rebuild.
 * The explicit rebuild flow records the approved scope and price in the journal. */
export function requestsWholeSiteRebuild(instruction: string): boolean {
  const plain = instruction.normalize("NFKD").replace(/\p{M}/gu,"").toLowerCase().replace(/«[^»]*»|“[^”]*”|"[^"]*"/gu," ")
    .replace(/’/gu,"'").replace(/\s+/gu," ").trim();
  const full = /\b(?:refais|refaites|refaire|recree|recreer|recreez|regenere|regenerer|regenerez|reconstrui\w*|refonte|rebuild|recreate|regenerate|redesign)\s+(?:(?:entierement|completement|totalement|integralement|complet[e]?|de zero|a neuf|completely)\s+)*(?:(?:tout|all|whole|entire)\s+)?(?:(?:le|mon|notre|ce|du|de mon|l'ensemble du|the|my|this|whole|entire)\s+)*(?:site(?:\s+(?:web|internet))?|website)\b/u;
  return plain.split(/[.!?;\n]|\b(?:mais|but)\b/u).some(clause => {
    if (/\b(?:sans|evite[rz]? de|ne pas|never|avoid|do not|don't|without)\s+[^,.]{0,20}(?:refaire|recre|regen|rebuild|recreat|redesign|refonte)|\bne\s+(?:refais|refaites|recree|regenere)\s+pas/u.test(clause)) return false;
    const matched = full.exec(clause);
    if (matched) {
      const remainder = clause.slice(matched.index + matched[0].length).trim();
      return !remainder || /\b(?:tout|entierement|complet|completement|totalement|integralement|zero|scratch|whole|entire)\b/u.test(matched[0] + " " + remainder);
    }
    return /(?:重新(?:创建|生成|设计|制作)(?:整个|整个的)?网站|สร้างเว็บไซต์ใหม่ทั้ง|rifai (?:tutto )?il sito|ricrea (?:l'intero |il )sito|(?:recrea|regenera) (?:todo )?el sitio|(?:recria|recrie) (?:todo )?o site|(?:erstelle|gestalte) (?:die |meine )?(?:gesamte )?website (?:vollstandig )?neu|bouw (?:de |mijn )?(?:hele )?website opnieuw)/u.test(clause);
  });
}

/** Generation uses the entire selected recipe. An extension retains every approved source page, including legacy roles. */
export function siteRevisionPages(source: SiteGeneratedProject, revision: SiteProjectRedesign) {
  const recipe = planNewSitePages(revision.pageCount)!.pageIds;
  if (revision.mode === "rebuild") return recipe;
  if (revision.pageCount <= source.pages.length) return null;
  const retained = source.pages.map(page => page.id);
  for (const id of recipe) {
    if (retained.length === revision.pageCount) break;
    if (retained.includes(id)) continue;
    const next = retained.findIndex(current => SITE_PAGE_ORDER.indexOf(current) > SITE_PAGE_ORDER.indexOf(id));
    retained.splice(next < 0 ? retained.length : next, 0, id);
  }
  return retained;
}

function retainedArt(source: SiteGeneratedProject, page: SiteGeneratedPage): SiteArtDirectionV2["sections"][number] {
  const art = source.artDirection;
  if (art?.version === 2) return art.sections.find(entry => entry.pageId === page.id)!;
  const layouts = art?.sections.find(entry => entry.pageId === page.id)?.layouts ?? page.sections.map(() => "split" as const);
  return { pageId: page.id, layouts, opening: page.id === "home" ? "lead" : "compact",
    density: page.sections.map(() => "balanced"), media: page.sections.map(section => section.type === "hero" ? "feature" : "none") };
}

export function mergeSiteProjectRevision(source: SiteGeneratedProject, revision: SiteProjectRedesign, generated: SiteModelResult): SiteGeneratedProject | null {
  const ids = siteRevisionPages(source, revision), art = generated.artDirection;
  if (!ids || art.version !== 2 || !generated.seo || generated.creationProgram?.version !== 2) return null;
  if (revision.mode === "rebuild") {
    const rebuilt = { ...source, title: generated.title, tagline: generated.tagline, pages: generated.pages, seo: generated.seo,
    design: generated.design, artDirection: art, palette: { ...generated.palette, accent: source.palette.accent },
    creationProgram: generated.creationProgram, designIdentity: revision.designIdentity, publicationAllowed: false as const };
    if (generated.coverStyle) rebuilt.coverStyle = generated.coverStyle;
    else delete rebuilt.coverStyle;
    if (generated.designSystem) rebuilt.designSystem = generated.designSystem;
    else delete rebuilt.designSystem;
    if (generated.photoStyle) rebuilt.photoStyle = generated.photoStyle;
    if (generated.editorialVolume) rebuilt.editorialVolume = generated.editorialVolume;
    else delete rebuilt.editorialVolume;
    if (!rebuilt.designSystem) delete rebuilt.photoStyle;
    return rebuilt;
  }
  const original = new Map(source.pages.map(page => [page.id, page]));
  const pages = ids.map(id => original.get(id) ?? generated.pages.find(page => page.id === id)!);
  const sections = pages.map(page => original.has(page.id) ? retainedArt(source, page) : art.sections.find(entry => entry.pageId === page.id)!);
  const seo = { pages: pages.map(page => original.has(page.id) ? source.seo?.pages.find(entry => entry.id === page.id)
    ?? { id: page.id, title: page.title.slice(0, 70), description: (page.sections.find(section => section.body)?.body || page.title).slice(0, 170) }
    : generated.seo!.pages.find(entry => entry.id === page.id)!) };
  const result = { ...source, pages, seo, design: source.design ?? generated.design,
    ...(generated.editorialVolume ? { editorialVolume: generated.editorialVolume } : {}),
    artDirection: { ...(source.artDirection?.version === 2 ? source.artDirection : art), sections } };
  // Some pre-programme sites have an extra role (for example "approach"). Its original content takes priority.
  delete result.creationProgram;
  delete result.designIdentity;
  delete result.designSystem;
  const program = parseSiteProgramReference(generated.creationProgram, ids);
  if (program) { result.creationProgram = program; result.designIdentity = source.designIdentity ?? revision.designIdentity; }
  else delete result.coverStyle;
  const system = source.designSystem && program ? siteDesignSystemFor(ids.length, result.designIdentity) : null;
  const oldSystem = resolveSiteDesignSystem(source);
  if (system && oldSystem) {
    result.designSystem = system.id;
    if (generated.photoStyle) result.photoStyle = generated.photoStyle;
    if (system.opening === "immersive") result.coverStyle = "immersive";
    else delete result.coverStyle;
    const oldProgram = siteCreationProgram(oldSystem.pages, 2)!;
    const nextProgram = siteCreationProgram(system.pages, 2)!;
    if (result.artDirection.hero === oldProgram.hero) result.artDirection.hero = nextProgram.hero;
    result.artDirection.sections = result.artDirection.sections.map((plan, pageIndex) => {
      const page = pages[pageIndex];
      const retained = original.has(page.id);
      return { ...plan, layouts: plan.layouts.map((layout, index) => {
        const type = page.sections[index].type;
        const inherited = oldProgram.pages.find(entry => entry.id === page.id)?.blocks[index]?.layout;
        if (retained && layout !== systemBlockLayout(oldSystem, index, type, inherited)) return layout;
        const nextBlock = nextProgram.pages.find(entry => entry.id === page.id)?.blocks[index];
        return systemBlockLayout(system, index, type, nextBlock?.type === type ? nextBlock.layout : layout);
      }) };
    });
  }
  if (!result.designSystem) delete result.photoStyle;
  return result;
}
