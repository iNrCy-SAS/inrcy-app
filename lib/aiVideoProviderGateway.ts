import "server-only";
import { installSafeAiSdkWarningLogger } from "./aiSdkSafeWarnings.ts";

import { createDownload, experimental_generateVideo as generateVideo } from "ai";
import {
  commitAiGatewayAccountAttempt,
  recordAiGatewayAccountFailure,
  reserveAiGatewayAccountAttempt,
  rollbackAiGatewayAccountAttempt,
} from "@/lib/aiGatewayAccountGuard";
import { bufferFromUint8ArrayView } from "./aiMediaBuffer.ts";
import { buildAiMediaFreeVideoScenePrompt, buildAiMediaFreeWanFlashPrompt, buildAiMediaVideoCharacterReferenceDirection, buildAiMediaVideoFinalFrameDirection, getAiMediaFreeVideoPromptMaxCharacters } from "./aiMediaFreeGenerationPrompt.ts";
import { AiMediaRequestValidationError } from "@/lib/aiMediaGenerationContracts";
import {
  getAiMediaVideoModel,
  getAiMediaVideoModelForCharacterVoice,
  getAiMediaVideoResolution,
  getAiMediaVideoNativeAudio,
  getAiMediaVideoSupplierRate,
  type AiMediaVideoEngine,
} from "./aiMediaModelCatalog.ts";
import { hasProvidedAiMediaCharacterVoice, isAiMediaCharacterVoiceEngine } from "./aiMediaCharacterVoices.ts";
import { getAiMediaVideoSegmentDurations } from "./aiMediaVideoTimeline.ts";
import { extractAiMediaVideoContinuityFrame, type AiMediaVideoContinuityFrame } from "./aiMediaVideoContinuity.ts";
import { createAiMediaVideoTemporaryImageStore } from "./aiMediaVideoTemporaryImages.ts";
import { redactAiMediaSensitiveText, safeAiVideoProviderErrorMetadata, safeAiVideoProviderFailureDiagnostics,
  safeAiVideoProviderObservation, safeAiVideoProviderResultObservation,
  type AiVideoProviderFailurePhase, type AiVideoProviderObservation } from "@/lib/aiMediaSensitiveText";
import { assertAiMediaVideoProviderBoundary, buildAiMediaStudioVideoVisualDirection, usesAiMediaStudioNativeVideoVisuals } from "./aiMediaVideoProviderContract.ts";
import { buildGoogleVideoScenePrompt, buildGoogleVideoTeamSpeechDirection } from "@/lib/aiVideoProviderGoogleVeo";
import {
  AiVideoProviderBillableFailure,
  getAiVideoProviderRecoverableStatus,
  assertAiVideoReferenceTeamProviderEgress,
  type AiVideoProvider,
  type AiVideoProviderGenerationArgs,
  type AiVideoProviderResult,
  type AiVideoProviderClip,
} from "@/lib/aiVideoProviderTypes";

// Standalone server workers use the same durable policy as Next instrumentation.
installSafeAiSdkWarningLogger();

