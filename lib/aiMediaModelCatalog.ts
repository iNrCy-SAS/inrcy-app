/** Public Studio catalogue. Provider cost estimates are USD, never credit sale prices.
 * Gateway IDs/capabilities verified on 2026-10-13; Wan 2.7 verified on 2026-10-19 against /v1/models.
 */
export type AiMediaVideoEngine =
  | "omni" | "veo" | "veo-lite" | "minimax-h3"
  | "wan-flash" | "wan27" | "wan3" | "grok-lite" | "grok" | "heygen" | "heygen-avatar" | "kling" | "kling-flash";
export type AiMediaImageEngine = "openai" | "gemini" | "flux" | "grok" | "recraft";
export type AiMediaImageFormat = "square" | "portrait" | "story" | "landscape";
export type AiMediaImageDimensions = Readonly<{ width: number; height: number }>;
export type AiMediaImageModel = Readonly<{
  id: AiMediaImageEngine;
  label: string;
  provider: "openai" | "google" | "bfl" | "spacexai" | "recraft";
  providerLabel: string;
  transport: "existing" | "gateway-image";
  modelId: string | null;
  description: string;
  baseCredits: number;
  referenceInputCredits: number;
  supportsReferences: boolean;
  supportsModify: boolean;
  maxReferenceImages: number;
  /** Transport budget includes the separate saved logo; never a customer upload/credit quota. */
  maxProviderReferenceImages: number;
  supplierBaseCostMicroUsd: number | null;
  supplierReferenceCostMicroUsd: number;
}>;

// Bounds deliberately use decimal megapixels: valid under either MP convention.
export const AI_MEDIA_IMAGE_REFERENCE_MAX_PIXELS = 1_000_000;
export const AI_MEDIA_FLUX_OUTPUT_MAX_PIXELS = 2_000_000;
export type AiMediaVideoResolution = "720p" | "768p" | "1080p";
export type AiMediaVideoSceneMode = "single" | "multi";
export type AiMediaVideoModel = Readonly<{
  id: AiMediaVideoEngine;
  label: string;
  family: "Google" | "MiniMax" | "Alibaba" | "Grok" | "HeyGen" | "Kling";
  provider: "google" | "minimax" | "alibaba" | "spacexai" | "heygen" | "kling";
  providerLabel: string;
  transport: "google-direct" | "gateway" | "kling-direct" | "heygen-direct";
  modelId: string;
  description: string;
  costTier: "economy" | "balanced" | "premium";
  creditsPerSecond: number;
  creditsByResolution: Readonly<Partial<Record<AiMediaVideoResolution, number>>>;
  silentCreditsByResolution?: Readonly<Partial<Record<AiMediaVideoResolution, number>>>;
  durationsSeconds: readonly number[];
  maxDurationSeconds: number;
  resolutions: readonly AiMediaVideoResolution[];
  defaultResolution: AiMediaVideoResolution;
  nativeAudio: boolean;
  frenchDialogue: "supported" | "to-verify";
  supportsTextToVideo: boolean;
  supportsImageToVideo: boolean;
  maxReferenceImages: number;
  pricingUsdPerSecond: Readonly<Partial<Record<AiMediaVideoResolution, number>>>;
  silentPricingUsdPerSecond?: Readonly<Partial<Record<AiMediaVideoResolution, number>>>;
  supplierReferenceCostMicroUsd: number;
  referenceInputCredits: number;
}>;

const range = (from: number, to: number) =>
  Object.freeze(Array.from({ length: to - from + 1 }, (_, index) => from + index));

