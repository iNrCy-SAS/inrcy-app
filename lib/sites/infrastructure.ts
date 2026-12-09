import "server-only";
import { SiteApiError, type SiteAccess } from "./access";
import { readOvhEnvironmentConfiguration } from "./ovh";
import { readOvhInfrastructureInventory, type OvhInfrastructureInventory } from "./ovhInfrastructure";
import type { SiteInfrastructureState } from "./contracts";

export function siteInfrastructureDto(accountId: string, inventory: OvhInfrastructureInventory): SiteInfrastructureState {
  // Only operational inventory belongs in the browser; provider configuration stays internal.
  const { status, observedAt, cached, hosting, sqlServices, issues, truncated, costPolicy, recurringPrice, capacityAssessment, limitations } = inventory;
  return {
    ok: true,
    accountId,
    inventory: { status, observedAt, cached, hosting, sqlServices, issues, truncated, costPolicy, recurringPrice, capacityAssessment, limitations },
  };
}

export async function readSiteInfrastructure(access: SiteAccess, signal?: AbortSignal): Promise<SiteInfrastructureState> {
  // The central OVH credentials belong to the server environment, never to an account or database row.
  if (!access.canManageInfrastructure) throw new SiteApiError("SITE_ACCESS_DENIED", 403);
  const configuration = readOvhEnvironmentConfiguration();
  const inventory = await readOvhInfrastructureInventory({ configuration, signal });
  return siteInfrastructureDto(access.accountId, inventory);
}
