import "server-only";

import { createHash, randomUUID } from "node:crypto";

import {
  acceptGeneratedAiMediaDraft,
  getPersistedGeneratedAiMediaId,
} from "@/lib/aiGeneratedMediaRegistry";
import { getInrAgentPreviousMediaJob } from "./inrAgentPreviousMediaJob.ts";
import { getInrAgentLegacyMediaFingerprint } from "./inrAgentMediaLegacyFingerprint.ts";
import { inrAgentVideoFailureNeedsRecovery } from "./inrAgentVideoPolicy.ts";
import { classifyAiMediaGenerationError, isAiMediaContentPolicyRejection } from "./aiMediaGenerationPublicErrors.ts";
import {
  type AiMediaKind,
  type AiMediaGenerationRequest,
  type AiMediaLibraryPickerItem,
} from "@/lib/aiMediaGenerationContracts";
import {
  completeAiMediaGeneration,
  failAiMediaGeneration,
  reserveAiMediaGeneration,
  getAiMediaQuotaSnapshot,
} from "@/lib/aiMediaGenerationQuota";
import { createAiMediaRequestFingerprint } from "@/lib/aiMediaGenerationQuotaPolicy";
import { generateAndSaveAiMedia } from "@/lib/aiMediaGenerationServer";
import { AI_MEDIA_ADMIN_LIMIT_OVERRIDE } from "@/lib/aiMediaQuotaPresentation";
import { getDashboardEditionForAccountId } from "@/lib/dashboardEditionServer";
import { getAiMediaVideoEntitlement } from "@/lib/aiMediaVideoEntitlementServer";
import type { InrAgentTheme } from "@/lib/inrAgentSettings";
import type { AiMediaGeneratorPreferences } from "@/lib/aiMediaGenerationPreferences";
import { resolveInrAgentMediaMix } from "@/lib/inrAgentMediaMix";
import { buildInrAgentMediaGenerationRequest } from "@/lib/inrAgentMediaRequest";
import { quoteAiMediaRequest } from "@/lib/aiMediaCreditQuoteServer";
import { loadInrAgentMediaReferences } from "./inrAgentMediaReferencesServer.ts";
import { inrAgentReferencesSignature } from "./inrAgentMediaReferences.ts";
import { configuredInrAgentMediaEngines, getInrAgentAutomaticVideoUpgrade, readInrAgentMediaEngineSelection, selectInrAgentMediaEngine, supportsInrAgentNativeImageFormat, type InrAgentMediaEngineSelection } from "./inrAgentMediaEngines.ts";
import { canReplaceFailedInrAgentVideoWithImage, isInrAgentEditorialVideoPlanningFailure, INR_AGENT_VIDEO_TECHNICAL_FAILURE } from "./inrAgentMediaFallback.ts";
import { createInrAgentMediaCheckpoint, recoverInrAgentMediaCheckpoint } from "./inrAgentMediaCheckpoint.ts";
import { isAiVideoProviderPending } from "./aiMediaPendingVideo.ts";
import { getAiMediaVideoFallbackEngine } from "./aiMediaVideoFallback.ts";
import { isKlingVideoBalanceUnavailable } from "./aiVideoKlingApi.ts";

type SupabaseLike = Parameters<typeof generateAndSaveAiMedia>[0]["supabase"];

const MAX_GENERATION_ATTEMPTS = 3;
const VIDEO_RETRY_WITHOUT_NARRATION = "INR_AGENT_VIDEO_RETRY_WITHOUT_GENERATED_NARRATION";

export type InrAgentGeneratedMediaOutcome =
  | "generated"
  | "quota_reached"
  | "studio_unavailable"
  | "generation_failed"
  | "content_rejected"
  | "reference_unavailable"
  | "finalization_failed";

export type InrAgentGeneratedMediaResult = {
  item: AiMediaLibraryPickerItem | null;
  outcome: InrAgentGeneratedMediaOutcome;
  kind: AiMediaKind;
  errorCode?: string;
  referencesRequired?: boolean;
  replacementCreditLimit?: number;
  replacementEngine?: InrAgentMediaEngineSelection | null;
  withoutGeneratedNarration?: boolean;
  fallback?: { fromKind: "video"; reasonCode: typeof INR_AGENT_VIDEO_TECHNICAL_FAILURE; outputFormat?: AiMediaGenerationRequest["format"] };
};

function errorCode(error: unknown) {
  if (error && typeof error === "object" && "code" in error && typeof error.code === "string") return error.code.slice(0, 120);
  const value = error instanceof Error ? error.message : String(error || "");
  return value.trim().slice(0, 120) || "inr_agent_ai_media_generation_failed";
}

