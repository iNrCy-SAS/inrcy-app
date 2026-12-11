import "server-only";
import { createHash } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { loadAiMediaBrandKit } from "@/lib/aiMediaBrandKit";
import { extractLogoPathFromUrl } from "@/lib/profileLogo";

export type SiteBrandIdentity = { version: 1; colors: string[]; logoVersion: string | null; hasLogo: boolean };
/** Local palette extraction from the current, account-owned ADN logo. Neither
 * private storage URLs nor image bytes enter a text prompt or the public draft. */
export async function loadSiteBrandIdentity(accountId: string, signal?: AbortSignal): Promise<SiteBrandIdentity> {
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(accountId)) throw new Error("SITE_BRAND_IDENTITY_UNAVAILABLE");
  const bounded = signal ? AbortSignal.any([signal, AbortSignal.timeout(20000)]) : AbortSignal.timeout(20000);
  bounded.throwIfAborted();
  const { data: profile, error } = await supabaseAdmin.from("profiles").select("logo_path,logo_url").eq("user_id", accountId).abortSignal(bounded).maybeSingle();
  if (error) throw new Error("SITE_BRAND_IDENTITY_UNAVAILABLE");
  const path = extractLogoPathFromUrl(profile?.logo_path) || extractLogoPathFromUrl(profile?.logo_url);
  if (!path) return { version: 1, colors: [], logoVersion: null, hasLogo: false };
  if (!path.startsWith(`${accountId}/`) || path.includes("\\") || path.split("/").some(part => !part || part === "." || part === ".." || /%2e|%2f|%5c/iu.test(part))) throw new Error("SITE_BRAND_IDENTITY_UNAVAILABLE");
  // The shared brand-kit reader has no cancellation contract. Race only this
  // read-only preparation; an expired read can never start a model or commit.
  let abort: (() => void) | undefined;
  try {
    const kit = await Promise.race([
      loadAiMediaBrandKit({ accountId, profile, requireFreshLogo: true }),
      new Promise<never>((_, reject) => { abort = () => reject(new Error("SITE_BRAND_IDENTITY_UNAVAILABLE")); bounded.addEventListener("abort", abort, { once: true }); if (bounded.aborted) abort(); }),
    ]);
    bounded.throwIfAborted();
    if (!kit.logo) throw new Error("SITE_BRAND_IDENTITY_UNAVAILABLE");
    return { version: 1, colors: kit.hasOfficialPalette ? [...new Set((kit.sourceColors ?? kit.colors.slice(0, 1)).filter(color => /^#[a-f0-9]{6}$/iu.test(color)))].slice(0, 3) : [],
      logoVersion: createHash("sha256").update(kit.logo).digest("hex"), hasLogo: true };
  } finally { if (abort) bounded.removeEventListener("abort", abort); }
}
