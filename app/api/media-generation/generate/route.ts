import { after, NextResponse } from "next/server";
import { setTimeout as delay } from "node:timers/promises";
import { isAiVideoProviderPending } from "@/lib/aiMediaPendingVideo";

import {
  AiGatewayAccountLimitError,
  AiGatewayGuardUnavailableError,
} from "@/lib/aiGatewayAccountGuard";
import {
  AiMediaRequestValidationError,
  AI_MEDIA_GENERATION_MAX_BODY_BYTES,
  normalizeAiMediaGenerationRequest,
  isEpidemicSoundtrackId,
  type AiMediaLibraryPickerItem,
  type AiMediaGenerationRequest,
  type AiMediaSoundtrackResponse,
} from "@/lib/aiMediaGenerationContracts";
import { classifyAiMediaGenerationError, getAiMediaGenerationPublicError } from "@/lib/aiMediaGenerationPublicErrors";
import { AI_MEDIA_PROMPT_VERSION } from "@/lib/aiMediaGenerationPrompt";
import { AI_MEDIA_DIRECT_VIDEO_PROMPT_VERSION } from "@/lib/aiMediaDirectVideoPipeline";
import { AI_MEDIA_FREE_PROMPT_VERSION, assertAiMediaFreeExactNarrationFits, assertDirectWanFlashBudget } from "@/lib/aiMediaFreeGenerationPrompt";
import type { PreparedAiMediaNarrationVoice } from "@/lib/aiMediaNarrationVoicePreflight";
import {
  AiMediaGenerationQuotaError,
  completeAiMediaGeneration,
  createAiMediaRequestFingerprint,
  failAiMediaGeneration,
  getAiMediaQuotaSnapshot,
  reserveAiMediaGeneration,
} from "@/lib/aiMediaGenerationQuota";
import {
  AI_MEDIA_ADMIN_LIMIT_OVERRIDE,
  presentAiMediaQuota,
  presentAiMediaQuotaCounter,
} from "@/lib/aiMediaQuotaPresentation";
import { isAdminUserForAi } from "@/lib/aiUsageQuota";
import { generateAndSaveAiMedia } from "@/lib/aiMediaGenerationServer";
import {
  persistAiMediaCompositionCheckpoint, releaseAiMediaCompositionCheckpoint,
  finishAiMediaCompositionCheckpoint, hasAiMediaCompositionCheckpoint, startPendingAiMediaVideoAnchor,
  abandonPendingHeygenVoicePreparation,
} from "@/lib/aiMediaCompositionRecovery";
import { safeAiMediaErrorDetails, safeAiMediaErrorMessage } from "@/lib/aiMediaSensitiveText";
import { getAiMediaNativeDialogueQaFailureMetadata } from "@/lib/aiMediaNativeDialogueQa";
import {
  getExistingGeneratedAiMedia,
  getExistingGeneratedAiMediaContext,
  getPersistedGeneratedAiMediaId,
} from "@/lib/aiGeneratedMediaRegistry";
import {
  getDashboardEditionForAccountId,
} from "@/lib/dashboardEditionServer";
import type { DashboardEdition } from "@/lib/dashboardEdition";
import type { AiMediaVideoDurationLimit } from "@/lib/aiMediaGenerationQuotaPolicy";
import { getAiMediaVideoEntitlement } from "@/lib/aiMediaVideoEntitlementServer";
import { getCurrentInrcyAccountScope } from "@/lib/multicompte/server";
import { enforceRateLimit } from "@/lib/rateLimit";
import { assertAiMediaCreditQuote, quoteAiMediaRequest, getAiMediaNewGenerationIssue } from "@/lib/aiMediaCreditQuoteServer";
import { loadAiMediaImageBrandContext, withAiMediaImageLogoInput } from "@/lib/aiMediaImageBrandContextServer";
import type { AiMediaGenerationServerResult } from "@/lib/aiMediaGenerationServer";
import {
  AI_MEDIA_GENERATION_STREAM_TYPE, acceptsAiMediaGenerationStream, createAiMediaBillingGate,
  type AiMediaGenerationEvent,
} from "@/lib/aiMediaGenerationTransport";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Maximum actuel d'une Function Vercel avec Fluid Compute. Le budget interne
// conserve ensuite une marge pour FFmpeg, Storage et la finalisation SQL.
export const maxDuration = 800;

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store, max-age=0" };
// Chaque image d'inspiration est compressée sous 560 ko par le navigateur.
// Cinq images encodées en base64, le brief et l'enveloppe JSON restent ainsi
// sous cette limite, avant tout appel payant.
const MAX_BODY_BYTES = AI_MEDIA_GENERATION_MAX_BODY_BYTES;
const IDENTITY_REFERENCE_SET_ID_PATTERN =
  /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|identity-\d{10,16}-[a-z0-9]{8,16})$/i;

function serverTimingHeader(timings: Record<string, number>) {
  return Object.entries(timings)
    .filter(([, duration]) => Number.isFinite(duration) && duration >= 0)
    .map(([stage, duration]) =>
      `${stage.replace(/[^a-z0-9_-]/gi, "_")};dur=${Math.round(duration)}`,
    )
    .join(", ");
}

type RouteContext = {
  accountId: string;
  authUserId: string;
  requestId: string | null;
  jobId: string | null;
};

function jsonError(args: {
  status: number;
  code: string;
  message: string;
  quota?: unknown;
  retryAfterSeconds?: number;
}) {
  return NextResponse.json(
    {
      ok: false,
      code: args.code,
      error: args.message,
      ...(typeof args.quota === "undefined" ? {} : { quota: args.quota }),
    },
    {
      status: args.status,
      headers: {
        ...NO_STORE_HEADERS,
        ...(args.retryAfterSeconds
          ? { "Retry-After": String(args.retryAfterSeconds) }
          : {}),
      },
    },
  );
}

function safeFailureDetails(error: unknown) {
  const { code, message } = getAiMediaGenerationPublicError(error);
  return { code, message };
}

function publicGenerationError(error: unknown) {
  // Preserve the quota contract, including account ownership and idempotency errors.
  if (error instanceof AiMediaGenerationQuotaError) {
    return jsonError({ status: error.httpStatus, code: error.code, message: error.message });
  }
  const classified = classifyAiMediaGenerationError(error);
  if (error instanceof AiMediaRequestValidationError && (!classified || classified.code === "AI_MEDIA_INVALID_REQUEST")) {
    return jsonError({ status: 400, code: error.code, message: error.message });
  }
  if (error instanceof AiGatewayAccountLimitError || error instanceof AiGatewayGuardUnavailableError) {
    const failure = getAiMediaGenerationPublicError(error);
    return jsonError({ ...failure, retryAfterSeconds: error.retryAfterSeconds ?? failure.retryAfterSeconds });
  }
  return jsonError(classified ?? getAiMediaGenerationPublicError(error));
}

