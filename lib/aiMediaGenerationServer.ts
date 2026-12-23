import { AI_MEDIA_DIRECT_VIDEO_PROMPT_VERSION, buildAiMediaDirectVideoPlan, getAiMediaDirectExactSpeech } from "./aiMediaDirectVideoPipeline.ts";
import { prepareAiMediaDirectAvatarDialogue } from "./aiMediaDirectAvatarDialogue.ts";
import "server-only";
import { isAiVideoProviderPending, type AiMediaPendingVideo } from "./aiMediaPendingVideo.ts";
import type { HeygenPreparedVideo } from "./aiVideoHeygenPreparation.ts";

import { createHash } from "node:crypto";
import sharp from "sharp";
import { getAiMediaImageModel, getAiMediaImageCompatibilityIssue } from "@/lib/aiMediaModelCatalog";

import { buildNormalizedAiGenerationProfile } from "@/lib/aiGenerationProfile";
import { buildAiMediaVideoDnaBrief } from "@/lib/aiMediaBusinessDna";
import { buildAiMediaGlobalConstraints } from "./aiMediaGlobalConstraints.ts";
import { loadAiMediaBrandKit } from "@/lib/aiMediaBrandKit";
import { loadAiMediaFreeDnaContext } from "@/lib/aiMediaFreeDnaContextServer";
import {
  renderAiMediaVideoOverlay,
} from "@/lib/aiMediaBrandRenderer";
import { buildAiMediaCreativePlan } from "@/lib/aiMediaCreativePlan";
import { chooseAiMediaCastingVariation } from "@/lib/aiMediaCastingVariation";
import { writeAiMediaHeadline } from "@/lib/aiMediaCopywriter";
import { buildAiMediaFreeBasePlan, prepareAiMediaFreeCreativePlan, writeAiMediaFreeNarration } from "@/lib/aiMediaFreeGenerationPlan";
import { AI_MEDIA_FREE_PROMPT_VERSION, AI_MEDIA_IMAGE_BRANDING_POLICY_VERSION, buildAiMediaFreeSceneFramePrompt, buildAiMediaFreeVideoBusinessDnaDirection, getAiMediaFreeBrandPolicy, getAiMediaFreeLogoPlacement, getAiMediaFreeImageSize, resolveAiMediaFreeDialogueSequence, resolveAiMediaFreeSpeechLanguage, splitAiMediaFreeNarrationByScene } from "@/lib/aiMediaFreeGenerationPrompt";
import { needsControlledAiMediaFreeFirstFrame, usesSeparateAiMediaFreeVoiceover } from "@/lib/aiMediaFreeVoiceoverPolicy";
import { splitAiMediaSpokenScript } from "./aiMediaSpokenScript.ts";
import { prepareAiMediaNarration } from "@/lib/aiMediaNarrationPreparation";
import type { PreparedAiMediaNarrationVoice } from "./aiMediaNarrationVoicePreflight.ts";
import {
  getExistingGeneratedAiMedia,
  saveGeneratedAiMedia,
} from "@/lib/aiGeneratedMediaRegistry";
import { getBoosterGenerationContext } from "@/lib/boosterGenerationContext";
import {
  AiMediaRequestValidationError,
  isEpidemicSoundtrackId,
  buildAiMediaTitle,
  AI_MEDIA_FORMAT_SPECS,
  type AiMediaGenerationRequest,
  type AiMediaLibraryPickerItem,
  type AiMediaSoundtrackResponse,
  type AiMediaVisualStyle,
  type AiMediaVideoEngine,
} from "@/lib/aiMediaGenerationContracts";
import {
  generateAiMediaImage,
  generateAiMediaImageWithGoogle,
  type AiMediaGatewayResult,
} from "@/lib/aiMediaGateway";
import {
  buildAiMediaImageProviderRequest,
  resolveAiMediaImageEditSize,
  resolveAiMediaNativeImageSize,
} from "@/lib/aiMediaImageProviderRequest";
import { assertAiMediaGatewayImageInputs } from "./aiMediaImageProviderGateway.ts";
import { isAiMediaContentPolicyRejection } from "./aiMediaGenerationPublicErrors.ts";
import { generateAiMediaImageWithTechnicalFallback } from "./aiMediaImageFallback.ts";
import { generateAiMediaVideoWithTechnicalFallback, readAiMediaVideoTechnicalFallbackEngine } from "./aiMediaVideoFallback.ts";
import { getAiMediaTechnicalFallbackStatus } from "./aiMediaTechnicalFallback.ts";
import {
  composeOriginalAiVideo,
} from "@/lib/aiMediaGeneratedVideo";
import { buildAiMediaVideoProviderContract } from "@/lib/aiMediaVideoProviderContract";
import {
  AiMediaIdentityReferenceValidationError,
  prepareAiMediaIdentityReferences,
} from "@/lib/aiMediaIdentityReferences";
import {
  createAiMediaFallbackVideo,
  createBrandMotionFrame,
  prepareReferenceTeamCompositionForAnimation,
  createReferenceIdentityMontage,
  createReferenceTeamFallbackVideo,
  createReferenceTeamMontage,
} from "@/lib/aiMediaReferenceTeam";
import { resolveAiMediaDialogueSequence } from "@/lib/aiMediaDialogue";
import {
  AI_MEDIA_PROMPT_VERSION,
  buildAiMediaPrompt,
  getAiMediaRenderDirection,
  getAiMediaPromptOutputSpec,
} from "@/lib/aiMediaGenerationPrompt";
import { loadAiMediaSoundtrack } from "@/lib/aiMediaGenerationSoundtracks";
import {
  normalizeGeneratedAiImage,
  type NormalizedAiMedia,
} from "@/lib/aiMediaNormalizer";
import {
  redactAiMediaSensitiveText,
  safeAiMediaErrorDetails,
  safeAiVideoProviderObservation,
} from "@/lib/aiMediaSensitiveText";
import {
  cleanAiMediaProfilePhone,
  isAiMediaProfilePhoneDisplayRequested,
} from "@/lib/aiMediaVisibleContact";
import { generateOriginalAiVideoClips, preflightKlingAiVideoAccess } from "@/lib/aiVideoProvider";
import { generateInrAgentVideoWithFallback } from "./inrAgentVideoFallback.ts";
import { inrAgentVisualPlan, projectInrAgentVisualRequest, type InrAgentVisualContext } from "./inrAgentVisualBrief.ts";
import { classifyVeoFailure } from "@/lib/aiVideoReliability";
import {
  type AiVideoProviderGenerationArgs,
  type AiVideoProviderResult,
} from "@/lib/aiVideoProviderTypes";
import type { DashboardEdition } from "@/lib/dashboardEdition";
import {
  getAiMediaVideoMaxDuration,
  type AiMediaVideoDurationLimit,
} from "@/lib/aiMediaGenerationQuotaPolicy";
import { resolveAiMediaImageLogoRequest } from "./aiMediaImageLogoPolicy.ts";
import { quoteAiMediaRequest } from "@/lib/aiMediaCreditQuoteServer";
import { getAiMediaVideoSegmentDurations } from "@/lib/aiMediaVideoTimeline";
import { preflightAiMediaVideoTemporaryImages } from "@/lib/aiMediaVideoTemporaryImages";
import { hasProvidedAiMediaCharacterVoice, isAiMediaCharacterVoiceEngine } from "./aiMediaCharacterVoices.ts";
import { buildAiMediaCharacterAiVoiceDirection } from "./aiMediaCharacterAiVoice.ts";

type SupabaseLike = Parameters<
  typeof getBoosterGenerationContext
>[0]["supabase"];

export type AiMediaGenerationServerResult = {
  item: AiMediaLibraryPickerItem;
  soundtrack: AiMediaSoundtrackResponse | null;
  model: string;
  videoEngineResult:
    | AiMediaVideoEngine
    | "omni_veo_fallback"
    | "veo_omni_fallback"
    | "local_fallback"
    | null;
  promptVersion: string;
  promptSha256: string;
  castingVariantKey: string | null;
  pipelineTimingsMs: Record<string, number>;
};

const DEFAULT_NARRATION_AFTER_VIDEO_GRACE_MS = 6_000;

function positiveInt(value: unknown, fallback: number, maximum: number) {
  const parsed = Number.parseInt(String(value ?? ""), 10);
  return Number.isFinite(parsed) && parsed > 0
    ? Math.min(maximum, parsed)
    : fallback;
}

function roundedDurationMs(startedAt: number) {
  return Math.max(0, Math.round(performance.now() - startedAt));
}

async function getRecentAiMediaSoundtrackIds(args: {
  supabase: SupabaseLike;
  accountId: string;
  limit?: number;
}) {
  try {
    const { data, error } = await args.supabase
      .from("ai_media_generation_jobs")
      .select("metadata")
      .eq("account_id", args.accountId)
      .eq("media_kind", "video")
      .eq("status", "completed")
      .order("completed_at", { ascending: false, nullsFirst: false })
      .limit(24);
    if (error || !Array.isArray(data)) return [];

    const recentIds: string[] = [];
    for (const row of data) {
      const metadata =
        row?.metadata && typeof row.metadata === "object"
          ? (row.metadata as Record<string, unknown>)
          : null;
      const soundtrackId = String(metadata?.soundtrack_id || "").trim();
      if (!soundtrackId || recentIds.includes(soundtrackId)) continue;
      recentIds.push(soundtrackId);
      if (recentIds.length >= (args.limit ?? 8)) break;
    }
    return recentIds;
  } catch {
    // La rotation enrichit la variété, mais ne doit jamais bloquer une vidéo
    // si la lecture de l'historique est momentanément indisponible.
    return [];
  }
}

async function getRecentAiMediaCastingKeys(args: {
  supabase: SupabaseLike;
  accountId: string;
}) {
  try {
    const { data, error } = await args.supabase
      .from("ai_media_generation_jobs")
      .select("metadata")
      .eq("account_id", args.accountId)
      .eq("media_kind", "image")
      .eq("status", "completed")
      .order("completed_at", { ascending: false, nullsFirst: false })
      .limit(32);
    if (error || !Array.isArray(data)) return [];
    return data
      .map((row) => {
        const metadata =
          row?.metadata && typeof row.metadata === "object"
            ? (row.metadata as Record<string, unknown>)
            : null;
        return String(metadata?.casting_variant_key || "").trim();
      })
      .filter(Boolean)
      .slice(0, 16);
  } catch {
    // Image generation must remain possible when history is unavailable.
    return [];
  }
}

async function waitForOptionalTaskWithinGrace<T>(args: {
  task: Promise<T>;
  graceMs: number;
  signal?: AbortSignal;
}): Promise<T | null> {
  args.signal?.throwIfAborted();
  return new Promise<T | null>((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      clearTimeout(timer);
      args.signal?.removeEventListener("abort", onAbort);
    };
    const finish = (value: T | null) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    };
    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };
    const onAbort = () => {
      try {
        args.signal?.throwIfAborted();
      } catch (error) {
        fail(error);
      }
    };
    const timer = setTimeout(() => finish(null), args.graceMs);
    args.signal?.addEventListener("abort", onAbort, { once: true });
    if (args.signal?.aborted) onAbort();
    args.task.then(finish, fail);
  });
}

function promptSha256(prompt: string) {
  return createHash("sha256").update(prompt).digest("hex");
}

function cleanProviderMetadata(gateway: AiMediaGatewayResult) {
  const hasIdentityReferences = gateway.identityReferenceImagesCount > 0;
  const hasGenericReferences = gateway.genericReferenceImagesCount > 0;
  return {
    provider: gateway.provider,
    model: gateway.model,
    engine: gateway.engine || null,
    upstream_provider: gateway.upstreamProvider || null,
    provider_media_type: gateway.mediaType,
    reference_images_count: gateway.referenceImagesCount,
    identity_reference_images_count: gateway.identityReferenceImagesCount,
    generic_reference_images_count: gateway.genericReferenceImagesCount,
    official_logo_included: gateway.officialLogoIncluded,
    reference_policy: hasIdentityReferences
      ? gateway.officialLogoIncluded
        ? "authorized_identity_and_official_logo"
        : "authorized_identity_only"
      : hasGenericReferences
      ? gateway.officialLogoIncluded
        ? "generic_inspiration_and_official_logo"
        : "generic_inspiration_only"
      : gateway.officialLogoIncluded
      ? "official_logo_only"
      : "none",
    warnings: gateway.warnings,
    usage: gateway.usage,
  };
}

const FREE_STYLE_PALETTES: Record<
  AiMediaVisualStyle,
  [string, string, string]
> = {
  brand: ["#2563eb", "#7c3aed", "#ec4899"],
  clean: ["#e2e8f0", "#94a3b8", "#0f172a"],
  premium: ["#111827", "#b8904f", "#f8fafc"],
  warm: ["#c56a3a", "#e8b36a", "#6b3d2e"],
  dynamic: ["#0ea5e9", "#7c3aed", "#f43f5e"],
  expert: ["#0f3b5d", "#3b82a0", "#dbeafe"],
  local: ["#4f6f52", "#c58b57", "#f3ead8"],
  colorful: ["#f97316", "#ec4899", "#2563eb"],
};

