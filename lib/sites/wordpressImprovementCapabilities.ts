import type { WordPressContentDocument } from "./wordpressContent";
import { wordPressElementorAiSnapshot } from "./wordpressElementorAiCapabilities";

export function wordPressImprovementFields(document: WordPressContentDocument) {
  return document.editableFields.filter(field => field === "title"
    || (field === "excerpt" && (document.excerpt.raw?.length ?? Infinity) <= 4000)
    || (field === "content" && !document.content.editableRanges && (document.editor.kind === "elementor"
      ? Boolean(wordPressElementorAiSnapshot(document)) : (document.content.raw?.length ?? Infinity) <= 12000)));
}
