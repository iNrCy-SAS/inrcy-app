import { defaultTreeAdapter, html as htmlSpec, parse, parseFragment, serialize, type DefaultTreeAdapterTypes as Tree } from "parse5";
import { normalizedText } from "./wordpressPreviewText";

export type WordPressPublicSeoSnapshot = {
  title: string | null; description: string | null; robots: string | null; canonicalUrl: string | null;
  headings: { level: number; text: string }[]; images: { src: string; alt: string | null }[];
  links: { href: string; text: string }[]; lang: string | null; status: number; finalUrl: string; xRobotsTag: string | null;
  canonicalUrls?: string[];
  headCounts?: { title: number; description: number; canonical: number };
  xRobotsTagLines?: string[];
  xRobotsTagTruncated?: boolean;
  content?: { text: string; paragraphs: string[]; source: "main" | "article" | "body"; truncated: boolean };
  structuredData?: { present: number; valid: number; invalid: number; types: string[]; truncated: boolean };
  publicChecks?: {
    viewport: { count: number; adaptive: boolean | null };
    resources: { checked: number; insecure: number; examples: string[] };
    fragments: { checked: number; missing: number; examples: string[] };
  };
};
export type WordPressPreviewElement = { id: string; text: string; field?: "title" | "content"; elementorKey?: string; sourceStart?:number };
// In a lazy-loaded WordPress heading, parse5 exposes the fallback image inside
// <noscript> as a literal string. Its URL and attributes are not heading terms.
const NON_LABEL_TAGS = new Set(["noscript", "script", "style", "template", "iframe", "svg", "canvas"]);
const textOf = (node: Tree.Node): string => {
  const pending = [node]; let text = "", visited = 0;
  while (pending.length && text.length < 8000 && visited++ < 50000) {
    const current = pending.pop()!;
    if (element(current) && (NON_LABEL_TAGS.has(current.tagName) || attr(current,"hidden") !== null || attr(current,"aria-hidden") === "true")) continue;
    if (current.nodeName === "br") text += " ";
    else if (current.nodeName === "#text") text += (current as Tree.TextNode).value;
    else if ("childNodes" in current) for (let i = current.childNodes.length - 1; i >= 0; i--) pending.push(current.childNodes[i]);
  }
  return text.slice(0, 8000);
};
const plain = (node: Tree.Node) => textOf(node).replace(/\s+/gu, " ").trim().slice(0, 8000);
const attr = (node: Tree.Element, key: string) => node.attrs.find(a => a.name === key)?.value ?? null;
const element = (node: Tree.Node): node is Tree.Element => "tagName" in node;
const DROP = new Set(["script", "iframe", "object", "embed", "base", "meta", "template", "noscript", "input", "textarea", "select", "portal", "fencedframe", "animate", "animatemotion", "animatetransform", "set", "foreignobject"]);
const TEXT_TAGS = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "li", "figcaption", "blockquote", "a", "span", "div", "section", "article", "strong", "em", "b", "i", "u", "s", "small", "mark", "sup", "sub", "cite", "q", "dt", "dd", "td", "th", "summary"]);
const SKIP_TEXT = new Set(["head","title","style","form","nav","footer","aside","code","pre","xmp","plaintext","noembed"]);
type PreviewSource = {editableHtml?:string; rawHtml?:string; title?:string; elementor?:{id:number;items:{key:string;text:string}[]}};
const hasClass = (node:Tree.Element,name:string) => attr(node,"class")?.split(/\s+/u).includes(name) ?? false;
const isCta = (node:Tree.Element) => node.tagName==="a" && hasClass(node,"inrcy-site-cta");
const introCta = (node:Tree.Element) => isCta(node) && node.parentNode && element(node.parentNode)
  && hasClass(node.parentNode,"inrcy-site-intro-copy");
const sectionCta = (node:Tree.Element) => isCta(node) && node.parentNode && element(node.parentNode)
  && hasClass(node.parentNode,"inrcy-project-section");

