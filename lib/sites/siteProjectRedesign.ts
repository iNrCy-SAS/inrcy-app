import type { SiteArtDirectionV2, SiteGeneratedPage, SiteGeneratedProject } from "./generationContracts";
import type { SiteModelResult } from "./siteGenerationMultimodel";
import type { SiteProjectRedesign } from "./siteGenerationJournalContracts";
import { parseSiteProgramReference } from "./siteCreationPrograms";
import { planNewSitePages, SITE_PAGE_ORDER } from "./sitePagePlanning";

export type { SiteProjectRedesign } from "./siteGenerationJournalContracts";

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
  if (revision.mode === "rebuild") return { ...source, title: generated.title, tagline: generated.tagline, pages: generated.pages, seo: generated.seo,
    design: generated.design, artDirection: art, palette: { ...generated.palette, accent: source.palette.accent },
    creationProgram: generated.creationProgram, designIdentity: revision.designIdentity, publicationAllowed: false };
  const original = new Map(source.pages.map(page => [page.id, page]));
  const pages = ids.map(id => original.get(id) ?? generated.pages.find(page => page.id === id)!);
  const sections = pages.map(page => original.has(page.id) ? retainedArt(source, page) : art.sections.find(entry => entry.pageId === page.id)!);
  const seo = { pages: pages.map(page => original.has(page.id) ? source.seo?.pages.find(entry => entry.id === page.id)
    ?? { id: page.id, title: page.title.slice(0, 70), description: (page.sections.find(section => section.body)?.body || page.title).slice(0, 170) }
    : generated.seo!.pages.find(entry => entry.id === page.id)!) };
  const result = { ...source, pages, seo, design: source.design ?? generated.design,
    artDirection: { ...(source.artDirection?.version === 2 ? source.artDirection : art), sections } };
  // Some pre-programme sites have an extra role (for example "approach"). Its original content takes priority.
  delete result.creationProgram;
  delete result.designIdentity;
  const program = parseSiteProgramReference(generated.creationProgram, ids);
  if (program) { result.creationProgram = program; result.designIdentity = source.designIdentity ?? revision.designIdentity; }
  return result;
}
