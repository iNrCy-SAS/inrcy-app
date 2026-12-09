/** Browser-safe import contract. Uploaded code and arbitrary remote URLs never belong in a project. */
export const SITE_IMPORT_MAX_UPLOAD_BYTES = 3 * 1024 * 1024;
export const SITE_IMPORT_MAX_ENTRIES = 200;
export const SITE_IMPORT_MAX_PAGES = 20;
export const SITE_IMPORT_MAX_ENTRY_BYTES = 8 * 1024 * 1024;
export const SITE_IMPORT_MAX_EXPANDED_BYTES = 32 * 1024 * 1024;
export const SITE_IMPORT_MAX_HTML_BYTES = 512 * 1024;
export const SITE_IMPORT_MAX_CSS_BYTES = 256 * 1024;
export const SITE_IMPORT_MAX_HTML_NODES = 30_000;
export const SITE_IMPORT_MAX_SECTIONS = 80;
export const SITE_IMPORT_MAX_TEXT_CHARS = 60_000;
export const SITE_IMPORT_MAX_TOTAL_TEXT_CHARS = 120_000;
export const SITE_IMPORT_MAX_ASSETS = 20;
export const SITE_IMPORT_MAX_ASSET_RESPONSE_BYTES = 2 * 1024 * 1024;
export const SITE_IMPORT_ACCEPT = ".html,.htm,.zip,text/html,application/zip,application/x-zip-compressed";
export const SITE_IMPORT_TARGETS = ["home", "services", "about", "approach", "faq", "contact"] as const;
export type SiteImportTarget = typeof SITE_IMPORT_TARGETS[number];
export type SiteImportLanguage = "fr" | "en" | "de" | "es" | "it" | "nl" | "pt" | "th" | "zh";
export type SiteImportIssueCode = "scripts_ignored" | "styles_adapted" | "forms_require_setup" | "embeds_ignored" | "external_resources_ignored" | "links_adapted" | "navigation_adapted" | "unsupported_files_ignored" | "missing_images" | "images_unavailable" | "metadata_adapted" | "empty_page";
export type SiteImportIssue = { code: SiteImportIssueCode; count: number; path: string | null };
export type SiteImportSection = { id: string; title: string; paragraphs: string[]; items: string[]; characters: number; suggestedTarget: SiteImportTarget };
export type SiteImportPage = {
  id: string; path: string; title: string; description: string; language: SiteImportLanguage | null;
  sections: SiteImportSection[]; characters: number; images: { path: string | null; alt: string; external: boolean }[];
  emails: string[]; phones: string[]; palette: Partial<Record<"background" | "surface" | "text" | "accent", string>>;
  issues: SiteImportIssue[];
};
export type SiteImportAsset = { id: string; path: string; bytes: number; sha256: string; mimeType: "image/jpeg" | "image/png" | "image/webp" | "image/avif";
  /** Only server-normalized WebP bytes. Not a stored public URL or a publication right. */
  normalized: { base64: string; width: number; height: number } | null };
export type SiteImportAnalysis = { version: 1; sourceName: string; sourceHash: string; sourceKind: "html" | "zip"; entryCount: number; expandedBytes: number;
  pages: SiteImportPage[]; assets: SiteImportAsset[]; issues: SiteImportIssue[] };
export type SiteImportMapping = { version: 1; sourceHash: string; createdAt: string; title: string;
  /** Exactly one explicit decision per extracted section, including sections deliberately omitted. */
  choices: { pageId: string; sectionId: string; target: SiteImportTarget | "skip" }[];
  assetChoices: { assetId: string; include: boolean }[];
  acknowledgements: { adaptation: boolean; omissions: boolean; contact: boolean };
  contact: { email: string | null; phone: string | null }; language: SiteImportLanguage };
export type SiteImportAnalysisResult = { ok: true; accountId: string; analysis: SiteImportAnalysis };
export type SiteImportConversionResult<Project = unknown> = { ok: true; accountId: string; project: Project; sourceHash: string;
  retainedSections: number; omittedSections: number; retainedCharacters: number; omittedCharacters: number; selectedAssetIds: string[]; omittedAssets: number };
export function siteImportStorageKey(actorAccountKey: string | null): string | null { return actorAccountKey ? `${actorAccountKey}:site-file-import:v1` : null; }
