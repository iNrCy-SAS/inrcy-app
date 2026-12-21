import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { requireSiteCreationAccess, requireSiteCreationRecoveryAccess } from "./creationAccess";
import type { SiteAccess } from "./access";
import { parseGeneratedSite } from "./generatedProject";
import { publishedFileReference, requirePublishedFileReference } from "./sitePublishedProjectGuard";
import { assertSiteProjectImages } from "./siteImages";
import { buildStaticSiteBundle } from "./siteStaticBundle";
import { createStaticHostClient, selectStaticHost, getStaticHost } from "./siteStaticHost";
import * as store from "./siteStaticStore";
import { StaticSiteError, staticSiteUuid, type StaticSiteRow, type StaticPublicationRow, type StaticSiteResponse } from "./siteStaticContracts";
import type { SiteGeneratedProject } from "./generationContracts";
import { createStaticNewsWidget } from "./siteStaticNewsIssuer";
import { createSiteContactAction } from "./siteContactEndpoint";
import { isSiteAdminPilotAccount } from "./siteAdminPilotPrincipal";
import { siteProfessionalPublicationEnabled } from "./siteProfessionalPublicationPolicy";
import { pilotDemo } from "./sitePilotDemo";
import type { readSiteSocialChannels } from "./siteSocialChannels";

const digest = (v: string) => createHash("sha256").update(v, "utf8").digest("hex");
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
function fail(): never { throw new StaticSiteError("SITE_STATIC_RECONCILIATION_REQUIRED", 503); }
type HostScope = { siteId: string; accountId: string; operationId: string; expectedVersion: number };
type File = { path: string; content: string };
type Host = { read(scope: HostScope): Promise<unknown>; prepare(scope: HostScope & { manifestHash: string }): Promise<unknown>; publish(scope: HostScope & { manifestHash: string; files: File[] }): Promise<unknown> };
export type StaticPublishingDependencies = { store: typeof store; host(hostId: string, signal: AbortSignal): Host; bundle: typeof buildStaticSiteBundle; images: typeof assertSiteProjectImages; assetsBaseUrl(site: StaticSiteRow, publicationId: string): string; newsWidget?: typeof createStaticNewsWidget; socialLinks?: typeof readSiteSocialChannels };
const dependencies: StaticPublishingDependencies = { store, host: createStaticHostClient, bundle: buildStaticSiteBundle, images: assertSiteProjectImages,
  socialLinks: async (accountId, signal) => (await import("./siteSocialChannels")).readSiteSocialChannels(accountId, signal),
  assetsBaseUrl: (site, publicationId) => getStaticHost(site.host_id).getAssetsBaseUrl(site.id, publicationId) };
