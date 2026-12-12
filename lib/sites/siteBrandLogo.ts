import "server-only";
import { createHash } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { loadAiMediaBrandKit } from "@/lib/aiMediaBrandKit";
import { extractLogoPathFromUrl } from "@/lib/profileLogo";
import { requireSiteCreationAccess } from "./creationAccess";
import { readSiteBody, requireSiteMutation } from "./access";
import { normalizeSiteImage, persistSiteImageAsset, SiteImageError } from "./siteImages";
import type { SiteGeneratedImage } from "./generationContracts";

/** Publishes a raster copy of the account's own official logo. No model or media credit is involved. */
export async function prepareSiteBrandLogo(request: Request): Promise<{ ok: true; accountId: string; logo: SiteGeneratedImage | null } | Response> {
  const access = await requireSiteCreationAccess(request), limited = await requireSiteMutation(request, access, "site_images");
  if (limited) return limited;
  const body = await readSiteBody(request, 128);
  if (Object.keys(body).length) throw new SiteImageError("SITE_IMAGE_INVALID_REQUEST");
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(20000)]);
  const { data: profile, error } = await supabaseAdmin.from("profiles").select("logo_path,logo_url").eq("user_id", access.accountId).abortSignal(signal).maybeSingle();
  if (error) throw new SiteImageError("SITE_IMAGE_UNAVAILABLE", 503);
  const logoPath = extractLogoPathFromUrl(profile?.logo_path) || extractLogoPathFromUrl(profile?.logo_url);
  if (!logoPath) return { ok: true, accountId: access.accountId, logo: null };
  if (!logoPath.startsWith(access.accountId + "/") || /[\\%]/u.test(logoPath) || logoPath.split("/").some(part => !part || part === "." || part === "..")) throw new SiteImageError("SITE_IMAGE_INVALID_FILE", 422);
  let abort: (() => void) | undefined;
  try {
    const kit = await Promise.race([loadAiMediaBrandKit({ accountId: access.accountId, profile, requireFreshLogo: true }),
      new Promise<never>((_, reject) => { abort = () => reject(new SiteImageError("SITE_IMAGE_UNAVAILABLE", 503)); signal.addEventListener("abort", abort, { once: true }); if (signal.aborted) abort(); })]);
    signal.throwIfAborted();
    if (!kit.logo) throw new SiteImageError("SITE_IMAGE_UNAVAILABLE", 503);
    const normalized = await normalizeSiteImage(kit.logo, { lossless: true });
    signal.throwIfAborted();
    // Same logo bytes/account reuse the same immutable object on every resume. Never overwrite an earlier logo.
    const hash = createHash("sha256").update("inrcy-site-logo-v1\n" + access.accountId + "\n").update(normalized.buffer).digest("hex");
    const id = hash.slice(0, 8) + "-" + hash.slice(8, 12) + "-8" + hash.slice(13, 16) + "-a" + hash.slice(17, 20) + "-" + hash.slice(20, 32);
    const result = await persistSiteImageAsset(request, access, { normalized, source: "upload", sourceId: id, imageId: id, alt: "Logo" });
    return { ok: true, accountId: access.accountId, logo: result.image };
  } finally { if (abort) signal.removeEventListener("abort", abort); }
}