async function readRequestBody(request: Request) {
  const declaredLength = Number(request.headers.get("content-length") || 0);
  if (declaredLength > MAX_BODY_BYTES) {
    throw new AiMediaRequestValidationError("Demande de média trop volumineuse.");
  }
  let rawBody = "";
  try {
    rawBody = await request.text();
  } catch {
    throw new AiMediaRequestValidationError("Corps JSON invalide.");
  }
  if (Buffer.byteLength(rawBody, "utf8") > MAX_BODY_BYTES) {
    throw new AiMediaRequestValidationError("Demande de média trop volumineuse.");
  }
  try {
    return JSON.parse(rawBody);
  } catch {
    throw new AiMediaRequestValidationError("Corps JSON invalide.");
  }
}

// A signed Sites receipt may be reused on retries. Its body is inspected before
// choosing a limiter, so bound the actual stream, including requests without Content-Length.
async function readSiteImageGrantBody(request: Request): Promise<unknown> {
  const maximum = 48 * 1024; // Includes a 6,000-character prompt even with JSON escapes.
  const tooLarge = () => new AiMediaRequestValidationError("Demande de média trop volumineuse.");
  if (Number(request.headers.get("content-length")) > maximum) throw tooLarge();
  const reader = request.body?.getReader();
  if (!reader) throw new AiMediaRequestValidationError("Corps JSON invalide.");
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maximum) {
        void reader.cancel().catch(() => undefined);
        throw tooLarge();
      }
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks, bytes).toString("utf8"));
  } catch (issue) {
    if (issue instanceof AiMediaRequestValidationError) throw issue;
    throw new AiMediaRequestValidationError("Corps JSON invalide.");
  } finally { reader.releaseLock(); }
}

function generationFingerprint(request: AiMediaGenerationRequest) {
  return createAiMediaRequestFingerprint({
    contract: "inrcy-ai-media-generation-v13-structured-studio",
    promptVersion: request.creationMode === "free"
      ? request.kind === "video" ? AI_MEDIA_DIRECT_VIDEO_PROMPT_VERSION : AI_MEDIA_FREE_PROMPT_VERSION
      : AI_MEDIA_PROMPT_VERSION,
    creationMode: request.creationMode || "guided",
    freePrompt: request.creationMode === "free" ? request.freePrompt : undefined,
    ...(request.creationMode === "free" && request.kind === "image" && request.publicationSubject ? { publicationSubject: request.publicationSubject } : {}),
    spokenScript: request.creationMode === "free" && request.kind === "video" ? request.spokenScript : undefined,
    ...(request.exactDialogue !== undefined ? { exactDialogue: request.exactDialogue } : {}),
    ...(request.withCharacterVoiceover === true ? { withCharacterVoiceover: true } : {}),
    ...(request.requireExplicitCharacterVoiceGender === true ? { requireExplicitCharacterVoiceGender: true } : {}),
    ...(request.creationMode === "free" && request.kind === "video" && request.withSubtitles ? { withSubtitles: true } : {}),
    ...(request.creationMode === "free" && request.useBusinessDna ? { useBusinessDna: true } : {}),
    operation: request.operation || "generate",
    inputMode: request.inputMode || "legacy",
    generationMode: request.generationMode,
    peopleCriterion: request.peopleCriterion,
    settingCriterion: request.settingCriterion,
    focusCriterion: request.focusCriterion,
    modificationSourceWidth: request.modificationSourceWidth,
    modificationSourceHeight: request.modificationSourceHeight,
    kind: request.kind,
    subjectSource: request.subjectSource,
    idea: request.idea,
    aiInstruction: request.aiInstruction,
    textMode: request.textMode,
    exactText: request.exactText,
    videoTextPosition: request.videoTextPosition,
    imageTextPosition: request.kind === "image" && request.imageTextPosition !== undefined ? request.withText ? request.imageTextPosition : "bottom" : undefined,
    withText: request.withText,
    textKeywords: request.textKeywords,
    withMusic: request.withMusic,
    // Omitted for Auto so retries of pre-selection requests retain their digest.
    ...(request.withMusic && request.soundtrackId ? { soundtrackId: request.soundtrackId } : {}),
    ...(request.withMusic && request.soundtrackId && request.soundtrackStartMs ? { soundtrackStartMs: request.soundtrackStartMs } : {}),
    withNarration: request.withNarration,
    narrationVoice: request.narrationVoice,
    narrationVoiceVariant: request.narrationVoiceVariant,
    ...(request.characterVoiceGender ? { characterVoiceGender: request.characterVoiceGender } : {}),
    ...(request.characterVoiceVariant ? { characterVoiceVariant: request.characterVoiceVariant } : {}),
    ...(request.narrationVoiceMode === "provided" ? {
      narrationVoiceMode: "provided", narrationVoiceSample: request.narrationVoiceSample?.path,
      narrationVoiceConsent: request.narrationVoiceConsent === true, narrationVoiceGender: request.narrationVoiceGender || "auto",
    } : {}),
    format: request.format,
    typology: request.typology,
    visualStyle: request.visualStyle,
    visualDirection: request.visualDirection,
    imagePurpose: request.imagePurpose,
    imageStyle: request.imageStyle,
    shotType: request.shotType,
    peopleMode: request.peopleMode,
    creativity: request.creativity,
    useBrandColors: request.useBrandColors,
    logoMode: request.logoMode,
    videoEngine: request.videoEngine,
    ...(request.heygenVideoMode === "cinematic" ? { heygenVideoMode: "cinematic" } : {}),
    imageEngine: request.imageEngine,
    videoResolution: request.videoResolution,
    creditTariffVersion: request.creditTariffVersion,
    expectedCredits: request.expectedCredits,
    creditQuoteId: request.creditQuoteId,
    identityMode: request.identityMode,
    videoCharacterMode: request.videoCharacterMode,
    identityConsent: request.identityConsent,
    teamVideoMode: request.teamVideoMode,
    teamVideoSpeechMode: request.teamVideoSpeechMode,
    teamVideoVeoConsent: request.teamVideoVeoConsent,
    teamVideoProviderConsent: request.teamVideoProviderConsent,
    identityReferenceSetId: request.identityReferenceSetId,
    durationSeconds: request.durationSeconds,
    sceneMode: request.sceneMode,
    connectScenes: request.connectScenes,
    // Ne jamais persister une empreinte dérivée des photos. Ces descripteurs
    // non biométriques suffisent au contrôle de forme de l'idempotence.
    inspirationImages: request.inspirationImages.map((image) => ({
      mimeType: image.mimeType,
      encodedLength: image.data.length,
      role: image.role || null,
      usage: image.usage || null,
      characterIndex: image.characterIndex || null,
      ...(image.characterName ? { characterName: image.characterName } : {}),
      ...(image.voiceMode !== "provided" ? {
        ...(image.aiVoiceGender ? { aiVoiceGender: image.aiVoiceGender } : {}),
        ...(image.aiVoiceVariant ? { aiVoiceVariant: image.aiVoiceVariant } : {}),
      } : {}),
      ...(image.voiceMode === "provided" && image.voiceSample ? {
        voiceMode: "provided", voiceReferencePath: image.voiceSample.path,
      } : {}),
    })),
    source: request.source,
  });
}

