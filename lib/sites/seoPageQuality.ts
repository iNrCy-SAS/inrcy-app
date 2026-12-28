import { textWordSegments } from "../textSegmentation";

export type SeoQualityLevel = "good" | "warning" | "poor" | "blocked" | "unknown";
export type SeoQualityStatus = "pass" | "warning" | "fail" | "unknown";
export type SeoQualityCategory = "technical" | "content" | "information";
export type SeoQualitySignal = { status: SeoQualityStatus; category: SeoQualityCategory; weight: number; blocking?: boolean };
export const SEO_PAGE_QUALITY_VERSION = 2 as const;
export type SeoPageQuality = {
  version: typeof SEO_PAGE_QUALITY_VERSION;
  level: SeoQualityLevel; score: number | null; technicalScore: number | null; contentScore: number | null;
  blockers: number; known: number; total: number;
};

/** Keep the explanation and the grade on the same rounding path. */
export function seoScoreBreakdown<T extends SeoQualitySignal>(signals: readonly T[], technical: number | null, content: number | null) {
  const known = signals.filter(signal => signal.category !== "information" && signal.weight > 0 && signal.status !== "unknown");
  const initial = technical === null ? content : content === null ? technical : Math.round((technical + content) / 2);
  const major = known.filter(signal => signal.category === "content" && signal.status === "fail" && signal.weight >= 10);
  const technicalErrors = known.filter(signal => signal.category === "technical" && signal.status === "fail");
  const warnings = known.filter(signal => signal.status === "warning" && signal.weight >= 8);
  const steps: { causes: T[]; score: number }[] = [];
  let score = initial;
  for (const [causes, factor] of [[major, Math.pow(0.65, Math.min(2, major.length))], [technicalErrors, 0.8], [warnings, 0.85]] as const) {
    if (causes.length && score !== null) {
      score = Math.round(score * factor);
      steps.push({ causes, score });
    }
  }
  return { initial, steps, score, majorContentFailure: major.length > 0 };
}

/** Local, explainable checks. Scores do not measure ranking or replace a human content review. */
export function assessSeoPageQuality(signals: readonly SeoQualitySignal[]): SeoPageQuality {
  const measured = signals.filter(signal => signal.category !== "information" && signal.weight > 0);
  const known = measured.filter(signal => signal.status !== "unknown");
  const scoreOf = (items: SeoQualitySignal[]) => {
    const weight = items.reduce((sum, item) => sum + item.weight, 0);
    return weight ? Math.round(items.reduce((sum, item) => sum + item.weight * (item.status === "pass" ? 1 : item.status === "warning" ? 0.5 : 0), 0) / weight * 100) : null;
  };
  const technicalScore = scoreOf(known.filter(signal => signal.category === "technical"));
  const contentScore = scoreOf(known.filter(signal => signal.category === "content"));
  const { score, majorContentFailure } = seoScoreBreakdown(known, technicalScore, contentScore);
  const enough = measured.length > 0 && known.length / measured.length >= 0.75 && technicalScore !== null && contentScore !== null;
  const level: SeoQualityLevel = !enough || score === null ? "unknown"
    : score >= 85 && technicalScore! >= 80 && contentScore! >= 75 ? "good" : score >= 65 && !majorContentFailure ? "warning" : "poor";
  // Compatibility field only. Indexing and publication eligibility are separate
  // observations and cannot veto, boost or scale the page-quality score.
  return { version: SEO_PAGE_QUALITY_VERSION, level, score, technicalScore, contentScore, blockers: 0, known: known.length, total: measured.length };
}

const stopWords = new Set(("avec dans pour nous vous notre votre cette cet ces les des une aux sur par qui que quoi est sont avoir etre être sans comme plus tout tous accueil bienvenue contact home about services service the and for with from this that these those your our have has are was were can will more all into not und die der das ein eine von mit für fur auf les del los las una con por para como que un y il la le gli dello della per che dei uma dos das com het een van voor onze deze dit niet een ook ile bir ve için icin gibi est ce se ses son sa au du ou ici afin chez vos leurs leur about website page" ).split(/\s+/u));
export const foldSeoText = (value: string) => value.normalize("NFKD").replace(/\p{M}/gu, "").toLocaleLowerCase().replace(/\s+/gu, " ").trim();
export function seoWords(value: string, language?: string | null): string[] {
  const text = value.slice(0, 150_000);
  let words: ReturnType<typeof textWordSegments>;
  try { words = textWordSegments(text, language || undefined); }
  catch { words = textWordSegments(text); }
  return [...words].filter(part => part.isWordLike).map(part => foldSeoText(part.segment));
}
const usefulWords = (value: string, language?: string | null) => seoWords(value, language).filter(word => !stopWords.has(word) && (word.length >= 3 || /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/u.test(word)));

