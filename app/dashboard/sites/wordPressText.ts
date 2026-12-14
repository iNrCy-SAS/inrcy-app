import {wordPressElementorAiTextSupported} from "@/lib/sites/wordpressElementorAiCapabilities";
import type { SiteWordPressDocument, SiteWordPressPatch } from "@/lib/sites/workspaceContracts";

export type TextPart = { field: keyof SiteWordPressPatch; start: number; end: number; text: string; tag: string; elementorKey?: string };
export const normalizedText = (text: string) => text.replace(/[‘’]/gu, "'").replace(/[“”]/gu, '"').replace(/…/gu, "...").replace(/\s+/gu, " ").trim();

// Retain source offsets rather than reserializing the DOM. Gutenberg compares
// comments, attributes and spacing with its saved block representation.
export function editableTextParts(doc: SiteWordPressDocument): TextPart[] {
  const parts: TextPart[] = [];
  if (typeof document === "undefined") return parts;
  const decoder = document.createElement("textarea");
  for (const field of ["title", "excerpt", "content"] as const) {
    const raw = doc[field].raw;
    if (!doc.editableFields.includes(field) || raw === null || doc[field].rawTruncated) continue;
    if (field === "content" && doc.editor.kind === "elementor") {
      const entries = new Map((doc.elementor?.items ?? []).map(item => [item.key, item.text]));
      const paragraph = /<p data-inrcy-elementor="([a-zA-Z0-9_-]+:[a-zA-Z0-9_-]+:[0-9]+)">([^<]*)<\/p>/gu;
      for (const match of raw.matchAll(paragraph)) {
        const key = match[1]; if (key.length > 128 || !entries.has(key)) continue;
        decoder.innerHTML = match[2];
        if (decoder.value !== entries.get(key) || !wordPressElementorAiTextSupported(decoder.value)) continue;
        const start = match.index! + match[0].indexOf(">") + 1;
        parts.push({ field, start, end: start + match[2].length, text: decoder.value, tag: "Elementor", elementorKey: key });
      }
      continue;
    }
    if (!raw.trim() && field !== "content") {
      parts.push({field, start:0, end:raw.length, text:"", tag:""});
      continue;
    }
    let pos = 0, tag = "";
    while (pos < raw.length) {
      if (raw.startsWith("<!--", pos)) {
        const end = raw.indexOf("-->", pos + 4);
        if (end < 0) break;
        pos = end + 3;
      } else if (raw[pos] === "<") {
        const start = pos++;
        let quote = "";
        while (pos < raw.length) {
          const c = raw[pos++];
          if (quote) { if (c === quote) quote = ""; }
          else if (c === "'" || c === '"') quote = c;
          else if (c === ">") break;
        }
        tag = /^<([a-z0-9]+)/iu.exec(raw.slice(start,pos))?.[1]?.toUpperCase() ?? "";
      } else {
        const end = raw.indexOf("<",pos);
        const segment = raw.slice(pos,end < 0 ? raw.length : end);
        const value = segment.trim();
        if (value && !/[\[\]]|https?:\/\//iu.test(value)) {
          // Segments cannot contain a literal '<'. Decode character references only.
          decoder.innerHTML = value;
          const start = pos + segment.indexOf(value);
          parts.push({ field, start, end:start + value.length, text:decoder.value, tag });
        }
        pos += segment.length;
      }
    }
  }
  return parts;
}

export function textPatch(doc: SiteWordPressDocument, parts: TextPart[], draft: Record<number,string>) {
  const patch: SiteWordPressPatch = {};
  for (let i=parts.length-1;i>=0;i--) {
    const {field,start,end,text} = parts[i];
    if (draft[i] === undefined || draft[i] === text) continue;
    const source = patch[field] ?? doc[field].raw;
    if (source == null) continue;
    const value = draft[i].replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
    patch[field] = source.slice(0,start) + value + source.slice(end);
  }
  if (doc.editor.kind === "elementor" && patch.content !== undefined && (patch.title !== undefined || patch.excerpt !== undefined)) return {};
  return patch;
}

export function previewMatches(parts: TextPart[], elements: {id:string; text:string; elementorKey?: string}[]) {
  const candidates = new Map<string,number | null>();
  parts.forEach((part,index)=>{
    const key = normalizedText(part.text);
    if (key) candidates.set(key,candidates.has(key) ? null : index);
  });
  const result = new Map<string,number>();
  const visible = new Set<string>();
  for (const element of elements) {
    const key = normalizedText(element.text);
    if (visible.has(key)) candidates.set(key, null);
    visible.add(key);
  }
  for (const element of elements) {
    if (element.elementorKey) {
      const index = parts.findIndex(part => part.elementorKey === element.elementorKey && normalizedText(part.text) === normalizedText(element.text));
      if (index >= 0) result.set(element.id, index);
      continue;
    }
    const index = candidates.get(normalizedText(element.text));
    if (index != null) result.set(element.id,index);
  }
  return result;
}
