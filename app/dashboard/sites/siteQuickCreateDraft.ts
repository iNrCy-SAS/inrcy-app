import type { SiteGeneratedProject, SiteGenerationResult } from "@/lib/sites/generationContracts";
import type { CreationAnswers } from "./siteCreationDraft";
import { parseCreationDraft } from "./siteCreationDraft";
import { parseSiteGenerationResult } from "./siteGeneratedProject";
import { parseSiteCreateMediaSelection, parseSiteMediaEnrichmentPending, siteMediaPendingMatchesSelection, parseSiteCreationMediaPolicy, siteMediaPolicyMatchesSelection, type SiteCreationMediaPolicy, type SiteCreateMediaSelection, type SiteMediaEnrichmentPending } from "./siteCreateMediaClient";
import { parseSiteLaunchIntent, type SiteLaunchIntent } from "./siteCreateClient";
import { parseStoredDomainSelection, type RetainedDomainSelection } from "./domainSelectionClient";
import { parseSiteDomainLaunchIntent, type SiteDomainLaunchIntent } from "./siteDomainLaunchClient";
import { parseSitePreflightCheckpoint, type SitePreflightCheckpoint } from "@/lib/sites/preflightDraftContracts";
import { parseSiteGenerationRequestJournal, type SiteGenerationRequestJournal } from "./siteGenerationRecoveryClient";
import { parseDirectLaunchIntent, type DirectLaunchIntent } from "./siteDirectClient";
import { isNewSitePageCount, planNewSitePages, planSitePagesForCount, planSitePagesForIds } from "@/lib/sites/sitePagePlanning";

// The browser journal can contain result, preparation and publication snapshots.
// This local character bound is separate from the server's UTF-8 project limit.
export const QUICK_DRAFT_LIMIT = 2_000_000;
export const SITE_DIRECTION_PRESETS = ["Luxury", "Dynamic", "Authentic"] as const;
export type SiteDirectionPreset = typeof SITE_DIRECTION_PRESETS[number];
export type SiteDirectionChoice = { preset: SiteDirectionPreset; visualDirection: string };
const compositionBriefs: Record<SiteDirectionPreset, string> = {
  Luxury: "Composition : typographie à empattements, espace généreux, cadrages précis et détails de matière. Conserver les couleurs officielles.",
  Dynamic: "Composition : titres courts, caractères affirmés, ruptures d’échelle, séquences et vues larges. Conserver les couleurs officielles.",
  Authentic: "Composition : lecture chaleureuse, reportage à hauteur humaine, gestes et visuels choisis pour le site. Conserver les couleurs officielles.",
};
export function siteDirectionChoice(preset: SiteDirectionPreset, translatedBrief: string): SiteDirectionChoice {
  const brief = [translatedBrief.trim(), compositionBriefs[preset]].filter(Boolean).join(" ");
  return { preset, visualDirection: brief + "\n[iNrCy design: " + preset.toLowerCase() + "]" };
}
export type SiteQuickDraft = { version: 2; accountId: string; startedFromDna?: true; instructions: string; media: SiteCreateMediaSelection; pageCount?: number;
  manualMedia?: true; reviewPhotos?: SiteCreateMediaSelection["images"]; mediaSelectionEdited?: true;
  rebuildPhotoJournal?: string;
  directionChoice?: SiteDirectionChoice;
  creationStep?: "format" | "theme" | "media";
  result: SiteGenerationResult | null; answers: CreationAnswers; generatedInstructions: string; inputSignature: string | null;
  enrichedMediaSignature: string | null; enrichmentComplete: boolean; imagePending: SiteMediaEnrichmentPending | null;
  imagePolicy?: SiteCreationMediaPolicy | null; mediaRecoveryBlocked: boolean; launchJournal: SiteLaunchIntent | null; directIntent?: DirectLaunchIntent | null; domain: RetainedDomainSelection | null; domainLaunchIntent: SiteDomainLaunchIntent | null; preflightDraft?: SitePreflightCheckpoint | null; generationJournal?: SiteGenerationRequestJournal | null };
