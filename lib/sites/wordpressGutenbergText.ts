import { parseFragment, type DefaultTreeAdapterTypes as Tree } from "parse5";

/** Source offsets, in UTF-16 as used by String.slice. Never serialize the AST
 * back to HTML. Gutenberg expects the original block delimiters and whitespace. */
export type GutenbergTextRange = { start: number; end: number; tag: string };
const editorial = new Set([
  "p", "h1", "h2", "h3", "h4", "h5", "h6", "span", "div", "section", "article", "aside", "main", "header", "footer", "nav",
  "address", "li", "dt", "dd", "blockquote", "figcaption", "caption", "th", "td", "summary", "a", "button",
  "strong", "em", "b", "i", "u", "s", "small", "mark", "abbr", "cite", "q", "del", "ins", "sub", "sup",
]);
const protectedTags = new Set([
  "script", "style", "noscript", "iframe", "object", "embed", "template", "textarea", "form", "select", "option",
  "svg", "math", "code", "pre", "canvas", "picture", "video", "audio", "xmp", "plaintext", "title", "head", "datalist",
]);
const dynamicBlocks = new Set([
  "shortcode", "embed", "block", "template-part", "query", "post-template", "pattern", "navigation", "post-content",
  "post-title", "site-title", "site-tagline", "loginout", "code", "preformatted", "rss", "latest-posts",
]);

export function protectedElement(node: Tree.Element) {
  return node.namespaceURI !== "http://www.w3.org/1999/xhtml" || protectedTags.has(node.tagName)
    || node.attrs.some(({name, value}) => name === "hidden" || name === "inert" || name === "srcdoc"
      || name.startsWith("data-elementor-") || name.startsWith("data-wp-bind") || name.startsWith("data-wp-text")
      || name === "aria-hidden" && value === "true"
      || name === "style" && /(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/iu.test(value));
}

export function protectedBlock(name: string, attributes: string | undefined) {
  if (name.includes("/") || dynamicBlocks.has(name)) return true;
  if (!attributes) return false;
  try {
    const data = JSON.parse(attributes);
    return !data || typeof data !== "object" || Array.isArray(data) || !!data.lock || !!data.templateLock || !!data.metadata?.bindings;
  } catch { return true; }
}

/** Locked blocks and server-rendered extensions need range checks even when
 * the rest of the page consists exclusively of plain native paragraphs. */
export function hasProtectedGutenbergBlock(raw: string) {
  let cursor = 0;
  for (;;) {
    const start = raw.indexOf("<!--", cursor);
    if (start < 0) return false;
    const end = raw.indexOf("-->", start + 4);
    if (end < 0) return true;
    cursor = end + 3;
    const comment = raw.slice(start + 4, end).trim();
    if (!comment.startsWith("wp:")) continue;
    const parts = /^wp:([a-z0-9_-]+(?:\/[a-z0-9_-]+)?)(?:\s+(\{[\s\S]*\}))?\s*\/?$/u.exec(comment);
    if (!parts || protectedBlock(parts[1],parts[2])) return true;
  }
}

/** Freeze enclosed shortcode bodies as well as the literal bracket expressions.
 * A shortcode can wrap multiple HTML elements, not just a single text node. */
export function shortcodeBodies(raw: string) {
  const starts = new Map<string, number[]>();
  const spans: {start: number; end: number}[] = [];
  for (const match of raw.matchAll(/\[(\/?)([a-z][\w:.-]*)(?=[\s/\]])[^\[\]]*\]/giu)) {
    const key = match[2].toLowerCase();
    const stack = starts.get(key) ?? [];
    if (match[1]) {
      const start = stack.pop();
      if (start !== undefined) spans.push({start, end: match.index! + match[0].length});
    } else if (!match[0].endsWith("/]")) {
      stack.push(match.index!);
      starts.set(key, stack);
    }
  }
  return spans.sort((a, b) => a.start - b.start);
}

/** Only text that exists in post_content is eligible. Keep inline CSS, scripts,
 * forms, SVG, embedded content and dynamic block output completely opaque. */
export function gutenbergTextRanges(raw: string): GutenbergTextRange[] {
  if (!raw || raw.length > 262144) return [];
  const tree = parseFragment(raw, { sourceCodeLocationInfo: true });
  type Entry = {start: number; end: number; delimiter: string} | GutenbergTextRange;
  const entries: Entry[] = [];
  const visit = (parent: Tree.ParentNode, locked: boolean, depth: number) => {
    if (depth > 128) return;
    for (const node of parent.childNodes) {
      if ("tagName" in node) {
        visit(node, locked || protectedElement(node), depth + 1);
        continue;
      }
      const loc = node.sourceCodeLocation;
      if (!loc) continue;
      const {startOffset: start, endOffset: end} = loc;
      if ("data" in node && /^\s*\/?wp:/iu.test(node.data)) entries.push({start, end, delimiter: node.data});
      if (locked || !("value" in node) || !("tagName" in parent) || !editorial.has(parent.tagName)) continue;
      const source = raw.slice(start, end);
      if (!node.value.trim() || /[<\[\]]|https?:\/\//iu.test(source) || /[\[\]]|https?:\/\//iu.test(node.value)) continue;
      const text = source.trim();
      const offset = start + source.indexOf(text);
      if (text) entries.push({start:offset, end:offset + text.length, tag:parent.tagName.toUpperCase()});
    }
  };
  visit(tree, false, 0);
  entries.sort((a, b) => a.start - b.start);
  const stack: {name: string; locked: boolean}[] = [], ranges: GutenbergTextRange[] = [];
  const shortcodes = shortcodeBodies(raw);
  let end = 0, cursor = 0, frozenUntil = 0;
  for (const entry of entries) {
    if (entry.start < end) return [];
    end = entry.end;
    if ("delimiter" in entry) {
      const match = /^\s*(\/?)wp:([a-z0-9_-]+(?:\/[a-z0-9_-]+)?)(?:\s+(\{[\s\S]*\}))?\s*(\/?)\s*$/u.exec(entry.delimiter);
      if (!match) return [];
      const [, close, name, attributes, selfClosing] = match;
      if (close) {
        if (selfClosing || attributes || stack.pop()?.name !== name) return [];
      } else if (!selfClosing) {
        stack.push({name, locked: !!stack.at(-1)?.locked || protectedBlock(name, attributes)});
      }
      continue;
    }
    while (cursor < shortcodes.length && shortcodes[cursor].start < entry.end) {
      frozenUntil = Math.max(frozenUntil, shortcodes[cursor++].end);
    }
    if (!stack.at(-1)?.locked && entry.start >= frozenUntil) ranges.push(entry);
  }
  return stack.length || ranges.length > 4096 ? [] : ranges;
}

/** Derive both projections independently. Every byte outside the text ranges
 * must match. A deleted node, an added URL or a newly interpreted shortcode
 * changes the projection and invalidates the entire proposal. */
export function gutenbergTextOnlyChange(before: string, after: string) {
  const original = gutenbergTextRanges(before), updated = gutenbergTextRanges(after);
  if (!original.length || original.length !== updated.length) return false;
  let left = 0, right = 0;
  for (const [index, range] of original.entries()) {
    const replacement = updated[index];
    if (range.tag !== replacement.tag || before.slice(left, range.start) !== after.slice(right, replacement.start)) return false;
    left = range.end;
    right = replacement.end;
  }
  return before.slice(left) === after.slice(right);
}
