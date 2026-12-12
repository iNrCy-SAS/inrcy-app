import "server-only";
import { requireSiteCreationAccess, requireSiteCreationRecoveryAccess } from "./creationAccess";
import type { SiteAccess } from "./access";
import { readStaticState, staticHttpsUrl } from "./siteStaticStore";
import { siteProfessionalPublicationEnabled, staticActorMatches } from "./siteProfessionalPublicationPolicy";
import { auditStaticDomainPublication } from "./siteStaticAudit";
import { StaticSiteError, staticSiteHash, staticSiteUuid, type StaticPublicationRow, type StaticSiteRow } from "./siteStaticContracts";

export type StaticPublicAvailability = { ok: true; accountId: string; publicVerified: boolean; siteId: string; publicationId: string;
  projectHash: string; version: number; manifestHash: string; baseUrl: string };
type State = { site: StaticSiteRow | null; publication: StaticPublicationRow | null };
type Dependencies = { access(request: Request): Promise<SiteAccess>; fresh(access: SiteAccess, signal: AbortSignal): Promise<SiteAccess>;
  read(access: SiteAccess, signal: AbortSignal, id: string): Promise<State>; audit: typeof auditStaticDomainPublication };
const dependencies: Dependencies = { access: requireSiteCreationAccess,
  fresh: (access, signal) => requireSiteCreationRecoveryAccess(access.accountId, access.actorId, { signal, professionalCreation: siteProfessionalPublicationEnabled() }), read: readStaticState, audit: auditStaticDomainPublication };
const fail = (): never => { throw new StaticSiteError("SITE_STATIC_CONFLICT"); };
function current(state: State, access: SiteAccess, id: string): { site: StaticSiteRow; publication: StaticPublicationRow } {
  const { site, publication: p } = state;
  if (!site || !p || p.id !== id || site.current_publication_id !== id || site.version !== p.version || p.site_id !== site.id
    || site.account_id !== access.accountId || !staticActorMatches(access.accountId, access.actorId, site.actor_id) || p.account_id !== access.accountId || !staticActorMatches(access.accountId, access.actorId, p.actor_id)
    || p.status !== "applied" || p.phase !== "applied" || !staticSiteHash(p.manifest_hash) || !staticSiteHash(p.project_hash) || !staticHttpsUrl(p.base_url)
    || !Number.isSafeInteger(p.version) || p.version < 1) return fail();
  return { site, publication: p };
}
const tuple = (p: StaticPublicationRow) => JSON.stringify([p.id, p.site_id, p.project_hash, p.version, p.manifest_hash, p.base_url, p.indexable,
  p.pages.map(page => [page.key, page.path, page.url])]);
/** Read-only public proof. No host transport, publication resume or provider mutation is reachable. */
export async function verifyStaticSiteAvailability(request: Request, deps: Dependencies = dependencies): Promise<StaticPublicAvailability> {
  const query = new URL(request.url).searchParams, values = query.getAll("publicationId");
  if ([...query.keys()].some(key => key !== "publicationId") || values.length !== 1 || !staticSiteUuid(values[0])) throw new StaticSiteError("SITE_STATIC_INVALID_REQUEST", 400);
  const id = values[0].toLowerCase(), deadline = new AbortController(), timer = setTimeout(() => deadline.abort(), 20_000);
  const signal = AbortSignal.any([request.signal, deadline.signal]);
  let removeAbort = () => {};
  // Only existing read-only auth/metadata calls lack an AbortSignal parameter. Their late result
  // is ignored, and every next stage checks the deadline before starting any public request.
  const aborted = new Promise<never>((_resolve, reject) => {
    const stop = () => reject(new StaticSiteError("SITE_STATIC_UNAVAILABLE", 503));
    signal.addEventListener("abort", stop, { once: true }); removeAbort = () => signal.removeEventListener("abort", stop); if (signal.aborted) stop();
  });
  const read = async (): Promise<StaticPublicAvailability> => {
    signal.throwIfAborted(); const access = await deps.access(request); signal.throwIfAborted();
    const state = current(await deps.read(access, signal, id), access, id); signal.throwIfAborted();
    let publicVerified = false;
    try { await deps.audit(state.publication.base_url, state.publication, signal); signal.throwIfAborted(); publicVerified = true; }
    catch { signal.throwIfAborted(); }
    const fresh = await deps.fresh(access, signal); signal.throwIfAborted();
    if (fresh.accountId !== access.accountId || fresh.actorId !== access.actorId) return fail();
    const latest = current(await deps.read(fresh, signal, id), fresh, id); signal.throwIfAborted();
    if (tuple(latest.publication) !== tuple(state.publication)) return fail();
    const p = latest.publication;
    return { ok: true, accountId: fresh.accountId, publicVerified, siteId: latest.site.id, publicationId: p.id,
      projectHash: p.project_hash, version: p.version, manifestHash: p.manifest_hash!, baseUrl: p.base_url };
  };
  try { return await Promise.race([read(), aborted]); }
  finally { clearTimeout(timer); removeAbort(); deadline.abort(); }
}
