export type TextWordSegment = { segment: string; index: number; isWordLike?: boolean };
export type TextSentenceSegment = { segment: string; index: number };

/** Use the browser's locale dictionary where available. Older browsers retain
 * a Unicode-aware opening excerpt; this fallback is not an authoritative audit. */
export function textWordSegments(text: string, locale?: string): Iterable<TextWordSegment> {
  if (typeof Intl.Segmenter === "function") {
    return new Intl.Segmenter(locale, { granularity: "word" }).segment(text);
  }
  return fallbackWords(text);
}

function* fallbackWords(text: string): Iterable<TextWordSegment> {
  for (const match of text.matchAll(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:['’][\p{L}\p{M}\p{N}]+)*/gu)) {
    yield { segment: match[0], index: match.index, isWordLike: true };
  }
}

/** Sentence boundaries for a short public presentation, without changing Intl
 * globally. Decimal points and punctuation inside a word are kept intact. */
export function textSentenceSegments(text: string, locale?: string): Iterable<TextSentenceSegment> {
  if (typeof Intl.Segmenter === "function") {
    return new Intl.Segmenter(locale, { granularity: "sentence" }).segment(text);
  }
  return fallbackSentences(text);
}

function* fallbackSentences(text: string): Iterable<TextSentenceSegment> {
  let start = 0;
  for (const match of text.matchAll(/[.!?]+(?:[)\]"'»”’]|[ \t]+[»”’])*(?=\s|$)|[。！？]+(?:[)\]"'»”’]|[ \t]+[»”’])*/gu)) {
    const end = match.index + match[0].length;
    yield { segment: text.slice(start, end), index: start };
    start = end;
  }
  if (start < text.length) yield { segment: text.slice(start), index: start };
}