// The iNrCy theme mirrors its main section's link in the intro. Only an
// unambiguous source CTA inside the actual section can override this collision.
function sectionPositions(raw:string|undefined) {
  const positions=new Map<string,number|null>();
  if (!raw?.includes("inrcy-project-section") || !raw.includes("inrcy-site-cta")) return positions;
  const visit=(node:Tree.Node,depth=0)=>{
    if (depth>128 || element(node) && (DROP.has(node.tagName) || SKIP_TEXT.has(node.tagName))) return;
    if (element(node) && sectionCta(node)) {
      for (const child of node.childNodes) {
        if (child.nodeName!=="#text" || !child.sourceCodeLocation) continue;
        const key=normalizedText((child as Tree.TextNode).value);
        const {startOffset,endOffset}=child.sourceCodeLocation;
        const token=raw.slice(startOffset,endOffset);
        if (key) positions.set(key,positions.has(key) ? null : startOffset+token.indexOf(token.trim()));
      }
    }
    if ("childNodes" in node) node.childNodes.forEach(child=>visit(child,depth+1));
  };
  visit(parseFragment(raw,{sourceCodeLocationInfo:true}));
  return positions;
}

/** Match individual DOM text nodes across the REST rendering and the public
 * theme. Never make a whole container editable if that would erase children.
 * The client still needs an exact, unique match in the saved source. */