function assertDraftContractVersion(value: unknown): Record<string, unknown> {
  const body =
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  if (!body || (body.contractVersion !== 3 && body.contractVersion !== 4)) {
    throw new AiMediaRequestValidationError(
      "Cette version de l’outil média n’est plus compatible. Actualisez la page avant de relancer.",
    );
  }
  if (body.contractVersion === 3) {
    // Un ancien onglet v3 ne possède ni l'attestation ni l'identifiant opaque
    // du contrat actuel. Ses références sont donc toujours ignorées, même si
    // un booléen historique `identityConsent` est présent.
    return {
      ...body,
      identityMode: "auto",
      videoCharacterMode: "auto",
      inspirationImages: [],
      identityConsent: false,
      teamVideoMode: "montage",
      teamVideoSpeechMode: "voiceover",
      teamVideoVeoConsent: false,
      identityReferenceSetId: "",
    };
  }
  const operation = body.operation === "modify" ? "modify" : "generate";
  // En mode Modifier, l'unique image fournie est le canvas source, pas une
  // référence biométrique destinée à composer une nouvelle scène. Elle ne
  // possède donc volontairement aucun `identityReferenceSetId`. Neutraliser
  // ici les champs d'identité empêche aussi un payload détourné de transformer
  // silencieusement cette source en référence de personne.
  if (operation === "modify") {
    return {
      ...body,
      identityMode: "auto",
      videoCharacterMode: "auto",
      identityConsent: false,
      identityReferenceSetId: "",
    };
  }
  if (Array.isArray(body.inspirationImages) && body.inspirationImages.length) {
    const referenceSetId = String(body.identityReferenceSetId || "").trim();
    if (!IDENTITY_REFERENCE_SET_ID_PATTERN.test(referenceSetId)) {
      throw new AiMediaRequestValidationError(
        "Le jeu de références d’identité est invalide. Retirez puis ajoutez de nouveau les médias avant de relancer.",
      );
    }
  }
  return body;
}

type GenerationExecutionOptions = {
  current: NonNullable<Awaited<ReturnType<typeof getCurrentInrcyAccountScope>>>;
  signal: AbortSignal;
  deadlineAt: number;
  onBillingStarted: () => void | Promise<void>;
};