/**
 * Utilise exactement la meme reservation mensuelle que le Studio media.
 * Une generation iNrAgent n'est jamais gratuite ni comptee dans un silo cache.
 */
async function generateMediaWithReferences(args: {
  supabase: SupabaseLike;
  accountId: string;
  actorAuthUserId: string;
  visualContext?: import("./inrAgentVisualBrief.ts").InrAgentVisualContext;
  idea: string;
  theme: InrAgentTheme;
  kind: AiMediaKind;
  adminUnlimited: boolean;
  /** Part Studio/variation demandée dans Publier (0–100). */
  studioMediaPreferencePercent?: number;
  /** Réglages Studio déjà chargés une fois pour toute l’action. */
  studioPreferences?: AiMediaGeneratorPreferences | null;
  /** Seed stable (action + index) pour éviter un changement au retry. */
  variantSeed?: string;
  /** Force un clip court sans modifier les anciens appels Studio 16/24 s. */
  videoDurationSeconds?: 8;
  /** Identifie un emplacement et une partie de carrousel, stable au retry. */
  generationRequestId?: string;
  outputFormat?: AiMediaGenerationRequest["format"];
  /** Server-owned automatic calendar slot, never a client-supplied credit flag. */
  automaticEditorialActionId?: string;
  /** Frozen only for new preparations; historical requests retain their engine. */
  enginePolicyVersion?: 2;
  /** Only a server-owned, unchanged historical publication snapshot may migrate. */
  legacyFrozenRequest?: boolean;
  /** Keep one engine across carousel parts and native formats of a publication. */
  engineSeed?: string;
  /** A new format of an existing film must retain its media type. */
  allowImageFallback?: boolean;
  imageFallbackFormat?: AiMediaGenerationRequest["format"];
  /** Server-side limit for an explicitly authorized recovery. */
  maximumCredits?: number;
  fallbackImageCreditLimit?: number;
  withoutGeneratedNarration?: boolean;
  retainedEngine?: InrAgentMediaEngineSelection | null;
  excludedImageEngine?: NonNullable<InrAgentMediaEngineSelection["imageEngine"]>;
}, referenceInput: Awaited<ReturnType<typeof loadInrAgentMediaReferences>>): Promise<InrAgentGeneratedMediaResult> {
  const edition = await getDashboardEditionForAccountId(args.accountId);
  const videoEntitlement =
    args.kind === "video"
      ? await getAiMediaVideoEntitlement({
          accountId: args.accountId,
          edition,
        })
      : null;
  const videoMaxDurationSeconds = args.adminUnlimited
    ? 24
    : videoEntitlement?.maxDurationSeconds ?? 8;
  const mediaMix = resolveInrAgentMediaMix({
    kind: args.kind,
    theme: args.theme,
    studioMediaPreferencePercent: args.studioMediaPreferencePercent ?? 0,
    studioPreferences: args.studioPreferences,
    maxVideoDurationSeconds: videoMaxDurationSeconds,
    seed:
      args.variantSeed ||
      `${args.accountId}:${args.theme}:${args.kind}:${args.idea}`,
  });
  if (args.withoutGeneratedNarration) mediaMix.withNarration = false;
  const referenceSignature = referenceInput.images.length
    ? createHash("sha256").update(inrAgentReferencesSignature(referenceInput.references)).digest("hex") : "";
  const generationRequestId = args.generationRequestId?.trim();
  const requestId = generationRequestId
    ? `inr-agent:${createHash("sha256").update(generationRequestId + (referenceSignature ? `:${referenceSignature}` : "")).digest("hex")}`
    : `inr-agent:${randomUUID()}`;
  const wallet = await getAiMediaQuotaSnapshot({ accountId: args.accountId, actorAuthUserId: args.actorAuthUserId, edition });
  if (!wallet.creditsReady) return { item: null, outcome: "studio_unavailable", kind: args.kind, errorCode: "AI_MEDIA_CREDITS_NOT_READY" };
  let engineSelection: InrAgentMediaEngineSelection | null = null;
  let initialChoice: Parameters<typeof selectInrAgentMediaEngine>[0] | undefined;
  if (args.enginePolicyVersion === 2) {
    try {
      const previous = await getInrAgentPreviousMediaJob(args.accountId, requestId, args.kind);
      engineSelection = readInrAgentMediaEngineSelection(previous?.engineSelection, args.kind);
      if (previous && !engineSelection) return { item: null, outcome: "finalization_failed", kind: args.kind, errorCode: "inr_agent_ai_media_engine_snapshot_unavailable" };
      engineSelection ||= args.retainedEngine || null;
      if (!engineSelection) {
        initialChoice = {
          kind: args.kind, seed: args.engineSeed || args.variantSeed || requestId,
          format: args.outputFormat || mediaMix.format,
          durationSeconds: args.videoDurationSeconds || mediaMix.durationSeconds,
          sceneMode: (args.videoDurationSeconds || mediaMix.durationSeconds || 8) <= 8 || mediaMix.connectScenes ? "single" : "multi",
          withNarration: mediaMix.withNarration, logoRequested: mediaMix.logoMode !== "none",
          references: referenceInput.images,
          animationProviderConsent: referenceInput.references.animationProviderConsent,
          maxCredits: args.adminUnlimited || args.automaticEditorialActionId
            ? args.maximumCredits
            : Math.min(wallet.credits.remaining, args.maximumCredits ?? Infinity),
          requireNativeFormat: Boolean(args.outputFormat),
          excludedImageEngine: args.excludedImageEngine,
          available: configuredInrAgentMediaEngines(process.env),
        };
        engineSelection = selectInrAgentMediaEngine(initialChoice);
      }
      if (!engineSelection) return { item: null, outcome: "generation_failed", kind: args.kind, errorCode: "INR_AGENT_MEDIA_ENGINE_UNAVAILABLE" };
    } catch {
      return { item: null, outcome: "finalization_failed", kind: args.kind, errorCode: "inr_agent_ai_media_engine_selection_unavailable" };
    }
  }
  const buildRequest = (selection: InrAgentMediaEngineSelection | null) => buildInrAgentMediaGenerationRequest({
    requestId,
    idea: args.idea,
    theme: args.theme,
    kind: args.kind,
    mediaMix,
    videoDurationSeconds: args.videoDurationSeconds,
    outputFormat: args.outputFormat,
    inspirationImages: referenceInput.images,
    identityConsent: referenceInput.references.authorized,
    identityReferenceSetId: referenceSignature ? `agent:${referenceSignature}` : "",
    animationProviderConsent: referenceInput.references.animationProviderConsent,
    engineSelection: selection,
  });
  let request: AiMediaGenerationRequest;
  try {
    request = buildRequest(engineSelection);
  } catch (error) {
    return { item: null, outcome: referenceInput.images.length ? "reference_unavailable" : "generation_failed", kind: args.kind, errorCode: errorCode(error) };
  }
  // Only a new automatic slot may adapt before its fingerprint and reservation.
  const newAutomaticVideo = args.kind === "video" && args.automaticEditorialActionId &&
    !args.legacyFrozenRequest && !args.withoutGeneratedNarration && !referenceInput.references.animationProviderConsent;
  if (newAutomaticVideo && initialChoice?.available && engineSelection &&
    (!referenceInput.references.items.length || request.videoEngine === "veo")) {
    const upgrade = getInrAgentAutomaticVideoUpgrade({
      selection: engineSelection, request, available: initialChoice.available.videos, buildRequest,
      quoteCredits: value => quoteAiMediaRequest(args.accountId, value).totalCredits,
    });
    if (upgrade) {
      engineSelection = upgrade.selection;
      request = upgrade.request;
    }
  }
  // A replay, retained engine, reference or provider consent keeps its route.
  if (newAutomaticVideo && initialChoice?.available && !referenceInput.images.length && !referenceInput.references.items.length &&
    (request.videoEngine === "kling" || request.videoEngine === "kling-flash") && await isKlingVideoBalanceUnavailable()) {
    const candidate = getAiMediaVideoFallbackEngine({ request }, initialChoice.available.videos);
    if (candidate) {
      try {
        const alternative = selectInrAgentMediaEngine({ ...initialChoice, available: { images: [], videos: [candidate] } });
        if (alternative?.videoEngine === candidate && alternative.videoResolution === request.videoResolution) {
          const next = buildRequest(alternative);
          if (quoteAiMediaRequest(args.accountId, next).totalCredits <= quoteAiMediaRequest(args.accountId, request).totalCredits) {
            engineSelection = alternative;
            request = next;
          }
        }
      } catch {
        // An unquotable alternative cannot override the original selection.
      }
    }
  }
  const fingerprint = createAiMediaRequestFingerprint({
    contract: "inrcy-agent-ai-media-v1",
    request,
  });
  let logoRecoveryJobId: string | null = null;
  if (args.kind === "image" && args.legacyFrozenRequest && generationRequestId) {
    try {
      const previous = await getInrAgentPreviousMediaJob(args.accountId, requestId, "image");
      if (previous) {
        const historicalFingerprint = !referenceInput.images.length ? getInrAgentLegacyMediaFingerprint(request) : null;
        if (previous.requestFingerprint !== fingerprint && previous.requestFingerprint !== historicalFingerprint) {
          return { item: null, outcome: "generation_failed", kind: args.kind, errorCode: "AI_MEDIA_IDEMPOTENCY_CONFLICT" };
        }
        let mediaId = await getPersistedGeneratedAiMediaId({ accountId: args.accountId, jobId: previous.id });
        const terminal = previous.status === "failed" || previous.status === "expired";
        if (mediaId && terminal) return {
          item: null, outcome: "finalization_failed", kind: args.kind, errorCode: "inr_agent_ai_media_credit_reconciliation_required",
        };
        if (!mediaId) {
          const recovered = await recoverInrAgentMediaCheckpoint({ accountId: args.accountId, jobId: previous.id });
          if (recovered.status === "completed") mediaId = recovered.mediaId;
          else if (recovered.status !== "absent") return {
            item: null, outcome: "finalization_failed", kind: args.kind,
            errorCode: recovered.status === "pending" ? "inr_agent_ai_media_generation_in_progress" : "inr_agent_ai_media_failed_job_requires_recovery",
          };
        }
        if (mediaId) {
          // A terminal reservation has already returned its credits. It must
          // be reconciled separately, never exposed as a free completed job.
          if (terminal) return { item: null, outcome: "finalization_failed", kind: args.kind, errorCode: "inr_agent_ai_media_credit_reconciliation_required" };
          if (previous.status !== "completed") await completeAiMediaGeneration({
            accountId: args.accountId, jobId: previous.id, mediaId,
            metadata: { source: "inr_agent", recovered_from_legacy_snapshot: true },
          });
          const item = await acceptGeneratedAiMediaDraft({ accountId: args.accountId, authUserId: args.actorAuthUserId, mediaId });
          return { item, outcome: item ? "generated" : "finalization_failed", kind: args.kind,
            ...(item ? {} : { errorCode: "inr_agent_ai_media_accept_failed" }) };
        }
        if (previous.status === "completed") return {
          item: null, outcome: "finalization_failed", kind: args.kind, errorCode: "inr_agent_ai_media_completed_media_unavailable",
        };
        if (previous.status === "failed" && classifyAiMediaGenerationError(previous.errorCode)?.code === "AI_MEDIA_LOGO_NO_SAFE_PLACEMENT") {
          // Both output and private receipts are confirmed absent. All
          // concurrent cron passes use this same, single repair namespace.
          logoRecoveryJobId = previous.id;
        } else if (previous.requestFingerprint !== fingerprint || previous.status !== "failed") return {
          item: null, outcome: "finalization_failed", kind: args.kind,
          errorCode: previous.status === "expired" ? "inr_agent_ai_media_expired_requires_review" : "inr_agent_ai_media_generation_in_progress",
        };
      }
    } catch {
      return { item: null, outcome: "finalization_failed", kind: args.kind, errorCode: "inr_agent_ai_media_previous_job_check_unavailable" };
    }
  }
  const quote = quoteAiMediaRequest(args.accountId, request);
  if (args.maximumCredits !== undefined && quote.totalCredits > args.maximumCredits) {
    return { item: null, outcome: "quota_reached", kind: args.kind, errorCode: "inr_agent_recovery_quote_exceeded" };
  }

  const reservationArgs = {
    accountId: args.accountId,
    actorAuthUserId: args.actorAuthUserId,
    requestKey: logoRecoveryJobId ? `${request.requestId}:logo-recovery-v1:${logoRecoveryJobId}` : request.requestId,
    requestFingerprint: fingerprint,
    mediaKind: args.kind,
    surface: "booster" as const,
    edition,
    reservationTtlSeconds: args.kind === "video" ? 3_600 : 900,
    quotaUnit: "credit" as const,
    quotaAmount: quote.totalCredits,
    automaticEditorialActionId: args.automaticEditorialActionId,
    limitOverride: args.adminUnlimited
      ? AI_MEDIA_ADMIN_LIMIT_OVERRIDE
      : undefined,
    metadata: {
      credit_tariff_version: quote.tariffVersion,
      credit_quote_id: quote.quoteId,
      credit_amount: quote.totalCredits,
      credit_breakdown: quote.breakdown,
      source: "inr_agent",
      automation_key: "publish",
      theme: args.theme,
      duration_seconds: request.durationSeconds,
      output_format: request.format,
      studio_media_preference_percent: mediaMix.studioMediaPreferencePercent,
      studio_media_preference_mode: mediaMix.mode,
      studio_media_preference_blocks: mediaMix.appliedStudioBlockIds,
      agent_reference_count: referenceInput.images.length,
      ...(args.kind === "video" ? { agent_video_planning_version: 2 } : {}),
      agent_reference_signature: referenceSignature || null,
      ...(engineSelection ? { agent_engine_selection: engineSelection } : {}),
      ...(logoRecoveryJobId ? { agent_image_logo_recovery_of_job: logoRecoveryJobId, agent_image_logo_recovery_version: 1 } : {}),
    },
  };
  let reservation: Awaited<ReturnType<typeof reserveAiMediaGeneration>> | null = null;
  let attemptLimit = MAX_GENERATION_ATTEMPTS;
  for (let attempt = 0; attempt < attemptLimit; attempt += 1) {
    try {
      reservation = await reserveAiMediaGeneration(reservationArgs);
    } catch (error) {
      if (args.kind === "video" && errorCode(error).toLowerCase() === "ai_media_idempotency_conflict" && attempt === 0) {
        // Changing engines changes both quote and fingerprint. A stable old
        // slot must first recover its output or wait for its running job.
        try {
          const previous = await getInrAgentPreviousMediaJob(args.accountId, reservationArgs.requestKey);
          const legacyFingerprint = createAiMediaRequestFingerprint({ contract: "inrcy-agent-ai-media-v1", request: { ...request, videoEngine: "omni" } });
          if (previous && previous.requestFingerprint === legacyFingerprint) {
            let mediaId = await getPersistedGeneratedAiMediaId({ accountId: args.accountId, jobId: previous.id });
            if (!mediaId) {
              // An engine migration changes the fingerprint before the usual
              // replay branch. Recover the old paid composition here too.
              const recovered = await recoverInrAgentMediaCheckpoint({ accountId: args.accountId, jobId: previous.id });
              if (recovered.status === "completed") mediaId = recovered.mediaId;
              else if (recovered.status === "pending") return {
                item: null, outcome: "generation_failed", kind: args.kind, errorCode: "inr_agent_ai_media_generation_in_progress",
              };
              else if (recovered.status === "failed") return {
                item: null, outcome: "finalization_failed", kind: args.kind, errorCode: "inr_agent_ai_media_failed_job_requires_recovery",
              };
            }
            if (!mediaId && previous.acceptedVideoPending) return {
              item: null, outcome: "finalization_failed", kind: args.kind, errorCode: "inr_agent_ai_media_failed_job_requires_recovery",
            };
            if (mediaId) {
              await completeAiMediaGeneration({ accountId: args.accountId, jobId: previous.id, mediaId, metadata: { source: "inr_agent", recovered_before_engine_migration: true } });
              const item = await acceptGeneratedAiMediaDraft({ accountId: args.accountId, authUserId: args.actorAuthUserId, mediaId });
              return { item, outcome: item ? "generated" : "finalization_failed", kind: args.kind };
            }
            if (isAiMediaContentPolicyRejection(previous.errorCode)) {
              return { item: null, outcome: "content_rejected", kind: args.kind, errorCode: "AI_MEDIA_CONTENT_POLICY_REJECTED" };
            }
            if (previous.status === "failed" && !inrAgentVideoFailureNeedsRecovery(previous.errorCode) && attempt + 1 < MAX_GENERATION_ATTEMPTS) {
              reservationArgs.requestKey = `${request.requestId}:veo-lite-v1`;
              continue;
            }
            return { item: null, outcome: "finalization_failed", kind: args.kind, errorCode: "inr_agent_ai_media_previous_job_requires_recovery" };
          }
        } catch {
          return { item: null, outcome: "finalization_failed", kind: args.kind, errorCode: "inr_agent_ai_media_previous_job_check_unavailable" };
        }
      }
      // Preserve the key on retry: an interrupted RPC may have reserved a job.
      return { item: null, outcome: "generation_failed", kind: args.kind, errorCode: errorCode(error) };
    }
    if (reservation.outcome === "quota_reached") {
      return { item: null, outcome: "quota_reached", kind: args.kind };
    }
    if (reservation.outcome === "premium_required") {
      return { item: null, outcome: "studio_unavailable", kind: args.kind };
    }
    if (!reservation.jobId) break;
    if (reservation.outcome === "reserved") break;

    // Une reprise ne doit jamais rappeler le fournisseur pour un job en cours
    // ni pour un média déjà enregistré, même si sa finalisation a échoué.
    try {
      let mediaId = await getPersistedGeneratedAiMediaId({
        accountId: args.accountId,
        jobId: reservation.jobId,
      });
      if (!mediaId && args.kind === "video") {
        const recovered = await recoverInrAgentMediaCheckpoint({ accountId: args.accountId, jobId: reservation.jobId });
        if (recovered.status === "completed") mediaId = recovered.mediaId;
        else if (recovered.status === "pending") return {
          item: null, outcome: "generation_failed", kind: args.kind, errorCode: "inr_agent_ai_media_generation_in_progress",
        };
        else if (recovered.status === "failed") return {
          item: null, outcome: "finalization_failed", kind: args.kind, errorCode: "inr_agent_ai_media_failed_job_requires_recovery",
        };
      }
      if (mediaId) {
        if (reservation.status !== "completed") {
          await completeAiMediaGeneration({
            accountId: args.accountId,
            jobId: reservation.jobId,
            mediaId,
            metadata: { source: "inr_agent", recovered_from_idempotent_replay: true },
          });
        }
        const accepted = await acceptGeneratedAiMediaDraft({
          accountId: args.accountId,
          authUserId: args.actorAuthUserId,
          mediaId,
        });
        return {
          item: accepted,
          outcome: accepted ? "generated" : "finalization_failed",
          kind: args.kind,
          ...(accepted ? {} : { errorCode: "inr_agent_ai_media_accept_failed" }),
        };
      }
    } catch (error) {
      return { item: null, outcome: "finalization_failed", kind: args.kind, errorCode: errorCode(error) };
    }

    if (reservation.status === "failed" && generationRequestId) {
      try {
        const failed = await getInrAgentPreviousMediaJob(args.accountId, reservationArgs.requestKey, args.kind);
        if (failed && isAiMediaContentPolicyRejection(failed.errorCode)) {
          return { item: null, outcome: "content_rejected", kind: args.kind, errorCode: "AI_MEDIA_CONTENT_POLICY_REJECTED" };
        }
        if (args.kind === "video" && failed?.acceptedVideoPending) {
          // An accepted asynchronous provider task is never submitted again,
          // including after a later provider-side failure or lease expiry.
          return { item: null, outcome: "finalization_failed", kind: args.kind, errorCode: "inr_agent_ai_media_failed_job_requires_recovery" };
        }
        if (!failed || (args.kind === "video" && inrAgentVideoFailureNeedsRecovery(failed.errorCode))) {
          return { item: null, outcome: "finalization_failed", kind: args.kind, errorCode: "inr_agent_ai_media_failed_job_requires_recovery" };
        }
        if (args.kind === "image" && args.automaticEditorialActionId && args.outputFormat && !args.excludedImageEngine &&
          engineSelection?.imageEngine && failed.status === "failed" && failed.errorCode === "ai_image_provider_output_invalid" &&
          request.identityMode === "auto" && !referenceInput.images.some(image => image.role === "character")) {
          // A legacy retry may already have produced or reserved the next image.
          // Follow that chain before changing the engine of a confirmed invalid frame.
          const nextKey = `${request.requestId}:retry:${reservation.jobId}`;
          const next = await getInrAgentPreviousMediaJob(args.accountId, nextKey, "image");
          if (!next) {
            const replacement = await generateMediaWithReferences({
              ...args, retainedEngine: null, excludedImageEngine: engineSelection.imageEngine,
              maximumCredits: args.maximumCredits ?? quote.totalCredits,
              generationRequestId: `${generationRequestId}:native-image-replacement`,
            }, referenceInput);
            if (replacement.errorCode !== "INR_AGENT_MEDIA_ENGINE_UNAVAILABLE" ||
              !configuredInrAgentMediaEngines(process.env).images.includes(engineSelection.imageEngine) ||
              !supportsInrAgentNativeImageFormat(engineSelection.imageEngine, args.outputFormat)) return replacement;
            // The only eligible engine can still produce a valid frame through the bounded retry below.
          }
        }
        if (args.kind === "video" && (failed.errorCode === INR_AGENT_VIDEO_TECHNICAL_FAILURE || failed.errorCode === VIDEO_RETRY_WITHOUT_NARRATION)) {
          // A previous attempt already selected the image fallback. Reuse its
          // stable job instead of submitting another paid video on replay.
          return { item: null, outcome: "generation_failed", kind: args.kind, errorCode: failed.errorCode, replacementCreditLimit: quote.totalCredits, replacementEngine: engineSelection };
        }
        if (attempt + 1 >= attemptLimit) {
          // A legacy copy failure happened before video submission. All prior
          // jobs, stored outputs and provider receipts have been checked above.
          // Allow one deterministic recovery under the new narration policy.
          const legacyCopyFailure = args.kind === "video" && args.automaticEditorialActionId &&
            request.sceneMode === "single" && request.durationSeconds === 8 &&
            failed.status === "failed" && failed.videoPlanningVersion !== 2 &&
            isInrAgentEditorialVideoPlanningFailure(failed.errorCode);
          if (attemptLimit === MAX_GENERATION_ATTEMPTS && legacyCopyFailure) attemptLimit += 1;
          else {
            const cause = classifyAiMediaGenerationError(failed.errorCode);
            if (cause) return { item: null, outcome: "generation_failed", kind: args.kind, errorCode: cause.code };
          }
        }
      } catch {
        return { item: null, outcome: "finalization_failed", kind: args.kind, errorCode: "inr_agent_ai_media_failed_job_check_unavailable" };
      }
      // Le ledger ne rouvre pas les jobs terminaux. Deux retries concurrents
      // dérivent la même clé du job échoué : un seul peut réserver la suite.
      if (attempt + 1 < attemptLimit) {
        reservationArgs.requestKey = `${request.requestId}:retry:${reservation.jobId}`;
        continue;
      }
    }
    return {
      item: null,
      outcome: reservation.status === "completed" ? "finalization_failed" : "generation_failed",
      kind: args.kind,
      errorCode: reservation.status === "completed"
        ? "inr_agent_ai_media_completed_media_unavailable"
        : reservation.status === "failed"
        ? "inr_agent_ai_media_retry_exhausted"
        : reservation.status === "expired"
        ? "inr_agent_ai_media_expired_requires_review"
        : "inr_agent_ai_media_generation_in_progress",
    };
  }
  if (reservation?.outcome !== "reserved" || !reservation.jobId) {
    return { item: null, outcome: "generation_failed", kind: args.kind, errorCode: "inr_agent_ai_media_reservation_unavailable" };
  }

  let mediaPersisted = false;
  let quotaCompleted = false;
  const checkpoint = createInrAgentMediaCheckpoint({ accountId: args.accountId, jobId: reservation.jobId, authUserId: args.actorAuthUserId });
  try {
    if (args.kind === "video" && request.videoEngine === "heygen-avatar") await checkpoint.start();
    const generated = await generateAndSaveAiMedia({
      supabase: args.supabase,
      accountId: args.accountId,
      authUserId: args.actorAuthUserId,
      jobId: reservation.jobId,
      edition,
      request,
      videoMaxDurationSeconds,
      preserveOutputComposition: Boolean(args.outputFormat),
      agentImageLogoFallback: args.kind === "image",
      agentVideoFallback: args.kind === "video",
      agentVisualContext: args.visualContext ?? {},
      ...(args.kind === "video" ? { onCompositionReady: checkpoint.onCompositionReady } : {}),
    });
    mediaPersisted = true;
    await completeAiMediaGeneration({
      accountId: args.accountId,
      jobId: reservation.jobId,
      mediaId: generated.item.id,
      metadata: {
        source: "inr_agent",
        model: generated.model,
        prompt_version: generated.promptVersion,
        prompt_sha256: generated.promptSha256,
        casting_variant_key: generated.castingVariantKey,
        studio_media_preference_percent: mediaMix.studioMediaPreferencePercent,
        studio_media_preference_mode: mediaMix.mode,
        studio_media_preference_blocks: mediaMix.appliedStudioBlockIds,
      },
    });
    quotaCompleted = true;
    await checkpoint.finish();

    const accepted = await acceptGeneratedAiMediaDraft({
      accountId: args.accountId,
      authUserId: args.actorAuthUserId,
      mediaId: generated.item.id,
    });
    if (!accepted) {
      return {
        item: null,
        outcome: "finalization_failed",
        kind: args.kind,
        errorCode: "inr_agent_ai_media_accept_failed",
      };
    }
    return { item: accepted, outcome: "generated", kind: args.kind };
  } catch (error) {
    if (isAiVideoProviderPending(error)) {
      // The provider accepted and may charge this exact render. Preserve its
      // reservation and private receipt for the existing recovery cron/replay.
      await checkpoint.preservePending();
      return { item: null, outcome: "generation_failed", kind: args.kind, errorCode: "inr_agent_ai_media_generation_in_progress" };
    }
    if (!mediaPersisted && !quotaCompleted && await checkpoint.hasRecoverableComposition()) {
      await checkpoint.release();
      return { item: null, outcome: "generation_failed", kind: args.kind, errorCode: "inr_agent_ai_media_generation_in_progress" };
    }
    const technicalFailure = args.kind === "video" && canReplaceFailedInrAgentVideoWithImage(error);
    const retryWithoutNarration = technicalFailure && args.automaticEditorialActionId && request.withNarration &&
      !args.withoutGeneratedNarration && error instanceof Error && error.message.startsWith("ai_media_narration_unavailable:");
    const canUseImageFallback = technicalFailure && args.allowImageFallback !== false;
    const logoFailure = args.kind === "image" ? classifyAiMediaGenerationError(error) : null;
    const failureCode = isAiMediaContentPolicyRejection(error) ? "AI_MEDIA_CONTENT_POLICY_REJECTED"
      : retryWithoutNarration ? VIDEO_RETRY_WITHOUT_NARRATION : canUseImageFallback ? INR_AGENT_VIDEO_TECHNICAL_FAILURE
      : logoFailure?.code === "AI_MEDIA_LOGO_NO_SAFE_PLACEMENT" || logoFailure?.code === "AI_MEDIA_PROFILE_LOGO_UNAVAILABLE"
        ? logoFailure.code : errorCode(error);
    if (!mediaPersisted && !quotaCompleted) {
      try {
        mediaPersisted = Boolean(await getPersistedGeneratedAiMediaId({
          accountId: args.accountId,
          jobId: reservation.jobId,
        }));
      } catch {
        // Une lecture indisponible ne prouve pas l'absence du média. Conserver
        // la réservation permet une reprise sans nouvelle génération payante.
        return { item: null, outcome: "finalization_failed", kind: args.kind, errorCode: "inr_agent_ai_media_persistence_check_unavailable" };
      }
      if (!mediaPersisted) {
        const failed = await failAiMediaGeneration({
          accountId: args.accountId,
          jobId: reservation.jobId,
          errorCode: failureCode,
          errorMessage: error instanceof Error ? error.message : String(error),
          metadata: { source: "inr_agent" },
        }).catch(() => null);
        if ((canUseImageFallback || retryWithoutNarration) && (failed?.status !== "failed" || failed.mediaId)) {
          return { item: null, outcome: "finalization_failed", kind: args.kind, errorCode: "inr_agent_ai_media_failure_recording_unavailable" };
        }
      }
    }
    return {
      item: null,
      outcome: mediaPersisted ? "finalization_failed" : failureCode === "AI_MEDIA_CONTENT_POLICY_REJECTED" ? "content_rejected" : "generation_failed",
      kind: args.kind,
      errorCode: failureCode,
      ...(retryWithoutNarration ? { replacementCreditLimit: quote.totalCredits, replacementEngine: engineSelection } : {}),
    };
  }
}

