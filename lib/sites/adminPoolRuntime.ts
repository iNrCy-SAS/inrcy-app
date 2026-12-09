import "server-only";
import { requireSiteAccess, requireSiteMutation, readSiteBody, SiteApiError } from "./access";
import { requireSiteCreationAccess } from "./creationAccess";
import { readCurrentCommonPoolDemand } from "./commonSqlPoolDemands";
import { runConfiguredCommonPoolRefill } from "./commonPoolRefillRuntime";

// Hosting authorities come only from verified server-side transport bindings.

export async function runAdminPoolRequest(request: Request) {
  const access = await requireSiteAccess(request, true);
  const limited = await requireSiteMutation(request, access);
  if (limited) return limited;
  const body = await readSiteBody(request, 1024);
  if (Object.keys(body).length) throw new SiteApiError("SITE_INVALID_REQUEST", 400);
  const current = await requireSiteCreationAccess(request);
  if (current.accountId !== access.accountId || current.actorId !== access.actorId || !current.canManageInfrastructure) throw new SiteApiError("SITE_ACCESS_DENIED", 403);
  const demand = await readCurrentCommonPoolDemand(request);
  if (!demand || demand.status === "reserved") return { ok: true, accountId: access.accountId, status: "idle", workers: [] };
  const result = await runConfiguredCommonPoolRefill(AbortSignal.any([request.signal, AbortSignal.timeout(110_000)]), {
    adminScope: { accountId: access.accountId, actorId: access.actorId, demandId: demand.id },
  });
  return { ok: true, accountId: access.accountId, ...result };
}
