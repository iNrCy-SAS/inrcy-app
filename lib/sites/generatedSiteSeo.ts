import type { SiteGeneratedPageId, SiteGeneratedProject } from "./generationContracts";
import { parseGeneratedSite } from "./generatedProject";
import { renderStaticSiteBody, staticSiteBaseUrl, staticSiteMetadata, staticSitePages } from "./siteStaticRenderer";
import { staticSitePageHead } from "./siteStaticSeo";

export type GeneratedSeoFindingCode = "title" | "description" | "duplicateTitle" | "duplicateDescription" | "h1" | "headingOrder" | "imageAlt" | "linkText" | "wordCount" | "canonical" | "indexability";
export type GeneratedPageSeoAudit = {
  id: SiteGeneratedPageId;
  title: { value: string; length: number }; description: { value: string; length: number };
  canonicalUrl: string; robots: string; indexable: boolean;
  h1: string[]; headings: { level: number; text: string }[];
  images: { id: string | null; src: string; alt: string | null }[];
  links: { total: number; internal: number; external: number; unlabelled: number };
  wordCount: number; score: number;
  findings: { code: GeneratedSeoFindingCode; status: "pass" | "warning" | "fail"; value?: number | string }[];
};
export type GeneratedSiteSeoAudit = { version: 1; pages: GeneratedPageSeoAudit[] };
const plain = (value: unknown, maximum: number): value is string => typeof value === "string" && !!value.trim() && value.length <= maximum
  && value === value.trim() && !/[<>\p{C}\u202a-\u202e\u2066-\u2069]/u.test(value);
const compare = (value: string) => value.normalize("NFKC").replace(/\s+/gu, " ").trim().toLocaleLowerCase();

/** Freeze the CURRENT effective search listings before enabling exact overrides.
 * This includes the historical renderer's fallback and duplicate repair. */
function reviewedSeo(project: SiteGeneratedProject): NonNullable<SiteGeneratedProject["seo"]> {
  return { version: 2, pages: project.pages.map(page => ({ id: page.id, ...staticSiteMetadata(project, page.id) })) };
}
/** Pure immutable draft edit. Existing /drafts persistence supplies account and
 * revision guards; the existing publish action is still required to go live. */
export function withGeneratedPageSeo(value: SiteGeneratedProject, pageId: SiteGeneratedPageId, patch: { title?: string; description?: string }): SiteGeneratedProject | null {
  const project = parseGeneratedSite(value);
  if (!project || !project.pages.some(page => page.id === pageId) || !patch || typeof patch !== "object" || Array.isArray(patch)
    || !Object.keys(patch).length || Object.keys(patch).some(key => key !== "title" && key !== "description")
    || Object.hasOwn(patch, "title") && !plain(patch.title, 70) || Object.hasOwn(patch, "description") && !plain(patch.description, 170)) return null;
  const seo = reviewedSeo(project);
  return parseGeneratedSite({ ...project, seo: { ...seo, pages: seo.pages.map(page => page.id === pageId ? { ...page, ...patch } : page) } });
}
export function withGeneratedPageHeadings(value: SiteGeneratedProject, pageId: SiteGeneratedPageId, patch: { h1?: string; sections?: { index: number; title: string }[] }): SiteGeneratedProject | null {
  const project = parseGeneratedSite(value), page = project?.pages.find(item => item.id === pageId);
  if (!project || !page || !patch || typeof patch !== "object" || Array.isArray(patch) || !Object.keys(patch).length
    || Object.keys(patch).some(key => key !== "h1" && key !== "sections") || Object.hasOwn(patch, "h1") && !plain(patch.h1, 80)
    || Object.hasOwn(patch, "sections") && (!Array.isArray(patch.sections) || !patch.sections.length || patch.sections.length > page.sections.length)) return null;
  const changed = new Map<number, string>();
  for (const section of patch.sections ?? []) {
    if (!section || typeof section !== "object" || Object.keys(section).some(key => key !== "index" && key !== "title")
      || !Number.isInteger(section.index) || section.index < 0 || section.index >= page.sections.length || changed.has(section.index) || !plain(section.title, 120)) return null;
    changed.set(section.index, section.title);
  }
  return parseGeneratedSite({ ...project, seo: reviewedSeo(project), pages: project.pages.map(item => item !== page ? item : {
    ...item, ...(patch.h1 !== undefined ? { title: patch.h1 } : {}), sections: item.sections.map((section, index) => ({
      ...section, ...(changed.has(index) ? { title: changed.get(index)! } : {}),
      ...(patch.h1 !== undefined && section.type === "hero" && section.presentation?.heroHeading !== undefined
        ? { presentation: { ...section.presentation, heroHeading: patch.h1 } } : {}),
    })),
  }) });
}
/** An image's alt text follows that same verified asset wherever it is reused. */
export function withGeneratedImageAlt(value: SiteGeneratedProject, id: string, alt: string): SiteGeneratedProject | null {
  const project = parseGeneratedSite(value);
  if (!project?.visuals || !plain(alt, 200)) return null;
  const all = [project.visuals.hero, project.visuals.logo, ...project.visuals.gallery];
  if (!all.some(image => image?.id === id)) return null;
  const edit = <T extends { id: string; alt: string } | null | undefined>(image: T): T => image?.id === id ? { ...image, alt } as T : image;
  return parseGeneratedSite({ ...project, visuals: { ...project.visuals, hero: edit(project.visuals.hero), gallery: project.visuals.gallery.map(edit),
    ...(project.visuals.logo ? { logo: edit(project.visuals.logo) } : {}) } });
}

