import "server-only";
import { parseFragment, type DefaultTreeAdapterTypes as Tree } from "parse5";
import type { WordPressContentDocument, WordPressContentPatch } from "./wordpressContent";
import { serializeElementorItems } from "./wordpressElementor";
import { ambiguousSeoLinkLabels, foldSeoText, isGenericSeoLink, isPlaceholderSeoHeading, seoHeadingSignature, seoParagraphSignature, seoTopicAlignment, seoWords } from "./seoPageQuality";
import { wordPressElementorAiSnapshot, wordPressElementorAiTextSupported } from "./wordpressElementorAiCapabilities";
import { gutenbergTextRanges } from "./wordpressGutenbergText";
import type { WordPressPreviewElement, WordPressPublicSeoSnapshot } from "./wordpressPreviewDocument";
import { normalizedText } from "./wordpressPreviewText";

type Body = NonNullable<WordPressPublicSeoSnapshot["content"]>;
type Snapshot = WordPressPublicSeoSnapshot;
type Source = { key: string; text: string; index: number; tag: string; start?: number; end?: number; destination?: string; repeated?: boolean; introOnly?: boolean; styled?: boolean; offTopic?: boolean };

export const contentInstructions = {
  SEO_HEADING_RELEVANCE: "Corrige le métier erroné dans chaque intertitre de headingTopics. Utilise le métier confirmé par topic, retire tous les termes unsupported et conserve les lieux et les faits. Chaque groupe de clés forme un titre dans cet ordre. Réécris séparément les seuls fragments utiles, sans les fusionner ni les vider. Ne change jamais un paragraphe pour justifier un titre erroné.",
  SEO_TOPIC_ALIGNMENT: "Lis les compteurs title et H1 dans evidence. Précise le sujet dans le premier paragraphe pertinent. Pour chaque intitulé en défaut, reprends naturellement au moins un tiers de ses termes significatifs dans les paragraphes. Ne répète pas la même expression. Ignore les intitulés contraires aux faits.",
  SEO_DESCRIPTION_ALIGNMENT: "Reformule les passages qui répondent au résumé public avec des termes communs précis. Si la description est inexacte, choisis unchanged.",
  SEO_TEXT_REPETITION: "Repère les termes répétés dans repeatedTerms. Allège leurs répétitions dans tous les paragraphes concernés. Conserve leur première mention utile et les noms exacts. Utilise des reprises naturelles, sans multiplier les synonymes artificiels.",
  SEO_PARAGRAPH_DUPLICATION: "Donne une fonction distincte à chaque paragraphe répété en t’appuyant sur sa section et les faits disponibles. Évite les simples variations de ponctuation, de ville ou de vocabulaire. Si aucune distinction n’est étayée, laisse ces textes intacts.",
  SEO_WORD_COUNT: "Si le texte est trop court, précise les prestations et les étapes déjà attestées. Vise au moins 120 mots utiles au total, sans inventer ni ajouter de remplissage.",
  SEO_HEADING_ORDER: "Remplace chaque titre factice et distingue les intertitres redondants. Nomme précisément ce que le lecteur trouvera dans la section, selon le paragraphe indiqué dans sections. Garde les niveaux de titres.",
  SEO_LINK_TEXT: "Précise chaque libellé générique ou ambigu selon sa destination attestée. Donne des libellés distincts aux destinations différentes, sans inventer leur contenu. Ne modifie jamais l’adresse.",
};
export type ContentFinding = keyof typeof contentInstructions;
export function optimizationScope(instruction: string): ContentFinding | "all" | null {
  if (/^\[SEO:all\](?:\s|$)/u.test(instruction)) return "all";
  const code = /^\[SEO:content\] (SEO_[A-Z_]+)\b/u.exec(instruction)?.[1];
  return code && Object.hasOwn(contentInstructions, code) ? code as ContentFinding : null;
}

/** Give the writer concrete, correctly spelled examples without sending any
 * protected body text. The audit itself decides which terms actually count. */