export const AI_MEDIA_VIDEO_MODELS: readonly AiMediaVideoModel[] = Object.freeze([
  {
    id: "heygen-avatar", label: "HeyGen Avatar", family: "HeyGen", provider: "heygen", providerLabel: "HeyGen",
    transport: "heygen-direct", modelId: "heygen-avatar-iv",
    description: "Portraits parlants et dialogues en plans successifs, avec la voix dédiée à chaque personnage.", costTier: "balanced",
    // Avatar IV photo rates include a conservative 2x motion-prompt allowance.
    creditsPerSecond: 8, creditsByResolution: { "720p": 8, "1080p": 16 },
    durationsSeconds: range(4,30), maxDurationSeconds: 30, resolutions: ["720p","1080p"], defaultResolution: "1080p",
    nativeAudio: true, frenchDialogue: "supported", supportsTextToVideo: true, supportsImageToVideo: true,
    maxReferenceImages: 5, pricingUsdPerSecond: { "720p": 0.08, "1080p": 0.16 }, supplierReferenceCostMicroUsd: 0, referenceInputCredits: 0,
  },
  {
    id: "kling-flash", label: "Kling 4.0 Flash", family: "Kling", provider: "kling", providerLabel: "Kling",
    transport: "kling-direct", modelId: "kling-4.0-flash",
    description: "Personnages de référence et dialogues avec voix IA natives.", costTier: "balanced",
    creditsPerSecond: 10, creditsByResolution: { "720p": 10 },
    durationsSeconds: range(4, 20), maxDurationSeconds: 20, resolutions: ["720p"], defaultResolution: "720p",
    nativeAudio: true, frenchDialogue: "to-verify", supportsTextToVideo: true, supportsImageToVideo: true,
    // Official 0.6 unit/s = $0.0942/s list price; conservative guard rounds up.
    // https://kling.ai/document-api/pricing/base/video
    maxReferenceImages: 5, pricingUsdPerSecond: { "720p": 0.10 },
    supplierReferenceCostMicroUsd: 0, referenceInputCredits: 0,
  },
  {
    id: "kling", label: "Kling 4.0 Omni", family: "Kling", provider: "kling", providerLabel: "Kling",
    transport: "kling-direct", modelId: "kling-4.0-omni",
    description: "Personnages et voix de référence, dialogues et mise en scène en français.", costTier: "premium",
    creditsPerSecond: 16, creditsByResolution: { "720p": 16, "1080p": 24 },
    durationsSeconds: range(4, 30), maxDurationSeconds: 30, resolutions: ["720p", "1080p"], defaultResolution: "720p",
    nativeAudio: true, frenchDialogue: "supported", supportsTextToVideo: true, supportsImageToVideo: true,
    // Studio retains its five-image and three-person limits. API inputs are PNG/JPEG.
    // Official API list prices $0.157/s and $0.235/s (2026-11-09), rounded up for the guard.
    // https://kling.ai/document-api/pricing/base/video.md
    maxReferenceImages: 5, pricingUsdPerSecond: { "720p": 0.16, "1080p": 0.24 },
    supplierReferenceCostMicroUsd: 10_000, referenceInputCredits: 1,
  },
  {
    id: "omni", label: "Gemini Omni", family: "Google", provider: "google", providerLabel: "Google",
    transport: "google-direct", modelId: "gemini-omni-1.2-flash",
    description: "Vidéo polyvalente et audio natif, moteur actuel du Studio.", costTier: "premium",
    creditsPerSecond: 10, creditsByResolution: { "720p": 10 },
    durationsSeconds: range(4, 10), maxDurationSeconds: 20, resolutions: ["720p"], defaultResolution: "720p",
    nativeAudio: true, frenchDialogue: "to-verify", supportsTextToVideo: true, supportsImageToVideo: true,
    // Omni 1.2 video output is about $0.07/s at 720p (2026-12-05), plus
    // input/text tokens. Keep the existing $0.10/s budget allowance and credits.
    // https://aistudio.google.com/docs/pricing#gemini-omni-1.2-flash
    maxReferenceImages: 5, pricingUsdPerSecond: { "720p": 0.1 }, supplierReferenceCostMicroUsd: 0, referenceInputCredits: 0,
  },
  {
    id: "veo", label: "Veo 3.1 Fast", family: "Google", provider: "google", providerLabel: "Google",
    transport: "gateway", modelId: "google/veo-3.1-fast-generate-001",
    description: "Plans cinématiques et dialogues natifs.", costTier: "premium",
    creditsPerSecond: 15, creditsByResolution: { "720p": 15, "1080p": 15 },
    silentCreditsByResolution: { "720p": 10, "1080p": 10 },
    durationsSeconds: [4, 6, 8], maxDurationSeconds: 16, resolutions: ["720p", "1080p"], defaultResolution: "720p",
    nativeAudio: true, frenchDialogue: "to-verify", supportsTextToVideo: true, supportsImageToVideo: true,
    maxReferenceImages: 3, pricingUsdPerSecond: { "720p": 0.15, "1080p": 0.15 }, silentPricingUsdPerSecond: { "720p": 0.1, "1080p": 0.1 }, supplierReferenceCostMicroUsd: 0, referenceInputCredits: 0,
  },
  {
    id: "veo-lite", label: "Veo 3.1 Lite", family: "Google", provider: "google", providerLabel: "Google",
    transport: "gateway", modelId: "google/veo-3.1-lite-generate-001",
    description: "Alternative Google économique avec audio.", costTier: "economy",
    creditsPerSecond: 5, creditsByResolution: { "720p": 5, "1080p": 8 },
    silentCreditsByResolution: { "720p": 3, "1080p": 5 },
    durationsSeconds: [4, 6, 8], maxDurationSeconds: 16, resolutions: ["720p", "1080p"], defaultResolution: "720p",
    nativeAudio: true, frenchDialogue: "to-verify", supportsTextToVideo: true,
    // Google's spec supports one starting image; multiple style references are unavailable.
    supportsImageToVideo: true, maxReferenceImages: 1,
    pricingUsdPerSecond: { "720p": 0.05, "1080p": 0.08 }, silentPricingUsdPerSecond: { "720p": 0.03, "1080p": 0.05 }, supplierReferenceCostMicroUsd: 0, referenceInputCredits: 0,
  },
  {
    id: "minimax-h3", label: "MiniMax H3", family: "MiniMax", provider: "minimax", providerLabel: "MiniMax",
    transport: "gateway", modelId: "minimax/minimax-h3",
    description: "Références multiples et dialogues en français annoncés par MiniMax.", costTier: "balanced",
    creditsPerSecond: 8, creditsByResolution: { "768p": 8 },
    durationsSeconds: range(4, 15), maxDurationSeconds: 30, resolutions: ["768p"], defaultResolution: "768p",
    nativeAudio: true, frenchDialogue: "supported", supportsTextToVideo: true, supportsImageToVideo: true,
    maxReferenceImages: 9, pricingUsdPerSecond: { "768p": 0.08 }, supplierReferenceCostMicroUsd: 0, referenceInputCredits: 0,
  },
  {
    id: "wan-flash", label: "Wan 2.6 Flash", family: "Alibaba", provider: "alibaba", providerLabel: "Alibaba",
    transport: "gateway", modelId: "alibaba/wan-v2.6-i2v-flash",
    description: "Animation économique d'une photo avec audio natif.", costTier: "economy",
    creditsPerSecond: 5, creditsByResolution: { "720p": 5, "1080p": 7.5 },
    durationsSeconds: range(4, 15), maxDurationSeconds: 30, resolutions: ["720p", "1080p"], defaultResolution: "720p",
    nativeAudio: true, frenchDialogue: "to-verify", supportsTextToVideo: false, supportsImageToVideo: true,
    maxReferenceImages: 1, pricingUsdPerSecond: { "720p": 0.05, "1080p": 0.075 }, supplierReferenceCostMicroUsd: 0, referenceInputCredits: 0,
  },
  {
    id: "wan27", label: "Wan 2.7 R2V", family: "Alibaba", provider: "alibaba", providerLabel: "Alibaba",
    transport: "gateway", modelId: "alibaba/wan-v2.7-r2v",
    description: "Personnages de référence avec voix fournie et audio synchronisé.", costTier: "premium",
    creditsPerSecond: 10, creditsByResolution: { "720p": 10, "1080p": 15 },
    durationsSeconds: range(2, 10), maxDurationSeconds: 20, resolutions: ["720p", "1080p"], defaultResolution: "720p",
    nativeAudio: true, frenchDialogue: "to-verify", supportsTextToVideo: false, supportsImageToVideo: true,
    maxReferenceImages: 5, pricingUsdPerSecond: { "720p": 0.1, "1080p": 0.15 }, supplierReferenceCostMicroUsd: 0, referenceInputCredits: 0,
  },
  {
    id: "wan3", label: "Wan 3.0", family: "Alibaba", provider: "alibaba", providerLabel: "Alibaba",
    transport: "gateway", modelId: "alibaba/wan-v3.0-video",
    description: "Vidéo et audio synchronisés, références et clips jusqu'à 30 secondes.", costTier: "premium",
    creditsPerSecond: 10, creditsByResolution: { "720p": 10, "1080p": 20 },
    durationsSeconds: range(4, 30), maxDurationSeconds: 30, resolutions: ["720p", "1080p"], defaultResolution: "720p",
    nativeAudio: true, frenchDialogue: "to-verify", supportsTextToVideo: true, supportsImageToVideo: true,
    maxReferenceImages: 10, pricingUsdPerSecond: { "720p": 0.1, "1080p": 0.2 }, supplierReferenceCostMicroUsd: 0, referenceInputCredits: 0,
  },
  {
    id: "grok-lite", label: "Grok Imagine Lite", family: "Grok", provider: "spacexai", providerLabel: "Grok",
    transport: "gateway", modelId: "spacexai/grok-imagine-video-1.5-lite",
    description: "Clips courts et audio natif à faible consommation.", costTier: "economy",
    creditsPerSecond: 3, creditsByResolution: { "720p": 3, "1080p": 14 },
    durationsSeconds: range(4, 15), maxDurationSeconds: 30, resolutions: ["720p", "1080p"], defaultResolution: "720p",
    nativeAudio: true, frenchDialogue: "to-verify", supportsTextToVideo: true, supportsImageToVideo: true,
    maxReferenceImages: 1, pricingUsdPerSecond: { "720p": 0.03, "1080p": 0.14 }, supplierReferenceCostMicroUsd: 10_000, referenceInputCredits: 1,
  },
  {
    id: "grok", label: "Grok Imagine 1.5", family: "Grok", provider: "spacexai", providerLabel: "Grok",
    transport: "gateway", modelId: "spacexai/grok-imagine-video-1.5",
    description: "Vidéo avec audio natif et références multiples.", costTier: "premium",
    creditsPerSecond: 14, creditsByResolution: { "720p": 14, "1080p": 25 },
    durationsSeconds: range(4, 15), maxDurationSeconds: 30, resolutions: ["720p", "1080p"], defaultResolution: "720p",
    nativeAudio: true, frenchDialogue: "to-verify", supportsTextToVideo: true, supportsImageToVideo: true,
    maxReferenceImages: 7, pricingUsdPerSecond: { "720p": 0.14, "1080p": 0.25 }, supplierReferenceCostMicroUsd: 10_000, referenceInputCredits: 1,
  },
  {
    id: "heygen", label: "HeyGen Video", family: "HeyGen", provider: "heygen", providerLabel: "HeyGen",
    transport: "gateway", modelId: "heygen/heygen-video-1",
    description: "Clips avec dialogues et ambiance synchronisés, à partir d'un texte ou d'une image de départ.", costTier: "balanced",
    creditsPerSecond: 4, creditsByResolution: { "768p": 4, "1080p": 10 },
    durationsSeconds: range(5, 15), maxDurationSeconds: 30, resolutions: ["768p", "1080p"], defaultResolution: "768p",
    nativeAudio: true, frenchDialogue: "to-verify", supportsTextToVideo: true, supportsImageToVideo: true,
    // Only first-frame I2V is enabled: multiple references use a different tariff.
    maxReferenceImages: 1,
    // Conservative non-promotional bounds: the launch offer ends 2026-10-31.
    // The endpoint also lists an image input fee despite its prose description.
    pricingUsdPerSecond: { "768p": 0.036, "1080p": 0.1 }, supplierReferenceCostMicroUsd: 40_000, referenceInputCredits: 4,
  },
].map((model) => Object.freeze(model)) as AiMediaVideoModel[]);