function bindPreviewText(tree:Tree.Document, options:PreviewSource, forms:WeakSet<Tree.Element>) {
  const elements:WordPressPreviewElement[] = [];
  type Field = "content"|"title";
  const editable = new Map<string,Field|null>();
  const collect = (node:Tree.Node,field:Field,depth=0) => {
    if (depth>128 || element(node) && (DROP.has(node.tagName) || SKIP_TEXT.has(node.tagName) || introCta(node))) return;
    if (node.nodeName==="#text") {
      const key=normalizedText((node as Tree.TextNode).value);
      if (key) editable.set(key,editable.has(key) ? null : field);
    }
    if ("childNodes" in node) node.childNodes.forEach(child=>collect(child,field,depth+1));
  };
  if (options.editableHtml && !options.elementor) collect(parseFragment(options.editableHtml),"content");
  if (options.title) collect(parseFragment(options.title),"title");
  const widgets = new Map<string,string|null>();
  for (const {key,text} of options.elementor?.items ?? []) {
    const identity = key.split(":")[0]+":"+normalizedText(text);
    widgets.set(identity,widgets.has(identity) ? null : key);
  }
  if (!editable.size && !widgets.size) return elements;
  const positions=sectionPositions(options.rawHtml);
  type Candidate = {node:Tree.TextNode; parent:Tree.Element; target:Omit<WordPressPreviewElement,"id">};
  const candidates = new Map<string,Candidate|null>();
  const walk = (parent:Tree.ParentNode, owner="", widget="", heading=false) => {
    for (const child of parent.childNodes) {
      if (element(child)) {
        const tag = child.tagName;
        if (child.namespaceURI!==htmlSpec.NS.HTML || SKIP_TEXT.has(tag) || forms.has(child) || introCta(child)
            || attr(child,"hidden")!==null || attr(child,"aria-hidden")==="true"
            || /(?:^|\s)(?:wp-block-navigation|wp-block-site-title|screen-reader-text|wp-block-query)(?:\s|$)/u.test(attr(child,"class") ?? "")) continue;
        const docId = attr(child,"data-elementor-id") ?? owner;
        walk(child,docId,attr(child,"data-id") ?? (docId===owner ? widget : ""),heading || /^h[1-6]$/u.test(tag));
        continue;
      }
      if (child.nodeName!=="#text" || !element(parent) || !TEXT_TAGS.has(parent.tagName)) continue;
      const node = child as Tree.TextNode;
      const label = node.value.trim();
      // Some versions emit the arrow as a literal suffix, others put it
      // in an aria-hidden span. Never edit the decoration with the label.
      const text = sectionCta(parent) && !editable.has(normalizedText(label)) ? label.replace(/\s+↗$/u,"") : label;
      if (!text || text.length>8000) continue;
      const key = normalizedText(text);
      const elementorKey = options.elementor && owner===String(options.elementor.id) && widget
        ? widgets.get(widget+":"+key) : undefined;
      const field = !owner && (!options.elementor || !widget) ? editable.get(key) : undefined;
      if (!elementorKey && (!field || field==="title" && !heading)) continue;
      const identity = elementorKey ? "widget:"+elementorKey : "text:"+key;
      const sourceStart = field==="content" && sectionCta(parent) ? positions.get(key) : undefined;
      const target = elementorKey ? {text,elementorKey} : {text,field:field!,...(sourceStart!=null ? {sourceStart} : {})};
      candidates.set(identity,candidates.has(identity) ? null : {node,parent,target});
    }
  };
  walk(tree);
  const mixed = new Map<Tree.Element,Map<Tree.TextNode,WordPressPreviewElement>>();
  for (const candidate of candidates.values()) {
    if (!candidate) continue;
    if (elements.length >= 1000) break;
    const {parent,node,target}=candidate;
    const id = "wp-text-"+(elements.length+1);
    const binding={id,...target};
    elements.push(binding);
    if (parent.childNodes.length===1 && target.text===node.value) parent.attrs.push({name:"data-inrcy-wp-id",value:id});
    else {
      const runs = mixed.get(parent) ?? new Map<Tree.TextNode,WordPressPreviewElement>();
      runs.set(node,binding);
      mixed.set(parent,runs);
    }
  }
  // Keep the text separators outside the editable spans. These spans exist
  // only in the sandbox. Gutenberg's serialized block remains byte-identical.
  for (const [parent,runs] of mixed) {
    const children:Tree.ChildNode[]=[];
    for (const child of parent.childNodes) {
      const node=child as Tree.TextNode;
      const binding=runs.get(node);
      if (!binding) { children.push(child); continue; }
      const {id,text}=binding, offset=node.value.indexOf(text);
      const span=defaultTreeAdapter.createElement("span",htmlSpec.NS.HTML,[{name:"data-inrcy-wp-id",value:id}]);
      // The legacy rule .inrcy-site-cta > span hides the decorative arrow.
      if (isCta(parent)) span.attrs.push({name:"style",value:"display:inline!important"});
      span.parentNode=parent;
      defaultTreeAdapter.insertText(span,text);
      if (offset) children.push({nodeName:"#text",value:node.value.slice(0,offset),parentNode:parent});
      children.push(span);
      const suffix=node.value.slice(offset+text.length);
      if (suffix) children.push({nodeName:"#text",value:suffix,parentNode:parent});
    }
    parent.childNodes=children;
  }
  return elements;
}
const resourceHosts = new Set(["fonts.googleapis.com", "fonts.gstatic.com"]);
function safeResource(input: string, source: URL): string | null {
  try {
    const url = new URL(input, source);
    if (url.protocol !== "https:" || url.username || url.password || url.port && url.port !== "443" || url.href.length > 4096
      || url.origin !== source.origin && !resourceHosts.has(url.hostname)) return null;
    url.hash = "";
    return url.href;
  } catch { return null; }
}
function safeLink(input: string, source: URL): string | null {
  if (!input.trim()) return null;
  try { const url = new URL(input, source); return /^https?:$/u.test(url.protocol) && !url.username && !url.password ? url.href : null; } catch { return null; }
}
function linkLabel(node: Tree.Element, text: string): string {
  if (text) return text;
  if (attr(node, "aria-label")) return attr(node, "aria-label")!.slice(0, 1000);
  const pending: Tree.Node[] = [...node.childNodes]; let visited = 0;
  while (pending.length && visited++ < 5000) { const current = pending.pop()!; if (element(current) && current.tagName === "img" && attr(current, "alt")) return attr(current, "alt")!.slice(0, 1000); if ("childNodes" in current) pending.push(...current.childNodes); }
  return "";
}
function safeCss(input: string, source: URL): string {
  return input.replace(/@import\s+(?:url\([^)]*\)|["'][^"']*["'])[^;]*;?/giu, "")
    .replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/giu, (_all, a, b, c) => {
      const url = safeResource(String(a ?? b ?? c ?? "").trim(), source);
      return url ? `url("${url.replace(/["\\\r\n]/gu, "")}")` : "url(\"\")";
    }).replace(/expression\s*\(|-moz-binding\s*:|behavior\s*:/giu, "blocked(");
}