/**
 * Génère et normalise un média, puis l'inscrit comme brouillon temporaire et
 * invisible. `accountId` ne doit provenir que du scope serveur multicompte.
 */
export async function generateAndSaveAiMedia(args: {
  supabase: SupabaseLike;
  accountId: string;
  authUserId: string;
  jobId: string;
  edition?: DashboardEdition;
  request: AiMediaGenerationRequest;
  /** Owned reference bytes preloaded before the API reserves credits. */
  preparedNarrationVoice?: PreparedAiMediaNarrationVoice | null;
  /** Autorisation résolue avant réservation, contrôlée une seconde fois ici. */
  videoMaxDurationSeconds?: AiMediaVideoDurationLimit;
  /** Internal Agent contract; Studio's existing composition policy is unchanged. */
  preserveOutputComposition?: boolean;
  /** Trusted Agent orchestration only; never accepted from the Studio request. */
  agentVideoFallback?: boolean;
  /** Server-only selection, separate from the frozen editorial/credit request. */
  agentVisualContext?: InrAgentVisualContext;
  /** Legacy internal option retained for callers; native images never receive a local logo layer. */
  agentImageLogoFallback?: boolean;
  signal?: AbortSignal;
  /** Trusted route deadline; never read from the user generation request. */
  deadlineAt?: number;
  /** Locks cancellation before the first potentially billable provider phase. */
  onBillableWorkStarted?: () => void | Promise<void>;
  /** Durable recovery stores generated assets and explicitly requested caption copy, never the brief. */
  onCompositionReady?: (checkpoint: {
    input: Omit<Parameters<typeof composeOriginalAiVideo>[0], "signal">;
    metadata: Record<string, unknown>;
    pendingProvider?: AiMediaPendingVideo;
    providerPreparation?: HeygenPreparedVideo;
    providerReceiptOnly?: boolean;
  }) => Promise<void>;
}): Promise<AiMediaGenerationServerResult> {
  const pipelineStartedAt = performance.now();
  const pipelineTimingsMs: Record<string, number> = {};
  let billableWorkStartTask: Promise<void> | null = null;
  const beginBillableWork = () => {
    args.signal?.throwIfAborted();
    billableWorkStartTask ??= Promise.resolve().then(async () => {
      args.signal?.throwIfAborted();
      await args.onBillableWorkStarted?.();
      args.signal?.throwIfAborted();
    });
    return billableWorkStartTask;
  };
  const paidStages = new Set([
    "free_creative_plan", "headline", "image_provider", "image_provider_fallback", "image_provider_google_fallback",
    "native_voiceover_copy", "video_generation",
  ]);
  const measure = async <T>(stage: string, action: () => Promise<T>) => {
    const startedAt = performance.now();
    try {
      if (paidStages.has(stage) || stage.startsWith("narration_copy") || stage.startsWith("narration_audio")) {
        await beginBillableWork();
      }
      return await action();
    } catch (error) {
      if (args.agentVideoFallback && error instanceof Error && (stage === "headline" || stage === "narration_pipeline")) {
        Object.assign(error, { agentVideoPreflight: true });
      }
      throw error;
    } finally {
      pipelineTimingsMs[stage] = roundedDurationMs(startedAt);
    }
  };

  args.signal?.throwIfAborted();
  const nativeStudioVisualComposition = args.request.kind === "video" && args.request.source === "studio";
  const nativeHeygenVisualComposition = nativeStudioVisualComposition &&
    args.request.videoEngine === "heygen-avatar" &&
    (args.request.heygenVideoMode === "cinematic" ||
      (await import("./aiMediaHeygenRoute.ts")).usesHeygenAvatarRoute(args.request));
  let preparedNarrationVoice = args.request.narrationVoiceMode === "provided" ? args.preparedNarrationVoice ?? null : null;
  if (args.request.narrationVoiceMode === "provided") {
    if (preparedNarrationVoice && (preparedNarrationVoice.accountId !== args.accountId || preparedNarrationVoice.path !== args.request.narrationVoiceSample?.path)) {
      throw new AiMediaRequestValidationError("Le vocal choisi ne correspond plus au compte actuel. Choisissez-le de nouveau.");
    }
    if (!preparedNarrationVoice) {
      const { preflightAiMediaNarrationVoice } = await import("./aiMediaNarrationVoicePreflight.ts");
      preparedNarrationVoice = await preflightAiMediaNarrationVoice({ accountId: args.accountId, sample: args.request.narrationVoiceSample, consent: args.request.narrationVoiceConsent, signal: args.signal });
    }
  }
  if (args.request.kind === "video") {
    const authorizedDuration =
      args.videoMaxDurationSeconds ??
      getAiMediaVideoMaxDuration(args.edition ?? "standard");
    if ((args.request.durationSeconds || 16) > authorizedDuration) {
      throw new AiMediaRequestValidationError(
        `Cette génération vidéo dépasse la durée autorisée de ${authorizedDuration} secondes.`
      );
    }
  }
  const [existing, generationContext] = await Promise.all([
    measure("draft_lookup", () =>
      getExistingGeneratedAiMedia({
        accountId: args.accountId,
        jobId: args.jobId,
      })
    ),
    measure("business_context", () =>
      getBoosterGenerationContext({
        supabase: args.supabase,
        userId: args.accountId,
        edition: args.edition,
        // Account rules apply even with ADN disabled. A missed cache
        // invalidation must not keep yesterday's media prohibitions for 24 h.
        freshProfessional: true,
      })
    ),
  ]);
  if (existing) {
    pipelineTimingsMs.total = roundedDurationMs(pipelineStartedAt);
    return {
      item: existing,
      soundtrack: null,
      model: "replayed",
      videoEngineResult: null,
      promptVersion: args.request.creationMode === "free" ? AI_MEDIA_FREE_PROMPT_VERSION : AI_MEDIA_PROMPT_VERSION,
      promptSha256: "",
      castingVariantKey: null,
      pipelineTimingsMs: { ...pipelineTimingsMs },
    };
  }

  const recentSoundtrackIdsTask =
    args.request.kind === "video" && args.request.withMusic && !args.request.soundtrackId
      ? measure("soundtrack_history", () =>
          getRecentAiMediaSoundtrackIds({
            supabase: args.supabase,
            accountId: args.accountId,
            limit: 8,
          }),
        )
      : Promise.resolve([] as string[]);

  let preparedIdentityReferences: Awaited<
    ReturnType<typeof prepareAiMediaIdentityReferences>
  >;
  try {
    preparedIdentityReferences = await measure(
      "identity_reference_normalization",
      () => args.request.kind === "video" && args.request.videoEngine === "heygen-avatar" && args.request.heygenVideoMode === "cinematic"
        ? prepareAiMediaIdentityReferences(args.request.inspirationImages, { format: "png", signal: args.signal })
        : prepareAiMediaIdentityReferences(args.request.inspirationImages)
    );
  } catch (error) {
    if (error instanceof AiMediaIdentityReferenceValidationError) {
      throw new AiMediaRequestValidationError(error.message);
    }
    throw error;
  }
  // À partir d'ici, seules les références décodées, validées, réorientées et
  // réencodées sans métadonnées peuvent atteindre un fournisseur, image ou
  // vidéo. Les octets bruts reçus par la route ne quittent jamais ce point.
  const agentVisual = args.agentVisualContext;
  const providerRequest: AiMediaGenerationRequest = {
    ...(agentVisual ? projectInrAgentVisualRequest(args.request, agentVisual) : args.request),
    inspirationImages: preparedIdentityReferences.providerImages,
  };
  if (providerRequest.kind === "image" &&
    (providerRequest.imageEngine === "flux" || providerRequest.imageEngine === "grok" || providerRequest.imageEngine === "recraft")) {
    // Refuser les incompatibilités avant toute préparation créative payante.
    // The separate trusted account logo is checked after loading below,
    // before starting any paid creative preparation.
    assertAiMediaGatewayImageInputs({
      engine: providerRequest.imageEngine,
      operation: providerRequest.operation,
      referenceImagesCount: preparedIdentityReferences.buffers.length,
      format: providerRequest.format,
    });
    if (!String(process.env.AI_GATEWAY_API_KEY || process.env.VERCEL_OIDC_TOKEN || "").trim()) {
      throw new Error("ai_gateway_credentials_missing");
    }
  }
  if (providerRequest.kind === "video") {
    await measure("video_transport_preflight", async () => {
      if (providerRequest.videoEngine === "kling" || providerRequest.videoEngine === "kling-flash") await preflightKlingAiVideoAccess({ accountId: args.accountId, request: providerRequest, signal: args.signal });
      await preflightAiMediaVideoTemporaryImages({ accountId: args.accountId, request: providerRequest, signal: args.signal });
    });
    if (providerRequest.inspirationImages.some((image) => image.voiceMode === "provided")) {
      const { preflightAiMediaCharacterVoices } = await import("@/lib/aiMediaCharacterVoiceStorage");
      await measure("character_voice_preflight", () => preflightAiMediaCharacterVoices({ accountId: args.accountId, images: providerRequest.inspirationImages, videoEngine: providerRequest.videoEngine, signal: args.signal }));
    }
  }
  const isFreeCreation = providerRequest.creationMode === "free";
  const isDirectVideo = isFreeCreation && providerRequest.kind === "video";
  const activePromptVersion = agentVisual ? "agent-v29-visual-only" : isDirectVideo ? AI_MEDIA_DIRECT_VIDEO_PROMPT_VERSION : isFreeCreation ? AI_MEDIA_FREE_PROMPT_VERSION : AI_MEDIA_PROMPT_VERSION;
  const castingEligible = chooseAiMediaCastingVariation({
    request: providerRequest,
  });
  const castingHistoryTask = castingEligible
    ? measure("casting_history", () =>
        getRecentAiMediaCastingKeys({
          supabase: args.supabase,
          accountId: args.accountId,
        })
      )
    : Promise.resolve([] as string[]);
  const preparedReferenceRoles = providerRequest.inspirationImages.map(
    ({ role, usage, characterIndex }) => ({ role, usage, characterIndex })
  );
  const preparedCharacterBuffers = preparedIdentityReferences.buffers.filter(
    (_, index) =>
      (providerRequest.inspirationImages[index]?.role === "character" &&
        providerRequest.inspirationImages[index]?.usage === "required") ||
      (!providerRequest.inspirationImages[index]?.role &&
        providerRequest.identityMode !== "auto")
  );

  const profile = buildNormalizedAiGenerationProfile({
    profile: generationContext.profile,
    business: generationContext.business,
    ...(preparedNarrationVoice?.language ? { preferences: { ai_language: preparedNarrationVoice.language } } : {}),
    idea: providerRequest.idea,
    theme: providerRequest.idea,
    style: "",
    media: {
      type: providerRequest.kind === "video" ? "video" : "images",
      count: 1,
      hasVisualContext: false,
      hasAudioTranscript: false,
      context: "",
    },
  });
  const globalMediaConstraints = buildAiMediaGlobalConstraints(profile);
  const logoBrief = providerRequest.operation === "modify" ? providerRequest.aiInstruction
    : isFreeCreation ? providerRequest.freePrompt || "" : `${providerRequest.idea}\n${providerRequest.aiInstruction}`;
  const freeBrandPolicy = isFreeCreation
    ? getAiMediaFreeBrandPolicy(logoBrief, profile.business.companyName, providerRequest.useBusinessDna,
        { hasImageReference: providerRequest.kind === "image" && providerRequest.inspirationImages.length > 0 })
    : null;
  const guidedBrandPolicy = !isFreeCreation ? getAiMediaFreeBrandPolicy(logoBrief, profile.business.companyName, true,
    { hasImageReference: providerRequest.kind === "image" && providerRequest.inspirationImages.length > 0 }) : null;
  const profileLogoRequested = providerRequest.kind === "image"
    ? resolveAiMediaImageLogoRequest(providerRequest, profile.business.companyName)
    : isFreeCreation ? Boolean(freeBrandPolicy?.useLogo) : providerRequest.logoMode !== "none" && Boolean(guidedBrandPolicy?.useLogo);
  const requireProfileLogo = profileLogoRequested && /\blogo\b/i.test(logoBrief);
  const brandKitTask = measure("brand_kit", () => loadAiMediaBrandKit({
    accountId: args.accountId, profile: generationContext.profile, requireFreshLogo: requireProfileLogo || (providerRequest.kind === "image" && profileLogoRequested),
  }));
  const useFreeDna = isFreeCreation && providerRequest.useBusinessDna === true && providerRequest.operation !== "modify";
  const businessDnaContextTask = useFreeDna
    ? measure("free_business_dna", () => loadAiMediaFreeDnaContext({
        supabase: args.supabase, accountId: args.accountId, profile,
        publicProfile: generationContext.profile, business: generationContext.business,
        prompt: providerRequest.freePrompt || "",
      }))
    : Promise.resolve(undefined);
  const profilePhoneDisplayRequested =
    !isFreeCreation &&
    providerRequest.operation !== "modify" &&
    providerRequest.kind === "image" &&
    isAiMediaProfilePhoneDisplayRequested(providerRequest.aiInstruction);
  const profilePhone = profilePhoneDisplayRequested
    ? cleanAiMediaProfilePhone(profile.business.phone)
    : "";
  const initialCreativePlan = isDirectVideo ? buildAiMediaDirectVideoPlan(providerRequest) : isFreeCreation ? buildAiMediaFreeBasePlan(providerRequest) : buildAiMediaCreativePlan({
    request: providerRequest,
    profile,
    recentPublications: generationContext.recentPublications,
  });
  // Resolve the real account asset before starting any billable plan/provider.
  // An explicit saved-logo request must never degrade into a model invention.
  const [brandKit, businessDnaContext] = await Promise.all([brandKitTask, businessDnaContextTask]);
  if (requireProfileLogo && !brandKit.logo) {
    throw new AiMediaRequestValidationError("Le logo enregistré dans votre Profil est absent ou illisible. Ajoutez-le à nouveau dans votre Profil, puis relancez la création. Aucun logo de remplacement ne sera inventé.");
  }
  const officialLogo = profileLogoRequested ? brandKit.logo : null;
  if (providerRequest.kind === "image") {
    const imageModel = getAiMediaImageModel(providerRequest.imageEngine || "openai");
    const userReferenceCount = preparedIdentityReferences.buffers.length;
    const referenceCount = userReferenceCount + (officialLogo ? 1 : 0);
    const imageIssue = getAiMediaImageCompatibilityIssue({ engine: imageModel.id, operation: providerRequest.operation,
      inspirationImagesCount: userReferenceCount, officialLogoIncluded: Boolean(officialLogo) });
    if (imageIssue === "logo") throw new AiMediaRequestValidationError(
      imageModel.label + " ne peut pas intégrer le fichier de votre logo. Choisissez un moteur acceptant les images de référence. Aucun logo ne sera ajouté par l’application.");
    if (imageIssue) throw new AiMediaRequestValidationError(
      imageModel.label + " accepte au maximum " + imageModel.maxProviderReferenceImages +
      " fichiers en entrée, logo officiel compris. Choisissez un moteur compatible ; vos références et votre logo sont conservés.");
    if (providerRequest.imageEngine === "flux" || providerRequest.imageEngine === "grok" || providerRequest.imageEngine === "recraft") {
      assertAiMediaGatewayImageInputs({ engine: providerRequest.imageEngine, operation: providerRequest.operation,
        referenceImagesCount: referenceCount, format: providerRequest.format });
    }
  }
  const creativePlanTask =
    isDirectVideo ? measure("direct_video_inputs",()=>prepareAiMediaDirectAvatarDialogue({accountId:args.accountId,request:providerRequest,profile,businessDnaContext,globalMediaConstraints,signal:args.signal,onBillableWorkStarted:beginBillableWork})) :
    isFreeCreation
      ? measure("free_creative_plan", async () => {
          if (!useFreeDna) return prepareAiMediaFreeCreativePlan({ accountId: args.accountId, request: providerRequest, profile, signal: args.signal });
          return prepareAiMediaFreeCreativePlan({ accountId: args.accountId, request: providerRequest, profile, businessDnaContext,
            brandColors: brandKit.hasOfficialPalette ? brandKit.colors : [], signal: args.signal });
        })
      : providerRequest.withText || (providerRequest.kind === "video" && providerRequest.teamVideoSpeechMode === "characters")
      ? measure("headline", () =>
          writeAiMediaHeadline({
            accountId: args.accountId,
            request: providerRequest,
            profile,
            plan: initialCreativePlan,
            recentPublications: generationContext.recentPublications,
          })
        )
      : Promise.resolve(initialCreativePlan);
  const creativePlan = await creativePlanTask;
  const visualPlan = agentVisual ? inrAgentVisualPlan(creativePlan) : creativePlan;
  args.signal?.throwIfAborted();
  const freeLogoPlacement = getAiMediaFreeLogoPlacement(logoBrief);
  const effectiveLogoMode = officialLogo && providerRequest.kind === "image" ? "visible"
    : officialLogo && providerRequest.logoMode === "none" ? "discreet" : providerRequest.logoMode;
  // Studio providers compose requested visuals in their scene. Historical
  // Agent/Booster jobs retain their existing deterministic finishing policy.
  const localDnaLogo = !nativeStudioVisualComposition && useFreeDna && providerRequest.kind === "video" && Boolean(officialLogo);
  const promptBrandColors = freeBrandPolicy?.useBrandColors && (!useFreeDna || brandKit.hasOfficialPalette) ? brandKit.colors : [];
  const effectiveColors: [string, string, string] = isFreeCreation ? (promptBrandColors.length ? brandKit.colors : ["#000000", "#FFFFFF", "#808080"]) : providerRequest.useBrandColors
    ? brandKit.colors
    : FREE_STYLE_PALETTES[providerRequest.visualStyle];
  const castingVariation = castingEligible
    ? chooseAiMediaCastingVariation({
        request: providerRequest,
        recentVariantKeys: await castingHistoryTask,
      })
    : null;
  const compiledPrompt = isDirectVideo ? providerRequest.freePrompt || "" : buildAiMediaPrompt({
    request: providerRequest,
    profile,
    recentPublications: generationContext.recentPublications,
    brandColors: isFreeCreation ? promptBrandColors : providerRequest.useBrandColors ? brandKit.colors : [],
    hasLogo: Boolean(officialLogo) && !localDnaLogo,
    businessDnaContext,
    logoComposedLocally: localDnaLogo,
    deferVisibleElementsToComposer: false,
    copy: visualPlan,
    castingDirection: castingVariation?.direction,
  });
  const prompt = isDirectVideo ? compiledPrompt
    : `${compiledPrompt}${profileLogoRequested && !officialLogo ? "\n\nAucun fichier de logo officiel n’est disponible : ne pas en inventer ni en dessiner un. Conserver les autres éléments demandés." : ""}`;
  const promptHash = promptSha256(prompt);
  const format = AI_MEDIA_FORMAT_SPECS[providerRequest.format];
  const imageGenerationSize = isFreeCreation ? getAiMediaFreeImageSize(providerRequest.format) : format.generationSize;
  // Modifier conserve le ratio de la source jusque dans l'appel fournisseur.
  // La normalisation finale ramène ensuite le rendu aux dimensions exactes.
  const modificationCanvas =
    providerRequest.operation === "modify"
      ? {
          width: providerRequest.modificationSourceWidth || format.width,
          height: providerRequest.modificationSourceHeight || format.height,
        }
      : null;
  const localFallbackFrameTasks = new Map<string, Promise<Buffer>>();
  const getLocalFallbackFrame = (
    includeLogo = providerRequest.kind === "image"
  ) => {
    if (globalMediaConstraints) {
      throw new AiMediaRequestValidationError("Le rendu de secours ne peut pas appliquer vos consignes et interdictions. Aucune vidéo de remplacement n’a été créée.");
    }
    const cacheKey = includeLogo ? "with-logo" : "without-logo";
    const cached = localFallbackFrameTasks.get(cacheKey);
    if (cached) return cached;
    const task = (async () => {
      const referenceArgs = {
        references:
          providerRequest.inputMode === "essential"
            ? preparedCharacterBuffers
            : preparedIdentityReferences.buffers,
        width: format.width,
        height: format.height,
        brandColors: effectiveColors,
        officialLogo:
          includeLogo ? officialLogo : null,
      };
      if (referenceArgs.references.length) {
        try {
          return providerRequest.identityMode === "reference_team"
            ? await createReferenceTeamMontage(referenceArgs)
            : await createReferenceIdentityMontage(referenceArgs);
        } catch {
          // Un logo historique non décodable ne doit pas empêcher le secours
          // exact-photo. Les références, déjà assainies, restent prioritaires.
          const withoutLogo = { ...referenceArgs, officialLogo: null };
          return providerRequest.identityMode === "reference_team"
            ? await createReferenceTeamMontage(withoutLogo)
            : await createReferenceIdentityMontage(withoutLogo);
        }
      }
      return await createBrandMotionFrame({
        width: format.width,
        height: format.height,
        brandColors: effectiveColors,
        officialLogo:
          includeLogo ? officialLogo : null,
        companyName: creativePlan.companyName,
        headline:
          providerRequest.withText
            ? creativePlan.headline
            : "",
      });
    })();
    localFallbackFrameTasks.set(cacheKey, task);
    return task;
  };
  const referenceTeamPrecompositionPrompt =
    !isFreeCreation && providerRequest.identityMode === "reference_team"
      ? `${buildAiMediaPrompt({
          request: {
            ...providerRequest,
            kind: "image",
            withText: false,
            textKeywords: [],
            withMusic: false,
            withNarration: false,
            narrationVoice: null,
            narrationVoiceVariant: null,
            videoEngine: null,
            durationSeconds: null,
            logoMode: "none",
          },
          profile,
          recentPublications: generationContext.recentPublications,
          brandColors: providerRequest.useBrandColors ? brandKit.colors : [],
          hasLogo: false,
        })}\n\nIMAGE MAÎTRE ÉPHÉMÈRE POUR ANIMATION : réunir dans une seule scène continue, plein cadre et cinématographique toutes les personnes distinctes détectées dans les ${
          preparedCharacterBuffers.length
        } médias Personnage obligatoires — jamais un collage, un écran partagé, des cartes portrait ni un diaporama. Un même média peut contenir une ou plusieurs personnes : ne jamais déduire le nombre de personnes du nombre de fichiers. Détecter chaque personne présente, dédupliquer une même identité si elle apparaît dans plusieurs fichiers, puis conserver toutes les personnes distinctes dans la scène. Chacune apparaît exactement une fois, reste distincte et reconnaissable ; aucune fusion, permutation, duplication, omission ni substitution générique. Garder tous les visages clairement visibles ainsi que suffisamment de corps et d’espace autour de chaque personne pour permettre regards, expressions, gestes, pas, interactions et mouvements de caméra naturels.${
          providerRequest.teamVideoSpeechMode === "characters"
            ? " Les disposer dans une interaction conversationnelle crédible, avec les bouches bien visibles pour permettre une future synchronisation labiale naturelle."
            : " Préserver des expressions naturelles sans posture de parole imposée."
        } Style final obligatoire : ${getAiMediaRenderDirection(
          providerRequest
        )}. Aucun texte ni logo.`
      : "";
  const essentialScenePrecompositionPrompt =
    !isDirectVideo && isFreeCreation && providerRequest.kind === "video" && (providerRequest.inspirationImages.length || (officialLogo && !localDnaLogo) || needsControlledAiMediaFreeFirstFrame(providerRequest))
      ? buildAiMediaFreeSceneFramePrompt({ request: providerRequest, profile, brandColors: useFreeDna ? promptBrandColors : effectiveColors, hasLogo: Boolean(officialLogo) && !localDnaLogo, businessDnaContext, logoComposedLocally: localDnaLogo }, creativePlan.scenes[0])
      : !isDirectVideo && providerRequest.inputMode === "essential" &&
    providerRequest.kind === "video" &&
    providerRequest.inspirationImages.length
      ? `${buildAiMediaPrompt({
          request: {
            ...providerRequest,
            kind: "image",
            withText: false,
            textKeywords: [],
            withMusic: false,
            withNarration: false,
            narrationVoice: null,
            narrationVoiceVariant: null,
            videoEngine: null,
            durationSeconds: null,
            logoMode: "none",
          },
          profile,
          recentPublications: generationContext.recentPublications,
          brandColors: providerRequest.useBrandColors ? brandKit.colors : [],
          hasLogo: false,
        })}\n\nIMAGE MAÎTRE ÉPHÉMÈRE POUR UNE NOUVELLE SCÈNE VIDÉO : composer une image plein cadre entièrement nouvelle qui réunisse toutes les personnes distinctes détectées dans chaque média Personnage obligatoire et intègre le décor et le produit selon leur rôle explicite. Un même média peut contenir une ou plusieurs personnes : détecter chacune d’elles, dédupliquer les identités présentes dans plusieurs fichiers et ne jamais assimiler un fichier à une seule personne. Toutes les personnes distinctes doivent rester reconnaissables, être intégrées à l’action et ne jamais être omises, fusionnées, dupliquées ni remplacées. Les fichiers fournis ne sont jamais la première image à déplacer, un collage, un écran partagé, une carte portrait ou un diaporama. Prévoir une action, des postures, de l’espace autour des corps et une profondeur de scène permettant de vrais mouvements, gestes et déplacements de caméra.${
          providerRequest.teamVideoSpeechMode === "characters"
            ? " Les personnages doivent former une interaction crédible et avoir la bouche clairement visible pour permettre une synchronisation labiale naturelle."
            : " Les personnages restent naturellement expressifs sans posture de parole imposée."
        } Style final obligatoire : ${getAiMediaRenderDirection(
          providerRequest
        )}. Aucun texte ni logo.`
      : "";

  let normalized: NormalizedAiMedia;
  let soundtrack: Awaited<ReturnType<typeof loadAiMediaSoundtrack>> | null =
    null;
  let model = "";
  let providerMetadata: Record<string, unknown>;
  let videoEngineResult: AiMediaGenerationServerResult["videoEngineResult"] =
    null;
  let localFallbackUsed = false;
  let teamPrecompositionGateway: AiMediaGatewayResult | null = null;
  let teamPrecompositionModel = "";
  let teamPrecompositionMetadata: Record<string, unknown> | null = null;

  if (providerRequest.kind === "image") {
    args.signal?.throwIfAborted();
    if (providerRequest.imageEngine === "recraft" && prompt.length > 10_000) {
      throw new AiMediaRequestValidationError("Cette demande dépasse la capacité du moteur Recraft. Réduisez le brief ou choisissez un autre moteur image.");
    }
    const imageProviderRequest = buildAiMediaImageProviderRequest({
      accountId: args.accountId,
      prompt,
      operation: providerRequest.operation,
      imageEngine: providerRequest.imageEngine || "openai",
      format: providerRequest.format,
      creationMode: providerRequest.creationMode,
      identityMode: providerRequest.identityMode,
      identityReferences: preparedIdentityReferences.buffers,
      referenceRoles: preparedReferenceRoles,
      officialLogo,
      size: modificationCanvas
        ? resolveAiMediaImageEditSize(modificationCanvas)
        : args.preserveOutputComposition ? resolveAiMediaNativeImageSize(providerRequest.format) : imageGenerationSize,
      signal: args.signal,
    });
    const gateway = await generateAiMediaImageWithTechnicalFallback({
      request: providerRequest,
      input: imageProviderRequest,
      generate: (input, fallback) => measure(fallback ? "image_provider_fallback" : "image_provider", () =>
        input.imageEngine === "gemini" ? generateAiMediaImageWithGoogle(input) : generateAiMediaImage(input)),
    });
    const imageBuffer = gateway.buffer;
    // Cette étape garantit le cadrage et le JPEG universel du fichier produit
    // par un vrai moteur génératif. Une photo source n'est jamais utilisée
    // comme substitut silencieux à une génération échouée.
    try {
      normalized = await measure("image_normalization", () =>
        normalizeGeneratedAiImage(imageBuffer, {
          width: modificationCanvas?.width || format.width,
          height: modificationCanvas?.height || format.height,
          canvasMode: modificationCanvas ? "source" : "preset",
          preserveComposition: args.preserveOutputComposition,
        })
      );
    } catch (error) {
      args.signal?.throwIfAborted();
      throw new Error("ai_image_provider_output_invalid", { cause: error });
    }
    // The provider already rendered every requested visible element.
    // Only the raster validation/normalization above may touch its pixels.
    args.signal?.throwIfAborted();
    model = gateway.model;
    const contactWarnings =
      profilePhoneDisplayRequested && !profilePhone
        ? ["profile_phone_unavailable_omitted"]
        : [];
    const cleanGatewayMetadata = cleanProviderMetadata(gateway);
    providerMetadata = {
      ...cleanGatewayMetadata,
      warnings: Array.from(
        new Set([...cleanGatewayMetadata.warnings, ...contactWarnings])
      ),
      exact_contact_composition_applied: false,
      deterministic_image_composition_applied: false,
      local_logo_composition_applied: false,
      ...(providerRequest.withText && providerRequest.imageTextPosition ? { image_text_position: providerRequest.imageTextPosition } : {}),
      image_text_application_method: providerRequest.withText ? "native_provider" : "none",
      native_logo_reference_supplied: Boolean(officialLogo),
      logo_application_method: officialLogo ? "native_provider" : "none",
      profile_phone_requested: profilePhoneDisplayRequested,
      profile_phone_applied: profilePhoneDisplayRequested && Boolean(profilePhone),
    };
  } else {
    args.signal?.throwIfAborted();
    const pipelineWarnings: string[] = [];
    const durationSeconds = providerRequest.durationSeconds || 8;
    const segmentDurations = getAiMediaVideoSegmentDurations(durationSeconds, providerRequest.videoEngine, providerRequest.videoResolution, providerRequest.sceneMode);
    const nativeVoiceoverRequested = isFreeCreation &&
      providerRequest.withNarration &&
      providerRequest.teamVideoSpeechMode !== "characters" &&
      !usesSeparateAiMediaFreeVoiceover(providerRequest);
    // La voix off Libre est préparée séparément pour tous les moteurs, avant
    // tout appel vidéo facturé. Seuls les personnages demandent une voix native.
    const directExactSpeech = isDirectVideo ? getAiMediaDirectExactSpeech(providerRequest) : undefined;
    const nativeVoiceoverNarration = nativeVoiceoverRequested && (!isDirectVideo || typeof directExactSpeech === "string")
      ? await measure("native_voiceover_copy", () => writeAiMediaFreeNarration({
          accountId: args.accountId,
          request: isDirectVideo ? {...providerRequest,spokenScript:directExactSpeech} : providerRequest,
          profile,
          plan: creativePlan,
          businessDnaContext,
          maximumSpeechUnits: segmentDurations.reduce((sum, duration) => sum + Math.floor((duration - 1) * 2), 0),
        }))
      : null;
    if (nativeVoiceoverRequested && !isDirectVideo && !nativeVoiceoverNarration) {
      throw new Error("ai_media_native_voiceover_copy_unavailable");
    }
    const nativeNarrationLines = nativeVoiceoverNarration
      ? splitAiMediaFreeNarrationByScene(nativeVoiceoverNarration.script, creativePlan.scenes.length, segmentDurations)
      : undefined;
    let subtitleLines: string[] | undefined;
    let narrationSubtitleScript: string | undefined;
    let nativeSubtitleScript: string | undefined;
    const speechLanguage = isFreeCreation
      ? nativeVoiceoverNarration?.language || resolveAiMediaFreeSpeechLanguage(providerRequest.freePrompt || "", creativePlan.scenes.map((scene) => scene.spokenLine || "").join(" "), profile.preferences.language)
      : profile.preferences.language;
    const narrationController = new AbortController();
    const abortNarrationFromCaller = () =>
      narrationController.abort(args.signal?.reason);
    args.signal?.addEventListener("abort", abortNarrationFromCaller, {
      once: true,
    });

    const renderTransparentOverlays = () => sharp({ create: { width: format.width, height: format.height, channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer().then(empty => creativePlan.scenes.map(() => empty));
    const requiredVideoText = !nativeStudioVisualComposition && isFreeCreation && providerRequest.textMode === "exact" && providerRequest.withText;
    let requiredVideoTextOverlays: Buffer[] | null = null;
    let minimalOverlaysTask: Promise<Buffer[]> | null = null;
    const renderMinimalOverlays = () => {
      if (nativeStudioVisualComposition) return renderTransparentOverlays();
      if (requiredVideoTextOverlays) return Promise.resolve(requiredVideoTextOverlays);
      if (isFreeCreation) {
        if (localDnaLogo) {
          minimalOverlaysTask ||= Promise.all(creativePlan.scenes.map((scene) => renderAiMediaVideoOverlay({
            scene, logo: officialLogo, colors: effectiveColors, companyName: "", visualStyle: providerRequest.visualStyle,
            logoMode: "discreet", logoPlacement: freeLogoPlacement, withText: false, width: format.width, height: format.height,
          })));
          return minimalOverlaysTask;
        }
        minimalOverlaysTask ||= renderTransparentOverlays();
        return minimalOverlaysTask;
      }
      minimalOverlaysTask ||= Promise.all(
        creativePlan.scenes.map((scene) =>
          renderAiMediaVideoOverlay({
            scene,
            logo: null,
            colors: effectiveColors,
            companyName: creativePlan.companyName,
            visualStyle: providerRequest.visualStyle,
            logoMode: "none",
            withText: false,
            width: format.width,
            height: format.height,
          })
        )
      );
      return minimalOverlaysTask;
    };

    type VideoProviderOverrides = Pick<
      AiVideoProviderGenerationArgs,
      | "identityTeamPrecomposed"
      | "identityTeamMemberCount"
      | "identityTeamGoogleEgressConsent"
      | "identityTeamProviderEgressConsent"
      | "nativeStudioFirstFrame"
    >;
    const originalSceneReferenceDirection = providerRequest.inspirationImages.flatMap((image, index) =>
      image.role === "character" ? [`original reference ${index + 1}: character ${image.characterIndex || index + 1}${image.characterName ? `, name=${JSON.stringify(image.characterName)}` : ""}`] : []);
    const completeSceneCastDirection = originalSceneReferenceDirection.length
      ? `CAST IN THE COMPLETE SCENE: ${originalSceneReferenceDirection.join("; ")}. Keep each name associated with the same referenced identity. Unless the brief specifies another placement, keep these characters in reference order from left to right. These are identity directions, never visible labels.` : "";
    let studioBrandFrameTask: Promise<NonNullable<AiVideoProviderGenerationArgs["nativeStudioFirstFrame"]>> | null = null;
    const prepareStudioBrandFrame = () => studioBrandFrameTask ??= measure("video_native_brand_scene", async () => {
      // The logo is an actual supplier input, never a local overlay or a name
      // guessed from the brief. Every selected reference keeps its original role.
      const framePrompt = buildAiMediaPrompt({
        request: { ...providerRequest, kind: "image", videoEngine: null, durationSeconds: null,
          imageTextPosition: providerRequest.videoTextPosition || "bottom",
          textMode: providerRequest.withText ? providerRequest.textMode : "none",
          withNarration: false, withMusic: false, withSubtitles: false },
        profile, recentPublications: generationContext.recentPublications,
        brandColors: effectiveColors, hasLogo: Boolean(officialLogo),
        businessDnaContext, logoComposedLocally: false, deferVisibleElementsToComposer: false,
        copy: { ...creativePlan, scenes: creativePlan.scenes.slice(0, 1) },
      });
      const scene = await generateAiMediaImage({
        accountId: args.accountId, imageEngine: "openai",
        prompt: `${framePrompt}\n\n${completeSceneCastDirection}\n\nPREMIÈRE IMAGE D’UN FILM : produire une scène complète et naturelle, plein cadre, prête à être animée. Intégrer toutes les personnes, le décor et les produits fournis selon leurs rôles, avec lumière, perspective et cadrage cohérents. Conserver chaque identité distincte une seule fois ; aucun collage, portrait découpé ni bord de photo flottant. Disposer les personnages dans l’ordre de leurs références de gauche à droite lorsque le brief ne précise pas une autre disposition, afin de préserver les associations de voix à l’animation. Le dernier fichier est le logo officiel : l’intégrer une seule fois, lisible, dans la composition. Ne pas inscrire les consignes, noms de références ou numéros de personnages sur l’image.`,
        creationMode: providerRequest.creationMode, identityMode: providerRequest.identityMode,
        identityReferences: preparedIdentityReferences.buffers, referenceRoles: preparedReferenceRoles,
        officialLogo, size: resolveAiMediaNativeImageSize(providerRequest.format), signal: args.signal,
      });
      const frame = await normalizeGeneratedAiImage(scene.buffer, { width: format.width, height: format.height,
        preserveComposition: true });
      teamPrecompositionModel = scene.model;
      teamPrecompositionMetadata = { ...cleanProviderMetadata(scene), stage: "native_studio_brand_scene", persisted: false,
        reference_roles: preparedReferenceRoles, original_references_preserved: true };
      return { data: frame.buffer.toString("base64"), mimeType: "image/jpeg" as const };
    });
    const recordVideoEngineFailure = (failureArgs: {
      engine: NonNullable<AiMediaGenerationRequest["videoEngine"]>;
      stage: "primary" | "cross_engine";
      error: unknown;
    }) => {
      const failure = classifyVeoFailure(failureArgs.error);
      pipelineWarnings.push(
        `video_engine_${failureArgs.engine}_failure_${failure.kind}`
      );
      // Ne jamais journaliser les prompts complets ni les images encodées. Ce
      // diagnostic court permet cependant de distinguer quota, sécurité,
      // configuration et panne réseau lors d'un canari réel.
      console.warn("[ai-media] video engine attempt failed", JSON.stringify({
        accountId: args.accountId,
        jobId: args.jobId,
        engine: failureArgs.engine,
        stage: failureArgs.stage,
        durationSeconds,
        identityMode: providerRequest.identityMode,
        failureKind: failure.kind,
        status: failure.status || null,
        details: redactAiMediaSensitiveText(failure.details, 500),
      }));
    };
    const generateProviderVideo = async (
      request: AiMediaGenerationRequest,
      overrides: Partial<VideoProviderOverrides> = {}
    ): Promise<AiVideoProviderResult> => {
      const separateVoiceover = usesSeparateAiMediaFreeVoiceover(request);
      const modelRequest = separateVoiceover
        // Exact narration captions are burned in locally with the measured
        // voice. Asking the silent video model too would risk duplicates.
        ? { ...request, withNarration: false, withSubtitles: false }
        // A known native script is also captioned locally, without replacing
        // its original voices. The provider must not burn a second caption.
        : nativeSubtitleScript
        ? { ...request, withSubtitles: false }
        : request;
      // Le mode ADN autorise volontairement une consigne vide dans l'UI.
      // Le contrat fournisseur doit néanmoins recevoir un sujet concret :
      // réutiliser le plan déjà construit, sans inventer de fait métier.
      const profileFallback =
        request.subjectSource === "profile"
          ? [
              `Créer une vidéo originale pour ${creativePlan.companyName || "l'entreprise"}.`,
              creativePlan.headline ? `Sujet : ${creativePlan.headline}.` : "",
              creativePlan.subline ? `Promesse : ${creativePlan.subline}.` : "",
              "Respecter l'activité vérifiée de l'entreprise et les critères choisis.",
            ]
              .filter(Boolean)
              .join(" ")
          : "";
      const providerContract = buildAiMediaVideoProviderContract({
        request: modelRequest,
        globalMediaConstraints,
        durationSeconds: getAiMediaVideoSegmentDurations(request.durationSeconds || 8, request.videoEngine, request.videoResolution, request.sceneMode)[0],
        brandColors: effectiveColors,
        profileFallback,
        nativeNarrationLines,
        subtitleLines,
        identityTeamPrecomposed: overrides.identityTeamPrecomposed,
        identityTeamMemberCount: overrides.identityTeamMemberCount,
      });
      const videoDna = useFreeDna ? {
        colors: promptBrandColors,
        hasLocalLogo: Boolean(localDnaLogo),
        ...(isDirectVideo ? { publicationDna: { profile, prompt: request.freePrompt || "", context: businessDnaContext } } : {}),
      } : null;
      const providerArgs: AiVideoProviderGenerationArgs = {
        accountId: args.accountId,
        jobId: args.jobId,
        request: modelRequest,
        ...(nativeStudioVisualComposition ? { officialLogo } : {}),
        ...(nativeStudioVisualComposition && officialLogo && !nativeHeygenVisualComposition &&
            !["kling", "kling-flash", "wan27"].includes(providerRequest.videoEngine || "")
          ? { originalSceneReferenceDirection: completeSceneCastDirection,
            originalCharacterVoiceDirection: buildAiMediaCharacterAiVoiceDirection(providerRequest)
            .replace(/Character (\d+)\/Image (\d+):/g,
              "Character $1 within the complete scene (original reference $2):") } : {}),
        ...(nativeHeygenVisualComposition ? { nativeHeygenVisualComposition: true } : {}),
        plan: visualPlan,
        ...(isDirectVideo ? { directVideo: overrides.identityTeamPrecomposed !== true,
          identityTeamGoogleEgressConsent: request.teamVideoVeoConsent === true } : {}),
        canonicalPrompt: prompt,
        canonicalPromptSha256: promptHash,
        providerContract,
        creativeBrief: request.subjectSource === "custom" ? "" : agentVisual
          ? profile.business.professionLabel || profile.business.sectorLabel || ""
          : buildAiMediaVideoDnaBrief(profile),
        brandColors: effectiveColors,
        profession: request.subjectSource === "custom" ? "" :
          profile.business.professionLabel ||
          profile.business.sectorLabel ||
          creativePlan.companyName,
        contentLanguage: speechLanguage,
        nativeNarrationLines,
        subtitleLines,
        ...(videoDna ? {
          businessDnaDirection: buildAiMediaFreeVideoBusinessDnaDirection(videoDna),
          ...(isDirectVideo ? {
            essentialBusinessDnaDirection: buildAiMediaFreeVideoBusinessDnaDirection({ ...videoDna, essentialOnly: true }),
          } : {}),
        } : {}),
        ...overrides,
        identityTeamProviderEgressConsent: request.teamVideoProviderConsent,
        signal: args.signal,
        ...(args.deadlineAt === undefined ? {} : { deadlineAt: args.deadlineAt - 45_000 }),
      };
      const generateWithNativeVisuals = async (input: AiVideoProviderGenerationArgs) => {
        if (!nativeStudioVisualComposition || !officialLogo || input.request.videoEngine === modelRequest.videoEngine) {
          return generateOriginalAiVideoClips(input);
        }
        // A permitted technical fallback must keep the actual brand file too.
        // This path is restricted by the existing fallback policy to requests
        // without personal character/voice bindings. Reuse an existing scene
        // preparation, or make it once after the primary was definitely refused.
        const sceneFrame = await prepareStudioBrandFrame();
        const fallbackRequest = { ...input.request, inspirationImages: [{ ...sceneFrame,
          role: "inspiration" as const, usage: "required" as const }] };
        return generateOriginalAiVideoClips({ ...input, request: fallbackRequest,
          providerContract: buildAiMediaVideoProviderContract({
            request: fallbackRequest, globalMediaConstraints, brandColors: effectiveColors, profileFallback,
            durationSeconds: getAiMediaVideoSegmentDurations(fallbackRequest.durationSeconds || 8,
              fallbackRequest.videoEngine, fallbackRequest.videoResolution, fallbackRequest.sceneMode)[0],
            nativeNarrationLines, subtitleLines,
          }),
        });
      };
      try {
        return args.agentVideoFallback && modelRequest.videoEngine === "veo-lite"
          ? await generateInrAgentVideoWithFallback(providerArgs, generateWithNativeVisuals)
          : await generateAiMediaVideoWithTechnicalFallback(providerArgs, generateWithNativeVisuals);
      } catch (primaryError) {
        if (isAiVideoProviderPending(primaryError)) throw primaryError;
        if (isDirectVideo) throw primaryError;
        args.signal?.throwIfAborted();
        recordVideoEngineFailure({
          engine: request.videoEngine || "omni",
          stage: "primary",
          error: primaryError,
        });
        // The selected provider already returned a chargeable asset. A local
        // recovery may still finish the request, but invoking another remote
        // video engine would create an invisible second bill for the same
        // film and could mix its cast/model between acts.
        // The shared wrapper already attempted its one compatible alternate.
        // Preserve its terminal refusal/uncertainty, rather than paying again.
        throw primaryError;
      }
    };

    // Le préflight TTS de Grok Libre et du parcours Guidé précède les appels
    // image/vidéo. Les autres moteurs Libre conservent leur voix native.
    const generateVideoGateway = () => measure("video_generation", async () => {
      if (nativeStudioVisualComposition && officialLogo && !nativeHeygenVisualComposition &&
          providerRequest.videoEngine !== "kling" && providerRequest.videoEngine !== "kling-flash") {
        const sceneFrame = await prepareStudioBrandFrame();
        if (providerRequest.videoEngine === "wan27") {
          // R2V keeps every original image/voice pair; its separate first-frame
          // input carries the branded scene without consuming a subject slot.
          return await generateProviderVideo(providerRequest, { nativeStudioFirstFrame: sceneFrame,
            ...(providerRequest.identityMode === "reference_team"
              ? { identityTeamMemberCount: preparedCharacterBuffers.length as 2 | 3 } : {}) });
        }
        return await generateProviderVideo({ ...providerRequest, inspirationImages: [{ ...sceneFrame,
          role: preparedCharacterBuffers.length ? "character" : "inspiration", usage: "required" }] },
        providerRequest.identityMode === "reference_team" ? { identityTeamPrecomposed: true,
          identityTeamMemberCount: preparedCharacterBuffers.length as 2 | 3,
          identityTeamGoogleEgressConsent: providerRequest.teamVideoVeoConsent } : {});
      }
      if (isDirectVideo) return await generateProviderVideo(providerRequest, providerRequest.identityMode === "reference_team"
        ? { identityTeamMemberCount: preparedCharacterBuffers.length as 2 | 3 }
        : {});
      // R2V composes the scene itself. Original images must remain separate:
      // each character's voice reference belongs to that exact image.
      if (providerRequest.videoEngine === "heygen-avatar" || providerRequest.videoEngine === "wan27" || providerRequest.videoEngine === "kling" || providerRequest.videoEngine === "kling-flash" || (hasProvidedAiMediaCharacterVoice(providerRequest.inspirationImages) && isAiMediaCharacterVoiceEngine(providerRequest.videoEngine))) {
        return await generateProviderVideo(providerRequest, providerRequest.identityMode === "reference_team"
          ? { identityTeamMemberCount: preparedCharacterBuffers.length as 2 | 3 }
          : {});
      }
      if (
        providerRequest.inputMode === "essential" &&
        (preparedIdentityReferences.buffers.length > 0 || (isFreeCreation && officialLogo && !localDnaLogo) || needsControlledAiMediaFreeFirstFrame(providerRequest))
      ) {
        if (
          providerRequest.identityMode === "reference_team" &&
          !providerRequest.teamVideoProviderConsent && !providerRequest.teamVideoVeoConsent
        ) {
          throw new Error("ai_media_team_video_consent_required");
        }
        try {
          teamPrecompositionGateway = await measure(
            "video_essential_scene_precomposition",
            () =>
              generateAiMediaImage({
                accountId: args.accountId,
                prompt: essentialScenePrecompositionPrompt,
                creationMode: providerRequest.creationMode,
                identityMode: providerRequest.identityMode,
                identityReferences: preparedIdentityReferences.buffers,
                referenceRoles: preparedReferenceRoles,
                officialLogo: isFreeCreation && !localDnaLogo ? officialLogo : null,
                size: imageGenerationSize,
                signal: args.signal,
              })
          );
        } catch (primaryError) {
          args.signal?.throwIfAborted();
          if (isAiMediaContentPolicyRejection(primaryError)) throw primaryError;
          if (!getAiMediaTechnicalFallbackStatus(primaryError)) throw primaryError;
          // Grok's controlled frame is one attempt; an ambiguous failure must not fund a second image provider.
          if (needsControlledAiMediaFreeFirstFrame(providerRequest)) throw primaryError;
          teamPrecompositionGateway = await measure(
            "video_essential_scene_precomposition_google_fallback",
            () =>
              generateAiMediaImageWithGoogle({
                accountId: args.accountId,
                prompt: essentialScenePrecompositionPrompt,
                creationMode: providerRequest.creationMode,
                identityMode: providerRequest.identityMode,
                identityReferences: preparedIdentityReferences.buffers,
                referenceRoles: preparedReferenceRoles,
                officialLogo: isFreeCreation && !localDnaLogo ? officialLogo : null,
                size: imageGenerationSize,
                signal: args.signal,
              })
          );
        }
        teamPrecompositionModel = teamPrecompositionGateway.model;
        teamPrecompositionMetadata = {
          ...cleanProviderMetadata(teamPrecompositionGateway),
          stage: "ephemeral_essential_scene_frame",
          persisted: false,
          reference_roles: preparedReferenceRoles,
        };
        const sceneImage = await measure(
          "video_essential_scene_precomposition_normalization",
          () =>
            prepareReferenceTeamCompositionForAnimation(
              teamPrecompositionGateway!.buffer
            )
        );
        return await generateProviderVideo(
          {
            ...providerRequest,
            // La composition maître devient l'unique source autoritaire du
            // moteur vidéo. Conserver un rôle explicite évite qu'elle soit
            // rétrogradée en simple moodboard après la précomposition.
            inspirationImages: [
              {
                ...sceneImage,
                role:
                  providerRequest.identityMode !== "auto" || providerRequest.inspirationImages.some(
                    image => image.role === "character" && image.usage === "required",
                  ) ? "character" : "inspiration",
                usage: "required",
              },
            ],
          },
          providerRequest.identityMode === "reference_team"
            ? {
                identityTeamPrecomposed: true,
                identityTeamMemberCount: preparedCharacterBuffers.length as
                  | 2
                  | 3,
                identityTeamGoogleEgressConsent: providerRequest.teamVideoVeoConsent,
              }
            : {}
        );
      }
      if (
        providerRequest.identityMode !== "auto" &&
        providerRequest.identityMode !== "reference_team" &&
        preparedIdentityReferences.buffers.length > 0 &&
        providerRequest.teamVideoMode === "montage"
      ) {
        localFallbackUsed = true;
        const montage = await getLocalFallbackFrame(false);
        const motion = await createAiMediaFallbackVideo({
          montage,
          width: format.width,
          height: format.height,
          durationSeconds,
          videoEngine: providerRequest.videoEngine,
          videoResolution: providerRequest.videoResolution,
          sceneMode: providerRequest.sceneMode,
          signal: args.signal,
        });
        return {
          ...motion,
          warnings: Array.from(
            new Set([
              ...motion.warnings,
              "identity_reference_local_motion_selected",
            ])
          ),
        };
      }
      if (providerRequest.identityMode === "reference_team") {
        try {
          teamPrecompositionGateway = await measure(
            "video_team_precomposition",
            () =>
              generateAiMediaImage({
                accountId: args.accountId,
                prompt: referenceTeamPrecompositionPrompt,
                identityMode: "reference_team",
                identityReferences: preparedIdentityReferences.buffers,
                referenceRoles: preparedReferenceRoles,
                // Le logo exact est ajouté une seule fois par le compositeur
                // vidéo ; il ne surcharge pas les références d'identité.
                officialLogo: null,
                size: format.generationSize,
                signal: args.signal,
              })
          );
          teamPrecompositionModel = teamPrecompositionGateway.model;
          teamPrecompositionMetadata = {
            ...cleanProviderMetadata(teamPrecompositionGateway),
            stage: "ephemeral_group_frame",
            persisted: false,
          };
          const groupImage = await measure(
            "video_team_precomposition_normalization",
            () =>
              prepareReferenceTeamCompositionForAnimation(
                teamPrecompositionGateway!.buffer
              )
          );
          if (
            providerRequest.teamVideoMode === "cinematic" &&
            (providerRequest.teamVideoProviderConsent || providerRequest.teamVideoVeoConsent)
          ) {
            try {
              // Google ne reçoit jamais les 2–3 portraits d'origine. La seule
              // référence transmise est l'image de groupe éphémère, assainie
              // et composée auparavant par le moteur GPT Image par défaut.
              return await generateProviderVideo(
                {
                  ...providerRequest,
                  // L'image de groupe assainie est compatible avec les deux
                  // moteurs Google. Conserver le choix explicite du pro : le
                  // mode rapide reste Omni et le mode cinématique reste Veo.
                  videoEngine: providerRequest.videoEngine,
                  inspirationImages: [
                    {
                      ...groupImage,
                      role: "character",
                      usage: "required",
                    },
                  ],
                },
                {
                  identityTeamPrecomposed: true,
                  identityTeamMemberCount: preparedCharacterBuffers.length as
                    | 2
                    | 3,
                  identityTeamGoogleEgressConsent: providerRequest.teamVideoVeoConsent,
                }
              );
            } catch (providerError) {
              args.signal?.throwIfAborted();
              if (!getAiMediaTechnicalFallbackStatus(providerError)) throw providerError;
              // Le rendu local clôt la même tentative sans nouvel appel
              // externe et sans rendre l'échec du provider visible au pro.
              pipelineWarnings.push(
                "identity_team_cinematic_unavailable_local_motion"
              );
              if (providerRequest.teamVideoSpeechMode === "characters") {
                pipelineWarnings.push(
                  "identity_team_character_dialogue_unavailable_local_motion"
                );
              }
            }
          } else if (providerRequest.teamVideoMode === "cinematic") {
            pipelineWarnings.push(
              "identity_team_google_consent_missing_local_motion"
            );
          }
          localFallbackUsed = true;
          const motion = await createAiMediaFallbackVideo({
            montage: Buffer.from(groupImage.data, "base64"),
            width: format.width,
            height: format.height,
            durationSeconds,
            videoEngine: providerRequest.videoEngine,
            videoResolution: providerRequest.videoResolution,
          sceneMode: providerRequest.sceneMode,
            signal: args.signal,
          });
          return {
            ...motion,
            provider: "inrcy-team-ai-frame-local-motion",
            model: `${teamPrecompositionGateway.model}+inrcy/local-motion-v2-continuous`,
            warnings: [
              "identity_team_ai_group_frame_local_motion",
              "identity_team_similarity_review_required",
              ...pipelineWarnings.filter((warning) =>
                warning.startsWith("identity_team_")
              ),
            ],
            clips: motion.clips.map((clip) => ({
              ...clip,
              warnings: [
                "identity_team_ai_group_frame_local_motion",
                "identity_team_similarity_review_required",
                ...pipelineWarnings.filter((warning) =>
                  warning.startsWith("identity_team_")
                ),
              ],
            })),
          };
        } catch (providerError) {
          args.signal?.throwIfAborted();
          if (!getAiMediaTechnicalFallbackStatus(providerError)) throw providerError;
          localFallbackUsed = true;
          const montage = await getLocalFallbackFrame(false);
          return await createReferenceTeamFallbackVideo({
            montage,
            width: format.width,
            height: format.height,
            durationSeconds,
            videoEngine: providerRequest.videoEngine,
            videoResolution: providerRequest.videoResolution,
          sceneMode: providerRequest.sceneMode,
            signal: args.signal,
          });
        }
      }
      try {
        return await generateProviderVideo(providerRequest);
      } catch (providerError) {
        args.signal?.throwIfAborted();
        if (!getAiMediaTechnicalFallbackStatus(providerError)) throw providerError;
        if (providerRequest.inputMode === "essential") throw providerError;
        localFallbackUsed = true;
        const fallbackFrame = await getLocalFallbackFrame(false);
        return await createAiMediaFallbackVideo({
          montage: fallbackFrame,
          width: format.width,
          height: format.height,
          durationSeconds,
          videoEngine: providerRequest.videoEngine,
          videoResolution: providerRequest.videoResolution,
          sceneMode: providerRequest.sceneMode,
          signal: args.signal,
        });
      }
    });
    const emptyNarrationResult = () => ({
      narration: null,
      audio: null,
      warnings: [] as string[],
    });
    const generateNarrationResult = (
      narrationRequest: AiMediaGenerationRequest,
      preparedNativeNarration = nativeVoiceoverNarration,
    ) => prepareAiMediaNarration({
      context: { accountId: args.accountId, signal: args.signal },
      narrationRequest,
      preparedNativeNarration,
      isFreeCreation,
      profile,
      creativePlan,
      businessDnaContext,
      recentPublications: generationContext.recentPublications,
      durationSeconds,
      narrationSignal: narrationController.signal,
      providedVoice: preparedNarrationVoice,
      measure,
    });
    const narrationTask =
      providerRequest.teamVideoSpeechMode === "characters" || nativeVoiceoverRequested || !providerRequest.withNarration
        ? Promise.resolve(emptyNarrationResult())
        : measure("narration_pipeline", () =>
            generateNarrationResult(agentVisual ? { ...providerRequest, idea: args.request.idea, aiInstruction: args.request.aiInstruction } : providerRequest)
          );
    // Le texte et sa piste complète doivent être disponibles avant de payer
    // les plans vidéo. Un échec éditorial ne doit pas jeter des clips facturés.
    const narrationRequired =
      providerRequest.withNarration &&
      providerRequest.teamVideoSpeechMode !== "characters" &&
      !nativeVoiceoverRequested;
    if (narrationRequired) {
      try {
        const preparedNarration = await narrationTask;
        args.signal?.throwIfAborted();
        if (!preparedNarration.narration || !preparedNarration.audio) {
          throw new Error("ai_media_narration_unavailable");
        }
        if (isFreeCreation && providerRequest.withSubtitles) {
          subtitleLines = splitAiMediaSpokenScript(preparedNarration.narration.script, segmentDurations);
          narrationSubtitleScript = preparedNarration.narration.script;
        }
      } catch (error) {
        narrationController.abort(error);
        args.signal?.removeEventListener("abort", abortNarrationFromCaller);
        throw error;
      }
    }
    const characterDialogueRequested =
      providerRequest.teamVideoMode === "cinematic" &&
      providerRequest.teamVideoSpeechMode === "characters";
    // Une citation destinée à un personnage doit être validée avant tout appel
    // vidéo facturé. Une consigne de voix off peut naturellement contenir une
    // citation plus longue : elle relève du rédacteur de narration, jamais du
    // contrat court imposé aux mouvements de bouche des personnages.
    const expectedDialogueLines = characterDialogueRequested
      ? isDirectVideo ? creativePlan.scenes.map(scene=>scene.spokenLine) : isFreeCreation
        ? resolveAiMediaFreeDialogueSequence({ request: providerRequest, plan: creativePlan })
        : resolveAiMediaDialogueSequence({
          scenes: creativePlan.scenes,
          headline: creativePlan.headline,
          language: profile.preferences.language,
          requestedSpeech: [
            providerRequest.idea,
            providerRequest.aiInstruction,
          ]
            .filter(Boolean)
            .join("\n"),
        })
      : [];
    const knownNativeSpeech = directExactSpeech || (characterDialogueRequested
      ? expectedDialogueLines.join("\n")
      : nativeVoiceoverNarration?.script);
    if (isFreeCreation && providerRequest.withSubtitles &&
      (characterDialogueRequested || nativeVoiceoverRequested) && knownNativeSpeech?.trim()) {
      nativeSubtitleScript = knownNativeSpeech;
    }
    // Reject speech that cannot fit before paying for a video, never trim literal dialogue.
    if (characterDialogueRequested && !isFreeCreation) {
      const speechDurations = getAiMediaVideoSegmentDurations(durationSeconds, providerRequest.videoEngine, providerRequest.videoResolution, providerRequest.sceneMode);
      expectedDialogueLines.forEach((line, index) => {
        if (!line) return;
        const maxUnits = Math.max(1, Math.floor((speechDurations[index] - 1) * 2));
        const units = ["zh", "th"].includes(profile.preferences.language)
          ? Array.from(line.replace(/[^\p{L}\p{N}]/gu, "")).length / 3
          : line.split(/\s+/u).filter(Boolean).length;
        if (units > maxUnits) throw new AiMediaRequestValidationError("Les paroles sont trop longues pour cette durée. Choisissez une durée supérieure ou raccourcissez la réplique.");
      });
    }
    // A requested exact caption must be renderable before a paid video is submitted.
    if (requiredVideoText) {
      try {
        requiredVideoTextOverlays = await measure("video_exact_text_overlay", () => Promise.all(
          creativePlan.scenes.map(scene => renderAiMediaVideoOverlay({ scene, width: format.width, height: format.height,
            logo: localDnaLogo ? officialLogo : null, colors: effectiveColors, companyName: "", visualStyle: providerRequest.visualStyle,
            logoMode: localDnaLogo ? "discreet" : "none", logoPlacement: freeLogoPlacement,
            withText: true, exactText: providerRequest.exactText, videoTextPosition: providerRequest.videoTextPosition ?? "bottom",
            videoTextWithSubtitles: providerRequest.withSubtitles }))));
      } catch (error) {
        args.signal?.throwIfAborted();
        throw new Error("ai_media_video_exact_text_render_failed", { cause: error });
      }
    }
    const requiresLicensedAudio = providerRequest.withMusic && providerRequest.soundtrackId && isEpidemicSoundtrackId(providerRequest.soundtrackId);
    if (requiresLicensedAudio) await beginBillableWork();
    const soundtrackTask = measure("soundtrack", async () => {
      if (!providerRequest.withMusic) {
        return { value: null, warnings: [] as string[] };
      }
      try {
        const recentSoundtrackIds = await recentSoundtrackIdsTask;
        const value = await loadAiMediaSoundtrack(
          [
            providerRequest.idea,
            providerRequest.aiInstruction,
            providerRequest.typology,
            providerRequest.visualStyle,
            providerRequest.imageStyle,
            creativePlan.companyName,
            creativePlan.headline,
          ]
            .map((value) => String(value || "").trim())
            .filter(Boolean)
            .join(" — "),
          {
            selectionKey: `${args.accountId}:${args.jobId}`,
            accountId: args.accountId,
            actorAuthUserId: args.authUserId,
            projectId: args.jobId && `studio:${args.jobId}`,
            excludedIds: recentSoundtrackIds,
            // Studio previews the 24 s master. The shorter WAVs have their own endings.
            durationSeconds: providerRequest.source === "studio" && providerRequest.soundtrackId && !requiresLicensedAudio
              ? 24 : durationSeconds,
            ...(providerRequest.soundtrackId ? { soundtrackId: providerRequest.soundtrackId } : {}),
            ...(providerRequest.soundtrackStartMs ? { startMs: providerRequest.soundtrackStartMs } : {}),
          },
        );
        return { value, warnings: [] as string[] };
      } catch {
        args.signal?.throwIfAborted();
        if (requiresLicensedAudio) throw new AiMediaRequestValidationError("La musique Epidemic Sound choisie n’a pas pu être préparée. Réessayez ou choisissez un autre titre.");
        // The original Veo ambience remains available when a local soundtrack
        // asset cannot be loaded.
        return {
          value: null,
          warnings: ["soundtrack_unavailable_video_continued"],
        };
      }
    });
    // Secure a project-scoped copy before submitting a paid video. A failure
    // must not generate a silent video or force a second provider submission.
    const licensedAudio = requiresLicensedAudio ? (await soundtrackTask).value : null;
    try {
    const videoGatewayTask = generateVideoGateway();
    const overlaysTask = measure("video_overlays", async () => {
      try {
        if (nativeStudioVisualComposition) return { value: await renderTransparentOverlays(), warnings: [] as string[], error: null };
        if (isFreeCreation) return { value: await renderMinimalOverlays(), warnings: [] as string[], error: null };
        const value = await Promise.all(
          creativePlan.scenes.map((scene, index) =>
            renderAiMediaVideoOverlay({
              scene,
              logo: officialLogo,
              colors: effectiveColors,
              companyName: creativePlan.companyName,
              visualStyle: providerRequest.visualStyle,
              logoMode: providerRequest.logoMode,
              withText: providerRequest.withText,
              exactText:
                providerRequest.textMode === "exact" && index === 0
                  ? providerRequest.exactText
                  : "",
              width: format.width,
              height: format.height,
            })
          )
        );
        return { value, warnings: [] as string[], error: null };
      } catch {
        args.signal?.throwIfAborted();
        // Optional PNG branding cannot discard a paid native clip. Build a
        // genuinely empty layer; retrying the logo renderer can repeat its failure.
        try {
          const value = await renderTransparentOverlays();
          minimalOverlaysTask = Promise.resolve(value);
          return {
            value,
            warnings: ["branding_overlay_unavailable_video_continued"],
            error: null,
          };
        } catch (error) {
          return { value: null, warnings: [] as string[], error };
        }
      }
    });

    let videoGateway: Awaited<typeof videoGatewayTask>;
    try {
      videoGateway = await videoGatewayTask;
    } catch (error) {
      if (isAiVideoProviderPending(error)) {
        const pendingNativeSpeech = characterDialogueRequested || nativeVoiceoverRequested;
        const finishingRequested = Boolean((!nativeStudioVisualComposition && (providerRequest.withText || (officialLogo && (localDnaLogo || effectiveLogoMode !== "none")))) ||
          providerRequest.withMusic || providerRequest.withSubtitles || (providerRequest.withNarration && !pendingNativeSpeech));
        let sourceStartSeconds = 0;
        const clips = segmentDurations.map(seconds => {
          const clip = {buffer:Buffer.alloc(0),durationSeconds:seconds,sourceStartSeconds};
          sourceStartSeconds += seconds; return clip;
        });
        const pendingInput = {clips,overlays:clips.map(()=>Buffer.alloc(0)),width:format.width,height:format.height,durationSeconds,
          nativeAudioMode:pendingNativeSpeech ? "dialogue" as const : "mute" as const,soundtrack:null,narration:null,preserveComposition:true};
        const pendingMetadata = {provider:error.task.provider,model:error.task.model,video_engine:"heygen-avatar",video_engine_result:"heygen-avatar",
          ...(providerRequest.heygenVideoMode === "cinematic" ? { heygen_video_mode: "cinematic" } : {}),
          video_resolution:providerRequest.videoResolution,format:providerRequest.format,creation_mode:providerRequest.creationMode,
          prompt_version:activePromptVersion,prompt_sha256:promptHash,provider_request_ids:error.task.stage === "voice_preparation" ? [] : [error.task.videoId],
          estimated_cost_micro_usd:error.task.estimatedCostMicroUsd,warnings:[],video_finishing_requested:finishingRequested,
          ...(licensedAudio ? { soundtrack_id: licensedAudio.id, soundtrack_sha256: licensedAudio.sha256 } : {}),
          ...(providerRequest.soundtrackStartMs ? {
            soundtrack_id: providerRequest.soundtrackId, soundtrack_start_ms: providerRequest.soundtrackStartMs,
          } : {}),
          ...(requiredVideoText ? { video_text_overlay_required: true } : {}),
          native_character_dialogue_preserved:characterDialogueRequested,native_voiceover_preserved:nativeVoiceoverRequested};
        const finishingTasks = [soundtrackTask,overlaysTask,narrationTask] as const;
        if (!args.onCompositionReady) {
          await error.recordAcceptance?.().catch(() => console.warn("[ai-media] accepted render supplier accounting deferred", { jobId: args.jobId }));
          void Promise.allSettled(finishingTasks);
          args.signal?.removeEventListener("abort",abortNarrationFromCaller);
          throw error;
        }
        // First make the accepted provider ID durable. No optional PNG/audio preparation can erase it.
        try { await args.onCompositionReady({pendingProvider:error.task,providerPreparation:error.preparation,providerReceiptOnly:true,input:pendingInput,metadata:pendingMetadata}); }
        catch { console.warn("[ai-media] accepted render checkpoint pending",{jobId:args.jobId,providerVideoId:error.task.videoId}); }
        await error.recordAcceptance?.().catch(()=>console.warn("[ai-media] accepted render supplier accounting deferred",{jobId:args.jobId}));
        if (finishingRequested) {
          const [track,overlay,voice] = await Promise.allSettled(finishingTasks);
          if (track.status === "fulfilled" && overlay.status === "fulfilled" && voice.status === "fulfilled" && overlay.value.value && !overlay.value.error) {
            const soundtrackResult=track.value,overlaysResult=overlay.value,narrationResult=voice.value;
            const pendingSubtitleScript=narrationResult.narration?.script || expectedDialogueLines.join(" ").trim() || nativeVoiceoverNarration?.script;
            const pendingSubtitles=providerRequest.withSubtitles && pendingSubtitleScript
              ? {script:pendingSubtitleScript,...(!narrationResult.audio && pendingNativeSpeech ? {source:"native" as const} : {})} : undefined;
            try { await args.onCompositionReady({pendingProvider:error.task,providerPreparation:error.preparation,input:{...pendingInput,overlays:overlaysResult.value!,
              soundtrack:soundtrackResult.value,narration:narrationResult.audio,...(pendingSubtitles?{subtitles:pendingSubtitles}:{})},
              metadata:{...pendingMetadata,warnings:[...new Set([...pendingMetadata.warnings,...soundtrackResult.warnings,...overlaysResult.warnings,...(narrationResult.warnings||[])])],
                ...(soundtrackResult.value?{soundtrack:{id:soundtrackResult.value.id}}:{})}}); }
            catch { console.warn("[ai-media] accepted render finishing deferred",{jobId:args.jobId,providerVideoId:error.task.videoId}); }
          }
        } else void Promise.allSettled(finishingTasks);
        args.signal?.removeEventListener("abort",abortNarrationFromCaller);
        throw error;
      }
      narrationController.abort(error);
      throw error;
    }
    args.signal?.throwIfAborted();

    // Provider output is delivered directly: no transcription, semantic scoring or paid QA.
    const characterDialogueProviderFallback = characterDialogueRequested && videoGateway.provider.startsWith("inrcy-");
    // Accepted native speech keeps its original track, including a review warning.
    const nativeVoiceoverPreserved = nativeVoiceoverRequested &&
      !videoGateway.provider.startsWith("inrcy-");
    const narrationJoinStartedAt = performance.now();
    const narrationResult = await waitForOptionalTaskWithinGrace({
          task: narrationTask,
          graceMs: positiveInt(
            process.env.AI_MEDIA_NARRATION_AFTER_VIDEO_GRACE_MS,
            DEFAULT_NARRATION_AFTER_VIDEO_GRACE_MS,
            20_000
          ),
          signal: args.signal,
        });
    pipelineTimingsMs.narration_join_after_veo = roundedDurationMs(
      narrationJoinStartedAt
    );
    if (!narrationResult) {
      narrationController.abort(new Error("ai_media_narration_deadline"));
      if (
        providerRequest.inputMode === "essential" &&
        providerRequest.withNarration
      ) {
        throw new Error("ai_media_narration_deadline");
      }
      pipelineWarnings.push("narration_slow_video_continued");
    }
    if (
      providerRequest.inputMode === "essential" &&
      providerRequest.withNarration &&
      !nativeVoiceoverPreserved &&
      (!narrationResult?.narration || !narrationResult.audio)
    ) {
      throw new Error("ai_media_narration_unavailable");
    }
    args.signal?.removeEventListener("abort", abortNarrationFromCaller);

    const [soundtrackResult, overlaysResult] = await Promise.all([
      soundtrackTask,
      overlaysTask,
    ]);
    args.signal?.throwIfAborted();
    pipelineWarnings.push(
      ...(narrationResult?.warnings || []),
      ...soundtrackResult.warnings,
      ...overlaysResult.warnings
    );
    soundtrack = soundtrackResult.value;
    if (overlaysResult.error || !overlaysResult.value) {
      throw overlaysResult.error || new Error("ai_media_video_overlay_missing");
    }
    let overlays = overlaysResult.value;
    let narration = narrationResult?.narration || null;
    let narrationAudio = narrationResult?.audio || null;
    let nativeCharacterDialoguePreserved =
      characterDialogueRequested &&
      !characterDialogueProviderFallback;
    const providerRequestIds = videoGateway.clips.flatMap(clip => clip.requestId ? [clip.requestId] : []);
    const providerObservations = videoGateway.clips.flatMap(clip => {
      const observation = safeAiVideoProviderObservation(clip.observation);
      return observation ? [observation] : [];
    });

    const clips = videoGateway.clips.map((clip) => ({
      buffer: clip.buffer,
      durationSeconds: clip.durationSeconds,
      sourceStartSeconds: clip.sourceStartSeconds,
    }));
    const compositionInput: Omit<Parameters<typeof composeOriginalAiVideo>[0], "signal"> = {
      clips, overlays, width: format.width, height: format.height, durationSeconds,
      preserveComposition: args.preserveOutputComposition,
      soundtrack, narration: narrationAudio,
      ...(narrationSubtitleScript && narrationAudio
        ? { subtitles: { script: narrationSubtitleScript } }
        : nativeSubtitleScript && (nativeCharacterDialoguePreserved || nativeVoiceoverPreserved)
        ? { subtitles: { script: nativeSubtitleScript, source: "native" as const } }
        : {}),
      // "Sans parole" must also remove unexpected provider speech; lowering
      // the native track to ambience would still leave audible voices.
      nativeAudioMode: nativeCharacterDialoguePreserved || nativeVoiceoverPreserved
        ? "dialogue"
        : "mute",
    };
    const composeCheckpointedVideo = async (input: Parameters<typeof composeOriginalAiVideo>[0]) => {
      const { signal, ...durableInput } = input;
      await args.onCompositionReady?.({
      input: durableInput,
      metadata: {
        provider: videoGateway.provider, model: videoGateway.model,
        provider_request_ids: providerRequestIds,
        ...(providerObservations.length ? { provider_observations: providerObservations } : {}),
        warnings: [...new Set([...videoGateway.warnings, ...pipelineWarnings])],
        estimated_cost_micro_usd: videoGateway.estimatedCostMicroUsd,
        prompt_version: activePromptVersion, prompt_sha256: promptHash,
        format: providerRequest.format, video_engine: providerRequest.videoEngine,
        video_resolution: providerRequest.videoResolution, creation_mode: providerRequest.creationMode,
        casting_variant_key: castingVariation?.key || null,
        native_character_dialogue_preserved: nativeCharacterDialoguePreserved,
        native_voiceover_preserved: nativeVoiceoverPreserved,
        ...(requiredVideoText ? { video_text_overlay_required: true } : {}),
        soundtrack: soundtrack ? { id: soundtrack.id, name: soundtrack.name, sha256: soundtrack.sha256 } : null,
        native_audio_mode: input.nativeAudioMode,
        narration_audio_present: Boolean(input.narration),
      },
      });
      return composeOriginalAiVideo({ ...durableInput, signal });
    };
    try {
      normalized = await measure("video_composition", () =>
        composeCheckpointedVideo({
          ...compositionInput,
          signal: args.signal,
        })
      );
    } catch (compositionError) {
      args.signal?.throwIfAborted();
      if (isAiMediaContentPolicyRejection(compositionError)) throw compositionError;
      if (requiredVideoText) throw new Error("ai_media_video_exact_text_composition_failed", { cause: compositionError });
      if (providerRequest.inputMode === "essential" || providerRequest.withNarration || characterDialogueRequested || providerRequest.withMusic) {
        const compositionDetails = safeAiMediaErrorDetails(compositionError)
          .map((detail) =>
            [detail.name, detail.code, detail.message]
              .filter(Boolean)
              .join(":")
          )
          .join(" <- ");
        throw new Error(
          `ai_media_essential_video_composition_failed:${compositionDetails}`,
          { cause: compositionError }
        );
      }
      const compositionMessage = String(
        (compositionError as { message?: unknown })?.message || compositionError
      );
      let effectiveCompositionError: unknown = compositionError;
      let naturalPaceFallbackSucceeded = false;

      // Si le TTS dépasse exceptionnellement la fenêtre malgré le budget de
      // mots réduit, conserver le montage, le texte, le logo et la musique.
      // Seule la voix est retirée : jamais de débit artificiellement accéléré,
      // jamais de phrase coupée et aucun nouvel appel coûteux au moteur vidéo.
      if (
        !characterDialogueRequested &&
        narrationAudio &&
        compositionMessage.includes("ai_narration_too_long_for_natural_pace")
      ) {
        try {
          normalized = await measure(
            "video_composition_without_overspeed_narration",
            () =>
              composeCheckpointedVideo({
                clips,
                overlays,
                width: format.width,
                height: format.height,
                durationSeconds,
                soundtrack,
                narration: null,
                nativeAudioMode: "mute",
                signal: args.signal,
              })
          );
          narration = null;
          narrationAudio = null;
          pipelineWarnings.push("narration_omitted_to_preserve_natural_pace");
          naturalPaceFallbackSucceeded = true;
        } catch (naturalPaceFallbackError) {
          args.signal?.throwIfAborted();
          if (isAiMediaContentPolicyRejection(naturalPaceFallbackError)) throw naturalPaceFallbackError;
          effectiveCompositionError = naturalPaceFallbackError;
        }
      }

      if (!naturalPaceFallbackSucceeded) {
        // Les pistes audio et l'habillage sont facultatifs. Si FFmpeg refuse
        // l'un de ces actifs, réassembler les mêmes clips en mode minimal évite
        // de rappeler Veo et préserve le rendu déjà payé.
        overlays = await renderMinimalOverlays();
        soundtrack = null;
        pipelineWarnings.push("video_enhancements_unavailable_video_continued");
        const nativeDialogueMissing = String(
          (effectiveCompositionError as { message?: unknown })?.message ||
            effectiveCompositionError
        ).includes("ai_original_video_native_dialogue_missing");
        let minimalNativeDialogueSucceeded = false;

        // Si seuls la musique ou l'habillage ont cassé, garder d'abord le vrai
        // dialogue Veo payé plutôt que de le remplacer inutilement par un TTS.
        if (nativeCharacterDialoguePreserved && !nativeDialogueMissing) {
          try {
            normalized = await measure(
              "video_composition_minimal_native_dialogue",
              () =>
                composeCheckpointedVideo({
                  clips,
                  overlays,
                  width: format.width,
                  height: format.height,
                  durationSeconds,
                  soundtrack: null,
                  narration: null,
                  nativeAudioMode: "dialogue",
                  signal: args.signal,
                })
            );
            minimalNativeDialogueSucceeded = true;
          } catch (compositionError) {
            args.signal?.throwIfAborted();
            if (isAiMediaContentPolicyRejection(compositionError)) throw compositionError;
          }
        }

        if (!minimalNativeDialogueSucceeded) {
          if (characterDialogueRequested) {
            // Sans piste native exploitable, un repli TTS sur une bouche déjà
            // animée serait trompeur et fatalement hors synchronisation. Livrer
            // le mouvement sans parole reste le seul repli audiovisuel honnête.
            narration = null;
            narrationAudio = null;
            pipelineWarnings.push(
              "identity_team_character_dialogue_unavailable_silent_motion",
              "video_audio_unavailable_video_continued"
            );
          } else {
            // Pour une vidéo classique, une narration potentiellement malformée
            // reste un embellissement facultatif et ne doit pas casser le rendu.
            narration = null;
            narrationAudio = null;
          }
          nativeCharacterDialoguePreserved = false;
          try {
            normalized = await measure("video_composition_fallback", () =>
              composeCheckpointedVideo({
                clips,
                overlays,
                width: format.width,
                height: format.height,
                durationSeconds,
                soundtrack: null,
                narration: narrationAudio,
                nativeAudioMode: "mute",
                signal: args.signal,
              })
            );
          } catch (fallbackCompositionError) {
            args.signal?.throwIfAborted();
            if (isAiMediaContentPolicyRejection(fallbackCompositionError)) throw fallbackCompositionError;
            if (!characterDialogueRequested) {
              throw fallbackCompositionError;
            }
            // Dernier repli honnête : le mouvement H264 reste livré. Toute parole
            // native inutilisable est coupée, sans lui substituer un TTS qui ne
            // pourrait pas suivre les mouvements de bouche déjà générés.
            narration = null;
            narrationAudio = null;
            pipelineWarnings.push(
              "identity_team_character_dialogue_fallback_silent_motion",
              "video_audio_unavailable_video_continued"
            );
            normalized = await measure(
              "video_composition_silent_fallback",
              () =>
                composeCheckpointedVideo({
                  clips,
                  overlays,
                  width: format.width,
                  height: format.height,
                  durationSeconds,
                  soundtrack: null,
                  narration: null,
                  nativeAudioMode: "mute",
                  signal: args.signal,
                })
            );
          }
        }
      }
    }
    model = [
      teamPrecompositionModel,
      videoGateway.model,
      narrationAudio?.model,
      "inrcy/video-composer-v7-edge-to-edge",
    ]
      .filter(Boolean)
      .join("+");
    const technicalFallbackEngine = readAiMediaVideoTechnicalFallbackEngine(videoGateway);
    videoEngineResult = technicalFallbackEngine || (videoGateway.provider.startsWith("inrcy-")
      ? "local_fallback"
      : providerRequest.videoEngine === "veo" &&
        videoGateway.provider.includes("google-gemini-omni")
      ? "veo_omni_fallback"
      : videoGateway.provider.includes("+")
      ? "omni_veo_fallback"
      : videoGateway.provider === "google-gemini-omni"
      ? "omni"
      : providerRequest.videoEngine || "veo");
    providerMetadata = {
      provider: videoGateway.provider,
      model: videoGateway.model,
      selected_video_engine: providerRequest.videoEngine,
      resolved_video_engine: technicalFallbackEngine || providerRequest.videoEngine,
      technical_fallback_used: Boolean(technicalFallbackEngine),
      agent_video_fallback_used: videoGateway.warnings.includes("inr_agent_veo_lite_fallback_to_grok_lite"),
      original_clip_count: videoGateway.clips.length,
      provider_request_ids: providerRequestIds,
      ...(providerObservations.length ? { provider_observations: providerObservations } : {}),
      estimated_cost_micro_usd: videoGateway.estimatedCostMicroUsd,
      warnings: Array.from(
        new Set([...videoGateway.warnings, ...pipelineWarnings])
      ),
      team_precomposition: teamPrecompositionMetadata,
      team_video_speech_mode: providerRequest.teamVideoSpeechMode,
      native_character_dialogue_preserved: nativeCharacterDialoguePreserved,
      native_voiceover_preserved: nativeVoiceoverPreserved,
      quality_assurance: {
        policy: "provider_output", blocking: false,
        native_dialogue: { version: 1, status: "not_requested" },
        native_voiceover: { version: 1, status: "not_requested" },
        final_video: { version: 1, status: "not_requested", blocking: false },
      },
      narration:
        nativeVoiceoverPreserved
          ? {
              enabled: true,
              delivery: "native",
              model: videoGateway.model,
              voice: providerRequest.narrationVoice,
              language: nativeVoiceoverNarration?.language || speechLanguage,
              ...(nativeVoiceoverNarration ? {word_count:nativeVoiceoverNarration.wordCount,script_source:nativeVoiceoverNarration.source,script_sha256:nativeVoiceoverNarration.sha256} : {script_source:"provider_auto"}),
            }
          : narration && narrationAudio
          ? {
              enabled: true,
              delivery: providerRequest.narrationVoiceMode === "provided" ? "voice_clone_tts" : nativeVoiceoverRequested ? "tts_fallback" : "tts",
              model: narrationAudio.model,
              voice: narrationAudio.voice,
              language: narration.language,
              word_count: narration.wordCount,
              script_source: narration.source,
              script_sha256: narration.sha256,
            }
          : { enabled: false },
    };
    } finally {
      await licensedAudio?.cleanup?.().catch(() => undefined);
    }
  }

  args.signal?.throwIfAborted();
  const generatedAt = new Date().toISOString();
  const item = await measure("media_persistence", () =>
    saveGeneratedAiMedia({
      accountId: args.accountId,
      authUserId: args.authUserId,
      jobId: args.jobId,
      // Le brief et la consigne ponctuelle servent uniquement au prompt en
      // mémoire. Leur texte n'est ni conservé dans les métadonnées, ni
      // réutilisé comme titre Médiathèque.
      title: buildAiMediaTitle("", providerRequest.kind),
      media: normalized,
      metadata: {
        provenance: {
          source: localFallbackUsed
            ? "inrcy_local_media_fallback"
            : providerRequest.kind === "video"
            ? "inrcy_original_ai_video_engine"
            : "inrcy_brand_image_engine",
          surface: providerRequest.source,
          prompt_version: activePromptVersion,
          creation_mode: providerRequest.creationMode || "guided",
          free_prompt_char_count: providerRequest.freePrompt?.length || 0,
          prompt_sha256: promptHash,
          casting_variant_key: castingVariation?.key || null,
          subject_source: providerRequest.subjectSource,
          ai_instruction_present: Boolean(providerRequest.aiInstruction),
          ai_instruction_char_count: providerRequest.aiInstruction.length,
          with_text: providerRequest.withText,
          text_keyword_count: providerRequest.textKeywords.length,
          with_music: providerRequest.withMusic,
          requested_soundtrack_id: providerRequest.soundtrackId || null,
          ...(providerRequest.soundtrackStartMs ? { requested_soundtrack_start_ms: providerRequest.soundtrackStartMs } : {}),
          with_narration: providerRequest.withNarration,
          narration_voice: providerRequest.narrationVoice,
          narration_voice_variant: providerRequest.narrationVoiceVariant,
          ...(providerRequest.withCharacterVoiceover ? { with_character_voiceover: true } : {}),
          narration_voice_mode: providerRequest.narrationVoiceMode || "ai",
          narration_voice_gender: providerRequest.narrationVoiceGender || "auto",
          format: providerRequest.format,
          typology: providerRequest.typology,
          visual_style: providerRequest.visualStyle,
          image_style: providerRequest.imageStyle,
          shot_type: providerRequest.shotType,
          people_mode: providerRequest.peopleMode,
          creativity: providerRequest.creativity,
          use_brand_colors: providerRequest.useBrandColors,
          ...(providerRequest.kind === "image" ? { branding_policy_version: AI_MEDIA_IMAGE_BRANDING_POLICY_VERSION } : {}),
          ...(isFreeCreation ? { business_dna_requested: providerRequest.useBusinessDna === true } : {}),
          ...(useFreeDna ? { business_dna_used: true, business_dna_contacts_policy: "only-when-requested", business_dna_identity_policy: "prompt-overrides-defaults" } : {}),
          logo_mode: providerRequest.logoMode,
          effective_logo_mode: effectiveLogoMode,
          video_engine: providerRequest.videoEngine,
          image_engine: providerRequest.imageEngine || (providerRequest.kind === "image" ? "openai" : null),
          video_resolution: providerRequest.videoResolution,
          credit_quote: quoteAiMediaRequest(args.accountId, args.request,
            args.request.kind === "image" ? { officialLogoIncluded: Boolean(officialLogo) } : undefined),
          team_video_mode: providerRequest.teamVideoMode,
          team_video_speech_mode: providerRequest.teamVideoSpeechMode,
          identity_mode: providerRequest.identityMode,
          video_character_mode: providerRequest.videoCharacterMode,
          identity_consent: providerRequest.identityConsent
            ? {
                granted: true,
                recorded_at: generatedAt,
                version: "inrcy-media-identity-consent-v1",
              }
            : null,
          duration_seconds: providerRequest.durationSeconds,
          ...(providerRequest.heygenVideoMode === "cinematic" ? { heygen_video_mode: "cinematic" } : {}),
          connect_scenes: providerRequest.connectScenes,
          inspiration_image_count: providerRequest.inspirationImages.length,
          exact_logo_applied: !nativeStudioVisualComposition && providerRequest.kind === "video" && Boolean(officialLogo),
          ...(nativeStudioVisualComposition ? { native_studio_visual_composition: true,
            native_logo_reference_supplied: Boolean(officialLogo), logo_application_method: officialLogo ? "native_provider" : "none" } : {}),
          ...(nativeHeygenVisualComposition ? { native_heygen_visual_composition: true,
            native_logo_reference_supplied: Boolean(officialLogo), logo_application_method: officialLogo ? "native_provider" : "none" } : {}),
          ...(providerRequest.kind === "image" ? { native_logo_reference_supplied: Boolean(officialLogo),
            logo_application_method: officialLogo ? "native_provider" : "none" } : {}),
          logo_version_applied: officialLogo ? brandKit.logoVersion : null,
          ...(providerRequest.kind === "image" && officialLogo ? { official_logo_source: "account_profile",
            official_logo_sha256: createHash("sha256").update(officialLogo).digest("hex") } : {}),
          exact_contact_composition_applied: false,
          deterministic_image_composition_applied: false,
          local_logo_composition_applied: false,
          profile_phone_display_requested: profilePhoneDisplayRequested,
          profile_phone_display_applied: profilePhoneDisplayRequested && Boolean(profilePhone),
          brand_palette_applied: isFreeCreation ? promptBrandColors : providerRequest.useBrandColors ? brandKit.colors : [],
          professional_library_images_used: 0,
          original_ai_video:
            providerRequest.kind === "video" && !localFallbackUsed,
          recent_publications_analyzed:
            generationContext.recentPublications.length,
          generated_at: generatedAt,
          active_account_id: args.accountId,
          actor_auth_user_id: args.authUserId,
          context_cache_source: generationContext.cacheSource,
        },
        output_spec: getAiMediaPromptOutputSpec(providerRequest),
        gateway: providerMetadata,
        soundtrack: soundtrack
          ? {
              id: soundtrack.id,
              name: soundtrack.name,
              file_name: soundtrack.fileName,
              duration_seconds: soundtrack.durationSeconds,
              ...(soundtrack.startMs ? { start_ms: soundtrack.startMs } : {}),
              license: soundtrack.license,
              ...(soundtrack.attribution ? { attribution: soundtrack.attribution } : {}),
              sha256: soundtrack.sha256,
              size_bytes: soundtrack.sizeBytes,
            }
          : null,
      },
    })
  );

  pipelineTimingsMs.total = roundedDurationMs(pipelineStartedAt);
  const completedPipelineTimings = { ...pipelineTimingsMs };
  console.info("[ai-media] generation pipeline completed", JSON.stringify({
    accountId: args.accountId,
    jobId: args.jobId,
    kind: providerRequest.kind,
    durationSeconds: providerRequest.durationSeconds || null,
    timingsMs: completedPipelineTimings,
  }));

  return {
    item,
    soundtrack: soundtrack
      ? { id: soundtrack.id, name: soundtrack.name, ...(soundtrack.startMs ? { startMs: soundtrack.startMs } : {}) }
      : null,
    model,
    videoEngineResult,
    promptVersion: activePromptVersion,
    promptSha256: promptHash,
    castingVariantKey: castingVariation?.key || null,
    pipelineTimingsMs: completedPipelineTimings,
  };
}
