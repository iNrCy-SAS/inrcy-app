import type { WordPressContentDocument } from "./wordpressContent";

export type WordPressElementorAiItem = { key: string; text: string };
export type WordPressElementorAiSnapshot = { revision: string; items: WordPressElementorAiItem[] };
type ElementorDocument = WordPressContentDocument & { elementor?: WordPressElementorAiSnapshot };

export function wordPressElementorAiTextSupported(text: string) {
  return Boolean(text.trim()) && !/[<>\[\]]|\{\{|\}\}|https?:\/\/|&(?:#\d+|#x[\da-f]+|[a-z]+);/iu.test(text);
}

/** Browser-safe capability check. The server independently verifies the canonical
 * projection, remote revision, permissions and exact allowed leaf changes. */
export function wordPressElementorAiSnapshot(document: WordPressContentDocument): WordPressElementorAiSnapshot | null {
  const snapshot = (document as ElementorDocument).elementor;
  if (document.editor.kind !== "elementor" || !document.editableFields.includes("content") || document.content.raw === null
    || document.content.rawTruncated || new TextEncoder().encode(document.content.raw).length > 240 * 1024
    || !snapshot || typeof snapshot.revision !== "string" || !snapshot.revision.trim() || snapshot.revision.length > 256
    || !Array.isArray(snapshot.items) || !snapshot.items.length || snapshot.items.length > 1000) return null;
  const seen = new Set<string>();
  for (const item of snapshot.items) {
    if (!item || typeof item.key !== "string" || item.key.length > 128 || !/^[a-zA-Z0-9_-]+:[a-zA-Z0-9_-]+:[0-9]+$/u.test(item.key)
      || seen.has(item.key) || typeof item.text !== "string" || !item.text || item.text.trim() !== item.text || new TextEncoder().encode(item.text).length > 8000
      || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(item.text)) return null;
    seen.add(item.key);
  }
  return snapshot;
}