const SEO_TEXT_SKIP = new Set(["script", "style", "template", "noscript", "head", "nav", "header", "footer", "aside", "form", "button", "svg", "canvas", "iframe"]);
const hiddenFromSeo = (node: Tree.Element) => attr(node, "hidden") !== null || attr(node, "aria-hidden")?.trim().toLowerCase() === "true";
function mainSeoContent(tree: Tree.Node): NonNullable<WordPressPublicSeoSnapshot["content"]> {
  let main: Tree.Element | undefined, article: Tree.Element | undefined, body: Tree.Element | undefined;
  const locate = (node: Tree.Node, depth = 0) => {
    if (depth > 128) return;
    if (element(node)) {
      if (hiddenFromSeo(node)) return;
      if (node.tagName === "main" || attr(node, "role") === "main") main ??= node;
      if (node.tagName === "article") article ??= node;
      if (node.tagName === "body") body ??= node;
      if (SEO_TEXT_SKIP.has(node.tagName)) return;
    }
    if ("childNodes" in node) node.childNodes.forEach(child => locate(child, depth + 1));
  };
  locate(tree);
  const root = main ?? article ?? body ?? tree, source = main ? "main" : article ? "article" : "body";
  const fragments: string[] = [], paragraphs: string[] = [];
  let size = 0, visited = 0, truncated = false;
  const collect = (node: Tree.Node, depth = 0) => {
    if (depth > 128 || size >= 150_000 || visited++ >= 50_000) { truncated = true; return; }
    if (element(node) && (SEO_TEXT_SKIP.has(node.tagName) || hiddenFromSeo(node))) return;
    if (node.nodeName === "#text") {
      const value = (node as Tree.TextNode).value;
      const bounded = value.slice(0, 150_000 - size);
      fragments.push(bounded); size += bounded.length;
      if (bounded.length !== value.length) truncated = true;
    } else if ("childNodes" in node) {
      const start = fragments.length;
      const block = element(node) && /^(?:p|div|section|article|main|li|h[1-6]|br|blockquote)$/u.test(node.tagName);
      if (block) fragments.push(" ");
      node.childNodes.forEach(child => collect(child, depth + 1));
      if (block) fragments.push(" ");
      if (element(node) && node.tagName === "p" && paragraphs.length < 1000) {
        const paragraph = fragments.slice(start).join("").replace(/\s+/gu, " ").trim(); if (paragraph) paragraphs.push(paragraph);
      }
    }
  };
  collect(root);
  return { text: fragments.join("").replace(/\s+/gu, " ").trim(), paragraphs, source, truncated };
}

export const extractWordPressSeoContent = (html: string) => mainSeoContent(parse(html));

