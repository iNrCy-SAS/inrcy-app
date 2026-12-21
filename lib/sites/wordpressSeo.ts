import "server-only";
import { ambiguousSeoLinkLabels, foldSeoText, isGenericSeoLink, isPlaceholderSeoHeading, seoHeadingSignature, seoParagraphSignature } from "./seoPageQuality";
import type { WordPressContentDocument } from "@/lib/sites/wordpressContent";
import type { WordPressPublicSeoSnapshot } from "./wordpressPreview";
import { wordPressElementorAiSnapshot, wordPressElementorAiTextSupported } from "./wordpressElementorAiCapabilities";
import { extractWordPressSeoContent } from "./wordpressPreviewDocument";
import { wordPressHeadingRelevance, type WordPressHeadingIssue } from "./wordpressHeadingRelevance";
import { contentInstructions, editorialSource, sourceMatchesFinding, wordPressSeoSources, type ContentFinding } from "./wordpressSeoOptimization";
import { assessSeoPageQuality, googleIndexingBlocked, sameSeoCanonical, seoLanguageStatus, seoParagraphDuplication, seoTextRepetition, seoTopicAlignment, seoWords, type SeoPageQuality, type SeoQualityCategory } from "./seoPageQuality";

export type WordPressSeoFindingCode =
  | "SEO_TITLE" | "SEO_DESCRIPTION" | "SEO_H1" | "SEO_HEADING_ORDER" | "SEO_IMAGE_ALT"
  | "SEO_LINK_TARGET" | "SEO_LINK_TEXT" | "SEO_WORD_COUNT" | "SEO_CANONICAL"
  | "SEO_INDEXABILITY" | "SEO_CONTENT_COMPLETE" | "SEO_EDITOR_SUPPORT"
  | "SEO_LANGUAGE" | "SEO_TOPIC_ALIGNMENT" | "SEO_HEADING_RELEVANCE" | "SEO_DESCRIPTION_ALIGNMENT" | "SEO_TEXT_REPETITION"
  | "SEO_PARAGRAPH_DUPLICATION" | "SEO_INTERNAL_LINKS" | "SEO_STRUCTURED_DATA" | "SEO_CANONICAL_TARGET"
  | "SEO_MOBILE_VIEWPORT" | "SEO_INSECURE_RESOURCES" | "SEO_FRAGMENT_TARGETS";
export type WordPressSeoFinding = {
  code: WordPressSeoFindingCode;
  status: "pass" | "warning" | "fail" | "unknown";
  severity: "info" | "warning" | "error";
  evidence: string[];
  recommendation: string;
  category: SeoQualityCategory;
  weight: number;
  blocking: boolean;
  action?: { kind: "ai" | "wordpress" | "verify"; instruction: string | null; fields: string[]; automatic?: boolean };
};
export type WordPressSeoAudit = {
  auditedAt: string;
  contentRevision: string;
  scope: "wordpress-rendered-content-and-readable-meta" | "public-page-and-wordpress-content";
  publicPage?: { url: string; status: number; checked: boolean; language: string | null };
  score: number | null;
  quality: SeoPageQuality;
  coverage: { known: number; unknown: number; total: number };
  findings: WordPressSeoFinding[];
  metrics: {
    headCounts?: WordPressPublicSeoSnapshot["headCounts"];
    publicChecks?: WordPressPublicSeoSnapshot["publicChecks"];
    genericLinks?: string[];
    linkLabels?: { issues: number; ambiguous?: number; examples: { text: string; destination: string | null }[] };
    repeatedHeadings?: string[];
    placeholderHeadings?: string[];
    emptyHeadings?: number;
    wordCount: number;
    title: { value: string | null; length: number | null; source: string; confirmed: boolean };
    description: { value: string | null; length: number | null; source: string; confirmed: boolean };
    headings: { level: number; text: string }[];
    headingRelevance?: WordPressHeadingIssue[];
    headingCounts: Record<"h1" | "h2" | "h3" | "h4" | "h5" | "h6", number>;
    topicAlignment?: { title: ReturnType<typeof seoTopicAlignment>; h1: ReturnType<typeof seoTopicAlignment> };
    images: { total: number; missingAlt: number; emptyAlt: number; genericAlt?: number; repeatedAlt?: number; examples?: { src: string; alt: string | null }[] };
    links: { total: number; internal: number; external: number; invalid: number; emptyText: number; examples?: { href: string; text: string }[] };
    canonicalUrl: string | null;
    indexability: { indexAllowed: boolean | null; source: "wordpress-status-and-readable-meta"; robots?: string | null };
  };
  limitations: string[];
};

