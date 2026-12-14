import { renderStaticSiteBody as renderV1, staticSiteEscape, staticSiteMetadata as originalMetadata } from "./siteStaticRendererV1";
import { renderSiteSocialLinks, type SiteSocialLink } from "./siteSocialLinks";
import { renderStaticSiteBodyV2, staticSiteRouteLabel } from "./siteStaticRendererV2";
import type { SiteGeneratedPageId, SiteGeneratedProject } from "./generationContracts";
import type { StaticSiteNewsWidget } from "./siteStaticPresentation";
export type { StaticSitePage, StaticSiteUrls } from "./siteStaticRendererV1";
export type { StaticSiteNewsWidget } from "./siteStaticPresentation";
export { staticSiteEscape, staticSiteProject, staticSiteBaseUrl, staticSitePages, staticSitePreviewUrls } from "./siteStaticRendererV1";
export { staticSiteRouteLabel } from "./siteStaticRendererV2";

const comparable = (text: string) => text.normalize("NFKC").replace(/\s+/gu, " ").trim().toLowerCase();
function excerpt(text: string, maximum: number): string {
  const clean = text.replace(/\s+/gu, " ").trim(), letters = Array.from(clean);
  if (letters.length <= maximum) return clean;
  const clipped = letters.slice(0, maximum - 1).join("");
  const space = clipped.lastIndexOf(" ");
  return (space > clipped.length * .7 ? clipped.slice(0, space) : clipped).trimEnd() + "…";
}

/** Preserve distinct, approved search copy. For repeated listings, use the actual page topic and prose. */
export function staticSiteMetadata(project: SiteGeneratedProject, key: SiteGeneratedPageId): { title: string; description: string } {
  const original = originalMetadata(project, key);
  // Version 2 marks explicitly reviewed copy, including deliberately identical
  // titles. Duplicate text is reported by the editor rather than silently rewritten.
  if (project.seo?.version === 2) return { title: original.title, description: original.description };
  if (project.artDirection?.version !== 2 || !project.designSystem) return original;
  const page = project.pages.find(item => item.id === key)!;
  const others = project.pages.filter(item => item.id !== key).map(item => originalMetadata(project, item.id));
  const repeated = (field: "title" | "description") => others.some(entry => comparable(entry[field]) === comparable(original[field]));
  const nav = page.navLabel, role = staticSiteRouteLabel(project.language, key);
  const topic = nav && !project.pages.some(other => other !== page && comparable(other.navLabel ?? "") === comparable(nav)) ? nav : role;
  const join = (parts: string[], separator: string) => parts.filter((value, i) => parts.slice(0, i).every(part => comparable(part) !== comparable(value))).join(separator);
  const title = repeated("title") ? excerpt(join([topic, page.title, project.title], " — "), 70) : original.title;
  if (!repeated("description")) return { title, description: original.description };
  const elsewhere = new Set(project.pages.filter(other => other !== page).flatMap(other => other.sections.map(section => comparable(section.body))));
  const body = page.sections.find(section => section.body && !elsewhere.has(comparable(section.body)))?.body || page.sections[0]?.body || project.tagline;
  return { title, description: excerpt(join([topic, page.title], " — ") + ". " + body, 170) };
}

/** Historical projects always retain the exact parent renderer. V2 requires an explicit composition. */
export function renderStaticSiteBody(input: Parameters<typeof renderV1>[0] & { newsWidget?: StaticSiteNewsWidget | null; contactAction?: string; socialLinks?: SiteSocialLink[] }): string {
  if (input.project.artDirection?.version === 2) return renderStaticSiteBodyV2(input);
  const html = renderV1(input);
  const profiles = renderSiteSocialLinks(input.socialLinks, input.project.language, staticSiteEscape);
  return profiles ? html.replace("</footer>", () => profiles + "</footer>") : html;
}