/** Exact generic calls to action only. A descriptive label such as
 * "Lire la suite du guide des aides" still identifies its destination. */
export function isGenericSeoLink(text: string) {
  const label = foldSeoText(text).replace(/[\p{P}\p{S}\s]+$/gu, "");
  return /^(?:cliquez ici|cliquer ici|ici|lire la suite|en savoir plus|voir plus|click here|read more|learn more|more|hier klicken|mehr erfahren|weiterlesen|haz clic aqui|leer mas|saber mas|clicca qui|leggi di piu|scopri di piu|clique aqui|saiba mais|lees meer|klik hier|buraya tıklayın|devamını oku|คลิกที่นี่|อ่านเพิ่มเติม|点击这里|了解更多)$/u.test(label);
}

// Keep dates, quantities and internal punctuation. A new full stop or a
// typographic apostrophe alone should not turn a duplicate into new copy.
export const seoParagraphSignature = (value: string) =>
  foldSeoText(value).replace(/[’‘]/gu, "'").replace(/[.!?…。！？]+$/gu, "").trim();
export const seoHeadingSignature = (value: string) => seoParagraphSignature(value).replace(/[:：]+$/gu, "").trim();
export function isPlaceholderSeoHeading(value: string) {
  return /^(?:lorem ipsum(?: dolor sit amet)?|untitled|sans titre|titre de section|votre titre ici|ajoutez votre titre ici|add your heading text here|your heading here|heading text|anade aqui tu texto de cabecera|hier steht deine uberschrift|aggiungi qui il testo dell'intestazione|adicione o texto do seu titulo aqui|在此输入标题)$/u.test(seoHeadingSignature(value));
}

/** Multiple copies of a menu item or fragment link are normal. Require three
 * different paths on the same host before calling one label ambiguous. */
export function ambiguousSeoLinkLabels(links: readonly { href: string; text: string }[], pageUrl: string) {
  const groups = new Map<string, { paths: Set<string>; indexes: number[] }>();
  const result = new Set<number>();
  links.forEach(({ href, text }, index) => {
    if (!href.trim() || !text.trim() || text.length > 80 || isGenericSeoLink(text)) return;
    const label = seoHeadingSignature(text);
    if (!/\p{L}/u.test(label) || /^(?:next|previous|suivant|precedent|retour|back|[a-z]{2})$/u.test(label)) return;
    try {
      const url = new URL(href, pageUrl);
      if (!/^https?:$/u.test(url.protocol) || url.username || url.password) return;
      const key = url.host + " " + label;
      let group = groups.get(key);
      if (!group) { group = { paths: new Set<string>(), indexes: [] }; groups.set(key, group); }
      group.paths.add(url.pathname.toLowerCase().replace(/\/+$/u, ""));
      group.indexes.push(index);
    } catch { /* Invalid addresses are handled by the separate target check. */ }
  });
  for (const { paths, indexes } of groups.values()) if (paths.size >= 3) for (const index of indexes) result.add(index);
  return result;
}

export function seoTopicAlignment(label: string | null, body: string, language?: string | null) {
  // Basic French plural normalization avoids treating inflections as unrelated
  // topics. This remains an advisory lexical observation, never semantic proof.
  const lexeme = (word: string) => (!language || language.toLowerCase().startsWith("fr")) && word.length >= 5 && !word.endsWith("ss") ? word.replace(/[sx]$/u, "") : word;
  const labelWords = [...new Set(usefulWords(label || "", language).filter(word => !/^\p{N}+$/u.test(word)).map(lexeme))];
  const bodyWords = usefulWords(body, language).map(lexeme), content = new Set(bodyWords);
  const shared = labelWords.filter(word => content.has(word));
  const status: SeoQualityStatus = labelWords.length < 2 || bodyWords.length < 20 ? "unknown" : !shared.length ? "warning"
    : shared.length / labelWords.length < 0.3 ? "warning" : "pass";
  return { status, terms: labelWords.length, matched: shared.length };
}

function repetitionStats(body: string, language?: string | null) {
  const words = usefulWords(body, language), frequencies = new Map<string, number>();
  for (const word of words) frequencies.set(word, (frequencies.get(word) ?? 0) + 1);
  return { total: words.length, frequencies };
}
const overused = (count: number, total: number) => total >= 30 && count >= 8 && count / total > 0.16;

export function seoTextRepetition(body: string, language?: string | null) {
  const { total, frequencies } = repetitionStats(body, language);
  const repeated = Math.max(0, ...frequencies.values());
  const ratio = total ? repeated / total : 0, variety = total ? frequencies.size / total : 0;
  const status: SeoQualityStatus = total < 30 ? "unknown" : ratio > 0.35 || variety < 0.08 ? "fail"
    : overused(repeated, total) || variety < 0.2 ? "warning" : "pass";
  return { status, words: total, distinct: frequencies.size, largestShare: Math.round(ratio * 100) };
}

export function seoRepeatedTerms(body: string, language?: string | null): string[] {
  const { total, frequencies } = repetitionStats(body, language);
  return [...frequencies].filter(([, count]) => overused(count, total))
    .sort((a, b) => b[1] - a[1]).slice(0, 5).map(([term]) => term);
}

export function seoParagraphDuplication(paragraphs: readonly string[], signature = foldSeoText) {
  const seen = new Set<string>(); let repeated = 0;
  const significant = paragraphs.map(signature).filter(value => value.length >= 60).slice(0, 1000);
  for (const key of significant) { if (seen.has(key)) repeated++; else seen.add(key); }
  const ratio = significant.length ? repeated / significant.length : 0;
  const status: SeoQualityStatus = significant.length < 2 ? "unknown" : ratio > 0.45 ? "fail" : repeated ? "warning" : "pass";
  return { status, paragraphs: significant.length, repeated };
}

/** Specific X-Robots-Tag user-agent rules do not apply to a different crawler. */
export function googleIndexingBlocked(robots: string | null | undefined, header: string | null | undefined) {
  if (/(?:^|[,\s])(?:noindex|none)(?:$|[,\s])/iu.test(robots ?? "")) return true;
  let agent = "*";
  for (const part of (header ?? "").split(",")) {
    let rule = part.trim().toLowerCase();
    const specific = /^([a-z][\w-]*):\s*(.*)$/u.exec(rule);
    if (specific && !["max-snippet", "max-image-preview", "max-video-preview", "unavailable_after"].includes(specific[1])) {
      agent = specific[1]; rule = specific[2];
    }
    if (["*", "googlebot"].includes(agent) && /^(?:noindex|none)(?:$|\s)/u.test(rule)) return true;
  }
  return false;
}

export function sameSeoCanonical(canonical: string, page: string): boolean {
  const normalize = (value: string) => {
    const url = new URL(value); url.hash = "";
    for (const key of [...url.searchParams.keys()]) if (/^(?:utm_|fbclid$|gclid$)/iu.test(key)) url.searchParams.delete(key);
    url.searchParams.sort();
    return url.origin + (url.pathname.replace(/\/+$/u, "") || "/") + url.search;
  };
  try { return normalize(canonical) === normalize(page); } catch { return false; }
}

export function seoLanguageStatus(language: string | null | undefined, body: string): SeoQualityStatus {
  if (!language?.trim() || language === "und") return "unknown";
  if (!/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/iu.test(language)) return "warning";
  const letters = body.match(/\p{L}/gu) ?? [];
  if (letters.length < 40) return "pass";
  const asian = letters.filter(letter => /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/u.test(letter)).length / letters.length;
  const latin = letters.filter(letter => /\p{Script=Latin}/u.test(letter)).length / letters.length;
  const primary = language.toLowerCase().split("-")[0];
  return ["zh", "ja", "ko", "th"].includes(primary) ? latin > 0.9 ? "warning" : "pass"
    : ["fr", "en", "de", "es", "it", "nl", "pt", "tr"].includes(primary) && asian > 0.8 ? "warning" : "pass";
}
