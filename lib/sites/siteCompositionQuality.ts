import type { SiteArtDirection, SiteGeneratedPage, SiteGeneratedProject } from "./generationContracts";
import { SITE_LONG_FORM_SECTION_LIMITS } from "./siteProjectLimits";

export type SiteCompositionIssue = "duplicate_page" | "duplicate_paragraph" | "duplicate_hero" | "missing_home_hero" | "uniform_layout" | "density_overflow";
/** Local editorial checks only: no inferred business facts, asset lookup, network or billable operation. */
export function siteCompositionIssues(project: { pages: SiteGeneratedPage[]; artDirection: SiteArtDirection; editorialVolume?: SiteGeneratedProject["editorialVolume"] }): SiteCompositionIssue[] {
  if (project.artDirection.version !== 2) return [];
  const issues = new Set<SiteCompositionIssue>(), pages = new Set<string>(), paragraphs = new Set<string>(), layouts = new Set<string>();
  const normalize = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  for (const [pageIndex, page] of project.pages.entries()) {
    const plan = project.artDirection.sections[pageIndex];
    const fingerprint = normalize(page.sections.map(section => section.title + " " + section.body + " " + section.items.join(" ")).join(" "));
    if (fingerprint.length >= 80 && pages.has(fingerprint)) issues.add("duplicate_page");
    pages.add(fingerprint);
    const heroes = page.sections.filter(section => section.type === "hero").length;
    if (heroes > 1) issues.add("duplicate_hero");
    if (page.id === "home" && heroes !== 1) issues.add("missing_home_hero");
    for (const [index, section] of page.sections.entries()) {
      layouts.add(plan.layouts[index]);
      const paragraph = normalize(section.body);
      // Short shared contact/CTA labels remain legitimate. Long duplicated prose does not create another useful section.
      if (paragraph.length >= 64 && section.type !== "cta" && section.type !== "contact") {
        if (paragraphs.has(paragraph)) issues.add("duplicate_paragraph");
        paragraphs.add(paragraph);
      }
      const maximum = project.editorialVolume === "long-form-v1" ? SITE_LONG_FORM_SECTION_LIMITS.body
        : plan.density[index] === "brief" ? 280 : plan.density[index] === "balanced" ? 650 : 1200;
      if (section.body.length > maximum) issues.add("density_overflow");
    }
  }
  if (layouts.size < 2) issues.add("uniform_layout");
  return [...issues];
}
