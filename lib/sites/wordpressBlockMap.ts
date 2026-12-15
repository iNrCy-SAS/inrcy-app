import { parseFragment, type DefaultTreeAdapterTypes as Tree } from "parse5";
import type { BlockMap, ColorNode } from "./wordpressBlocks";
import { protectedBlock, protectedElement, shortcodeBodies } from "./wordpressGutenbergText";

const coreBlocks = new Set([
  "paragraph", "heading", "list", "list-item", "buttons", "button", "image", "group", "columns", "column", "quote",
  "pullquote", "separator", "spacer", "table", "gallery", "media-text", "cover", "details",
]);
const htmlBlocks = new Set([
  "section", "article", "div", "p", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "figure", "blockquote", "a", "img",
]);
const flowContainers = new Set(["main", "article", "aside", "section", "div", "blockquote", "header", "footer", "nav"]);
function validHtmlContainer(parent: Tree.ParentNode, tag: string) {
  const container = "tagName" in parent ? parent.tagName : null;
  if (tag === "li") return container === "ul" || container === "ol";
  return !container || flowContainers.has(container);
}
function validBlockContainer(parent: Boundary | undefined, name: string) {
  if (name === "list-item") return parent?.name === "list";
  if (name === "column") return parent?.name === "columns";
  if (name === "button") return parent?.name === "buttons";
  return !parent || ["group","column","quote","details","cover","media-text"].includes(parent.name);
}
const voidElements = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
const empty = (): BlockMap => ({blocks:[], media:[], links:[]});
type Media = BlockMap["media"][number];
type Boundary = {
  name:string; start:number; openEnd:number; parent:number|null; locked:boolean; violations:number; owner:Tree.ParentNode;
  attributes?:string; image?:{node:Tree.Element;figure:Tree.Element;item:Media};
  root?:Tree.Element;
};