/** Maximum selectable video tariff; fixed preparation costs are quoted separately. */
export const AI_MEDIA_MAX_VIDEO_CREDITS_PER_SECOND = 16;

// Retired engines remain in the canonical catalogue for saved results and jobs.
// New selections and quotes must use this availability list.
export const AI_MEDIA_AVAILABLE_VIDEO_MODELS = Object.freeze(
  AI_MEDIA_VIDEO_MODELS.filter((model) => model.id !== "heygen" && model.id !== "wan3" && model.id !== "minimax-h3" &&
    model.resolutions.some(resolution => Math.min(model.creditsByResolution[resolution] ?? model.creditsPerSecond,
      model.silentCreditsByResolution?.[resolution] ?? Number.POSITIVE_INFINITY) <= AI_MEDIA_MAX_VIDEO_CREDITS_PER_SECOND)),
);

export function isAiMediaVideoEngineAvailable(engine: unknown): boolean {
  const id = normalizeAiMediaVideoEngine(engine);
  return AI_MEDIA_AVAILABLE_VIDEO_MODELS.some((model) => model.id === id);
}

/** Retired generation engines keep readable canonical metadata for saved jobs. */
export function getAiMediaVideoEngineRetirementIssue(engine: unknown): {
  code: "AI_MEDIA_VIDEO_ENGINE_RETIRED"; message: string;
} | null {
  const id = normalizeAiMediaVideoEngine(engine);
  const label = id === "wan3" ? "Wan 3.0" : id === "minimax-h3" ? "MiniMax H3" : null;
  return label && !isAiMediaVideoEngineAvailable(id)
    ? { code: "AI_MEDIA_VIDEO_ENGINE_RETIRED", message: `${label} n’est plus proposé. Choisissez un autre moteur disponible ; vos autres réglages sont conservés.` }
    : null;
}

