"use client";
import { AI_MEDIA_GENERATION_STREAM_TYPE, readAiMediaGenerationResponse } from "@/lib/aiMediaGenerationTransport";
import type { SiteGeneratedImage, SiteGeneratedProject } from "@/lib/sites/generationContracts";
import type { SiteImageLibraryResult, SiteImagePreparationResult, SiteImageSlot } from "@/lib/sites/imageContracts";
import { isApprovedSiteImageUrl, SITE_IMAGE_UUID } from "@/lib/sites/siteImagePolicy";
import { uploadFileToMediaLibrary } from "@/lib/mediaLibraryUploadClient";

const object = (value: unknown): Record<string, unknown> | null => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
export class SiteImagesRequestError extends Error { constructor(readonly code: string) { super(code); } }
function failure(body: unknown): never {
  const code = object(body)?.code;
  throw new SiteImagesRequestError(typeof code === "string" && /^[A-Z_a-z0-9]{1,100}$/u.test(code) ? code : "SITE_IMAGE_UNAVAILABLE");
}
const imageAlt = (value: unknown): value is string => typeof value === "string" && value.length <= 200 && Boolean(value.trim()) && !/[<>\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(value);
export function parseSiteImage(value: unknown, accountId: string): SiteGeneratedImage | null {
  const data = object(value);
  if (!data || typeof data.id !== "string" || !SITE_IMAGE_UUID.test(data.id) || !isApprovedSiteImageUrl(data.url, { accountId, imageId: data.id })
    || !imageAlt(data.alt) || !["ai", "upload"].includes(String(data.source))
    || ![data.width, data.height].every(dimension => Number.isSafeInteger(dimension) && Number(dimension) >= 1 && Number(dimension) <= 1920)) return null;
  return { id: data.id, url: data.url, alt: data.alt.trim(), width: Number(data.width), height: Number(data.height), source: data.source as "ai" | "upload" };
}
export function replaceSiteImage(project: SiteGeneratedProject, image: SiteGeneratedImage, slot: SiteImageSlot): SiteGeneratedProject {
  const hero = project.visuals?.hero ?? null, gallery = project.visuals?.gallery ?? [];
  if (slot === "hero") return { ...project, visuals: { hero: image, gallery: gallery.filter(item => item.id !== image.id) } };
  const next = gallery.filter(item => item.id !== image.id);
  if (next.length >= 49) throw new SiteImagesRequestError("SITE_IMAGE_GALLERY_FULL");
  return { ...project, visuals: { hero: hero?.id === image.id ? null : hero, gallery: [...next, image] } };
}
function headers(accountId: string) { return { "Content-Type": "application/json", "X-Inrcy-Account-Id": accountId }; }
async function json(response: Response) { const result: unknown = await response.json().catch(() => null); if (!response.ok || object(result)?.ok !== true) failure(result); return object(result)!; }
export async function fetchSiteImageLibrary(accountId: string, offset: number, signal: AbortSignal): Promise<SiteImageLibraryResult> {
  const body = await json(await fetch(`/api/sites/images?offset=${offset}`, { credentials: "include", cache: "no-store", headers: headers(accountId), signal }));
  if (body.accountId !== accountId || !Array.isArray(body.items) || body.items.length > 4 || !(body.nextOffset === null || Number.isSafeInteger(body.nextOffset))) failure(null);
  for (const raw of body.items) {
    const item = object(raw);
    if (!item || typeof item.id !== "string" || !SITE_IMAGE_UUID.test(item.id) || typeof item.title !== "string" || item.title.length > 180
      || typeof item.previewUrl !== "string" || !new RegExp(`^/api/media-library/items/${item.id}/content\\?token=[A-Za-z0-9_-]+$`, "u").test(item.previewUrl)) failure(null);
  }
  return body as unknown as SiteImageLibraryResult;
}
export async function selectSiteImageClient(accountId: string, mediaId: string, alt: string, signal: AbortSignal, acceptGenerated = false): Promise<SiteGeneratedImage> {
  const body = await json(await fetch("/api/sites/images", { method: "POST", credentials: "include", cache: "no-store", headers: headers(accountId), signal,
    body: JSON.stringify({ mediaId, alt, acceptGenerated }) }));
  const image = parseSiteImage(body.image, accountId);
  if (body.accountId !== accountId || !image) failure(null);
  return image;
}
export async function uploadSiteImageClient(accountId: string, file: File, alt: string, signal: AbortSignal): Promise<SiteGeneratedImage> {
  if (!file.size || file.size > 12 * 1024 * 1024) throw new SiteImagesRequestError("SITE_IMAGE_TOO_LARGE");
  if (!["image/jpeg", "image/png", "image/webp", "image/avif"].includes(file.type)) throw new SiteImagesRequestError("SITE_IMAGE_INVALID_FILE");
  const item = await uploadFileToMediaLibrary(file, { accountId, signal, source: "site_upload", title: alt, tags: ["site-web"] });
  if (typeof item.id !== "string" || !SITE_IMAGE_UUID.test(item.id)) failure(null);
  return selectSiteImageClient(accountId, item.id, alt, signal);
}
export function parseSiteImagePreparation(value: unknown, accountId: string): SiteImagePreparationResult | null {
  const body = object(value), request = object(body?.request), quote = object(body?.quote);
  if (!body || body.ok !== true || body.accountId !== accountId || !request || !quote || !imageAlt(body.suggestedAlt)
    || typeof request.requestId !== "string" || !SITE_IMAGE_UUID.test(request.requestId) || request.source !== "studio" || request.creationMode !== "free"
    || request.operation !== "generate" || request.kind !== "image" || request.imageEngine !== "flux" || request.format !== "landscape"
    || typeof request.freePrompt !== "string" || request.freePrompt.length > 6000 || !request.freePrompt.trim() || request.useBusinessDna !== true
    || request.withText !== false || request.logoMode !== "none" || !Array.isArray(request.inspirationImages) || request.inspirationImages.length
    || !Number.isSafeInteger(quote.credits) || Number(quote.credits) < 1 || Number(quote.credits) > 1000
    || !Number.isSafeInteger(quote.remaining) || Number(quote.remaining) < Number(quote.credits)
    || typeof quote.tariffVersion !== "string" || quote.tariffVersion.length > 100 || typeof quote.quoteId !== "string" || !/^[a-f0-9]{64}$/u.test(quote.quoteId)
    || request.expectedCredits !== quote.credits || request.creditQuoteId !== quote.quoteId || request.creditTariffVersion !== quote.tariffVersion) return null;
  // Persist only the controls needed by the existing Studio ingress, never hidden or reference state.
  return { ok: true, accountId, suggestedAlt: body.suggestedAlt as string, quote: quote as unknown as SiteImagePreparationResult["quote"],
    request: { requestId: request.requestId, source: "studio", operation: "generate", creationMode: "free", kind: "image", imageEngine: "flux", format: "landscape",
      freePrompt: request.freePrompt, useBusinessDna: true, withText: false, logoMode: "none", inspirationImages: [],
      expectedCredits: Number(quote.credits), creditTariffVersion: quote.tariffVersion, creditQuoteId: quote.quoteId } as SiteImagePreparationResult["request"] };
}
export async function prepareSiteImageClient(accountId: string, project: SiteGeneratedProject, slot: SiteImageSlot, direction: string, signal: AbortSignal): Promise<SiteImagePreparationResult> {
  const result = await json(await fetch("/api/sites/images/prepare", { method: "POST", credentials: "include", cache: "no-store", headers: headers(accountId), signal,
    body: JSON.stringify({ project, slot, direction, requestId: crypto.randomUUID() }) }));
  const parsed = parseSiteImagePreparation(result, accountId); if (!parsed) failure(null); return parsed;
}
/** Same immutable Studio request ID on a retry: the existing server owns quota and replay. */
export async function generateSiteImageClient(accountId: string, preparation: SiteImagePreparationResult, signal: AbortSignal): Promise<string> {
  const response = await fetch("/api/media-generation/generate", { method: "POST", credentials: "include", cache: "no-store", signal,
    headers: { ...headers(accountId), Accept: AI_MEDIA_GENERATION_STREAM_TYPE }, body: JSON.stringify({ ...preparation.request, contractVersion: 4 }) });
  const result = await readAiMediaGenerationResponse(response, () => undefined), body = object(result.payload), item = object(body?.item);
  if (!result.ok || body?.ok !== true) failure(result.payload);
  if (!item || item.media_type !== "image" || typeof item.id !== "string" || !SITE_IMAGE_UUID.test(item.id)) failure(null);
  return item.id;
}
export function siteImagePendingKey(accountId: string, projectId: string): string { return `inrcy.site-images.pending.v1:${accountId}:${projectId}`; }
