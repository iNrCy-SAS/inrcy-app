import { AI_MEDIA_AVAILABLE_VIDEO_MODELS, getAiMediaVideoModel, type AiMediaVideoEngine } from "./aiMediaModelCatalog.ts";
import { estimateAiMediaVideoSupplierCostMicroUsd, quoteAiMediaCredits } from "./aiMediaCreditsPricing.ts";
import { getAiMediaVideoSegmentDurations } from "./aiMediaVideoTimeline.ts";
import { getAiMediaVideoReferenceCompatibilityIssue, isMediaVideoQualityCompatible } from "./aiMediaVideoClientOptions.ts";
import { getAiMediaTechnicalFallbackStatus } from "./aiMediaTechnicalFallback.ts";
import type { AiVideoProviderGenerationArgs, AiVideoProviderResult } from "./aiVideoProviderTypes.ts";

const CANDIDATES: Readonly<Partial<Record<AiMediaVideoEngine, readonly AiMediaVideoEngine[]>>> = {
  "veo-lite": ["grok-lite"], veo: ["omni", "grok-lite", "veo-lite"],
  omni: ["grok-lite", "veo-lite"], grok: ["grok-lite", "veo-lite"],
  "grok-lite": ["veo-lite"], "wan-flash": ["grok-lite", "veo-lite"],
  wan27: ["grok-lite", "grok", "veo-lite"], kling: ["grok", "grok-lite", "veo-lite"],
  "kling-flash": ["grok-lite", "veo-lite"], "heygen-avatar": ["grok", "grok-lite", "veo-lite"],
};
const PREFIX = "ai_media_video_technical_fallback:";

export function getAiMediaVideoFallbackEngine(
  args: Pick<AiVideoProviderGenerationArgs, "request" | "identityTeamPrecomposed" | "identityTeamProviderEgressConsent" | "identityTeamGoogleEgressConsent">,
  available?: readonly AiMediaVideoEngine[],
): AiMediaVideoEngine | null {
  const request = args.request;
  if (request.operation !== "generate" || request.identityMode !== "auto" || request.teamVideoSpeechMode === "characters" ||
    request.exactDialogue || request.narrationVoiceMode === "provided" || request.teamVideoProviderConsent || request.teamVideoVeoConsent ||
    args.identityTeamPrecomposed || args.identityTeamProviderEgressConsent || args.identityTeamGoogleEgressConsent ||
    request.inspirationImages.some(image => image.role === "character" || image.voiceMode === "provided")) return null;
  const primary = getAiMediaVideoModel(request.videoEngine);
  const resolution = request.videoResolution || primary.defaultResolution;
  const input = { ...request, inspirationImagesCount: request.inspirationImages.length };
  let primaryQuote: ReturnType<typeof quoteAiMediaCredits>;
  let primarySupplierCost: number;
  let slots: readonly number[];
  try {
    primaryQuote = quoteAiMediaCredits(input);
    primarySupplierCost = estimateAiMediaVideoSupplierCostMicroUsd(input);
    slots = getAiMediaVideoSegmentDurations(request.durationSeconds || 8, primary.id, resolution, request.sceneMode);
  } catch { return null; }
  for (const engine of CANDIDATES[primary.id] || []) {
    if (available && !available.includes(engine)) continue;
    const candidate = AI_MEDIA_AVAILABLE_VIDEO_MODELS.find(model => model.id === engine);
    if (!candidate || candidate.transport === "heygen-direct" || candidate.transport === "kling-direct" ||
      !candidate.resolutions.includes(resolution) || request.withNarration && !candidate.nativeAudio) continue;
    const fallback = { ...input, videoEngine: engine, videoResolution: resolution };
    if (!isMediaVideoQualityCompatible(engine, resolution, request) || getAiMediaVideoReferenceCompatibilityIssue(engine, fallback)) continue;
    try {
      if (JSON.stringify(slots) !== JSON.stringify(getAiMediaVideoSegmentDurations(request.durationSeconds || 8, engine, resolution, request.sceneMode)) ||
        quoteAiMediaCredits(fallback).totalCredits > primaryQuote.totalCredits ||
        estimateAiMediaVideoSupplierCostMicroUsd(fallback) > primarySupplierCost) continue;
    } catch { continue; }
    return engine;
  }
  return null;
}

export function readAiMediaVideoTechnicalFallbackEngine(result: Pick<AiVideoProviderResult, "warnings">): AiMediaVideoEngine | null {
  if (result.warnings.includes("inr_agent_veo_lite_fallback_to_grok_lite")) return "grok-lite";
  const warning = result.warnings.find(value => value.startsWith(PREFIX));
  const engine = warning?.slice(PREFIX.length).split(":")[1];
  return AI_MEDIA_AVAILABLE_VIDEO_MODELS.find(model => model.id === engine)?.id || null;
}

export async function generateAiMediaVideoWithTechnicalFallback(
  args: AiVideoProviderGenerationArgs,
  generate: (input: AiVideoProviderGenerationArgs) => Promise<AiVideoProviderResult>,
): Promise<AiVideoProviderResult> {
  try {
    return await generate(args);
  } catch (primaryError) {
    args.signal?.throwIfAborted();
    if (!getAiMediaTechnicalFallbackStatus(primaryError)) throw primaryError;
    const engine = getAiMediaVideoFallbackEngine(args);
    if (!engine) throw primaryError;
    const result = await generate({ ...args, request: { ...args.request, videoEngine: engine } });
    return { ...result, warnings: [...result.warnings, `${PREFIX}${args.request.videoEngine || "omni"}:${engine}`] };
  }
}
