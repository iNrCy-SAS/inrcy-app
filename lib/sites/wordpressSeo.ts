import "server-only";
import type { WordPressContentDocument } from "@/lib/sites/wordpressContent";

export type WordPressSeoFindingCode =
  | "SEO_TITLE" | "SEO_DESCRIPTION" | "SEO_H1" | "SEO_HEADING_ORDER" | "SEO_IMAGE_ALT"
  | "SEO_LINK_TARGET" | "SEO_LINK_TEXT" | "SEO_WORD_COUNT" | "SEO_CANONICAL"
  | "SEO_INDEXABILITY" | "SEO_CONTENT_COMPLETE" | "SEO_EDITOR_SUPPORT";
export type WordPressSeoFinding = {
  code: WordPressSeoFindingCode;
  status: "pass" | "warning" | "fail" | "unknown";
  severity: "info" | "warning" | "error";
  evidence: string[];
  recommendation: string;
};
export type WordPressSeoAudit = {
  auditedAt: string;
  contentRevision: string;
  scope: "wordpress-rendered-content-and-readable-meta";
  score: number | null;
  coverage: { known: number; unknown: number; total: number };
  findings: WordPressSeoFinding[];
  metrics: {
    wordCount: number;
    title: { value: string | null; length: number | null; source: string; confirmed: boolean };
    description: { value: string | null; length: number | null; source: string; confirmed: boolean };
    headings: { level: number; text: string }[];
    headingCounts: Record<"h1" | "h2" | "h3" | "h4" | "h5" | "h6", number>;
    images: { total: number; missingAlt: number; emptyAlt: number };
    links: { total: number; internal: number; external: number; invalid: number; emptyText: number };
    canonicalUrl: string | null;
    indexability: { indexAllowed: boolean | null; source: "wordpress-status-and-readable-meta" };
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
export function auditWordPressSeo(document: WordPressContentDocument): WordPressSeoAudit {
  const html = document.content.rendered.replace(/<!--[\s\S]*?-->/gu, "").replace(/<(script|style|template|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/giu, "");
  const bodyText = text(html);
  const wordCount = bodyText ? bodyText.split(/\s+/u).length : 0;
  const headings: { level: number; text: string }[] = [];
  const headingCounts = { h1: 0, h2: 0, h3: 0, h4: 0, h5: 0, h6: 0 };
  let headingSkips = 0;
  let previousLevel = 0;
  for (const match of html.matchAll(/<h([1-6])\b(?:[^>"']|"[^"]*"|'[^']*')*>([\s\S]*?)<\/h\1\s*>/giu)) {
    const level = Number(match[1]);
    headingCounts[`h${level}` as keyof typeof headingCounts]++;
    if (previousLevel && level > previousLevel + 1) headingSkips++;
    previousLevel = level;
    if (headings.length < 100) headings.push({ level, text: text(match[2]).slice(0, 300) });
  }
  const images = { total: 0, missingAlt: 0, emptyAlt: 0 };
  for (const match of html.matchAll(/<img\b((?:[^>"']|"[^"]*"|'[^']*')*)>/giu)) {
    const attrs = attributes(match[1]);
    images.total++;
    if (!Object.hasOwn(attrs, "alt")) images.missingAlt++;
    else if (!attrs.alt.trim()) images.emptyAlt++;
  }
  const links = { total: 0, internal: 0, external: 0, invalid: 0, emptyText: 0 };
  const origin = new URL(document.siteUrl).origin;
  for (const match of html.matchAll(/<a\b((?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/a\s*>/giu)) {
    const attrs = attributes(match[1]);
    links.total++;
    const imageAlt = [...match[2].matchAll(/<img\b((?:[^>"']|"[^"]*"|'[^']*')*)>/giu)].map(image => attributes(image[1]).alt ?? "").join(" ");
    if (!text(match[2]) && !imageAlt.trim() && !attrs["aria-label"]?.trim()) links.emptyText++;
    try {
      if (!attrs.href?.trim()) throw new Error("EMPTY");
      const url = new URL(attrs.href, document.url ?? document.siteUrl);
      if (["mailto:", "tel:"].includes(url.protocol)) continue;
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error("UNSAFE");
      if (url.origin === origin) links.internal++;
      else links.external++;
    } catch { links.invalid++; }
  }
  const seo = document.metadata.seo;
  const confirmedHead = seo.source === "yoast-head";
  const titleValue = seo.title === null ? text(document.title.rendered || document.title.raw || "") || null : entities(seo.title);
  const descriptionValue = seo.description === null ? null : entities(seo.description);
  const title = { value: titleValue, length: titleValue === null ? null : [...titleValue].length, source: seo.title === null ? "wordpress-title-fallback" : seo.source, confirmed: confirmedHead && seo.title !== null };
  const description = { value: descriptionValue, length: descriptionValue === null ? null : [...descriptionValue].length, source: seo.source, confirmed: confirmedHead && seo.description !== null };
  const indexAllowed = document.status !== "publish" ? false : seo.robotsIndex === "noindex" ? false : seo.robotsIndex === "index" ? true : null;
  const findings: WordPressSeoFinding[] = [];
  const add = (code: WordPressSeoFindingCode, status: WordPressSeoFinding["status"], evidence: string[], recommendation: string) => findings.push({ code, status, severity: status === "fail" ? "error" : status === "warning" ? "warning" : "info", evidence, recommendation });
  add("SEO_TITLE", !title.confirmed ? "unknown" : !seo.title?.trim() ? "fail" : title.length! < 25 || title.length! > 65 ? "warning" : "pass",
    [`Source: ${title.source}`, title.value === null ? "Title not available" : `Title (${title.length} characters): ${title.value.slice(0, 300)}`],
    !title.confirmed ? "Check the final HTML title in the page head; the WordPress title alone does not confirm it." : "Use a specific, readable title. The 25–65 character range is a heuristic, not a search-engine limit.");
  add("SEO_DESCRIPTION", !description.confirmed ? "unknown" : !description.value?.trim() ? "warning" : description.length! < 70 || description.length! > 170 ? "warning" : "pass",
    [`Source: ${description.source}`, description.value === null ? "Description not available" : `Description (${description.length} characters): ${description.value.slice(0, 300)}`],
    "Write a useful, specific description. Search engines may rewrite it; 70–170 characters is only a writing guide.");
  add("SEO_H1", headingCounts.h1 === 0 ? "unknown" : headingCounts.h1 > 1 ? "warning" : "pass", [`H1 in content fragment: ${headingCounts.h1}`], "Check the theme-generated title too. Keep a clear main heading and meaningful sections.");
  add("SEO_HEADING_ORDER", headingSkips ? "warning" : headings.length ? "pass" : "unknown", [`Skipped heading levels: ${headingSkips}`, ...headings.slice(0, 8).map(heading => `H${heading.level}: ${heading.text}`)], "Use a logical heading hierarchy; verify it in the full page template.");
  add("SEO_IMAGE_ALT", images.missingAlt ? "warning" : "pass", [`Images: ${images.total}; missing alt: ${images.missingAlt}; empty alt: ${images.emptyAlt}`], "Describe informative images. An empty alt attribute can be correct for decorative images.");
  add("SEO_LINK_TARGET", links.invalid ? "warning" : "pass", [`Links: ${links.total}; internal: ${links.internal}; external: ${links.external}; invalid or empty target: ${links.invalid}`], "Replace unsafe or empty link targets. Destination availability is not checked by this audit.");
  add("SEO_LINK_TEXT", links.emptyText ? "warning" : "pass", [`Links without text, image alt or aria-label: ${links.emptyText}`], "Give links a meaningful accessible label; avoid unexplained icon-only links.");
  add("SEO_WORD_COUNT", wordCount < 120 ? "warning" : "pass", [`Words in rendered content fragment: ${wordCount}`], "Provide enough useful information for the page purpose. There is no universal minimum word count for ranking.");
  add("SEO_CANONICAL", seo.canonicalUrl ? "pass" : "unknown", [seo.canonicalUrl ? `Readable canonical: ${seo.canonicalUrl}` : "Canonical not available in readable metadata"], "Verify the canonical URL in the final HTML head. This audit does not change it.");
  add("SEO_INDEXABILITY", document.status !== "publish" ? "pass" : indexAllowed === false ? "warning" : indexAllowed === true ? "pass" : "unknown",
    [`WordPress status: ${document.status}`, `Readable robots index directive: ${seo.robotsIndex ?? "unknown"}`], "Drafts should remain private. For public pages, also check robots.txt, HTTP headers and Search Console.");
  add("SEO_CONTENT_COMPLETE", document.content.renderedTruncated ? "warning" : "pass", [document.content.renderedTruncated ? "Rendered content was truncated at the safety limit" : "The returned rendered content fits within the safety limit"], "Use a smaller content section if the safety limit prevents a complete fragment audit.");
  add("SEO_EDITOR_SUPPORT", document.editor.kind === "elementor" || document.editor.kind === "unknown" ? "warning" : "pass", [`Editor: ${document.editor.kind}; confidence: ${document.editor.confidence}`, `Editable fields: ${document.editableFields.join(", ") || "none"}`], "Elementor structure and plugin SEO metadata are read-only. Existing block delimiters and HTML structure must be preserved.");
  const scored = findings.filter(finding => finding.status !== "unknown");
  return {
    auditedAt: new Date().toISOString(), contentRevision: document.revision, scope: "wordpress-rendered-content-and-readable-meta",
    score: scored.length ? Math.round(scored.reduce((sum, finding) => sum + (finding.status === "pass" ? 1 : finding.status === "warning" ? 0.5 : 0), 0) / scored.length * 100) : null,
    coverage: { known: scored.length, unknown: findings.length - scored.length, total: findings.length }, findings,
    metrics: { wordCount, title, description, headings, headingCounts, images, links, canonicalUrl: seo.canonicalUrl, indexability: { indexAllowed, source: "wordpress-status-and-readable-meta" } },
    limitations: ["Only the WordPress-rendered content fragment and readable metadata were inspected; theme HTML, JavaScript rendering, robots.txt and HTTP indexing headers were not fetched.", "The score summarizes local heuristics and is not a ranking prediction.", "SEO plugin metadata and Elementor data are not writable through this connector."],
  };
}