export function restoreAiMediaVideoPreference(engine: unknown, resolution: unknown): {
  videoEngine: AiMediaVideoEngine; videoResolution: AiMediaVideoResolution;
} {
  const model = getAiMediaVideoModel(isAiMediaVideoEngineAvailable(engine) ? engine : "omni");
  const permitted = model.resolutions.filter(candidate => !getAiMediaVideoCreditRateLimitIssue(model.id, candidate));
  const restored = permitted.length ? model : getAiMediaVideoModel("omni");
  const candidates = permitted.length ? permitted : restored.resolutions;
  return {
    videoEngine: restored.id,
    videoResolution: candidates.includes(resolution as AiMediaVideoResolution)
      ? resolution as AiMediaVideoResolution : candidates.includes(restored.defaultResolution) ? restored.defaultResolution : candidates[0],
  };
}

// Keep the public upload limit independent from the separate trusted logo.
// The six-file transport budget stays below the documented native limits:
// GPT Image 16, Gemini 3.1 Flash Image 14, FLUX.2 Pro at least 8.
// Grok's selected image model retains its audited three-file total limit;
// Recraft has no reference-image input in this integration.
export const AI_MEDIA_IMAGE_MODELS: readonly AiMediaImageModel[] = Object.freeze([
  { id: "openai", label: "OpenAI Image", provider: "openai", providerLabel: "OpenAI", transport: "existing", modelId: null,
    description: "Création et retouche, notamment pour les compositions avec texte précis.",
    baseCredits: 7, referenceInputCredits: 2, supportsReferences: true, supportsModify: true, maxReferenceImages: 5, maxProviderReferenceImages: 6,
    supplierBaseCostMicroUsd: null, supplierReferenceCostMicroUsd: 0 },
  { id: "gemini", label: "Gemini Image", provider: "google", providerLabel: "Google", transport: "existing", modelId: null,
    description: "Création et retouche polyvalentes avec images de référence.",
    baseCredits: 7, referenceInputCredits: 2, supportsReferences: true, supportsModify: true, maxReferenceImages: 5, maxProviderReferenceImages: 6,
    supplierBaseCostMicroUsd: null, supplierReferenceCostMicroUsd: 0 },
  { id: "flux", label: "FLUX.2 Pro", provider: "bfl", providerLabel: "Black Forest Labs", transport: "gateway-image", modelId: "bfl/flux-2-pro",
    description: "Photos de produits, couleurs de marque et retouche avec références, sortie bornée à 2 MP.",
    baseCredits: 5, referenceInputCredits: 2, supportsReferences: true, supportsModify: true, maxReferenceImages: 5, maxProviderReferenceImages: 6,
    supplierBaseCostMicroUsd: 45_000, supplierReferenceCostMicroUsd: 15_000 },
  { id: "grok", label: "Grok Imagine Image", provider: "spacexai", providerLabel: "Grok", transport: "gateway-image", modelId: "spacexai/grok-imagine-image",
    description: "Création et retouche économiques avec au maximum trois images de référence.",
    baseCredits: 2, referenceInputCredits: 1, supportsReferences: true, supportsModify: true, maxReferenceImages: 3, maxProviderReferenceImages: 3,
    supplierBaseCostMicroUsd: 20_000, supplierReferenceCostMicroUsd: 2_000 },
  { id: "recraft", label: "Recraft V4.1", provider: "recraft", providerLabel: "Recraft", transport: "gateway-image", modelId: "recraft/recraft-v4.1",
    description: "Illustrations et compositions graphiques raster, sans photo de référence ni retouche dans ce parcours.",
    baseCredits: 4, referenceInputCredits: 0, supportsReferences: false, supportsModify: false, maxReferenceImages: 0, maxProviderReferenceImages: 0,
    supplierBaseCostMicroUsd: 35_000, supplierReferenceCostMicroUsd: 0 },
].map((model) => Object.freeze(model)) as AiMediaImageModel[]);