export function seoAlignmentHints(labels: { title: string; h1: string[]; description: string }, body: Body, lang?: string | null) {
  if (!body.paragraphs.length) return [];
  const prose = body.paragraphs.join(" ");
  const vocabulary = new Set(seoWords(prose, lang));
  let segmenter: Intl.Segmenter;
  try { segmenter = new Intl.Segmenter(lang || undefined, { granularity: "word" }); }
  catch { segmenter = new Intl.Segmenter(undefined, { granularity: "word" }); }
  return Object.entries({ ...labels, h1: labels.h1.join(" ") }).flatMap(([field, label]) => {
    const measure = seoTopicAlignment(label, prose, lang);
    if (measure.status !== "warning") return [];
    const missing: string[] = [];
    for (const { segment, isWordLike } of segmenter.segment(label)) {
      if (!isWordLike || segment.length > 60 || /\p{N}/u.test(segment)) continue;
      const word = foldSeoText(segment);
      if (vocabulary.has(word)) continue;
      // Include possible French singular/plural forms in a small probe.
      // Reusing the scorer keeps its stop words and inflection rules intact.
      const stem = word.replace(/[sx]$/u, "");
      const nearby = [stem, stem + "s", stem + "x"].filter(term => vocabulary.has(term)).join(" ");
      const term = seoTopicAlignment(segment, nearby, lang);
      if (term.terms && !term.matched && !missing.includes(segment)) missing.push(segment);
      if (missing.length === 8) break;
    }
    return missing.length ? [{ field, ...measure, missing }] : [];
  });
}

export function isLegalNotice(document: WordPressContentDocument, title: string, h1: string[]) {
  const label = foldSeoText([document.slug, document.title.rendered, title, ...h1].join(" ")).replace(/[-_]/gu, " ");
  return /\b(?:mentions? legales?|legal notices?|legal information|impressum|aviso legal|note legali|avvertenze legali|juridische informatie|yasal uyarı|yasal bilgiler)\b|法律声明|法律聲明|ข้อกฎหมาย/iu.test(label);
}

// WordPress may retain a decorative emoji (e.g. 🔹) before a heading.
// Ignore decoration for label matching only, never for the score.
const noticeLabel = (label: string) => foldSeoText(label)
  .replace(/^[\p{Extended_Pictographic}\uFE0F•\s]+/u, "").replace(/^\d{1,2}\s*[.)–-]\s*/u, "").replace(/\s*:$/u, "");
const noticeSections = new Map([
  ["editeur du site", "l’éditeur du site"], ["editeur", "l’éditeur du site"],
  ["siege social", "le siège social"], ["contact", "les moyens de contact"],
  ["hebergement", "l’hébergement du site"], ["hebergeur", "l’hébergement du site"],
  ["directeur de la publication", "la direction de la publication"],
  ["protection des donnees personnelles", "la protection des données personnelles"],
  ["donnees personnelles", "les données personnelles"],
]);

// Only known, visible French section labels are evidence. Do not copy any
// clause, contact detail or arbitrary heading into the proposed introduction.
export function legalNoticeIntroduction(page: Snapshot | undefined) {
  const body = page?.content;
  if (!page || page.status !== 200 || !body || body.truncated || (page.lang && !/^fr(?:-|$)/iu.test(page.lang))) return null;
  const h1 = page.headings.filter(entry => entry.level === 1);
  if (h1.length !== 1 || noticeLabel(h1[0].text) !== "mentions legales" ||
      body.paragraphs.some(text => foldSeoText(text).includes("mentions legales"))) return null;
  const seen = new Map<string, number>();
  const record = (label: string, index: number) => {
    const name = noticeSections.get(noticeLabel(label));
    if (name && index >= 0 && !seen.has(name)) seen.set(name, index);
  };
  // Match headings outside the prose. An unrelated footer heading named
  // "Contact" must not count simply because the word occurs in a sentence.
  const mainText = foldSeoText(body.text);
  let headingsOnly = "", cursor = 0;
  for (const paragraph of body.paragraphs) {
    const text = foldSeoText(paragraph);
    const offset = mainText.indexOf(text, cursor);
    if (offset < 0) return null;
    record(text.split(":", 1)[0], offset);
    headingsOnly += mainText.slice(cursor, offset) + " ".repeat(text.length);
    cursor = offset + text.length;
  }
  headingsOnly += mainText.slice(cursor);
  for (const {level, text} of page.headings) if (level > 1) record(text, headingsOnly.indexOf(foldSeoText(text)));
  if (seen.size < 2) return null;
  const items = [...seen].sort((a,b) => a[1] - b[1]).slice(0, 3).map(([name]) => name);
  return "Ces mentions légales regroupent les informations sur " + new Intl.ListFormat("fr").format(items) + ".";
}

