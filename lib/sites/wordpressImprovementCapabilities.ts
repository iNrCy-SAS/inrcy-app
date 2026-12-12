import type { WordPressContentDocument } from "./wordpressContent";

export function wordPressImprovementFields(document: WordPressContentDocument) {
  return document.editableFields.filter(field => field === "title"
    || (field === "excerpt" && (document.excerpt.raw?.length ?? Infinity) <= 4000)
    || (field === "content" && (document.content.raw?.length ?? Infinity) <= 12000));
}
