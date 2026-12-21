/** Computed only from the public snapshots already available to the dashboard. */
export type WordPressSiteOverviewRow = {
  id: number;
  kind: "pages" | "posts";
  title: string;
  url: string;
  score: number | null;
  description?: string;
  seoTitle?: string;
  text?: string;
  links?: string[];
};
export type WordPressSiteOverviewFinding = {
  kind: "duplicateTitle" | "duplicateDescription" | "similar" | "unlinked" | "target" | "opportunity";
  source: string;
  target?: string;
  label?: string;
};

const keyOf = (row: WordPressSiteOverviewRow) => row.kind + ":" + row.id;
const clean = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[’‘]/gu, "'").replace(/\s+/gu, " ").trim();
function words(value: string) {
  const text = clean(value);
  if (/[\p{Script=Thai}\p{Script=Han}]/u.test(text)) {
    const segmenter = new Intl.Segmenter(undefined, { granularity: "word" });
    return Array.from(segmenter.segment(text)).filter(segment => segment.isWordLike).map(segment => segment.segment);
  }
  return text.normalize("NFD").replace(/\p{M}/gu, "").match(/[\p{L}\p{N}]+/gu) ?? [];
}
const generic = new Set("des les une par pour avec sur dans cette quel votre notre chez nos vos plus tous faire page accueil contact services service offres devis conditions mentions legales politique confidentialite the for from with your our and home about privacy policy und der die das mit den via del con por para los las della per van het een".split(" "));
const useful = (word: string) => (word.length >= 3 || /\p{Script=Han}/u.test(word)) && !generic.has(word) && /\p{L}/u.test(word);

function address(value: string, base?: URL) {
  if (!value || value.length > 2048) return null;
  try {
    const url = new URL(value, base);
    if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password) return null;
    const host = url.host.replace(/^www\./u, "");
    const path = decodeURI(url.pathname).normalize("NFC").replace(/\/+$/u, "") || "/";
    if (/[\p{C}<>]/u.test(path)) return null;
    // Keep WordPress plain permalinks distinct, but never expose arbitrary query values.
    const page = url.searchParams.get("page_id"), post = url.searchParams.get("p");
    const id = page || post;
    if (id && /^[1-9]\d{0,14}$/u.test(id)) {
      return { url, host, path: page ? "?page_id=" + id : "?p=" + id, key: host + "|" + (page ? "pages:" : "posts:") + id, dynamic: false };
    }
    const dynamic = Array.from(url.searchParams.keys()).some(name => !/^(?:utm_\w+|gclid|fbclid|msclkid)$/iu.test(name));
    return { url, host, path, key: host + "|" + path.toLowerCase(), dynamic };
  } catch { return null; }
}

// An inventory of pages and posts does not cover archives, media, system routes or taxonomies.
const outsideInventory = /(?:^\/$|\.[\p{L}\d]{1,10}$|\/(?:wp-[^/]+|feed|category|categorie|catégorie|tag|etiquette|étiquette|author|auteur|search|recherche|page|product|produit|attachment|archive|\d{4}(?:\/\d{1,2})?)(?:\/|$))/iu;

/** Repeated two-word sequences capture local landing pages that only swap a
 * town name. Repeating one phrase, or sharing just a footer, is insufficient. */
function phrases(tokens: string[]) {
  const result = new Set<string>();
  if (tokens.length >= 24) {
    for (let i = 1; i < tokens.length; i++) result.add(tokens[i - 1] + " " + tokens[i]);
  }
  const step = Math.max(1, Math.floor(result.size / 12));
  const sample = [...result].filter((_, i) => i % step === 0);
  return { all: result, sample };
}

function verySimilar({ all: a, sample }: ReturnType<typeof phrases>, { all: b }: ReturnType<typeof phrases>) {
  const required = Math.ceil(Math.max(a.size, b.size) * 0.74);
  if (Math.min(a.size, b.size) < Math.max(20, required) || !sample.some(pair => b.has(pair))) return false;
  let matches = 0, remaining = a.size;
  for (const phrase of a) {
    if (b.has(phrase) && ++matches >= required) return true;
    if (--remaining + matches < required) return false;
  }
  return false;
}

