import { parse, parseFragment, serialize, type DefaultTreeAdapterTypes as Tree } from "parse5";

export type WordPressPublicSeoSnapshot = {
  title: string | null; description: string | null; robots: string | null; canonicalUrl: string | null;
  headings: { level: number; text: string }[]; images: { src: string; alt: string | null }[];
  links: { href: string; text: string }[]; lang: string | null; status: number; finalUrl: string; xRobotsTag: string | null;
};
export type WordPressPreviewElement = { id: string; text: string; elementorKey?: string };
const textOf = (node: Tree.Node): string => {
  const pending = [node]; let text = "", visited = 0;
  while (pending.length && text.length < 8000 && visited++ < 50000) {
    const current = pending.pop()!;
    if (current.nodeName === "#text") text += (current as Tree.TextNode).value;
    else if ("childNodes" in current) for (let i = current.childNodes.length - 1; i >= 0; i--) pending.push(current.childNodes[i]);
  }
  return text.slice(0, 8000);
};
const plain = (node: Tree.Node) => textOf(node).replace(/\s+/gu, " ").trim().slice(0, 8000);
const attr = (node: Tree.Element, key: string) => node.attrs.find(a => a.name === key)?.value ?? null;
const element = (node: Tree.Node): node is Tree.Element => "tagName" in node;
const DROP = new Set(["script", "iframe", "object", "embed", "base", "meta", "template", "noscript", "input", "textarea", "select", "button", "portal", "fencedframe", "animate", "animatemotion", "animatetransform", "set", "foreignobject"]);
const TEXT_TAGS = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "li", "figcaption", "blockquote"]);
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

/** Parse and rebuild the full public document, retaining the theme's CSS/layout.
 * It must still be rendered inside an opaque-origin sandboxed iframe. */
export function sanitizeWordPressPreview(html: string, sourceUrl: string, options: { status?: number; xRobotsTag?: string | null; editableHtml?: string; title?: string; elementor?: {id: number;items:{key:string;text:string}[]} } = {}) {
  const source = new URL(sourceUrl), tree = parse(html), elements: WordPressPreviewElement[] = [];
  const metadata: WordPressPublicSeoSnapshot = { title: null, description: null, robots: null, canonicalUrl: null, headings: [], images: [], links: [], lang: null, status: options.status ?? 200, finalUrl: sourceUrl, xRobotsTag: options.xRobotsTag ?? null };
  const editable = new Set<string>();
  const collectEditable = (node: Tree.Node, depth = 0) => { if (depth > 128) return; if (element(node) && TEXT_TAGS.has(node.tagName)) editable.add(plain(node)); if ("childNodes" in node) node.childNodes.forEach(child => collectEditable(child, depth + 1)); };
  if (options.editableHtml) collectEditable(parseFragment(options.editableHtml));
  if (options.title) editable.add(plain(parseFragment(options.title)));
  const visit = (node: Tree.Node, depth = 0) => {
    if (depth > 128) return;
    if (!element(node)) { if ("childNodes" in node) node.childNodes.forEach(child => visit(child, depth + 1)); return; }
    const tag = node.tagName.toLowerCase(), text = tag === "title" || tag === "a" || /^h[1-6]$/u.test(tag) ? plain(node) : "";
    if (tag === "html") metadata.lang = attr(node, "lang");
    if (tag === "title" && metadata.title === null) metadata.title = text;
    if (tag === "meta") {
      const name = attr(node, "name")?.toLowerCase();
      if (name === "description" && metadata.description === null) metadata.description = attr(node, "content");
      if (name === "robots" && metadata.robots === null) metadata.robots = attr(node, "content");
    }
    if (/^h[1-6]$/u.test(tag) && metadata.headings.length < 500) metadata.headings.push({ level: Number(tag[1]), text });
    if (tag === "img" && metadata.images.length < 1000) metadata.images.push({ src: safeLink(attr(node, "src") ?? "", source) ?? "", alt: attr(node, "alt") });
    if (tag === "a" && metadata.links.length < 1000) {
      // Preserve a diagnostic for empty/unsupported targets, without ever
      // sending executable URLs or private contact details to the client.
      const raw = attr(node, "href")?.trim() ?? "";
      const href = /^(mailto|tel):./iu.test(raw) ? raw.slice(0, raw.indexOf(":") + 1) : safeLink(raw, source) ?? "";
      metadata.links.push({ href, text: linkLabel(node, text) });
    }
    if (tag === "link" && attr(node, "rel")?.toLowerCase().split(/\s/u).includes("canonical")) metadata.canonicalUrl = safeLink(attr(node, "href") ?? "", source);
    if ("childNodes" in node) node.childNodes.forEach(child => visit(child, depth + 1));
  };
  visit(tree);
  const widgets = new Map<string,string | null>();
  const widgetText = (value:string) => value.replace(/[‘’]/gu, "'").replace(/[“”]/gu, '"').replace(/…/gu, "...").replace(/\s+/gu," ").trim();
  for (const {key,text} of options.elementor?.items ?? []) {
    const identity = key.split(":")[0] + ":" + widgetText(text);
    widgets.set(identity, widgets.has(identity) ? null : key);
  }
  const clean = (parent: Tree.ParentNode, depth = 0, owner = "", widget = "") => {
    if (depth > 128) { parent.childNodes = []; return; }
    parent.childNodes = parent.childNodes.filter(node => {
      if (!element(node)) return node.nodeName !== "#comment";
      const tag = node.tagName.toLowerCase();
      if (DROP.has(tag)) return false;
      if (tag === "link" && !attr(node, "rel")?.toLowerCase().split(/\s/u).includes("stylesheet")) return false;
      if (tag === "link" && !safeResource(attr(node, "href") ?? "", source)) return false;
      if (tag === "form") node.tagName = node.nodeName = "div";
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
      // Only bind an exact, unambiguous text leaf in the page's own widget.
      // Shared templates and other documents can repeat the same widget ID.
      const docId = attr(node, "data-elementor-id") ?? owner;
      const widgetId = attr(node, "data-id") ?? widget;
      const bindLeaf = options.elementor && docId === String(options.elementor.id) && widgetId
        && node.childNodes.every(child => child.nodeName === "#text") && !["style","title"].includes(tag);
      const value = bindLeaf || TEXT_TAGS.has(tag) ? plain(node) : "";
      const elementorKey = bindLeaf && widgets.get(widgetId + ":" + widgetText(value));
      if ((elementorKey || TEXT_TAGS.has(tag) && editable.has(value) && (!options.elementor || !widgetId && !docId)) && value && value.length <= 8000 && elements.length < 1000) {
        const id = `wp-text-${elements.length + 1}`;
        node.attrs.push({ name: "data-inrcy-wp-id", value: id }); elements.push({ id, text: value, ...(elementorKey ? {elementorKey} : {}) });
      }
      clean(node, depth + 1, docId, widgetId);
      return true;
    });
  };
  clean(tree);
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