function introCandidate(source: Source) {
  return source.tag === "P" && !source.styled && Buffer.byteLength(source.text) <= 7400 &&
    (!source.key.includes(":") || /:(?:editor|paragraph):\d+$/u.test(source.key)) &&
    !noticeSections.has(noticeLabel(source.text)) && source.text.trim().length >= 10;
}

/** Only a leading plain text leaf bound to the exact Elementor owner and
 * widget by bindPreviewText can receive the introduction. A heading, a link,
 * bold text or a partial match alone is insufficient. */
export function legalIntroSource(sources: Source[], body: Body, preview?: { html: string; elements: WordPressPreviewElement[] } | null) {
  // An introduction belongs at the opening. Tolerate a short leading
  // caption or address but never append it in a later legal section.
  const paragraphs = sources.filter(source => introCandidate(source) &&
    (source.index === 0 || source.index === 1 && body.paragraphs[0].length <= 120))
    .sort((a,b) => a.index - b.index);
  const whole = paragraphs.find(source => !source.introOnly);
  if (!paragraphs.length || !preview?.html || !paragraphs[0].key.includes(":")) return whole;
  if (!preview.elements?.length) return undefined;
  const byId = new Map(preview.elements.map(element => [element.id, element]));
  const firstText = new Map<string, string>();
  const visit = (node: Tree.Node, depth: number) => {
    if (depth > 128 || !("childNodes" in node)) return;
    if ("tagName" in node && node.tagName === "p") {
      let id = node.attrs.find(attr => attr.name === "data-inrcy-wp-id")?.value;
      if (!id) {
        const first = node.childNodes.find(child => !("value" in child) || child.value.trim());
        if (!first || !("tagName" in first) || first.tagName !== "span" || first.attrs.length !== 1) return;
        id = first.attrs.find(attr => attr.name === "data-inrcy-wp-id")?.value;
      }
      const key = id && byId.get(id)?.elementorKey;
      if (!key) return;
      let text = "";
      const collect = (child: Tree.Node, level: number) => {
        if (level > 128) return;
        if ("value" in child) text += child.value;
        else if ("childNodes" in child) {
          if ("tagName" in child && child.tagName === "br") text += " ";
          child.childNodes.forEach(item => collect(item,level + 1));
        }
      };
      collect(node, depth);
      firstText.set(key, normalizedText(text));
    } else node.childNodes.forEach(child => visit(child, depth + 1));
  };
  visit(parseFragment(preview.html), 0);
  return paragraphs.find(source => firstText.get(source.key) === normalizedText(body.paragraphs[source.index]));
}

// A visual style can wrap an entire heading or paragraph. Only inherit the
// outer tag through a chain of plain inline styles with a single text leaf.
// The caller still requires the exact source offsets in the authorized ranges.
function styledTextOwners(raw: string) {
  const owners = new Map<number, string>();
  const visit = (node: Tree.Node, depth: number) => {
    if (depth > 128 || !("childNodes" in node)) return;
    if ("tagName" in node && /^(?:p|a|h[23])$/u.test(node.tagName)) {
      let owner = node;
      for (let level = 0; level < 12; level++) {
        const nodes = owner.childNodes.filter(child => !("value" in child) || child.value.trim());
        if (nodes.length !== 1) break;
        const child = nodes[0];
        if ("value" in child && child.sourceCodeLocation && level > 0) {
          const { startOffset, endOffset } = child.sourceCodeLocation;
          const offset = raw.slice(startOffset, endOffset).search(/\S/u);
          if (offset >= 0) owners.set(startOffset + offset, node.tagName.toUpperCase());
        }
        if (!("tagName" in child) || !/^(?:span|strong|em|b|i|u|mark|small)$/u.test(child.tagName)) break;
        owner = child;
      }
    }
    node.childNodes.forEach(child => visit(child, depth + 1));
  };
  visit(parseFragment(raw, { sourceCodeLocationInfo: true }), 0);
  return owners;
}

