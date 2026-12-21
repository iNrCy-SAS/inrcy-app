import type { SiteGeneratedPageId, SiteGeneratedProject } from "./generationContracts";
import { parseGeneratedSite } from "./generatedProject";
import { renderStaticSiteBody, staticSiteBaseUrl, staticSiteMetadata, staticSitePages } from "./siteStaticRenderer";
import { staticSitePageHead } from "./siteStaticSeo";
import { wordPressHeadingRelevance, type WordPressHeadingIssue } from "./wordpressHeadingRelevance";
import { assessSeoPageQuality, foldSeoText, isGenericSeoLink, isPlaceholderSeoHeading, seoHeadingSignature, seoParagraphSignature, seoRepeatedTerms,
  seoWords, seoTopicAlignment, seoTextRepetition, seoParagraphDuplication, seoLanguageStatus,
  type SeoPageQuality, type SeoQualitySignal, type SeoQualityStatus } from "./seoPageQuality";

export type GeneratedSeoFindingCode = "title" | "description" | "duplicateTitle" | "duplicateDescription" | "h1" | "headingOrder" | "imageAlt" | "linkText" | "wordCount" | "canonical" | "indexability"
  | "language" | "topicAlignment" | "descriptionAlignment" | "textRepetition" | "paragraphDuplication" | "duplicateContent" | "internalLinks";
export type GeneratedPageSeoAudit = {
  id: SiteGeneratedPageId;
  title: { value: string; length: number }; description: { value: string; length: number };
  canonicalUrl: string; robots: string; indexable: boolean;
  h1: string[]; headings: { level: number; text: string }[];
  headingSections: number[];
  headingConflicts?: WordPressHeadingIssue[];
  images: { id: string | null; src: string; alt: string | null }[];
  links: { total: number; internal: number; external: number; unlabelled: number };
  wordCount: number; score: number | null; quality: SeoPageQuality;
  findings: ({ code: GeneratedSeoFindingCode; value?: number | string; relatedPages?: SiteGeneratedPageId[];
    examples?: string[]; sectionIndex?: number; imageId?: string; target?: "title" | "description" | "headings" | "content" } & SeoQualitySignal)[];
};
export type GeneratedSiteSeoAudit = { version: 1; pages: GeneratedPageSeoAudit[] };
type AuditOptions = { baseUrl?: string; indexable?: boolean };

// Keep the expensive HTML rendering and segmentation shared by the draft,
// preview and SEO panel. Never store drafts or results in browser storage.
const previews = new WeakMap<SiteGeneratedProject, { signature: string; audit: GeneratedSiteSeoAudit }>();
export function readGeneratedSiteSeo(project: SiteGeneratedProject, options: AuditOptions = {}) {
  const signature = JSON.stringify([options.baseUrl, options.indexable === true, project]);
  const current = previews.get(project);
  if (current?.signature === signature) return current.audit;
  const audit = auditGeneratedSiteSeo(project, options);
  previews.set(project, { signature, audit });
  return audit;
}

export function summarizeGeneratedSeoPages(pages: GeneratedSiteSeoAudit["pages"]) {
  const issues = pages.map(page => page.findings.filter(item => item.weight > 0 && (item.status === "warning" || item.status === "fail")).length);
  const lowest = pages.reduce<GeneratedPageSeoAudit|null>((worst, page) =>
    !worst || (page.score ?? -1) < (worst.score ?? -1) ? page : worst,null);
  const complete = pages.length > 0 && pages.every(page => page.score !== null && page.quality.level !== "unknown");
  const mean = complete ? Math.round(pages.reduce((sum,page) => sum + page.score!, 0) / pages.length) : null;
  const totalIssues = issues.reduce((sum,count) => sum + count, 0);
  // A rounded mean of 99.75 still has a page to review.
  const perfect = lowest?.score === 100 && !totalIssues;
  return {
    score: mean === 100 && !perfect ? 99 : mean,
    pages: pages.length, issues: totalIssues, pagesWithIssues: issues.filter(Boolean).length,
    lowestPageId: lowest?.id ?? null,
  };
}
export function generatedSiteSeoSummary(project: SiteGeneratedProject, options: AuditOptions = {}) {
  return summarizeGeneratedSeoPages(readGeneratedSiteSeo(project, options).pages);
}
const plain = (value: unknown, maximum: number): value is string => typeof value === "string" && !!value.trim() && value.length <= maximum
  && value === value.trim() && !/[<>\p{C}\u202a-\u202e\u2066-\u2069]/u.test(value);
