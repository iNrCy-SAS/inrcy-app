import type { SiteGeneratedPageId } from "./generationContracts";

/** Only selected, normalized public content. Never the original HTML/CSS/JS or image bytes. */
export type SiteImportFacts = {
  title: string; tagline: string; language: "fr" | "en" | "de" | "es" | "it" | "nl" | "pt" | "th" | "zh" | "tr";
  pages: { id: SiteGeneratedPageId; title: string; sections: { title: string; body: string; items: string[] }[] }[];
  contact: { email: string | null; phone: string | null };
};
export type SiteImportSource = { version: 1; accountId: string; sourceHash: string; projectId: string; approvedAt: string;
  facts: SiteImportFacts; factsHash: string; signature: string };
export const SITE_IMPORT_FACTS_MAX_BYTES = 196608;
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const keys = (v: Record<string, unknown>, expected: string[]) => Object.keys(v).length === expected.length && Object.keys(v).every(key => expected.includes(key));
const plain = (v: unknown, maximum: number): v is string => typeof v === "string" && v.length <= maximum && !/[<>\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(v);
const hash = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{64}$/u.test(v);
const pageIds = ["home", "services", "about", "approach", "faq", "contact"];
/** Structural parsing only. The server verifies the HMAC before treating any source as approved. */
export function parseSiteImportSource(value: unknown): SiteImportSource | null {
  if (!object(value) || !keys(value, ["version", "accountId", "sourceHash", "projectId", "approvedAt", "facts", "factsHash", "signature"])
    || value.version !== 1 || typeof value.accountId !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(value.accountId)
    || !hash(value.sourceHash) || !hash(value.factsHash) || !hash(value.signature) || typeof value.projectId !== "string" || !/^import-[a-f0-9]{32}$/u.test(value.projectId)
    || typeof value.approvedAt !== "string" || value.approvedAt.length > 40 || !Number.isFinite(Date.parse(value.approvedAt))) return null;
  const raw = value.facts;
  if (!object(raw) || !keys(raw, ["title", "tagline", "language", "pages", "contact"]) || !plain(raw.title, 120) || !raw.title.trim() || !plain(raw.tagline, 240)
    || !["fr", "en", "de", "es", "it", "nl", "pt", "th", "zh", "tr"].includes(String(raw.language)) || !object(raw.contact) || !keys(raw.contact, ["email", "phone"])
    || !(raw.contact.email === null || plain(raw.contact.email, 254) && /^[^\s<>@"']+@[^\s<>@"']+\.[\p{L}]{2,}$/u.test(raw.contact.email))
    || !(raw.contact.phone === null || plain(raw.contact.phone, 40) && /^\+?[\d\s().-]{5,40}$/u.test(raw.contact.phone))
    || !Array.isArray(raw.pages) || raw.pages.length < 3 || raw.pages.length > 6) return null;
  const pages: SiteImportFacts["pages"] = [], seen = new Set<string>();
  for (const page of raw.pages) {
    if (!object(page) || !keys(page, ["id", "title", "sections"]) || typeof page.id !== "string" || !pageIds.includes(page.id) || seen.has(page.id)
      || !plain(page.title, 80) || !Array.isArray(page.sections) || page.sections.length < 3 || page.sections.length > 6) return null;
    seen.add(page.id); const sections: SiteImportFacts["pages"][number]["sections"] = [];
    for (const section of page.sections) {
      if (!object(section) || !keys(section, ["title", "body", "items"]) || !plain(section.title, 120) || !plain(section.body, 1200)
        || !Array.isArray(section.items) || section.items.length > 6 || !section.items.every(item => plain(item, 180))) return null;
      sections.push({ title: section.title, body: section.body, items: [...section.items] as string[] });
    }
    pages.push({ id: page.id as SiteGeneratedPageId, title: page.title, sections });
  }
  if (!["home", "services", "contact"].every(id => seen.has(id))) return null;
  const facts: SiteImportFacts = { title: raw.title, tagline: raw.tagline, language: raw.language as SiteImportFacts["language"], pages, contact: { email: raw.contact.email as string | null, phone: raw.contact.phone as string | null } };
  if (new TextEncoder().encode(JSON.stringify(facts)).length > SITE_IMPORT_FACTS_MAX_BYTES) return null;
  return { version: 1, accountId: value.accountId, sourceHash: value.sourceHash, projectId: value.projectId, approvedAt: value.approvedAt, facts, factsHash: value.factsHash, signature: value.signature };
}
