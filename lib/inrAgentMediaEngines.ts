import {
  AI_MEDIA_AVAILABLE_VIDEO_MODELS, AI_MEDIA_IMAGE_MODELS,
  type AiMediaImageEngine, type AiMediaVideoEngine, type AiMediaVideoResolution,
} from "./aiMediaModelCatalog.ts";
import { canGenerateAiMediaVideoDuration } from "./aiMediaVideoTimeline.ts";
import { quoteAiMediaCredits } from "./aiMediaCreditsPricing.ts";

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
 * HeyGen's existing cinematic route handles product, place and people references.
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
    const inputReferences = references + Number(Boolean(args.logoRequested));
    const candidates = AI_MEDIA_IMAGE_MODELS.filter(model =>
      (!args.available || args.available.images.includes(model.id)) &&
      model.id !== args.excludedImageEngine &&
      (!args.requireNativeFormat || supportsInrAgentNativeImageFormat(model.id, args.format)) &&
      (!inputReferences || model.supportsReferences) && inputReferences <= model.maxReferenceImages &&
      // Identity preservation retains the two established identity-capable routes.
      (!args.references.some(image => image.role === "character") || model.id === "openai" || model.id === "gemini") &&
      priced({ kind: "image", operation: "generate", inputMode: "essential", imageEngine: model.id,
        format: args.format, inspirationImagesCount: references })).sort(seedOrder);
    const selected = candidates[0];
    return selected ? { version: 2, imageEngine: selected.id, videoEngine: null, videoResolution: null,
      reason: references ? "reference_image" : "compatible_catalogue" } : null;
  }
  const durationSeconds = args.durationSeconds || 8;
  const requiredCharacters = args.references.filter(image => image.role === "character" && image.usage === "required").length;
  const candidates = AI_MEDIA_AVAILABLE_VIDEO_MODELS.flatMap(model => {
    if (args.available && !args.available.videos.includes(model.id)) return [];
    // Essential generation composes the reference scene into one first frame
    // for these routes; direct/R2V providers receive the original references.
    const transmittedReferences = references && model.id !== "wan27" && model.transport !== "kling-direct" && model.transport !== "heygen-direct" ? 1 : references;
    if (references ? !model.supportsImageToVideo || transmittedReferences > model.maxReferenceImages : !model.supportsTextToVideo) return [];
    // Avatar/Cinematic is chosen deliberately for supplied references, not random portraits.
    if (!references && model.id === "heygen-avatar") return [];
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
  const selected = (references ? candidates.find(model => model.id === "heygen-avatar") : null) || candidates[0];
  return selected ? { version: 2, imageEngine: null, videoEngine: selected.id, videoResolution: selected.resolution,
    reason: references ? "reference_video" : "compatible_catalogue" } : null;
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
