import type { SiteGeneratedPageId, SiteGeneratedProject } from "./generationContracts";
import { parseGeneratedSite } from "./generatedProject";
import { renderStaticSiteBody, staticSiteBaseUrl, staticSiteMetadata, staticSitePages } from "./siteStaticRenderer";
import { staticSitePageHead } from "./siteStaticSeo";
import { assessSeoPageQuality, isGenericSeoLink, seoWords, seoTopicAlignment, seoTextRepetition, seoParagraphDuplication, seoLanguageStatus,
  type SeoPageQuality, type SeoQualitySignal, type SeoQualityStatus } from "./seoPageQuality";

export type GeneratedSeoFindingCode = "title" | "description" | "duplicateTitle" | "duplicateDescription" | "h1" | "headingOrder" | "imageAlt" | "linkText" | "wordCount" | "canonical" | "indexability"
  | "language" | "topicAlignment" | "descriptionAlignment" | "textRepetition" | "paragraphDuplication" | "duplicateContent" | "internalLinks";
export type GeneratedPageSeoAudit = {
  id: SiteGeneratedPageId;
  title: { value: string; length: number }; description: { value: string; length: number };
  canonicalUrl: string; robots: string; indexable: boolean;
  h1: string[]; headings: { level: number; text: string }[];
  images: { id: string | null; src: string; alt: string | null }[];
  links: { total: number; internal: number; external: number; unlabelled: number };
  wordCount: number; score: number | null; quality: SeoPageQuality;
  findings: ({ code: GeneratedSeoFindingCode; value?: number | string; relatedPages?: SiteGeneratedPageId[] } & SeoQualitySignal)[];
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
  const paragraphsByPage = new Map<SiteGeneratedPageId, string[]>();
  const siteUrls = new Set(pages.map(page => page.url));
  const slogan = compare(project.tagline);
  const audits: GeneratedPageSeoAudit[] = pages.map(page => {
    const body = renderStaticSiteBody({ project, pageId: page.key, urls });
    const head = staticSitePageHead({ project, page, baseUrl, body, socials: [], indexable });
    const listing = head.listing, title = decode(/<title>([\s\S]*?)<\/title>/u.exec(listing)?.[1] ?? "");
    const tags = [...listing.matchAll(/<(?:meta|link)\b[^>]*>/gu)].map(match => match[0]);
    const description = attr(tags.find(tag => attr(tag, "name") === "description") ?? "", "content") ?? "";
    const canonicalUrl = attr(tags.find(tag => attr(tag, "rel") === "canonical") ?? "", "href") ?? "";
    const robots = attr(tags.find(tag => attr(tag, "name") === "robots") ?? "", "content") ?? "";
    const main = /<main\b[^>]*>([\s\S]*?)<\/main>/u.exec(body)?.[1] ?? body;
    // Tags are ASCII. Avoid /u with backreferences: JavaScriptCore on Windows
    // misses these matches when the input contains 16-bit text (e.g. U+2019).
    const headings = [...main.matchAll(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/g)].map(match => ({ level: Number(match[1]), text: text(match[2]) }));
    const images = [...main.matchAll(/<img\b[^>]*>/gu)].map(match => {
      const src = attr(match[0], "src") ?? "";
      return { id: photos.find(photo => photo?.url === src)?.id ?? null, src, alt: attr(match[0], "alt") };
    });
    const links = { total: 0, internal: 0, external: 0, unlabelled: 0 };
    const destinations = new Set<string>();
    let genericLinks = 0;
    for (const match of main.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gu)) {
      const href = attr(match[1], "href"); if (!href) continue;
      links.total++;
      try {
        const target = new URL(href, page.url);
        if (target.origin === new URL(baseUrl).origin) {
          links.internal++;
          target.search = target.hash = "";
          if (target.href !== page.url && siteUrls.has(target.href)) destinations.add(target.href);
        } else links.external++;
      } catch { links.external++; }
      // The renderer labels its linked offer cards by the title, not the action text.
      if (attr(match[1], "aria-labelledby")?.trim()) continue;
      const imageLabel = /<img\b[^>]*>/u.exec(match[2])?.[0];
      const label = attr(match[1], "aria-label")?.trim() || text(match[2]) || (imageLabel && attr(imageLabel, "alt")?.trim());
      if (!label) links.unlabelled++;
      else if (isGenericSeoLink(label)) genericLinks++;
    }
    const prose = text(main), wordCount = seoWords(prose, project.language).length;
    // Exclude headings from the comparison: a title must describe the prose,
    // rather than validate itself merely by appearing again in the H1.
    const paragraphs = [...main.matchAll(/<(p|li|dd)\b[^>]*>([\s\S]*?)<\/\1>/g)].map(match => text(match[2])).filter(Boolean);
    const substantive = paragraphs.join(" ");
    // Shared navigation, cards pointing to another page and the site-wide
    // tagline are not independent editorial text. Keep short original prose
    // in the denominator so one repeated sentence cannot outweigh a page.
    const editorial = main.replace(/<nav\b[^>]*>[\s\S]*?<\/nav>/gu, " ").replace(/<a\b[^>]*>[\s\S]*?<\/a>/gu, " ");
    const distinct = new Set([...editorial.matchAll(/<(p|li|dd)\b[^>]*>([\s\S]*?)<\/\1>/g)]
      .map(match => compare(text(match[2]))).filter(value => value && value !== slogan)
      .map(value => value.replace(/[\p{P}\s]+/gu, " ").trim()).filter(Boolean));
    paragraphsByPage.set(page.key, [...distinct]);
    const findings: GeneratedPageSeoAudit["findings"] = [];
    const add = (code: GeneratedSeoFindingCode, status: SeoQualityStatus, category: "technical" | "content" | "information", weight: number, value?: number | string, blocking = false) =>
      findings.push({ code, status, category, weight, ...(value !== undefined ? { value } : {}), ...(blocking ? { blocking } : {}) });
    add("title", !title ? "fail" : [...title].length < 25 || [...title].length > 65 ? "warning" : "pass", "content", 8, [...title].length);
    add("description", !description ? "fail" : [...description].length < 70 || [...description].length > 160 ? "warning" : "pass", "content", 6, [...description].length);
    const h1 = headings.filter(heading => heading.level === 1).map(heading => heading.text);
    add("h1", h1.length === 1 && !!h1[0] ? "pass" : "fail", "technical", 10, h1.length);
    add("headingOrder", headings.some((heading, i) => i > 0 && heading.level > headings[i - 1].level + 1) ? "warning" : "pass", "technical", 5);
    add("imageAlt", images.some(image => image.alt === null || !image.alt.trim()) ? "warning" : "pass", "content", 4, images.filter(image => !image.alt?.trim()).length);
    add("linkText", links.unlabelled || genericLinks ? "warning" : "pass", "content", 4, links.unlabelled + genericLinks);
    add("wordCount", wordCount < 100 ? "warning" : "pass", "content", 3, wordCount);
    add("canonical", canonicalUrl === page.url ? "pass" : "fail", "technical", 15, canonicalUrl);
    // A draft's deliberate noindex is correct; it is not an SEO quality failure.
    add("indexability", robots === (indexable ? "index, follow" : "noindex, nofollow") ? "pass" : "warning", "information", 0, robots);
    add("language", seoLanguageStatus(project.language, substantive), "technical", 5, project.language);
    const titleAlignment = seoTopicAlignment(title, substantive, project.language);
    const headingAlignment = seoTopicAlignment(h1.join(" "), substantive, project.language);
    const topicStatus = [titleAlignment, headingAlignment].some(value => value.status === "warning") ? "warning"
      : [titleAlignment, headingAlignment].every(value => value.status === "pass") ? "pass" : "unknown";
    add("topicAlignment", topicStatus, "content", 12, `SEO ${titleAlignment.matched}/${titleAlignment.terms} · H1 ${headingAlignment.matched}/${headingAlignment.terms}`);
    const descriptionAlignment = seoTopicAlignment(description, substantive, project.language);
    add("descriptionAlignment", descriptionAlignment.status, "content", 8, `${descriptionAlignment.matched}/${descriptionAlignment.terms}`);
    const repetition = seoTextRepetition(substantive, project.language);
    add("textRepetition", repetition.status, "content", 12, repetition.largestShare);
    const duplication = seoParagraphDuplication(paragraphs);
    add("paragraphDuplication", duplication.status, "content", 10, duplication.repeated);
    add("internalLinks", destinations.size > 0 ? "pass" : "warning", "technical", 5, destinations.size);
    return { id: page.key, title: { value: title, length: [...title].length }, description: { value: description, length: [...description].length }, canonicalUrl, robots, indexable,
      h1, headings, images, links, wordCount, score: null, quality: assessSeoPageQuality(findings), findings };
  });
  for (const page of audits) {
    for (const [field, code] of [["title", "duplicateTitle"], ["description", "duplicateDescription"]] as const) {
      const relatedPages = audits.filter(other => other !== page && compare(other[field].value) === compare(page[field].value)).map(other => other.id);
      page.findings.push({ code, status: relatedPages.length ? "warning" : "pass", category: "content", weight: 5, relatedPages });
    }
    // Compare substantial paragraphs already present in this single project.
    // Navigation, headings, short CTAs and other projects never enter this check.
    const paragraphs = paragraphsByPage.get(page.id) ?? [], significant = paragraphs.filter(paragraph => [...paragraph].length >= 60);
    const total = paragraphs.reduce((sum, paragraph) => sum + [...paragraph].length, 0);
    const relatedPages = audits.filter(other => other !== page && significant.length > 0 && (() => {
      const elsewhere = new Set(paragraphsByPage.get(other.id));
      const shared = significant.filter(paragraph => elsewhere.has(paragraph));
      return shared.reduce((sum, paragraph) => sum + [...paragraph].length, 0) / total >= .7;
    })()).map(other => other.id);
    page.findings.push({ code: "duplicateContent", status: !significant.length ? "unknown" : relatedPages.length ? "fail" : "pass", category: "content", weight: 12, relatedPages, value: relatedPages.length });
    page.quality = assessSeoPageQuality(page.findings);
    page.score = page.quality.score;
  }
  return { version: 1, pages: audits };
}
