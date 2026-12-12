"use client";
import { SITE_IMPORT_MAX_UPLOAD_BYTES, SITE_IMPORT_MAX_HTML_BYTES, SITE_IMPORT_MAX_ENTRIES, SITE_IMPORT_MAX_PAGES, SITE_IMPORT_MAX_SECTIONS, SITE_IMPORT_MAX_ASSET_RESPONSE_BYTES, SITE_IMPORT_TARGETS, type SiteImportAnalysis, type SiteImportAnalysisResult, type SiteImportAsset, type SiteImportConversionResult, type SiteImportIssue, type SiteImportIssueCode, type SiteImportLanguage, type SiteImportMapping, type SiteImportPage } from "@/lib/sites/siteImportContracts";
import type { SiteGeneratedProject } from "@/lib/sites/generationContracts";
import { parseGeneratedSite } from "@/lib/sites/generatedProject";

export class SiteImportClientError extends Error { constructor(readonly code: string) { super(code); } }
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f<>\u202a-\u202e\u2066-\u2069]/u.test(v);
const count = (v: unknown, maximum: number) => Number.isSafeInteger(v) && Number(v) >= 0 && Number(v) <= maximum;
const id = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{24}$/u.test(v);
const path = (v: unknown): v is string => text(v, 240) && !!v && !/[\\%:?*|]/u.test(v) && !v.startsWith("/") && !v.split("/").some(s => !s || s === "." || s === "..");
const invalid = (): never => { throw new SiteImportClientError("SITE_INVALID_RESPONSE"); };
const issueCodes = new Set(["scripts_ignored", "styles_adapted", "forms_require_setup", "embeds_ignored", "external_resources_ignored", "links_adapted", "navigation_adapted", "unsupported_files_ignored", "missing_images", "images_unavailable", "metadata_adapted", "empty_page"]);
function issues(value: unknown): SiteImportIssue[] {
  if (!Array.isArray(value) || value.length > 500) return invalid();
  return value.map(v => { if (!object(v) || !issueCodes.has(String(v.code)) || !count(v.count, 100000) || v.path !== null && !path(v.path)) return invalid(); return { code: v.code as SiteImportIssueCode, count: Number(v.count), path: v.path as string | null }; });
}
/** Fixed DTO only. Unknown fields and raw source code never enter local drafts. */
export function parseSiteImportAnalysis(value: unknown): SiteImportAnalysis {
  if (!object(value) || value.version !== 1 || !text(value.sourceName, 180) || typeof value.sourceHash !== "string" || !/^[a-f0-9]{64}$/u.test(value.sourceHash) || !["html", "zip"].includes(String(value.sourceKind)) || !count(value.entryCount, SITE_IMPORT_MAX_ENTRIES) || !count(value.expandedBytes, 32 * 1024 * 1024) || !Array.isArray(value.pages) || !value.pages.length || value.pages.length > SITE_IMPORT_MAX_PAGES || !Array.isArray(value.assets) || value.assets.length > SITE_IMPORT_MAX_ENTRIES) return invalid();
  const pages: SiteImportPage[] = value.pages.map(p => {
    if (!object(p) || !id(p.id) || !path(p.path) || !text(p.title, 500) || !text(p.description, 1000) || !count(p.characters, 120000) || !Array.isArray(p.sections) || !p.sections.length || p.sections.length > SITE_IMPORT_MAX_SECTIONS || !Array.isArray(p.images) || p.images.length > 50 || !Array.isArray(p.emails) || p.emails.length > 20 || !p.emails.every(v => text(v, 254)) || !Array.isArray(p.phones) || p.phones.length > 20 || !p.phones.every(v => text(v, 40)) || !object(p.palette)) return invalid();
    const sections = p.sections.map(s => { if (!object(s) || !id(s.id) || !text(s.title, 60000) || !Array.isArray(s.paragraphs) || !s.paragraphs.every(v => text(v, 60000)) || !Array.isArray(s.items) || !s.items.every(v => text(v, 60000)) || !count(s.characters, 120000) || !SITE_IMPORT_TARGETS.includes(s.suggestedTarget as never)) return invalid(); return { id: s.id, title: s.title, paragraphs: [...s.paragraphs] as string[], items: [...s.items] as string[], characters: Number(s.characters), suggestedTarget: s.suggestedTarget as SiteImportPage["sections"][number]["suggestedTarget"] }; });
    const images = p.images.map(v => { if (!object(v) || v.path !== null && !path(v.path) || !text(v.alt, 200) || typeof v.external !== "boolean") return invalid(); return { path: v.path as string | null, alt: v.alt, external: v.external }; });
    const palette: SiteImportPage["palette"] = {}; for (const key of ["background", "surface", "text", "accent"] as const) if (p.palette[key] !== undefined) { if (typeof p.palette[key] !== "string" || !/^#[a-f0-9]{6}$/iu.test(p.palette[key] as string)) return invalid(); palette[key] = p.palette[key] as string; }
    const language = p.language === null || ["fr", "en", "de", "es", "it", "nl", "pt", "th", "zh"].includes(String(p.language)) ? p.language as SiteImportLanguage | null : invalid();
    return { id: p.id, path: p.path, title: p.title, description: p.description, language, sections, characters: Number(p.characters), images, emails: [...p.emails] as string[], phones: [...p.phones] as string[], palette, issues: issues(p.issues) };
  });
  let encodedBytes = 0;
  const assets: SiteImportAsset[] = value.assets.map(a => {
    if (!object(a) || !id(a.id) || !path(a.path) || !count(a.bytes, 8 * 1024 * 1024) || typeof a.sha256 !== "string" || !/^[a-f0-9]{64}$/u.test(a.sha256) || !["image/jpeg", "image/png", "image/webp", "image/avif"].includes(String(a.mimeType))) return invalid();
    let normalized: SiteImportAsset["normalized"] = null;
    if (a.normalized !== null) {
      const n = a.normalized; if (!object(n) || typeof n.base64 !== "string" || !n.base64 || !/^[A-Za-z0-9+/]*={0,2}$/u.test(n.base64) || n.base64.length % 4 !== 0 || !count(n.width, 4096) || !n.width || !count(n.height, 4096) || !n.height) return invalid();
      encodedBytes += n.base64.length; if (encodedBytes > Math.ceil(SITE_IMPORT_MAX_ASSET_RESPONSE_BYTES / 3) * 4 + 128) return invalid();
      normalized = { base64: n.base64, width: Number(n.width), height: Number(n.height) };
    }
    return { id: a.id, path: a.path, bytes: Number(a.bytes), sha256: a.sha256, mimeType: a.mimeType as SiteImportAsset["mimeType"], normalized };
  });
  if (new Set(pages.map(p => p.id)).size !== pages.length || new Set(assets.map(a => a.id)).size !== assets.length) return invalid();
  return { version: 1, sourceName: value.sourceName, sourceHash: value.sourceHash, sourceKind: value.sourceKind as "html" | "zip", entryCount: Number(value.entryCount), expandedBytes: Number(value.expandedBytes), pages, assets, issues: issues(value.issues) };
}
export function validateSiteImportFile(file: File): void {
  if (!/\.(?:html?|zip)$/iu.test(file.name)) throw new SiteImportClientError("SITE_IMPORT_UNSUPPORTED_FILE");
  if (!file.size) throw new SiteImportClientError("SITE_IMPORT_EMPTY_FILE");
  if (file.size > (/\.zip$/iu.test(file.name) ? SITE_IMPORT_MAX_UPLOAD_BYTES : SITE_IMPORT_MAX_HTML_BYTES)) throw new SiteImportClientError("SITE_IMPORT_FILE_TOO_LARGE");
}
export function initialSiteImportMapping(analysis: SiteImportAnalysis): SiteImportMapping {
  return { version: 1, sourceHash: analysis.sourceHash, createdAt: new Date().toISOString(), title: Array.from(analysis.pages[0].title).slice(0, 60).join(""),
    choices: analysis.pages.flatMap(page => page.sections.map(section => ({ pageId: page.id, sectionId: section.id, target: section.suggestedTarget }))), assetChoices: analysis.assets.map(asset => ({ assetId: asset.id, include: !!asset.normalized })),
    language: analysis.pages.find(page => page.language)?.language || "fr", acknowledgements: { adaptation: false, omissions: false, contact: false }, contact: { email: analysis.pages.flatMap(page => page.emails)[0] || null, phone: analysis.pages.flatMap(page => page.phones)[0] || null } };
}
export async function requestSiteFileImport({ accountId, file, action, mapping, signal }: { accountId: string; file: File; action: "analyze" | "convert"; mapping?: SiteImportMapping; signal: AbortSignal }): Promise<SiteImportAnalysis | SiteImportConversionResult<SiteGeneratedProject>> {
  validateSiteImportFile(file); signal.throwIfAborted(); const form = new FormData(); form.set("file", file); form.set("action", action); if (mapping) form.set("mapping", JSON.stringify(mapping));
  const response = await fetch("/api/sites/import", { method: "POST", credentials: "include", cache: "no-store", headers: { "X-Inrcy-Account-Id": accountId }, body: form, signal });
  const raw: unknown = await response.json().catch(() => null); signal.throwIfAborted();
  if (!response.ok) throw new SiteImportClientError(object(raw) && typeof raw.code === "string" && /^[A-Z_]{1,80}$/u.test(raw.code) ? raw.code : "SITE_UNAVAILABLE");
  if (!object(raw) || raw.ok !== true || raw.accountId !== accountId) return invalid();
  if (action === "analyze") return parseSiteImportAnalysis((raw as unknown as SiteImportAnalysisResult).analysis);
  const project = parseGeneratedSite(raw.project);
  const chosen = mapping?.assetChoices.filter(item => item.include).map(item => item.assetId);
  if (!project || !mapping || !chosen || project.importSource?.accountId !== accountId || project.importSource.sourceHash !== mapping.sourceHash || project.importSource.projectId !== project.id
    || raw.sourceHash !== mapping.sourceHash || !Array.isArray(raw.selectedAssetIds) || !raw.selectedAssetIds.every(id)
    || chosen.length !== raw.selectedAssetIds.length || !raw.selectedAssetIds.every((assetId,index) => assetId === chosen[index])
    || ![raw.retainedSections, raw.omittedSections, raw.retainedCharacters, raw.omittedCharacters, raw.omittedAssets].every(v => count(v, 1200000))) return invalid();
  return { ok: true, accountId, project, sourceHash: raw.sourceHash as string, selectedAssetIds: [...raw.selectedAssetIds] as string[], retainedSections: Number(raw.retainedSections), omittedSections: Number(raw.omittedSections), retainedCharacters: Number(raw.retainedCharacters), omittedCharacters: Number(raw.omittedCharacters), omittedAssets: Number(raw.omittedAssets) };
}
export function siteImportAssetFile(asset: SiteImportAsset): File {
  if (!asset.normalized) throw new SiteImportClientError("SITE_IMPORT_INVALID_FILE");
  const decoded = atob(asset.normalized.base64), bytes = Uint8Array.from(decoded, value => value.charCodeAt(0));
  return new File([bytes], `${asset.id}.webp`, { type: "image/webp" });
}