function parsedProject(value: unknown) {
  const project = parseGeneratedSite(value);
  if (!project) throw new StaticSiteError("SITE_STATIC_INVALID_REQUEST", 400);
  const serialized = JSON.stringify(project);
  if (Buffer.byteLength(serialized, "utf8") > 500000) throw new StaticSiteError("SITE_STATIC_INVALID_REQUEST", 400);
  return { project, serialized, hash: digest(serialized) };
}
function keyVersion(key: unknown, version: unknown) {
  if (!staticSiteUuid(key) || !Number.isSafeInteger(version) || Number(version) < 0 || Number(version) >= 2147483646) throw new StaticSiteError("SITE_STATIC_INVALID_REQUEST", 400);
  return { key, expectedVersion: Number(version) };
}
function filesFor(row: StaticPublicationRow): File[] {
  if (!row.bundle_files || !row.manifest_hash || row.bundle_files.length < 1 || row.bundle_files.length > 64) fail();
  const paths = new Set<string>(); let bytes = 0;
  for (const f of row.bundle_files) {
    if (!object(f) || typeof f.path !== "string" || typeof f.content !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_./-]{0,199}$/u.test(f.path)
      || f.path.split("/").some(p => !p || p === "." || p === "..") || paths.has(f.path) || Buffer.byteLength(f.content, "utf8") > 262144) fail();
    paths.add(f.path); bytes += Buffer.byteLength(f.content, "utf8");
  }
  const manifest = row.bundle_files.find(f => f.path === "inrcy-manifest.json");
  if (bytes > 1048576 || !manifest || digest(manifest.content) !== row.manifest_hash) fail();
  return row.bundle_files;
}
function hostState(value: unknown, site: StaticSiteRow, row: StaticPublicationRow) {
  if (!object(value) || !["absent", "prepared", "published", "unknown"].includes(String(value.status)) || value.siteId !== site.id || value.accountId !== site.account_id || value.operationId !== row.id || !Number.isSafeInteger(value.version)) fail();
  if (value.status !== "published" && value.version !== row.expected_version) fail();
  return value;
}
function retryPublicationProof(state: Record<string, unknown>, site: StaticSiteRow, row: StaticPublicationRow) {
  const p = state.retryProof;
  if (state.retryPublishSafe !== true || state.notApplied !== true || !object(p) || p.hostId !== site.host_id || p.siteId !== site.id || p.accountId !== site.account_id || p.operationId !== row.id
    || p.expectedVersion !== row.expected_version || p.currentVersion !== row.expected_version || p.manifestHash !== row.manifest_hash || p.currentExpectedPointerVerified !== true
    || typeof p.observedAt !== "string" || !Number.isFinite(Date.parse(p.observedAt)) || Date.parse(p.observedAt) > Date.now() + 5000 || Date.parse(p.observedAt) < Date.now() - 60000) return null;
  const untouched = p.version === 1 && state.status === "prepared"
    && p.publicationIntentPresent === false && p.newReleaseAbsent === true;
  const staged = p.version === 2 && state.status === "unknown"
    && p.publicationIntentPresent === true && p.publicationIntentMatches === true
    && p.stagedFilesOwnedAndMatching === true && p.noForeignFiles === true;
  if (!untouched && !staged) return null;
  return { ...p, source: "signed_static_host_read", proofHash: digest(JSON.stringify(p)) };
}
export function verifyStaticHostReceipt(value: unknown, site: StaticSiteRow, row: StaticPublicationRow) {
  const files = filesFor(row), expected = files.map(f => ({ path: f.path, sha256: digest(f.content), bytes: Buffer.byteLength(f.content, "utf8") })).sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const pages = (v: unknown) => {
    if (!Array.isArray(v)) fail();
    return v.map(p => { if (!object(p) || typeof p.key !== "string" || typeof p.path !== "string" || typeof p.url !== "string") fail(); return { key: p.key, path: p.path, url: p.url }; });
  };
  if (!object(value) || value.operationId !== row.id || value.siteId !== site.id || value.accountId !== site.account_id || value.hostId !== site.host_id
    || value.version !== row.version || value.manifestHash !== row.manifest_hash || value.technicalUrl !== site.technical_url || value.projectHash !== row.project_hash
    || value.baseUrl !== row.base_url || value.indexable !== row.indexable || JSON.stringify(pages(value.pages)) !== JSON.stringify(pages(row.pages)) || !Array.isArray(value.files)
    || typeof value.observedAt !== "string" || !Number.isFinite(Date.parse(value.observedAt)) || Date.parse(value.observedAt) > Date.now() + 5000) fail();
  const received = value.files.map(f => {
    if (!object(f) || typeof f.path !== "string" || typeof f.sha256 !== "string" || !Number.isSafeInteger(f.bytes)) fail();
    return { path: f.path, sha256: f.sha256, bytes: f.bytes };
  }).sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  if (JSON.stringify(received) !== JSON.stringify(expected)) fail();
  return value;
}
/** Durable markers precede both mutating transport calls. A replay only reads an
 * uncertain step; the endpoint's immutable journal must prove it finished. */
