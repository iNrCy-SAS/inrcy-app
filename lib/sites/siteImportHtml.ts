import { parse, defaultTreeAdapter, type DefaultTreeAdapterTypes } from "parse5";
import { SITE_IMPORT_MAX_HTML_BYTES, SITE_IMPORT_MAX_CSS_BYTES, SITE_IMPORT_MAX_HTML_NODES, SITE_IMPORT_MAX_PAGES, SITE_IMPORT_MAX_SECTIONS, SITE_IMPORT_MAX_TEXT_CHARS, SITE_IMPORT_MAX_TOTAL_TEXT_CHARS, type SiteImportAnalysis, type SiteImportAsset, type SiteImportIssue, type SiteImportIssueCode, type SiteImportLanguage, type SiteImportPage, type SiteImportSection, type SiteImportTarget } from "./siteImportContracts.ts";
import { safeSiteImportPath, siteImportSha256, type SiteImportSource } from "./siteImportArchive.ts";
import { SiteImportError } from "./siteImportErrors.ts";

type Node = DefaultTreeAdapterTypes.Node;
type Element = DefaultTreeAdapterTypes.Element;
const languages = new Set(["fr", "en", "de", "es", "it", "nl", "pt", "th", "zh"]);
const raster: Record<string, SiteImportAsset["mimeType"]> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", avif: "image/avif" };
const blocked = new Set(["head", "script", "style", "template", "iframe", "object", "embed", "noscript", "svg", "math"]);
const layout = new Set(["nav", "header", "footer"]);
const blocks = new Set(["p", "div", "section", "article", "main", "address", "blockquote", "figcaption", "li", "dt", "dd", "tr", "td", "th", "br", "hr", "label", "button"]);
const element = (node: Node): node is Element => "tagName" in node;
const attr = (node: Element, name: string) => node.attrs.find(item => item.name === name)?.value ?? "";
export function siteImportPlainText(text: string): string { return text.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069<>]/gu, " ").replace(/\s+/gu, " ").trim(); }
function nodeText(root: Node): string {
  const pending = [root], parts: string[] = [];
  while (pending.length) { const node = pending.pop()!; if (node.nodeName === "#text" && "value" in node) parts.push(node.value); else if ("childNodes" in node && (!element(node) || !blocked.has(node.tagName))) pending.push(...[...node.childNodes].reverse()); }
  return siteImportPlainText(parts.join(" "));
}
function decodeHtml(bytes: Buffer): string {
  let html: string;
  try { html = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch {
    const header = bytes.subarray(0, 2048).toString("latin1");
    if (!/charset\s*=\s*["']?(?:windows-1252|iso-8859-1)/iu.test(header)) throw new SiteImportError("SITE_IMPORT_INVALID_HTML");
    html = new TextDecoder("windows-1252").decode(bytes);
  }
  if (html.includes("\u0000") || /<\?(?:php|=)|<!ENTITY\b|<!DOCTYPE\s+[^>]*\b(?:SYSTEM|PUBLIC)\b/iu.test(html) || !/<(?:!doctype\s+html|html|head|body|main|section|article|div|h[1-6]|p)\b/iu.test(html)) throw new SiteImportError("SITE_IMPORT_INVALID_HTML");
  return html;
}
/** Local paths are resolved lexically. No URL is fetched, including data:, SVG, fonts or CSS imports. */
export function resolveSiteImportAsset(pagePath: string, value: string): string | null {
  if (!value || value.length > 1000 || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/iu.test(value) || value.includes("\\")) return null;
  let decoded: string;
  try { decoded = decodeURIComponent(value.split(/[?#]/u, 1)[0]); } catch { return null; }
  const base = decoded.startsWith("/") ? [] : pagePath.split("/").slice(0, -1), parts = decoded.replace(/^\//u, "").split("/");
  for (const part of parts) { if (part === "." || part === "") continue; if (part === "..") { if (!base.length) return null; base.pop(); } else base.push(part); }
  try { return safeSiteImportPath(base.join("/")); } catch { return null; }
}
function suggestTarget(title: string, path: string): SiteImportTarget {
  const value = `${title} ${path}`.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  if (/contact|coordonne|contatti|kontakt|contato|联系|聯繫|ติดต่อ/u.test(value)) return "contact";
  if (/faq|questions? frequen|questions? frequenti|häufig|preguntas|perguntas|veelgestelde|常见问题|คำถาม/u.test(value)) return "faq";
  if (/methode|method|approach|demarche|process|metodo|werkwijze|vorgehen|方法|ขั้นตอน/u.test(value)) return "approach";
  if (/a[ -]?propos|about|equipe|notre histoire|chi siamo|uber uns|over ons|sobre|关于|關於|เกี่ยวกับ/u.test(value)) return "about";
  if (/service|prestation|offre|produit|solution|leistung|servizi|dienst|服务|บริการ/u.test(value)) return "services";
  return "home";
}
function cssPalette(css: string): SiteImportPage["palette"] {
  const palette: SiteImportPage["palette"] = {};
  for (const match of css.matchAll(/(?:^|[;{])\s*(--[\w-]+|background(?:-color)?|color)\s*:\s*(#[a-f0-9]{6}|#[a-f0-9]{3})(?=[;\s}])/giu)) {
    const property = match[1].toLowerCase(), raw = match[2].toLowerCase(), color = raw.length === 4 ? "#" + [...raw.slice(1)].map(c => c + c).join("") : raw;
    const key = /accent|primary|brand/u.test(property) ? "accent" : /surface|card/u.test(property) ? "surface" : property.startsWith("background") || /background|canvas|--bg$/u.test(property) ? "background" : property === "color" || /text|foreground/u.test(property) ? "text" : null;
    if (key && palette[key] === undefined) palette[key] = color;
  }
  return palette;
}

export function analyzeSiteImportHtml(path: string, bytes: Buffer, files: ReadonlyMap<string, Buffer>): SiteImportPage {
  if (bytes.length > SITE_IMPORT_MAX_HTML_BYTES) throw new SiteImportError("SITE_IMPORT_HTML_TOO_COMPLEX");
  const html = decodeHtml(bytes); let nodesCreated = 0;
  const touch = () => { if (++nodesCreated > SITE_IMPORT_MAX_HTML_NODES) throw new SiteImportError("SITE_IMPORT_HTML_TOO_COMPLEX"); };
  const document = parse(html, { scriptingEnabled: false, treeAdapter: { ...defaultTreeAdapter,
    createElement(...args) { touch(); return defaultTreeAdapter.createElement(...args); }, createCommentNode(...args) { touch(); return defaultTreeAdapter.createCommentNode(...args); },
  } });
  const all: Node[] = [], stack: { node: Node; depth: number }[] = [{ node: document, depth: 0 }];
  while (stack.length) { const { node, depth } = stack.pop()!; if (depth > 80 || all.length >= SITE_IMPORT_MAX_HTML_NODES) throw new SiteImportError("SITE_IMPORT_HTML_TOO_COMPLEX"); all.push(node); if ("childNodes" in node) for (const child of [...node.childNodes].reverse()) stack.push({ node: child, depth: depth + 1 }); }
  const elements = all.filter(element), htmlElement = elements.find(node => node.tagName === "html"), root = elements.find(node => node.tagName === "main") || elements.find(node => node.tagName === "body") || document;
  const title = nodeText(elements.find(node => node.tagName === "title") || elements.find(node => node.tagName === "h1") || root).slice(0, 500) || path.split("/").at(-1)!;
  const description = siteImportPlainText(elements.find(node => node.tagName === "meta" && attr(node, "name").toLowerCase() === "description")?.attrs.find(a => a.name === "content")?.value || "").slice(0, 1000);
  const language = attr(htmlElement || { attrs: [] } as unknown as Element, "lang").split(/[-_]/u)[0].toLowerCase();
  const counts = new Map<SiteImportIssueCode, number>(), add = (code: SiteImportIssueCode, amount = 1) => counts.set(code, (counts.get(code) || 0) + amount);
  const emails = new Set<string>(), phones = new Set<string>(), images: SiteImportPage["images"] = []; let css = "";
  const appendCss = (value: string) => { const remaining = SITE_IMPORT_MAX_CSS_BYTES - css.length; if (remaining > 0) css += value.slice(0, remaining); };
  for (const node of elements) {
    if (node.tagName === "script" || node.attrs.some(a => /^on[a-z]+/iu.test(a.name))) add("scripts_ignored");
    if (node.tagName === "style") { appendCss("\n" + nodeText({ ...node, tagName: "div" })); add("styles_adapted"); }
    if (node.attrs.some(a => a.name === "style")) { appendCss("\n{" + attr(node, "style") + "}"); add("styles_adapted"); }
    if (node.tagName === "form") add("forms_require_setup");
    if (["iframe", "object", "embed", "svg", "math"].includes(node.tagName)) add("embeds_ignored");
    if (layout.has(node.tagName) && nodeText(node)) add("navigation_adapted");
    if (node.tagName === "a") {
      const href = attr(node, "href").trim();
      if (/^mailto:/iu.test(href)) { const address = href.slice(7).split(/[?#]/u, 1)[0]; if (address.length <= 254 && /^[^\s<>@"']+@[^\s<>@"']+\.[\p{L}]{2,}$/u.test(address)) emails.add(address); }
      else if (/^tel:/iu.test(href)) { const phone = href.slice(4).trim(); if (phone.length <= 40 && /^\+?[\d\s().-]{5,40}$/u.test(phone)) phones.add(phone); }
      else if (href) add("links_adapted");
    }
    if (node.tagName === "img") {
      const source = attr(node, "src").trim() || attr(node, "srcset").split(/[\s,]/u, 1)[0], resolved = resolveSiteImportAsset(path, source), exists = resolved && files.has(resolved), external = !resolved;
      if (images.length < 50) images.push({ path: exists ? resolved : null, alt: siteImportPlainText(attr(node, "alt")).slice(0, 200), external }); else add("images_unavailable");
      if (external) add("external_resources_ignored"); else if (!exists) add("missing_images");
    }
    if (node.tagName === "link" && /\bstylesheet\b/iu.test(attr(node, "rel"))) {
      const local = resolveSiteImportAsset(path, attr(node, "href")), data = local && files.get(local);
      if (data && data.length <= SITE_IMPORT_MAX_CSS_BYTES) { const remaining = SITE_IMPORT_MAX_CSS_BYTES - css.length; if (remaining > 0) appendCss("\n" + data.subarray(0, remaining).toString("utf8")); add("styles_adapted"); } else add("external_resources_ignored");
    }
    if (["base", "source", "video", "audio"].includes(node.tagName) || node.tagName === "meta" && attr(node, "http-equiv")) add("external_resources_ignored");
  }
  const sections: SiteImportSection[] = []; let buffer = "", totalCharacters = 0, hasHeading = false, current = { title, paragraphs: [] as string[], items: [] as string[] };
  const flushText = () => { const plain = siteImportPlainText(buffer); buffer = ""; if (!plain) return; totalCharacters += plain.length; if (totalCharacters > SITE_IMPORT_MAX_TEXT_CHARS) throw new SiteImportError("SITE_IMPORT_HTML_TOO_COMPLEX"); current.paragraphs.push(plain); };
  const flushSection = () => {
    flushText(); if (!current.paragraphs.length && !current.title.trim()) return;
    const characters = current.title.length + current.paragraphs.reduce((sum, p) => sum + p.length, 0);
    if (sections.length >= SITE_IMPORT_MAX_SECTIONS) throw new SiteImportError("SITE_IMPORT_HTML_TOO_COMPLEX");
    sections.push({ id: siteImportSha256(`${path}:${sections.length}`).slice(0, 24), ...current, characters, suggestedTarget: suggestTarget(current.title, path) });
  };
  const pending: { node: Node; leave: boolean }[] = [{ node: root, leave: false }];
  while (pending.length) {
    const { node, leave } = pending.pop()!;
    if (element(node)) {
      if (blocked.has(node.tagName) || layout.has(node.tagName) || node.attrs.some(a => a.name === "hidden") || /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/iu.test(attr(node, "style")) || attr(node, "aria-hidden") === "true") continue;
      if (/^h[1-6]$/u.test(node.tagName)) {
        if (leave) continue;
        const heading = nodeText(node); if (!heading) continue;
        if ((totalCharacters += heading.length) > SITE_IMPORT_MAX_TEXT_CHARS) throw new SiteImportError("SITE_IMPORT_HTML_TOO_COMPLEX");
        if (hasHeading || current.paragraphs.length || buffer.trim()) flushSection();
        current = { title: heading, paragraphs: [], items: [] }; hasHeading = true; continue;
      }
      if (blocks.has(node.tagName)) flushText();
      if (!leave) { pending.push({ node, leave: true }); for (const child of [...node.childNodes].reverse()) pending.push({ node: child, leave: false }); }
    } else if (node.nodeName === "#text" && "value" in node) buffer += node.value;
    else if (!leave && "childNodes" in node) for (const child of [...node.childNodes].reverse()) pending.push({ node: child, leave: false });
  }
  if (current.paragraphs.length || buffer.trim() || sections.length === 0) flushSection();
  if (!totalCharacters && !sections.some(s => s.title !== title)) add("empty_page");
  if (title.length > 120 || description.length > 170) add("metadata_adapted");
  const issues: SiteImportIssue[] = [...counts].map(([code, count]) => ({ code, count, path }));
  return { id: siteImportSha256(path).slice(0, 24), path, title, description, language: languages.has(language) ? language as SiteImportLanguage : null,
    sections, characters: sections.reduce((sum, s) => sum + s.characters, 0), images, emails: [...emails].slice(0, 20), phones: [...phones].slice(0, 20), palette: cssPalette(css.slice(0, SITE_IMPORT_MAX_CSS_BYTES)), issues };
}

export function analyzeSiteImportSource(source: SiteImportSource): SiteImportAnalysis {
  const files = new Map(source.files.map(file => [file.path, file.bytes])), htmlFiles = source.files.filter(file => /\.html?$/iu.test(file.path));
  if (!htmlFiles.length) throw new SiteImportError("SITE_IMPORT_NO_PAGES");
  if (htmlFiles.length > SITE_IMPORT_MAX_PAGES) throw new SiteImportError("SITE_IMPORT_HTML_TOO_COMPLEX");
  if (source.files.some(file => /(?:^|\/)\.(?:env(?:\.|$)|git(?:\/|$))|\.(?:php\d*|phtml|phar|pem|key|sql)$/iu.test(file.path))) throw new SiteImportError("SITE_IMPORT_UNSUPPORTED_FILE", 415);
  const pages = htmlFiles.map(file => analyzeSiteImportHtml(file.path, file.bytes, files)), assets: SiteImportAsset[] = [];
  if (pages.reduce((total, page) => total + page.characters, 0) > SITE_IMPORT_MAX_TOTAL_TEXT_CHARS) throw new SiteImportError("SITE_IMPORT_HTML_TOO_COMPLEX");
  const issues = pages.flatMap(page => page.issues); let unsupported = 0;
  for (const file of source.files) {
    const extension = file.path.split(".").at(-1)?.toLowerCase() || "", mimeType = raster[extension];
    if (mimeType) assets.push({ id: siteImportSha256(file.path).slice(0, 24), path: file.path, bytes: file.bytes.length, sha256: siteImportSha256(file.bytes), mimeType, normalized: null });
    else if (!["html", "htm", "css"].includes(extension)) unsupported++;
  }
  if (unsupported) issues.push({ code: "unsupported_files_ignored", count: unsupported, path: null });
  return { version: 1, sourceName: source.name, sourceHash: source.sha256, sourceKind: source.kind, entryCount: source.entryCount, expandedBytes: source.expandedBytes, pages, assets, issues };
}
