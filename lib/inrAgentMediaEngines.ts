import {
  AI_MEDIA_AVAILABLE_VIDEO_MODELS, AI_MEDIA_IMAGE_MODELS, getAiMediaVideoNativeDurations,
  type AiMediaImageEngine, type AiMediaVideoEngine, type AiMediaVideoResolution,
} from "./aiMediaModelCatalog.ts";
import { canGenerateAiMediaVideoDuration } from "./aiMediaVideoTimeline.ts";
import { estimateAiMediaVideoSupplierCostMicroUsd, quoteAiMediaCredits } from "./aiMediaCreditsPricing.ts";
import type { AiMediaGenerationRequest } from "./aiMediaGenerationContracts.ts";

export type InrAgentMediaEngineSelection = {
  version: 2;
  imageEngine: AiMediaImageEngine | null;
  videoEngine: AiMediaVideoEngine | null;
  videoResolution: AiMediaVideoResolution | null;
  reason: "compatible_catalogue" | "reference_image" | "reference_video";
};

/** Only identifiers leave this function; credentials never enter the snapshot. */
export function configuredInrAgentMediaEngines(env: Record<string, string | undefined>) {
  const gateway = Boolean(env.AI_GATEWAY_API_KEY?.trim() || env.VERCEL_OIDC_TOKEN?.trim());
  const google = Boolean(env.GEMINI_API_KEY?.trim() || env.GOOGLE_GENERATIVE_AI_API_KEY?.trim());
  return {
    images: AI_MEDIA_IMAGE_MODELS.filter(model => model.id === "gemini" ? google : gateway).map(model => model.id),
    videos: AI_MEDIA_AVAILABLE_VIDEO_MODELS.filter(model => model.transport === "gateway" ? gateway
      : model.transport === "google-direct" ? google
      : model.transport === "kling-direct" ? Boolean(env.KLING_API_KEY?.trim())
      : Boolean(env.HEYGEN_API_KEY?.trim())).map(model => model.id),
  };
}

function score(seed: string, engine: string) {
  let hash = 2_166_136_261;
  for (const char of `${seed}:engine-v2:${engine}`) hash = Math.imul(hash ^ char.charCodeAt(0), 16_777_619);
  return hash >>> 0;
}

export function supportsInrAgentNativeImageFormat(engine: AiMediaImageEngine, format: "portrait" | "story" | "square" | "landscape") {
  if (engine === "recraft") return format === "square";
  return engine !== "grok" || format !== "portrait";
}

/** Stable randomness: the same slot/part keeps its engine on every replay.
 * Eligibility comes from the Studio catalogue, including retired-model limits.
 * HeyGen remains readable in frozen snapshots; new AUTO cannot yet express
 * Studio's explicit Cinematic Avatar mode and must not select its old route.
 */
export function selectInrAgentMediaEngine(args: {
  kind: "image" | "video";
  seed: string;
  format: "portrait" | "story" | "square" | "landscape";
  durationSeconds?: number | null;
  sceneMode?: "single" | "multi" | null;
  withNarration?: boolean;
  logoRequested?: boolean;
  references: readonly { role?: string; usage?: string }[];
  animationProviderConsent?: string | null;
  maxCredits?: number;
  requireNativeFormat?: boolean;
  excludedImageEngine?: AiMediaImageEngine;
  available?: { images: readonly AiMediaImageEngine[]; videos: readonly AiMediaVideoEngine[] };
}): InrAgentMediaEngineSelection | null {
  const references = args.references.length;
  const maxCredits = args.maxCredits ?? Number.POSITIVE_INFINITY;
  const priced = (input: Parameters<typeof quoteAiMediaCredits>[0]) => {
    try { return quoteAiMediaCredits(input).totalCredits <= maxCredits; } catch { return false; }
  };
  const seedOrder = (a: { id: string }, b: { id: string }) => score(args.seed, b.id) - score(args.seed, a.id) || a.id.localeCompare(b.id);
  if (args.kind === "image") {
    const candidates = AI_MEDIA_IMAGE_MODELS.filter(model =>
      (!args.available || args.available.images.includes(model.id)) &&
      model.id !== args.excludedImageEngine &&
      (!args.requireNativeFormat || supportsInrAgentNativeImageFormat(model.id, args.format)) &&
      // Identity preservation retains the two established identity-capable routes.
      (!args.references.some(image => image.role === "character") || model.id === "openai" || model.id === "gemini") &&
      // Studio checks both limits in the quote. The official logo consumes
      // a provider input, not a user reference or an extra reference credit.
      priced({ kind: "image", operation: "generate", inputMode: "essential", imageEngine: model.id,
        format: args.format, inspirationImagesCount: references, officialLogoIncluded: Boolean(args.logoRequested) })).sort(seedOrder);
    const selected = candidates[0];
    return selected ? { version: 2, imageEngine: selected.id, videoEngine: null, videoResolution: null,
      reason: references ? "reference_image" : "compatible_catalogue" } : null;
  }
  const durationSeconds = args.durationSeconds || 8;
  const requiredCharacters = args.references.filter(image => image.role === "character" && image.usage === "required").length;
  const candidates = AI_MEDIA_AVAILABLE_VIDEO_MODELS.flatMap(model => {
    if (model.id === "heygen-avatar") return [];
    if (args.available && !args.available.videos.includes(model.id)) return [];
    // Essential generation composes the reference scene into one first frame
    // for these routes; direct/R2V providers receive the original references.
    const transmittedReferences = references && model.id !== "wan27" && model.transport !== "kling-direct" && model.transport !== "heygen-direct" ? 1 : references;
    if (references ? !model.supportsImageToVideo || transmittedReferences > model.maxReferenceImages : !model.supportsTextToVideo) return [];
    if (requiredCharacters > 1 &&
      args.animationProviderConsent !== model.id) return [];
    const resolution = model.resolutions.includes("720p") ? "720p" : model.defaultResolution;
    if (!canGenerateAiMediaVideoDuration(model.id, durationSeconds, resolution, args.sceneMode || "single")) return [];
    if (!priced({ kind: "video", videoEngine: model.id, videoResolution: resolution, durationSeconds,
      inputMode: "essential", sceneMode: args.sceneMode || "single", format: args.format,
      inspirationImagesCount: references, inspirationImages: args.references,
      teamVideoSpeechMode: "voiceover", withNarration: args.withNarration })) return [];
    return [{ id: model.id, resolution }];
  }).sort(seedOrder);
  const selected = candidates[0];
  return selected ? { version: 2, imageEngine: null, videoEngine: selected.id, videoResolution: selected.resolution,
    reason: references ? "reference_video" : "compatible_catalogue" } : null;
}