const compare = (value: string) => value.normalize("NFKC").replace(/\s+/gu, " ").trim().toLocaleLowerCase();
const paragraphKey = (value: string) => compare(value).replace(/[\p{P}\s]+/gu, " ").trim();
const examplesOf = (values: string[]) => [...new Set(values.filter(Boolean))].slice(0, 3).map(value=>value.length>138?value.slice(0,135).trimEnd()+"…":value);
export function informativeImageAlt(value: string) {
  const alt = foldSeoText(value);
  return Boolean(alt) && !/^(?:photo|photographie|image|picture|img|dsc|screenshot|foto|bild|imagen|immagine|afbeelding|gorsel|图片|照片|รูปภาพ|placeholder|alt text|texte alternatif)(?:[-_ #]*\d+)?$/u.test(alt)
    && !/^(?:https?:\/\/|data:image\/)|\.(?:png|jpe?g|gif|webp|avif|bmp|tiff?|svg)(?:[?#].*)?$/iu.test(alt);
}

/** Freeze the CURRENT effective search listings before enabling exact overrides.
 * This includes the historical renderer's fallback and duplicate repair. */
function reviewedSeo(project: SiteGeneratedProject): NonNullable<SiteGeneratedProject["seo"]> {
  return { version: 2, pages: project.pages.map(page => ({ id: page.id, ...staticSiteMetadata(project, page.id) })) };
}
/** A paragraph edit must not implicitly rewrite the renderer's fallback
 * description, even on an older draft that has never reviewed its metadata. */
export function withGeneratedPageBodies(value: SiteGeneratedProject, pageId: SiteGeneratedPageId, bodies: string[]) {
  const project=parseGeneratedSite(value), page=project?.pages.find(item=>item.id===pageId);
  if (!project || !page || bodies.length!==page.sections.length || !bodies.every(body=>plain(body,1200))) return null;
  return parseGeneratedSite({...project,seo:reviewedSeo(project),pages:project.pages.map(item=>item!==page?item:{
    ...item, sections:item.sections.map((section,index)=>({...section,body:bodies[index]})),
  })});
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
  // Renderer v2 reads the explicit hero heading instead of page.title. Keep
  // the latter intact (it can still supply navigation labels or the kicker).
  const hero=project.artDirection?.version===2 ? page.sections.find(section=>section.type==="hero") : undefined;
  const hasOverride=hero?.presentation?.heroHeading!==undefined;
  return parseGeneratedSite({ ...project, seo: reviewedSeo(project), pages: project.pages.map(item => item !== page ? item : {
    ...item, ...(patch.h1 !== undefined && !hasOverride ? { title: patch.h1 } : {}), sections: item.sections.map((section, index) => ({
      ...section, ...(changed.has(index) ? { title: changed.get(index)! } : {}),
      ...(patch.h1 !== undefined && hasOverride && section===hero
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

export function auditGeneratedSiteSeo(value: SiteGeneratedProject, options: AuditOptions = {}): GeneratedSiteSeoAudit {
  const project = parseGeneratedSite(value);
  if (!project) throw new Error("SITE_STATIC_INVALID_PROJECT");
  const baseUrl = staticSiteBaseUrl(options.baseUrl ?? "https://preview.invalid/"), pages = staticSitePages(project, baseUrl);
  const urls = Object.fromEntries(pages.map(page => [page.key, page.url])), indexable = options.indexable === true;
  const photos = [project.visuals?.hero, project.visuals?.logo, ...(project.visuals?.gallery ?? [])];
  const paragraphsByPage = new Map<SiteGeneratedPageId, string[]>();
  const siteUrls = new Set(pages.map(page => page.url));
  const slogan = compare(project.tagline);
  const audits: GeneratedPageSeoAudit[] = pages.map(page => {
    const source = project.pages.find(item=>item.id===page.key)!;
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
    // Match the actual section wrapper, not just a title anywhere in main.
    // A paragraph above H1 may have exactly the same wording as a later H2.
    // The historical renderer emits every section in source order without IDs.
    const headingSections = [...main.matchAll(/<section\b([^>]*\bdata-section="[^"]+"[^>]*)>([\s\S]*?)<\/section>/gu)].flatMap((block,order)=>{
      const marker=attr(block[1],"id")??"", prefix="inrcy-section-"+page.key+"-";
      const index=project.artDirection?.version===2 ? Number(marker.startsWith(prefix)?marker.slice(prefix.length):0)-1 : order;
      const section=source.sections[index], h2=/<h2\b[^>]*>([\s\S]*?)<\/h2>/u.exec(block[2]);
      return section && h2 && attr(block[1],"data-section")===section.type
        && seoHeadingSignature(text(h2[1]))===seoHeadingSignature(section.title)?[index]:[];
    });
    const images = [...main.matchAll(/<img\b[^>]*>/gu)].map(match => {
      const src = attr(match[0], "src") ?? "";
      return { id: photos.find(photo => photo?.url === src)?.id ?? null, src, alt: attr(match[0], "alt") };
    });
    const links = { total: 0, internal: 0, external: 0, unlabelled: 0 };
    const destinations = new Set<string>();
    const genericLinks: string[] = [];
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
      else if (isGenericSeoLink(label)) genericLinks.push(label);
    }
    // Shared navigation, cards pointing to another page and the site-wide
    // tagline are not independent editorial text. Keep short original prose
    // in the denominator so one repeated sentence cannot outweigh a page.
    const editorial = main.replace(/<nav\b[^>]*>[\s\S]*?<\/nav>/gu, " ").replace(/<a\b[^>]*>[\s\S]*?<\/a>/gu, " ");
    // A heading, a repeated site slogan or a navigation link must not
    // validate a short or unrelated page merely by repeating its title.
    const paragraphs = [...editorial.matchAll(/<(p|li|dd)\b[^>]*>([\s\S]*?)<\/\1>/g)]
      .map(match=>text(match[2])).filter(value => value && compare(value) !== slogan);
    const substantive = paragraphs.join(" "), wordCount = seoWords(substantive,project.language).length;
    const distinct = new Set(paragraphs.map(paragraphKey).filter(Boolean));
    paragraphsByPage.set(page.key, [...distinct]);
    const findings: GeneratedPageSeoAudit["findings"] = [];
    const add = (code: GeneratedSeoFindingCode, status: SeoQualityStatus, category: "technical" | "content" | "information", weight: number, value?: number | string,
      evidence?: Pick<GeneratedPageSeoAudit["findings"][number],"examples"|"sectionIndex"|"imageId"|"target">) =>
      findings.push({ code, status, category, weight, ...(value !== undefined ? { value } : {}), ...evidence });
    add("title", !title ? "fail" : [...title].length < 25 || [...title].length > 65 ? "warning" : "pass", "content", 8, [...title].length);
    add("description", !description ? "fail" : [...description].length < 70 || [...description].length > 160 ? "warning" : "pass", "content", 6, [...description].length);
    const h1 = headings.filter(heading => heading.level === 1).map(heading => heading.text);
    const missingH1=h1.length!==1 || !h1[0];
    add("h1", missingH1 ? "fail" : isPlaceholderSeoHeading(h1[0]) ? "warning" : "pass", "technical", 10, h1.length,
      {examples:examplesOf(h1),...(!missingH1?{target:"headings"}:{})});
    const seenHeadings = new Set<string>(), weakHeadings: string[] = [], skipped: string[] = [];
    for (const [index,heading] of headings.entries()) {
      if (heading.level > (headings[index-1]?.level ?? 0) + 1) skipped.push(heading.text);
      if (heading.level!==2 && heading.level!==3) continue;
      const signature=heading.level+"|"+seoHeadingSignature(heading.text);
      if (!heading.text || isPlaceholderSeoHeading(heading.text) || seenHeadings.has(signature)) weakHeadings.push(heading.text);
      seenHeadings.add(signature);
    }
    // The trade check is a pure lexical comparison of this renderer's own
    // visible text. No external document or WordPress connection is involved.
    const unrelated = wordPressHeadingRelevance({ title, headings, lang:project.language,
      content:{source:"main",text:text(main),paragraphs,truncated:false} }) ?? [];
    const affected=[...unrelated.map(item=>item.text),...weakHeadings];
    const sectionIndex=headingSections.find(index=>affected.some(value=>seoHeadingSignature(value)===seoHeadingSignature(source.sections[index].title)))??-1;
    add("headingOrder", affected.length || skipped.length ? "warning" : "pass", "technical", 5, affected.length+skipped.length,
      {examples:examplesOf([...affected,...skipped]),...(sectionIndex>=0?{sectionIndex,...(!skipped.length?{target:"headings"}:{})}:{})});
    const badImages = images.filter(image=>!informativeImageAlt(image.alt??""));
    add("imageAlt", !images.length ? "unknown" : badImages.length ? "warning" : "pass", "content", images.length ? 4 : 0, badImages.length,
      {examples:examplesOf(badImages.map(image=>image.alt??"")),imageId:badImages.find(image=>image.id)?.id??undefined});
    const linkIndex=source.sections.findIndex(section=>section.cta && genericLinks.includes(section.cta.label));
    add("linkText", !links.total ? "unknown" : links.unlabelled || genericLinks.length ? "warning" : "pass", "content", links.total ? 4 : 0, links.unlabelled + genericLinks.length,
      {examples:examplesOf(genericLinks),...(linkIndex>=0?{sectionIndex:linkIndex}:{})});
    add("wordCount", wordCount < 100 ? "warning" : "pass", "content", 3, wordCount);
    add("canonical", canonicalUrl === page.url ? "pass" : "fail", "technical", 15, canonicalUrl);
    // A draft's deliberate noindex is correct; it is not an SEO quality failure.
    add("indexability", robots === (indexable ? "index, follow" : "noindex, nofollow") ? "pass" : "warning", "information", 0, robots);
    add("language", seoLanguageStatus(project.language, substantive), "technical", 5, project.language);
    const titleAlignment = seoTopicAlignment(title, substantive, project.language);
    const headingAlignment = seoTopicAlignment(h1.join(" "), substantive, project.language);
    const topicStatus = [titleAlignment, headingAlignment].some(value => value.status === "warning") ? "warning"
      : [titleAlignment, headingAlignment].every(value => value.status === "pass") ? "pass" : "unknown";
    const titleIssue=titleAlignment.status==="warning", headingIssue=headingAlignment.status==="warning";
    add("topicAlignment", topicStatus, "content", 12, `SEO ${titleAlignment.matched}/${titleAlignment.terms} · H1 ${headingAlignment.matched}/${headingAlignment.terms}`,
      {examples:examplesOf([...(titleIssue?[title]:[]),...(headingIssue?h1:[])]),
        ...(titleIssue&&headingAlignment.status==="pass"?{target:"title"}:headingIssue&&titleAlignment.status==="pass"?{target:"headings"}:{})});
    const descriptionAlignment = seoTopicAlignment(description, substantive, project.language);
    add("descriptionAlignment", descriptionAlignment.status, "content", 8, `${descriptionAlignment.matched}/${descriptionAlignment.terms}`,
      {examples:examplesOf([description]),target:"description"});
    const repetition = seoTextRepetition(substantive, project.language);
    const terms = repetition.status==="fail" || repetition.status==="warning" ? seoRepeatedTerms(substantive,project.language) : [];
    const repeatingIndex=source.sections.findIndex(section=>terms.some(term=>foldSeoText(section.body).includes(term)));
    add("textRepetition", repetition.status, "content", 12, repetition.largestShare,
      {examples:terms,...(repeatingIndex>=0?{sectionIndex:repeatingIndex}:{})});
    const duplication = seoParagraphDuplication(paragraphs,seoParagraphSignature);
    const seenParagraphs = new Set<string>(), repeated: string[]=[];
    for (const paragraph of paragraphs) {
      const signature=seoParagraphSignature(paragraph);
      if (signature.length<60) continue;
      if (seenParagraphs.has(signature)) repeated.push(paragraph);
      seenParagraphs.add(signature);
    }
    let duplicateIndex=-1;
    for (let index=source.sections.length-1;index>=0 && repeated.length;index--) {
      const body=seoParagraphSignature(source.sections[index].body);
      if(repeated.some(value=>body.includes(seoParagraphSignature(value)))){duplicateIndex=index;break;}
    }
    add("paragraphDuplication", duplication.status, "content", 10, duplication.repeated,
      {examples:examplesOf(repeated),...(duplicateIndex>=0?{sectionIndex:duplicateIndex}:{})});
    add("internalLinks", destinations.size > 0 ? "pass" : "warning", "technical", 5, destinations.size);
    return { id: page.key, title: { value: title, length: [...title].length }, description: { value: description, length: [...description].length }, canonicalUrl, robots, indexable,
      h1, headings, headingSections, ...(unrelated.length?{headingConflicts:unrelated}:{}), images, links, wordCount, score: null, quality: assessSeoPageQuality(findings), findings };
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
    const sharedSamples = new Set<string>();
    const relatedPages = audits.filter(other => other !== page && significant.length > 0 && (() => {
      const elsewhere = new Set(paragraphsByPage.get(other.id));
      const shared = significant.filter(paragraph => elsewhere.has(paragraph));
      if (shared.reduce((sum, paragraph) => sum + [...paragraph].length, 0) / total < .7) return false;
      for (const sample of shared) sharedSamples.add(sample);
      return true;
    })()).map(other => other.id);
    const sections=project.pages.find(item=>item.id===page.id)!.sections;
    const sectionIndex=sharedSamples.size?sections.findIndex(section=>{
      const body=paragraphKey(section.body);
      return [...sharedSamples].some(sample=>body.includes(sample));
    }):-1;
    page.findings.push({ code: "duplicateContent", status: !significant.length ? "unknown" : relatedPages.length ? "fail" : "pass", category: "content", weight: 12, relatedPages, value: relatedPages.length,
      ...(sectionIndex>=0?{sectionIndex,examples:examplesOf([sections[sectionIndex].body])}:{}) });
    page.quality = assessSeoPageQuality(page.findings);
    page.score = page.quality.score;
  }
  return { version: 1, pages: audits };
}