const FLUX_IMAGE_DIMENSIONS: Readonly<Record<AiMediaImageFormat, AiMediaImageDimensions>> = Object.freeze({
  square: Object.freeze({ width: 1024, height: 1024 }),
  portrait: Object.freeze({ width: 1024, height: 1280 }),
  story: Object.freeze({ width: 864, height: 1536 }),
  landscape: Object.freeze({ width: 1536, height: 864 }),
});
// Standard raster V4.1 sizes, not its separately priced Pro or SVG variants.
const RECRAFT_IMAGE_DIMENSIONS: Readonly<Record<AiMediaImageFormat, AiMediaImageDimensions>> = Object.freeze({
  square: Object.freeze({ width: 1024, height: 1024 }),
  portrait: Object.freeze({ width: 896, height: 1152 }),
  story: Object.freeze({ width: 768, height: 1344 }),
  landscape: Object.freeze({ width: 1344, height: 768 }),
});

export function normalizeAiMediaImageFormat(value: unknown): AiMediaImageFormat | null {
  return value === "square" || value === "portrait" || value === "story" || value === "landscape" ? value : null;
}

export function getAiMediaImageModel(engine: unknown): AiMediaImageModel {
  const model = AI_MEDIA_IMAGE_MODELS.find((candidate) => candidate.id === normalizeAiMediaImageEngine(engine));
  if (!model) throw new Error("ai_media_image_engine_invalid");
  return model;
}

