import type { SiteGeneratedProject } from "@/lib/sites/generationContracts";
import { parseGeneratedSite } from "@/lib/sites/generatedProject";
import { isLegacyFileSite } from "@/lib/sites/siteLegacyFileProject";
import { normalizeSiteDomain } from "@/lib/sites/domainName";
import type { SitePreflightCheckpoint } from "@/lib/sites/preflightDraftContracts";
import type { RetainedDomainSelection } from "./domainSelectionClient";
import { createSiteLaunchIntent, parseSiteLaunchIntent, type SiteLaunchIntent } from "./siteCreateClient";
import { readSavedDirectLaunch, parseDirectLaunchIntent, type DirectLaunchIntent, type readDirectSiteState } from "./siteDirectClient";
import { readSavedSitePreflight } from "./sitePreflightDraftClient";
import { emptySiteQuickDraft, projectMediaSelection, quickMediaSignature, type SiteQuickDraft } from "./siteQuickCreateDraft";
import { SiteConnectionRequestError } from "./siteConnectionClient";

export type SiteDraftRecovery = { project: SiteGeneratedProject; intent: SiteLaunchIntent; publicationRequested: boolean; publishedFileProjectId?:string;
  directIntent?: DirectLaunchIntent | null; domain: RetainedDomainSelection | null; checkpoint: SitePreflightCheckpoint | null; savedAt: string | null };
/** Recover accepted direct snapshots and common preflight drafts without any pool request. */
export async function readSiteDraftRecovery(accountId: string, signal: AbortSignal, initial?: ReturnType<typeof readDirectSiteState> | null): Promise<SiteDraftRecovery | null> {
  // Only overlap the two authorised GETs on opening. An accepted publication
  // still takes precedence, even if the draft finishes first or fails.
  const openingDraft = initial ? Promise.allSettled([readSavedSitePreflight(accountId, signal)]) : null;
  let direct: Awaited<ReturnType<typeof readSavedDirectLaunch>> = null;
  try { if (initial !== null) direct = await readSavedDirectLaunch(accountId, signal, initial); }
  catch (issue) { signal.throwIfAborted(); if (issue instanceof SiteConnectionRequestError && ["SITE_ACCOUNT_CHANGED", "SITE_TIMEOUT"].includes(issue.code)) throw issue; }
  const publishedFileProjectId = direct?.directIntent.status === "applied" && isLegacyFileSite(direct.project) ? direct.project.id : undefined;
  const recoveredDirect = (): SiteDraftRecovery | null => direct
    ? { ...direct, ...(publishedFileProjectId?{publishedFileProjectId}:{}), intent: createSiteLaunchIntent(accountId), domain: null, checkpoint: null, savedAt: null } : null;
  if (direct && direct.directIntent.status !== "applied") return recoveredDirect();
  try {
    const first = openingDraft && (await openingDraft)[0];
    if (first?.status === "rejected") throw first.reason;
    const saved = first ? first.value : await readSavedSitePreflight(accountId, signal);
    if (saved && (!isLegacyFileSite(saved.project) || saved.publishedFileProjectId===saved.project.id || publishedFileProjectId===saved.project.id))
      return { ...saved, ...(isLegacyFileSite(saved.project)?{publishedFileProjectId:saved.project.id}:{}), publicationRequested: false };
  } catch (issue) {
    signal.throwIfAborted();
    if (issue instanceof SiteConnectionRequestError && ["SITE_ACCOUNT_CHANGED", "SITE_TIMEOUT"].includes(issue.code)) throw issue;
  }
  signal.throwIfAborted(); return recoveredDirect();
}
const domainIdentity = (v: RetainedDomainSelection | null) => v ? JSON.stringify([normalizeSiteDomain(v.asciiDomain)?.asciiDomain, v.mode]) : null;
/** Timestamps label the cloud copy; an absent local timestamp never proves which copy is newer. */
export function siteDraftRecoveryDisposition(local: SiteQuickDraft, saved: SiteDraftRecovery): "empty" | "same" | "different" {
  if (local.accountId !== saved.intent.accountId) throw new SiteConnectionRequestError("SITE_ACCOUNT_CHANGED");
  if (!local.result && !local.instructions.trim() && !local.media.images.length && !local.media.video && !local.imagePending && !Object.keys(local.answers).length) return "empty";
  if (!local.result || JSON.stringify(parseGeneratedSite(local.result.project)) !== JSON.stringify(saved.project)
    || !local.enrichmentComplete || local.imagePending || local.mediaRecoveryBlocked
    || local.instructions.trim() !== local.generatedInstructions.trim() || domainIdentity(local.domain) !== domainIdentity(saved.domain)) return "different";
  if (saved.directIntent) {
    const direct = parseDirectLaunchIntent(local.directIntent, local.accountId);
    return direct && direct.key === saved.directIntent.key && direct.hash === saved.directIntent.hash && direct.publicationId === saved.directIntent.publicationId ? "same" : "different";
  }
  const intent = parseSiteLaunchIntent(local.launchJournal, local.accountId);
  if (!intent || intent.prepareKey !== saved.intent.prepareKey || intent.publicationKey !== saved.intent.publicationKey
    || saved.intent.publicationExpectedVersion != null && intent.publicationExpectedVersion !== saved.intent.publicationExpectedVersion) return "different";
  return "same";
}
/** Pure selection. The caller must obtain an explicit choice before replacing meaningful local work. */
export function siteDraftFromRecovery(accountId: string, dnaRevision: string, saved: SiteDraftRecovery): SiteQuickDraft {
  const project = parseGeneratedSite(saved.project), intent = parseSiteLaunchIntent(saved.intent, accountId);
  if (!project || !intent || saved.domain && saved.domain.accountId !== accountId) throw new SiteConnectionRequestError("SITE_ACCOUNT_CHANGED");
  const media = projectMediaSelection(project, false);
  return { ...emptySiteQuickDraft(accountId), result: { ok: true, accountId, version: 1, dnaRevision, persisted: false, project }, media,
    enrichmentComplete: true, enrichedMediaSignature: quickMediaSignature(media), launchJournal: saved.checkpoint ? intent : null, directIntent: saved.directIntent ? parseDirectLaunchIntent(saved.directIntent, accountId) : null,
    domain: saved.domain ? { ...saved.domain, ownership: "unverified", registrationAllowed: false, availability: null } : null,
    preflightDraft: saved.checkpoint ? { ...saved.checkpoint } : null };
}
