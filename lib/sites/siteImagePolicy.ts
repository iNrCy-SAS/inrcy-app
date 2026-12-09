/** Only this application's durable, server-created, raster site assets are renderable. */
export const SITE_IMAGE_ORIGIN = "https://jksufvtiyoexnouzlpdp.supabase.co";
export const SITE_IMAGE_BUCKET = "booster";
export const SITE_IMAGE_MAX_BYTES = 12 * 1024 * 1024;
export const SITE_IMAGE_OUTPUT_MAX_BYTES = 2 * 1024 * 1024;
export const SITE_IMAGE_MAX_DIMENSION = 1920;
export const SITE_IMAGE_GALLERY_LIMIT = 49;
export const SITE_CREATE_MEDIA_IMAGES_LIMIT = 50;
export const SITE_IMAGE_UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu;
export const SITE_VIDEO_MAX_BYTES = 50 * 1024 * 1024;
export const SITE_VIDEO_MAX_SECONDS = 90;
export function siteVideoStoragePath(accountId: string, videoId: string): string {
  return siteImageStoragePath(accountId, videoId).replace(/\.webp$/u, ".mp4");
}
export function siteVideoPublicUrl(accountId: string, videoId: string): string {
  return `${SITE_IMAGE_ORIGIN}/storage/v1/object/public/${SITE_IMAGE_BUCKET}/${siteVideoStoragePath(accountId, videoId)}`;
}
export function isApprovedSiteVideoUrl(value: unknown, options: { accountId?: string; videoId?: string } = {}): value is string {
  return typeof value === "string" && value.endsWith(".mp4") && isApprovedSiteImageUrl(value.slice(0, -4) + ".webp", { accountId: options.accountId, imageId: options.videoId });
}

export function suggestedSiteImageAlt(project: { title: string; pages: readonly { id: string; sections: readonly { title: string }[] }[] }): string {
  const service = project.pages.find(page => page.id === "services")?.sections[0]?.title || "";
  const clean = (value: string) => value.replace(/[<>\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu, " ").replace(/\s+/gu, " ").trim();
  const text = clean(service) && clean(service) !== clean(project.title) ? `${clean(service)} — ${clean(project.title)}` : clean(project.title);
  const characters = Array.from(text).slice(0, 200);
  while (characters.join("").length > 200) characters.pop();
  return characters.join("").trim();
}

export function siteImageStoragePath(accountId: string, imageId: string): string {
  if (!SITE_IMAGE_UUID.test(accountId) || !SITE_IMAGE_UUID.test(imageId)) throw new TypeError("SITE_IMAGE_INVALID_REQUEST");
  return `${accountId.toLowerCase()}/site-assets/${imageId.toLowerCase()}.webp`;
}
export function siteImagePublicUrl(accountId: string, imageId: string): string {
  return `${SITE_IMAGE_ORIGIN}/storage/v1/object/public/${SITE_IMAGE_BUCKET}/${siteImageStoragePath(accountId, imageId)}`;
}
export function isApprovedSiteImageUrl(value: unknown, options: { accountId?: string; imageId?: string } = {}): value is string {
  if (typeof value !== "string" || value.length > 300) return false;
  const match = /^https:\/\/jksufvtiyoexnouzlpdp\.supabase\.co\/storage\/v1\/object\/public\/booster\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\/site-assets\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\.webp$/u.exec(value);
  return Boolean(match && (options.accountId === undefined || match[1] === options.accountId.toLowerCase())
    && (options.imageId === undefined || match[2] === options.imageId.toLowerCase()));
}