/** Shared fixed canvas for quote and transport; Grok specifies aspect ratio instead. */
export function getAiMediaImageDimensions(engine: "flux" | "recraft", format?: unknown): AiMediaImageDimensions;
export function getAiMediaImageDimensions(engine: unknown, format?: unknown): AiMediaImageDimensions | null;
export function getAiMediaImageDimensions(engine: unknown, format: unknown = "square"): AiMediaImageDimensions | null {
  const model = getAiMediaImageModel(engine);
  const normalized = normalizeAiMediaImageFormat(format);
  if (!normalized) throw new Error("ai_media_image_format_invalid");
  return model.id === "flux" ? FLUX_IMAGE_DIMENSIONS[normalized]
    : model.id === "recraft" ? RECRAFT_IMAGE_DIMENSIONS[normalized] : null;
}

export function getAiMediaImageBaseCredits(engine: unknown, format: unknown = "square"): number {
  if (!normalizeAiMediaImageFormat(format)) throw new Error("ai_media_image_format_invalid");
  return getAiMediaImageModel(engine).baseCredits;
}

export type AiMediaImageCompatibilityInput = {
  engine: unknown; operation?: string; inspirationImagesCount?: number; officialLogoIncluded?: boolean;
};

export function getAiMediaImageReferenceLimit(engine: unknown, officialLogoIncluded = false) {
  const model = getAiMediaImageModel(engine);
  return Math.max(0, Math.min(model.maxReferenceImages, model.maxProviderReferenceImages - Number(officialLogoIncluded)));
}

export function getAiMediaImageCompatibilityIssue(input: AiMediaImageCompatibilityInput): "invalid" | "modification" | "references" | "logo" | "reference_limit" | null {
  const engine = normalizeAiMediaImageEngine(input.engine);
  const references = input.inspirationImagesCount ?? 0;
  if (!engine || !Number.isSafeInteger(references) || references < 0 ||
    (input.officialLogoIncluded !== undefined && typeof input.officialLogoIncluded !== "boolean") ||
    (input.operation !== undefined && input.operation !== "generate" && input.operation !== "modify")) return "invalid";
  const model = getAiMediaImageModel(engine);
  if (input.operation === "modify" && (!model.supportsModify || references === 0)) return "modification";
  if (input.officialLogoIncluded && !model.supportsReferences) return "logo";
  if (references && !model.supportsReferences) return "references";
  if (references > getAiMediaImageReferenceLimit(engine, input.officialLogoIncluded)) return "reference_limit";
  return null;
}

