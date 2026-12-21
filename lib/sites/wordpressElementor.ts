import { validElementorItemKey, wordPressElementorAiTextSupported, type WordPressElementorAiItem } from "./wordpressElementorAiCapabilities";
// A reversible text projection for review and encrypted history only.
// It is NEVER a WordPress post_content value or a replacement Elementor tree.
export type ElementorItem = WordPressElementorAiItem;
export type ElementorProjection = { revision: string; items: ElementorItem[] };
const escapeText = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
export function serializeElementorItems(items: readonly ElementorItem[]) {
  return items.map(({key,text}) => '<p data-inrcy-elementor="' + key + '">' + escapeText(text) + "</p>").join("\n");
}
function validLeaf(value: unknown): value is string {
  return typeof value === "string" && !!value && value.trim() === value && Buffer.byteLength(value) <= 8000
    && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value);
}
export function readElementorProjection(value: unknown): ElementorProjection | undefined {
  const data = value as Partial<ElementorProjection> & {version?: number} | null;
  if (data?.version !== 1 || typeof data.revision !== "string" || !/^[a-f0-9]{64}$/u.test(data.revision)
    || !Array.isArray(data.items) || data.items.length > 1000) return;
  const seen = new Set<string>(), items: ElementorItem[] = [];
  for (const leaf of data.items) {
    if (!leaf || !validElementorItemKey(leaf)
      || seen.has(leaf.key) || !validLeaf(leaf.text)) return;
    seen.add(leaf.key);
    items.push({key: leaf.key, text: leaf.text,
      ...(leaf.widgetType !== undefined ? {widgetType: leaf.widgetType} : {}),
      ...(leaf.row !== undefined ? {row: leaf.row} : {})});
  }
  if (Buffer.byteLength(serializeElementorItems(items)) > 240 * 1024) return;
  return {revision:data.revision,items};
}
export function elementorChanges(items: readonly ElementorItem[], nextHtml: string): ElementorItem[] | null {
  if (typeof nextHtml !== "string" || Buffer.byteLength(nextHtml) > 240 * 1024) return null;
  const changes: ElementorItem[] = [];
  let pos = 0;
  for (const item of items) {
    const prefix = (pos ? "\n" : "") + '<p data-inrcy-elementor="' + item.key + '">';
    if (!nextHtml.startsWith(prefix, pos)) return null;
    pos += prefix.length;
    const end = nextHtml.indexOf("</p>", pos);
    if (end < 0) return null;
    const encoded = nextHtml.slice(pos, end);
    const text = encoded.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
    if (escapeText(text) !== encoded || !validLeaf(text)) return null;
    if (text !== item.text) {
      if (!wordPressElementorAiTextSupported(text) || !wordPressElementorAiTextSupported(item.text) || changes.length === 100) return null;
      changes.push({key:item.key,text});
    }
    pos = end + 4;
  }
  return pos === nextHtml.length ? changes : null;
}