function colorNode(raw:string,node:Tree.Element,delimiterEnd?:number):ColorNode|undefined {
  const loc=node.sourceCodeLocation;
  if (!loc?.startTag || !loc.endTag || node.tagName==="img") return;
  const edit:ColorNode={insert:loc.startTag.endOffset-1,...(delimiterEnd?{delimiterEnd}:{})};
  for (const key of ["style","class"] as const) {
    if (key==="class" && !delimiterEnd) continue;
    const attr=loc.attrs?.[key];
    if (!attr) continue;
    const match=/^(?:class|style)\s*=\s*(["'])([^"'&<>]*)\1$/iu.exec(raw.slice(attr.startOffset,attr.endOffset));
    if (!match) return;
    edit[key==="class"?"classes":"style"]=[attr.endOffset-1-match[2].length,attr.endOffset-1];
  }
  return edit;
}

function nativeColor(raw:string,block:Boundary,closeStart:number) {
  const root=block.root, loc=root?.sourceCodeLocation;
  if (!root || !loc?.endTag || raw.slice(block.openEnd,loc.startOffset).trim() || raw.slice(loc.endOffset,closeStart).trim()) return;
  const attrs=block.attributes?JSON.parse(block.attributes):{};
  const hasClass=(node:Tree.Element,name:string)=>node.attrs.some(a=>a.name==="class" && a.value.split(/\s+/u).includes(name));
  if (block.name==="heading" && typeof (attrs.level??2)==="number" && root.tagName==="h"+(attrs.level??2) && /^h[1-6]$/u.test(root.tagName) && hasClass(root,"wp-block-heading")
    || block.name==="paragraph" && root.tagName==="p") return colorNode(raw,root,block.openEnd);
  if (block.name!=="button" || root.tagName!=="div" || !hasClass(root,"wp-block-button")) return;
  const children=root.childNodes.filter(child=>!("value" in child) || child.value.trim());
  if (children.length!==1 || !("tagName" in children[0])) return;
  const link=children[0];
  if (!["a","button"].includes(link.tagName) || link.tagName!==(attrs.tagName??"a") ||
    !hasClass(link,"wp-block-button__link") || !hasClass(link,"wp-element-button")) return;
  return colorNode(raw,link,block.openEnd);
}

/** Rebuild only a complete, simple core/image with an unambiguous owner.
 * A linked or captioned image, a gallery or custom styling stays alt-only. */
function simpleImage(raw:string, block:Boundary, closeStart:number, end:number) {
  if (!block.image) return;
  const {node,figure,item}=block.image, loc=figure.sourceCodeLocation;
  if (!loc?.startTag || !loc.endTag || figure.parentNode!==block.owner
    || raw.slice(block.openEnd,loc.startOffset).trim() || raw.slice(loc.endOffset,closeStart).trim()
    || raw.slice(loc.startTag.endOffset,item.start).trim() || raw.slice(item.end,loc.endTag.startOffset).trim()) return;
  // protectedBlock has already rejected malformed JSON, bound and locked blocks.
  const options:Record<string,unknown> = block.attributes ? JSON.parse(block.attributes) : {};
  const {id,sizeSlug,linkDestination}=options;
  if (Object.keys(options).some(key=>!["id","sizeSlug","linkDestination"].includes(key))
    || id!==undefined && (!Number.isSafeInteger(id) || Number(id)<1)
    || sizeSlug!==undefined && (typeof sizeSlug!=="string" || !/^[a-z0-9][a-z0-9_-]{0,80}$/iu.test(sizeSlug))
    || linkDestination!==undefined && linkDestination!=="none") return;
  const expectedClass="wp-block-image"+(sizeSlug?" size-"+sizeSlug:"");
  if (figure.attrs.length!==1 || figure.attrs[0].name!=="class" || figure.attrs[0].value!==expectedClass) return;
  for (const attr of node.attrs) {
    if (["src","alt","srcset","sizes"].includes(attr.name)) continue;
    if (attr.name!=="class" || !/^wp-image-\d+$/u.test(attr.value) || id!==undefined && attr.value!=="wp-image-"+id) return;
  }
  item.replacement={start:block.start,end,...(sizeSlug?{sizeSlug}:{}),...(linkDestination?{linkDestination}:{})};
}

function attribute(raw: string, node: Tree.Element, name: "href" | "src" | "alt") {
  const attr = node.attrs.find(item => item.name === name), loc = node.sourceCodeLocation?.attrs?.[name];
  if (!attr || !loc || attr.value.length > 4096) return;
  const original = raw.slice(loc.startOffset, loc.endOffset);
  const match = /^(href|src|alt)\s*=\s*(["'])([\s\S]*)\2$/iu.exec(original);
  if (!match || match[1].toLowerCase() !== name || match[3].includes(match[2])) return;
  const end = loc.endOffset - 1;
  return {value:attr.value, start:end - match[3].length, end};
}

function safeTarget(value: string, link: boolean) {
  if (!value.trim() || /[\\\u0000-\u001f\u007f\[\]]/u.test(value)) return false;
  try {
    const url = new URL(value, "https://example.invalid/");
    return !url.username && !url.password && (["https:", "http:"].includes(url.protocol)
      || link && ["mailto:", "tel:"].includes(url.protocol));
  } catch { return false; }
}

/** Source map for explicit edits, never a second serialization of the HTML.
 * A protected descendant prevents moving/removing its whole enclosing block
 * but leaves independent editable siblings available. */
export function wordPressBlockMap(raw: string, editableRanges?: {start:number;end:number}[]): BlockMap {
  if (!raw || raw.length > 262144) return empty();
  let invalid = false, violations = 0;
  const tree = parseFragment(raw, {sourceCodeLocationInfo:true, onParseError(error) {
    if (error.code === "duplicate-attribute" || error.code === "unexpected-null-character") invalid = true;
  }});
  const result = empty();
  const spans = shortcodeBodies(raw);
  const bodies: typeof spans = [];
  for (const span of spans) {
    const previous = bodies.at(-1);
    if (previous && span.start < previous.end) previous.end = Math.max(previous.end,span.end);
    else bodies.push(span);
  }
  function insideShortcode(offset: number) {
    let low = 0, high = bodies.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (bodies[mid].end <= offset) low = mid + 1;
      else high = mid;
    }
    return low < bodies.length && bodies[low].start <= offset;
  }
  function walk(parent: Tree.ParentNode, inherited: Boundary | undefined, depth: number) {
    if (depth > 100) { invalid = true; return; }
    const stack: Boundary[] = [];
    for (const node of parent.childNodes) {
      if (invalid) return;
      const loc = node.sourceCodeLocation;
      if (!loc) { violations++; continue; }
      const {startOffset:start,endOffset:end} = loc;
      const current = stack.at(-1) ?? inherited;
      if ("data" in node && /^\s*\/?wp:/iu.test(node.data)) {
        const delimiter = /^\s*(\/?)wp:([a-z0-9_-]+(?:\/[a-z0-9_-]+)?)(?:\s+(\{[\s\S]*\}))?\s*(\/?)\s*$/u.exec(node.data);
        if (!delimiter) { invalid=true; return; }
        const [, close, name, attributes, selfClosing] = delimiter;
        if (close) {
          const block = stack.pop();
          if (!block || block.name !== name || attributes || selfClosing) { invalid=true; return; }
          if (!block.locked && block.violations === violations && coreBlocks.has(name)
            && validBlockContainer(stack.at(-1) ?? inherited,name)) {
            const color= ["heading","paragraph","button"].includes(name) ? nativeColor(raw,block,start) : undefined;
            result.blocks.push({start:block.start, end, name, parent:block.parent, format:"wp",...(color?{colorNode:color}:{})});
            if (name==="image") simpleImage(raw,block,start,end);
          }
        } else {
          const locked = !!current?.locked || insideShortcode(start) || protectedBlock(name, attributes)
            || name !== "html" && !coreBlocks.has(name);
          if (locked) violations++;
          const parentOffset = current?.start ?? parent.sourceCodeLocation?.startOffset ?? null;
          if (!selfClosing) stack.push({name, start, openEnd:end, attributes, parent:parentOffset, locked, violations, owner:parent});
          else if (!locked && (name === "separator" || name === "spacer") && validBlockContainer(current,name)) {
            result.blocks.push({start, end, name, parent:parentOffset, format:"wp"});
          } else violations++;
        }
        continue;
      }
      if (current?.locked) continue;
      if (!("tagName" in node)) {
        if ("value" in node && /[\[\]]/u.test(node.value)) violations++;
        continue;
      }
      const tag = node.tagName;
      // A purely decorative glyph may travel with its CTA. The glyph itself
      // is never a separate edit target.
      if (tag === "span" && node.attrs.length === 1 && node.attrs[0].name === "aria-hidden" && node.attrs[0].value === "true"
        && node.childNodes.every(child => "value" in child && !/[\[\]]/u.test(child.value))) continue;
      if (insideShortcode(start) || protectedElement(node) || tag.includes("-")
        || !node.sourceCodeLocation?.startTag || (!voidElements.has(tag) && !node.sourceCodeLocation.endTag)
        || node.attrs.some(attr => /^on[a-z]+|^data-wp-|^data-inrcy-elementor/iu.test(attr.name)
          || ["href","src"].includes(attr.name) && !safeTarget(attr.value, attr.name === "href")
          || ["action","formaction","form","srcdoc"].includes(attr.name))) {
        violations++;
        continue;
      }
      if (current && current.owner===parent && !current.root) current.root=node;
      const before = violations;
      walk(node,current,depth+1);
      if (violations !== before) continue;
      if (tag === "img") {
        const src = attribute(raw,node,"src"), alt = attribute(raw,node,"alt");
        if (!src || !alt && node.attrs.some(attr => attr.name === "alt")) continue;
        const item:Media={start,end,src:src.value,srcStart:src.start,srcEnd:src.end,alt:alt?.value ?? "",
          ...(alt ? {altStart:alt.start, altEnd:alt.end} : {})};
        if (current && ["image","cover","media-text","gallery"].includes(current.name)) item.sourceLocked=true;
        if (current?.name==="image" && "tagName" in parent && parent.tagName==="figure") current.image={node,figure:parent,item};
        result.media.push(item);
      }
      if (tag === "a") {
        const href = attribute(raw,node,"href");
        if (!href) continue;
        result.links.push({start,end,href:href.value,hrefStart:href.start,hrefEnd:href.end});
      }
      // Gutenberg owns the HTML inside its native blocks. A Custom HTML block
      // instead owns free HTML, so use its direct child tags as edit units.
      if (current && current.name !== "html" || !htmlBlocks.has(tag) || !validHtmlContainer(parent,tag)) continue;
      const container = current?.owner === parent ? current.start : parent.sourceCodeLocation?.startOffset ?? null;
      const color=colorNode(raw,node);
      result.blocks.push({start,end,name:tag,parent:container,format:"html",...(color?{colorNode:color}:{})});
    }
    if (stack.length) invalid = true;
  }
  walk(tree,undefined,0);
  if (invalid || result.blocks.length + result.media.length + result.links.length > 4096) return empty();
  result.blocks.sort((a,b) => a.start-b.start);
  result.media.sort((a,b) => a.start-b.start);
  result.links.sort((a,b) => a.start-b.start);
  if (editableRanges) {
    const first=Math.min(editableRanges[0]?.start ?? Infinity,result.media[0]?.start ?? Infinity);
    const last=Math.max(editableRanges.at(-1)?.end ?? -1,result.media.at(-1)?.end ?? -1);
    for (const block of result.blocks) if (block.start<=first && block.end>=last) block.lastEditable=true;
  }
  return result;
}