export function isAiMediaImageModelCompatible(input: AiMediaImageCompatibilityInput): boolean {
  return getAiMediaImageCompatibilityIssue(input) === null;
}

export function normalizeAiMediaVideoEngine(value: unknown): AiMediaVideoEngine | null {
  const normalized = String(value ?? "").trim().toLowerCase();
  const alias = normalized === "google-gemini-omni" || normalized === "gemini-omni" || normalized === "omni-flash"
    ? "omni" : ["google-veo-fast", "google-veo", "veo-fast", "gemini"].includes(normalized) ? "veo" : normalized;
  return AI_MEDIA_VIDEO_MODELS.find((model) => model.id === alias)?.id ?? null;
}

export function getAiMediaVideoModel(engine: unknown): AiMediaVideoModel {
  const id = normalizeAiMediaVideoEngine(engine);
  const model = AI_MEDIA_VIDEO_MODELS.find((candidate) => candidate.id === id);
  if (!model) throw new Error("ai_media_video_engine_invalid");
  return model;
}

const HEYGEN_CHARACTER_VOICE_MODEL: AiMediaVideoModel = Object.freeze({
  ...getAiMediaVideoModel("heygen"),
  // Reference-to-video has a distinct tariff. Use non-promotional bounds:
  // the October launch rate is half these amounts and expires 2026-10-31.
  creditsPerSecond: 10,
  creditsByResolution: Object.freeze({ "768p": 10, "1080p": 18 }),
  pricingUsdPerSecond: Object.freeze({ "768p": 0.1, "1080p": 0.18 }),
  maxReferenceImages: 9,
});

/** Explicit new route only; it never replaces the historical catalogue entry.
 * USD is a conservative output reservation, not the supplier's exact tariff. */
export const AI_MEDIA_HEYGEN_CINEMATIC_AVATAR_MODEL: AiMediaVideoModel = Object.freeze({
  ...getAiMediaVideoModel("heygen-avatar"),
  label: "HeyGen Avatar Cinematic", modelId: "heygen_video_1",
  description: "Scène cinématique native avec personnages et références visuelles.",
  creditsPerSecond: 8, creditsByResolution: { "720p": 8 },
  durationsSeconds: range(5, 15), maxDurationSeconds: 15,
  resolutions: ["720p"] as const, defaultResolution: "720p",
  pricingUsdPerSecond: { "720p": 0.16 },
});

/** Supplied voices and an explicit mode never change legacy I2V pricing. */
export function getAiMediaVideoModelForCharacterVoice(engine: unknown, hasProvidedVoice = false, input: Pick<AiMediaVideoAudioChoice, "heygenVideoMode"> = {}): AiMediaVideoModel {
  const model = getAiMediaVideoModel(engine);
  if (model.id === "heygen-avatar" && input.heygenVideoMode === "cinematic") return AI_MEDIA_HEYGEN_CINEMATIC_AVATAR_MODEL;
  return hasProvidedVoice && model.id === "heygen" ? HEYGEN_CHARACTER_VOICE_MODEL : model;
}

export function getAiMediaVideoResolution(engine: unknown, resolution?: unknown): AiMediaVideoResolution {
  const model = getAiMediaVideoModel(engine);
  const value = String(resolution ?? "").trim();
  if (!value) return model.defaultResolution;
  if (!model.resolutions.includes(value as AiMediaVideoResolution)) throw new Error("ai_media_video_resolution_invalid");
  return value as AiMediaVideoResolution;
}

export type AiMediaVideoAudioChoice = {
  heygenVideoMode?: "cinematic";
  creationMode?: unknown;
  narrationVoiceMode?: unknown;
  teamVideoSpeechMode?: unknown;
  voiceMode?: unknown;
  withNarration?: unknown;
  spokenScript?: unknown;
  hasProvidedCharacterVoice?: boolean;
};

