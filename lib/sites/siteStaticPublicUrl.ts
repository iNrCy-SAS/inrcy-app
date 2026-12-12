import "server-only";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { isSiteAdminPilotAccount } from "./siteAdminPilotPrincipal";
import { staticStorageName } from "./siteProfessionalPublicationPolicy";

type PresenceUrl = { url: string | null; source: "manual" | "ovh_static" | null };
const uuid = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(value);
const hash = (value: unknown) => typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

/** Public URL only. No project, credentials, lease, host, or provider call is read.
 * This account is supplied by the existing authenticated/public-owner caller,
 * never inferred from an actor, a site ID, a header, or a previous account. */
export async function readLiveStaticSitePublicUrl(accountId: string, signal?: AbortSignal): Promise<string | null> {
  if (!uuid(accountId)) return null;
  const bounded = signal ? AbortSignal.any([signal, AbortSignal.timeout(3000)]) : AbortSignal.timeout(3000);
  try {
    bounded.throwIfAborted();
    const database = supabaseAdmin.schema(isSiteAdminPilotAccount(accountId) ? "site_admin_pilot" : "public");
    const sites = await database.from(staticStorageName(accountId, "site_static_sites"))
      .select("id,account_id,provider,state,domain_state,public_domain,public_url,domain_proof_hash,current_publication_id,version")
      .eq("account_id", accountId).eq("provider", "ovh_static").eq("state", "ready").eq("domain_state", "live")
      .limit(2).abortSignal(bounded);
    if (sites.error || !Array.isArray(sites.data) || sites.data.length !== 1) return null;
    const site: unknown = sites.data[0];
    if (!record(site) || !uuid(site.id) || site.account_id !== accountId || site.provider !== "ovh_static" || site.state !== "ready"
      || site.domain_state !== "live" || !hash(site.domain_proof_hash) || !uuid(site.current_publication_id)
      || !Number.isSafeInteger(site.version) || Number(site.version) < 1 || typeof site.public_domain !== "string" || typeof site.public_url !== "string") return null;
    const url = new URL(site.public_url);
    if (url.protocol !== "https:" || url.username || url.password || url.port || url.search || url.hash || url.pathname !== "/"
      || url.hostname !== site.public_domain || url.href !== site.public_url || site.public_url !== `https://${site.public_domain}/`) return null;
    const result = await database.from(staticStorageName(accountId, "site_static_publications"))
      .select("id,site_id,account_id,version,status,phase,base_url,indexable,manifest_hash")
      .eq("account_id", accountId).eq("site_id", site.id).eq("id", site.current_publication_id)
      .limit(2).abortSignal(bounded);
    bounded.throwIfAborted();
    if (result.error || !Array.isArray(result.data) || result.data.length !== 1) return null;
    const publication: unknown = result.data[0];
    if (!record(publication) || publication.id !== site.current_publication_id || publication.site_id !== site.id
      || publication.account_id !== accountId || publication.version !== site.version || publication.status !== "applied"
      || publication.phase !== "applied" || publication.indexable !== true || publication.base_url !== site.public_url || !hash(publication.manifest_hash)) return null;
    return site.public_url;
  } catch { return null; }
}

/** A saved URL always wins, including existing WordPress/external sites. */
export async function resolveSiteWebPresenceUrl(accountId: string, manualUrl: unknown, signal?: AbortSignal): Promise<PresenceUrl> {
  const manual = typeof manualUrl === "string" ? manualUrl.trim() : "";
  if (manual) return { url: manual, source: "manual" };
  const url = await readLiveStaticSitePublicUrl(accountId, signal);
  return { url, source: url ? "ovh_static" : null };
}