export function buildWordPressSiteOverview(rows: readonly WordPressSiteOverviewRow[], complete: boolean) {
  const findings: WordPressSiteOverviewFinding[] = [];
  const counts = new Map<WordPressSiteOverviewFinding["kind"], number>();
  const add = (finding: WordPressSiteOverviewFinding) => {
    const count = counts.get(finding.kind) ?? 0;
    if (count < 8) { findings.push(finding); counts.set(finding.kind, count + 1); }
  };
  const unique = new Map(rows.map(row => [keyOf(row), row]));
  const destinations = new Map<string, string>();
  const entries = Array.from(unique, ([key, row]) => ({ key, row, location: address(row.url), outgoing: new Set<string>() }));
  let sum = 0, scored = 0, inventoryKnown = complete;
  for (const { key, row, location } of entries) {
    if (row.score !== null && Number.isFinite(row.score) && row.score >= 0 && row.score <= 100) {
      sum += row.score;
      scored++;
    }
    if (!location || location.dynamic || destinations.has(location.key)) { inventoryKnown = false; continue; }
    destinations.set(location.key, key);
    destinations.set(location.host + "|" + key, key);
  }
  const incoming = new Set<string>(), missing = new Set<string>();
  const navigationKnown = inventoryKnown && entries.every(({ row }) => row.links && row.links.length < 1000);
  const titles = new Map<string, string>(), descriptions = new Map<string, string>();
  const candidates: { key: string; host: string; phrase: string; body: string; pairs: ReturnType<typeof phrases>; outgoing: Set<string>; known: boolean }[] = [];
  const absolute = new Map<string, ReturnType<typeof address>>();
  for (const { key: source, row, location, outgoing } of entries) {
    if (!location) continue;
    const { host } = location;
    for (const [kind, field, seen] of [
      ["duplicateTitle", row.seoTitle?.trim() || row.title, titles],
      ["duplicateDescription", row.description, descriptions],
    ] as const) {
      if (!field?.trim()) continue;
      const signature = host + "|" + clean(field);
      const target = seen.get(signature);
      if (target) add({ kind, source, target });
      else seen.set(signature, source);
    }
    for (const value of new Set(row.links?.slice(0, 1000))) {
      const link = absolute.get(value) ?? address(value, location.url);
      if (link && absolute.size < 4000 && /^https?:\/\//iu.test(value)) absolute.set(value, link);
      if (!link || link.host !== host || link.key === location.key || link.dynamic) continue;
      const target = destinations.get(link.key);
      if (target) {
        if (target !== source) { incoming.add(target); outgoing.add(target); }
      } else if (inventoryKnown && !outsideInventory.test(link.path) && !missing.has(link.key)) {
        missing.add(link.key);
        add({ kind: "target", source, label: link.path.slice(0, 100) });
      }
    }
    // Bound the text work independently of the size of the URL/score inventory.
    if (candidates.length < 200) {
      const text = row.text ?? "";
      const sample = text.length <= 12000 ? text : text.slice(0, 6000) + " " + text.slice(-6000);
      const tokens = words(sample);
      const title = words(row.title.slice(0, 200));
      const terms = new Set(title.filter(useful));
      const phrase = terms.size >= 2 && title.length <= 12 ? title.join(" ") : "";
      candidates.push({ key: source, host, phrase, body: " " + tokens.join(" ") + " ", pairs: phrases(tokens), outgoing, known: !!row.links && row.links.length < 1000 });
    }
  }
  if (navigationKnown && entries.length > 1) {
    for (const { key: source, location } of entries) {
      if (location && location.path !== "/" && !incoming.has(source)) add({ kind: "unlinked", source });
    }
  }
  const suggested = new Set<string>();
  for (const [index, page] of candidates.entries()) {
    const source = page.key;
    let best: typeof page | undefined;
    let related = false;
    for (const [i, other] of candidates.entries()) {
      if (i === index || page.host !== other.host) continue;
      const relevant = page.known && other.phrase && other.phrase !== page.phrase && !page.outgoing.has(other.key)
        && !suggested.has(other.key) && page.body.includes(" " + other.phrase + " ");
      if (!relevant && (related || i > index || (counts.get("similar") ?? 0) >= 8)) continue;
      if (verySimilar(page.pairs, other.pairs)) {
        if (i < index && !related) { add({ kind: "similar", source, target: other.key }); related = true; }
        continue;
      }
      if (relevant && (!best || other.phrase.length > best.phrase.length)) best = other;
    }
    if (best) { suggested.add(best.key); add({ kind: "opportunity", source, target: best.key }); }
  }
  return { mean: scored ? Math.round(sum / scored) : null, scored, findings };
}