/** Free AI speech goes directly to native provider audio; a supplied narrator
 * remains external. Guided and incomplete legacy quotes retain their semantics. */
export function getAiMediaVideoNativeAudio(engine: unknown, input: AiMediaVideoAudioChoice): boolean {
  const model = getAiMediaVideoModel(engine);
  if (!model.nativeAudio || !["veo", "veo-lite"].includes(model.id)) return model.nativeAudio;
  if (input.teamVideoSpeechMode === undefined && input.voiceMode === undefined && input.withNarration === undefined && input.spokenScript === undefined) return true;
  if (typeof input.spokenScript === "string" && !input.spokenScript.trim()) return false;
  if (input.creationMode === "free" && input.withNarration === true && input.narrationVoiceMode !== "provided") return true;
  return input.teamVideoSpeechMode === "characters" || input.voiceMode === "characters";
}

export function getAiMediaVideoCreditRate(engine: unknown, resolution: AiMediaVideoResolution, input: AiMediaVideoAudioChoice): number {
  const model = getAiMediaVideoModelForCharacterVoice(engine, input.hasProvidedCharacterVoice === true, input);
  return (!getAiMediaVideoNativeAudio(engine, input) ? model.silentCreditsByResolution?.[resolution] : undefined)
    ?? model.creditsByResolution[resolution] ?? model.creditsPerSecond;
}

/** The same effective-rate policy protects UI choices and new server submissions.
 * Canonical metadata and already-submitted jobs remain readable. */
export function getAiMediaVideoCreditRateLimitIssue(engine: unknown, resolution?: unknown, input: AiMediaVideoAudioChoice = {}): {
  code: "AI_MEDIA_VIDEO_CREDIT_RATE_LIMIT"; message: string;
} | null {
  const model = getAiMediaVideoModel(engine);
  const selectedResolution = getAiMediaVideoResolution(model.id, resolution);
  return getAiMediaVideoCreditRate(model.id, selectedResolution, input) > AI_MEDIA_MAX_VIDEO_CREDITS_PER_SECOND
    ? { code: "AI_MEDIA_VIDEO_CREDIT_RATE_LIMIT", message: `${model.label} en ${selectedResolution} dépasse le plafond de ${AI_MEDIA_MAX_VIDEO_CREDITS_PER_SECOND} crédits par seconde. Choisissez une autre qualité ou un autre moteur ; vos autres réglages sont conservés.` }
    : null;
}

export function getAiMediaVideoSupplierRate(engine: unknown, resolution: AiMediaVideoResolution, input: AiMediaVideoAudioChoice): number {
  const model = getAiMediaVideoModelForCharacterVoice(engine, input.hasProvidedCharacterVoice === true, input);
  const rate = (!getAiMediaVideoNativeAudio(engine, input) ? model.silentPricingUsdPerSecond?.[resolution] : undefined)
    ?? model.pricingUsdPerSecond[resolution];
  if (rate === undefined) throw new Error("ai_media_video_supplier_rate_missing");
  return rate;
}

export function getAiMediaVideoNativeDurations(engine: unknown, resolution?: unknown): readonly number[] {
  const model = getAiMediaVideoModel(engine);
  const selectedResolution = getAiMediaVideoResolution(engine, resolution);
  // Veo's 1080p route supports eight-second output; four/six seconds are 720p.
  return model.provider === "google" && selectedResolution === "1080p" ? [8] : model.durationsSeconds;
}

/** Studio duration choices use at most two native clips, each at least four seconds. */
export function getAiMediaVideoDurations(engine: unknown, resolution?: unknown, sceneMode: AiMediaVideoSceneMode = "single"): readonly number[] {
  const model = getAiMediaVideoModel(engine);
  const native = getAiMediaVideoNativeDurations(engine, resolution).filter((duration) => duration >= 4);
  return range(4, model.maxDurationSeconds).filter((duration) =>
    (sceneMode === "single" && native.includes(duration)) ||
    native.some((first) => native.includes(duration - first)));
}

export function normalizeAiMediaImageEngine(value: unknown): AiMediaImageEngine | null {
  return value === "openai" || value === "gemini" || value === "flux" || value === "grok" || value === "recraft" ? value : null;
}