export async function executeStaticPublication(input: { access: SiteAccess; site: StaticSiteRow; publication: StaticPublicationRow; signal: AbortSignal; revalidate(): Promise<void> }, deps: StaticPublishingDependencies = dependencies): Promise<void> {
  const { access, site, signal, revalidate } = input;
  if (input.publication.status === "applied") return;
  const demo = pilotDemo(access.accountId, input.publication.project_hash);
  if (demo && input.publication.base_url !== site.technical_url && input.publication.base_url !== demo.url)
    throw new StaticSiteError("SITE_STATIC_CONFLICT");
  const observedOnly = await publishedFileReference(access,input.publication.project,signal) === null;
  if (observedOnly && !input.publication.publish_started) throw new StaticSiteError("SITE_IMPORT_REFINEMENT_UNAVAILABLE",409);
  await revalidate();
  const claimed = await deps.store.claimStaticPublication(access, site, input.publication, randomUUID(), signal);
  if (!claimed.lease) return;
  const lease = claimed.lease; let row = claimed.publication;
  const host = deps.host(site.host_id, signal), scope = { siteId: site.id, accountId: access.accountId, operationId: row.id, expectedVersion: row.expected_version };
  const step = async (name: Parameters<typeof store.stepStaticPublication>[3], options: Parameters<typeof store.stepStaticPublication>[5] = {}) => {
    row = await deps.store.stepStaticPublication(access, site, lease, name, signal, options); return row;
  };
  const reconcile = async (): Promise<boolean> => {
    await revalidate(); const result = hostState(await host.read(scope), site, row);
    if (result.status !== "published") return false;
    if (!row.publish_started) fail();
    const receipt = verifyStaticHostReceipt(result.receipt, site, row);
    await revalidate(); row = await deps.store.completeStaticPublication(access, site, lease, receipt, signal); return true;
  };
  try {
    // An old transport may have applied before the acknowledgement was lost.
    // Only read its exact receipt. A missing receipt never authorizes a retry.
    if (observedOnly) { await reconcile(); return; }
    if (!row.bundle_files || demo) {
      await deps.images(access.accountId, row.project, { signal }); await revalidate();
      const newsWidget = !demo && row.project.artDirection?.version === 2
        ? (deps.newsWidget ?? createStaticNewsWidget)({ siteId: site.id, accountId: access.accountId, accent: row.project.palette.accent, language: row.project.language }) : undefined;
      const contactAction = !demo && row.project.designSystem ? createSiteContactAction(site.id, access.accountId) : undefined;
      const socialLinks = demo ? undefined : await deps.socialLinks?.(access.accountId, signal);
      const bundle = deps.bundle({ project: row.project, baseUrl: row.base_url, indexable: row.indexable, siteId: site.id, publicationId: row.id, version: row.version, ...(contactAction ? { contactAction } : {}),
        assetsBaseUrl: deps.assetsBaseUrl(site, row.id), ...(demo ? { demo: true } : {}), ...(newsWidget ? { newsWidget } : {}), socialLinks });
      if (!row.bundle_files) await step("bundle", { manifestHash: bundle.manifestHash, pages: bundle.pages, files: bundle.files });
      else if (row.manifest_hash !== bundle.manifestHash) fail();
    }
    const files = filesFor(row);
    await revalidate(); let state = hostState(await host.read(scope), site, row);
    if (state.status === "published") { if (!row.publish_started) fail(); const receipt = verifyStaticHostReceipt(state.receipt, site, row); await revalidate(); row = await deps.store.completeStaticPublication(access, site, lease, receipt, signal); return; }
    const retryProof = row.publish_started ? retryPublicationProof(state, site, row) : null;
    if (state.status === "unknown" && !retryProof) return;
    if (row.publish_started && !retryProof) return;
    if (state.status === "absent") {
      if (row.prepare_started) return;
      await revalidate(); await step("prepare");
      await revalidate();
      state = hostState(await host.prepare({ ...scope, manifestHash: row.manifest_hash! }), site, row);
    }
    if (state.status !== "prepared" && !(state.status === "unknown" && retryProof) || !row.prepare_started) return;
    if (state.manifestHash !== row.manifest_hash) fail();
    if (!row.publish_started) await step("prepared");
    await deps.images(access.accountId, row.project, { signal }); await revalidate();
    if (row.publish_started) await step("publish_retry", { hostProof: retryProof });
    else await step("publish");
    await revalidate();
    const response = hostState(await host.publish({ ...scope, manifestHash: row.manifest_hash!, files }), site, row);
    if (response.status === "published") verifyStaticHostReceipt(response.receipt, site, row);
    await reconcile();
  } catch (error) {
    // A lost write/settlement response can only be followed by authenticated reads.
    if (!signal.aborted) { try { if (await reconcile()) return; } catch { /* The same intent remains unresolved. */ } }
    if (error instanceof StaticSiteError && error.code === "SITE_STATIC_CONFLICT") throw error;
  } finally {
    if (row.status !== "applied") {
      try { await deps.store.stepStaticPublication(access, site, lease, "release", AbortSignal.timeout(5000), { errorCode: "SITE_STATIC_RECONCILIATION_REQUIRED" }); } catch { /* The bounded lease expires; sticky transport markers remain. */ }
    }
  }
}
async function freshAccess(access: SiteAccess, signal: AbortSignal, callback: () => Promise<void>) {
  signal.throwIfAborted();
  const current = await requireSiteCreationRecoveryAccess(access.accountId, access.actorId, { signal, professionalCreation: siteProfessionalPublicationEnabled() });
  if (current.accountId !== access.accountId || current.actorId !== access.actorId) throw new StaticSiteError("SITE_STATIC_CONFLICT");
  await callback(); signal.throwIfAborted();
}
function dto(access: SiteAccess, state: Awaited<ReturnType<typeof store.readStaticState>>): StaticSiteResponse {
  return { ok: true, accountId: access.accountId, site: state.site ? store.staticSiteDto(state.site) : null, publication: state.site && state.publication ? store.staticPublicationDto(state.publication, state.site) : null };
}
async function execute(access: SiteAccess, site: StaticSiteRow, row: StaticPublicationRow, signal: AbortSignal, revalidate: () => Promise<void>, authorizedLaunchId?: string) {
  // An activation is resumed only by the domain coordinator. A generic resume,
  // replay or worker has no proof of the current routing and ownership.
  if (!isSiteAdminPilotAccount(access.accountId) && row.domain_launch_id && row.status !== "applied"
    && (authorizedLaunchId !== row.domain_launch_id || row.actor_id !== access.actorId)) throw new StaticSiteError("SITE_STATIC_CONFLICT");
  const currentAuthority = async () => {
    if (row.actor_id !== access.actorId) await requireSiteCreationRecoveryAccess(access.accountId, row.actor_id, { signal, professionalCreation: siteProfessionalPublicationEnabled() });
    await freshAccess(access, signal, revalidate);
  };
  await executeStaticPublication({ access, site, publication: row, signal, revalidate: currentAuthority });
  await freshAccess(access, signal, revalidate);
  return dto(access, await store.readStaticState(access, signal, row.id));
}
export async function readStaticSiteState(request: Request) {
  const access = await requireSiteCreationAccess(request), params = new URL(request.url).searchParams;
  if ([...params.keys()].some(k => k !== "publicationId") || params.getAll("publicationId").length > 1 || params.has("publicationId") && !staticSiteUuid(params.get("publicationId"))) throw new StaticSiteError("SITE_STATIC_INVALID_REQUEST", 400);
  let state = await store.readStaticState(access, request.signal, params.get("publicationId"));
  // Draft recovery must never turn a private domain operation into a normal
  // direct publication to retry. Keep the last applied snapshot for the editor.
  if (!params.has("publicationId") && !isSiteAdminPilotAccount(access.accountId) && state.publication?.domain_launch_id
    && state.publication.status !== "applied" && state.site?.current_publication_id) {
    state = await store.readStaticState(access, request.signal, state.site.current_publication_id);
  }
  await freshAccess(access, request.signal, async () => { const current = await requireSiteCreationAccess(request); if (current.accountId !== access.accountId || current.actorId !== access.actorId) throw new StaticSiteError("SITE_STATIC_CONFLICT"); });
  return dto(access, state);
}
export async function publishStaticSite(request: Request, body: Record<string, unknown>) {
  if (Object.keys(body).some(k => !["project", "idempotencyKey", "expectedVersion"].includes(k))) throw new StaticSiteError("SITE_STATIC_INVALID_REQUEST", 400);
  const access = await requireSiteCreationAccess(request), input = { ...parsedProject(body.project), ...keyVersion(body.idempotencyKey, body.expectedVersion) }, signal = AbortSignal.any([request.signal, AbortSignal.timeout(100000)]);
  const demo = pilotDemo(access.accountId, input.hash);
  const validate = async () => { const current = await requireSiteCreationAccess(request); if (current.accountId !== access.accountId || current.actorId !== access.actorId) throw new StaticSiteError("SITE_STATIC_CONFLICT"); };
  await validate(); const state = await store.readStaticState(access, signal, null, input.key); let site = state.site;
  if (demo && site?.domain_state === "live" && site.public_url !== demo.url) throw new StaticSiteError("SITE_STATIC_CONFLICT");
  if (state.publication) {
    if (state.publication.project_hash !== input.hash || state.publication.expected_version !== input.expectedVersion) throw new StaticSiteError("SITE_STATIC_CONFLICT");
    return execute(access, site!, state.publication, signal, validate);
  }
  await requirePublishedFileReference(access,input.project,signal);
  if (!site) {
    if (input.expectedVersion !== 0) throw new StaticSiteError("SITE_STATIC_CONFLICT");
    const id = randomUUID(), selected = selectStaticHost(id); await validate(); site = await store.ensureStaticSite(access, { id, hostId: selected.id, technicalUrl: selected.technicalUrl }, signal);
  }
  const row = await store.beginStaticPublication(access, site, { ...input, baseUrl: site.domain_state === "live" ? site.public_url! : site.technical_url, indexable: site.domain_state === "live", domainLaunchId: null }, signal);
  return execute(access, site, row, signal, validate);
}
export async function resumeStaticSitePublication(request: Request, publicationId: unknown) {
  if (!staticSiteUuid(publicationId)) throw new StaticSiteError("SITE_STATIC_INVALID_REQUEST", 400);
  const access = await requireSiteCreationAccess(request), signal = AbortSignal.any([request.signal, AbortSignal.timeout(100000)]), state = await store.readStaticState(access, signal, publicationId);
  if (!state.site || !state.publication) throw new StaticSiteError("SITE_STATIC_CONFLICT");
  return execute(access, state.site, state.publication, signal, async () => { const current = await requireSiteCreationAccess(request); if (current.accountId !== access.accountId || current.actorId !== access.actorId) throw new StaticSiteError("SITE_STATIC_CONFLICT"); });
}
/** Durable worker entry for an already accepted publication, without a synthetic HTTP request. */
export async function recoverStaticSitePublication(accountId: string, actorId: string, publicationId: string, parentSignal: AbortSignal) {
  if (!staticSiteUuid(accountId) || !staticSiteUuid(actorId) || !staticSiteUuid(publicationId)) throw new StaticSiteError("SITE_STATIC_INVALID_REQUEST", 400);
  const signal = AbortSignal.any([parentSignal, AbortSignal.timeout(100000)]);
  const pilot = isSiteAdminPilotAccount(accountId);
  const authorize = async () => {
    if (!pilot && !siteProfessionalPublicationEnabled()) throw new StaticSiteError("SITE_STATIC_CONFLICT");
    const current = await requireSiteCreationRecoveryAccess(accountId, actorId, { signal, infrastructureOnly: pilot, professionalCreation: !pilot });
    if (current.accountId !== accountId || current.actorId !== actorId || current.canManageInfrastructure !== pilot) throw new StaticSiteError("SITE_STATIC_CONFLICT");
    return current;
  };
  const access = await authorize();
  const state = await store.readStaticState(access, signal, publicationId);
  if (!state.site || !state.publication || state.publication.actor_id !== actorId) throw new StaticSiteError("SITE_STATIC_CONFLICT");
  return execute(access, state.site, state.publication, signal, async () => { await authorize(); });
}
/** Server-only domain stage/activation. Keys, phase, URL and snapshot are checked
 * against the persisted launch by SQL; HTTP cannot supply this execution mode. */
