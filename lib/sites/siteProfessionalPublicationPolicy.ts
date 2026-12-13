import { isSiteAdminPilotAccount } from "./siteAdminPilotPrincipal";
import { siteProfessionalRolloutEnabled } from "./siteProfessionalRollout";

/** Rolling back dispatch leaves existing sites, immutable receipts and pending leases intact. */
export const siteProfessionalPublicationEnabled = () =>
  siteProfessionalRolloutEnabled() && process.env.INRCY_SITE_PREMIUM_PUBLICATION_ENABLED === "true";

export function staticStorageName(accountId: string, name: string) {
  return isSiteAdminPilotAccount(accountId) ? name : "inrcy_pro_" + name;
}

export function staticActorMatches(accountId: string, requestingActor: string, storedActor: unknown) {
  if (typeof storedActor !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(storedActor)) return false;
  return !isSiteAdminPilotAccount(accountId) || storedActor === requestingActor;
}
