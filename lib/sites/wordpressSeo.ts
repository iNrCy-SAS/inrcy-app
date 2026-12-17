import "server-only";
import type { WordPressContentDocument } from "@/lib/sites/wordpressContent";
import type { WordPressPublicSeoSnapshot } from "./wordpressPreview";
import { wordPressElementorAiSnapshot, wordPressElementorAiTextSupported } from "./wordpressElementorAiCapabilities";
import { extractWordPressSeoContent } from "./wordpressPreviewDocument";
import { assessSeoPageQuality, googleIndexingBlocked, sameSeoCanonical, seoLanguageStatus, seoParagraphDuplication, seoTextRepetition, seoTopicAlignment, seoWords, type SeoPageQuality, type SeoQualityCategory } from "./seoPageQuality";

export type WordPressSeoFindingCode =
  | "SEO_TITLE" | "SEO_DESCRIPTION" | "SEO_H1" | "SEO_HEADING_ORDER" | "SEO_IMAGE_ALT"
  | "SEO_LINK_TARGET" | "SEO_LINK_TEXT" | "SEO_WORD_COUNT" | "SEO_CANONICAL"
  | "SEO_INDEXABILITY" | "SEO_CONTENT_COMPLETE" | "SEO_EDITOR_SUPPORT"
  | "SEO_LANGUAGE" | "SEO_TOPIC_ALIGNMENT" | "SEO_DESCRIPTION_ALIGNMENT" | "SEO_TEXT_REPETITION"
  | "SEO_PARAGRAPH_DUPLICATION" | "SEO_INTERNAL_LINKS" | "SEO_STRUCTURED_DATA" | "SEO_CANONICAL_TARGET";