export async function publishStaticDomainRelease(access: SiteAccess, input: { siteId: string; project: SiteGeneratedProject; idempotencyKey: string; expectedVersion: number; baseUrl: string; indexable: boolean }, signal: AbortSignal, revalidate: () => Promise<void>) {
  const pilot = isSiteAdminPilotAccount(access.accountId);
  if (access.canManageInfrastructure !== pilot) throw new StaticSiteError("SITE_STATIC_CONFLICT");
  signal.throwIfAborted();
  if (!pilot) {
    const { siteProfessionalDomainsEnabled, requireSiteDomainOwner } = await import("./siteProfessionalDomains");
    if (!siteProfessionalDomainsEnabled()) throw new StaticSiteError("SITE_STATIC_CONFLICT");
    await requireSiteDomainOwner(access, signal);
  }
  const parsed = { ...parsedProject(input.project), ...keyVersion(input.idempotencyKey, input.expectedVersion) };
  const demo = pilotDemo(access.accountId, parsed.hash);
  if (demo && input.baseUrl !== demo.url) throw new StaticSiteError("SITE_STATIC_CONFLICT");
  await requirePublishedFileReference(access,parsed.project,signal);
  await freshAccess(access, signal, revalidate); const state = await store.readStaticState(access, signal);
  if (!state.site || state.site.id !== input.siteId || !store.staticHttpsUrl(input.baseUrl) || typeof input.indexable !== "boolean") throw new StaticSiteError("SITE_STATIC_CONFLICT");
  const launchId = await store.authorizeStaticDomainRelease(access, input.siteId, parsed.key, parsed.hash, input.baseUrl, input.indexable, signal);
  const row = await store.beginStaticPublication(access, state.site, { ...parsed, baseUrl: input.baseUrl, indexable: input.indexable, domainLaunchId: launchId }, signal);
  if (row.domain_launch_id !== launchId || row.actor_id !== access.actorId || row.idempotency_key !== parsed.key
    || row.project_hash !== parsed.hash || row.base_url !== input.baseUrl || row.indexable !== input.indexable
    || row.expected_version !== input.expectedVersion) throw new StaticSiteError("SITE_STATIC_CONFLICT");
  // The domain coordinator revalidates the current owner on each dispatch.
  return execute(access, state.site, row, signal, revalidate, launchId);
}
