import type { SiteGeneratedProject } from "@/lib/sites/generationContracts";
import type { StaticSite, StaticPublication, StaticSiteResponse } from "@/lib/sites/siteStaticContracts";
import { parseGeneratedSite } from "@/lib/sites/generatedProject";
import { requestSiteJson, SiteConnectionRequestError } from "./siteConnectionClient";
import { waitForDirectPublicAvailability } from "./siteDirectAvailabilityClient";

export type DirectLaunchIntent = { version: 1; accountId: string; key: string; hash: string; expectedVersion: number;
  publicationId: string | null; status: "prepared" | "submitting" | "pending" | "applied" | "needs_attention"; projectSnapshot: SiteGeneratedProject };
const uuid = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(v);
const hash = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{64}$/u.test(v);
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const version = (v: unknown): v is number => Number.isSafeInteger(v) && Number(v) >= 0 && Number(v) < 2147483646;
const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
function invalid(): never { throw new SiteConnectionRequestError("SITE_INVALID_RESPONSE"); }
function https(v: unknown): v is string { if (typeof v !== "string") return false; try { const u = new URL(v); return u.protocol === "https:" && !u.username && !u.password && !u.port && !u.search && !u.hash && u.pathname.endsWith("/") && u.href === v; } catch { return false; } }
export async function directProjectHash(project: SiteGeneratedProject) {
  const parsed = parseGeneratedSite(project); if (!parsed) throw new SiteConnectionRequestError("SITE_INVALID_REQUEST");
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(parsed)));
  return Array.from(new Uint8Array(bytes), v => v.toString(16).padStart(2, "0")).join("");
}
/** A distinct publication journal. Generation/WordPress keys are never inputs. */
export function parseDirectLaunchIntent(v: unknown, accountId: string): DirectLaunchIntent | null {
  if (!object(v) || v.version !== 1 || v.accountId !== accountId || !uuid(v.key) || !hash(v.hash) || !version(v.expectedVersion)
    || v.publicationId !== null && !uuid(v.publicationId) || !["prepared", "submitting", "pending", "applied", "needs_attention"].includes(String(v.status))) return null;
  const projectSnapshot = parseGeneratedSite(v.projectSnapshot); if (!projectSnapshot) return null;
  return { version: 1, accountId, key: v.key, hash: v.hash, expectedVersion: v.expectedVersion, publicationId: v.publicationId as string | null,
    status: v.status as DirectLaunchIntent["status"], projectSnapshot };
}
async function response(v: unknown, accountId: string): Promise<StaticSiteResponse> {
  if (!object(v) || v.ok !== true || v.accountId !== accountId || !Object.hasOwn(v, "site") || !Object.hasOwn(v, "publication")) invalid();
  const raw = v.site; let site: StaticSite | null = null;
  if (raw !== null) {
    if (!object(raw) || !uuid(raw.id) || raw.accountId !== accountId || raw.provider !== "ovh_static" || typeof raw.hostId !== "string" || raw.hostId.length > 64
      || !https(raw.technicalUrl) || !version(raw.version) || raw.publicationId !== null && !uuid(raw.publicationId) || !["preparing", "ready", "needs_attention"].includes(String(raw.state))
      || !["unconfigured", "pending", "live"].includes(String(raw.domainState)) || raw.publicDomain !== null && typeof raw.publicDomain !== "string"
      || raw.publicUrl !== null && !https(raw.publicUrl) || raw.domainState === "live" && (!raw.publicDomain || raw.publicUrl !== `https://${raw.publicDomain}/`)) invalid();
    site = { id: raw.id, accountId, provider: "ovh_static", hostId: raw.hostId, technicalUrl: raw.technicalUrl, version: raw.version, publicationId: raw.publicationId as string | null,
      state: raw.state as StaticSite["state"], publicDomain: raw.publicDomain as string | null, publicUrl: raw.publicUrl as string | null, domainState: raw.domainState as StaticSite["domainState"] };
  }
  const p = v.publication; let publication: StaticPublication | null = null;
  if (p !== null) {
    if (!site || !object(p) || !uuid(p.id) || p.siteId !== site.id || !uuid(p.idempotencyKey) || !hash(p.projectHash) || !version(p.expectedVersion) || p.version !== p.expectedVersion + 1
      || p.manifestHash !== null && !hash(p.manifestHash) || p.technicalUrl !== site.technicalUrl || !https(p.baseUrl) || typeof p.indexable !== "boolean"
      || !["pending", "applied", "needs_attention"].includes(String(p.status)) || !["pending", "preparing", "prepared", "dispatching", "unknown", "applied"].includes(String(p.phase))
      || (p.status === "applied") !== (p.phase === "applied") || !Array.isArray(p.pages) || p.pages.length > 8) invalid();
    const projectSnapshot = parseGeneratedSite(p.projectSnapshot);
    if (!projectSnapshot || await directProjectHash(projectSnapshot) !== p.projectHash) invalid();
    const pages = p.pages.map((page: unknown) => { if (!object(page) || typeof page.key !== "string" || typeof page.path !== "string" || typeof page.url !== "string"
      || !projectSnapshot.pages.some(item => item.id === page.key) || page.path !== (page.key === "home" ? "index.html" : `${page.key}/index.html`) || page.url !== new URL(page.key === "home" ? "./" : `${page.key}/`, p.baseUrl as string).href) invalid();
      return { key: page.key as StaticPublication["pages"][number]["key"], path: page.path, url: page.url }; });
    if (new Set(pages.map(page => page.key)).size !== pages.length || p.status === "applied" && (pages.length !== projectSnapshot.pages.length || !hash(p.manifestHash))) invalid();
    publication = { id: p.id, siteId: site.id, idempotencyKey: p.idempotencyKey, status: p.status as StaticPublication["status"], phase: p.phase as StaticPublication["phase"], projectHash: p.projectHash,
      expectedVersion: p.expectedVersion, version: Number(p.version), manifestHash: p.manifestHash as string | null, technicalUrl: site.technicalUrl, pages, baseUrl: p.baseUrl, indexable: p.indexable, projectSnapshot };
  }
  return { ok: true, accountId, site, publication };
}
export async function readDirectSiteState(accountId: string, signal: AbortSignal, publicationId?: string) {
  if (publicationId !== undefined && !uuid(publicationId)) throw new SiteConnectionRequestError("SITE_STATIC_INVALID_REQUEST");
  return response(await requestSiteJson<unknown>(`/api/sites/direct${publicationId ? `?publicationId=${encodeURIComponent(publicationId)}` : ""}`, accountId, signal), accountId);
}
export function directIntentFromPublication(accountId: string, publication: StaticPublication): DirectLaunchIntent {
  return { version: 1, accountId, key: publication.idempotencyKey, hash: publication.projectHash, expectedVersion: publication.expectedVersion,
    publicationId: publication.id, status: publication.status, projectSnapshot: copy(publication.projectSnapshot) };
}
export async function readSavedDirectLaunch(accountId: string, signal: AbortSignal, initial?: ReturnType<typeof readDirectSiteState>) {
  const current = await (initial ?? readDirectSiteState(accountId, signal));
  signal.throwIfAborted();
  if (current.publication?.status === "applied" && (current.site?.publicationId !== current.publication.id || current.site.version !== current.publication.version)) return null;
  return current.publication ? { project: current.publication.projectSnapshot, directIntent: directIntentFromPublication(accountId, current.publication), publicationRequested: true } : null;
}
const wait = (signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  signal.throwIfAborted(); const timer = setTimeout(() => { signal.removeEventListener("abort", abort); resolve(); }, 20000);
  const abort = () => { clearTimeout(timer); signal.removeEventListener("abort", abort); reject(new SiteConnectionRequestError("SITE_ABORTED")); }; signal.addEventListener("abort", abort, { once: true });
});
export class DirectLaunchClientError extends SiteConnectionRequestError {
  constructor(code: string, readonly intent: DirectLaunchIntent | null) { super(code); }
}
export async function launchDirectSite(input: { accountId: string; project: SiteGeneratedProject; intent?: DirectLaunchIntent | null; signal: AbortSignal; refreshPublicationId?: string;
  persistIntent(intent: DirectLaunchIntent): void | boolean | Promise<void | boolean>; onStage?(stage: "publishing" | "queued" | "ready"): void;
  onState?(state: StaticSiteResponse): void;
  waitForPublication?: (signal: AbortSignal) => Promise<void>; waitForPublicVerification?: (signal: AbortSignal) => Promise<void> }) {
  const project = parseGeneratedSite(input.project); if (!project) throw new SiteConnectionRequestError("SITE_INVALID_REQUEST");
  const projectHash = await directProjectHash(project), { accountId, signal } = input;
  let intent = parseDirectLaunchIntent(input.intent, accountId), resumed = false;
  const remember = async () => { signal.throwIfAborted(); if (!intent || await input.persistIntent(copy(intent)) === false) throw new SiteConnectionRequestError("SITE_CREATE_STORAGE_UNAVAILABLE"); signal.throwIfAborted(); };
  const accept = async (state: StaticSiteResponse, exact = false) => {
    const p = state.publication; if (!p || !state.site || exact && intent && (p.idempotencyKey !== intent.key || p.projectHash !== intent.hash || p.expectedVersion !== intent.expectedVersion || intent.publicationId && p.id !== intent.publicationId)) invalid();
    intent = directIntentFromPublication(accountId, p); await remember(); input.onState?.(state); return p;
  };
  const finish = async (state: StaticSiteResponse) => {
    const p = await accept(state, true); if (p.status !== "applied" || !state.site) invalid();
    input.onStage?.("queued");
    await waitForDirectPublicAvailability({ accountId, publication: p, signal, wait: input.waitForPublicVerification, onPending: () => input.onStage?.("queued") });
    signal.throwIfAborted();
    input.onStage?.("ready"); return { publication: p, site: state.site, technicalUrl: state.site.technicalUrl, intent: copy(intent!), resumed, projectMatchesPublication: p.projectHash === projectHash };
  };
  try {
    if (intent && await directProjectHash(intent.projectSnapshot) !== intent.hash) throw new SiteConnectionRequestError("SITE_STATIC_CONFLICT");
    let current = await readDirectSiteState(accountId, signal);
    if (current.publication && current.publication.status !== "applied") { resumed = true; await accept(current); }
    else if (intent && intent.status !== "applied" && intent.publicationId) { resumed = true; current = await readDirectSiteState(accountId, signal, intent.publicationId); await accept(current, true); if (current.publication?.status === "applied") return finish(current); }
    else if (current.publication?.status === "applied" && current.publication.projectHash === projectHash && current.publication.id !== input.refreshPublicationId) { resumed = true; intent = directIntentFromPublication(accountId, current.publication); return finish(current); }
    if (!intent || intent.status === "applied") { intent = { version: 1, accountId, key: crypto.randomUUID(), hash: projectHash, expectedVersion: current.site?.version ?? 0, publicationId: null, status: "prepared", projectSnapshot: copy(project) }; await remember(); }
    input.onStage?.("publishing");
    if (intent.publicationId) current = await response(await requestSiteJson<unknown>("/api/sites/direct/resume", accountId, signal, "POST", { publicationId: intent.publicationId }), accountId);
    else { intent.status = "submitting"; await remember(); current = await response(await requestSiteJson<unknown>("/api/sites/direct", accountId, signal, "POST", { project: intent.projectSnapshot, idempotencyKey: intent.key, expectedVersion: intent.expectedVersion }), accountId); }
    await accept(current, true);
    for (let attempt = 0; attempt < 12; attempt++) {
      if (current.publication?.status === "applied") return finish(current);
      input.onStage?.("queued"); await (input.waitForPublication ?? wait)(signal);
      current = await readDirectSiteState(accountId, signal, intent.publicationId!); await accept(current, true);
      if (current.publication?.status !== "applied") {
        current = await response(await requestSiteJson<unknown>("/api/sites/direct/resume", accountId, signal, "POST", { publicationId: intent.publicationId }), accountId);
        await accept(current, true);
      }
    }
    throw new SiteConnectionRequestError("SITE_STATIC_RECONCILIATION_REQUIRED");
  } catch (error) { signal.throwIfAborted(); throw new DirectLaunchClientError(error instanceof SiteConnectionRequestError ? error.code : "SITE_REQUEST_FAILED", intent ? copy(intent) : null); }
}