const MAX_CLIP_BYTES = 128 * 1024 * 1024;
const downloadClip = createDownload({ maxBytes: MAX_CLIP_BYTES });
const diagnostic = (value: unknown) => redactAiMediaSensitiveText(value, 1000)
  .replace(/https?:\/\/[^\s"'<>]+/gi, "[provider-url-redacted]");

/** A lost response cannot prove that the supplier refused the submitted video. */
function isUncertainGatewaySubmission(error: unknown, signal: AbortSignal): boolean {
  let current = error; const seen = new Set<unknown>(); let transportFailure = false; let status = 0;
  while (current && typeof current === "object" && !seen.has(current) && seen.size < 6) {
    seen.add(current);
    const row = current as { name?: unknown; message?: unknown; code?: unknown; type?: unknown; statusCode?: unknown; status?: unknown; cause?: unknown };
    status ||= Number(row.statusCode || row.status || 0);
    transportFailure ||= /abort|cancel|timeout|timed.?out|fetch failed|network|socket|econn|etimedout|UND_ERR_(?:HEADERS|BODY|CONNECT)_TIMEOUT/i.test([row.name,row.message,row.code,row.type].join(" "));
    current = row.cause;
  }
  // A concrete input/access/rate rejection remains refundable. HTTP408 and
  // transport interruptions can occur after the remote task was accepted.
  if (status >= 400 && status < 500 && status !== 408) return false;
  return status === 408 || signal.aborted || transportFailure;
}

/** Dense Wan transport retains the complete user contract and exact spoken line. */
export function buildWanFlashVideoPrompt(args: AiVideoProviderGenerationArgs, _validatedPrompt: string, index = 0, duration = args.request.durationSeconds ?? 8): string {
  if (args.request.creationMode === "free") return buildAiMediaFreeWanFlashPrompt(args, index, duration);
  const { providerContract: contract } = args;
  const subject = contract.subject && contract.subject !== contract.instruction && !contract.instruction.includes(contract.subject) ? contract.subject : "";
  const scene = String(args.plan.scenes[index]?.visualBrief || "").trim();
  const action = scene.length <= 150 ? scene : `${scene.slice(0, 100).replace(/\s+\S*$/, "")}… ${scene.slice(-40).replace(/^\S*\s/, "")}`;
  const prompt = [
    contract.globalMediaConstraints || "", `SHOT ${index + 1}/${args.plan.scenes.length};${duration}s. Move from frame 1; no bars.`,
    subject ? `SUBJECT: ${subject}` : "", `USER: ${contract.instruction}`, `PARAMS: ${contract.parameters}`,
    `REFERENCES: ${contract.references}`, action ? `ACTION: ${action}` : "", buildGoogleVideoTeamSpeechDirection(args, index),
    `Speech language: ${args.contentLanguage || "fr"}. No repeated lines.`,
    buildAiMediaStudioVideoVisualDirection(args.request) || "No visual text, numbers, UI, logos or technical annotations; overlays are added separately.",
  ].filter(Boolean).join("\n");
  if (prompt.length > 1500) throw new Error(`ai_video_instruction_contract_too_long:${prompt.length}:1500`);
  return prompt;
}

/** Build and validate everything before any request or economic reservation. */
export function buildGatewayAiVideoRequest(
  args: AiVideoProviderGenerationArgs,
  index = 0,
  continuityFrame?: AiMediaVideoContinuityFrame,
  signedImageUrls?: readonly string[],
  signedVoiceUrls?: readonly (string | null)[],
  signedContinuityUrl?: string,
) {
  assertAiMediaVideoProviderBoundary(args);
  const hasProvidedVoice = hasProvidedAiMediaCharacterVoice(args.request.inspirationImages);
  if (hasProvidedVoice && !isAiMediaCharacterVoiceEngine(args.request.videoEngine)) throw new Error("ai_video_reference_voice_engine_unsupported");
  const model = getAiMediaVideoModelForCharacterVoice(args.request.videoEngine, hasProvidedVoice);
  if (model.transport !== "gateway") throw new Error("ai_video_gateway_engine_invalid");
  const resolution = getAiMediaVideoResolution(model.id, args.request.videoResolution);
  let durations: readonly number[];
  try { durations = getAiMediaVideoSegmentDurations(args.request.durationSeconds ?? 8, model.id, resolution, args.request.sceneMode); }
  catch { throw new Error("ai_media_video_duration_invalid"); }
  if (args.plan.scenes.length !== durations.length || index < 0 || index >= durations.length) throw new Error("ai_video_gateway_scene_count_invalid");
  const duration = durations[index];
  const nativeSubjectReferences = model.id === "wan27" || hasProvidedVoice;
  const studioFirstFrame = model.id === "wan27" && usesAiMediaStudioNativeVideoVisuals(args.request) ? args.nativeStudioFirstFrame : undefined;
  const firstFrame = continuityFrame || studioFirstFrame;
  const references = nativeSubjectReferences ? args.request.inspirationImages : continuityFrame ? [continuityFrame] : args.request.inspirationImages;
  if (!references.length && !model.supportsTextToVideo) throw new Error("ai_media_video_reference_required");
  if (references.length && (!model.supportsImageToVideo || references.length > model.maxReferenceImages)) throw new Error("ai_media_video_references_unsupported");
  if (model.id === "veo" && references.length > 1 && duration !== 8) throw new Error("ai_media_video_references_require_eight_seconds");
  if (model.id === "heygen" && !signedImageUrls && references.some((image) => Buffer.byteLength(image.data, "base64") > 5_000_000)) {
    throw new AiMediaRequestValidationError("L’image transmise à HeyGen dépasse 5 Mo. Réduisez sa taille avant de générer.");
  }
  if (model.id === "grok" && resolution === "1080p" && references.length > 1) {
    throw new AiMediaRequestValidationError("Grok Imagine 1.5 accepte plusieurs références en 720p uniquement. Choisissez 720p ou une seule image de référence pour générer en 1080p.");
  }
  assertAiVideoReferenceTeamProviderEgress(args, model.provider);
  // Guided prompts must reach the engine's existing final validator rather
  // than inheriting Veo's smaller preliminary budget (Grok stays at 3,200).
  const finalPromptLimit = model.id === "wan-flash" ? 1_500
    : model.id === "heygen" && args.request.creationMode !== "free" ? 32_000
    : getAiMediaFreeVideoPromptMaxCharacters(model.id);
  const characterReferenceDirection = nativeSubjectReferences
    ? buildAiMediaVideoCharacterReferenceDirection(args.request) : "";
  const scenePromptLimit = finalPromptLimit - characterReferenceDirection.length;
  const completePrompt = args.request.creationMode === "free"
    ? model.id === "wan-flash" ? buildAiMediaFreeWanFlashPrompt(args, index, duration, Boolean(continuityFrame))
      : buildAiMediaFreeVideoScenePrompt(args, index, duration, { continuationFrame: Boolean(continuityFrame) })
    : buildGoogleVideoScenePrompt(args, index, duration, { continuationFrame: Boolean(continuityFrame), maximumPromptChars: model.id === "wan-flash" ? undefined : scenePromptLimit });
  let text = model.id === "wan-flash" && args.request.creationMode !== "free" ? buildWanFlashVideoPrompt(args, completePrompt, index, duration) : completePrompt;
  if (nativeSubjectReferences) {
    text += characterReferenceDirection;
    if (model.id === "wan27" && text.length > 5_000) throw new AiMediaRequestValidationError("La consigne complète dépasse la limite de 5 000 caractères de Wan 2.7. Raccourcissez le brief avant de générer.");
    if (model.id === "wan3" && text.length > 20_000) throw new AiMediaRequestValidationError("La consigne complète dépasse la limite de 20 000 caractères de Wan 3.0. Raccourcissez le brief avant de générer.");
  }
  const requestedAspectRatio = model.provider === "google"
    ? (args.request.format === "story" || args.request.format === "portrait" ? "9:16" : "16:9")
    : args.request.format === "square" ? "1:1"
      : args.request.format === "story" ? "9:16"
        : args.request.format === "portrait" ? "3:4" : "16:9";
  // HeyGen 1080p text-to-video only accepts landscape/vertical. The final
  // composer crops centrally, so protect the requested canvas in the prompt.
  const aspectRatio = model.id === "heygen" && resolution === "1080p"
    ? (args.request.format === "story" || args.request.format === "portrait" ? "9:16" : "16:9")
    : requestedAspectRatio;
  if (model.id === "heygen" && (!references.length || nativeSubjectReferences) && resolution === "1080p" && requestedAspectRatio !== aspectRatio) {
    text += buildAiMediaVideoFinalFrameDirection({ ...args.request, videoResolution: resolution });
  }
  if (model.id === "heygen" && text.length > 32_000) {
    throw new AiMediaRequestValidationError("La consigne complète dépasse la limite de 32 000 caractères de HeyGen. Raccourcissez le brief avant de générer.");
  }
  if (text.length > finalPromptLimit) {
    throw new Error(`ai_video_instruction_contract_too_long:${text.length}:${finalPromptLimit}`);
  }
  const shortSide = resolution === "1080p" ? 1080 : resolution === "768p" ? 768 : 720;
  const [aspectWidth, aspectHeight] = aspectRatio.split(":").map(Number);
  const width = aspectWidth >= aspectHeight ? Math.round(shortSide * aspectWidth / aspectHeight / 2) * 2 : shortSide;
  const height = aspectHeight >= aspectWidth ? Math.round(shortSide * aspectHeight / aspectWidth / 2) * 2 : shortSide;
  if (signedImageUrls && signedImageUrls.length !== references.length) throw new Error("ai_video_input_storage_count_invalid");
  const imageInputs = references.map((image, imageIndex) => ({
    data: signedImageUrls ? signedImageUrls[imageIndex] : Buffer.from(image.data, "base64"), mediaType: image.mimeType,
  }));
  const audioInputs = signedVoiceUrls?.flatMap((url) => url ? [{ data: url, mediaType: "audio/wav" }] : []) || [];
  let providerOptions: NonNullable<Parameters<typeof generateVideo>[0]["providerOptions"]> | undefined;
  if (nativeSubjectReferences) {
    if (signedVoiceUrls && signedVoiceUrls.length !== references.length) throw new Error("ai_video_reference_voice_count_invalid");
    const media: Array<{ type: "reference_image" | "first_frame"; url: string; referenceVoice?: string }> = references.map((image, imageIndex) => {
      const originalImage = args.request.inspirationImages[imageIndex];
      const voiceUrl = signedVoiceUrls?.[imageIndex];
      if (originalImage.voiceMode === "provided" && (!originalImage.voiceSample || !voiceUrl)) throw new Error("ai_video_reference_voice_url_missing");
      if (voiceUrl && (originalImage.role !== "character" || originalImage.voiceMode !== "provided")) throw new Error("ai_video_reference_voice_assignment_invalid");
      return {
        type: "reference_image",
        url: signedImageUrls?.[imageIndex] || `data:${image.mimeType};base64,${image.data}`,
        ...(voiceUrl && model.id === "wan27" ? { referenceVoice: voiceUrl } : {}),
      };
    });
    const audioUrls = signedVoiceUrls?.filter((url): url is string => Boolean(url)) || [];
    if (audioUrls.length > 3) throw new Error("ai_video_reference_voice_count_invalid");
    if (model.id === "wan3") {
      if (args.request.inspirationImages.reduce((sum, image) => sum + (image.voiceMode === "provided" ? image.voiceSample?.durationSeconds || 0 : 0), 0) > 15) throw new AiMediaRequestValidationError("Wan 3.0 accepte au maximum 15 secondes de vocaux au total. Raccourcissez les vocaux ou choisissez Wan 2.7.");
    }
    if (firstFrame) {
      if (model.id !== "wan27") throw new Error("ai_video_reference_voice_first_frame_unsupported");
      if (continuityFrame && !signedContinuityUrl) throw new Error("ai_video_continuity_url_missing");
      // Wan 2.7 permits one first frame IN ADDITION TO its five original
      // references. Never spend a character/voice slot on a brand scene.
      // https://www.alibabacloud.com/help/en/model-studio/wan-video-to-video-api-reference
      media.push({ type: "first_frame", url: signedContinuityUrl || `data:${firstFrame.mimeType};base64,${firstFrame.data}` });
    }
    providerOptions = model.id === "heygen" ? { heygen: {
      resolution, mode: "reference_to_video", promptEnhancement: "disabled",
      referenceImages: media.map(({ url }) => ({ type: "url", url })),
      referenceAudio: audioUrls.map((url) => ({ type: "url", url })),
    } } : model.id === "wan3" ? { alibaba: { ratio: aspectRatio, promptExtend: false } }
      : { alibaba: { media, ratio: aspectRatio, promptExtend: false } };
  }
  if (model.provider === "spacexai") providerOptions = { xai: { resolution } };
  if (model.provider === "heygen" && !nativeSubjectReferences) providerOptions = { heygen: {
    resolution,
    mode: imageInputs.length ? "image_to_video" : "text_to_video",
    // Preserve the already-reviewed prompt, including exact dialogue.
    promptEnhancement: "disabled",
  } };
  // The reviewed Google route must not silently send references to another supplier.
  if (model.provider === "google") providerOptions = { ...providerOptions, gateway: { only: ["vertex"] } };
  return {
    model: model.modelId,
    prompt: !nativeSubjectReferences && imageInputs.length === 1 ? { image: imageInputs[0].data, text } : text,
    ...(nativeSubjectReferences && model.id === "wan3" ? { inputReferences: [...imageInputs, ...audioInputs] }
      : !nativeSubjectReferences && imageInputs.length > 1 ? { inputReferences: imageInputs } : {}),
    duration,
    // xAI/HeyGen accept explicit tiers. HeyGen's actual frame dimensions differ
    // from a mathematical 16:9 canvas, so do not infer width/height for its API.
    ...(providerOptions ? { providerOptions } : {}),
    ...(!providerOptions || model.provider === "google" || (nativeSubjectReferences && model.provider === "alibaba")
      ? { resolution: model.provider === "google" || nativeSubjectReferences
        ? (resolution === "1080p" ? "1920x1080" : "1280x720")
        : `${width}x${height}` as `${number}x${number}` } : {}),
    // HeyGen image-to-video follows its first frame; aspectRatio is ignored
    // with a provider warning, so do not send a contradictory shape.
    ...((model.id === "heygen" && nativeSubjectReferences) || (model.id !== "wan-flash" && !nativeSubjectReferences && !(model.id === "heygen" && imageInputs.length))
      ? { aspectRatio: aspectRatio as `${number}:${number}` } : {}),
    ...(model.id !== "minimax-h3" ? { generateAudio: getAiMediaVideoNativeAudio(model.id, args.request) } : {}),
    n: 1,
    // An uncertain timeout must never cause a second paid submission.
    maxRetries: 0,
  };
}

export function createGatewayAiVideoProvider(engine: AiMediaVideoEngine): AiVideoProvider {
  const model = getAiMediaVideoModel(engine);
  if (model.transport !== "gateway") throw new Error("ai_video_gateway_engine_invalid");
  const providerId = `vercel-ai-gateway:${model.provider}`;
  return {
    id: providerId,
    model: model.modelId,
    async generate(initialArgs): Promise<AiVideoProviderResult> {
      if (initialArgs.signal?.aborted) throw initialArgs.signal.reason ?? new Error("ai_media_generation_cancelled");
      if (initialArgs.request.videoEngine !== engine) throw new Error("ai_video_gateway_engine_mismatch");
      let args = initialArgs;
      if (model.provider === "google" && initialArgs.request.inspirationImages.length) {
        const { prepareGoogleAiVideoReferenceImages } = await import("./aiMediaIdentityReferences.ts");
        const inspirationImages = await prepareGoogleAiVideoReferenceImages(initialArgs.request.inspirationImages, initialArgs.signal);
        args = { ...initialArgs, request: { ...initialArgs.request, inspirationImages } };
      }
      const durations = getAiMediaVideoSegmentDurations(args.request.durationSeconds ?? 8, engine, args.request.videoResolution, args.request.sceneMode);
      const hasProvidedVoice = hasProvidedAiMediaCharacterVoice(args.request.inspirationImages);
      const inputModel = getAiMediaVideoModelForCharacterVoice(engine, hasProvidedVoice);
      const fastStudioFree = args.request.source === "studio" && args.request.creationMode === "free";
      const connectScenes = !fastStudioFree && durations.length > 1 && args.request.sceneMode !== "multi";
      const nativeSubjectReferences = model.id === "wan27" || hasProvidedVoice;
      const canAttachContinuityFrame = !nativeSubjectReferences || model.id === "wan27" &&
        (args.request.inspirationImages.length < model.maxReferenceImages ||
          usesAiMediaStudioNativeVideoVisuals(args.request) && Boolean(args.nativeStudioFirstFrame));
      const voicePlaceholders = nativeSubjectReferences ? args.request.inspirationImages.map((image, imageIndex) =>
        image.voiceMode === "provided" ? `https://provider-input.invalid/voice-${imageIndex + 1}.wav` : null) : undefined;
      // Compile both scene contracts before spending, including a placeholder for the later frame.
      const preflight = durations.map((_, index) => buildGatewayAiVideoRequest(args, index,
        connectScenes && canAttachContinuityFrame && index > 0 ? { data: "", mimeType: "image/jpeg" } : undefined,
        undefined, voicePlaceholders, nativeSubjectReferences ? "https://provider-input.invalid/continuity.jpg" : undefined));
      if (!String(process.env.AI_GATEWAY_API_KEY || process.env.VERCEL_OIDC_TOKEN || "").trim()) throw new Error("ai_gateway_credentials_missing");
      const startedAt = Date.now();
      if (args.deadlineAt !== undefined && (!Number.isSafeInteger(args.deadlineAt) || args.deadlineAt <= startedAt)) throw new Error("ai_video_gateway_timeout");
      // Studio supplies the remaining route budget after reserving composition
      // time. Legacy callers keep their existing 600s film cap. No film gets
      // an unbounded two-times-600s window.
      const overallBudgetMs = args.deadlineAt === undefined ? 600_000
        : Math.min(715_000, durations.length * 600_000, args.deadlineAt - startedAt);
      const controller = new AbortController();
      // These exact upstream models accept hosted image sources only (public catalogue).
      const temporaryImages = model.id === "minimax-h3" || model.id === "wan-flash" || nativeSubjectReferences
        ? createAiMediaVideoTemporaryImageStore({ accountId: args.accountId, signal: controller.signal }) : null;
      const cancel = () => controller.abort(args.signal?.reason ?? new Error("ai_media_generation_cancelled"));
      args.signal?.addEventListener("abort", cancel, { once: true });
      if (args.signal?.aborted) cancel();
      const timeout = setTimeout(() => controller.abort(new Error("ai_video_gateway_timeout")), overallBudgetMs);
      const clips: AiVideoProviderClip[] = [];
      let filmBillable = false;
      let estimatedCostMicroUsd = 0;
      let committedCostMicroUsd = 0;
      type ClipContext = {
        clipIndex: number; clipDurationSeconds: number; clipStartedAt: number;
        currentClipAssetObserved: boolean; phase: AiVideoProviderFailurePhase;
        activeClipController?: AbortController;
        observation?: AiVideoProviderObservation;
      };
      const inputContext: ClipContext = { clipIndex: 0, clipDurationSeconds: 0, clipStartedAt: startedAt,
        currentClipAssetObserved: false, phase: "input_storage" };
      const failureContext = (context: ClipContext = inputContext) => {
        const failedAt = Date.now();
        const filmDeadline = controller.signal.aborted && controller.signal.reason instanceof Error && controller.signal.reason.message === "ai_video_gateway_timeout";
        const clipDeadline = context.activeClipController?.signal.aborted === true && context.activeClipController.signal.reason instanceof Error && context.activeClipController.signal.reason.message === "ai_video_gateway_timeout";
        return {
          ...context.observation,
          phase: context.phase, clipIndex: context.clipIndex, clipDurationSeconds: context.clipDurationSeconds,
          elapsedMs: Math.max(0, failedAt - startedAt), clipElapsedMs: Math.max(0, failedAt - context.clipStartedAt),
          currentClipAssetObserved: context.currentClipAssetObserved, callerAborted: args.signal?.aborted === true,
          providerAborted: controller.signal.aborted || context.activeClipController?.signal.aborted === true,
          deadlineExceeded: filmDeadline || clipDeadline,
          ...(filmDeadline ? { deadlineKind: "film" as const } : clipDeadline ? { deadlineKind: "clip" as const } : {}),
        };
      };
      let observedFailure: ReturnType<typeof failureContext> | undefined;
      const clipFailures = new Map<number, ReturnType<typeof failureContext>>();
      try {
        if (connectScenes) await temporaryImages?.assertPrivateBucket();
        const originalVoiceUrls = nativeSubjectReferences
          ? await (await import("@/lib/aiMediaCharacterVoiceStorage")).getAiMediaCharacterVoiceSignedUrls({ accountId: args.accountId, images: args.request.inspirationImages, videoEngine: engine, signal: controller.signal })
          : undefined;
        const originalImageUrls = temporaryImages ? await temporaryImages.uploadImages(args.request.inspirationImages) : undefined;
        // A clip owns its diagnostic phase, timeout and reservation even when its peer runs concurrently.
        const generateClip = async (index: number) => {
          const context: ClipContext = { clipIndex: index + 1, clipDurationSeconds: durations[index], clipStartedAt: Date.now(),
            currentClipAssetObserved: false, phase: "continuity",
            observation: safeAiVideoProviderObservation({ applicationRequestId: args.request.requestId }) };
          let observedClipFailure: ReturnType<typeof failureContext> | undefined;
          try {
            controller.signal.throwIfAborted();
            const continuityFrame = connectScenes && canAttachContinuityFrame && index > 0
              ? await extractAiMediaVideoContinuityFrame({ ...clips[index - 1], signal: controller.signal }) : undefined;
            const firstFrame = continuityFrame || (engine === "wan27" && usesAiMediaStudioNativeVideoVisuals(args.request) ? args.nativeStudioFirstFrame : undefined);
            const continuityUrls = firstFrame && temporaryImages ? await temporaryImages.uploadImages([firstFrame]) : undefined;
            const imageUrls = nativeSubjectReferences ? originalImageUrls : continuityUrls || originalImageUrls;
            const input = firstFrame || imageUrls ? buildGatewayAiVideoRequest(args, index, continuityFrame, imageUrls, originalVoiceUrls, continuityUrls?.[0]) : preflight[index];
            controller.signal.throwIfAborted();
            const resolution = getAiMediaVideoResolution(engine, args.request.videoResolution);
            const rate = getAiMediaVideoSupplierRate(inputModel.id, resolution, { ...args.request, hasProvidedCharacterVoice: hasProvidedVoice });
            const referenceCount = nativeSubjectReferences
              ? args.request.inspirationImages.length + (firstFrame ? 1 : 0)
              : continuityFrame ? 1 : args.request.inspirationImages.length;
            const clipCost = Math.ceil(input.duration * rate * 1_000_000) + referenceCount * inputModel.supplierReferenceCostMicroUsd;
            context.phase = "cost_reservation";
            const reservation = await reserveAiGatewayAccountAttempt(args.accountId, {
              feature: "media.video", estimatedInputTokens: 0, reservedOutputTokens: 0, estimatedCostMicroUsd: clipCost,
            });
            let billable = false;
            let committed = false;
            const commit = async () => {
              if (committed) return;
              await commitAiGatewayAccountAttempt({
                reservation, feature: "media.video", model: model.modelId,
                usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 }, actualCostMicroUsd: clipCost,
              });
              committed = true;
              committedCostMicroUsd += clipCost;
            };
            const clipController = new AbortController();
            context.activeClipController = clipController;
            const clipSignal = AbortSignal.any([controller.signal, clipController.signal]);
            const clipTimeout = setTimeout(() => clipController.abort(new Error("ai_video_gateway_timeout")), 600_000);
            try {
              context.phase = "provider_submission";
              context.observation = safeAiVideoProviderObservation({ ...context.observation, resultReceived: false });
              const result = await generateVideo({
                ...input, abortSignal: clipSignal,
                download: async (options) => {
                  context.phase = "asset_download";
                  context.currentClipAssetObserved = true;
                  context.observation = safeAiVideoProviderObservation({ ...context.observation, resultReceived: true });
                  billable = true; filmBillable = true;
                  return downloadClip(options);
                },
              });
              context.observation = safeAiVideoProviderObservation({ ...context.observation,
                ...safeAiVideoProviderResultObservation(result, model.provider) });
              billable ||= result.videos.length > 0;
              filmBillable ||= billable;
              context.currentClipAssetObserved ||= billable;
              context.phase = "output_validation";
              if (result.videos.length !== 1) throw new Error("ai_video_gateway_output_count_invalid");
              const buffer = bufferFromUint8ArrayView(result.videos[0].uint8Array);
              if (!buffer.byteLength || buffer.byteLength > MAX_CLIP_BYTES || buffer.subarray(4, 8).toString("ascii") !== "ftyp") throw new Error("ai_video_gateway_mp4_invalid");
              context.phase = "cost_commit";
              await commit();
              context.phase = "output_validation";
              estimatedCostMicroUsd += clipCost;
              const clipWarnings = result.warnings.map((warning) => `gateway:${diagnostic(warning)}`).slice(0, 30);
              if (model.id === "heygen" && (!referenceCount || nativeSubjectReferences) && resolution === "1080p" &&
                (args.request.format === "square" || args.request.format === "portrait")) {
                clipWarnings.push(`video_provider_aspect_ratio_adapted:${args.request.format}:${input.aspectRatio}`);
              }
              if (continuityFrame) clipWarnings.push("video_last_frame_continuity");
              if (nativeSubjectReferences && connectScenes && index > 0 && !canAttachContinuityFrame) clipWarnings.push(model.id === "wan27"
                ? "video_continuity_original_subject_references_preserved_at_capacity" : "video_continuity_original_subject_references_preserved");
              // Completion order must never change the film's planned scene order.
              clips[index] = { buffer, mediaType: "video/mp4", durationSeconds: input.duration,
                requestId: context.observation?.providerTaskId || context.observation?.providerRequestId, observation: context.observation,
                model: model.modelId, warnings: clipWarnings };
            } catch (error) {
              context.observation = safeAiVideoProviderObservation({ ...context.observation, ...safeAiVideoProviderErrorMetadata(error) });
              observedClipFailure = failureContext(context);
              const uncertainSubmission = context.phase === "provider_submission" && isUncertainGatewaySubmission(error, clipSignal);
              if (uncertainSubmission) { billable = true; filmBillable = true; }
              // This affects supplier spend tracking only. Customer credits are
              // still finalized only when a real result has been delivered.
              if (billable) await commit().catch(() => undefined);
              else await rollbackAiGatewayAccountAttempt(reservation).catch(() => undefined);
              throw error;
            } finally {
              clearTimeout(clipTimeout);
            }
          } catch (error) {
            clipFailures.set(index, observedClipFailure || failureContext(context));
            throw error;
          }
        };
        // SDK 6 uses one SSE request per clip with maxRetries:0. Studio's independent
        // plans share the original identity references and run at most two at a time.
        // Settle every submitted peer before cost classification or temporary-file cleanup.
        if (fastStudioFree) {
          for (let start = 0; start < durations.length; start += 2) {
            const indexes = durations.slice(start, start + 2).map((_, offset) => start + offset);
            const settled = await Promise.allSettled(indexes.map(generateClip));
            const failures = settled.flatMap((outcome, offset) => outcome.status === "rejected"
              ? [{ index: indexes[offset], error: outcome.reason }] : []);
            // An uncertain peer forbids a fallback even when another peer was definitely rejected.
            const failure = failures.find(item => getAiVideoProviderRecoverableStatus(item.error) === 0) || failures[0];
            if (failure) {
              observedFailure = clipFailures.get(failure.index);
              throw failure.error;
            }
          }
        } else {
          for (let index = 0; index < durations.length; index += 1) {
            try { await generateClip(index); }
            catch (error) { observedFailure = clipFailures.get(index); throw error; }
          }
        }
        return { provider: providerId, model: model.modelId, estimatedCostMicroUsd, warnings: clips.flatMap(clip => clip.warnings), clips };
      } catch (error) {
        const failedContext = observedFailure || failureContext();
        const diagnostics = safeAiVideoProviderFailureDiagnostics({
          ...safeAiVideoProviderErrorMetadata(error), ...failedContext, clipCount: durations.length,
          completedClips: clips.filter(Boolean).length, committedCostMicroUsd,
          overallBudgetMs, clipBudgetMs: 600_000,
        });
        await recordAiGatewayAccountFailure({ accountId: args.accountId, feature: "media.video", model: model.modelId }).catch(() => undefined);
        if (filmBillable) throw new AiVideoProviderBillableFailure({
          provider: providerId, model: model.modelId, stage: `gateway_${failedContext.phase}`,
          details: diagnostic(error), cause: new Error(diagnostic(error)),
          diagnostics,
        });
        // Retain only safe retry evidence. SDK errors may contain prompts,
        // private reference URLs and credentials in their request bodies.
        throw Object.assign(new Error(diagnostic(error)), { statusCode: getAiVideoProviderRecoverableStatus(error), diagnostics });
      } finally {
        clearTimeout(timeout);
        args.signal?.removeEventListener("abort", cancel);
        await temporaryImages?.cleanup();
      }
    },
  };
}
