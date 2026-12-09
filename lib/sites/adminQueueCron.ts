import "server-only";
import { readSiteAdminPilotConfig, isSiteAdminPilotIdentityAllowed } from "./adminPilotAccess";
import { requireSiteCreationRecoveryAccess } from "./creationAccess";
import { runConfiguredCommonPoolRefill } from "./commonPoolRefillRuntime";
import { runConfiguredPoolPublicationRecovery } from "./commonPoolPublicationRecovery";

/** Durable queue only. This never generates AI, orders a domain or fills stock50. */
export async function runAdminQueueCron(signal: AbortSignal) {
  if (process.env.INRCY_SITE_ADMIN_QUEUE_ENABLED !== "true") return { status: "disabled" as const };
  const identity = readSiteAdminPilotConfig();
  if (!identity || !await isSiteAdminPilotIdentityAllowed(identity.accountId, identity.actorId)) throw Error("SITE_ACCESS_DENIED");
  const access = await requireSiteCreationRecoveryAccess(identity.accountId, identity.actorId);
  if (!access.canManageInfrastructure) throw Error("SITE_ACCESS_DENIED");
  let provisioning: { status: string };
  try {
    provisioning = await runConfiguredCommonPoolRefill(AbortSignal.any([signal, AbortSignal.timeout(180_000)]), { adminScope: identity });
  } catch (error) {
    if (error instanceof Error && error.message === "SITE_ACCESS_DENIED") throw error;
    signal.throwIfAborted(); provisioning = { status: "retry_pending" };
  }
  signal.throwIfAborted();
  // Only immutable final publication intents can enter this account-bound RPC.
  // A draft or a waiting generation can never authorize publication by this cron.
  const publications = await runConfiguredPoolPublicationRecovery(AbortSignal.any([signal, AbortSignal.timeout(60_000)]), identity);
  return { status: "processed" as const, provisioning, publications };
}