// Inspect the parsed public document BEFORE preview sanitization removes scripts,
// frames, cross-origin resources and hyperlinks. This collector performs no I/O.
function publicPageChecks(tree: Tree.Document, source: URL) {
  const root = tree.childNodes.find(node => element(node) && node.tagName === "html");
  if (!root || !element(root) || !root.sourceCodeLocation?.endTag) return;
  const head = root.childNodes.find(node => element(node) && node.tagName === "head");
  const body = root.childNodes.find(node => element(node) && node.tagName === "body");
  // parse5 also synthesizes these elements for a fragment or interrupted HTML.
  if (!head || !element(head) || !head.sourceCodeLocation?.endTag || !body || !element(body) || !body.sourceCodeLocation?.endTag) return;
  const baseTag = head.childNodes.find(node => element(node) && node.tagName === "base" && attr(node,"href") !== null);
  let base = source;
  if (baseTag && element(baseTag)) {
    try { base = new URL(attr(baseTag,"href")!,source); } catch { return; }
    if (!["http:","https:"].includes(base.protocol)) return;
  }
  const checks: NonNullable<WordPressPublicSeoSnapshot["publicChecks"]> = {
    viewport: { count: 0, adaptive: false },
    resources: { checked: 0, insecure: 0, examples: [] },
    fragments: { checked: 0, missing: 0, examples: [] },
  };
  const { viewport, resources, fragments } = checks;
  const targets = new Set<string>(), anchors = new Set<string>();
  const page = source.href.split("#")[0];
  const resource = (tag: string, value: string | null) => {
    if (source.protocol !== "https:" || !value?.trim() || value.trim().startsWith("#")) return;
    try {
      const url = new URL(value, base);
      if (url.protocol !== "http:" && url.protocol !== "https:") return;
      resources.checked++;
      if (url.protocol === "http:") {
        resources.insecure++;
        if (resources.examples.length < 5) resources.examples.push(tag + " · " + url.hostname.slice(0,120));
      }
    } catch { /* An unreadable URL is not evidence of an HTTP resource. */ }
  };
  const visit = (node: Tree.Element, tag: string) => {
    const id = attr(node,"id");
    if (id) targets.add(id);
    if (tag === "a") {
      const name = attr(node,"name");
      if (name) targets.add(name);
      const href = attr(node,"href");
      if (href?.includes("#") && !/^(?:button|tab|menuitem)$/iu.test(attr(node,"role") ?? "")
        && !node.attrs.some(a => ["onclick","download","aria-controls","data-toggle","data-bs-toggle"].includes(a.name))) {
        try {
          const target = new URL(href, base);
          const fragment = decodeURIComponent(target.hash.slice(1));
          // Skip top, JS routes, hashbangs, media/text directives, Elementor
          // actions and ambiguous fragments. IDs and legacy names are case-sensitive.
          if (target.href.split("#")[0] === page && !/^top$/iu.test(fragment)
            && /^[\p{L}\p{N}_-][\p{L}\p{N}\p{M}_.~-]{0,255}$/u.test(fragment)) anchors.add(fragment);
        } catch { /* Malformed percent encoding or an invalid URL. */ }
      }
    }
    if (tag === "meta" && node.parentNode === head && attr(node,"name")?.trim().toLowerCase() === "viewport") {
      const config = attr(node,"content")?.toLowerCase() ?? "";
      const width = /(?:^|[,;\s])width\s*=\s*([^,;\s]+)/u.exec(config)?.[1];
      const adaptive = width ? width === "device-width" : /(?:^|[,;\s])initial-scale\s*=\s*1(?:\.0+)?(?:[,;\s]|$)/u.test(config);
      viewport.adaptive = viewport.count && viewport.adaptive !== adaptive ? null : adaptive;
      viewport.count++;
    }
    if (["img","video","audio","source","script","iframe","embed","track"].includes(tag)
      || tag === "input" && attr(node,"type")?.toLowerCase() === "image") resource(tag,attr(node,"src"));
    if (tag === "object") resource(tag,attr(node,"data"));
    if (tag === "video") resource(tag,attr(node,"poster"));
    if (tag === "link" && /(?:^|\s)(?:stylesheet|preload|modulepreload|icon)(?:\s|$)/iu.test(attr(node,"rel") ?? "")) resource(tag,attr(node,"href"));
    if (tag === "img" || tag === "source") {
      // Commas inside data: URLs belong to the URL, not to another candidate.
      const list = attr(node,"srcset") ?? "";
      let cursor = 0;
      while (cursor < list.length) {
        while (cursor < list.length && /[\s,]/u.test(list[cursor])) cursor++;
        const start = cursor;
        while (cursor < list.length && !/\s/u.test(list[cursor])) cursor++;
        let end = cursor;
        while (end > start && list[end - 1] === ",") end--;
        if (end > start) resource(tag + "[srcset]",list.slice(start,end));
        if (end === cursor) while (cursor < list.length && list[cursor] !== ",") cursor++;
      }
    }
  };
  const finish = () => {
    fragments.checked = anchors.size;
    for (const anchor of anchors) if (!targets.has(anchor)) {
      fragments.missing++;
      if (fragments.examples.length < 5) fragments.examples.push("#" + anchor.slice(0,100));
    }
    return checks;
  };
  return { visit, finish };
}