/** Match complete visible elements to authorized source leaves. A template or
 * protected block never becomes editable merely because its text is visible. */
export function wordPressSeoSources(document: WordPressContentDocument, body: Body, headings: Snapshot["headings"], links: Snapshot["links"],
  headingRelevance: readonly {index: number}[] = []): Source[] {
  const { raw, rawTruncated, editableRanges } = document.content;
  if (!raw || rawTruncated || body.truncated || !document.editableFields.includes("content")) return [];
  const positions = new Map<string, number[]>();
  const flagged = new Set(headingRelevance.map(issue => issue.index));
  const record = (tag: string, value: string, index: number) => {
    const text = tag + ":" + normalizedText(value);
    if (!positions.has(text)) positions.set(text, []);
    positions.get(text)!.push(index);
  };
  const occurrences = new Map<string, number>();
  const count = (id: string) => occurrences.set(id, (occurrences.get(id) ?? 0) + 1);
  body.paragraphs.forEach((text, index) => {
    record("P", text, index);
    const label = seoParagraphSignature(text);
    if (label.length >= 60) count("P:" + label);
  });
  for (const {level,text} of headings) if (level === 2 || level === 3) count("H" + level + ":" + seoHeadingSignature(text));
  headings.forEach(({level,text}, index) => {
    if (level !== 2 && level !== 3) return;
    const tag = "H" + level;
    if (flagged.has(index) || isPlaceholderSeoHeading(text) || (occurrences.get(tag + ":" + seoHeadingSignature(text)) ?? 0) > 1) record(tag, text, index);
  });
  const ambiguous = ambiguousSeoLinkLabels(links, document.url ?? document.siteUrl);
  links.forEach(({text}, index) => {
    if (text.trim() && (isGenericSeoLink(text) || ambiguous.has(index))) record("A", text, index);
  });
  const sources: Source[] = [];
  const add = (tag: string, key: string, text: string, start?: number, end?: number, styled = false) => {
    const matches = positions.get(tag + ":" + normalizedText(text));
    if (!matches?.length || !wordPressElementorAiTextSupported(text) || Buffer.byteLength(text) > 8000) return;
    let destination: string | undefined;
    if (tag === "A") {
      const link = document.content.blockMap?.links.find(item => item.start < start! && item.end > end!);
      if (!link) return;
      try {
        const url = new URL(link.href, document.url ?? document.siteUrl);
        const slot = matches.findIndex(index => new URL(links[index].href, document.url ?? document.siteUrl).href === url.href);
        if (slot < 0 || !["https:","http:"].includes(url.protocol) || url.username || url.password) return;
        // Never send a query string, private path or contact address to the provider.
        destination = url.origin === new URL(document.siteUrl).origin ? url.pathname.slice(0,120) : url.hostname;
        sources.push({ tag, key, text, index: matches.splice(slot, 1)[0], start, end, destination });
      } catch { /* Invalid destinations require a manual link repair. */ }
      return;
    }
    const index = matches.shift()!;
    const repeated = tag === "P" && (occurrences.get("P:" + seoParagraphSignature(body.paragraphs[index])) ?? 0) > 1;
    const offTopic = (tag === "H2" || tag === "H3") && flagged.has(index);
    sources.push({ tag, key, text, index, start, end, repeated, styled, offTopic });
  };
  if (document.editor.kind === "elementor") {
    const items = wordPressElementorAiSnapshot(document)?.items ?? [];
    // One heading can contain several styled text nodes. Only an exact,
    // uniquely owned field may represent it. Never authorize a substring or
    // merge nodes across widgets. Keep each real key for review and writeback.
    const reserved = new Set<string>();
    if (flagged.size) {
      const groups = new Map<string, typeof items>();
      for (const item of items) {
        const owner = item.key.slice(0, item.key.lastIndexOf(":"));
        if (!groups.has(owner)) groups.set(owner, []);
        groups.get(owner)!.push(item);
      }
      const owners = new Map<string, (typeof items)[]>();
      for (const group of groups.values()) {
        const label = normalizedText(group.map(item => item.text).join(" "));
        if (!owners.has(label)) owners.set(label, []);
        owners.get(label)!.push(group);
      }
      for (const index of flagged) {
        const heading = headings[index];
        if (heading?.level !== 2 && heading?.level !== 3) continue;
        const tag = "H" + heading.level, label = normalizedText(heading.text);
        positions.delete(tag + ":" + label);
        const matches = owners.get(label);
        if (matches?.length !== 1 || headings.filter(item => normalizedText(item.text) === label).length !== 1) continue;
        const group = matches[0];
        if (group.length > 8 || !/:(?:title|title_text|heading):0$/u.test(group[0].key)
          || group.some((item, i) => !item.key.endsWith(":" + i) || !wordPressElementorAiTextSupported(item.text))) continue;
        for (const {key, text} of group) {
          reserved.add(key);
          sources.push({ tag, index, key, text, offTopic: true });
        }
      }
    }
    for (const { key, text } of items) {
      if (reserved.has(key)) continue;
      const tags = ["P","H1","H2","H3","H4","H5","H6"].filter(tag => positions.get(tag + ":" + normalizedText(text))?.length);
      if (tags.length === 1) add(tags[0], key, text);
    }
    if (headings.some(entry => entry.level === 1 && noticeLabel(entry.text) === "mentions legales")) {
      // Only a candidate for prefixing, never for rewriting. The optimization
      // must additionally verify the rendered widget and paragraph above.
      const paragraphs = body.paragraphs.map(normalizedText);
      const existing = new Set(sources.map(source => source.key));
      for (const { key, text } of items) {
        if (!/:(?:editor|paragraph):\d+$/u.test(key) || !wordPressElementorAiTextSupported(text)
          || text.length < 10 || Buffer.byteLength(text) > 7400 || existing.has(key)) continue;
        const prefix = normalizedText(text) + " ";
        const index = paragraphs.findIndex(paragraph => paragraph.startsWith(prefix));
        if (index >= 0 && !paragraphs.some((paragraph, i) => i !== index && paragraph.startsWith(prefix))) {
          sources.push({ tag: "P", key, text, index, introOnly: true });
        }
      }
    }
  } else if (document.editor.kind === "gutenberg" || document.editor.kind === "classic") {
    const ranges = editableRanges ?? gutenbergTextRanges(raw);
    const owners = ranges.some(range => /^(?:SPAN|STRONG|EM|B|I|U|MARK|SMALL)$/u.test(range.tag)) ? styledTextOwners(raw) : null;
    for (const { start, end, tag: leaf } of ranges) {
      const tag = owners?.get(start) ?? leaf;
      if (!/^(?:P|A|H[23])$/u.test(tag)) continue;
      const source = raw.slice(start, end);
      if (!source.includes("&")) {
        add(tag, tag.toLowerCase() + start, source, start, end, tag !== leaf);
        continue;
      }
      const nodes = parseFragment(source).childNodes;
      if (nodes.length === 1 && "value" in nodes[0]) add(tag, tag.toLowerCase() + start, nodes[0].value, start, end, tag !== leaf);
    }
  }
  return sources;
}

