import {
  getAiMediaImageDimensions,
  getAiMediaImageModel,
  isAiMediaImageModelCompatible,
  normalizeAiMediaImageFormat,
  getAiMediaVideoModelForCharacterVoice,
  getAiMediaVideoResolution,
  getAiMediaVideoCreditRate,
  getAiMediaVideoSupplierRate,
  normalizeAiMediaImageEngine,
  type AiMediaImageEngine,
  type AiMediaImageFormat,
  type AiMediaImageDimensions,
  type AiMediaVideoEngine,
  type AiMediaVideoResolution,
  type AiMediaVideoSceneMode,
} from "./aiMediaModelCatalog.ts";
import { getAiMediaVideoSegmentDurations } from "./aiMediaVideoTimeline.ts";
import { isAiMediaCharacterVoiceEngine } from "./aiMediaCharacterVoices.ts";
import { normalizeAiMediaExactDialogue, assertAiMediaExactDialogueBindings } from "./aiMediaExactDialogue.ts";
import { getAiMediaVideoSpeechState } from "./aiMediaVideoSpeechBudget.ts";
import { getHeygenQuotedBillableDurationSeconds } from "./aiMediaHeygenBilling.ts";
import { usesHeygenAvatarRoute, usesHeygenCinematicAvatarRoute, getHeygenCinematicAvatarSettings, getAiMediaHeygenCinematicAvatarIssue } from "./aiMediaHeygenRoute.ts";
import { assertAiMediaCharacterVoiceover } from "./aiMediaCharacterVoiceover.ts";

/** Commercial credit units, independent of supplier USD and credit pack prices. */
export const AI_MEDIA_CREDIT_TARIFF_VERSION = "inrstudio-media-credits-2026-11-v8" as const;
export type AiMediaCreditsQuoteInput = {
  kind: string;
  operation?: string;
  creationMode?: string;
  imageEngine?: unknown;
  officialLogoIncluded?: boolean;
  logoMode?: string;
  useBusinessDna?: boolean;
  source?: string;
  idea?: string;
  aiInstruction?: string;
  format?: unknown;
  videoEngine?: unknown;
  heygenVideoMode?: "cinematic";
  durationSeconds?: number | null;
  videoResolution?: unknown;
  inspirationImagesCount?: number;
  hasProvidedCharacterVoice?: boolean;
  withNarration?: boolean;
  voiceMode?: string;
  teamVideoSpeechMode?: string;
  narrationVoiceMode?: string;
  narrationVoice?: string | null;
  narrationVoiceVariant?: string | null;
  withCharacterVoiceover?: boolean;
  providedCharacterVoicesCount?: number;
  spokenScript?: string;
  freePrompt?: string;
  exactDialogue?: import("./aiMediaExactDialogue.ts").AiMediaExactDialogueTurn[];
  inspirationImages?: readonly { role?: string; usage?: string; characterIndex?: number; characterName?: string }[];
  identityMode?: string;
  inputMode?: string;
  sceneMode?: string;
};
export type AiMediaCreditsQuote = Readonly<{
  tariffVersion: typeof AI_MEDIA_CREDIT_TARIFF_VERSION;
  totalCredits: number;
  breakdown: readonly { key: string; label: string; credits: number }[];
  modelLabel: string;
  engine: AiMediaVideoEngine | AiMediaImageEngine;
  durationSeconds: number | null;
  /** HeyGen follows audio; this estimate is included in the accepted total. */
  billableDurationSeconds?: number;
  resolution: AiMediaVideoResolution | null;
  sceneMode: AiMediaVideoSceneMode | null;
  imageFormat: AiMediaImageFormat | null;
  imageDimensions: AiMediaImageDimensions | null;
  heygenVideoMode?: "cinematic";
}>;

