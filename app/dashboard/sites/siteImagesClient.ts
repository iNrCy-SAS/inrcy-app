"use client";
import { readAiMediaGenerationResponse } from "@/lib/aiMediaGenerationTransport";
import type { SiteGeneratedImage, SiteGeneratedProject } from "@/lib/sites/generationContracts";
import type { SiteImageLibraryResult, SiteImagePreparationResult, SiteImagePrintVersion, SiteImageSlot } from "@/lib/sites/imageContracts";
import { isApprovedSiteImageUrl, SITE_IMAGE_UUID } from "@/lib/sites/siteImagePolicy";
import { SITE_EDIT_CREDITS } from "@/lib/sites/siteCreditPricing";
import { uploadFileToMediaLibrary } from "@/lib/mediaLibraryUploadClient";

const object = (value: unknown): Record<string, unknown> | null => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
export class SiteImagesRequestError extends Error { constructor(readonly code: string) { super(code); } }
function failure(body: unknown): never {
  const code = object(body)?.code;
  throw new SiteImagesRequestError(typeof code === "string" && /^[A-Z_a-z0-9]{1,100}$/u.test(code) ? code : "SITE_IMAGE_UNAVAILABLE");
}
/** Only an explicit pre-operation rate refusal is safe to retry. Unknown transport outcomes are terminal here. */
async function siteImageFetch(url:string,init:RequestInit,signal:AbortSignal,rateCode:"rate_limit_burst"|"ai_media_generation_burst"):Promise<Response>{
 let retries=0,waited=0;
 for(;;){
  signal.throwIfAborted();const response=await fetch(url,init);
  if(response.status!==429||retries>=2)return response;
  const raw:unknown=await response.clone().json().catch(()=>null),body=object(raw);
  if(!body||body.code!==rateCode||body.error_code!==undefined&&body.error_code!==rateCode)return response;
  const header=response.headers.get("Retry-After");if(!header)return response;
  const seconds=/^\d+(?:\.\d+)?$/u.test(header.trim())?Number(header):null;
  const requested=seconds===null?Date.parse(header)-Date.now():seconds*1000;
  // Sites mutation and Studio guards both use ten-minute windows. Never retry earlier than the refusal.
  const maximum=605000,delay=Math.max(250,Math.ceil(requested));
  if(!Number.isFinite(requested)||delay>maximum||waited+delay>maximum*2)return response;
  await new Promise<void>((resolve,reject)=>{
   const aborted=()=>{clearTimeout(timer);signal.removeEventListener("abort",aborted);reject(signal.reason??new DOMException("Aborted","AbortError"));};
   const timer=setTimeout(()=>{signal.removeEventListener("abort",aborted);resolve();},delay);
   signal.addEventListener("abort",aborted,{once:true});if(signal.aborted)aborted();
  });
  waited+=delay;retries++;
 }
}
const imageAlt = (value: unknown): value is string => typeof value === "string" && value.length <= 200 && Boolean(value.trim()) && !/[<>\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(value);
export function parseSiteImage(value: unknown, accountId: string): SiteGeneratedImage | null {
  const data = object(value);
  if (!data || typeof data.id !== "string" || !SITE_IMAGE_UUID.test(data.id) || !isApprovedSiteImageUrl(data.url, { accountId, imageId: data.id })
    || !imageAlt(data.alt) || !["ai", "upload"].includes(String(data.source))
    || ![data.width, data.height].every(dimension => Number.isSafeInteger(dimension) && Number(dimension) >= 1 && Number(dimension) <= 1920)) return null;
  if (data.logoSurface !== undefined && (data.source !== "upload" || typeof data.logoSurface !== "string" || !/^#[a-f0-9]{6}$/iu.test(data.logoSurface))) return null;
  return { id: data.id, url: data.url, alt: data.alt.trim(), width: Number(data.width), height: Number(data.height), source: data.source as "ai" | "upload",
    ...(typeof data.logoSurface === "string" ? { logoSurface: data.logoSurface } : {}) };
}
export function replaceSiteImage(project: SiteGeneratedProject, image: SiteGeneratedImage, slot: SiteImageSlot): SiteGeneratedProject {
  const hero = project.visuals?.hero ?? null, gallery = project.visuals?.gallery ?? [];
  if (slot === "hero") {
    const updated = hero && hero.id !== image.id ? remapSiteBlockImage(project, hero.id, image.id) : project;
    return { ...updated, visuals: { ...project.visuals, hero: image, gallery: gallery.filter(item => item.id !== image.id) } };
  }
  const next = gallery.filter(item => item.id !== image.id);
  if (next.length >= 49) throw new SiteImagesRequestError("SITE_IMAGE_GALLERY_FULL");
  return { ...project, visuals: { ...project.visuals, hero: hero?.id === image.id ? null : hero, gallery: [...next, image] } };
}
function remapSiteBlockImage(project: SiteGeneratedProject, previous: string, replacement?: string): SiteGeneratedProject {
  const pages = project.pages.map(page => {
    if (!page.sections.some(section => section.presentation?.imageIds?.includes(previous))) return page;
    return { ...page, sections: page.sections.map(section => {
      const ids = section.presentation?.imageIds;
      if (!ids?.includes(previous)) return section;
      const imageIds = [...new Set(ids.flatMap(id => id !== previous ? [id] : replacement ? [replacement] : []))];
      return { ...section, presentation: { ...section.presentation, imageIds } };
    }) };
  });
  return { ...project, pages };
}
export function removeSiteImage(project: SiteGeneratedProject, imageId: string): SiteGeneratedProject {
  const visuals = project.visuals;
  if (!visuals) return project;
  return { ...remapSiteBlockImage(project,imageId), visuals: {
    ...visuals, hero: visuals.hero?.id === imageId ? null : visuals.hero, gallery: visuals.gallery.filter(image => image.id !== imageId),
  } };
}
/** Changing the opening photo keeps both photos available and leaves all explicit block choices intact. */
export function promoteSiteGalleryImage(project: SiteGeneratedProject, imageId: string): SiteGeneratedProject {
  const visuals = project.visuals, image = visuals?.gallery.find(item => item.id === imageId);
  if (!visuals || !image) return project;
  const gallery = visuals.gallery.flatMap(item => item.id !== imageId ? [item] : visuals.hero ? [visuals.hero] : []);
  return { ...project, visuals: { ...visuals, hero: image, gallery } };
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
  const body = await json(await siteImageFetch("/api/sites/images", { method: "POST", credentials: "include", cache: "no-store", headers: headers(accountId), signal,
    body: JSON.stringify({ mediaId, alt, acceptGenerated }) },signal,"rate_limit_burst"));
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
  const funded = quote?.funding === "included" || quote?.funding === "edits";
  const validPrice = funded ? (quote!.unlimited === undefined || quote!.unlimited === true && quote!.funding === "edits")
    && (quote!.funding === "included" || quote!.unlimited === true
      ? quote!.credits === 0 : quote!.credits === 1 || quote!.credits === SITE_EDIT_CREDITS)
    && typeof body?.imageGrant === "string" && /^s2\.[A-Za-z0-9_-]{1,950}\.[a-f0-9]{64}$/.test(body.imageGrant)
    && Number.isSafeInteger(request?.expectedCredits) && Number(request?.expectedCredits) > 0 && Number(request?.expectedCredits) <= 1000
    : quote?.funding === undefined && quote?.unlimited === undefined && (body?.imageGrant === undefined || typeof body.imageGrant === "string" && /^s1\.[a-f0-9]{64}\.[a-f0-9]{64}$/.test(body.imageGrant))
    && Number.isSafeInteger(quote?.credits) && Number(quote?.credits) >= 1 && Number(quote?.credits) <= 1000
    && Number.isSafeInteger(quote?.remaining) && Number(quote?.remaining) >= Number(quote?.credits) && request?.expectedCredits === quote?.credits;
  if (!body || body.ok !== true || body.accountId !== accountId || !request || !quote || !imageAlt(body.suggestedAlt)
    || !validPrice
    || typeof request.requestId !== "string" || !SITE_IMAGE_UUID.test(request.requestId) || request.source !== "studio" || request.creationMode !== "free"
    || request.operation !== "generate" || request.kind !== "image" || request.imageEngine !== "flux" || request.format !== "landscape"
    || typeof request.freePrompt !== "string" || request.freePrompt.length > 6000 || !request.freePrompt.trim() || request.useBusinessDna !== true
    || request.withText !== false || request.logoMode !== "none" || !Array.isArray(request.inspirationImages) || request.inspirationImages.length
    || typeof quote.tariffVersion !== "string" || quote.tariffVersion.length > 100 || typeof quote.quoteId !== "string" || !/^[a-f0-9]{64}$/u.test(quote.quoteId)
    || request.creditQuoteId !== quote.quoteId || request.creditTariffVersion !== quote.tariffVersion) return null;
  // Persist only the controls needed by the existing Studio ingress, never hidden or reference state.
  return { ok: true, accountId, ...(body.imageGrant ? { imageGrant: body.imageGrant as string } : {}), suggestedAlt: body.suggestedAlt as string, quote: quote as unknown as SiteImagePreparationResult["quote"],
    request: { requestId: request.requestId, source: "studio", operation: "generate", creationMode: "free", kind: "image", imageEngine: "flux", format: "landscape",
      freePrompt: request.freePrompt, useBusinessDna: true, withText: false, logoMode: "none", inspirationImages: [],
      expectedCredits: Number(request.expectedCredits), creditTariffVersion: quote.tariffVersion, creditQuoteId: quote.quoteId } as SiteImagePreparationResult["request"] };
}
export async function prepareSiteImageClient(accountId: string, project: SiteGeneratedProject, slot: SiteImageSlot, direction: string, signal: AbortSignal, requestId?:string, collectionIndex?:number, photoFunding?:"included" | "edits", printVersion?:SiteImagePrintVersion): Promise<SiteImagePreparationResult> {
  if(requestId!==undefined&&!SITE_IMAGE_UUID.test(requestId))failure(null);
  const result = await json(await siteImageFetch("/api/sites/images/prepare", { method: "POST", credentials: "include", cache: "no-store", headers: headers(accountId), signal,
    body: JSON.stringify({ project, slot, direction, requestId: requestId??crypto.randomUUID(), collectionIndex, photoFunding, printVersion }) },signal,"rate_limit_burst"));
  const parsed = parseSiteImagePreparation(result, accountId); if (!parsed) failure(null); return parsed;
}
/** Same immutable Studio request ID on a retry: the existing server owns quota and replay. */
export async function generateSiteImageClient(accountId: string, preparation: SiteImagePreparationResult, signal: AbortSignal, requireUnlimited = false): Promise<string> {
  const funding = preparation.quote.funding;
  const response = await siteImageFetch(funding ? "/api/sites/images/generate" : "/api/media-generation/generate", {
    method: "POST", credentials: "include", cache: "no-store", signal,
    headers: { ...headers(accountId), Accept: "application/json",
      ...(requireUnlimited && funding === "edits" ? { "X-Inrcy-Site-Photo-Unlimited": "1" } : {}),
      ...(!funding ? { "X-Inrcy-Site-Image-Recovery": "1" } : {}),
      ...(preparation.imageGrant ? { "X-Inrcy-Site-Image-Grant": preparation.imageGrant } : {}) },
    body: JSON.stringify({ ...preparation.request, contractVersion: 4 })
  },signal,funding ? "rate_limit_burst" : "ai_media_generation_burst");
  const result = await readAiMediaGenerationResponse(response, () => undefined), body = object(result.payload), item = object(body?.item);
  if (!result.ok || body?.ok !== true) failure(result.payload);
  if (!item || item.media_type !== "image" || typeof item.id !== "string" || !SITE_IMAGE_UUID.test(item.id)) failure(null);
  return item.id;
}
export function siteImagePendingKey(accountId: string, projectId: string): string { return `inrcy.site-images.pending.v1:${accountId}:${projectId}`; }

/** Loads only a server-normalized current account logo, never a private ADN URL. */
export async function fetchSiteBrandLogoClient(accountId: string, signal: AbortSignal): Promise<SiteGeneratedImage | null> {
  const body = await json(await siteImageFetch("/api/sites/creation/logo", { method: "POST", credentials: "include", cache: "no-store", headers: headers(accountId), signal, body: "{}" },signal,"rate_limit_burst"));
  if (body.accountId !== accountId || !("logo" in body)) failure(null);
  if (body.logo === null) return null;
  const logo = parseSiteImage(body.logo, accountId);
  if (!logo || logo.source !== "upload") failure(null);
  return logo;
}
