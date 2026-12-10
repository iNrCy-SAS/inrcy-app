import "server-only";
import { siteAdminDatabase } from "./siteAdminDatabase";
import { readSiteAdminPilotConfig } from "./adminPilotAccess";
import { requireSiteCreationRecoveryAccess } from "./creationAccess";
import { advanceSiteDomainLaunchRecovery } from "./domainLaunch";
import type { SiteDomainLaunch } from "./domainLaunchContracts";

const PHASES = ["prepared", "ownership_verified", "routing_requested", "routing_verified", "wordpress_staging", "wordpress_staged", "activation_requested"] as const;
const MAXIMUM_JOBS = 4;
const uuid = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(value);
type Identity = { accountId: string; actorId: string };
type Candidate = { id: string; account_id: string; actor_id: string | null; phase: string; version: number };
type Dependencies = {
  assertIdentity(identity: Identity, signal: AbortSignal): Promise<void>;
  list(identity: Identity, limit: number, signal: AbortSignal): Promise<unknown>;
  advance(scope: Identity & { launchId: string; expectedVersion: number }, signal: AbortSignal): Promise<SiteDomainLaunch>;
};

/** One bounded pass over persisted final launch intents. Choices and drafts are
 * never queried. A stale/denied/uncertain job cannot prevent another job's pass.
 * All provider and WordPress effects remain in the canonical CAS state machine. */
export function createDomainLaunchRecovery(dependencies: Dependencies) {
  return async (identity: Identity, signal: AbortSignal) => {
    if (!uuid(identity.accountId) || !uuid(identity.actorId)) throw Error("SITE_ACCESS_DENIED");
    signal.throwIfAborted();
    await dependencies.assertIdentity(identity, signal);
    signal.throwIfAborted();
    const candidates = await dependencies.list(identity, MAXIMUM_JOBS, signal);
    signal.throwIfAborted();
    if (!Array.isArray(candidates) || candidates.length > MAXIMUM_JOBS) throw Error("SITE_DOMAIN_UNAVAILABLE");
    const result = { status: "processed" as const, selected: candidates.length, advanced: 0, live: 0, pending: 0, rejected: 0, retryPending: 0 };
    const seen = new Set<string>();
    for (const candidate of candidates) {
      signal.throwIfAborted();
      const row = candidate as Partial<Candidate> | null;
      if (!row || !uuid(row.id) || seen.has(row.id) || row.account_id !== identity.accountId || row.actor_id !== identity.actorId
        || !PHASES.some(phase => phase === row.phase) || !Number.isSafeInteger(row.version) || Number(row.version) < 1) {
        result.rejected++; continue;
      }
      seen.add(row.id);
      const jobSignal = AbortSignal.any([signal, AbortSignal.timeout(15_000)]);
      try {
        await dependencies.assertIdentity(identity, jobSignal);
        jobSignal.throwIfAborted();
        const next = await dependencies.advance({ ...identity, launchId: row.id, expectedVersion: Number(row.version) }, jobSignal);
        jobSignal.throwIfAborted();
        if (next.id !== row.id || typeof next.live !== "boolean") throw Error("SITE_DOMAIN_RECONCILIATION_REQUIRED");
        result.advanced++;
        if (next.live) result.live++; else result.pending++;
      } catch {
        signal.throwIfAborted();
        result.retryPending++;
      }
    }
    return result;
  };
}

export async function runConfiguredDomainLaunchRecovery(signal: AbortSignal, identity: Identity) {
  const configured = readSiteAdminPilotConfig();
  if (!configured || configured.accountId !== identity.accountId || configured.actorId !== identity.actorId) throw Error("SITE_ACCESS_DENIED");
  return createDomainLaunchRecovery({
    async assertIdentity(scope, currentSignal) {
      currentSignal.throwIfAborted();
      const current = await requireSiteCreationRecoveryAccess(scope.accountId, scope.actorId, { signal: currentSignal, infrastructureOnly: true });
      currentSignal.throwIfAborted();
      if (!current.canManageInfrastructure || current.accountId !== scope.accountId || current.actorId !== scope.actorId) throw Error("SITE_ACCESS_DENIED");
    },
    async list(scope, limit, currentSignal) {
      const response = await siteAdminDatabase.from("site_domain_launches")
        .select("id,account_id,actor_id,phase,version").eq("account_id", scope.accountId).eq("actor_id", scope.actorId)
        .in("phase", [...PHASES]).order("updated_at", { ascending: true }).order("id", { ascending: true }).limit(limit)
        .abortSignal(AbortSignal.any([currentSignal, AbortSignal.timeout(10_000)]));
      if (response.error) throw Error("SITE_DOMAIN_UNAVAILABLE");
      return response.data;
    },
    advance: advanceSiteDomainLaunchRecovery,
  })(identity, signal);
}
