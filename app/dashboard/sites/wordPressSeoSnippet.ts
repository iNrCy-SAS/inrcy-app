import type { SiteWordPressDocument, SiteWordPressSeoAudit } from "@/lib/sites/workspaceContracts";

// Quote the actual section names. They can be questions or proper names, so
// don't inflect them or turn them into claims about the business.
const sections: Record<string, (subject: string, a: string, b?: string) => string> = {
  fr: (s, a, b) => (s ? "Sur la page « " + s + " », consultez " : "Consultez ") + (b ? "les rubriques « " + a + " » et « " + b + " »." : "la rubrique « " + a + " »."),
  en: (s, a, b) => (s ? "On the “" + s + "” page, read " : "Read ") + (b ? "the sections “" + a + "” and “" + b + "”." : "the section “" + a + "”."),
  de: (s, a, b) => "Lesen Sie " + (s ? "auf der Seite „" + s + "“ " : "") + (b ? "die Abschnitte „" + a + "“ und „" + b + "“." : "den Abschnitt „" + a + "“."),
  es: (s, a, b) => (s ? "En la página «" + s + "», consulta " : "Consulta ") + (b ? "las secciones «" + a + "» y «" + b + "»." : "la sección «" + a + "»."),
  it: (s, a, b) => (s ? "Nella pagina «" + s + "», consulta " : "Consulta ") + (b ? "le sezioni «" + a + "» e «" + b + "»." : "la sezione «" + a + "»."),
  nl: (s, a, b) => "Lees " + (s ? "op de pagina ‘" + s + "’ " : "") + (b ? "de onderdelen ‘" + a + "’ en ‘" + b + "’." : "het onderdeel ‘" + a + "’."),
  pt: (s, a, b) => (s ? "Na página «" + s + "», consulte " : "Consulte ") + (b ? "as secções «" + a + "» e «" + b + "»." : "a secção «" + a + "»."),
  tr: (s, a, b) => (s ? "“" + s + "” sayfasındaki " : "") + "“" + a + (b ? "” ve “" + b + "” bölümlerini" : "” bölümünü") + " inceleyin.",
  zh: (s, a, b) => "请阅读" + (s ? "“" + s + "”页面中的" : "") + "“" + a + "”" + (b ? "和“" + b + "”" : "") + "部分。",
  th: (s, a, b) => "อ่านหัวข้อ “" + a + "”" + (b ? " และ “" + b + "”" : "") + (s ? " ในหน้า “" + s + "”" : ""),
};

const lengthOf = (text: string) => [...text].length;
const key = (text: string) => text.normalize("NFD").toLowerCase().replace(/[\p{M}\p{P}\s]/gu, "");
const fits = (value: string) => lengthOf(value) >= 70 && lengthOf(value) <= 160;
const end = /[.!?。！？]$/u;

function publicText(value?: string | null) {
  if (!value || value.length > 2000) return "";
  const text = value.replace(/\s+/gu, " ").trim();
  // Avoid shortcodes, plugin variables, clipped text, contact details and IDs.
  if (/[<>@{}[\]|\p{C}]|&(?:#\w+|\w+);|%\w+%|…|\.{2}|https?:|www\.|\p{L}\.\p{L}{2,}|(?:\d[\s()+./-]*){5}|[,;:/-]$/iu.test(text)
    || !/\p{L}/u.test(text) || text.split(/[,;]/u).length > 3) return "";
  return text;
}

/** Free, local suggestion. Only use text observed on this public revision.
 * The REST excerpt, raw Elementor content and unpublished drafts are private. */
export function suggestWordPressDescription(audit: SiteWordPressSeoAudit, page: SiteWordPressDocument, locale: string): string | null {
  const { publicPage, metrics } = audit;
  const description = metrics?.description;
  if (page.status !== "publish" || page.redacted || !page.revision || audit.contentRevision !== page.revision
    || !publicPage?.checked || publicPage.status !== 200 || !page.url || publicPage.url !== page.url
    || !description?.confirmed || description.source !== "public-html-head" || (metrics.headCounts?.description ?? 0) > 1
    || !audit.findings.some(f => f.code === "SEO_DESCRIPTION" && (f.status === "warning" || f.status === "fail"))) return null;

  const observed = description.value?.trim() ?? "";
  if (lengthOf(observed) >= 70 && lengthOf(observed) <= 170) return null;
  const language = (publicPage.language?.trim() || locale).toLowerCase().split(/[-_]/u)[0];
  const current = publicText(observed);
  if (lengthOf(current) > 170) {
    // Keep an entire opening sentence rather than cutting at the character limit.
    const first = current.match(/^.+?[.!?。！？](?=\s|$)/u)?.[0];
    if (first && fits(first)) return first;
  }
  if (!Object.hasOwn(sections, language)) return null;
  const headings = metrics.headings ?? [];
  const subject = publicText(headings.find(h => h.level === 1)?.text)
    || publicText(metrics.title?.source === "public-html-head" ? metrics.title.value : null);
  const labels = new Map<string, string>();
  for (const { level, text } of headings) {
    if (level !== 2 && level !== 3) continue;
    const name = publicText(text);
    if (!name || lengthOf(name) > 95 || key(name) === key(subject)) continue;
    if (!labels.has(key(name))) labels.set(key(name), name);
  }
  const lead = current && lengthOf(current) < 70 ? current + (end.test(current) || language === "th" ? "" : language === "zh" ? "。" : ".") : "";
  if (language === "fr" && key(subject + " " + lead).includes("mentionslegales")
    && labels.has("editeurdusite") && labels.has("hebergement") && labels.has("proprieteintellectuelle")) {
    const expanded = lead + " Retrouvez des précisions sur l’éditeur du site, l’hébergement et la propriété intellectuelle.";
    if (key(lead).includes("mentionslegales") && fits(expanded) && !/hebergement|editeurdusite|proprieteintellectuelle/u.test(key(lead))) return expanded;
    return "Les mentions légales présentent l’éditeur du site et donnent des précisions sur l’hébergement et la propriété intellectuelle.";
  }
  const names = [...labels.values()].filter(label => !lead || !key(lead).includes(key(label)));
  const compose = sections[language];
  for (let i = 0; i < names.length; i++) {
    for (const second of [names[i + 1], undefined]) {
      if (lead) {
        const proposal = lead + (language === "zh" ? "" : " ") + compose("", names[i], second);
        if (fits(proposal)) return proposal;
      }
      if (subject) {
        const proposal = compose(subject, names[i], second);
        if (fits(proposal)) return proposal;
      }
    }
  }
  return null;
}