export function sourceMatchesFinding(source: Source, code: ContentFinding) {
  if (source.offTopic || code === "SEO_HEADING_RELEVANCE") return Boolean(source.offTopic && code === "SEO_HEADING_RELEVANCE");
  if (source.introOnly) return code === "SEO_TOPIC_ALIGNMENT" || code === "SEO_DESCRIPTION_ALIGNMENT";
  if (code === "SEO_LINK_TEXT") return source.tag === "A";
  if (code === "SEO_HEADING_ORDER") return source.tag === "H2" || source.tag === "H3";
  if (code === "SEO_PARAGRAPH_DUPLICATION") return source.repeated;
  return source.tag === "P";
}

/** Reserve room for each kind of concrete repair before filling the remaining
 * budget with general prose. Keep source order so the model sees the same
 * sequence as the editor, even when the most useful heading is near the end. */
export function seoContentTargets(sources: Source[], codes: ContentFinding[], terms: string[], budget: number) {
  const eligible = sources.filter(source => codes.some(code => sourceMatchesFinding(source, code)));
  const affected = new Set(terms.length ? eligible.filter(source =>
    source.tag === "P" && seoWords(source.text).some(word => terms.includes(word))) : []);
  const picked = new Set<Source>();
  const add = (source: Source) => {
    if (picked.has(source)) return true;
    const group = source.offTopic ? eligible.filter(item => item.offTopic && item.index === source.index) : [source];
    const size = group.reduce((sum, item) => sum + item.text.length, 0);
    if (picked.size + group.length > 98 || size > budget) return false;
    for (const item of group) picked.add(item);
    budget -= size;
    return true;
  };
  // Headings and links have no substitute in another paragraph. For a
  // repetition alert, prefer a paragraph containing the actual repeated term.
  for (const code of new Set<ContentFinding>(["SEO_HEADING_RELEVANCE", "SEO_HEADING_ORDER", "SEO_LINK_TEXT", "SEO_PARAGRAPH_DUPLICATION", ...codes])) {
    if (!codes.includes(code)) continue;
    if (code === "SEO_TEXT_REPETITION" && [...affected].some(add)) continue;
    eligible.some(source => sourceMatchesFinding(source, code) && add(source));
  }
  for (const source of eligible) if (source.tag !== "P" || source.repeated || affected.has(source)) add(source);
  eligible.forEach(add);
  return eligible.filter(source => picked.has(source));
}