/** Veo 3.1 Fast can render one native eight-second clip at 1080p. The
 * deterministic selection remains both the fallback and the price ceiling.
 * Compare normalized requests, including the actual guided voiceover and
 * first-frame preparation, before reserving a single job. */
export function getInrAgentAutomaticVideoUpgrade(args: {
  selection: InrAgentMediaEngineSelection;
  request: AiMediaGenerationRequest;
  available: readonly AiMediaVideoEngine[];
  buildRequest: (selection: InrAgentMediaEngineSelection) => AiMediaGenerationRequest;
  quoteCredits: (request: AiMediaGenerationRequest) => number;
}) {
  const { request, selection } = args;
  if (request.kind !== "video" || request.operation !== "generate" || request.creationMode !== "guided" ||
    request.inputMode !== "essential" || request.durationSeconds !== 8 || request.sceneMode !== "single" ||
    request.connectScenes || (request.format !== "story" && request.format !== "landscape") ||
    request.teamVideoSpeechMode !== "voiceover" || request.narrationVoiceMode === "provided" || request.exactDialogue ||
    request.teamVideoProviderConsent || request.teamVideoVeoConsent || request.identityMode !== "auto" ||
    request.videoResolution !== "720p" || !args.available.includes("veo")) return null;
  // Never send a reference to a different engine as a side effect of a quality upgrade.
  if (request.inspirationImages.length && request.videoEngine !== "veo") return null;
  const target = AI_MEDIA_AVAILABLE_VIDEO_MODELS.find(model => model.id === "veo");
  if (!target?.resolutions.includes("1080p") || !getAiMediaVideoNativeDurations(target.id, "1080p").includes(request.durationSeconds) ||
    !(request.inspirationImages.length ? target.supportsImageToVideo : target.supportsTextToVideo)) return null;
  const nextSelection: InrAgentMediaEngineSelection = { ...selection, videoEngine: target.id, videoResolution: "1080p" };
  const supplierCost = (value: AiMediaGenerationRequest) =>
    estimateAiMediaVideoSupplierCostMicroUsd({ ...value, inspirationImagesCount: value.inspirationImages.length });
  try {
    const next = args.buildRequest(nextSelection);
    if (args.quoteCredits(next) <= args.quoteCredits(request) && supplierCost(next) <= supplierCost(request)) {
      return { selection: nextSelection, request: next };
    }
  } catch {
    // An unsupported format or unavailable estimate never overrides a valid choice.
  }
  return null;
}

export function readInrAgentMediaEngineSelection(value: unknown, kind: "image" | "video"): InrAgentMediaEngineSelection | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<InrAgentMediaEngineSelection>;
  if (raw.version !== 2 || !["compatible_catalogue", "reference_image", "reference_video"].includes(String(raw.reason))) return null;
  if (kind === "image" && AI_MEDIA_IMAGE_MODELS.some(model => model.id === raw.imageEngine)) {
    return { version: 2, imageEngine: raw.imageEngine!, videoEngine: null, videoResolution: null, reason: raw.reason! };
  }
  const model = AI_MEDIA_AVAILABLE_VIDEO_MODELS.find(model => model.id === raw.videoEngine);
  return kind === "video" && model && model.resolutions.includes(raw.videoResolution!)
    ? { version: 2, imageEngine: null, videoEngine: model.id, videoResolution: raw.videoResolution!, reason: raw.reason! } : null;
}
