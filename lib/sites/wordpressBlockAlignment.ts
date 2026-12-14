import { parseFragment, type DefaultTreeAdapterTypes as Tree } from "parse5";

type JsonObject = Record<string, unknown>;
const object = (value: unknown): value is JsonObject => typeof value === "object" && value !== null && !Array.isArray(value);
const normalized = (value: string) => value.normalize("NFC").replace(/\s+/gu, " ").trim();
export type AlignmentRequest = { block: "heading" | "paragraph"; text: string; direction: "left" | "center" | "right" };
export type AlignmentFormat = "typography" | "legacy";
export type WordPressAlignment = AlignmentRequest & { version: 1; format: AlignmentFormat };
/** Check literal commands shown in the UI independently from the model's interpretation.
 * Other natural phrasings still use the typed adapter and its exact-target checks. */
export function quotedAlignmentRequest(instruction: string): AlignmentRequest | undefined {
  const command = normalized(instruction).replace(/[.!。]$/u, "").trim();
  const quote = /«\s*([^»]+?)\s*»|“([^”]+)”|"([^"]+)"|‘([^’]+)’|‚([^‘]+)‘|「([^」]+)」/u.exec(command);
  if (!quote) return;
  const text = quote.slice(1).find(Boolean)!;
  const template = (command.slice(0, quote.index) + "#" + command.slice(quote.index + quote[0].length)).toLocaleLowerCase().trim();
  if (/^(?:(?:centre[rz]? (?:le titre|the heading|o título)|center (?:the )?heading|centra (?:el encabezado|l[’']intestazione)|zentriere die überschrift|centreer de kop) #|จัดหัวข้อ ?# ?ให้อยู่กึ่งกลาง|将标题 ?# ?居中)$/u.test(template)) return { block:"heading", direction:"center", text };
  if (/^(?:centre[rz]? (?:le paragraphe|the paragraph)|center (?:the )?paragraph) #$/u.test(template)) return { block:"paragraph", direction:"center", text };
  const turkish = /^(?:# (başlığını|paragrafını)|(?:başlığı|paragrafı) #) (ortala|(?:sola|sağa|ortaya) hizala)$/u.exec(template);
  if (turkish) return { block: template.includes("başlığ") ? "heading" : "paragraph",
    direction: turkish[2].startsWith("sola") ? "left" : turkish[2].startsWith("sağa") ? "right" : "center", text };
  const lateral = /^(?:aligne[rz]? (?:le )?(titre|paragraphe)|align (?:the )?(heading|paragraph)) # (?:à |au |(?:to the )?)?(gauche|droite|centre|left|right|center)$/u.exec(template);
  if (lateral) return { block: (lateral[1] || lateral[2]).match(/^(titre|heading)$/u) ? "heading" : "paragraph",
    direction: ["gauche", "left"].includes(lateral[3]) ? "left" : ["droite", "right"].includes(lateral[3]) ? "right" : "center", text };
}
export function isAlignmentRequest(value: unknown): value is AlignmentRequest {
  return object(value) && (value.block === "heading" || value.block === "paragraph")
    && (value.direction === "left" || value.direction === "center" || value.direction === "right")
    && typeof value.text === "string" && value.text.length <= 600 && !!value.text.trim() && !/[\u0000-\u001f<>]/u.test(value.text);
}
export function isWordPressAlignment(value: unknown): value is WordPressAlignment {
  return object(value) && value.version === 1 && (value.format === "typography" || value.format === "legacy")
    && Object.keys(value).length === 5 && isAlignmentRequest(value);
}
export function blockAlignmentFormat(value: unknown, block: AlignmentRequest["block"]): AlignmentFormat | null {
  if (!object(value) || value.name !== "core/" + block) return null;
  const { supports, attributes } = value;
  if (object(supports) && object(supports.typography) && supports.typography.textAlign === true) return "typography";
  const legacy = object(attributes) && attributes[block === "heading" ? "textAlign" : "align"];
  return object(legacy) && legacy.type === "string" ? "legacy" : null;
}

type Failure = "unsupported" | "unclear" | "unchanged";
export class BlockAlignmentError extends Error {
  constructor(readonly reason: Failure) { super(reason); }
}
const unsupported = (): never => { throw new BlockAlignmentError("unsupported"); };
type Block = { name: string; attributes: JsonObject; start: number; body: number; protected: boolean };
type Target = Block & { element: Tree.Element };
const inlineTags = new Set(["a", "abbr", "b", "br", "cite", "code", "del", "em", "i", "kbd", "mark", "s", "small", "span", "strong", "sub", "sup", "u"]);
function textOf(element: Tree.Element): { text: string; simple: boolean } {
  const nodes = [...element.childNodes].reverse(), words: string[] = [];
  let simple = true;
  while (nodes.length) {
    const node = nodes.pop()!;
    if ("value" in node) words.push(node.value);
    else if ("tagName" in node) {
      if (!inlineTags.has(node.tagName) || node.attrs.some(attribute => ["hidden", "aria-hidden", "data-elementor-id"].includes(attribute.name))) simple = false;
      if (node.tagName === "br") words.push(" ");
      nodes.push(...[...node.childNodes].reverse());
    } else simple = false;
  }
  return { text: normalized(words.join("")), simple };
}
function findTarget(raw: string, operation: AlignmentRequest): Target {
  // Use real HTML comment nodes. A delimiter-looking string in an attribute is ordinary text.
  const tree = parseFragment(raw, { sourceCodeLocationInfo: true });
  const nodes = [...tree.childNodes], comments: Tree.CommentNode[] = [];
  while (nodes.length) {
    const node = nodes.pop()!;
    if ("data" in node && /^\s*\/?wp:/u.test(node.data)) comments.push(node);
    if ("childNodes" in node) nodes.push(...node.childNodes);
  }
  comments.sort((a, b) => a.sourceCodeLocation!.startOffset - b.sourceCodeLocation!.startOffset);
  const stack: Block[] = [], targets: Target[] = [];
  for (const comment of comments) {
    const location = comment.sourceCodeLocation!;
    const delimiter = /^ *(\/?)wp:([a-z0-9_-]+(?:\/[a-z0-9_-]+)?)(?:\s+(\{[\s\S]*\}))?\s*(\/?)\s*$/u.exec(comment.data);
    if (!delimiter) return unsupported();
    const [, close, name, json, selfClosing] = delimiter;
    if (!close) {
      let attributes: unknown = {};
      if (json) { try { attributes = JSON.parse(json); } catch { return unsupported(); } }
      if (!object(attributes)) return unsupported();
      const protectedBlock: boolean = Boolean(stack.at(-1)?.protected || name.includes("/") || attributes.lock || attributes.templateLock
        || object(attributes.metadata) && attributes.metadata.bindings || ["block", "template-part", "query", "post-template", "pattern", "navigation", "html", "shortcode"].includes(name));
      if (!selfClosing) stack.push({ name, attributes, start: location.startOffset, body: location.endOffset, protected: protectedBlock });
      continue;
    }
    const block = stack.pop();
    if (!block || block.name !== name || json || selfClosing) return unsupported();
    if (name !== operation.block) continue;
    const body = raw.slice(block.body, location.startOffset);
    const children = parseFragment(body, { sourceCodeLocationInfo: true }).childNodes.filter(child => !("value" in child) || !!child.value.trim());
    if (children.length !== 1 || !("tagName" in children[0])) continue;
    const element = children[0];
    if (!(name === "heading" ? /^h[1-6]$/u.test(element.tagName) : element.tagName === "p")) continue;
    const content = textOf(element);
    if (content.text !== normalized(operation.text)) continue;
    targets.push({ ...block, element, protected: block.protected || !content.simple || /[\[\]]/u.test(content.text) });
  }
  if (stack.length) return unsupported();
  if (targets.length !== 1) throw new BlockAlignmentError("unclear");
  if (targets[0].protected) return unsupported();
  return targets[0];
}

function serializedAttributes(attributes: JsonObject) {
  // Gutenberg's comment serializer escapes characters that could terminate the delimiter.
  return JSON.stringify(attributes).replace(/\\\\/gu, "\\u005c").replace(/--/gu, "\\u002d\\u002d")
    .replace(/</gu, "\\u003c").replace(/>/gu, "\\u003e").replace(/&/gu, "\\u0026").replace(/\\"/gu, "\\u0022");
}

/** The REST edit response contains WordPress's rendered body even when it omits block
 * delimiters. Require the same unique text and alignment there before confirming. */
export function renderedWordPressAlignmentMatches(raw: string, rendered: string, operation: WordPressAlignment): boolean {
  let expected: Tree.Element;
  try { expected = findTarget(raw, operation).element; } catch { return false; }
  const alignmentClass = (node: Tree.Element) => node.attrs.find(attr => attr.name === "class")?.value.split(/\s+/u)
    .filter(name => name.startsWith("has-text-align-")).sort().join(" ") ?? "";
  const expectedClass = alignmentClass(expected), nodes = [...parseFragment(rendered).childNodes];
  let matches = 0;
  while (nodes.length) {
    const node = nodes.pop()!;
    if (!("tagName" in node)) continue;
    if (node.tagName === expected.tagName && textOf(node).text === normalized(operation.text)) {
      if (++matches > 1 || alignmentClass(node) !== expectedClass || node.attrs.some(attr => attr.name === "style" && /text-align\s*:/iu.test(attr.value))) return false;
    }
    nodes.push(...node.childNodes);
  }
  return matches === 1;
}

/** Rebuild only this native block's opening delimiter and alignment class. Everything
 * else, including inline links, other blocks and whitespace outside the delimiter, is copied. */
export function alignWordPressBlock(raw: string, operation: WordPressAlignment): string {
  if (!isWordPressAlignment(operation) || raw.length > 12000 || /\[(?:\/?(?:vc_|et_pb_|fusion_|elementor)[^\]]*)\]/iu.test(raw)) return unsupported();
  const target = findTarget(raw, operation), { attributes, element } = target;
  if (element.attrs.some(item => item.name === "style" && /text-align\s*:/iu.test(item.value) || ["hidden", "aria-hidden", "data-elementor-id"].includes(item.name))) return unsupported();
  const style = attributes.style ?? {}, typography = object(style) ? style.typography ?? {} : null;
  if (!object(style) || !object(typography)) return unsupported();
  const key = operation.block === "heading" ? "textAlign" : "align";
  const legacy = attributes[key], modern = typography.textAlign;
  const textAlign = (value: unknown) => ["left", "center", "right"].includes(String(value));
  // Modern paragraphs can also use align=wide/full for the block width. Keep that value.
  const width = operation.block === "paragraph" && operation.format === "typography" && (legacy === "wide" || legacy === "full");
  if (legacy !== undefined && !textAlign(legacy) && !width || modern !== undefined && !textAlign(modern) || !width && legacy && modern && legacy !== modern) return unsupported();
  const before = modern ?? (width ? undefined : legacy);
  const classAttribute = element.attrs.find(item => item.name === "class");
  const classes = classAttribute?.value.split(/\s+/u).filter(Boolean) ?? [];
  const alignClasses = classes.filter(value => value.startsWith("has-text-align-"));
  if (alignClasses.length !== (before === undefined ? 0 : 1) || before !== undefined && alignClasses[0] !== "has-text-align-" + before) return unsupported();
  if (before === operation.direction) throw new BlockAlignmentError("unchanged");
  if (operation.format === "typography") {
    if (!width) delete attributes[key];
    attributes.style = { ...style, typography: { ...typography, textAlign: operation.direction } };
  } else {
    if (modern !== undefined) return unsupported();
    attributes[key] = operation.direction;
  }
  const location = element.sourceCodeLocation;
  if (!location?.startTag || !location.endTag) return unsupported();
  const newClass = "has-text-align-" + operation.direction;
  let classStart: number, classEnd: number, updatedClass: string;
  if (classAttribute) {
    const part = location.attrs?.class;
    if (!part) return unsupported();
    classStart = target.body + part.startOffset; classEnd = target.body + part.endOffset;
    const attribute = raw.slice(classStart, classEnd), match = /^(class\s*=\s*)(["'])([^"'&]*)\2$/iu.exec(attribute);
    if (!match || match[3] !== classAttribute.value) return unsupported();
    const next = alignClasses.length ? match[3].replace(/(?:^|(?<=\s))has-text-align-(?:left|right|center)(?=\s|$)/u, newClass) : (match[3] ? match[3] + " " : "") + newClass;
    updatedClass = match[1] + match[2] + next + match[2];
  } else {
    classStart = classEnd = target.body + location.startTag.endOffset - 1;
    if (raw[classStart] !== ">") return unsupported();
    updatedClass = ' class="' + newClass + '"';
  }
  const delimiter = "<!-- wp:" + target.name + " " + serializedAttributes(attributes) + " -->";
  return raw.slice(0, target.start) + delimiter + raw.slice(target.body, classStart) + updatedClass + raw.slice(classEnd);
}