/** Pair a heading only with an adjacent verified paragraph. Avoid using the
 * next editable widget as evidence if a protected section intervenes. */
export function seoSectionHints(sources: Source[], targets: Source[], body: Body) {
  const text = normalizedText(body.text);
  const hints: { headingKey: string; paragraphKey?: string; sample?: string }[] = [];
  let remaining = 1200;
  for (const heading of targets) {
    if (heading.tag !== "H2" && heading.tag !== "H3") continue;
    const paragraph = sources[sources.indexOf(heading) + 1];
    if (paragraph?.tag !== "P" || paragraph.introOnly || !text.includes(normalizedText(heading.text + " " + paragraph.text))) continue;
    if (targets.includes(paragraph)) hints.push({headingKey: heading.key, paragraphKey: paragraph.key});
    else if (remaining > 0) {
      const sample = paragraph.text.slice(0, Math.min(remaining, 180));
      remaining -= sample.length;
      hints.push({headingKey: heading.key, sample});
    }
    if (hints.length === 16) break;
  }
  return hints;
}

/** Recheck the whole batch first. For small batches try every subset, for
 * larger ones isolate field groups and individual edits under a hard cap. */
export function* seoEditVariants(targets: Source[], edits: Map<string, string>, size: number) {
  yield edits;
  const keys = [...edits.keys()];
  if (keys.length < 2) return;
  const limit = Math.max(2, Math.min(15, Math.floor(180_000 / Math.max(1, size))));
  const tried = new Set<string>();
  const candidates: string[][] = [];
  const add = (group: string[]) => {
    if (!group.length || group.length === keys.length || candidates.length >= limit) return;
    const id = group.join("|");
    if (!tried.has(id)) candidates.push(group);
    tried.add(id);
  };
  const without = (group: string[]) => keys.filter(key => !group.includes(key));
  const groups = new Map<string,string[]>();
  for (const {key,tag} of targets) if (edits.has(key)) {
    if (!groups.has(tag)) groups.set(tag, []);
    groups.get(tag)!.push(key);
  }
  for (const group of groups.values()) { add(without(group)); add(group); }
  for (const key of keys) { add(without([key])); add([key]); }
  if (keys.length === 4) {
    for (let i=0; i<4; i++) for (let j=i+1; j<4; j++) add([keys[i],keys[j]]);
  }
  for (const group of candidates) yield new Map(group.map(key => [key, edits.get(key)!]));
}

/** Project a native field into the public head only when the current rendered
 * value is actually present. Keep the theme's title suffix and plugin fields. */
