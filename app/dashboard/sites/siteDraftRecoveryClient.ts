import type { SiteGeneratedProject } from "@/lib/sites/generationContracts";
import { parseGeneratedSite } from "@/lib/sites/generatedProject";
import { normalizeSiteDomain } from "@/lib/sites/domainName";
import type { SitePreflightCheckpoint } from "@/lib/sites/preflightDraftContracts";
import type { RetainedDomainSelection } from "./domainSelectionClient";
import { parseSiteLaunchIntent, readSavedSiteLaunch, type SiteLaunchIntent } from "./siteCreateClient";
import { readSavedSitePreflight } from "./sitePreflightDraftClient";
import { emptySiteQuickDraft, projectMediaSelection, quickMediaSignature, type SiteQuickDraft } from "./siteQuickCreateDraft";
import { SiteConnectionRequestError } from "./siteConnectionClient";

export type SiteDraftRecovery = { project: SiteGeneratedProject; intent: SiteLaunchIntent; publicationRequested: boolean;
  domain: RetainedDomainSelection | null; checkpoint: SitePreflightCheckpoint | null; savedAt: string | null };
/** Read both legacy and preflight storage through their account-scoped APIs. No write or publication. */
export async function readSiteDraftRecovery(accountId: string, signal: AbortSignal): Promise<SiteDraftRecovery | null> {
  try {
    const saved = await readSavedSitePreflight(accountId, signal);
    if (saved) return { ...saved, publicationRequested: false };
  } catch (issue) {
    signal.throwIfAborted();
    if (issue instanceof SiteConnectionRequestError && issue.code === "SITE_ACCOUNT_CHANGED") throw issue;
  }
  const saved = await readSavedSiteLaunch(accountId, signal); signal.throwIfAborted();
  return saved ? { ...saved, domain: null, checkpoint: null, savedAt: null } : null;
}
const domainIdentity = (v: RetainedDomainSelection | null) => v ? JSON.stringify([normalizeSiteDomain(v.asciiDomain)?.asciiDomain, v.mode]) : null;
/** Timestamps label the cloud copy; an absent local timestamp never proves which copy is newer. */
export function siteDraftRecoveryDisposition(local: SiteQuickDraft, saved: SiteDraftRecovery): "empty" | "same" | "different" {
  if (local.accountId !== saved.intent.accountId) throw new SiteConnectionRequestError("SITE_ACCOUNT_CHANGED");
  if (!local.result && !local.instructions.trim() && !local.media.images.length && !local.media.video && !local.imagePending && !Object.keys(local.answers).length) return "empty";
  if (!local.result || JSON.stringify(parseGeneratedSite(local.result.project)) !== JSON.stringify(saved.project)
    || !local.enrichmentComplete || local.imagePending || local.mediaRecoveryBlocked
    || local.instructions.trim() !== local.generatedInstructions.trim() || domainIdentity(local.domain) !== domainIdentity(saved.domain)) return "different";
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
    enrichmentComplete: true, enrichedMediaSignature: quickMediaSignature(media), launchJournal: saved.checkpoint || saved.publicationRequested ? intent : null,
    domain: saved.domain ? { ...saved.domain, ownership: "unverified", registrationAllowed: false, availability: null } : null,
    preflightDraft: saved.checkpoint ? { ...saved.checkpoint } : null };
}