function transmittedVideoReferences(input: AiMediaCreditsQuoteInput, model: ReturnType<typeof getAiMediaVideoModelForCharacterVoice>, references: number, segmentCount: number) {
  if (model.transport === "heygen-direct") return references;
  if (input.hasProvidedCharacterVoice || model.id === "wan27" || model.transport === "kling-direct") {
    // R2V repeats original image/voice associations for every clip. Only Wan 2.7
    // also accepts a distinct continuation image when there is room for it.
    return references * segmentCount + (model.id === "wan27" && segmentCount > 1 && input.sceneMode !== "multi" && references < model.maxReferenceImages ? segmentCount - 1 : 0);
  }
  return segmentCount === 1 ? references : input.sceneMode === "multi" ? references * segmentCount : references + segmentCount - 1;
}

export function quoteAiMediaCredits(input: AiMediaCreditsQuoteInput): AiMediaCreditsQuote {
  const cinematicIssue = getAiMediaHeygenCinematicAvatarIssue({ ...input, videoEngine: input.videoEngine ?? "omni" });
  if (cinematicIssue) throw Object.assign(new TypeError(cinematicIssue.message), { code: cinematicIssue.code });
  assertAiMediaCharacterVoiceover(input);
  if (input.exactDialogue !== undefined) {
    const turns = normalizeAiMediaExactDialogue(input.exactDialogue)!;
    if (input.kind !== "video" || input.creationMode !== "free") throw new TypeError("Les répliques exactes structurées sont réservées aux vidéos Libres.");
    assertAiMediaExactDialogueBindings(turns, input.inspirationImages || [], input.videoEngine);
    const hasCharacter = turns.some(turn => turn.speaker === "character");
    input = { ...input, exactDialogue: turns, withNarration: !hasCharacter, teamVideoSpeechMode: hasCharacter ? "characters" : "voiceover" };
    const speech = getAiMediaVideoSpeechState({ ...input, kind: "video", creationMode: "free", videoEngine: input.videoEngine as AiMediaVideoEngine,
      operation: input.operation === "modify" ? "modify" : "generate",
      videoResolution: input.videoResolution as AiMediaVideoResolution, sceneMode: input.sceneMode as AiMediaVideoSceneMode,
      teamVideoSpeechMode: hasCharacter ? "characters" : "voiceover" });
    if (speech.issue) throw new TypeError(speech.issue.message);
  }
  const cinematicAvatar = input.kind === "video" && input.videoEngine === "heygen-avatar" && usesHeygenCinematicAvatarRoute(input);
  const inputReferences = input.inspirationImagesCount ?? (cinematicAvatar ? input.inspirationImages?.length ?? 0 : 0);
  if (!Number.isSafeInteger(inputReferences) || inputReferences < 0 || inputReferences > 5) throw new Error("ai_media_credit_reference_count_invalid");
  if (input.hasProvidedCharacterVoice !== undefined && typeof input.hasProvidedCharacterVoice !== "boolean") throw new Error("ai_media_credit_voice_option_invalid");
  const hasProvidedVoice = input.hasProvidedCharacterVoice === true;
  const videoModel = input.kind === "video" ? getAiMediaVideoModelForCharacterVoice(input.videoEngine ?? "omni", hasProvidedVoice, input) : null;
  if (hasProvidedVoice && (input.kind !== "video" || !isAiMediaCharacterVoiceEngine(videoModel?.id))) throw new Error("ai_media_video_voice_engine_unsupported");
  // R2V retains each original portrait and its voice binding. Other engines use a composed first frame.
  const composeFirstFrame = input.creationMode !== "free" && input.kind === "video" && videoModel?.id !== "wan27" && videoModel?.transport !== "kling-direct" && videoModel?.transport !== "heygen-direct" && !hasProvidedVoice &&
    (input.identityMode === "reference_team" || input.inputMode === "essential") && inputReferences > 0;
  const references = composeFirstFrame ? 1 : inputReferences;
  if (input.kind === "image") {
    const engine = normalizeAiMediaImageEngine(input.imageEngine ?? "openai");
    if (!engine) throw new Error("ai_media_image_engine_invalid");
    const format = normalizeAiMediaImageFormat(input.format ?? "square");
    if (!format) throw new Error("ai_media_image_format_invalid");
    const model = getAiMediaImageModel(engine);
    if (!isAiMediaImageModelCompatible({ engine, operation: input.operation, inspirationImagesCount: references, officialLogoIncluded: input.officialLogoIncluded })) {
      throw new Error(input.operation === "modify" ? "ai_media_image_modification_unsupported" : "ai_media_image_references_unsupported");
    }
    const referenceCredits = references * model.referenceInputCredits;
    return {
      tariffVersion: AI_MEDIA_CREDIT_TARIFF_VERSION,
      totalCredits: model.baseCredits + referenceCredits,
      breakdown: [
        { key: "image", label: input.operation === "modify" ? "Modification d'image" : "Génération d'image", credits: model.baseCredits },
        ...(referenceCredits ? [{ key: "references", label: "Images de référence", credits: referenceCredits }] : []),
      ],
      modelLabel: model.label,
      engine, durationSeconds: null, resolution: null, sceneMode: null,
      imageFormat: format,
      // Editing preserves a custom source canvas, bounded by the provider's
      // flat tariff. A preset must not be reported as its actual dimensions.
      imageDimensions: input.operation === "modify" ? null : getAiMediaImageDimensions(engine, format),
    };
  }
  if (input.kind !== "video") throw new Error("ai_media_credit_kind_invalid");
  const model = videoModel!;
  const cinematicSettings = cinematicAvatar ? getHeygenCinematicAvatarSettings(input) : null;
  const resolution = cinematicSettings?.resolution ?? getAiMediaVideoResolution(model.id, input.videoResolution);
  const durationSeconds = input.durationSeconds ?? 8;
  let segments: readonly number[];
  try { segments = cinematicSettings ? [cinematicSettings.duration] : getAiMediaVideoSegmentDurations(durationSeconds, model.id, resolution, input.sceneMode as AiMediaVideoSceneMode); }
  catch { throw new Error("ai_media_video_duration_invalid"); }
  if (!references && (hasProvidedVoice || !model.supportsTextToVideo)) throw new Error("ai_media_video_reference_required");
  if (references && (!model.supportsImageToVideo || references > model.maxReferenceImages)) throw new Error("ai_media_video_references_unsupported");
  if (model.id === "veo" && references > 1 &&
    segments.some((duration) => duration !== 8)) throw new Error("ai_media_video_references_require_eight_seconds");
  const billableDurationSeconds = model.transport === "heygen-direct" && usesHeygenAvatarRoute(input) ? getHeygenQuotedBillableDurationSeconds(input) : durationSeconds;
  const videoCredits = Math.ceil(billableDurationSeconds * getAiMediaVideoCreditRate(model.id, resolution, input));
  const transmittedReferences = transmittedVideoReferences(input, model, references, segments.length);
  const referenceCredits = transmittedReferences * model.referenceInputCredits;
  // Free video has a fixed preparation/finishing fee. Only guided mode composes a first frame.
  const preparationCredits = cinematicAvatar ? 7 : composeFirstFrame ? 7 + inputReferences * 2 : input.creationMode === "free" ? 7 : 0;
  const preparationLabel = composeFirstFrame ? "Préparation de la première image" : "Préparation et finition";
  const nativeDialogue = input.teamVideoSpeechMode === "characters" || input.voiceMode === "characters";
  const narrationCredits = input.withNarration && input.creationMode !== "free" && !nativeDialogue ? 2 : 0;
  return {
    tariffVersion: AI_MEDIA_CREDIT_TARIFF_VERSION,
    totalCredits: videoCredits + referenceCredits + narrationCredits + preparationCredits,
    breakdown: [
      { key: "video", label: model.label + " · " + billableDurationSeconds + (billableDurationSeconds > durationSeconds ? " s audio estimées · " : " s · ") + resolution, credits: videoCredits },
      ...(preparationCredits ? [{ key: "preparation", label: preparationLabel, credits: preparationCredits }] : []),
      ...(referenceCredits ? [{ key: "references", label: "Images de référence", credits: referenceCredits }] : []),
      ...(narrationCredits ? [{ key: "narration", label: "Voix off", credits: narrationCredits }] : []),
    ],
    modelLabel: model.label, engine: model.id, durationSeconds,
    ...(cinematicAvatar ? { heygenVideoMode: "cinematic" as const } : {}),
    ...(model.transport === "heygen-direct" ? { billableDurationSeconds } : {}),
    resolution, sceneMode: input.sceneMode === "multi" ? "multi" : "single",
    imageFormat: null, imageDimensions: null,
  };
}