function entities(value: string): string {
  const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
  return value.replace(/&(?:#(x[0-9a-f]{1,6}|\d{1,7})|([a-z]+));/giu, (original, numeric: string | undefined, name: string | undefined) => {
    if (name) return named[name.toLowerCase()] ?? original;
    const number = numeric?.toLowerCase().startsWith("x") ? Number.parseInt(numeric.slice(1), 16) : Number(numeric);
    return number > 0 && number <= 0x10ffff && !(number >= 0xd800 && number <= 0xdfff) ? String.fromCodePoint(number) : " ";
  });
}
function text(value: string) { return entities(value.replace(/<[^>]*>/gu, " ")).replace(/\s+/gu, " ").trim(); }
function attributes(value: string): Record<string, string> {
  const result: Record<string, string> = Object.create(null) as Record<string, string>;
  for (const match of value.matchAll(/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/gu)) {
    const key = match[1].toLowerCase();
    if (!Object.hasOwn(result, key)) result[key] = entities(match[2] ?? match[3] ?? match[4] ?? "");
  }
  return result;
}

function imageQuality(list: WordPressPublicSeoSnapshot["images"], pageUrl: string) {
  const assets = new Map<string, Set<string>>();
  const examples: WordPressPublicSeoSnapshot["images"] = [];
  const metrics = { total: list.length, missingAlt: 0, emptyAlt: 0, genericAlt: 0, repeatedAlt: 0, examples };
  const record = (src: string, alt: string | null) => {
    if (examples.length < 12) examples.push({ src: src.split(/[?#]/u, 1)[0].slice(-200), alt: alt?.slice(0, 160) ?? null });
  };
  for (const { src, alt } of list) {
    if (alt === null) { metrics.missingAlt++; record(src, null); continue; }
    if (!alt.trim()) { metrics.emptyAlt++; continue; } // Explicitly decorative.
    const label = foldSeoText(alt);
    if (/^(?:(?:image|img|photo|photographie|picture|foto|bild|imagen|immagine|afbeelding|gorsel|图片|照片|รูปภาพ|dsc|pxl|screenshot)(?:[-_ #]*\d+)?|alt text|texte alternatif|placeholder|untitled|sans titre)$/u.test(label)
      || /^(?:https?:\/\/|data:image\/)|\.(?:png|jpe?g|gif|webp|avif|bmp|tiff?|svg)(?:[?#].*)?$/u.test(label)) {
      metrics.genericAlt++;
      record(src, alt);
      continue;
    }
    // Exclude logos, tiny labels and resized copies of one WordPress asset.
    if (!src || label.length < 8 || /\blogo\b/u.test(label)) continue;
    try {
      const url = new URL(src, pageUrl);
      if (!/^https?:$/u.test(url.protocol) || url.username || url.password) continue;
      const asset = url.host + url.pathname.replace(/(?:-\d+x\d+|-scaled|@\dx)(?=\.[a-z0-9]+$)/iu, "");
      let seen = assets.get(label);
      if (!seen) { seen = new Set(); assets.set(label, seen); }
      if (seen.has(asset)) continue;
      seen.add(asset);
      if (seen.size >= 3) { metrics.repeatedAlt += seen.size === 3 ? 2 : 1; record(src, alt); }
    } catch { /* An unknown source cannot establish that the pictures differ. */ }
  }
  return metrics;
}

function duplicateSnippet(value: string | null, kind: "title" | "description") {
  if (!value) return false;
  const parts = value.split(kind === "title" ? /\s+[|–—-]\s+/u : /[.!?。！？]+(?:\s+|$)/u)
    .map(seoParagraphSignature).filter(segment => segment.length >= (kind === "title" ? 8 : 30));
  return new Set(parts).size < parts.length;
}

/** Local heuristics, not a crawl or a search-ranking prediction. The rendered
 * post fragment excludes theme templates/head, so unknowns stay explicit. */
export function auditWordPressSeo(document: WordPressContentDocument, publicPage?: WordPressPublicSeoSnapshot, projectedContent?: WordPressPublicSeoSnapshot["content"]): WordPressSeoAudit {
  const elementor = wordPressElementorAiSnapshot(document);
  const publicReadable = publicPage?.status === 200;
  const html = document.content.rendered.replace(/<!--[\s\S]*?-->/gu, "").replace(/<(script|style|template|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/giu, "");
  const content = projectedContent ?? (publicReadable && publicPage?.content ? publicPage.content : extractWordPressSeoContent(html));
  const bodyText = content.text;
  // Segment words in Thai and Chinese too; whitespace-only counting reports an
  // entire paragraph as a single word for these supported application locales.
  const wordCount = bodyText ? seoWords(bodyText, publicPage?.lang).length : 0;
  const headings: { level: number; text: string }[] = [];
  const headingCounts = { h1: 0, h2: 0, h3: 0, h4: 0, h5: 0, h6: 0 };
  let headingSkips = 0;
  let previousLevel = 0;
  const sectionTitles = new Set<string>(), repeatedHeadings = new Set<string>(), placeholderHeadings = new Set<string>();
  let emptyHeadings = 0;
  const foundHeadings = publicReadable ? publicPage.headings : [...html.matchAll(/<h([1-6])\b(?:[^>"']|"[^"]*"|'[^']*')*>([\s\S]*?)<\/h\1\s*>/giu)].map(match => ({ level: Number(match[1]), text: text(match[2]) }));
  for (const heading of foundHeadings) {
    const level = heading.level;
    const label = seoHeadingSignature(heading.text);
    if (!label) emptyHeadings++;
    else if (level === 2 || level === 3) {
      const key = level + "|" + label;
      if (sectionTitles.has(key)) repeatedHeadings.add(heading.text.slice(0, 120));
      if (isPlaceholderSeoHeading(label)) placeholderHeadings.add(heading.text.slice(0, 120));
      sectionTitles.add(key);
    }
    headingCounts[`h${level}` as keyof typeof headingCounts]++;
    if (previousLevel ? level > previousLevel + 1 : publicReadable && level > 2) headingSkips++;
    previousLevel = level;
    if (headings.length < 100) headings.push({ level, text: heading.text.slice(0, 300) });
  }
  const imageList = publicReadable ? publicPage.images : [...html.matchAll(/<img\b((?:[^>"']|"[^"]*"|'[^']*')*)>/giu)].flatMap(match => {
    const attrs = attributes(match[1]);
    if (Object.hasOwn(attrs, "hidden") || attrs["aria-hidden"] === "true" || /^(?:presentation|none)$/iu.test(attrs.role)) return [];
    return [{ src: attrs.src ?? "", alt: Object.hasOwn(attrs, "alt") ? attrs.alt : null }];
  });
  const images = imageQuality(imageList, document.url ?? document.siteUrl);
  const links = { total: 0, internal: 0, external: 0, invalid: 0, emptyText: 0, examples: [] as { href: string; text: string }[] };
  const origin = new URL(document.siteUrl).origin;
  const linkList = publicReadable ? publicPage.links : [...html.matchAll(/<a\b((?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/a\s*>/giu)].map(match => {
    const attrs = attributes(match[1]);
    const imageAlt = [...match[2].matchAll(/<img\b((?:[^>"']|"[^"]*"|'[^']*')*)>/giu)].map(image => attributes(image[1]).alt ?? "").join(" ");
    return { href: attrs.href ?? "", text: text(match[2]) || imageAlt.trim() || attrs["aria-label"]?.trim() || "" };
  });
  const genericLinks: string[] = [];
  const ambiguous = ambiguousSeoLinkLabels(linkList, document.url ?? document.siteUrl);
  const labelExamples: { text: string; destination: string | null }[] = [];
  for (const [index, link] of linkList.entries()) {
    links.total++;
    const label = link.text.trim();
    const generic = !!label && isGenericSeoLink(label);
    if (!label) links.emptyText++;
    else if (generic) genericLinks.push(label.slice(0, 100));
    const example: (typeof labelExamples)[number] | null = (!label || generic || ambiguous.has(index)) && labelExamples.length < 10
      ? { text: label.slice(0, 100), destination: null } : null;
    if (example) labelExamples.push(example);
    try {
      if (!link.href?.trim()) throw new Error("EMPTY");
      const url = new URL(link.href, document.url ?? document.siteUrl);
      if (["mailto:", "tel:"].includes(url.protocol)) continue;
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error("UNSAFE");
      if (example) example.destination = (url.origin === origin ? url.pathname : url.origin + url.pathname).slice(0, 180);
      if (url.origin === origin) links.internal++;
      else links.external++;
    } catch { links.invalid++; }
    if (links.examples.length < 12 && (!link.text.trim() || !link.href.trim())) links.examples.push(link);
  }
  const seo = document.metadata.seo;
  const confirmedHead = publicReadable || seo.source === "yoast-head";
  const titleValue = publicReadable ? publicPage.title : seo.title === null ? text(document.title.rendered || document.title.raw || "") || null : entities(seo.title);
  const descriptionValue = publicReadable ? publicPage.description : seo.description === null ? null : entities(seo.description);
  const title = { value: titleValue, length: titleValue === null ? null : [...titleValue].length, source: publicReadable ? "public-html-head" : seo.title === null ? "wordpress-title-fallback" : seo.source, confirmed: publicReadable || confirmedHead && seo.title !== null };
  const description = { value: descriptionValue, length: descriptionValue === null ? null : [...descriptionValue].length, source: publicReadable ? "public-html-head" : seo.source, confirmed: publicReadable || confirmedHead && seo.description !== null };
  const headerLines = publicPage?.xRobotsTagLines ?? (publicPage?.xRobotsTag ? [publicPage.xRobotsTag] : []);
  const robots = publicPage ? [publicPage.robots, ...headerLines].filter(Boolean).join(",") : seo.robotsIndex ?? "";
  const observedBlock = googleIndexingBlocked(publicPage ? publicPage.robots : seo.robotsIndex, null)
    || headerLines.some(line => googleIndexingBlocked(null, line));
  const indexAllowed = document.status !== "publish" ? false : publicPage && publicPage.status !== 200 || observedBlock
    ? false : publicReadable && !publicPage.xRobotsTagTruncated ? true : null;
  const canonicalUrl = publicReadable ? publicPage.canonicalUrl : seo.canonicalUrl;
  const findings: WordPressSeoFinding[] = [];
  const weights: Record<WordPressSeoFindingCode, [SeoQualityCategory, number]> = {
    SEO_TITLE: ["technical", 6], SEO_DESCRIPTION: ["technical", 4], SEO_H1: ["technical", 6], SEO_HEADING_ORDER: ["technical", 4],
    SEO_IMAGE_ALT: ["technical", 4], SEO_LINK_TARGET: ["technical", 5], SEO_LINK_TEXT: ["content", 3], SEO_WORD_COUNT: ["content", 5],
    SEO_CANONICAL: ["technical", 5], SEO_INDEXABILITY: ["information", 0], SEO_CONTENT_COMPLETE: ["information", 0], SEO_EDITOR_SUPPORT: ["information", 0],
    SEO_LANGUAGE: ["technical", 3], SEO_TOPIC_ALIGNMENT: ["content", 15], SEO_HEADING_RELEVANCE: ["content", 0], SEO_DESCRIPTION_ALIGNMENT: ["content", 6], SEO_TEXT_REPETITION: ["content", 14],
    SEO_PARAGRAPH_DUPLICATION: ["content", 10], SEO_INTERNAL_LINKS: ["content", 3], SEO_STRUCTURED_DATA: ["technical", 3], SEO_CANONICAL_TARGET: ["technical", 8],
    SEO_MOBILE_VIEWPORT: ["technical", 3], SEO_INSECURE_RESOURCES: ["technical", 4], SEO_FRAGMENT_TARGETS: ["technical", 3],
  };
  const add = (code: WordPressSeoFindingCode, status: WordPressSeoFinding["status"], evidence: string[], recommendation: string, blocking = false) => {
    const [category, weight] = weights[code];
    findings.push({ code, status, severity: category === "information" ? "info" : status === "fail" ? "error" : status === "warning" ? "warning" : "info", evidence, recommendation, category, weight, blocking });
  };
  const counts = publicReadable ? publicPage.headCounts : undefined;
  const completeBody = !content.truncated && !(document.content.renderedTruncated && !(publicReadable && publicPage?.content));
  const completeLinks = completeBody && links.total < 1000;
  const completeHeadings = completeBody && foundHeadings.length < 500;
  const headingRelevance = completeHeadings && (counts?.title ?? 1) === 1 && (document.status !== "publish" || publicReadable && publicPage.content)
    ? wordPressHeadingRelevance({ title: title.value, headings: foundHeadings, content, lang: publicPage?.lang ?? null }) : undefined;
  // A contradiction is a penalty only. An ordinary intertitle must neither
  // inflate a previous score nor turn an inconclusive analysis into a pass.
  if (headingRelevance?.length) weights.SEO_HEADING_RELEVANCE[1] = 10;
  // No images/links on a fully observed public page means not applicable.
  // Neither award points nor penalize coverage. Incomplete samples stay unknown.
  if (publicReadable && completeBody) {
    if (!images.total) weights.SEO_IMAGE_ALT[1] = 0;
    if (!links.total) { weights.SEO_LINK_TARGET[1] = 0; weights.SEO_LINK_TEXT[1] = 0; }
  }
  const repeatedTitle = duplicateSnippet(title.value, "title");
  const repeatedDescription = duplicateSnippet(description.value, "description");
  add("SEO_TITLE", !title.confirmed ? "unknown" : !title.value?.trim() ? "fail" : (counts?.title ?? 0) > 1 || title.length! < 25 || title.length! > 65 || repeatedTitle || isPlaceholderSeoHeading(title.value) ? "warning" : "pass",
    [`Source: ${title.source}`, title.value === null ? "Title not available" : `Title (${title.length} characters): ${title.value.slice(0, 300)}`, ...(repeatedTitle ? ["Repeated title segment"] : [])],
    !title.confirmed ? "Check the final HTML title in the page head; the WordPress title alone does not confirm it." : "Use a specific, readable title. The 25–65 character range is a heuristic, not a search-engine limit.");
  add("SEO_DESCRIPTION", !description.confirmed ? "unknown" : !description.value?.trim() ? "warning" : (counts?.description ?? 0) > 1 || description.length! < 70 || description.length! > 170 || repeatedDescription ? "warning" : "pass",
    [`Source: ${description.source}`, description.value === null ? "Description not available" : `Description (${description.length} characters): ${description.value.slice(0, 300)}`, ...(repeatedDescription ? ["Repeated description sentence"] : [])],
    "Write a useful, specific description. Search engines may rewrite it; 70–170 characters is only a writing guide.");
  const badH1 = headingCounts.h1 > 1 || foundHeadings.some(h => h.level === 1 && (!h.text.trim() || isPlaceholderSeoHeading(h.text)));
  add("SEO_H1", badH1 ? "warning" : !completeHeadings ? "unknown" : headingCounts.h1 ? "pass" : publicReadable ? "warning" : "unknown",
    [`H1 (${publicReadable ? "public page" : "content fragment"}): ${headingCounts.h1}`, ...headings.filter(heading => heading.level === 1).map(heading => heading.text)], "Check the theme-generated title too. Keep a clear main heading and meaningful sections.");
  add("SEO_HEADING_ORDER", headingSkips || emptyHeadings || repeatedHeadings.size || placeholderHeadings.size ? "warning" : headings.length && completeHeadings ? "pass" : "unknown",
    [`Skipped heading levels: ${headingSkips}; empty: ${emptyHeadings}; duplicate headings: ${repeatedHeadings.size}; placeholders: ${placeholderHeadings.size}`, ...headings.slice(0, 8).map(heading => `H${heading.level}: ${heading.text}`)], "Use a logical heading hierarchy and specific section names.");
  if (headingRelevance) add("SEO_HEADING_RELEVANCE", headingRelevance.length ? "warning" : "pass",
    headingRelevance.slice(0, 5).flatMap(item => [
      `H${item.level} [${item.index}]: ${item.text}`,
      `Unsupported activity: ${item.unsupported.join(", ")}. Supported topic: ${item.topic.join(", ")}. Section: ${item.support[0]}`,
    ]), "Check the flagged heading against its section, the page title and H1. Correct only the heading using supported facts. Never add unsupported activities to the surrounding text.");
  add("SEO_IMAGE_ALT", images.missingAlt || images.genericAlt || images.repeatedAlt ? "warning" : images.total && completeBody && images.total < 1000 ? "pass" : "unknown",
    [`Images: ${images.total}; missing alt: ${images.missingAlt}; empty alt: ${images.emptyAlt}; generic: ${images.genericAlt}; repeated: ${images.repeatedAlt}`], "Check filenames and identical descriptions used for several different images. Empty alt text may be appropriate for decorative images.");
  add("SEO_LINK_TARGET", links.invalid ? "warning" : links.total && completeLinks ? "pass" : "unknown", [`Links: ${links.total}; internal: ${links.internal}; external: ${links.external}; invalid or empty target: ${links.invalid}`], "Replace unsafe or empty link targets. Destination availability is not checked by this audit.");
  const labelIssues = links.emptyText + genericLinks.length + ambiguous.size;
  add("SEO_LINK_TEXT", labelIssues ? "warning" : links.total && completeLinks ? "pass" : "unknown",
    [`Links without text, image alt or aria-label: ${links.emptyText}; generic labels: ${genericLinks.length}; ambiguous labels: ${ambiguous.size}`], "Make the destination clear when a label points to different pages. Check icon-only links too.");
  add("SEO_WORD_COUNT", !completeBody ? "unknown" : wordCount < 120 ? "warning" : "pass", [`Words in rendered content fragment: ${wordCount}`], "Provide enough useful information for the page purpose. There is no universal minimum word count for ranking.");
  add("SEO_CANONICAL", (counts?.canonical ?? 0) > 1 ? "warning" : canonicalUrl ? "pass" : publicReadable ? "warning" : "unknown", [canonicalUrl ? `Readable canonical: ${canonicalUrl}` : "Canonical not available in readable metadata"], "Verify the canonical URL in the final HTML head. This audit does not change it.");
  add("SEO_INDEXABILITY", document.status !== "publish" ? "pass" : indexAllowed === false ? "warning" : indexAllowed === true ? "pass" : "unknown",
    [`WordPress status: ${document.status}`, `Robots: ${robots || "not specified"}`, `Robots source: ${publicPage ? "public-html-and-http-header" : "wordpress-readable-metadata"}`, ...headerLines.map((line, index) => `HTTP robots field ${index + 1}: ${line}`), ...(publicPage?.xRobotsTagTruncated ? ["HTTP robots headers were not completely readable within the safety limit"] : []), ...(publicPage ? [`HTTP: ${publicPage.status}`] : [])], "Indexing is a separate observation, with no effect on page quality. A non-200 public response or an observed noindex directive can be intentional. Do not remove noindex automatically. Drafts should remain private. robots.txt and actual Google indexing require separate checks.");
  add("SEO_CONTENT_COMPLETE", document.content.renderedTruncated ? "warning" : "pass", [document.content.renderedTruncated ? "Rendered content was truncated at the safety limit" : "The returned rendered content fits within the safety limit"], "Use a smaller content section if the safety limit prevents a complete fragment audit.");
  add("SEO_EDITOR_SUPPORT", document.editor.kind === "elementor" && !elementor || document.editor.kind === "unknown" ? "warning" : "pass", [`Editor: ${document.editor.kind}; confidence: ${document.editor.confidence}`, `Editable fields: ${document.editableFields.join(", ") || "none"}`, ...(elementor ? [`Supported Elementor text leaves: ${elementor.items.length}`] : [])], "Supported Elementor text leaves may be proposed individually or as a bounded group. Elementor layout, widget settings and plugin SEO metadata stay protected. Existing block delimiters and HTML structure must be preserved.");
  const prose = content.paragraphs.length ? content.paragraphs.join(" ") : headings.reduce((value, heading) => value.replace(heading.text, " "), bodyText);
  const topic = seoTopicAlignment(title.value, prose, publicPage?.lang);
  const headingTopic = seoTopicAlignment(headings.filter(heading => heading.level === 1).map(heading => heading.text).join(" "), prose, publicPage?.lang);
  // A descriptive H1 must not hide an unrelated search title, or vice versa.
  const topicStatus = [topic, headingTopic].some(value => value.status === "warning") ? "warning"
    : [topic, headingTopic].every(value => value.status === "pass") ? "pass" : "unknown";
  const descriptionTopic = seoTopicAlignment(description.value, prose, publicPage?.lang);
  const repetition = seoTextRepetition(bodyText, publicPage?.lang);
  const paragraphs = seoParagraphDuplication(content.paragraphs, seoParagraphSignature);
  add("SEO_TOPIC_ALIGNMENT", completeBody ? topicStatus : "unknown", [`Lexical title terms found in the main text: ${topic.matched}/${topic.terms}`, `Lexical H1 terms found in the main text: ${headingTopic.matched}/${headingTopic.terms}`, `Text source: ${content.source}`], "Compare the page title and main heading independently with its actual main text. This is a lexical consistency check, not an assessment of search intent or factual correctness.");
  add("SEO_DESCRIPTION_ALIGNMENT", completeBody && description.confirmed ? descriptionTopic.status : "unknown", [`Description terms found in the main text: ${descriptionTopic.matched}/${descriptionTopic.terms}`], "Check that the description accurately summarizes the page. A different wording can be appropriate; review this lexical signal in context.");
  add("SEO_TEXT_REPETITION", completeBody ? repetition.status : "unknown", [`Meaningful words: ${repetition.words}; distinct words: ${repetition.distinct}; most repeated term share: ${repetition.largestShare}%`], "Review excessive repetition and repeated search terms. The measured thresholds are local heuristics, not Google word-density rules.");
  add("SEO_PARAGRAPH_DUPLICATION", completeBody ? paragraphs.status : "unknown", [`Significant paragraphs: ${paragraphs.paragraphs}; repeated paragraphs: ${paragraphs.repeated}`], "Review duplicated paragraphs within this page. No comparison with other pages or external sites was performed.");
  const differentInternal = new Set<string>();
  for (const link of linkList) try {
    const target = new URL(link.href, document.url ?? document.siteUrl);
    if (!link.href.trim() || target.origin !== origin || target.username || target.password
      || /\/(?:wp-content|wp-admin|wp-json|wp-includes)\/|\.(?:png|jpe?g|gif|webp|pdf|zip|svg|mp4|mp3)$/iu.test(target.pathname)) continue;
    target.hash = "";
    if (!sameSeoCanonical(target.href, document.url ?? document.siteUrl)) differentInternal.add(target.href);
  } catch { /* Invalid links are already reported by SEO_LINK_TARGET. */ }
  add("SEO_INTERNAL_LINKS", differentInternal.size ? "pass" : completeLinks && document.url ? "warning" : "unknown", [`Internal links to another URL: ${differentInternal.size}`], "Check that visitors can reach useful related pages. A standalone landing page may not need additional internal links. Link destinations were not fetched.");
  add("SEO_LANGUAGE", seoLanguageStatus(publicReadable ? publicPage.lang : null, bodyText), [`Declared HTML language: ${publicReadable ? publicPage.lang ?? "not observed" : "not observed"}`], "Verify the HTML language and the language of the main text. Script consistency is only a local signal, not automatic language identification.");
  const canonicalTargets = publicPage?.canonicalUrls?.length ? publicPage.canonicalUrls : canonicalUrl ? [canonicalUrl] : [];
  const canonicalMatches = Boolean(document.url && canonicalTargets.length && canonicalTargets.every(value => sameSeoCanonical(value, document.url!)));
  add("SEO_CANONICAL_TARGET", !canonicalTargets.length || !document.url ? "unknown" : canonicalMatches ? "pass" : "warning", canonicalTargets.length ? canonicalTargets.map(value => `Canonical target: ${value}`) : ["Canonical target unavailable"], "Verify why the canonical differs from this page URL. A deliberate duplicate-page canonical can be appropriate. No automatic change or external target crawl was performed.");
  const schema = publicReadable ? publicPage.structuredData : undefined;
  add("SEO_STRUCTURED_DATA", !schema?.present || schema.truncated ? "unknown" : schema.invalid || !schema.types.length ? "warning" : "pass", [schema ? `JSON-LD blocks: ${schema.present}; parseable: ${schema.valid}; invalid: ${schema.invalid}; types: ${schema.types.join(", ") || "none"}` : "Structured data not inspected"], "Only JSON-LD syntax and readable types were checked. Missing structured data is not a general SEO failure. Rich-result eligibility, completeness and factual consistency were not verified.");
  const publicChecks = publicReadable && document.status === "publish" && !publicPage.content?.truncated ? publicPage.publicChecks : undefined;
  const { viewport, resources, fragments } = publicChecks ?? {};
  add("SEO_MOBILE_VIEWPORT", !viewport || viewport.adaptive === null ? "unknown" : viewport.adaptive ? "pass" : "warning",
    [viewport ? `Viewport tags: ${viewport.count}; adaptive: ${viewport.adaptive ?? "conflicting"}` : "Complete public page unavailable"],
    "Check the viewport declaration in the theme head. This static check cannot verify layouts on a device.");
  add("SEO_INSECURE_RESOURCES", !resources?.checked ? "unknown" : resources.insecure ? "warning" : "pass",
    resources ? [`HTML resource references on HTTPS: ${resources.checked}; HTTP: ${resources.insecure}`, ...resources.examples] : ["Complete public page unavailable"],
    "Prefer HTTPS for resources declared by the public HTML. No resources were fetched and automatic upgrades were not tested.");
  add("SEO_FRAGMENT_TARGETS", !fragments?.checked ? "unknown" : fragments.missing ? "warning" : "pass",
    fragments ? [`Distinct local anchors: ${fragments.checked}; missing targets: ${fragments.missing}`, ...fragments.examples] : ["Complete public page unavailable"],
    "Verify that same-page links match an id or an anchor name. JavaScript-generated targets cannot be observed in the initial HTML.");
  let sources: ReturnType<typeof wordPressSeoSources> | undefined;
  for (const finding of findings) {
    if (finding.code === "SEO_TITLE" && (counts?.title ?? 0) > 1 || finding.code === "SEO_DESCRIPTION" && (counts?.description ?? 0) > 1) {
      finding.action = { kind: "wordpress", instruction: null, fields: [] };
      continue;
    }
    if (Object.hasOwn(contentInstructions, finding.code) && (finding.status === "warning" || finding.status === "fail")
      && (document.status !== "publish" || publicReadable) && !projectedContent) {
      sources ??= wordPressSeoSources(document, content, foundHeadings, linkList, headingRelevance);
      const code = finding.code as ContentFinding;
      // Text alone cannot add a missing heading, reorder levels or label a
      // theme-only link. Only offer actions the projected audit can verify.
      const observable = code === "SEO_HEADING_ORDER" ? publicReadable && !headingSkips && !emptyHeadings
        : code === "SEO_HEADING_RELEVANCE" ? publicReadable
        : code === "SEO_LINK_TEXT" ? publicReadable && !links.emptyText : true;
      if (observable && sources.some(source => sourceMatchesFinding(source, code))) {
        finding.action = { kind: "ai", fields: ["content"], instruction: `[SEO:content] ${code} ${contentInstructions[code]}` };
        continue;
      }
    }
    const editorialField = finding.code === "SEO_TITLE" ? "title" : finding.code === "SEO_DESCRIPTION" ? "excerpt" : null;
    if (editorialField && document.editableFields.includes(editorialField) && document[editorialField].raw !== null
      && !document[editorialField].rawTruncated && document[editorialField].raw!.length <= 4000) {
      finding.action = { kind: "ai", automatic: Boolean(editorialSource(document, publicPage, editorialField)), fields: [editorialField], instruction: editorialField === "title"
        ? "[SEO:title] Améliore uniquement le titre éditorial WordPress de cette page pour préciser son sujet et son utilité pour le lecteur. Conserve la langue d’origine, les noms propres, les faits et les chiffres. Ne modifie ni contenu, ni extrait, ni métadonnées de l’extension SEO. Le titre HTML public peut dépendre de l’extension ou du thème ; n’affirme pas l’avoir modifié."
        : "[SEO:excerpt] Rédige ou améliore uniquement l’extrait WordPress à partir des informations attestées dans le contenu de cette page. Fais un résumé naturel et autonome, idéalement 70 à 170 caractères sans sacrifier sa précision. Conserve la langue d’origine et n’invente aucun fait. Ne modifie ni titre, ni contenu, ni métadonnées. Cet extrait ne constitue pas une modification de la meta description de l’extension SEO." };
      continue;
    }
    const editableElementor = elementor?.items.filter(item => wordPressElementorAiTextSupported(item.text));
    const bodyAllowed = document.editor.kind === "elementor"
      ? Boolean(editableElementor?.length && editableElementor.length <= 100 && editableElementor.reduce((total, item) => total + item.text.length, 0) <= 12000)
      : !document.content.editableRanges && (document.content.raw?.length ?? Infinity) <= 12000;
    const ai = ["SEO_WORD_COUNT", "SEO_LINK_TEXT"].includes(finding.code) && document.editableFields.includes("content") && bodyAllowed;
    finding.action = { kind: ai ? "ai" : ["SEO_CONTENT_COMPLETE"].includes(finding.code) ? "verify" : "wordpress", automatic: false,
      fields: ai ? ["content"] : [], instruction: ai ? finding.code === "SEO_LINK_TEXT"
        ? "[SEO:content] Améliore uniquement les libellés de liens existants qui sont vagues ou vides dans le contenu de cette page, en te fondant sur les phrases voisines. Préserve toutes les URL, balises et attributs. Ne modifie pas les autres textes. Si un lien ne contient qu’une image ou une icône, ne le modifie pas."
        : "[SEO:content] Améliore uniquement le texte du contenu de cette page pour répondre clairement à l’intention du visiteur. Utilise les services et faits présents, une introduction précise et des intitulés explicites pour les intertitres existants. Préserve la langue, les chiffres, la structure, les balises, les liens, le titre WordPress et l’extrait. N’allonge pas artificiellement et n’invente aucun fait." : null };
  }
  const quality = assessSeoPageQuality(findings);
  // A readable draft can be assessed as a draft. A published document whose
  // public HTML was not readable must not imply a verified public-page grade.
  if (document.status === "publish" && !publicReadable) quality.level = "unknown";
  return {
    auditedAt: new Date().toISOString(), contentRevision: document.revision, scope: publicPage ? "public-page-and-wordpress-content" : "wordpress-rendered-content-and-readable-meta",
    publicPage: publicPage ? { url: publicPage.finalUrl, status: publicPage.status, checked: true, language: publicPage.lang } : undefined,
    score: quality.score, quality,
    coverage: { known: quality.known, unknown: quality.total - quality.known, total: quality.total }, findings,
    metrics: { wordCount, title, description, headings, headingCounts, headingRelevance, headCounts: counts, publicChecks, genericLinks: genericLinks.slice(0,10),
      linkLabels: { issues: labelIssues, ambiguous: ambiguous.size, examples: labelExamples },
      placeholderHeadings: [...placeholderHeadings].slice(0, 10),
      repeatedHeadings: [...repeatedHeadings].slice(0,10), emptyHeadings, topicAlignment: { title: topic, h1: headingTopic }, images, links, canonicalUrl, indexability: { indexAllowed, source: "wordpress-status-and-readable-meta", robots: robots.replace(/^,+|,+$/gu, "").trim() || null } },
    limitations: [publicPage ? "The public HTML and WordPress content were inspected. JavaScript rendering, robots.txt, Google indexing and destination availability were not tested." : "Only the WordPress-rendered content fragment and readable metadata were inspected; theme HTML, JavaScript rendering, robots.txt and HTTP indexing headers were not fetched.", "The score summarizes local heuristics and is not a ranking prediction.", "SEO plugin metadata and Elementor layout settings are not writable; supported Elementor text leaves can be proposed separately."],
  };
}
