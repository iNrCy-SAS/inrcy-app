import type { SiteGeneratedImage } from "./generationContracts";

export type SiteImageSlot = "hero" | "gallery";
/** Version of the illustration brief captured before automatic generation. */
export type SiteImagePrintVersion = 1 | 2;
export function isSiteImagePrintVersion(value: unknown): value is SiteImagePrintVersion {
  return value === 1 || value === 2;
}
export type SiteImageLibraryItem = { id: string; title: string; previewUrl: string; width: number | null; height: number | null };
export type SiteImageLibraryResult = { ok: true; accountId: string; items: SiteImageLibraryItem[]; nextOffset: number | null };
export type SiteImageSelectionResult = { ok: true; accountId: string; image: SiteGeneratedImage };
export type SiteImageGenerationInput = {
  requestId: string; source: "studio"; operation: "generate"; creationMode: "free"; kind: "image"; imageEngine: "flux"; format: "landscape";
  freePrompt: string; useBusinessDna: true; withText: false; logoMode: "none"; inspirationImages: [];
  expectedCredits: number; creditTariffVersion: string; creditQuoteId: string;
};
export type SiteImagePreparationResult = {
  ok: true; accountId: string; request: SiteImageGenerationInput; suggestedAlt: string; imageGrant?: string;
  quote: { credits: number; remaining?: number; unlimited?: true; funding?: "included" | "edits"; tariffVersion: string; quoteId: string };
};
export type SiteImageErrorCode = "SITE_IMAGE_INVALID_REQUEST" | "SITE_IMAGE_NOT_FOUND" | "SITE_IMAGE_INVALID_FILE"
  | "SITE_IMAGE_TOO_LARGE" | "SITE_IMAGE_UNAVAILABLE" | "SITE_IMAGE_QUOTA_UNAVAILABLE" | "SITE_IMAGE_QUOTA_REACHED" | "SITE_IMAGE_INVALID_VIDEO";
