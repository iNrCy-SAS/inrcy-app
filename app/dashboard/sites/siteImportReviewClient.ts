import { SITE_IMPORT_MAX_ASSETS, SITE_IMPORT_MAX_ENTRIES, SITE_IMPORT_MAX_PAGES, SITE_IMPORT_MAX_SECTIONS, SITE_IMPORT_TARGETS, type SiteImportAnalysis, type SiteImportMapping } from "@/lib/sites/siteImportContracts";
import type { SiteGeneratedImage } from "@/lib/sites/generationContracts";
import { parseSiteImage } from "./siteImagesClient";

/** Reattach the original file to recover its decisions. Source bytes and signed upload tickets never enter this record. */
export type SiteImportReview = { accountId: string; sourceName: string; mapping: SiteImportMapping; projectId: string | null; uploads: Record<string, SiteGeneratedImage> };
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const plain = (value: unknown, limit: number): value is string => typeof value === "string" && value.length <= limit && !/[<>\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(value);
const id = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{24}$/u.test(value);

export function readSiteImportReview(raw: string | null, accountId: string): SiteImportReview | null {
  if (!raw || raw.length > 420000) return null;
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return null; }
  if (!object(value) || value.accountId !== accountId || !plain(value.sourceName, 180) || !object(value.mapping) || !object(value.uploads)
    || !(value.projectId === null || typeof value.projectId === "string" && /^import-[a-f0-9]{32}$/u.test(value.projectId))) return null;
  const m = value.mapping;
  if (m.version !== 1 || typeof m.sourceHash !== "string" || !/^[a-f0-9]{64}$/u.test(m.sourceHash) || !plain(m.title,120)
    || !plain(m.createdAt,40) || !Number.isFinite(Date.parse(m.createdAt)) || !["fr","en","de","es","it","nl","pt","th","zh"].includes(String(m.language))
    || !object(m.contact) || !(m.contact.email === null || plain(m.contact.email,254)) || !(m.contact.phone === null || plain(m.contact.phone,40))
    || !object(m.acknowledgements) || !["adaptation","contact","omissions"].every(key => typeof (m.acknowledgements as Record<string,unknown>)[key] === "boolean")
    || !Array.isArray(m.choices) || m.choices.length > SITE_IMPORT_MAX_PAGES * SITE_IMPORT_MAX_SECTIONS || !m.choices.every(c => object(c) && id(c.pageId) && id(c.sectionId) && [...SITE_IMPORT_TARGETS,"skip"].includes(String(c.target)))
    || !Array.isArray(m.assetChoices) || m.assetChoices.length > SITE_IMPORT_MAX_ENTRIES || !m.assetChoices.every(c => object(c) && id(c.assetId) && typeof c.include === "boolean")) return null;
  const uploads: Record<string, SiteGeneratedImage> = {};
  if (Object.keys(value.uploads).length > SITE_IMPORT_MAX_ASSETS) return null;
  for (const [assetId, rawImage] of Object.entries(value.uploads)) {
    const image = parseSiteImage(rawImage, accountId);
    if (!id(assetId) || !image || image.source !== "upload") return null;
    uploads[assetId] = image;
  }
  return {accountId, sourceName:value.sourceName, mapping:m as unknown as SiteImportMapping, projectId:value.projectId, uploads};
}

export function matchingSiteImportReview(review: SiteImportReview | null, analysis: SiteImportAnalysis) {
  if (!review || review.mapping.sourceHash !== analysis.sourceHash) return null;
  const decisions = new Set(review.mapping.choices.map(c => c.pageId + ":" + c.sectionId));
  const assets = new Set(review.mapping.assetChoices.map(c => c.assetId));
  const sections = analysis.pages.flatMap(p => p.sections.map(s => p.id + ":" + s.id));
  if (decisions.size !== sections.length || review.mapping.choices.length !== sections.length || !sections.every(key => decisions.has(key))
    || assets.size !== analysis.assets.length || review.mapping.assetChoices.length !== assets.size || !analysis.assets.every(asset => assets.has(asset.id))) return null;
  return review;
}