/** Shared by automatic, format-variant and manual regeneration paths. */
export async function generateInrAgentMedia(args: Parameters<typeof generateMediaWithReferences>[0]): Promise<InrAgentGeneratedMediaResult> {
  let referenceInput: Awaited<ReturnType<typeof loadInrAgentMediaReferences>>;
  try {
    referenceInput = await loadInrAgentMediaReferences({ supabase: args.supabase, accountId: args.accountId });
  } catch (error) {
    return { item: null, outcome: "reference_unavailable", kind: args.kind, errorCode: errorCode(error) };
  }
  // The server-owned suffix separates the image quote/job from the rejected
  // video while keeping concurrent replays on one image reservation.
  const generationArgs = args.generationRequestId?.trim()
    ? args : { ...args, generationRequestId: `inr-agent:${randomUUID()}` };
  let result = await generateMediaWithReferences(generationArgs, referenceInput);
  if (args.kind === "video" && args.automaticEditorialActionId && result.outcome === "generation_failed" &&
    result.errorCode === VIDEO_RETRY_WITHOUT_NARRATION) {
    // Keep every video destination. The alternate has its own quote and
    // stable job; accepted output is recovered before considering a still.
    result = await generateMediaWithReferences({ ...generationArgs, withoutGeneratedNarration: true, retainedEngine: result.replacementEngine,
      maximumCredits: Math.min(args.maximumCredits ?? Infinity, result.replacementCreditLimit ?? 0),
      generationRequestId: `${generationArgs.generationRequestId}:without-generated-narration`,
    }, referenceInput);
    if (result.item) result = { ...result, withoutGeneratedNarration: true };
  }
  if (args.kind === "video" && args.allowImageFallback !== false && result.outcome === "generation_failed" &&
    result.errorCode === INR_AGENT_VIDEO_TECHNICAL_FAILURE) {
    const outputFormat = args.imageFallbackFormat || args.outputFormat;
    const image = await generateMediaWithReferences({ ...generationArgs, kind: "image", videoDurationSeconds: undefined, outputFormat,
      maximumCredits: args.fallbackImageCreditLimit ?? args.maximumCredits,
      generationRequestId: `${generationArgs.generationRequestId}:image-fallback${args.imageFallbackFormat && args.imageFallbackFormat !== args.outputFormat ? `:format:${args.imageFallbackFormat}` : ""}`,
    }, referenceInput);
    result = { ...image, fallback: { fromKind: "video", reasonCode: INR_AGENT_VIDEO_TECHNICAL_FAILURE, ...(outputFormat ? { outputFormat } : {}) } };
  }
  return { ...result, referencesRequired: referenceInput.references.items.some((item) => item.usage === "required") };
}
