import "server-only";
import { readSiteAdminPilotConfig } from "./adminPilotAccess";
import { requireSiteCreationRecoveryAccess } from "./creationAccess";
import { refreshTechnicalTlsInventory } from "./sslMonitor";

/** TLS evidence only; independent from the provisioning/publication queue. */
export async function runTechnicalTlsCron(requestSignal: AbortSignal) {
  const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(10_000)]);
  signal.throwIfAborted();
  const identity = readSiteAdminPilotConfig();
  if (!identity) return { status: "disabled" as const };
  const access = await requireSiteCreationRecoveryAccess(identity.accountId, identity.actorId, { signal, infrastructureOnly: true });
  signal.throwIfAborted();
  if (access.accountId !== identity.accountId || access.actorId !== identity.actorId || !access.canManageInfrastructure) throw Error("SITE_ACCESS_DENIED");
  return refreshTechnicalTlsInventory({ signal, limit: 20 });
}
