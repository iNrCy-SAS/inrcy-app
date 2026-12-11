import type { SiteGeneratedProject, SiteGenerationResult } from "@/lib/sites/generationContracts";
import type { CreationAnswers } from "./siteCreationDraft";
import { parseCreationDraft } from "./siteCreationDraft";
import { parseSiteGenerationResult } from "./siteGeneratedProject";
import { parseSiteCreateMediaSelection, parseSiteMediaEnrichmentPending, type SiteCreateMediaSelection, type SiteMediaEnrichmentPending } from "./siteCreateMediaClient";
import { parseSiteLaunchIntent, type SiteLaunchIntent } from "./siteCreateClient";
import { parseStoredDomainSelection, type RetainedDomainSelection } from "./domainSelectionClient";
import { parseSiteDomainLaunchIntent, type SiteDomainLaunchIntent } from "./siteDomainLaunchClient";
import { parseSitePreflightCheckpoint, type SitePreflightCheckpoint } from "@/lib/sites/preflightDraftContracts";
import { parseSiteGenerationRequestJournal, type SiteGenerationRequestJournal } from "./siteGenerationRecoveryClient";
import { parseDirectLaunchIntent, type DirectLaunchIntent } from "./siteDirectClient";

// The browser journal can contain result, preparation and publication snapshots.
// This local character bound is separate from the server's UTF-8 project limit.
export const QUICK_DRAFT_LIMIT = 2_000_000;
export type SiteQuickDraft = { version: 2; accountId: string; instructions: string; media: SiteCreateMediaSelection;
  result: SiteGenerationResult | null; answers: CreationAnswers; generatedInstructions: string; inputSignature: string | null;
  enrichedMediaSignature: string | null; enrichmentComplete: boolean; imagePending: SiteMediaEnrichmentPending | null;
  mediaRecoveryBlocked: boolean; launchJournal: SiteLaunchIntent | null; directIntent?: DirectLaunchIntent | null; domain: RetainedDomainSelection | null; domainLaunchIntent: SiteDomainLaunchIntent | null; preflightDraft?: SitePreflightCheckpoint | null; generationJournal?: SiteGenerationRequestJournal | null };
export const quickDraftKey = (key: string | null) => key ? key + ":quick-create:v2" : null;
export const legacyQuickDraftKey = (key: string | null) => key ? key + ":quick-create:v1" : null;
export const emptySiteCreateMedia = (): SiteCreateMediaSelection => ({ images: [], video: null, useAi: true });
export function emptySiteQuickDraft(accountId: string): SiteQuickDraft {
  return { version: 2, accountId, instructions: "", media: emptySiteCreateMedia(), result: null, answers: {}, generatedInstructions: "", inputSignature: null,
    enrichedMediaSignature: null, enrichmentComplete: false, imagePending: null, mediaRecoveryBlocked: false, launchJournal: null, directIntent: null, domain: null, domainLaunchIntent: null };
}
const object = (value: unknown): Record<string, unknown> | null => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const instruction = (value: unknown): value is string => typeof value === "string" && value.length <= 1200 && !/[<>\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(value);
export function quickPreferenceAnswers(value: unknown): CreationAnswers {
  const parsed = parseCreationDraft({ version: 1, answers: object(value) ?? {} })?.answers ?? {};
  const allowed = ["pages", "goal", "tone", "language", "visualDirection", "callToAction"] as const;
  return Object.fromEntries(allowed.filter(key => Object.hasOwn(parsed, key)).map(key => [key, parsed[key]]));
}
export function quickInputSignature(accountId: string, dnaRevision: string, answers: CreationAnswers, instructions: string): string {
  return JSON.stringify([accountId, dnaRevision, quickPreferenceAnswers(answers), instructions.trim()]);
}
export const quickMediaSignature = (media: SiteCreateMediaSelection) => JSON.stringify([media.images.map(image => [image.id, image.url, image.alt]), media.video ? [media.video.id, media.video.url, media.video.alt] : null, media.useAi]);
export function projectMediaSelection(project: SiteGeneratedProject, useAi = true): SiteCreateMediaSelection {
  return { images: [...(project.visuals?.hero ? [project.visuals.hero] : []), ...(project.visuals?.gallery ?? [])], video: project.video ?? null, useAi };
}
export function parseSiteQuickDraft(value: unknown, accountId: string): SiteQuickDraft | null {
  const source = object(value); if (!source || source.accountId !== accountId || ![undefined, 1, 2].includes(source.version as number | undefined) || !instruction(source.instructions ?? "")) return null;
  const result = source.result === null || source.result === undefined ? null : parseSiteGenerationResult(source.result, accountId);
  if (source.result && !result) return null;
  if (result && !parseSiteCreateMediaSelection(projectMediaSelection(result.project), accountId)) return null;
  const legacy = source.version !== 2, media = parseSiteCreateMediaSelection(source.media ?? (legacy && result ? projectMediaSelection(result.project) : emptySiteCreateMedia()), accountId);
  if (!media) return null;
  const answers = quickPreferenceAnswers(source.answers), instructions = String(source.instructions ?? ""), generatedInstructions = instruction(source.generatedInstructions) ? source.generatedInstructions : instructions;
  const expected = result ? quickInputSignature(accountId, result.dnaRevision, answers, generatedInstructions) : null;
  const inputSignature = legacy ? expected : typeof source.inputSignature === "string" && source.inputSignature === expected ? expected : null;
  const imagePending = result ? parseSiteMediaEnrichmentPending(source.imagePending, accountId, result.project) : null;
  const mediaRecoveryBlocked = source.mediaRecoveryBlocked === true || source.imagePending !== null && source.imagePending !== undefined && (!imagePending || !inputSignature);
  const enrichmentComplete = result !== null && (legacy ? !imagePending && (media.images.length > 0 || !media.useAi) : source.enrichmentComplete === true) && !mediaRecoveryBlocked;
  const directIntent = source.directIntent == null ? null : parseDirectLaunchIntent(source.directIntent, accountId);
  if (source.directIntent != null && !directIntent) return null;
  return { version: 2, accountId, instructions, media, result, answers, generatedInstructions, inputSignature,
    enrichedMediaSignature: enrichmentComplete && source.enrichedMediaSignature === quickMediaSignature(media) ? source.enrichedMediaSignature as string : legacy && enrichmentComplete ? quickMediaSignature(media) : null,
    enrichmentComplete, imagePending, mediaRecoveryBlocked, launchJournal: parseSiteLaunchIntent(source.launchJournal, accountId), domain: parseStoredDomainSelection(source.domain, accountId),
    directIntent, domainLaunchIntent: parseSiteDomainLaunchIntent(source.domainLaunchIntent, accountId), preflightDraft: parseSitePreflightCheckpoint(source.preflightDraft), generationJournal: parseSiteGenerationRequestJournal(source.generationJournal, accountId) };
}
/** A single complete snapshot is authoritative; never write a subset after an async operation. */
export function encodeSiteQuickDraft(draft: SiteQuickDraft): string {
  const checked = parseSiteQuickDraft(draft, draft.accountId); if (!checked) throw new Error("SITE_CREATE_STORAGE_UNAVAILABLE");
  const value = JSON.stringify(checked); if (value.length > QUICK_DRAFT_LIMIT) throw new Error("SITE_CREATE_STORAGE_UNAVAILABLE"); return value;
}
