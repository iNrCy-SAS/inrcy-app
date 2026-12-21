import "server-only";
import { normalizeSiteDomain } from "./domainName";
import { isSiteAdminPilotAccount } from "./siteAdminPilotPrincipal";
import { StaticSiteError, staticSiteHash } from "./siteStaticContracts";

/** A single-establishment pilot can edit drafts, but may only publish a reviewed
 * snapshot on its technical host and one existing domain. Never trust a client flag. */
export function pilotDemo(accountId: string, projectHash: string) {
  if (isSiteAdminPilotAccount(accountId)) return null;
  const pilot = process.env.INRCY_SITE_PREMIUM_PILOT_ACCOUNT_ID;
  if (accountId !== pilot && process.env.INRCY_SITE_RELEASE_AUDIENCE !== "professional_pilot") return null;
  const domain = process.env.INRCY_SITE_PREMIUM_PILOT_DEMO_DOMAIN;
  if (accountId !== pilot || !domain || normalizeSiteDomain(domain)?.asciiDomain !== domain ||
    !staticSiteHash(projectHash) || projectHash !== process.env.INRCY_SITE_PREMIUM_PILOT_DEMO_HASH) {
    throw new StaticSiteError("SITE_STATIC_CONFLICT");
  }
  return { domain, url: `https://${domain}/` };
}
