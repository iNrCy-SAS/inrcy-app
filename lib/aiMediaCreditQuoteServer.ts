import "server-only";
import { createHash } from "node:crypto";
import { quoteAiMediaCredits, type AiMediaCreditsQuoteInput } from "./aiMediaCreditsPricing.ts";
import type { AiMediaGenerationRequest } from "./aiMediaGenerationContracts.ts";
import { hasProvidedAiMediaCharacterVoice } from "./aiMediaCharacterVoices.ts";
import { normalizeAiMediaExactDialogue } from "./aiMediaExactDialogue.ts";
import { getAiMediaVideoEngineRetirementIssue, getAiMediaVideoCreditRateLimitIssue, isAiMediaVideoEngineAvailable, normalizeAiMediaVideoEngine } from "./aiMediaModelCatalog.ts";

import { getAiMediaVideoReferenceCompatibilityIssue } from "./aiMediaVideoClientOptions.ts";
import { usesHeygenAvatarRoute, usesHeygenCinematicAvatarRoute, getHeygenCinematicSettings, getAiMediaHeygenRequiredCharacterIssue, getAiMediaHeygenCinematicAvatarIssue } from "./aiMediaHeygenRoute.ts";

/** HTTP admission only. Historical quote identities and workers remain readable. */
export function getAiMediaNewGenerationIssue(input: Pick<AiMediaCreditsQuoteInput, "kind" | "videoEngine" | "heygenVideoMode">) {
  return input.kind === "video" && normalizeAiMediaVideoEngine(input.videoEngine) === "heygen-avatar" && input.heygenVideoMode !== "cinematic"
    ? { status: 400, code: "AI_MEDIA_VIDEO_ENGINE_RETIRED", message: "Le mode HeyGen Avatar standard n’est plus proposé. Choisissez HeyGen Avatar Cinematic ou un autre moteur disponible." }
    : null;
}

export function createAiMediaServerQuote(accountId: string, input: AiMediaCreditsQuoteInput) {
  const cinematicIssue = getAiMediaHeygenCinematicAvatarIssue({ ...input, videoEngine: input.videoEngine ?? "omni" });
  if (cinematicIssue) throw Object.assign(new TypeError(cinematicIssue.message), { code: cinematicIssue.code });
  const retiredVideoEngine = input.kind === "video" ? getAiMediaVideoEngineRetirementIssue(input.videoEngine) : null;
  if (retiredVideoEngine) throw new Error(retiredVideoEngine.message);
  if (input.kind === "video") {
    const engine = normalizeAiMediaVideoEngine(input.videoEngine ?? "omni");
    if (!engine) throw new TypeError("ai_media_video_engine_invalid");
    const requiredCharacterIssue = getAiMediaHeygenRequiredCharacterIssue({ ...input, videoEngine: engine });
    if (requiredCharacterIssue) throw Object.assign(new TypeError(requiredCharacterIssue.message), { code: requiredCharacterIssue.code });
    const issue = getAiMediaVideoCreditRateLimitIssue(engine, input.videoResolution, input)
      ?? (input.creationMode === "free" ? getAiMediaVideoReferenceCompatibilityIssue(engine, input) : null);
    if (issue) throw Object.assign(new TypeError(issue.message), { code: issue.code });
    if (engine === "heygen-avatar" && !usesHeygenAvatarRoute(input) && !usesHeygenCinematicAvatarRoute(input)) {
      const settings = getHeygenCinematicSettings({
        format: typeof input.format === "string" ? input.format : undefined,
        videoResolution: typeof input.videoResolution === "string" ? input.videoResolution : undefined,
        durationSeconds: input.durationSeconds,
      });
      if (settings.resolutionAdapted) throw Object.assign(new TypeError("Ce format HeyGen est disponible en 720p pour une scène cinématique. Choisissez cette qualité avant de générer."), { code: "AI_MEDIA_VIDEO_RESOLUTION_UNSUPPORTED" });
    }

  }
  // Both quote and generation routes enter here before reserving any credits.
  if (input.kind === "video" && !isAiMediaVideoEngineAvailable(input.videoEngine || "omni")) {
    throw new Error("ai_media_video_engine_unavailable");
  }
  if (input.kind === "video" && ["kling", "kling-flash"].includes(normalizeAiMediaVideoEngine(input.videoEngine) || "") && !String(process.env.KLING_API_KEY || "").trim()) {
    throw new Error("ai_video_kling_credentials_missing");
  }
  const quote = quoteAiMediaCredits(input);
  // Image format and the fixed provider canvas are part of the quote identity,
  // even when a bounded model has the same commercial price in every format.
  const quoteId = createHash("sha256").update(JSON.stringify({ accountId, ...quote,
    ...(input.heygenVideoMode !== undefined ? { heygenVideoMode: input.heygenVideoMode } : {}),
    ...(input.exactDialogue !== undefined ? { exactDialogue: normalizeAiMediaExactDialogue(input.exactDialogue) } : {}),
    ...(input.withCharacterVoiceover === true ? { withCharacterVoiceover: true,
      narrationVoice: input.narrationVoice || "female", narrationVoiceVariant: input.narrationVoiceVariant || null } : {}),
  })).digest("hex");
  return { ...quote, quoteId };
}

export function quoteAiMediaRequest(accountId: string, request: AiMediaGenerationRequest, imageInput?: { officialLogoIncluded: boolean }) {
  return createAiMediaServerQuote(accountId, {
    ...request,
    inspirationImagesCount: request.inspirationImages.length,
    hasProvidedCharacterVoice: hasProvidedAiMediaCharacterVoice(request.inspirationImages),
    ...(request.kind === "image" && imageInput ? imageInput : {}),
  });
}

export function assertAiMediaCreditQuote(request: AiMediaGenerationRequest, quote: ReturnType<typeof createAiMediaServerQuote>) {
  return request.expectedCredits === quote.totalCredits &&
    request.creditTariffVersion === quote.tariffVersion && request.creditQuoteId === quote.quoteId;
}
