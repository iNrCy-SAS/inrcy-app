import {wordPressElementorAiTextSupported} from "@/lib/sites/wordpressElementorAiCapabilities";
import {normalizedText} from "@/lib/sites/wordpressPreviewText";
import type { SiteWordPressDocument, SiteWordPressPatch } from "@/lib/sites/workspaceContracts";

export type TextPart = { field: keyof SiteWordPressPatch; start: number; end: number; text: string; tag: string; elementorKey?: string; widgetType?: string; row?: number };
export {normalizedText};
const VOID_TAGS = new Set(["AREA","BASE","BR","COL","EMBED","HR","IMG","INPUT","LINK","META","PARAM","SOURCE","TRACK","WBR"]);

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
      const entries = new Map((doc.elementor?.items ?? []).map(item => [item.key, item]));
      const paragraph = /<p data-inrcy-elementor="([a-zA-Z0-9_-]+:[a-zA-Z0-9_-]+:[0-9]+)">([^<]*)<\/p>/gu;
      for (const match of raw.matchAll(paragraph)) {
        const key = match[1]; if (key.length > 128 || !entries.has(key)) continue;
        decoder.innerHTML = match[2];
        const item = entries.get(key);
        if (!item || decoder.value !== item.text || !wordPressElementorAiTextSupported(decoder.value)) continue;
        const start = match.index! + match[0].indexOf(">") + 1;
        parts.push({ field, start, end: start + match[2].length, text: decoder.value, tag: "Elementor", elementorKey: key, widgetType: item.widgetType, row: item.row });
      }
      continue;
    }
    if (!raw.trim() && field !== "content") {
      parts.push({field, start:0, end:raw.length, text:"", tag:""});
      continue;
    }
    const append = (start:number,end:number,tag:string) => {
      const segment = raw.slice(start,end);
      if (!segment || /[<\[\]]|https?:\/\//iu.test(segment)) return;
      // Input is one text token, never markup. The browser decodes HTML
      // entities just once, like parse5 for the rendered page.
      decoder.innerHTML = segment;
      const text = decoder.value.trim();
      if (text) parts.push({field,start,end,text,tag});
    };
    // A server-verified subset is authoritative for mixed Gutenberg documents.
    // In particular, an empty list must never fall back to scanning the page.
    const ranges = field === "content" ? doc.content.editableRanges : undefined;
    if (ranges !== undefined) {
      let previous = 0;
      for (const {start,end,tag} of ranges) {
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < previous || end <= start || end > raw.length) break;
        append(start,end,tag);
        previous = end;
      }
      continue;
    }
    let pos = 0;
    const tags:string[] = [];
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
        const token = raw.slice(start,pos);
        const tag = /^<(\/?)([a-z0-9:-]+)/iu.exec(token);
        if (tag) {
          const name = tag[2].toUpperCase();
          if (tag[1]) {
            const opening = tags.lastIndexOf(name);
            if (opening >= 0) tags.length = opening;
          } else if (!VOID_TAGS.has(name) && !token.endsWith("/>")) tags.push(name);
        }
      } else {
        const end = raw.indexOf("<",pos);
        const segment = raw.slice(pos,end < 0 ? raw.length : end);
        const value = segment.trim();
        if (value) {
          const start = pos + segment.indexOf(value);
          append(start,start + value.length,tags.at(-1) ?? "");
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
    let value = draft[i].replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
    if (!parts[i].elementorKey) {
      // Retain encoded separators between inline runs even when the editor
      // supplied only the visible label.
      const raw = source.slice(start,end);
      const left = /^(?:&(?:nbsp|#160|#x0*a0);)+/iu.exec(raw)?.[0] ?? "";
      const right = /(?:&(?:nbsp|#160|#x0*a0);)+$/iu.exec(raw)?.[0] ?? "";
      value = left + value + right;
    }
    patch[field] = source.slice(0,start) + value + source.slice(end);
  }
  if (doc.editor.kind === "elementor" && patch.content !== undefined && (patch.title !== undefined || patch.excerpt !== undefined)) return {};
  return patch;
}

type PreviewTarget = {id:string; text:string; field?:"title"|"content"; elementorKey?:string; sourceStart?:number};
export function previewMatches(parts: TextPart[], elements: PreviewTarget[]) {
  const candidates = new Map<string,number | null>();
  const add = (key:string,index:number) => candidates.set(key,candidates.has(key) ? null : index);
  parts.forEach((part,index)=>{
    const text = normalizedText(part.text);
    if (!text) return;
    if (part.elementorKey) add("widget:"+part.elementorKey,index);
    else {
      add(part.field+":"+text,index);
      if (part.field==="content") add("source:"+part.start,index);
      add("*:"+text,index); // Older previews have no field discriminator.
    }
  });
  const unique = new Map<number,string | null>(), ids = new Set<string>(), repeated = new Set<string>();
  for (const element of elements) {
    if (ids.has(element.id)) repeated.add(element.id);
    ids.add(element.id);
    const text = normalizedText(element.text);
    const index = candidates.get(element.elementorKey ? "widget:"+element.elementorKey
      : element.field==="content" && element.sourceStart!==undefined ? "source:"+element.sourceStart
      : (element.field ?? "*")+":"+text);
    if (index == null || !text || normalizedText(parts[index].text) !== text) continue;
    unique.set(index,unique.has(index) ? null : element.id);
  }
  const result = new Map<string,number>();
  for (const [index,id] of unique) if (id && !repeated.has(id)) result.set(id,index);
  return result;
}