export const quickDraftKey = (key: string | null) => key ? key + ":quick-create:v2" : null;
export const legacyQuickDraftKey = (key: string | null) => key ? key + ":quick-create:v1" : null;
export const emptySiteCreateMedia = (): SiteCreateMediaSelection => ({ images: [], video: null, useAi: true });
export function quickGenerationDirection(draft: SiteQuickDraft, prepared: CreationAnswers["visualDirection"]) {
  // The text accepted before its first completed media pass owns its original direction, including an omitted one.
  const awaitingFirstMedia = draft.result && draft.inputSignature && !draft.enrichmentComplete && !draft.enrichedMediaSignature;
  return awaitingFirstMedia ? draft.answers.visualDirection : draft.directionChoice?.visualDirection ?? prepared;
}
export function emptySiteQuickDraft(accountId: string, acceptedPages?: readonly SiteGeneratedProject["pages"][number]["id"][], initialDesign?: SiteDirectionPreset): SiteQuickDraft {
  const accepted = acceptedPages ? (initialDesign ? planNewSitePages(acceptedPages.length) ?? planNewSitePages(4) : planSitePagesForIds(acceptedPages)) : null;
  return { version: 2, accountId, instructions: "", media: emptySiteCreateMedia(), manualMedia:true, ...(initialDesign ? { directionChoice: siteDirectionChoice(initialDesign, "") } : {}), pageCount: accepted?.pageCount ?? 4, result: null, answers: accepted ? { pages: accepted.pageIds } : {}, generatedInstructions: "", inputSignature: null,
    enrichedMediaSignature: null, enrichmentComplete: false, imagePending: null, imagePolicy: null, mediaRecoveryBlocked: false, launchJournal: null, directIntent: null, domain: null, domainLaunchIntent: null };
}
const object = (value: unknown): Record<string, unknown> | null => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const instruction = (value: unknown): value is string => typeof value === "string" && value.length <= 1200 && !/[<>\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(value);
const validPageCount = (value: unknown): value is number => Number.isInteger(value) && Number(value) >= 3 && Number(value) <= 8;
/** A historical accepted page order remains authoritative until the user selects another recipe. */
export function quickPageCount(draft: Pick<SiteQuickDraft, "pageCount" | "answers" | "result" | "generationJournal">): number {
  const pendingPages = draft.generationJournal?.input?.preferences.pages;
  if (draft.generationJournal && !["completed", "known_failed"].includes(draft.generationJournal.status) && Array.isArray(pendingPages) && validPageCount(pendingPages.length)) return pendingPages.length;
  if (validPageCount(draft.pageCount)) return draft.pageCount;
  for (const pages of [pendingPages, draft.answers.pages, draft.result?.project.pages]) if (Array.isArray(pages) && validPageCount(pages.length)) return pages.length;
  return 4;
}
export function quickGenerationPages(draft: Pick<SiteQuickDraft, "pageCount" | "answers" | "result" | "generationJournal">) {
  const count = quickPageCount(draft), ids = draft.answers.pages;
  if (Array.isArray(ids) && ids.length === count) {
    const accepted = planSitePagesForIds(ids as SiteGeneratedProject["pages"][number]["id"][]);
    if (accepted) return accepted.pageIds;
  }
  const current = draft.result?.project.pages.map(page => page.id);
  if (current?.length === count) { const accepted = planSitePagesForIds(current); if (accepted) return accepted.pageIds; }
  return (planNewSitePages(count) ?? planSitePagesForCount(count))!.pageIds;
}
export function quickPreferenceAnswers(value: unknown): CreationAnswers {
  const parsed = parseCreationDraft({ version: 1, answers: object(value) ?? {} })?.answers ?? {};
  const allowed = ["pages", "goal", "tone", "language", "visualDirection", "callToAction"] as const;
  return Object.fromEntries(allowed.filter(key => Object.hasOwn(parsed, key)).map(key => [key, parsed[key]]));
}
export function quickInputSignature(accountId: string, dnaRevision: string, answers: CreationAnswers, instructions: string): string {
  return JSON.stringify([accountId, dnaRevision, quickPreferenceAnswers(answers), instructions.trim()]);
}
export const quickMediaSignature = (media: SiteCreateMediaSelection) => JSON.stringify([media.images.map(image => [image.id, image.url, image.alt]), media.video ? [media.video.id, media.video.url, media.video.alt] : null, media.useAi]);
export function projectMediaSelection(project: SiteGeneratedProject, useAi = true, includeBlockPhotos = false): SiteCreateMediaSelection {
  const { hero, gallery = [], blockOnlyIds } = project.visuals ?? {};
  const collection = blockOnlyIds && !includeBlockPhotos ? gallery.filter(image => !blockOnlyIds.includes(image.id)) : gallery;
  return { images: [...(hero ? [hero] : []), ...collection], video: project.video ?? null, useAi };
}
export function parseSiteQuickDraft(value: unknown, accountId: string): SiteQuickDraft | null {
  const source = object(value); if (!source || source.accountId !== accountId || ![undefined, 1, 2].includes(source.version as number | undefined) || !instruction(source.instructions ?? "")) return null;
  if (source.pageCount !== undefined && !validPageCount(source.pageCount)) return null;
  const result = source.result === null || source.result === undefined ? null : parseSiteGenerationResult(source.result, accountId);
  if (source.result && !result) return null;
  // Validate ownership of the entire project, including photos reserved for a single block.
  if (result && !parseSiteCreateMediaSelection(projectMediaSelection(result.project, true, true), accountId)) return null;
  const legacy = source.version !== 2, media = parseSiteCreateMediaSelection(source.media ?? (legacy && result ? projectMediaSelection(result.project) : emptySiteCreateMedia()), accountId);
  if (!media) return null;
  const answers = quickPreferenceAnswers(source.answers), instructions = String(source.instructions ?? ""), generatedInstructions = instruction(source.generatedInstructions) ? source.generatedInstructions : instructions;
  const expected = result ? quickInputSignature(accountId, result.dnaRevision, answers, generatedInstructions) : null;
  const inputSignature = legacy ? expected : typeof source.inputSignature === "string" && source.inputSignature === expected ? expected : null;
  const imagePending = result ? parseSiteMediaEnrichmentPending(source.imagePending, accountId, result.project) : null;
  const imagePolicy = source.imagePolicy == null ? null : parseSiteCreationMediaPolicy(source.imagePolicy, accountId);
  const generationJournal = parseSiteGenerationRequestJournal(source.generationJournal, accountId);
  const rebuildPhotoJournal = generationJournal?.recovery.operation === "refine" && generationJournal.input?.redesign?.mode === "rebuild"
    && source.rebuildPhotoJournal === generationJournal.recovery.draftKey + "/" + generationJournal.recovery.inputHash
    ? source.rebuildPhotoJournal as string : undefined;
  const invalidMediaPolicy = source.imagePolicy != null && !imagePolicy || imagePending && "version" in imagePending && (!imagePolicy || !siteMediaPolicyMatchesSelection(imagePolicy, media));
  // An approved imported project has no ADN-generation signature. Its account/project-bound
  // collection must instead match the exact validated media selection retained in this draft.
  const importedCollection = Boolean(result?.project.importSource && imagePending && siteMediaPendingMatchesSelection(imagePending, media));
  const verifiedRebuildCollection = rebuildPhotoJournal && imagePending && "version" in imagePending && imagePending.photoFunding === "included" && siteMediaPendingMatchesSelection(imagePending,media);
  const verifiedEditCollection = source.mediaSelectionEdited === true && imagePending && "version" in imagePending && imagePending.photoFunding === "edits" && siteMediaPendingMatchesSelection(imagePending,media);
  const mediaRecoveryBlocked = source.mediaRecoveryBlocked === true || Boolean(invalidMediaPolicy) || source.imagePending !== null && source.imagePending !== undefined && (!imagePending || !inputSignature && !importedCollection && !verifiedRebuildCollection && !verifiedEditCollection);
  const enrichmentComplete = result !== null && (legacy ? !imagePending && (media.images.length > 0 || !media.useAi) : source.enrichmentComplete === true) && !mediaRecoveryBlocked;
  const directIntent = source.directIntent == null ? null : parseDirectLaunchIntent(source.directIntent, accountId);
  if (source.directIntent != null && !directIntent) return null;
  const savedCount = quickPageCount({ pageCount: source.pageCount as number | undefined, answers, result, generationJournal });
  const historical = Boolean(result || generationJournal);
  const pageCount = historical || isNewSitePageCount(savedCount) ? savedCount : 4;
  if (!historical && answers.pages) answers.pages = planNewSitePages(pageCount)!.pageIds;
  // Before an old job was admitted, its draft could already contain automatically copied library photos.
  // Offer those exact bytes for individual confirmation. A paid or accepted job keeps its original selection.
  const reviewOldPhotos = !historical && !source.imagePending && source.manualMedia !== true && media.images.length > 0;
  const savedReview = source.reviewPhotos === undefined ? [] : parseSiteCreateMediaSelection({images:source.reviewPhotos,video:null,useAi:false},accountId)?.images;
  if (!savedReview) return null;
  const reviewPhotos = reviewOldPhotos ? media.images : savedReview;
  const choice = object(source.directionChoice);
  const preset = choice?.preset === "Light" ? "Authentic" : choice?.preset === "Bold" ? "Dynamic" : choice?.preset === "Elegant" ? "Luxury" : choice?.preset;
  if (source.directionChoice !== undefined && (!choice || !SITE_DIRECTION_PRESETS.includes(preset as SiteDirectionPreset) || !instruction(choice.visualDirection) || !choice.visualDirection.trim())) return null;
  return { version: 2, accountId, ...(source.startedFromDna === true ? { startedFromDna: true as const } : {}), instructions, media: reviewOldPhotos ? {...media,images:[]} : media, manualMedia:true, pageCount, result, answers, generatedInstructions, inputSignature,
    ...(source.mediaSelectionEdited === true && result && !enrichmentComplete ? { mediaSelectionEdited: true as const } : {}),
    ...(rebuildPhotoJournal ? {rebuildPhotoJournal} : {}),
    ...(!historical && reviewPhotos.length ? {reviewPhotos} : {}),
    ...(choice ? { directionChoice: { preset: preset as SiteDirectionPreset, visualDirection: choice.visualDirection as string } } : {}),
    ...(source.creationStep === "format" || source.creationStep === "theme" || source.creationStep === "media" ? {creationStep:source.creationStep} : {}),
    enrichedMediaSignature: enrichmentComplete && source.enrichedMediaSignature === quickMediaSignature(media) ? source.enrichedMediaSignature as string : legacy && enrichmentComplete ? quickMediaSignature(media) : null,
    enrichmentComplete, imagePending, imagePolicy: reviewOldPhotos ? null : imagePolicy, mediaRecoveryBlocked, launchJournal: parseSiteLaunchIntent(source.launchJournal, accountId), domain: parseStoredDomainSelection(source.domain, accountId),
    directIntent, domainLaunchIntent: parseSiteDomainLaunchIntent(source.domainLaunchIntent, accountId), preflightDraft: parseSitePreflightCheckpoint(source.preflightDraft), generationJournal };
}
/** A single complete snapshot is authoritative; never write a subset after an async operation. */
export function encodeSiteQuickDraft(draft: SiteQuickDraft): string {
  const checked = parseSiteQuickDraft(draft, draft.accountId); if (!checked) throw new Error("SITE_CREATE_STORAGE_UNAVAILABLE");
  const value = JSON.stringify(checked); if (value.length > QUICK_DRAFT_LIMIT) throw new Error("SITE_CREATE_STORAGE_UNAVAILABLE"); return value;
}