// These parsers inspect ONLY our own escaped renderer output, never remote HTML.
// Decode once so a literal '&amp;lt;' in approved prose stays literal text.
const decode = (value: string) => value.replace(/&(?:amp|lt|gt|quot|apos|#39);/gu, entity => ({ "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'", "&#39;": "'" })[entity]!);
const text = (value: string) => decode(value.replace(/<(?:script|style|svg)\b[^>]*>[\s\S]*?<\/(?:script|style|svg)>/giu, " ").replace(/<[^>]*>/gu, " ")).replace(/\s+/gu, " ").trim();
const attr = (tag: string, name: string) => { const match = new RegExp(`(?:^|\\s)${name}="([^"]*)"`, "iu").exec(tag); return match ? decode(match[1]) : null; };

export function auditGeneratedSiteSeo(value: SiteGeneratedProject, options: { baseUrl?: string; indexable?: boolean } = {}): GeneratedSiteSeoAudit {
  const project = parseGeneratedSite(value);
  if (!project) throw new Error("SITE_STATIC_INVALID_PROJECT");
  const baseUrl = staticSiteBaseUrl(options.baseUrl ?? "https://preview.invalid/"), pages = staticSitePages(project, baseUrl);
  const urls = Object.fromEntries(pages.map(page => [page.key, page.url])), indexable = options.indexable === true;
  const photos = [project.visuals?.hero, project.visuals?.logo, ...(project.visuals?.gallery ?? [])];
  const audits: GeneratedPageSeoAudit[] = pages.map(page => {
    const body = renderStaticSiteBody({ project, pageId: page.key, urls });
    const head = staticSitePageHead({ project, page, baseUrl, body, socials: [], indexable });
    const listing = head.listing, title = decode(/<title>([\s\S]*?)<\/title>/u.exec(listing)?.[1] ?? "");
    const tags = [...listing.matchAll(/<(?:meta|link)\b[^>]*>/gu)].map(match => match[0]);
    const description = attr(tags.find(tag => attr(tag, "name") === "description") ?? "", "content") ?? "";
    const canonicalUrl = attr(tags.find(tag => attr(tag, "rel") === "canonical") ?? "", "href") ?? "";
    const robots = attr(tags.find(tag => attr(tag, "name") === "robots") ?? "", "content") ?? "";
    const main = /<main\b[^>]*>([\s\S]*?)<\/main>/u.exec(body)?.[1] ?? body;
    const headings = [...main.matchAll(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gu)].map(match => ({ level: Number(match[1]), text: text(match[2]) }));
    const images = [...main.matchAll(/<img\b[^>]*>/gu)].map(match => {
      const src = attr(match[0], "src") ?? "";
      return { id: photos.find(photo => photo?.url === src)?.id ?? null, src, alt: attr(match[0], "alt") };
    });
    const links = { total: 0, internal: 0, external: 0, unlabelled: 0 };
    for (const match of main.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gu)) {
      const href = attr(match[0], "href"); if (!href) continue;
      links.total++; try { if (new URL(href, baseUrl).origin === new URL(baseUrl).origin) links.internal++; else links.external++; } catch { links.external++; }
      const imageLabel = /<img\b[^>]*>/u.exec(match[2])?.[0];
      if (!text(match[2]) && !attr(match[0], "aria-label") && !attr(match[0], "aria-labelledby") && !(imageLabel && attr(imageLabel, "alt"))) links.unlabelled++;
    }
    const prose = text(main);
    const wordCount = typeof Intl.Segmenter === "function" ? [...new Intl.Segmenter(project.language, { granularity: "word" }).segment(prose)].filter(segment => segment.isWordLike).length
      : (prose.match(/[\p{L}\p{N}]+/gu) ?? []).length;
    const findings: GeneratedPageSeoAudit["findings"] = [];
    const add = (code: GeneratedSeoFindingCode, status: "pass" | "warning" | "fail", value?: number | string) => findings.push({ code, status, ...(value !== undefined ? { value } : {}) });
    add("title", !title ? "fail" : [...title].length < 25 || [...title].length > 65 ? "warning" : "pass", [...title].length);
    add("description", !description ? "fail" : [...description].length < 70 || [...description].length > 160 ? "warning" : "pass", [...description].length);
    const h1 = headings.filter(heading => heading.level === 1).map(heading => heading.text);
    add("h1", h1.length === 1 && !!h1[0] ? "pass" : "fail", h1.length);
    add("headingOrder", headings.some((heading, i) => i > 0 && heading.level > headings[i - 1].level + 1) ? "warning" : "pass");
    add("imageAlt", images.some(image => image.alt === null || !image.alt.trim()) ? "warning" : "pass", images.filter(image => !image.alt?.trim()).length);
    add("linkText", links.unlabelled ? "warning" : "pass", links.unlabelled);
    add("wordCount", wordCount < 100 ? "warning" : "pass", wordCount);
    add("canonical", canonicalUrl === page.url ? "pass" : "fail", canonicalUrl);
    // A draft's deliberate noindex is correct; it is not an SEO quality failure.
    add("indexability", robots === (indexable ? "index, follow" : "noindex, nofollow") ? "pass" : "fail", robots);
    return { id: page.key, title: { value: title, length: [...title].length }, description: { value: description, length: [...description].length }, canonicalUrl, robots, indexable,
      h1, headings, images, links, wordCount, score: 0, findings };
  });
  for (const page of audits) {
    for (const [field, code] of [["title", "duplicateTitle"], ["description", "duplicateDescription"]] as const) {
      page.findings.push({ code, status: audits.some(other => other !== page && compare(other[field].value) === compare(page[field].value)) ? "warning" : "pass" });
    }
    page.score = Math.round(page.findings.reduce((sum, finding) => sum + (finding.status === "pass" ? 1 : finding.status === "warning" ? .5 : 0), 0) / page.findings.length * 100);
  }
  return { version: 1, pages: audits };
}
