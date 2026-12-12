import "server-only";
import { SITE_ADMIN_PILOT_ACCOUNT_ID } from "./siteAdminPilotPrincipal";
import { siteAdminDatabase } from "./siteAdminDatabase";
import { staticSiteUuid } from "./siteStaticContracts";
import { verifyStaticNewsToken } from "./siteStaticNewsToken";

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
/** A technical hosting domain is shared. Resolve by immutable site ID and verify
 * its current account and applied publication before exposing that public feed. */
export async function resolveStaticNewsAccount(siteId: string, token: string, signal?: AbortSignal): Promise<string | null> {
  if (!staticSiteUuid(siteId) || !/^s2\.[A-Za-z0-9_-]{43}$/u.test(token)) return null;
  const secret = process.env.INRCY_WIDGETS_SIGNING_SECRET;
  if (!secret) throw new Error("SITE_NEWS_CONFIGURATION_REQUIRED");
  const bounded = () => signal ? AbortSignal.any([signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000);
  const pilotToken = verifyStaticNewsToken(token, siteId, SITE_ADMIN_PILOT_ACCOUNT_ID, secret);
  const prefix = pilotToken ? "site_static_" : "inrcy_pro_site_static_";
  const { data: site, error } = await siteAdminDatabase.from(prefix + "sites")
    .select("id,account_id,provider,state,current_publication_id").eq("id", siteId.toLowerCase()).abortSignal(bounded()).maybeSingle();
  if (!pilotToken && (error?.code === "42P01" || error?.code === "PGRST205")) return null;
  if (error) throw new Error("SITE_NEWS_UNAVAILABLE");
  if (!object(site) || site.id !== siteId.toLowerCase() || !staticSiteUuid(site.account_id) || site.provider !== "ovh_static" || site.state !== "ready"
    || !staticSiteUuid(site.current_publication_id) || !verifyStaticNewsToken(token, site.id, site.account_id, secret)) return null;
  const { data: publication, error: publicationError } = await siteAdminDatabase.from(prefix + "publications")
    .select("id,site_id,account_id,status,phase").eq("id", site.current_publication_id).eq("site_id", site.id).eq("account_id", site.account_id).abortSignal(bounded()).maybeSingle();
  if (publicationError) throw new Error("SITE_NEWS_UNAVAILABLE");
  if (!object(publication) || publication.id !== site.current_publication_id || publication.site_id !== site.id || publication.account_id !== site.account_id
    || publication.status !== "applied" || publication.phase !== "applied") return null;
  return site.account_id;
}
