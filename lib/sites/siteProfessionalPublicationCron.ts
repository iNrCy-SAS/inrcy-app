import "server-only";
import { siteAdminDatabase } from "./siteAdminDatabase";
import { readStaticHosts } from "./siteStaticHost";
import { recoverStaticSitePublication } from "./siteStaticPublishing";
import { staticSiteUuid } from "./siteStaticContracts";
import { siteProfessionalPublicationEnabled } from "./siteProfessionalPublicationPolicy";
import { isSiteAdminPilotAccount } from "./siteAdminPilotPrincipal";

/** Only previously accepted technical publications can enter this worker. */
export async function recoverProfessionalStaticPublications(parentSignal: AbortSignal) {
  if (!siteProfessionalPublicationEnabled() || process.env.INRCY_SITE_PREMIUM_ENABLED !== "true"
    || process.env.INRCY_SITE_PREMIUM_CREATION_ENABLED !== "true" || !readStaticHosts().length) return { publications: 0, retryPending: 0 };
  const signal = AbortSignal.any([parentSignal, AbortSignal.timeout(105000)]);
  const candidates = await siteAdminDatabase.rpc("inrcy_pro_site_static_pending").abortSignal(signal);
  if (candidates.error || !Array.isArray(candidates.data) || candidates.data.length > 2) throw Error("SITE_STATIC_UNAVAILABLE");
  const results = await Promise.allSettled(candidates.data.map(async row => {
    if (!row || !staticSiteUuid(row.id) || !staticSiteUuid(row.account_id) || isSiteAdminPilotAccount(row.account_id) || !staticSiteUuid(row.actor_id)) throw Error("SITE_STATIC_CONFLICT");
    const result = await recoverStaticSitePublication(row.account_id, row.actor_id, row.id, signal);
    return result.publication?.status === "applied";
  }));
  signal.throwIfAborted();
  return { publications: results.length, retryPending: results.filter(result => result.status === "rejected" || !result.value).length };
}