/** Parse and rebuild the full public document, retaining the theme's CSS/layout.
 * It must still be rendered inside an opaque-origin sandboxed iframe. */
export function sanitizeWordPressPreview(html: string, sourceUrl: string, options: PreviewSource & { status?: number; xRobotsTag?: string | null; xRobotsTagLines?: string[]; xRobotsTagTruncated?: boolean } = {}) {
  const source = new URL(sourceUrl), tree = parse(html,{sourceCodeLocationInfo:true});
  const structuredData = { present: 0, valid: 0, invalid: 0, types: [] as string[], truncated: false };
  const metadata: WordPressPublicSeoSnapshot = { title: null, description: null, robots: null, canonicalUrl: null, canonicalUrls: [], headings: [], images: [], links: [], lang: null, status: options.status ?? 200, finalUrl: sourceUrl, xRobotsTag: options.xRobotsTag ?? null, content: mainSeoContent(tree), structuredData };
  if (options.xRobotsTagLines) { metadata.xRobotsTagLines = options.xRobotsTagLines; metadata.xRobotsTagTruncated = options.xRobotsTagTruncated === true; }
  const collectSchemaTypes = (value: unknown, depth = 0) => {
    if (depth > 8 || structuredData.types.length >= 24) return;
    if (Array.isArray(value)) { value.slice(0, 100).forEach(item => collectSchemaTypes(item, depth + 1)); return; }
    if (!value || typeof value !== "object") return;
    const record = value as Record<string, unknown>, types = Array.isArray(record["@type"]) ? record["@type"] : [record["@type"]];
    for (const type of types) if (typeof type === "string" && /^[a-z][a-z0-9:/._-]{0,100}$/iu.test(type) && !structuredData.types.includes(type)) structuredData.types.push(type);
    if (record["@graph"]) collectSchemaTypes(record["@graph"], depth + 1);
  };
  const checks = metadata.status === 200 && !metadata.content?.truncated ? publicPageChecks(tree,source) : undefined;
  let incomplete = false, visited = 0;
  const visit = (node: Tree.Node, depth = 0, hidden = false) => {
    if (depth > 128) { incomplete = true; return; }
    if (++visited > 50_000) incomplete = true;
    if (!element(node)) { if ("childNodes" in node) node.childNodes.forEach(child => visit(child, depth + 1, hidden)); return; }
    const excluded = hidden || hiddenFromSeo(node);
    const tag = node.tagName.toLowerCase(), text = tag === "title" || tag === "a" || /^h[1-6]$/u.test(tag) ? plain(node) : "";
    if (!incomplete) checks?.visit(node,tag);
    if (tag === "html") metadata.lang = attr(node, "lang");
    const head = node.parentNode && "tagName" in node.parentNode && node.parentNode.tagName === "head";
    const counts = metadata.headCounts ??= { title: 0, description: 0, canonical: 0 };
    if (tag === "title" && head) {
      counts.title++;
      metadata.title ??= text;
    }
    if (tag === "meta") {
      const name = attr(node, "name")?.trim().toLowerCase();
      if (name === "description" && head) {
        counts.description++;
        metadata.description ??= attr(node, "content");
      }
      if (["robots", "googlebot"].includes(name ?? "")) {
        const directives = attr(node, "content");
        if (directives) metadata.robots = [metadata.robots, directives].filter(Boolean).join(",");
      }
    }
    if (tag === "script" && attr(node, "type")?.trim().toLowerCase() === "application/ld+json") {
      structuredData.present++;
      if (structuredData.present > 20) structuredData.truncated = true;
      else {
        const raw = node.childNodes.filter(child => child.nodeName === "#text").map(child => (child as Tree.TextNode).value).join("");
        if (raw.length > 256_000) structuredData.truncated = true;
        else try {
          const value: unknown = JSON.parse(raw);
          if (!value || typeof value !== "object") structuredData.invalid++;
          else { structuredData.valid++; collectSchemaTypes(value); }
        } catch { structuredData.invalid++; }
      }
    }
    if (!excluded && /^h[1-6]$/u.test(tag) && metadata.headings.length < 500) metadata.headings.push({ level: Number(tag[1]), text });
    if (!excluded && tag === "img" && metadata.images.length < 1000 && !/^(?:presentation|none)$/iu.test(attr(node, "role")?.trim() ?? "")) {
      metadata.images.push({ src: safeLink(attr(node, "src") ?? "", source) ?? "", alt: attr(node, "alt") });
    }
    if (!excluded && tag === "a" && attr(node, "href") !== null && metadata.links.length < 1000) {
      // Preserve a diagnostic for empty/unsupported targets, without ever
      // sending executable URLs or private contact details to the client.
      const raw = attr(node, "href")?.trim() ?? "";
      const href = /^(mailto|tel):./iu.test(raw) ? raw.slice(0, raw.indexOf(":") + 1) : safeLink(raw, source) ?? "";
      metadata.links.push({ href, text: linkLabel(node, text) });
    }
    if (tag === "link" && head && attr(node, "rel")?.toLowerCase().split(/\s/u).includes("canonical")) {
      counts.canonical++;
      const canonical = safeLink(attr(node, "href") ?? "", source);
      metadata.canonicalUrl ??= canonical;
      if (canonical && metadata.canonicalUrls!.length < 20) metadata.canonicalUrls!.push(canonical);
    }
    if ("childNodes" in node) node.childNodes.forEach(child => visit(child, depth + 1, excluded));
  };
  visit(tree);
  if (checks && !incomplete) metadata.publicChecks = checks.finish();
  const forms = new WeakSet<Tree.Element>();
  const clean = (parent: Tree.ParentNode, depth = 0) => {
    if (depth > 128) { parent.childNodes = []; return; }
    parent.childNodes = parent.childNodes.filter(node => {
      if (!element(node)) return node.nodeName !== "#comment";
      const tag = node.tagName.toLowerCase();
      if (DROP.has(tag)) return false;
      if (tag === "link" && !attr(node, "rel")?.toLowerCase().split(/\s/u).includes("stylesheet")) return false;
      if (tag === "link" && !safeResource(attr(node, "href") ?? "", source)) return false;
      if (tag === "form") { forms.add(node); node.tagName = node.nodeName = "div"; }
      if (tag === "button") node.tagName = node.nodeName = "span";
      node.attrs = node.attrs.filter(a => {
        const key = a.name.toLowerCase();
        return !key.startsWith("on") && !key.startsWith("data-inrcy") && !["srcdoc", "nonce", "integrity", "action", "formaction", "target", "download", "ping", "autoplay", "http-equiv", "contenteditable", "is", "xmlns:xlink"].includes(key)
          && !["href", "xlink:href"].includes(key) || key === "href" && tag === "link";
      });
      for (const a of node.attrs) {
        if (["src", "poster", "href"].includes(a.name)) a.value = safeResource(a.value, source) ?? "";
        if (a.name === "srcset") a.value = a.value.split(",").map(item => { const [url, size] = item.trim().split(/\s+/u); const safe = safeResource(url, source); return safe && (!size || /^\d+(?:\.\d+)?[wx]$/u.test(size)) ? safe + (size ? " " + size : "") : ""; }).filter(Boolean).join(", ");
        if (a.name === "style") a.value = safeCss(a.value, source);
        // Elementor's lazy background image format; the frontend script is off.
      }
      node.attrs = node.attrs.filter(a => !["src", "srcset", "poster", "href"].includes(a.name) || !!a.value);
      if (tag === "link") node.attrs = node.attrs.filter(a => a.name !== "rel").concat({ name: "rel", value: "stylesheet" });
      if (tag === "img") {
        const src = attr(node, "src"), lazy = attr(node, "data-src") ?? attr(node, "data-lazy-src");
        const lazyUrl = lazy ? safeResource(lazy, source) : null;
        if (!src && lazyUrl) node.attrs.push({ name: "src", value: lazyUrl });
        node.attrs = node.attrs.filter(a => a.name !== "loading");
      }
      if (["link", "img", "video", "audio"].includes(tag)) { node.attrs = node.attrs.filter(a => a.name !== "crossorigin" && a.name !== "referrerpolicy"); node.attrs.push({ name: "referrerpolicy", value: "no-referrer" }); }
      if (tag === "style") for (const child of node.childNodes) if (child.nodeName === "#text") (child as Tree.TextNode).value = safeCss((child as Tree.TextNode).value, source);
      clean(node, depth + 1);
      return true;
    });
  };
  clean(tree);
  const elements = bindPreviewText(tree,options,forms);
  const hosts = `${source.origin} https://fonts.googleapis.com https://fonts.gstatic.com`;
  const csp = `default-src 'none'; script-src 'nonce-__INRCY_INTERNAL_NONCE__'; style-src 'unsafe-inline' ${hosts}; img-src ${source.origin}; font-src ${hosts}; media-src ${source.origin}; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'`;
  const security = `<meta http-equiv="Content-Security-Policy" content="${csp}"><meta name="referrer" content="no-referrer"><style>.elementor-invisible{visibility:visible!important}[data-aos]{opacity:1!important;transform:none!important}</style>`;
  return { html: serialize(tree).replace(/<head(?:\s[^>]*)?>/iu, match => match + security), metadata, elements };
}