export function editorialSource(document: WordPressContentDocument, page: Snapshot | undefined, field: "title" | "excerpt"): Source | null {
  const {raw, rawTruncated} = document[field];
  if (!page || !raw || rawTruncated || !document.editableFields.includes(field) || raw.length > 4000
    || document.rankMath || document.nativeSeo?.[field === "title" ? "title" : "description"]
    || document.metadata.seo.source !== "unavailable" || !wordPressElementorAiTextSupported(raw)) return null;
  const original = field === "title" ? page.title : page.description;
  if (!original || !original.startsWith(raw) || original !== raw && (field !== "title" || !/^\s+[|•—–-]\s+/u.test(original.slice(raw.length)))) return null;
  return { key: field, tag: field, text: raw, index: 0 };
}

/** The model supplies text only. Source offsets, markup and Elementor keys
 * always come from the server-verified document, including large mixed pages. */
export function buildSeoPatch(document: WordPressContentDocument, targets: Source[], edits: Map<string, string>) {
  const patch: WordPressContentPatch = {};
  const body = targets.filter(source => {
    const next = edits.get(source.key);
    if (!next || normalizedText(next) === normalizedText(source.text)) return false;
    if (source.tag !== "title" && source.tag !== "excerpt") return true;
    patch[source.tag] = next;
    return false;
  });
  if (body.length) {
    if (document.editor.kind === "elementor" && document.elementor) {
      patch.content = serializeElementorItems(document.elementor.items.map(({ key, text }) => ({ key, text: edits.get(key) ?? text })));
    } else {
      let raw = document.content.raw!;
      for (const {key, start, end} of body.sort((a,b) => b.start! - a.start!)) {
        raw = raw.slice(0, start) + edits.get(key)!.replaceAll("&", "&amp;") + raw.slice(end);
      }
      patch.content = raw;
    }
  }
  return patch;
}

/** Preserve every unedited part of the observed page when checking the candidate.
 * The projection never leaves the server and is not a new public-page score. */
export function projectWordPressSeo(page: Snapshot | undefined, body: Body, targets: Source[], edits: Map<string, string>) {
  const projected = page && { ...page, headings: [...page.headings], links: [...page.links] };
  const replacements = new Map<number,string>();
  for (const target of targets) {
    const next = edits.get(target.key);
    if (!next || target.tag !== "P") continue;
    if (target.introOnly && !next.endsWith(target.text)) return null;
    replacements.set(target.index, target.introOnly ? next.slice(0, -target.text.length) + body.paragraphs[target.index] : next);
  }
  const paragraphs = [...body.paragraphs];
  const text = normalizedText(body.text);
  let cursor = 0, output = "";
  for (const [index, original] of paragraphs.entries()) {
    const value = normalizedText(original);
    const position = text.indexOf(value, cursor);
    if (position === -1) return null;
    const replacement = replacements.get(index);
    output += text.slice(cursor, position) + (replacement ?? value);
    cursor = position + value.length;
    if (replacement && normalizedText(replacement) !== value) {
      paragraphs[index] = replacement;
    }
  }
  let result = output + text.slice(cursor);
  const repaired = new Set<number>();
  for (const {tag,key,index,text:original,offTopic} of targets) {
    const next = edits.get(key);
    if (!projected || !next || next === original || tag === "P") continue;
    if (offTopic) {
      if (repaired.has(index)) continue;
      const parts = targets.filter(source => source.offTopic && source.index === index);
      const old = normalizedText(projected.headings[index].text);
      if (!old || old !== normalizedText(parts.map(part => part.text).join(" "))
        || !result.includes(old) || result.indexOf(old) !== result.lastIndexOf(old)) return null;
      const replacement = parts.map(part => edits.get(part.key) ?? part.text).join(" ");
      projected.headings[index] = { ...projected.headings[index], text: replacement };
      result = result.replace(old, () => normalizedText(replacement));
      repaired.add(index);
    } else if (tag === "title") projected.title = next + projected.title!.slice(original.length);
    else if (tag === "excerpt") projected.description = next;
    else {
      if (tag === "A") projected.links[index] = { ...projected.links[index], text: next };
      else projected.headings[index] = { ...projected.headings[index], text: next };
      result = result.replace(normalizedText(original), () => next);
    }
  }
  return result.length <= 150000 ? { page: projected, content: { ...body, paragraphs, text: result } } : null;
}
