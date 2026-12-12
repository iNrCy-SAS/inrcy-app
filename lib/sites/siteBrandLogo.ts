import "server-only";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { loadAiMediaBrandKit } from "@/lib/aiMediaBrandKit";
import { extractLogoPathFromUrl } from "@/lib/profileLogo";
import { requireSiteCreationAccess } from "./creationAccess";
import { readSiteBody, requireSiteMutation } from "./access";
import { normalizeSiteImage, persistSiteImageAsset, SiteImageError } from "./siteImages";
import type { SiteGeneratedImage } from "./generationContracts";

/** Match an opaque mark's canvas. For transparent marks count visible ink that reads on light or dark. */
async function logoSurface(buffer: Buffer): Promise<string> {
  const { data, info } = await sharp(buffer).resize({ width: 48, height: 48, fit: "inside" }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const corners = [0, (info.width - 1) * 4, (info.height - 1) * info.width * 4, data.length - 4];
  if (corners.every(at => data[at + 3] >= 250 && [0, 1, 2].every(channel => Math.abs(data[at + channel] - data[channel]) <= 6))) {
    return "#" + data.subarray(0, 3).toString("hex");
  }
  const linear = (channel: number) => channel <= 10 ? channel / 3294.6 : ((channel / 255 + .055) / 1.055) ** 2.4;
  let onLight = 0, onDark = 0;
  for (let at = 0; at < data.length; at += 4) {
    const alpha = data[at + 3] / 255;
    if (alpha < .5) continue;
    const ink = .2126 * linear(data[at]) + .7152 * linear(data[at + 1]) + .0722 * linear(data[at + 2]);
    if (1.05 / (ink + .05) >= 3) onLight += alpha;
    if ((ink + .05) / .062 >= 3) onDark += alpha;
  }
  return onLight >= onDark ? "#ffffff" : "#1c1c1c";
}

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
    const surface = await logoSurface(normalized.buffer);
    const result = await persistSiteImageAsset(request, access, { normalized, source: "upload", sourceId: id, imageId: id, alt: "Logo" });
    return { ok: true, accountId: access.accountId, logo: { ...result.image, logoSurface: surface } };
  } finally { if (abort) signal.removeEventListener("abort", abort); }
}