/** Bounded upstream reservation only; commercial credits remain a separate tariff. */
export function estimateAiMediaImageSupplierCostMicroUsd(input: { engine: unknown; referenceImagesCount?: number; format?: unknown; operation?: string }): number {
  const model = getAiMediaImageModel(input.engine);
  const references = input.referenceImagesCount ?? 0;
  // Supplier reservation counts actual transmitted images, including the saved
  // logo. Customer quotes above continue to count only user-uploaded references.
  if (!Number.isSafeInteger(references) || references < 0 || references > model.maxProviderReferenceImages ||
    (references > 0 && !model.supportsReferences) ||
    (input.operation !== undefined && input.operation !== "generate" && input.operation !== "modify") ||
    (input.operation === "modify" && (!model.supportsModify || references === 0))) {
    throw new Error("ai_media_image_references_unsupported");
  }
  if (!normalizeAiMediaImageFormat(input.format ?? "square")) throw new Error("ai_media_image_format_invalid");
  if (model.supplierBaseCostMicroUsd === null) throw new Error("ai_media_image_supplier_rate_missing");
  return model.supplierBaseCostMicroUsd + references * model.supplierReferenceCostMicroUsd;
}

/** Conservative guard estimate only: never use this amount to debit Studio credits. */
export function estimateAiMediaVideoSupplierCostMicroUsd(input: AiMediaCreditsQuoteInput): number {
  const quote = quoteAiMediaCredits({ ...input, kind: "video" });
  const model = getAiMediaVideoModelForCharacterVoice(quote.engine, input.hasProvidedCharacterVoice, input);
  const rate = getAiMediaVideoSupplierRate(model.id, quote.resolution!, input);
  if (quote.heygenVideoMode === "cinematic") {
    // 2026-12-10: Photo Avatar creation is listed at $1.32/call, reserved at
    // $2/look. The $0.16/output-second allowance is an approved conservative
    // bound, not an asserted Cinematic Avatar tariff. The official estimator
    // excludes POST /v3/videos; legacy rates and customer credits stay separate.
    // https://help.heygen.com/en/articles/10060327-heygen-api-pricing-credits-explained
    // https://developers.heygen.com/docs/pricing-estimate
    const looks = input.inspirationImages?.filter(image => image.role === "character").length ?? 0;
    return looks * 2_000_000 + Math.ceil(quote.durationSeconds! * rate * 1_000_000);
  }
  const rawReferences = input.inspirationImagesCount ?? 0;
  const effectiveReferences = input.creationMode !== "free" && model.id !== "wan27" && model.transport !== "kling-direct" && model.transport !== "heygen-direct" && !input.hasProvidedCharacterVoice && (input.identityMode === "reference_team" || input.inputMode === "essential") && rawReferences > 0 ? 1 : rawReferences;
  const segments = getAiMediaVideoSegmentDurations(quote.durationSeconds!, model.id, quote.resolution, input.sceneMode as AiMediaVideoSceneMode);
  const referenceCount = transmittedVideoReferences(input, model, effectiveReferences, segments.length);
  return Math.ceil((quote.billableDurationSeconds ?? quote.durationSeconds ?? 0) * rate * 1_000_000)
    + referenceCount * model.supplierReferenceCostMicroUsd;
}
