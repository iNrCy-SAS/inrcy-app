import "server-only";
import type { SiteAccess } from "./access";
import { isSiteAdminPilotAccount } from "./siteAdminPilotPrincipal";
import { siteProfessionalPublicationEnabled } from "./siteProfessionalPublicationPolicy";
import { professionalSiteCreationEnabled } from "./siteProfessionalCreation";

export const siteProfessionalDomainsEnabled = () =>
  professionalSiteCreationEnabled() && siteProfessionalPublicationEnabled() &&
  process.env.INRCY_SITE_PREMIUM_DOMAINS_ENABLED === "true";

export const siteProfessionalRegistrationEnabled = () =>
  siteProfessionalDomainsEnabled() && process.env.INRCY_SITE_PREMIUM_REGISTRATION_ENABLED === "true";

export async function siteDomainOwnerReady(access: SiteAccess, signal: AbortSignal) {
  signal.throwIfAborted();
  if (isSiteAdminPilotAccount(access.accountId))
    return access.canManageInfrastructure && access.actorId === access.accountId;
  if (access.canManageInfrastructure || !siteProfessionalDomainsEnabled()) return false;
  try {
    const { siteAdminDatabase } = await import("./siteAdminDatabase");
    const {data, error} = await siteAdminDatabase.rpc("site_domain_owner_ready", {
      p_account_id: access.accountId, p_actor_id: access.actorId,
    }).abortSignal(AbortSignal.any([signal, AbortSignal.timeout(10000)]));
    signal.throwIfAborted();
    return !error && data === true;
  } catch {
    signal.throwIfAborted();
    return false;
  }
}

export async function requireSiteDomainOwner(access: SiteAccess, signal: AbortSignal, purchase = false): Promise<void> {
  if (purchase && !access.canManageInfrastructure && !siteProfessionalRegistrationEnabled() ||
      !await siteDomainOwnerReady(access, signal)) {
    const { SiteApiError } = await import("./access");
    throw new SiteApiError("SITE_ACCESS_DENIED", 403);
  }
}

export async function professionalPurchaseConfigured() {
  if (!siteProfessionalRegistrationEnabled()) return false;
  const [{readDomainOperator}, {readDomainRegistrationPolicy}, {createDomainRegistrarClient}] = await Promise.all([
    import("./domainRegistrationOperator"), import("./domainRegistrationPolicy"), import("./domainRegistrarClient"),
  ]);
  if (!readDomainOperator() || readDomainRegistrationPolicy()?.version !== 2) return false;
  // The client constructor validates the registrar endpoint, TLS and credentials locally.
  try {
    createDomainRegistrarClient(new AbortController().signal);
    return true;
  } catch { return false; }
}