export type WordPressSeoFinding = {
  code: WordPressSeoFindingCode;
  status: "pass" | "warning" | "fail" | "unknown";
  severity: "info" | "warning" | "error";
  evidence: string[];
  recommendation: string;
  category: SeoQualityCategory;
  weight: number;
  blocking: boolean;
  action?: { kind: "ai" | "wordpress" | "verify"; instruction: string | null; fields: string[] };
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
    wordCount: number;
    title: { value: string | null; length: number | null; source: string; confirmed: boolean };
    description: { value: string | null; length: number | null; source: string; confirmed: boolean };
    headings: { level: number; text: string }[];
    headingCounts: Record<"h1" | "h2" | "h3" | "h4" | "h5" | "h6", number>;
    images: { total: number; missingAlt: number; emptyAlt: number; examples?: { src: string; alt: string | null }[] };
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

/** Local heuristics, not a crawl or a search-ranking prediction. The rendered
 * post fragment excludes theme templates/head, so unknowns stay explicit. */
export function auditWordPressSeo(document: WordPressContentDocument, publicPage?: WordPressPublicSeoSnapshot): WordPressSeoAudit {
  const elementor = wordPressElementorAiSnapshot(document);
  const publicReadable = publicPage?.status === 200;
  const html = document.content.rendered.replace(/<!--[\s\S]*?-->/gu, "").replace(/<(script|style|template|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/giu, "");
  const content = publicReadable && publicPage?.content ? publicPage.content : extractWordPressSeoContent(html);
  const bodyText = content.text;
  // Segment words in Thai and Chinese too; whitespace-only counting reports an
  // entire paragraph as a single word for these supported application locales.
  const wordCount = bodyText ? seoWords(bodyText, publicPage?.lang).length : 0;
  const headings: { level: number; text: string }[] = [];
  const headingCounts = { h1: 0, h2: 0, h3: 0, h4: 0, h5: 0, h6: 0 };
  let headingSkips = 0;
  let previousLevel = 0;
  const foundHeadings = publicReadable ? publicPage.headings : [...html.matchAll(/<h([1-6])\b(?:[^>"']|"[^"]*"|'[^']*')*>([\s\S]*?)<\/h\1\s*>/giu)].map(match => ({ level: Number(match[1]), text: text(match[2]) }));
  for (const heading of foundHeadings) {
    const level = heading.level;
    headingCounts[`h${level}` as keyof typeof headingCounts]++;
    if (previousLevel && level > previousLevel + 1) headingSkips++;
    previousLevel = level;
    if (headings.length < 100) headings.push({ level, text: heading.text.slice(0, 300) });
  }
  const imageList = publicReadable ? publicPage.images : [...html.matchAll(/<img\b((?:[^>"']|"[^"]*"|'[^']*')*)>/giu)].map(match => { const attrs = attributes(match[1]); return { src: attrs.src ?? "", alt: Object.hasOwn(attrs, "alt") ? attrs.alt : null }; });
  const images = { total: 0, missingAlt: 0, emptyAlt: 0, examples: imageList.filter(image => !image.alt?.trim()).slice(0, 12) };
  for (const image of imageList) {
    images.total++;
    if (image.alt === null) images.missingAlt++;
    else if (!image.alt.trim()) images.emptyAlt++;
  }
  const links = { total: 0, internal: 0, external: 0, invalid: 0, emptyText: 0, examples: [] as { href: string; text: string }[] };
  const origin = new URL(document.siteUrl).origin;
  const linkList = publicReadable ? publicPage.links : [...html.matchAll(/<a\b((?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/a\s*>/giu)].map(match => {
    const attrs = attributes(match[1]);
    const imageAlt = [...match[2].matchAll(/<img\b((?:[^>"']|"[^"]*"|'[^']*')*)>/giu)].map(image => attributes(image[1]).alt ?? "").join(" ");
    return { href: attrs.href ?? "", text: text(match[2]) || imageAlt.trim() || attrs["aria-label"]?.trim() || "" };
  });
  for (const link of linkList) {
    links.total++;
    if (!link.text.trim()) links.emptyText++;
    try {
      if (!link.href?.trim()) throw new Error("EMPTY");
      const url = new URL(link.href, document.url ?? document.siteUrl);
      if (["mailto:", "tel:"].includes(url.protocol)) continue;
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error("UNSAFE");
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
    SEO_LANGUAGE: ["technical", 3], SEO_TOPIC_ALIGNMENT: ["content", 15], SEO_DESCRIPTION_ALIGNMENT: ["content", 6], SEO_TEXT_REPETITION: ["content", 14],
    SEO_PARAGRAPH_DUPLICATION: ["content", 10], SEO_INTERNAL_LINKS: ["content", 3], SEO_STRUCTURED_DATA: ["technical", 3], SEO_CANONICAL_TARGET: ["technical", 8],
  };
  const add = (code: WordPressSeoFindingCode, status: WordPressSeoFinding["status"], evidence: string[], recommendation: string, blocking = false) => {
    const [category, weight] = weights[code];
    findings.push({ code, status, severity: category === "information" ? "info" : status === "fail" ? "error" : status === "warning" ? "warning" : "info", evidence, recommendation, category, weight, blocking });
  };
  add("SEO_TITLE", !title.confirmed ? "unknown" : !title.value?.trim() ? "fail" : title.length! < 25 || title.length! > 65 ? "warning" : "pass",
    [`Source: ${title.source}`, title.value === null ? "Title not available" : `Title (${title.length} characters): ${title.value.slice(0, 300)}`],
    !title.confirmed ? "Check the final HTML title in the page head; the WordPress title alone does not confirm it." : "Use a specific, readable title. The 25–65 character range is a heuristic, not a search-engine limit.");
  add("SEO_DESCRIPTION", !description.confirmed ? "unknown" : !description.value?.trim() ? "warning" : description.length! < 70 || description.length! > 170 ? "warning" : "pass",
    [`Source: ${description.source}`, description.value === null ? "Description not available" : `Description (${description.length} characters): ${description.value.slice(0, 300)}`],
    "Write a useful, specific description. Search engines may rewrite it; 70–170 characters is only a writing guide.");
  add("SEO_H1", headingCounts.h1 === 0 ? publicReadable ? "warning" : "unknown" : headingCounts.h1 > 1 ? "warning" : "pass", [`H1 (${publicReadable ? "public page" : "content fragment"}): ${headingCounts.h1}`, ...headings.filter(heading => heading.level === 1).map(heading => heading.text)], "Check the theme-generated title too. Keep a clear main heading and meaningful sections.");
  add("SEO_HEADING_ORDER", headingSkips ? "warning" : headings.length ? "pass" : "unknown", [`Skipped heading levels: ${headingSkips}`, ...headings.slice(0, 8).map(heading => `H${heading.level}: ${heading.text}`)], "Use a logical heading hierarchy; verify it in the full page template.");
  add("SEO_IMAGE_ALT", images.missingAlt ? "warning" : "pass", [`Images: ${images.total}; missing alt: ${images.missingAlt}; empty alt: ${images.emptyAlt}`], "Describe informative images. An empty alt attribute can be correct for decorative images.");
  add("SEO_LINK_TARGET", links.invalid ? "warning" : "pass", [`Links: ${links.total}; internal: ${links.internal}; external: ${links.external}; invalid or empty target: ${links.invalid}`], "Replace unsafe or empty link targets. Destination availability is not checked by this audit.");
  add("SEO_LINK_TEXT", links.emptyText ? "warning" : "pass", [`Links without text, image alt or aria-label: ${links.emptyText}`], "Give links a meaningful accessible label; avoid unexplained icon-only links.");
  add("SEO_WORD_COUNT", wordCount < 120 ? "warning" : "pass", [`Words in rendered content fragment: ${wordCount}`], "Provide enough useful information for the page purpose. There is no universal minimum word count for ranking.");
  add("SEO_CANONICAL", canonicalUrl ? "pass" : publicReadable ? "warning" : "unknown", [canonicalUrl ? `Readable canonical: ${canonicalUrl}` : "Canonical not available in readable metadata"], "Verify the canonical URL in the final HTML head. This audit does not change it.");
  add("SEO_INDEXABILITY", document.status !== "publish" ? "pass" : indexAllowed === false ? "warning" : indexAllowed === true ? "pass" : "unknown",
    [`WordPress status: ${document.status}`, `Robots: ${robots || "not specified"}`, `Robots source: ${publicPage ? "public-html-and-http-header" : "wordpress-readable-metadata"}`, ...headerLines.map((line, index) => `HTTP robots field ${index + 1}: ${line}`), ...(publicPage?.xRobotsTagTruncated ? ["HTTP robots headers were not completely readable within the safety limit"] : []), ...(publicPage ? [`HTTP: ${publicPage.status}`] : [])], "Indexing is a separate observation, with no effect on page quality. A non-200 public response or an observed noindex directive can be intentional. Do not remove noindex automatically. Drafts should remain private. robots.txt and actual Google indexing require separate checks.");
  add("SEO_CONTENT_COMPLETE", document.content.renderedTruncated ? "warning" : "pass", [document.content.renderedTruncated ? "Rendered content was truncated at the safety limit" : "The returned rendered content fits within the safety limit"], "Use a smaller content section if the safety limit prevents a complete fragment audit.");
  add("SEO_EDITOR_SUPPORT", document.editor.kind === "elementor" && !elementor || document.editor.kind === "unknown" ? "warning" : "pass", [`Editor: ${document.editor.kind}; confidence: ${document.editor.confidence}`, `Editable fields: ${document.editableFields.join(", ") || "none"}`, ...(elementor ? [`Supported Elementor text leaves: ${elementor.items.length}`] : [])], "Supported Elementor text leaves may be proposed individually or as a bounded group. Elementor layout, widget settings and plugin SEO metadata stay protected. Existing block delimiters and HTML structure must be preserved.");
  const completeBody = !content.truncated && !(document.content.renderedTruncated && !(publicReadable && publicPage?.content));
  const prose = content.paragraphs.length ? content.paragraphs.join(" ") : headings.reduce((value, heading) => value.replace(heading.text, " "), bodyText);
  const topic = seoTopicAlignment(title.value, prose, publicPage?.lang);
  const headingTopic = seoTopicAlignment(headings.filter(heading => heading.level === 1).map(heading => heading.text).join(" "), prose, publicPage?.lang);
  // A descriptive H1 must not hide an unrelated search title, or vice versa.
  const topicStatus = [topic, headingTopic].some(value => value.status === "warning") ? "warning"
    : [topic, headingTopic].every(value => value.status === "pass") ? "pass" : "unknown";
  const descriptionTopic = seoTopicAlignment(description.value, prose, publicPage?.lang);
  const repetition = seoTextRepetition(bodyText, publicPage?.lang);
  const paragraphs = seoParagraphDuplication(content.paragraphs);
  add("SEO_TOPIC_ALIGNMENT", completeBody ? topicStatus : "unknown", [`Lexical title terms found in the main text: ${topic.matched}/${topic.terms}`, `Lexical H1 terms found in the main text: ${headingTopic.matched}/${headingTopic.terms}`, `Text source: ${content.source}`], "Compare the page title and main heading independently with its actual main text. This is a lexical consistency check, not an assessment of search intent or factual correctness.");
  add("SEO_DESCRIPTION_ALIGNMENT", completeBody && description.confirmed ? descriptionTopic.status : "unknown", [`Description terms found in the main text: ${descriptionTopic.matched}/${descriptionTopic.terms}`], "Check that the description accurately summarizes the page. A different wording can be appropriate; review this lexical signal in context.");
  add("SEO_TEXT_REPETITION", completeBody ? repetition.status : "unknown", [`Meaningful words: ${repetition.words}; distinct words: ${repetition.distinct}; most repeated term share: ${repetition.largestShare}%`], "Review excessive repetition and repeated search terms. The measured thresholds are local heuristics, not Google word-density rules.");
  add("SEO_PARAGRAPH_DUPLICATION", completeBody ? paragraphs.status : "unknown", [`Significant paragraphs: ${paragraphs.paragraphs}; repeated paragraphs: ${paragraphs.repeated}`], "Review duplicated paragraphs within this page. No comparison with other pages or external sites was performed.");
  let differentInternal = 0;
  for (const link of linkList) try {
    const target = new URL(link.href, document.url ?? document.siteUrl);
    if (target.origin === origin && !sameSeoCanonical(target.href, document.url ?? document.siteUrl)) differentInternal++;
  } catch { /* Invalid links are already reported by SEO_LINK_TARGET. */ }
  add("SEO_INTERNAL_LINKS", differentInternal ? "pass" : "warning", [`Internal links to another URL: ${differentInternal}`], "Check that visitors can reach useful related pages. A standalone landing page may not need additional internal links. Link destinations were not fetched.");
  add("SEO_LANGUAGE", seoLanguageStatus(publicReadable ? publicPage.lang : null, bodyText), [`Declared HTML language: ${publicReadable ? publicPage.lang ?? "not observed" : "not observed"}`], "Verify the HTML language and the language of the main text. Script consistency is only a local signal, not automatic language identification.");
  const canonicalTargets = publicPage?.canonicalUrls?.length ? publicPage.canonicalUrls : canonicalUrl ? [canonicalUrl] : [];
  const canonicalMatches = Boolean(document.url && canonicalTargets.length && canonicalTargets.every(value => sameSeoCanonical(value, document.url!)));
  add("SEO_CANONICAL_TARGET", !canonicalTargets.length || !document.url ? "unknown" : canonicalMatches ? "pass" : "warning", canonicalTargets.length ? canonicalTargets.map(value => `Canonical target: ${value}`) : ["Canonical target unavailable"], "Verify why the canonical differs from this page URL. A deliberate duplicate-page canonical can be appropriate. No automatic change or external target crawl was performed.");
  const schema = publicReadable ? publicPage.structuredData : undefined;
  add("SEO_STRUCTURED_DATA", !schema?.present || schema.truncated ? "unknown" : schema.invalid || !schema.types.length ? "warning" : "pass", [schema ? `JSON-LD blocks: ${schema.present}; parseable: ${schema.valid}; invalid: ${schema.invalid}; types: ${schema.types.join(", ") || "none"}` : "Structured data not inspected"], "Only JSON-LD syntax and readable types were checked. Missing structured data is not a general SEO failure. Rich-result eligibility, completeness and factual consistency were not verified.");
  for (const finding of findings) {
    const editorialField = finding.code === "SEO_TITLE" ? "title" : finding.code === "SEO_DESCRIPTION" ? "excerpt" : null;
    if (editorialField && document.editableFields.includes(editorialField) && document[editorialField].raw !== null
      && !document[editorialField].rawTruncated && document[editorialField].raw!.length <= 4000) {
      finding.action = { kind: "ai", fields: [editorialField], instruction: editorialField === "title"
        ? "[SEO:title] Améliore uniquement le titre éditorial WordPress de cette page pour préciser son sujet et son utilité pour le lecteur. Conserve la langue d’origine, les noms propres, les faits et les chiffres. Ne modifie ni contenu, ni extrait, ni métadonnées de l’extension SEO. Le titre HTML public peut dépendre de l’extension ou du thème ; n’affirme pas l’avoir modifié."
        : "[SEO:excerpt] Rédige ou améliore uniquement l’extrait WordPress à partir des informations attestées dans le contenu de cette page. Fais un résumé naturel et autonome, idéalement 70 à 170 caractères sans sacrifier sa précision. Conserve la langue d’origine et n’invente aucun fait. Ne modifie ni titre, ni contenu, ni métadonnées. Cet extrait ne constitue pas une modification de la meta description de l’extension SEO." };
      continue;
    }
    const editableElementor = elementor?.items.filter(item => wordPressElementorAiTextSupported(item.text));
    const bodyAllowed = document.editor.kind === "elementor"
      ? Boolean(editableElementor?.length && editableElementor.length <= 100 && editableElementor.reduce((total, item) => total + item.text.length, 0) <= 12000)
      : !document.content.editableRanges && (document.content.raw?.length ?? Infinity) <= 12000;
    const ai = ["SEO_WORD_COUNT", "SEO_LINK_TEXT"].includes(finding.code) && document.editableFields.includes("content") && bodyAllowed;
    finding.action = { kind: ai ? "ai" : ["SEO_CONTENT_COMPLETE"].includes(finding.code) ? "verify" : "wordpress",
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
    metrics: { wordCount, title, description, headings, headingCounts, images, links, canonicalUrl, indexability: { indexAllowed, source: "wordpress-status-and-readable-meta", robots: robots.replace(/^,+|,+$/gu, "").trim() || null } },
    limitations: [publicPage ? "The public HTML and WordPress content were inspected. JavaScript rendering, robots.txt, Google indexing and destination availability were not tested." : "Only the WordPress-rendered content fragment and readable metadata were inspected; theme HTML, JavaScript rendering, robots.txt and HTTP indexing headers were not fetched.", "The score summarizes local heuristics and is not a ranking prediction.", "SEO plugin metadata and Elementor layout settings are not writable; supported Elementor text leaves can be proposed separately."],
  };
}