async function executeGenerate(request: Request, options: GenerationExecutionOptions) {
  const routeStartedAt = performance.now();
  // Anchor to POST entry, so authentication and private-reference preflight
  // cannot silently extend the platform's 800s invocation window.
  const remainingMs = options.deadlineAt - Date.now();
  const executionSignal = remainingMs > 0
    ? AbortSignal.any([options.signal, AbortSignal.timeout(remainingMs)])
    : AbortSignal.abort(new Error("ai_media_generation_deadline"));
  const context: RouteContext = {
    accountId: "",
    authUserId: "",
    requestId: null,
    jobId: null,
  };
  let quotaReserved = false;
  let quotaCompleted = false;
  let mediaPersisted = false;
  let persistedMediaId: string | null = null;
  let persistedItem: AiMediaLibraryPickerItem | null = null;
  let persistedSoundtrack: AiMediaSoundtrackResponse | null = null;
  let persistedVideoEngineResult: AiMediaGenerationServerResult["videoEngineResult"] = null;
  let compositionCheckpoint: Awaited<ReturnType<typeof persistAiMediaCompositionCheckpoint>> | null = null;
  let compositionCheckpointAttempted = false;
  let pendingComposition: Parameters<typeof persistAiMediaCompositionCheckpoint>[0] | null = null;
  // This state is assigned by onCompositionReady, outside TypeScript's local control flow.
  const readPendingComposition = (): Parameters<typeof persistAiMediaCompositionCheckpoint>[0] | null => pendingComposition;
  let pendingCheckpointRecorded = false;
  let accountEdition: DashboardEdition | null = null;
  let videoMaxDurationSeconds: AiMediaVideoDurationLimit = 30;
  let adminUnlimited = false;

  try {
    const current = options.current;
    context.accountId = current.scope.activeUserId;
    context.authUserId = current.scope.authUserId;
    executionSignal.throwIfAborted();
    const grantHeader = request.headers.get("X-Inrcy-Site-Image-Grant");
    let preparedBody: unknown;
    let preparedBodyError: unknown;
    let siteImage = false;
    if (grantHeader) {
      const { verifiedSiteImageGrantHash, siteImageGrantBodyHash } = await import("@/lib/sites/siteImageGrant");
      const expected = verifiedSiteImageGrantHash(context.accountId, grantHeader);
      if (expected) {
        try {
          preparedBody = await readSiteImageGrantBody(request);
          siteImage = siteImageGrantBodyHash(preparedBody) === expected;
        } catch (issue) { preparedBodyError = issue; }
      }
    }
    // Ces trois lectures sont indépendantes. Les lancer ensemble supprime deux
    // allers-retours séquentiels avant même l'appel au moteur image ou vidéo.
    const [resolvedAdminUnlimited, rateLimited, edition] = await Promise.all([
      isAdminUserForAi(current.supabase, context.authUserId),
      enforceRateLimit({
        name: siteImage ? "site_image_generation" : "ai_media_generation",
        identifier: context.accountId,
        limit: siteImage ? 40 : 12,
        fallbackLimit: siteImage ? 32 : 4,
        window: "10 m",
        failClosed: true,
        code: "ai_media_generation_burst",
      }),
      getDashboardEditionForAccountId(context.accountId),
    ]);
    adminUnlimited = resolvedAdminUnlimited;
    accountEdition = edition;
    if (rateLimited) return rateLimited;

    if (preparedBodyError) throw preparedBodyError;
    const requestBody = preparedBody === undefined ? await readRequestBody(request) : preparedBody;
    // Le contrat v1 sauvegardait immédiatement le résultat. Le refuser avant
    // toute réservation empêche un ancien onglet de contourner la validation.
    const compatibleRequestBody = assertDraftContractVersion(requestBody);
    const normalizedRequest = normalizeAiMediaGenerationRequest(
      compatibleRequestBody,
    );
    context.requestId = normalizedRequest.requestId;
    if (grantHeader || request.headers.get("X-Inrcy-Site-Image-Recovery") === "1") {
      // Older Sites preparations have already disclosed a Studio price. Only a
      // matching wallet job proves that price was accepted before the switch.
      if (grantHeader && !siteImage) return jsonError({status:400,code:"SITE_INVALID_REQUEST",message:"Préparation d’image invalide."});
      const {supabaseAdmin}=await import("@/lib/supabaseAdmin");
      const old=await supabaseAdmin.from("ai_media_generation_jobs")
        .select("id,status,request_fingerprint,media_kind,surface,quota_unit,quota_amount")
        .eq("account_id",context.accountId).eq("request_key",normalizedRequest.requestId).maybeSingle();
      if (old.error) return jsonError({status:503,code:"AI_MEDIA_STATUS_UNAVAILABLE",message:"L’état de la demande est indisponible."});
      const prior=old.data;
      if (!prior || prior.request_fingerprint!==generationFingerprint(normalizedRequest) || prior.media_kind!=="image"
        || prior.surface!=="studio" || prior.quota_unit!=="credit" || prior.quota_amount!==normalizedRequest.expectedCredits)
        return jsonError({status:409,code:"SITE_IMAGE_QUOTE_CHANGED",message:"Préparez cette image avec le forfait Site Web actuel."});
      const result=await getExistingGeneratedAiMediaContext({accountId:context.accountId,jobId:prior.id});
      if (prior.status==="completed" && result) return NextResponse.json({ok:true,...result,replayed:true},{headers:NO_STORE_HEADERS});
      const closed=["completed","failed","expired"].includes(prior.status);
      return jsonError({status:409,code:closed?"AI_MEDIA_REQUEST_ALREADY_CLOSED":"AI_MEDIA_GENERATION_IN_PROGRESS",message:closed?"Cette tentative est terminée.":"La demande existante est en cours."});
    }
    const newGenerationIssue = getAiMediaNewGenerationIssue(normalizedRequest);
    if (newGenerationIssue) {
      // The old engine can identify an existing attempt, but cannot create one.
      // Never reserve merely to discover a replay or reconstruct its old quote.
      const { supabaseAdmin } = await import("@/lib/supabaseAdmin");
      const previous = await supabaseAdmin.from("ai_media_generation_jobs")
        .select("id,status,request_fingerprint,media_kind,surface,quota_unit,quota_amount")
        .eq("account_id", context.accountId).eq("request_key", normalizedRequest.requestId).maybeSingle();
      if (previous.error) return jsonError({ status: 503, code: "AI_MEDIA_STATUS_UNAVAILABLE", message: "La vérification de la tentative existante est momentanément indisponible." });
      const job = previous.data;
      if (!job) return jsonError(newGenerationIssue);
      if (job.request_fingerprint !== generationFingerprint(normalizedRequest) || job.media_kind !== normalizedRequest.kind ||
          job.surface !== normalizedRequest.source || job.quota_unit !== "credit" || job.quota_amount !== normalizedRequest.expectedCredits) {
        return jsonError({ status: 409, code: "AI_MEDIA_IDEMPOTENCY_CONFLICT", message: "Cette clé de tentative est déjà associée à une autre demande." });
      }
      if (job.status === "completed") {
        // Keep context.jobId unset: a failed read must never enter compensation
        // or financial finalization for this already existing historical job.
        const saved = await getExistingGeneratedAiMediaContext({ accountId: context.accountId, jobId: job.id });
        if (saved) return NextResponse.json({ ok: true, status: "completed", ...saved, format: normalizedRequest.format,
          soundtrack: null, videoEngineResult: null, creditsUsed: job.quota_amount, recovered: true, replayed: true,
        }, { headers: NO_STORE_HEADERS });
      }
      const closed = ["completed", "failed", "expired"].includes(job.status);
      if (!closed && !["reserved", "processing"].includes(job.status)) {
        return jsonError({ status: 503, code: "AI_MEDIA_STATUS_UNAVAILABLE", message: "La vérification de la tentative existante est momentanément indisponible." });
      }
      return jsonError({ status: 409, code: closed ? "AI_MEDIA_REQUEST_ALREADY_CLOSED" : "AI_MEDIA_GENERATION_IN_PROGRESS",
        message: closed ? "Cette tentative est terminée. Relancez avec une nouvelle demande." : "Cette génération est déjà en cours.",
        retryAfterSeconds: closed ? undefined : 5 });
    }
    let preparedNarrationVoice: PreparedAiMediaNarrationVoice | null = null;
    if (normalizedRequest.narrationVoiceMode === "provided") {
      const { isAiMediaVoiceCloneConfigured, supportsAiMediaClonedNarrationLanguage } = await import("@/lib/aiMediaNarrationVoiceClone");
      if (!isAiMediaVoiceCloneConfigured()) return jsonError({ status: 503, code: "AI_MEDIA_VOICE_CLONE_UNAVAILABLE", message: "La synthèse avec votre voix est momentanément indisponible. Votre vocal est conservé." });
      const { preflightAiMediaNarrationVoice, resolveAiMediaNarrationVoiceLanguage } = await import("@/lib/aiMediaNarrationVoicePreflight");
      const [voiceProfile, voiceBusiness] = await Promise.all([
        current.supabase.from("profiles").select("*").eq("user_id", context.accountId).maybeSingle(),
        current.supabase.from("business_profiles").select("*").eq("user_id", context.accountId).order("updated_at", { ascending: false }).limit(1).maybeSingle(),
      ]);
      if (voiceProfile.error || voiceBusiness.error) throw new AiMediaRequestValidationError("La langue de narration n’a pas pu être vérifiée. Réessayez dans quelques instants ; aucun crédit n’a été réservé.");
      const language = resolveAiMediaNarrationVoiceLanguage({ profile: voiceProfile.data, business: voiceBusiness.data, request: normalizedRequest });
      if (!supportsAiMediaClonedNarrationLanguage(language)) throw new AiMediaRequestValidationError("La synthèse avec votre voix n’est pas disponible dans cette langue. Choisissez une autre langue de narration.");
      preparedNarrationVoice = await preflightAiMediaNarrationVoice({
        accountId: context.accountId, sample: normalizedRequest.narrationVoiceSample,
        consent: normalizedRequest.narrationVoiceConsent, signal: executionSignal, language,
      });
    }

    try {
      assertAiMediaFreeExactNarrationFits(normalizedRequest);
      assertDirectWanFlashBudget(normalizedRequest);
    }
    catch (error) {
      if (error instanceof AiMediaRequestValidationError ||
          classifyAiMediaGenerationError(error)?.code === "AI_MEDIA_VIDEO_INSTRUCTION_TOO_COMPLEX") return publicGenerationError(error);
      throw error;
    }

    // Une image n'a aucune durée vidéo à autoriser. Éviter cette lecture
    // Supabase sur son chemin critique raccourcit chaque génération d'image.
    if (normalizedRequest.kind === "video") {
      const videoEntitlement = await getAiMediaVideoEntitlement({
        accountId: context.accountId,
        edition,
      });
      videoMaxDurationSeconds = adminUnlimited
        ? 30
        : videoEntitlement.maxDurationSeconds;
    }
    if (
      normalizedRequest.kind === "video" &&
      (normalizedRequest.durationSeconds || 16) > videoMaxDurationSeconds
    ) {
      const quota = await getAiMediaQuotaSnapshot({
        accountId: context.accountId,
        actorAuthUserId: context.authUserId,
        edition,
      }).catch(() => null);
      return jsonError({
        status: 403,
        code: "AI_MEDIA_VIDEO_DURATION_NOT_ALLOWED",
        message: `Cet établissement autorise actuellement les vidéos jusqu’à ${videoMaxDurationSeconds} secondes.`,
        quota: quota
          ? presentAiMediaQuota(quota, false, videoMaxDurationSeconds)
          : undefined,
      });
    }
    const identityConsentRecordedAt = normalizedRequest.identityConsent
      ? new Date().toISOString()
      : null;
    let quote: ReturnType<typeof quoteAiMediaRequest>;
    try {
      const imageInput = normalizedRequest.kind === "image" ? withAiMediaImageLogoInput(normalizedRequest,
        await loadAiMediaImageBrandContext({ supabase: current.supabase, accountId: context.accountId, edition })) : undefined;
      quote = quoteAiMediaRequest(context.accountId, normalizedRequest, imageInput);
    } catch (error) {
      if (error instanceof TypeError && "code" in error && typeof error.code === "string" && /^AI_MEDIA_VIDEO_(?:CREDIT_RATE_LIMIT|RESOLUTION_UNSUPPORTED|REFERENCE_COUNT_INVALID|CHARACTER_VOICE_COUNT_INVALID|VOICE_ENGINE_UNSUPPORTED|PHOTO_REQUIRED|REFERENCES_UNSUPPORTED|REFERENCE_LIMIT|REFERENCE_DURATION_UNSUPPORTED)$/.test(error.code)) {
        return jsonError({ status: 400, code: error.code, message: error.message });
      }
      throw new AiMediaRequestValidationError("Ces paramètres ne sont pas disponibles pour le moteur choisi. Actualisez le devis ou choisissez une autre durée.");
    }
    if (!assertAiMediaCreditQuote(normalizedRequest, quote)) {
      return jsonError({ status: 409, code: "AI_MEDIA_CREDIT_QUOTE_CHANGED", message: "Le devis a changé. Actualisez le coût en crédits avant de générer." });
    }
    const wallet = await getAiMediaQuotaSnapshot({ accountId: context.accountId, actorAuthUserId: context.authUserId, edition });
    if (!wallet.creditsReady) {
      return jsonError({ status: 503, code: "AI_MEDIA_CREDITS_NOT_READY", message: "Le portefeuille de crédits média doit être activé avant la génération." });
    }
    if (normalizedRequest.soundtrackId && isEpidemicSoundtrackId(normalizedRequest.soundtrackId)) {
      try {
        const { assertEpidemicSelection } = await import("@/lib/epidemicAudio");
        await assertEpidemicSelection(context.accountId, normalizedRequest.soundtrackId, context.authUserId);
      } catch {
        return jsonError({ status: 400, code: "AI_MEDIA_SOUNDTRACK_UNAVAILABLE",
          message: "Cette musique Epidemic Sound est indisponible pour cet établissement. Vérifiez la licence ou choisissez un autre titre. Aucun crédit Studio n’a été réservé." });
      }
    }
    executionSignal.throwIfAborted();
    const reservation = await reserveAiMediaGeneration({
      accountId: context.accountId,
      actorAuthUserId: context.authUserId,
      requestKey: normalizedRequest.requestId,
      requestFingerprint: generationFingerprint(normalizedRequest),
      mediaKind: normalizedRequest.kind,
      surface: normalizedRequest.source,
      edition,
      reservationTtlSeconds: normalizedRequest.kind === "video" ? 3_600 : 900,
      quotaUnit: "credit",
      quotaAmount: quote.totalCredits,
      limitOverride: adminUnlimited
        ? AI_MEDIA_ADMIN_LIMIT_OVERRIDE
        : undefined,
      metadata: {
        credit_tariff_version: quote.tariffVersion,
        credit_quote_id: quote.quoteId,
        credit_amount: quote.totalCredits,
        credit_breakdown: quote.breakdown,
        image_engine: normalizedRequest.imageEngine,
        video_resolution: normalizedRequest.videoResolution,
        admin_unlimited: adminUnlimited,
        source: normalizedRequest.source,
        prompt_version: normalizedRequest.creationMode === "free" ? AI_MEDIA_FREE_PROMPT_VERSION : AI_MEDIA_PROMPT_VERSION,
        free_prompt_char_count: normalizedRequest.freePrompt?.length || 0,
        spoken_script_char_count: normalizedRequest.spokenScript?.length || 0,
        subject_source: normalizedRequest.subjectSource,
        ai_instruction_present: Boolean(normalizedRequest.aiInstruction),
        ai_instruction_char_count: normalizedRequest.aiInstruction.length,
        with_text: normalizedRequest.withText,
        ...(normalizedRequest.videoTextPosition ? { video_text_position: normalizedRequest.videoTextPosition } : {}),
        ...(normalizedRequest.imageTextPosition ? { image_text_position: normalizedRequest.imageTextPosition } : {}),
        text_keyword_count: normalizedRequest.textKeywords.length,
        with_music: normalizedRequest.withMusic,
        requested_soundtrack_id: normalizedRequest.soundtrackId || null,
        ...(normalizedRequest.soundtrackStartMs ? { requested_soundtrack_start_ms: normalizedRequest.soundtrackStartMs } : {}),
        with_narration: normalizedRequest.withNarration,
        narration_voice: normalizedRequest.narrationVoice,
        narration_voice_variant: normalizedRequest.narrationVoiceVariant,
        ...(normalizedRequest.withCharacterVoiceover ? { with_character_voiceover: true } : {}),
        narration_voice_mode: normalizedRequest.narrationVoiceMode || "ai",
        narration_voice_gender: normalizedRequest.narrationVoiceGender || "auto",
        character_voice_gender: normalizedRequest.characterVoiceGender || null,
        character_voice_variant: normalizedRequest.characterVoiceVariant || null,
        character_ai_voices: normalizedRequest.inspirationImages.filter(image => image.role === "character" && image.voiceMode !== "provided" && image.aiVoiceGender).map(image => ({ character_index: image.characterIndex, gender: image.aiVoiceGender, variant: image.aiVoiceVariant || null })),
        narration_voice_consent_recorded_at: normalizedRequest.narrationVoiceConsent ? new Date().toISOString() : null,
        format: normalizedRequest.format,
        typology: normalizedRequest.typology,
        visual_style: normalizedRequest.visualStyle,
        image_style: normalizedRequest.imageStyle,
        shot_type: normalizedRequest.shotType,
        people_mode: normalizedRequest.peopleMode,
        creativity: normalizedRequest.creativity,
        use_brand_colors: normalizedRequest.useBrandColors,
        logo_mode: normalizedRequest.logoMode,
        video_engine: normalizedRequest.videoEngine,
        identity_mode: normalizedRequest.identityMode,
        video_character_mode: normalizedRequest.videoCharacterMode,
        identity_consent: normalizedRequest.identityConsent
          ? {
              granted: true,
              recorded_at: identityConsentRecordedAt,
              version: "inrcy-media-identity-consent-v1",
            }
          : null,
        team_video_mode: normalizedRequest.teamVideoMode,
        team_video_speech_mode: normalizedRequest.teamVideoSpeechMode,
        duration_seconds: normalizedRequest.durationSeconds,
        inspiration_image_count: normalizedRequest.inspirationImages.length,
      },
    });

    if (reservation.outcome === "premium_required") {
      return jsonError({
        status: 503,
        code: "AI_MEDIA_STUDIO_DISABLED",
        message:
          "La génération de média est momentanément indisponible pour cet établissement.",
        quota: presentAiMediaQuotaCounter(
          reservation.quota,
          adminUnlimited,
        ),
      });
    }
    if (reservation.outcome === "quota_reached") {
      return jsonError({
        status: 429,
        code: "AI_MEDIA_QUOTA_REACHED",
        message: `Crédits média insuffisants : ${reservation.quota.remaining} disponibles, ${quote.totalCredits} nécessaires.`,
        quota: presentAiMediaQuotaCounter(
          reservation.quota,
          adminUnlimited,
        ),
      });
    }

    context.jobId = reservation.jobId;
    if (!context.jobId) {
      throw new Error("ai_media_reservation_without_job");
    }

    if (reservation.outcome === "replayed") {
      const replayedMediaId = await getPersistedGeneratedAiMediaId({
        accountId: context.accountId,
        jobId: context.jobId,
      });
      if (replayedMediaId && reservation.status !== "completed") {
        await completeAiMediaGeneration({
          accountId: context.accountId,
          jobId: context.jobId,
          mediaId: replayedMediaId,
          metadata: { recovered_from_idempotent_replay: true },
        });
      }
      if (reservation.status === "completed") {
        const item = await getExistingGeneratedAiMedia({
          accountId: context.accountId,
          jobId: context.jobId,
        });
        if (item) {
          const quota = await getAiMediaQuotaSnapshot({
            accountId: context.accountId,
            actorAuthUserId: context.authUserId,
            edition,
          }).catch(() => null);
          return NextResponse.json(
            {
              ok: true,
              item,
              quota: quota
                ? presentAiMediaQuota(
                    quota,
                    adminUnlimited,
                    videoMaxDurationSeconds,
                  )
                : null,
              soundtrack: null,
              videoEngineResult: null,
              replayed: true,
              draft: true,
              ...(quota ? {} : { quotaUnavailable: true }),
            },
            { headers: NO_STORE_HEADERS },
          );
        }
      }
      if (replayedMediaId) {
        const item = await getExistingGeneratedAiMedia({
          accountId: context.accountId,
          jobId: context.jobId,
        });
        if (item) {
          const quota = await getAiMediaQuotaSnapshot({
            accountId: context.accountId,
            actorAuthUserId: context.authUserId,
            edition,
          }).catch(() => null);
          return NextResponse.json(
            {
              ok: true,
              item,
              quota: quota
                ? presentAiMediaQuota(
                    quota,
                    adminUnlimited,
                    videoMaxDurationSeconds,
                  )
                : null,
              soundtrack: null,
              videoEngineResult: null,
              replayed: true,
              draft: true,
              ...(quota ? {} : { quotaUnavailable: true }),
            },
            { headers: NO_STORE_HEADERS },
          );
        }
      }
      const requestClosed =
        reservation.status === "completed" ||
        reservation.status === "failed" ||
        reservation.status === "expired";
      return jsonError({
        status: 409,
        code: requestClosed
          ? "AI_MEDIA_REQUEST_ALREADY_CLOSED"
          : "AI_MEDIA_GENERATION_IN_PROGRESS",
        message:
          requestClosed
            ? "Cette tentative est terminée. Relancez avec une nouvelle demande."
            : "Cette génération est déjà en cours.",
        quota: presentAiMediaQuotaCounter(
          reservation.quota,
          adminUnlimited,
        ),
        retryAfterSeconds: requestClosed ? undefined : 5,
      });
    }

    quotaReserved = true;
    if (normalizedRequest.kind === "video" && normalizedRequest.videoEngine === "heygen-avatar") {
      compositionCheckpoint = await startPendingAiMediaVideoAnchor({accountId:context.accountId,jobId:context.jobId!,authUserId:context.authUserId});
    }
    const generated = await generateAndSaveAiMedia({
      supabase: current.supabase,
      accountId: context.accountId,
      authUserId: context.authUserId,
      jobId: context.jobId,
      edition: accountEdition || undefined,
      request: normalizedRequest,
      preparedNarrationVoice,
      videoMaxDurationSeconds,
      // The Server leaves 45s for local composition inside this work budget;
      // 40s remain outside it for quota/finalization before Vercel's 800s cap.
      signal: executionSignal,
      deadlineAt: options.deadlineAt,
      onBillableWorkStarted: options.onBillingStarted,
      onCompositionReady: async ({ input, metadata, pendingProvider, providerReceiptOnly, providerPreparation }) => {
        compositionCheckpointAttempted = true;
        const persistence = { accountId:context.accountId,jobId:context.jobId!,authUserId:context.authUserId,
          input,metadata,pendingProvider,providerReceiptOnly,providerPreparation,...(compositionCheckpoint ? {checkpoint:compositionCheckpoint} : {}) };
        if (pendingProvider) pendingComposition = persistence;
        try {
          compositionCheckpoint = await persistAiMediaCompositionCheckpoint(persistence);
          if (pendingProvider) pendingCheckpointRecorded = true;
        } catch {
          // A synchronous montage can continue. An accepted remote render is retained and retried below.
          console.warn("[ai-media] composition checkpoint unavailable", {jobId:context.jobId,
            ...(pendingProvider ? {providerVideoId:pendingProvider.videoId} : {})});
        }
      },
    });
    mediaPersisted = true;
    persistedMediaId = generated.item.id;
    persistedItem = generated.item;
    persistedSoundtrack = generated.soundtrack;
    persistedVideoEngineResult = generated.videoEngineResult;

    const finalizationStartedAt = performance.now();
    await completeAiMediaGeneration({
      accountId: context.accountId,
      jobId: context.jobId,
      mediaId: generated.item.id,
      metadata: {
        model: generated.model,
        prompt_version: generated.promptVersion,
        prompt_sha256: generated.promptSha256,
        casting_variant_key: generated.castingVariantKey,
        soundtrack_id: generated.soundtrack?.id || null,
        ...(generated.soundtrack?.startMs ? { soundtrack_start_ms: generated.soundtrack.startMs } : {}),
        video_engine_result: generated.videoEngineResult,
        pipeline_timings_ms: generated.pipelineTimingsMs,
      },
    });
    const quotaFinalizationMs = Math.round(
      performance.now() - finalizationStartedAt,
    );
    quotaCompleted = true;
    if (compositionCheckpoint) await finishAiMediaCompositionCheckpoint(compositionCheckpoint).catch(() => {
      console.warn("[ai-media] completed checkpoint cleanup deferred", { jobId: context.jobId });
    });

    const quotaSnapshotStartedAt = performance.now();
    const quota = await getAiMediaQuotaSnapshot({
      accountId: context.accountId,
      actorAuthUserId: context.authUserId,
      edition,
    });
    const requestTimings = {
      ...generated.pipelineTimingsMs,
      quota_finalization: quotaFinalizationMs,
      quota_snapshot: Math.round(performance.now() - quotaSnapshotStartedAt),
      request_total: Math.round(performance.now() - routeStartedAt),
    };
    console.info("[ai-media] request completed", JSON.stringify({
      accountId: context.accountId,
      jobId: context.jobId,
      kind: normalizedRequest.kind,
      durationSeconds: normalizedRequest.durationSeconds || null,
      videoEngineResult: generated.videoEngineResult,
      timingsMs: requestTimings,
    }));
    return NextResponse.json(
      {
        ok: true,
        item: generated.item,
        quota: presentAiMediaQuota(
          quota,
          adminUnlimited,
          videoMaxDurationSeconds,
        ),
        soundtrack: generated.soundtrack,
        videoEngineResult: generated.videoEngineResult,
        draft: true,
      },
      {
        headers: {
          ...NO_STORE_HEADERS,
          "Server-Timing": serverTimingHeader(requestTimings),
        },
      },
    );
  } catch (error) {
    // Le débit et le média sont déjà acquis : une lecture de snapshot en panne
    // ne doit surtout pas transformer un succès en fausse erreur régénérable.
    if (quotaCompleted && persistedItem) {
      return NextResponse.json(
        {
          ok: true,
          item: persistedItem,
          quota: null,
          soundtrack: persistedSoundtrack,
          videoEngineResult: persistedVideoEngineResult,
          recovered: true,
          quotaUnavailable: true,
          draft: true,
        },
        { headers: NO_STORE_HEADERS },
      );
    }

    if (!quotaCompleted && context.accountId && context.jobId) {
      if (!persistedMediaId) {
        persistedMediaId = await getPersistedGeneratedAiMediaId({
          accountId: context.accountId,
          jobId: context.jobId,
        }).catch(() => null);
      }
      mediaPersisted = mediaPersisted || Boolean(persistedMediaId);
    }

    if (!quotaCompleted && mediaPersisted && persistedMediaId && context.jobId) {
      try {
        await completeAiMediaGeneration({
          accountId: context.accountId,
          jobId: context.jobId,
          mediaId: persistedMediaId,
          metadata: { recovered_after_persistence_error: true },
        });
        quotaCompleted = true;
        if (compositionCheckpoint) await finishAiMediaCompositionCheckpoint(compositionCheckpoint).catch(() => undefined);
        if (!persistedItem) {
          persistedItem = await getExistingGeneratedAiMedia({
            accountId: context.accountId,
            jobId: context.jobId,
          }).catch(() => null);
        }
        if (persistedItem && accountEdition) {
          const quota = await getAiMediaQuotaSnapshot({
            accountId: context.accountId,
            actorAuthUserId: context.authUserId,
            edition: accountEdition,
          });
          return NextResponse.json(
            {
              ok: true,
              item: persistedItem,
              quota: presentAiMediaQuota(
                quota,
                adminUnlimited,
                videoMaxDurationSeconds,
              ),
              soundtrack: null,
              videoEngineResult: persistedVideoEngineResult,
              recovered: true,
              draft: true,
            },
            { headers: NO_STORE_HEADERS },
          );
        }
      } catch (finalizationError) {
        if (quotaCompleted && persistedItem) {
          return NextResponse.json(
            {
              ok: true,
              item: persistedItem,
              quota: null,
              soundtrack: persistedSoundtrack,
              videoEngineResult: persistedVideoEngineResult,
              recovered: true,
              quotaUnavailable: true,
              draft: true,
            },
            { headers: NO_STORE_HEADERS },
          );
        }
        console.error("[ai-media] persisted media finalization pending", JSON.stringify({
          accountId: context.accountId,
          jobId: context.jobId,
          mediaId: persistedMediaId,
          error: safeAiMediaErrorMessage(finalizationError),
        }));
        return jsonError({
          status: 503,
          code: "AI_MEDIA_FINALIZATION_PENDING",
          message:
            "Le média est enregistré et sa finalisation est en cours. Réessayez dans quelques instants.",
          retryAfterSeconds: 5,
        });
      }
    }

    if (isAiVideoProviderPending(error) && context.accountId && context.jobId) {
      const scopedJob = {accountId:context.accountId,jobId:context.jobId};
      const providerVideoId = error.task.videoId;
      if (error.task.stage === "voice_preparation" && !pendingCheckpointRecorded) {
        // An accepted voice is still unpaid preparation. Do not promise background
        // recovery without its private script/scene payload actually being durable.
        for (let attempt = 0; attempt < 3 && Date.now() < options.deadlineAt - 10_000; attempt++) {
          if (await hasAiMediaCompositionCheckpoint({ ...scopedJob, readyOnly: true }).catch(() => false)) { pendingCheckpointRecorded = true; break; }
          const preparationToPersist = readPendingComposition();
          if (preparationToPersist) {
            try {
              compositionCheckpoint = await persistAiMediaCompositionCheckpoint({ ...preparationToPersist, ...(compositionCheckpoint ? { checkpoint: compositionCheckpoint } : {}) });
              pendingCheckpointRecorded = true; break;
            } catch { /* Retry this preparation only; no provider work is submitted. */ }
          }
          if (attempt < 2) await delay(1_000 * (attempt + 1));
        }
        if (!pendingCheckpointRecorded) {
          const abandoned = compositionCheckpoint && error.preparation
            ? await abandonPendingHeygenVoicePreparation({ checkpoint: compositionCheckpoint, task: error.task, preparation: error.preparation }).catch(() => false)
            : false;
          if (abandoned) return jsonError({ status: 503, code: "AI_MEDIA_VOICE_PREPARATION_SAVE_FAILED",
            message: "La préparation de la voix n’a pas pu être enregistrée. Aucun rendu vidéo n’a été lancé et vos crédits ont été libérés. Réessayez dans quelques instants.", retryAfterSeconds: 10 });
          // If the atomic abandonment was refused, a lost ready acknowledgement
          // may already belong to another worker. Never delete its voice or refund it.
          pendingCheckpointRecorded = await hasAiMediaCompositionCheckpoint({ ...scopedJob, readyOnly: true }).catch(() => false);
          if (!pendingCheckpointRecorded) return jsonError({ status: 503, code: "AI_MEDIA_FINALIZATION_PENDING",
            message: "La vérification de votre préparation est momentanément indisponible. Réessayez le suivi dans quelques instants.", retryAfterSeconds: 10 });
        }
      }
      after(async () => {
        // Reconcile the same accepted render or its one fenced voice-preparation submission.
        const {continuePendingAiMediaVideo} = await import("@/lib/aiMediaPendingVideoWorker");
        for (let attempt = 0; attempt < 3 && Date.now() < options.deadlineAt - 10_000; attempt++) {
          let ready = pendingCheckpointRecorded || await hasAiMediaCompositionCheckpoint({...scopedJob,readyOnly:true}).catch(()=>false);
          if (!ready && pendingComposition) {
            try {
              compositionCheckpoint = await persistAiMediaCompositionCheckpoint({...pendingComposition,...(compositionCheckpoint ? {checkpoint:compositionCheckpoint} : {})});
              ready = pendingCheckpointRecorded = true;
            } catch {
              console.warn("[ai-media] accepted render persistence retry",{jobId:scopedJob.jobId,providerVideoId,attempt:attempt+1});
            }
          }
          if (ready) {
            await continuePendingAiMediaVideo(scopedJob,options.deadlineAt,compositionCheckpoint).catch(()=>undefined);
            return;
          }
          if (attempt < 2) await delay(1_000 * (attempt+1));
        }
        // Simultaneous data-store outages retain the reservation and a safe diagnostic, never a false provider failure.
        console.error("[ai-media] accepted render awaiting durable recovery",{jobId:scopedJob.jobId,providerVideoId});
      });
      return jsonError({status:202,code:"AI_MEDIA_FINALIZATION_PENDING",
        message:"Votre vidéo est en cours de génération. La création continue en arrière-plan.",retryAfterSeconds:5});
    }
    if (quotaReserved && !quotaCompleted && !mediaPersisted && context.accountId && context.jobId && compositionCheckpointAttempted) {
      // The paid assets may already be durable, even if the acknowledgement
      // was lost. Never launch AI again or release credits during reconciliation.
      const recoverable = Boolean(compositionCheckpoint) || await hasAiMediaCompositionCheckpoint({
        accountId: context.accountId, jobId: context.jobId,
      }).catch(() => true);
      if (recoverable) {
        if (compositionCheckpoint) await releaseAiMediaCompositionCheckpoint(compositionCheckpoint).catch(() => undefined);
        console.warn("[ai-media] composition recovery pending", { jobId: context.jobId });
        return jsonError({
          status: 202, code: "AI_MEDIA_FINALIZATION_PENDING",
          message: "Le montage a été interrompu. La récupération se poursuit sans relancer la génération IA.",
          retryAfterSeconds: 5,
        });
      }
    }

    if (quotaReserved && !quotaCompleted && !mediaPersisted && context.accountId && context.jobId) {
      const failure = safeFailureDetails(error);
      const nativeDialogueQa = getAiMediaNativeDialogueQaFailureMetadata(error);
      await failAiMediaGeneration({
        accountId: context.accountId,
        jobId: context.jobId,
        errorCode: failure.code,
        errorMessage: failure.message,
        metadata: {
          request_id: context.requestId,
          request_aborted: request.signal.aborted,
          error_details: safeAiMediaErrorDetails(error),
          ...(nativeDialogueQa ? { native_dialogue_qa: nativeDialogueQa } : {}),
        },
      }).catch((releaseError) => {
        console.error("[ai-media] quota release failed", JSON.stringify({
          accountId: context.accountId,
          jobId: context.jobId,
          error: safeAiMediaErrorMessage(releaseError),
        }));
      });
    }
    console.error("[ai-media] generation failed", JSON.stringify({
      accountId: context.accountId || null,
      jobId: context.jobId,
      requestId: context.requestId,
      error: safeAiMediaErrorMessage(error),
      errorDetails: safeAiMediaErrorDetails(error),
      requestAborted: request.signal.aborted,
    }));
    return publicGenerationError(error);
  }
}

