import "server-only";
import { isSiteAdminPilotAccount } from "./siteAdminPilotPrincipal";

type ProfessionalAudience = { scope: "all" } | { scope: "single"; accountId: string };

function readProfessionalAudience(): ProfessionalAudience | null {
  if (process.env.INRCY_SITE_PREMIUM_ENABLED !== "true") return null;
  const audience = process.env.INRCY_SITE_RELEASE_AUDIENCE;
  if (audience === "professional") return { scope: "all" };
  if (audience !== "professional_pilot") return null;
  const accountId = process.env.INRCY_SITE_PREMIUM_PILOT_ACCOUNT_ID;
  // Require one canonical establishment UUID. A broken pilot never becomes a general release.
  if (!accountId || !/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u.test(accountId)
    || isSiteAdminPilotAccount(accountId)) return null;
  return { scope: "single", accountId };
}

/** Global capability only. Requests and deferred work must also match the establishment. */
export function siteProfessionalRolloutEnabled() {
  return readProfessionalAudience() !== null;
}

export function siteProfessionalAccountAllowed(accountId: string) {
  const audience = readProfessionalAudience();
  return audience !== null && (audience.scope === "all" || audience.accountId === accountId);
}