/** Start from the isolated, sanitized theme. Only verified text-only leaves
 * can be substituted. If even one text is ambiguous, keep the full text diff. */
export function elementorReviewPages(preview: {html:string; elements:WordPressPreviewElement[]}, edits:{key:string;text:string}[]) {
  if (!edits.length || edits.length>100 || Buffer.byteLength(preview.html)>1250000) return null;
  const targets=new Map<string,string>();
  for (const edit of edits) {
    const matches=preview.elements.filter(e=>e.elementorKey===edit.key);
    if (matches.length!==1 || targets.has(matches[0].id)) return null;
    targets.set(matches[0].id,edit.text);
  }
  const doc=parse(preview.html);
  const nodes=new Map<Tree.TextNode,string>();
  let unsafe=false;
  const visit=(node:Tree.Node,depth:number)=>{
    if (depth>130) return;
    if (element(node)) {
      const id=attr(node,"data-inrcy-wp-id");
      if (id && targets.has(id)) {
        const child=node.childNodes[0];
        if (node.childNodes.length!==1 || child?.nodeName!=="#text" || !["h1","h2","h3","h4","h5","h6","p","div","li","a","span","strong","em","blockquote","figcaption","b","small"].includes(node.tagName)) {
          unsafe=true; return;
        }
        nodes.set(child as Tree.TextNode,targets.get(id)!);
        node.attrs.push({name:"data-inrcy-change",value:"text"});
      }
    }
    if ("childNodes" in node) node.childNodes.forEach(child=>visit(child,depth+1));
  };
  visit(doc,0);
  if (unsafe || nodes.size!==edits.length) return null;
  const snapshot=(color:string)=>serialize(doc).replace("</head>",()=>'<style>[data-inrcy-change="text"]{outline:2px solid '+color+'!important;outline-offset:4px}</style></head>');
  const before=snapshot("#dd8220");
  for (const [node,replacement] of nodes) node.value=node.value.replace(/\S[\s\S]*\S|\S/u,()=>replacement);
  return {before,after:snapshot("#059c81")};
}