export async function POST(request: Request) {
  const deadlineAt = Date.now() + 760_000;
  // Authentication is resolved once, before any stream headers. Unauthorized
  // callers keep the same 401 JSON contract, regardless of their Accept header.
  let current: Awaited<ReturnType<typeof getCurrentInrcyAccountScope>>;
  try { current = await getCurrentInrcyAccountScope(); }
  catch (error) { return publicGenerationError(error); }
  if (!current) return jsonError({ status: 401, code: "UNAUTHORIZED", message: "Non authentifié." });
  if (!acceptsAiMediaGenerationStream(request.headers.get("accept"))) {
    const gate = createAiMediaBillingGate(request.signal);
    const execution = executeGenerate(request, { current, signal: gate.signal, deadlineAt, onBillingStarted: () => gate.lock() });
    // The same paid job is allowed to finalize after a client disconnect.
    after(execution.then(() => undefined));
    try { return await execution; }
    finally { gate.dispose(); }
  }

  let connected = true;
  let streamController: ReadableStreamDefaultController<Uint8Array>;
  const encoder = new TextEncoder();
  const emit = (event: AiMediaGenerationEvent) => {
    if (!connected) return;
    try { streamController.enqueue(encoder.encode(`${JSON.stringify(event)}\n`)); }
    catch { connected = false; }
  };
  const gate = createAiMediaBillingGate(request.signal, () => emit({ type: "billing_locked" }));
  const stream = new ReadableStream<Uint8Array>({
    start(controller) { streamController = controller; },
    cancel() { connected = false; gate.disconnect(); },
  });
  const execution = executeGenerate(request, { current, signal: gate.signal, deadlineAt, onBillingStarted: () => gate.lock() })
    .then(async (response) => {
      const payload: unknown = await response.json();
      emit({ type: "result", status: response.status, payload });
    })
    .catch(async (error) => {
      const response = publicGenerationError(error);
      emit({ type: "result", status: response.status, payload: await response.json() });
    })
    .finally(() => {
      gate.dispose();
      if (connected) { connected = false; streamController.close(); }
    });
  after(execution);
  return new Response(stream, { headers: {
    ...NO_STORE_HEADERS, "Content-Type": `${AI_MEDIA_GENERATION_STREAM_TYPE}; charset=utf-8`,
    "X-Content-Type-Options": "nosniff",
  } });
}
