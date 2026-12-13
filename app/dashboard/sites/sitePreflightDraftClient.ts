import type { SiteGeneratedProject } from "@/lib/sites/generationContracts";
import { parseGeneratedSite } from "@/lib/sites/generatedProject";
import { normalizeSiteDomain } from "@/lib/sites/domainName";
import { SITE_PREFLIGHT_PROJECT_MAX_BYTES, parseSitePreflightCheckpoint, parseSitePreflightDomainContext, parseSitePreflightDraft, type SitePreflightCheckpoint, type SitePreflightDomainContext, type SitePreflightDraft } from "@/lib/sites/preflightDraftContracts";
import type { RetainedDomainSelection } from "./domainSelectionClient";
import { createSiteLaunchIntent, parseSiteLaunchIntent, type SiteLaunchIntent } from "./siteCreateClient";
import { requestSiteJson, SiteConnectionRequestError } from "./siteConnectionClient";

const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
async function sha(v: unknown) {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(v)))), b => b.toString(16).padStart(2, "0")).join("");
}
const snapshotHash = (projectHash: string, prepareKey: string, publicationKey: string, domainContext: SitePreflightDomainContext | null) => sha({ version: 1, projectHash, prepareKey, publicationKey, domainContext });
async function checked(value: unknown): Promise<SitePreflightDraft> {
  const parsed = parseSitePreflightDraft(value);
  if (!parsed || await sha(parsed.project) !== parsed.projectHash) throw new SiteConnectionRequestError("SITE_INVALID_RESPONSE");
  return parsed;
}
export type SiteDraftHandoff = { accountId: string; project: SiteGeneratedProject; intent: SiteLaunchIntent; checkpoint: SitePreflightCheckpoint; savedAt: string };
export type SavedSitePreflight = Omit<SiteDraftHandoff, "accountId"> & { domain: RetainedDomainSelection | null; publishedFileProjectId?: string };
/** An import handoff is a confirmed nameless copy, never permission to publish. */
export async function validateSiteDraftHandoff(value: SiteDraftHandoff, accountId: string): Promise<SavedSitePreflight> {
  const project = parseGeneratedSite(value.project), intent = parseSiteLaunchIntent(value.intent, accountId), checkpoint = parseSitePreflightCheckpoint(value.checkpoint);
  if (value.accountId !== accountId || !project || !intent || !checkpoint || !Number.isFinite(Date.parse(value.savedAt))) throw new SiteConnectionRequestError("SITE_ACCOUNT_CHANGED");
  const hash = await sha(project), committedHash = intent.preparation?.hash ?? intent.publication?.hash;
  if (hash !== committedHash || checkpoint.snapshotHash !== await snapshotHash(hash, intent.prepareKey, intent.publicationKey ?? intent.prepareKey, null)) throw new SiteConnectionRequestError("SITE_INVALID_RESPONSE");
  return { project, intent, checkpoint, savedAt: value.savedAt, domain: null };
}
async function restored(draft: SitePreflightDraft, accountId: string): Promise<SavedSitePreflight> {
  return { project: draft.project, savedAt: draft.updatedAt, intent: { version: 1, accountId, prepareKey: draft.prepareKey, publicationKey: draft.publicationKey,
    publicationExpectedVersion: draft.publicationExpectedVersion, preparation: { requestId: null, hash: draft.projectHash, project: draft.project }, publication: null },
    checkpoint: { draftKey: draft.draftKey, version: draft.version, snapshotHash: await snapshotHash(draft.projectHash, draft.prepareKey, draft.publicationKey, draft.domainContext) },
    domain: draft.domainContext ? { version: 1, accountId, domain: draft.domainContext.domain, asciiDomain: draft.domainContext.domain, mode: draft.domainContext.mode,
      selectedAt: draft.createdAt, ownership: "unverified", registrationAllowed: false, availability: null } : null };
}
/** Restore an already confirmed server snapshot; this neither reads providers nor authorizes publishing. */
export async function savedSitePreflightFromDraft(value: unknown, accountId: string): Promise<SavedSitePreflight> {
  return restored(await checked(value), accountId);
}
/** A read only restores data. It cannot authorize or resume publication. */
export async function readSavedSitePreflight(accountId: string, signal: AbortSignal): Promise<SavedSitePreflight | null> {
  const response = await requestSiteJson<{ accountId: string; draft: unknown; publishedFileProjectId?:string }>("/api/sites/drafts", accountId, signal);
  signal.throwIfAborted();
  if (response.accountId !== accountId) throw new SiteConnectionRequestError("SITE_ACCOUNT_CHANGED");
  if (response.draft == null) return null;
  const saved=await restored(await checked(response.draft), accountId);
  return response.publishedFileProjectId===saved.project.id ? {...saved,publishedFileProjectId:saved.project.id} : saved;
}
type SiteDraftCheckpointInput = {
  accountId: string; project: SiteGeneratedProject; intent?: SiteLaunchIntent | null;
  checkpoint?: SitePreflightCheckpoint | null; signal: AbortSignal;
  checkCurrent?: () => void;
  persist: (state: { intent: SiteLaunchIntent; checkpoint: SitePreflightCheckpoint }) => boolean | void | Promise<boolean | void>;
};
/** Save generated/imported work before choosing a name. This cannot allocate or authorize publication. */
export function checkpointSiteDraftWithoutDomain(input: SiteDraftCheckpointInput) {
  return checkpointSiteDraft(input, null, true);
}
/** Saving a preview may retain its chosen name, without claiming registrar ownership or publication. */
export async function checkpointSiteDraftPreview(input: SiteDraftCheckpointInput & { domain?: RetainedDomainSelection | null }) {
  return checkpointSiteDraft(input, input.domain ? contextFor(input.accountId, input.domain) : null, true);
}
function contextFor(accountId: string, domain: RetainedDomainSelection) {
  const asciiDomain = normalizeSiteDomain(domain.asciiDomain)?.asciiDomain;
  const context = parseSitePreflightDomainContext({ version: 1, domain: asciiDomain, mode: domain.mode });
  if (!context || normalizeSiteDomain(domain.domain)?.asciiDomain !== asciiDomain || domain.accountId !== accountId) throw new SiteConnectionRequestError("SITE_ACCOUNT_CHANGED");
  return context;
}
/** The final-click copy additionally binds an already selected canonical domain. */
export async function checkpointSitePreflight(input: SiteDraftCheckpointInput & { domain: RetainedDomainSelection }) {
  return checkpointSiteDraft(input, contextFor(input.accountId, input.domain), false);
}
async function checkpointSiteDraft({ accountId, project, intent: saved, checkpoint: previous, signal, persist, checkCurrent }: SiteDraftCheckpointInput,
  domainContext: SitePreflightDomainContext | null, mutableDraft: boolean): Promise<{ intent: SiteLaunchIntent; checkpoint: SitePreflightCheckpoint; savedAt: string }> {
  signal.throwIfAborted();
  const current = parseGeneratedSite(project);
  let intent = saved ? parseSiteLaunchIntent(saved, accountId) : createSiteLaunchIntent(accountId);
  if (!current || !intent) throw new SiteConnectionRequestError("SITE_ACCOUNT_CHANGED");
  if (new TextEncoder().encode(JSON.stringify(current)).byteLength > SITE_PREFLIGHT_PROJECT_MAX_BYTES) throw new SiteConnectionRequestError("SITE_BODY_TOO_LARGE");
  if (intent.publication && (intent.publicationExpectedVersion !== intent.publication.expectedVersion || intent.publicationKey !== intent.publication.key)) throw new SiteConnectionRequestError("SITE_PUBLISH_RECONCILIATION_REQUIRED");
  const currentHash = await sha(current);
  if (intent.publication?.status === "applied" && intent.publication.hash !== currentHash) intent = createSiteLaunchIntent(accountId);
  if (mutableDraft) {
    if (intent.publication || intent.preparation?.requestId) {
      const immutableHash = intent.publication?.hash ?? intent.preparation?.hash;
      if (immutableHash !== currentHash) throw new SiteConnectionRequestError("SITE_PUBLISH_RECONCILIATION_REQUIRED");
    } else intent.preparation = { requestId: null, hash: currentHash, project: current };
  }
  const snapshot = intent.preparation?.project ?? intent.publication?.project ?? current, projectHash = await sha(snapshot);
  if (intent.preparation && intent.preparation.hash !== projectHash || intent.publication && intent.publication.hash !== projectHash) throw new SiteConnectionRequestError("SITE_PUBLISH_RECONCILIATION_REQUIRED");
  if (!intent.publication) intent.preparation ??= { requestId: null, hash: projectHash, project: snapshot };
  const publicationKey = intent.publicationKey ?? intent.prepareKey, signature = await snapshotHash(projectHash, intent.prepareKey, publicationKey, domainContext);
  const old = parseSitePreflightCheckpoint(previous), checkpoint = old?.snapshotHash === signature ? copy(old) : { draftKey: crypto.randomUUID(), version: 0, snapshotHash: signature };
  const remember = async (state: { intent: SiteLaunchIntent; checkpoint: SitePreflightCheckpoint }) => {
    signal.throwIfAborted();
    try { await persist(copy(state)); }
    catch (issue) {
      if (checkCurrent || !(issue instanceof SiteConnectionRequestError) || issue.code !== "SITE_CREATE_STORAGE_UNAVAILABLE") throw issue;
      // The server copy can preserve this operation when browser storage is unavailable.
    }
    signal.throwIfAborted();
  };
  // Keep the copy key in memory/local storage before the POST; a lost acknowledgement replays it exactly.
  await remember({ intent, checkpoint });
  checkCurrent?.();
  const response = await requestSiteJson<{ accountId: string; draft: unknown }>("/api/sites/drafts", accountId, signal, "POST", {
    draftKey: checkpoint.draftKey, prepareKey: intent.prepareKey, expectedDraftVersion: checkpoint.version, project: snapshot, projectHash, domainContext,
    publicationKey, publicationExpectedVersion: intent.publicationExpectedVersion ?? intent.publication?.expectedVersion ?? null,
  });
  signal.throwIfAborted(); if (response.accountId !== accountId) throw new SiteConnectionRequestError("SITE_ACCOUNT_CHANGED");
  const confirmed = await checked(response.draft);
  if (confirmed.draftKey !== checkpoint.draftKey || confirmed.prepareKey !== intent.prepareKey || confirmed.publicationKey !== publicationKey || confirmed.projectHash !== projectHash
    || JSON.stringify(confirmed.domainContext) !== JSON.stringify(domainContext) || intent.publicationExpectedVersion != null && confirmed.publicationExpectedVersion !== intent.publicationExpectedVersion) throw new SiteConnectionRequestError("SITE_CONFLICT");
  intent.publicationExpectedVersion = confirmed.publicationExpectedVersion; checkpoint.version = confirmed.version;
  const state = { intent, checkpoint }; await remember(state); return { ...state, savedAt: confirmed.updatedAt };
}
