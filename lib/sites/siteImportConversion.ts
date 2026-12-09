import type { SiteGeneratedPage, SiteGeneratedProject, SiteGeneratedSection } from "@/lib/sites/generationContracts";
import { SITE_IMPORT_TARGETS, SITE_IMPORT_MAX_ASSETS, type SiteImportAnalysis, type SiteImportConversionResult, type SiteImportLanguage, type SiteImportMapping, type SiteImportSection, type SiteImportTarget } from "./siteImportContracts.ts";
import { SiteImportError } from "./siteImportErrors.ts";
import { siteImportSha256 } from "./siteImportArchive.ts";

const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const plain = (v: unknown, maximum: number): v is string => typeof v === "string" && v.length <= maximum && !/[<>\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(v);
const languages = new Set(["fr", "en", "de", "es", "it", "nl", "pt", "th", "zh"]);
const labels: Record<SiteImportLanguage, Record<SiteImportTarget | "information", string>> = {
  fr: { home: "Accueil", services: "Services", about: "À propos", approach: "Notre méthode", faq: "Questions fréquentes", contact: "Contact", information: "Informations" },
  en: { home: "Home", services: "Services", about: "About", approach: "Our approach", faq: "FAQ", contact: "Contact", information: "Information" },
  de: { home: "Startseite", services: "Leistungen", about: "Über uns", approach: "Vorgehen", faq: "Häufige Fragen", contact: "Kontakt", information: "Informationen" },
  es: { home: "Inicio", services: "Servicios", about: "Nosotros", approach: "Nuestro método", faq: "Preguntas frecuentes", contact: "Contacto", information: "Información" },
  it: { home: "Home", services: "Servizi", about: "Chi siamo", approach: "Il nostro metodo", faq: "Domande frequenti", contact: "Contatti", information: "Informazioni" },
  nl: { home: "Home", services: "Diensten", about: "Over ons", approach: "Onze aanpak", faq: "Veelgestelde vragen", contact: "Contact", information: "Informatie" },
  pt: { home: "Início", services: "Serviços", about: "Sobre", approach: "O nosso método", faq: "Perguntas frequentes", contact: "Contacto", information: "Informações" },
  th: { home: "หน้าแรก", services: "บริการ", about: "เกี่ยวกับ", approach: "แนวทางของเรา", faq: "คำถามที่พบบ่อย", contact: "ติดต่อ", information: "ข้อมูล" },
  zh: { home: "首页", services: "服务", about: "关于我们", approach: "我们的方法", faq: "常见问题", contact: "联系", information: "信息" },
};
function limited(value: string, maximum: number): string { let output = ""; for (const point of value) { if (output.length + point.length > maximum) break; output += point; } return output.trim(); }
function luminance(hex: string): number { const rgb = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722; }
const contrast = (a: string, b: string) => (Math.max(luminance(a), luminance(b)) + .05) / (Math.min(luminance(a), luminance(b)) + .05);
function importedPalette(analysis: SiteImportAnalysis): SiteGeneratedProject["palette"] {
  const colors = analysis.pages.reduce((result, page) => ({ ...result, ...page.palette }), {} as Partial<SiteGeneratedProject["palette"]>);
  const palette = { background: "#101b33", surface: "#182a48", text: "#f8fafc", accent: "#fb923c", ...colors };
  if (Object.values(palette).some(value => !/^#[a-f0-9]{6}$/iu.test(value))) throw new SiteImportError("SITE_IMPORT_INVALID_MAPPING");
  if (contrast(palette.text, palette.background) < 4.5 || contrast(palette.text, palette.surface) < 4.5) {
    const text = contrast("#ffffff", palette.background) >= contrast("#111111", palette.background) ? "#ffffff" : "#111111";
    palette.text = text; if (contrast(text, palette.surface) < 4.5) palette.surface = palette.background;
  }
  return palette;
}
/** No clipping: if all selected text does not fit the editable project, the mapping must change. */
function textChunks(value: string): string[] {
  const chunks: string[] = []; let remaining = value.trim();
  while (remaining) {
    if (chunks.length >= 4) throw new SiteImportError("SITE_IMPORT_MAPPING_TOO_LARGE");
    if (remaining.length <= 1200) { chunks.push(remaining); break; }
    let boundary = remaining.lastIndexOf("\n", 1200);
    if (boundary < 600) boundary = remaining.lastIndexOf(" ", 1200);
    if (boundary < 600) boundary = limited(remaining, 1200).length;
    chunks.push(remaining.slice(0, boundary).trim()); remaining = remaining.slice(boundary).trim();
  }
  return chunks;
}
export function parseSiteImportMapping(value: unknown, analysis: SiteImportAnalysis): SiteImportMapping {
  if (!object(value) || Object.keys(value).some(k => !["version", "sourceHash", "createdAt", "title", "choices", "assetChoices", "acknowledgements", "contact", "language"].includes(k))
    || value.version !== 1 || typeof value.sourceHash !== "string" || !/^[a-f0-9]{64}$/u.test(value.sourceHash) || value.sourceHash !== analysis.sourceHash) throw new SiteImportError("SITE_IMPORT_SOURCE_CHANGED", 409);
  if (!plain(value.title, 120) || !value.title.trim() || typeof value.createdAt !== "string" || value.createdAt.length > 40 || !Number.isFinite(Date.parse(value.createdAt)) || !languages.has(String(value.language))
    || !Array.isArray(value.choices) || !Array.isArray(value.assetChoices) || !object(value.acknowledgements) || !object(value.contact)) throw new SiteImportError("SITE_IMPORT_INVALID_MAPPING");
  if (Object.keys(value.acknowledgements).some(k => !["adaptation", "omissions", "contact"].includes(k)) || Object.keys(value.contact).some(k => !["email", "phone"].includes(k))) throw new SiteImportError("SITE_IMPORT_INVALID_MAPPING");
  const { email, phone } = value.contact;
  if (!(email === null || plain(email, 254) && /^[^\s<>@"']+@[^\s<>@"']+\.[\p{L}]{2,}$/u.test(email)) || !(phone === null || plain(phone, 40) && /^\+?[\d\s().-]{5,40}$/u.test(phone))) throw new SiteImportError("SITE_IMPORT_INVALID_MAPPING");
  const expected = new Set(analysis.pages.flatMap(p => p.sections.map(s => `${p.id}:${s.id}`))), seen = new Set<string>();
  const choices = value.choices.map(raw => {
    if (!object(raw) || Object.keys(raw).some(k => !["pageId", "sectionId", "target"].includes(k)) || typeof raw.pageId !== "string" || typeof raw.sectionId !== "string" || ![...SITE_IMPORT_TARGETS, "skip"].includes(String(raw.target))) throw new SiteImportError("SITE_IMPORT_INVALID_MAPPING");
    const key = `${raw.pageId}:${raw.sectionId}`; if (!expected.has(key) || seen.has(key)) throw new SiteImportError("SITE_IMPORT_INVALID_MAPPING"); seen.add(key);
    return { pageId: raw.pageId, sectionId: raw.sectionId, target: raw.target as SiteImportMapping["choices"][number]["target"] };
  });
  if (seen.size !== expected.size || !choices.some(choice => choice.target !== "skip")) throw new SiteImportError("SITE_IMPORT_INVALID_MAPPING");
  const assetIds = new Set(analysis.assets.map(asset => asset.id)), seenAssets = new Set<string>();
  const assetChoices = value.assetChoices.map(raw => {
    if (!object(raw) || Object.keys(raw).some(k => !["assetId", "include"].includes(k)) || typeof raw.assetId !== "string" || typeof raw.include !== "boolean" || !assetIds.has(raw.assetId) || seenAssets.has(raw.assetId)) throw new SiteImportError("SITE_IMPORT_INVALID_MAPPING");
    seenAssets.add(raw.assetId); return { assetId: raw.assetId, include: raw.include };
  });
  if (seenAssets.size !== assetIds.size || assetChoices.filter(choice => choice.include).length > SITE_IMPORT_MAX_ASSETS) throw new SiteImportError("SITE_IMPORT_INVALID_MAPPING");
  const omitted = choices.some(choice => choice.target === "skip") || assetChoices.some(choice => !choice.include);
  if (value.acknowledgements.adaptation !== true || value.acknowledgements.contact !== true || omitted && value.acknowledgements.omissions !== true) throw new SiteImportError("SITE_IMPORT_CONFIRMATION_REQUIRED");
  return { version: 1, sourceHash: analysis.sourceHash, createdAt: new Date(value.createdAt).toISOString(), title: value.title.trim(), choices, assetChoices,
    acknowledgements: { adaptation: true, contact: true, omissions: omitted ? true : value.acknowledgements.omissions === true }, contact: { email, phone }, language: value.language as SiteImportLanguage };
}
export function convertSiteImport(analysis: SiteImportAnalysis, input: unknown): Omit<SiteImportConversionResult<SiteGeneratedProject>, "ok" | "accountId"> {
  const mapping = parseSiteImportMapping(input, analysis), buckets = new Map<SiteImportTarget, SiteImportSection[]>(SITE_IMPORT_TARGETS.map(id => [id, []]));
  const decisions = new Map(mapping.choices.map(choice => [`${choice.pageId}:${choice.sectionId}`, choice.target]));
  let retainedSections = 0, omittedSections = 0, retainedCharacters = 0, omittedCharacters = 0;
  for (const page of analysis.pages) for (const section of page.sections) {
    const target = decisions.get(`${page.id}:${section.id}`)!;
    if (target !== "skip" && page.issues.some(issue => issue.code === "empty_page")) throw new SiteImportError("SITE_IMPORT_INVALID_HTML");
    if (target === "skip") { omittedSections++; omittedCharacters += section.characters; } else { buckets.get(target)!.push(section); retainedSections++; retainedCharacters += section.characters; }
  }
  const copy = labels[mapping.language], pages: SiteGeneratedPage[] = [];
  for (const id of SITE_IMPORT_TARGETS) {
    const selected = buckets.get(id)!;
    if (!["home", "services", "contact"].includes(id) && !selected.length) continue;
    const text = selected.map(section => [section.title, ...section.paragraphs].filter(Boolean).join("\n\n")).join("\n\n"), chunks = textChunks(text);
    const sections: SiteGeneratedSection[] = chunks.map((body, index) => ({ type: id === "home" && index === 0 ? "hero" : id === "services" ? "services" : id === "contact" ? "contact" : "story", title: index === 0 ? limited(selected[0]?.title || copy[id], 120) : copy.information, body, items: [], cta: null }));
    while (sections.length < 3) sections.push({ type: id === "services" ? "services" : id === "contact" ? "contact" : "story", title: copy.information, body: "", items: [], cta: null });
    pages.push({ id, title: copy[id], sections });
  }
  const project: SiteGeneratedProject = { id: "import-" + siteImportSha256(JSON.stringify(mapping)).slice(0, 32), generatedAt: mapping.createdAt,
    title: mapping.title, tagline: limited(analysis.pages.find(p => p.description)?.description || "", 240), language: mapping.language, tone: "premium", design: "studio", palette: importedPalette(analysis),
    pages, contact: { ...mapping.contact }, seo: { pages: pages.map(page => ({ id: page.id, title: limited(`${page.title} — ${mapping.title}`.replace(/\s+/gu, " "), 70), description: limited(page.sections.map(s => s.body).filter(Boolean).join(" ").replace(/\s+/gu, " "), 170) || mapping.title })) }, publicationAllowed: false };
  return { project, sourceHash: analysis.sourceHash, retainedSections, omittedSections, retainedCharacters, omittedCharacters, selectedAssetIds: mapping.assetChoices.filter(choice => choice.include).map(choice => choice.assetId), omittedAssets: mapping.assetChoices.filter(choice => !choice.include).length };
}
