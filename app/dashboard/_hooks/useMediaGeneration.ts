"use client";
import { getAiMediaHeygenCinematicAvatarIssue } from "@/lib/aiMediaHeygenRoute";
import { getClientUserFacingErrorMessage as getSafeClientErrorMessage } from "@/lib/userFacingErrors";
import { createClientAiMediaGenerationError, getClientAiMediaGenerationErrorMessage } from "@/lib/aiMediaGenerationPublicErrorI18n";

import { useCallback, useEffect, useRef, useState } from "react";
import { useInrAssistantRefresh } from "./useInrAssistantRefresh";

import type { MediaLibraryPickerItem } from "@/app/dashboard/_components/MediaLibraryPickerModal";
import { ACTIVE_INRCY_ACCOUNT_EVENT } from "@/lib/multicompte/constants";
import { withBrowserRequestTimeout } from "@/lib/browserRequestTimeout";
import {
  normalizeAiMediaSpokenScript,
  normalizeAiMediaWithSubtitles,
} from "@/lib/aiMediaGenerationContracts";
import { getAiMediaVisualBriefMaxChars, getAiMediaVideoSpeechState } from "@/lib/aiMediaVideoSpeechBudget";
import { getAiMediaVideoEngineRetirementIssue, normalizeAiMediaVideoEngine } from "@/lib/aiMediaModelCatalog";
import { AI_MEDIA_GENERATION_STREAM_TYPE, readAiMediaGenerationResponse } from "@/lib/aiMediaGenerationTransport";
import { getCharacterVoiceSelectionState, isProvidedCharacterVoice, isAiMediaCharacterVoiceEngine, exceedsAiMediaCharacterVoiceEngineDuration, hasTooShortAiMediaCharacterVoice } from "@/lib/aiMediaCharacterVoiceClient";
import {
  createAiMediaRecoveryStorage, clearAiMediaGenerationRecovery, clearAiMediaGenerationRecoveryForMedia, readAiMediaGenerationRecovery, writeAiMediaGenerationRecovery,
  type AiMediaGenerationRecoveryPointer,
} from "@/lib/aiMediaGenerationRecovery";

import {
  hasAnimationSourceImage,
  hasStrictIdentityReferences,
  resolveMediaGenerationTextMode,
  resolveMediaGenerationSceneMode,
  resolveMediaGenerationConnectScenes,
  normalizeMediaGenerationAiInstruction,
  buildGenerationAttemptKey,
  assertAiMediaCharacterVoiceover,
  assertExplicitAiMediaCharacterVoiceGender,
} from "@/lib/mediaGenerationClientRequest";
import type {
  MediaGenerationKind,
  MediaGenerationSource,
  MediaGenerationFormat,
  MediaGenerationVideoDuration,
  MediaGenerationVideoEngineResult,
  MediaGenerationRequest,
} from "@/lib/mediaGenerationClientRequest";

export type {
  MediaGenerationKind,
  MediaGenerationOperation,
  MediaGenerationSource,
  MediaGenerationSubjectSource,
  MediaGenerationFormat,
  MediaGenerationTypology,
  MediaGenerationVisualStyle,
  MediaGenerationVisualDirection,
  MediaGenerationImagePurpose,
  MediaGenerationImageStyle,
  MediaGenerationShotType,
  MediaGenerationPeopleMode,
  MediaGenerationCreativity,
  MediaGenerationLogoMode,
  MediaGenerationVideoDuration,
  MediaGenerationVideoSceneMode,
  MediaGenerationVideoEngine,
  MediaGenerationTeamVideoMode,
  MediaGenerationTeamVideoSpeechMode,
  MediaGenerationNarrationVoice,
  MediaGenerationNarrationVoiceVariant,
  MediaGenerationInputMode,
  MediaGenerationTextMode,
  MediaGenerationMode,
  MediaGenerationPeopleCriterion,
  MediaGenerationSettingCriterion,
  MediaGenerationFocusCriterion,
  MediaGenerationReferenceRole,
  MediaGenerationReferenceUsage,
  MediaGenerationIdentityMode,
  MediaGenerationVideoCharacterMode,
  MediaGenerationVideoEngineResult,
  MediaGenerationInspirationImage,
  MediaGenerationRequest,
} from "@/lib/mediaGenerationClientRequest";

export type MediaGenerationQuotaCounter = {
  unit: "item" | "second" | "credit";
  limit: number | null;
  used: number;
  reserved: number;
  remaining: number | null;
  includedRemaining?: number;
  includedLimit?: number;
  includedUsed?: number;
  includedReserved?: number;
  purchasedRemaining?: number;
  purchasedReserved?: number;
  purchasedDebt?: number;
  purchasedHeld?: number;
  purchasedSuspendedDeficit?: number;
  sharedPool?: { memberCount: number; monthlyLimit: number };
};

export type MediaGenerationQuota = {
  accountId: string | null;
  edition: string | null;
  unlimited: boolean;
  periodStart: string | null;
  resetAt: string | null;
  studioEnabled: boolean;
  videoLongFormPremiumRequired: boolean;
  videoMaxDurationSeconds: MediaGenerationVideoDuration;
  videoAllowedDurationsSeconds: MediaGenerationVideoDuration[];
  credits: MediaGenerationQuotaCounter;
  creditsReady: boolean;
  imageBranding?: { companyName: string; hasProfileLogo: boolean };
  image: MediaGenerationQuotaCounter;
  video: MediaGenerationQuotaCounter;
};

export type MediaGenerationSoundtrack = {
  id: string;
  name: string;
};

export type MediaGenerationResult = {
  item: MediaLibraryPickerItem;
  /** Format demandé, figé avec ce résultat pour que sa revue garde le bon cadre. */
  format: MediaGenerationFormat;
  quota: MediaGenerationQuota;
  soundtrack: MediaGenerationSoundtrack | null;
  videoEngineResult: MediaGenerationVideoEngineResult | null;
  /** Selected at submission, never inferred from the current form or delivered duration. */
  estimatedDurationSeconds?: number;
  /** A recovered result uses its recorded cost, never the current form quote. */
  recovered?: boolean;
  creditsUsed?: number | null;
  /**
   * A draft is private and temporary. It only becomes a regular library item
   * after the explicit accept call succeeds.
   */
  draft: boolean;
};

type MediaGenerationStatus =
  | "idle"
  | "loading-quota"
  | "generating"
  | "success"
  | "error";

// L'API Veo ne diffuse pas de pourcentage de rendu. Ces jalons suivent les
// étapes réelles du pipeline iNrCy (profil, marque, scénario, rendu) puis la
// réponse serveur déclenche une rampe distincte 99 -> 100 -> aperçu.
const COMPLETION_RAMP_MIN_MS = 300;
const COMPLETION_RAMP_MAX_MS = 700;
const COMPLETION_99_HOLD_MS = 120;
const COMPLETION_100_HOLD_MS = 250;
const DRAFT_ACCEPT_RETRY_DELAYS_MS = [0, 450, 1_200] as const;
const GENERATION_RECOVERY_POLL_MS = 2_000;
const GENERATION_RECOVERY_MAX_CHECKS = 420;
const GENERATION_RECOVERY_MAX_MISSING_CHECKS = 8;

function interpolateProgress(
  elapsedSeconds: number,
  startSeconds: number,
  endSeconds: number,
  startProgress: number,
  endProgress: number
) {
  const ratio = Math.max(
    0,
    Math.min(1, (elapsedSeconds - startSeconds) / (endSeconds - startSeconds))
  );
  return Math.round(startProgress + (endProgress - startProgress) * ratio);
}

function estimateGenerationProgress(
  elapsedSeconds: number,
  kind: MediaGenerationKind
) {
  const profileEnd = kind === "video" ? 3 : 2.5;
  const brandEnd = kind === "video" ? 7 : 6;
  const creationEnd = kind === "video" ? 15 : 12;

  if (elapsedSeconds < profileEnd) {
    return interpolateProgress(elapsedSeconds, 0, profileEnd, 4, 17);
  }
  if (elapsedSeconds < brandEnd) {
    return interpolateProgress(elapsedSeconds, profileEnd, brandEnd, 18, 41);
  }
  if (elapsedSeconds < creationEnd) {
    return interpolateProgress(elapsedSeconds, brandEnd, creationEnd, 42, 71);
  }

  const renderSeconds = elapsedSeconds - creationEnd;
  const renderTimeConstant = kind === "video" ? 55 : 35;
  return Math.min(
    94,
    Math.round(72 + 22 * (1 - Math.exp(-renderSeconds / renderTimeConstant)))
  );
}

function animateProgressToCompletion(args: {
  from: number;
  onProgress: (value: number) => void;
  isActive: () => boolean;
}) {
  const startProgress = Math.max(4, Math.min(98, args.from));
  const rampDuration = Math.min(
    COMPLETION_RAMP_MAX_MS,
    Math.max(COMPLETION_RAMP_MIN_MS, (99 - startProgress) * 18)
  );

  return new Promise<void>((resolve) => {
    const startedAt = window.performance.now();
    const finishAtOneHundred = () => {
      if (!args.isActive()) {
        resolve();
        return;
      }
      args.onProgress(100);
      window.setTimeout(resolve, COMPLETION_100_HOLD_MS);
    };
    const tick = (now: number) => {
      if (!args.isActive()) {
        resolve();
        return;
      }
      const ratio = Math.min(1, (now - startedAt) / rampDuration);
      const next = Math.min(
        99,
        Math.floor(startProgress + (99 - startProgress) * ratio)
      );
      args.onProgress(next);
      if (ratio < 1) {
        window.requestAnimationFrame(tick);
        return;
      }
      args.onProgress(99);
      window.setTimeout(finishAtOneHundred, COMPLETION_99_HOLD_MS);
    };
    window.requestAnimationFrame(tick);
  });
}

export class MediaGenerationAccountChangedError extends Error {
  readonly code = "MEDIA_GENERATION_ACCOUNT_CHANGED";

  constructor() {
    super("The active establishment changed during media generation.");
    this.name = "MediaGenerationAccountChangedError";
  }
}

export class MediaGenerationCancelledError extends Error {
  readonly code = "MEDIA_GENERATION_CANCELLED";

  constructor() {
    super("La génération a été arrêtée.");
    this.name = "MediaGenerationCancelledError";
  }
}

export class MediaGenerationRecoveryPausedError extends Error {
  readonly code = "MEDIA_GENERATION_RECOVERY_PAUSED";
  constructor() {
    super("La vérification est en pause. La tentative reste disponible.");
    this.name = "MediaGenerationRecoveryPausedError";
  }
}

const EMPTY_COUNTER: MediaGenerationQuotaCounter = {
  unit: "item",
  limit: null,
  used: 0,
  reserved: 0,
  remaining: null,
};

function finiteNumber(value: unknown, signed = false): number | null {
  if (value === null || typeof value === "undefined" || value === "") {
    return null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) && (signed || parsed >= 0) ? parsed : null;
}

function normalizeCounter(
  value: unknown,
  fallbackUnit: MediaGenerationQuotaCounter["unit"]
): MediaGenerationQuotaCounter {
  if (!value || typeof value !== "object") {
    return { ...EMPTY_COUNTER, unit: fallbackUnit };
  }
  const source = value as Record<string, unknown>;
  const unit =
    source.unit === "credit" || source.quotaUnit === "credit"
      ? "credit"
      : source.unit === "second" || source.quotaUnit === "second"
      ? "second"
      : source.unit === "item" || source.quotaUnit === "item"
      ? "item"
      : fallbackUnit;
  const limit = finiteNumber(
    source.limit ?? source.monthlyLimit ?? source.monthly_limit
  );
  const used =
    finiteNumber(source.used ?? source.count ?? source.consumed) ?? 0;
  const reserved = finiteNumber(source.reserved ?? source.pending) ?? 0;
  const reportedRemaining = finiteNumber(source.remaining, unit === "credit");
  const remaining =
    reportedRemaining ??
    (limit === null ? null : Math.max(0, limit - used - reserved));
  const paidFields: Partial<MediaGenerationQuotaCounter> = {};
  for (const key of ["includedRemaining", "includedLimit", "includedUsed", "includedReserved", "purchasedRemaining", "purchasedReserved", "purchasedDebt", "purchasedHeld", "purchasedSuspendedDeficit"] as const) {
    const parsed = finiteNumber(source[key], unit === "credit" && key === "includedRemaining");
    if (parsed !== null && (parsed >= 0 || key === "includedRemaining")) paidFields[key] = parsed;
  }
  const shared = source.sharedPool && typeof source.sharedPool === "object" ? source.sharedPool as Record<string, unknown> : null;
  if (shared && Number.isSafeInteger(shared.memberCount) && Number(shared.memberCount) >= 2 && Number(shared.memberCount) <= 1_000
    && Number.isSafeInteger(shared.monthlyLimit) && Number(shared.monthlyLimit) >= 1 && Number(shared.monthlyLimit) <= 1_000_000) {
    paidFields.sharedPool = { memberCount: Number(shared.memberCount), monthlyLimit: Number(shared.monthlyLimit) };
  }
  return { unit, limit, used, reserved, remaining, ...paidFields };
}

function normalizeQuota(value: unknown, previous?: MediaGenerationQuota | null): MediaGenerationQuota {
  const source =
    value && typeof value === "object"
      ? (value as Record<string, unknown>)
      : {};
  const videoLongFormPremiumRequired =
    source.videoLongFormPremiumRequired === true ||
    source.video_long_form_premium_required === true ||
    source.videoPremiumRequired === true ||
    source.video_premium_required === true;
  const reportedVideoMaxDuration = Number(
    source.videoMaxDurationSeconds ?? source.video_max_duration_seconds
  );
  const videoMaxDurationSeconds = Number.isSafeInteger(reportedVideoMaxDuration) && reportedVideoMaxDuration >= 1 && reportedVideoMaxDuration <= 30
    ? reportedVideoMaxDuration
    : videoLongFormPremiumRequired
    ? 8
    : 30;
  const videoAllowedDurationsSeconds = Array.isArray(source.videoAllowedDurationsSeconds)
    ? source.videoAllowedDurationsSeconds.filter((duration): duration is number => typeof duration === "number" && Number.isSafeInteger(duration) && duration >= 1 && duration <= videoMaxDurationSeconds)
    : Array.from({ length: videoMaxDurationSeconds }, (_, index) => index + 1);
  return {
    accountId: typeof source.accountId === "string" ? source.accountId : null,
    edition: typeof source.edition === "string" ? source.edition : null,
    unlimited: source.unlimited === true,
    periodStart:
      typeof source.periodStart === "string" ? source.periodStart : null,
    resetAt: typeof source.resetAt === "string" ? source.resetAt : null,
    studioEnabled: source.studioEnabled !== false,
    videoLongFormPremiumRequired,
    videoMaxDurationSeconds,
    videoAllowedDurationsSeconds,
    credits: normalizeCounter(source.credits, "credit"),
    creditsReady: source.creditsReady === true,
    ...(source.imageBranding && typeof source.imageBranding === "object" &&
      typeof (source.imageBranding as Record<string, unknown>).companyName === "string" &&
      typeof (source.imageBranding as Record<string, unknown>).hasProfileLogo === "boolean"
      ? { imageBranding: source.imageBranding as MediaGenerationQuota["imageBranding"] }
      : previous?.accountId === source.accountId && previous?.imageBranding ? { imageBranding: previous.imageBranding } : {}),
    image: normalizeCounter(source.image ?? source.images, "item"),
    video: normalizeCounter(source.video ?? source.videos, "second"),
  };
}

function readErrorMessage(payload: unknown, fallback: string, status?: number) {
  return getClientAiMediaGenerationErrorMessage(status ? { error: payload, status } : payload, fallback);
}

function readErrorCode(payload: unknown) {
  if (!payload || typeof payload !== "object") return "";
  const source = payload as Record<string, unknown>;
  const candidate = source.code ?? source.error_code;
  return typeof candidate === "string" ? candidate.trim() : "";
}

function shouldKeepGenerationRequestId(status: number, code: string) {
  return (
    (status === 409 && code === "AI_MEDIA_GENERATION_IN_PROGRESS") ||
    code === "AI_MEDIA_FINALIZATION_PENDING"
  );
}

function createRequestId() {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return `media-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

async function readJson(response: Response) {
  const contentType = response.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    return response.json().catch(() => null);
  }
  return response
    .text()
    .then((text) => (text ? { message: text } : null))
    .catch(() => null);
}

function waitForDraftAcceptanceRetry(delayMs: number) {
  return new Promise<void>((resolve) => window.setTimeout(resolve, delayMs));
}

function recoveryStorage() {
  // Only opaque per-account identifiers are persisted, never briefs or media.
  let persistent: Storage | null = null;
  let session: Storage | null = null;
  try { persistent = window.localStorage || null; } catch { /* Private browser mode. */ }
  try { session = window.sessionStorage || null; } catch { /* Storage disabled. */ }
  return createAiMediaRecoveryStorage(persistent, session);
}

function recoveryRequest(pointer: AiMediaGenerationRecoveryPointer): MediaGenerationRequest {
  // This scaffold is for result presentation only and is never sent by POST.
  return {
    kind: pointer.kind, format: pointer.format, source: "studio", subjectSource: "custom",
    idea: "Récupération du média", textKeywords: [], imageStyle: "photo", peopleMode: "auto",
    useBrandColors: false, logoMode: "none",
  };
}

async function requestGenerationCancellation(requestId: string, kind: MediaGenerationKind, surface: MediaGenerationSource, expectedAccountId?: string) {
  const response = await fetch("/api/media-generation/cancel", {
    method: "POST", credentials: "include", cache: "no-store",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ requestId, mediaKind: kind, surface, ...(expectedAccountId ? { expectedAccountId } : {}) }),
  });
  const payload: unknown = (response.headers.get("content-type") || "").includes("application/json") ? await response.json().catch(() => null) : null;
  const data = payload && typeof payload === "object" ? payload as Record<string, unknown> : null;
  if (!response.ok || data?.ok !== true || !["failed", "expired", "processing", "completed"].includes(String(data.status))) {
    throw new Error("L’arrêt de la tentative n’a pas encore pu être confirmé.");
  }
  return { status: String(data.status) };
}

function isRetryableDraftAcceptanceStatus(status: number) {
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

function mediaDraftEndpoint(mediaId: string) {
  return `/api/media-generation/drafts/${encodeURIComponent(mediaId)}`;
}

/**
 * Best-effort safe for page teardown thanks to keepalive. The server contract
 * is idempotent, and a draft which was already promoted must never be deleted.
 */
export async function discardMediaGenerationDraft(mediaId: string, recoveryScope?: {
  accountId: string | null;
  kind: MediaGenerationKind;
  /** A late DELETE acknowledgement cannot clear a different workspace/account. */
  isCurrent: () => boolean;
}) {
  const normalizedId = String(mediaId || "").trim();
  if (!normalizedId) return false;
  const storage = recoveryScope ? recoveryStorage() : null;
  const accountId = recoveryScope?.accountId || "";
  const pointer = recoveryScope?.isCurrent()
    ? readAiMediaGenerationRecovery(storage, accountId)
    : null;

  const response = await fetch(mediaDraftEndpoint(normalizedId), {
    method: "DELETE",
    credentials: "include",
    cache: "no-store",
    keepalive: true,
  });
  const payload = await readJson(response);
  if (!response.ok && response.status !== 404 && response.status !== 410) {
    throw new Error(
      readErrorMessage(
        payload,
        "Le brouillon temporaire n’a pas pu être supprimé.",
        response.status
      )
    );
  }
  const confirmed = response.ok && payload && typeof payload === "object" &&
    payload.ok === true && payload.discarded === true;
  if (confirmed && recoveryScope?.isCurrent() && pointer?.mediaId === normalizedId && pointer.kind === recoveryScope.kind) {
    const current = readAiMediaGenerationRecovery(storage, accountId);
    if (current?.requestId === pointer.requestId && current.mediaId === normalizedId && current.kind === pointer.kind) {
      clearAiMediaGenerationRecovery(storage, accountId, pointer.requestId);
    }
  }
  return Boolean(confirmed);
}

export default function useMediaGeneration() {
  const [quota, setQuota] = useState<MediaGenerationQuota | null>(null);
  const [status, setStatus] = useState<MediaGenerationStatus>("idle");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const [result, setResult] = useState<MediaGenerationResult | null>(null);
  const [cancellable, setCancellable] = useState(false);
  const [cancellationPending, setCancellationPending] = useState(false);
  const [canRecover, setCanRecover] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [canPauseRecovery, setCanPauseRecovery] = useState(false);
  const [recoveryContext, setRecoveryContext] = useState<Pick<AiMediaGenerationRecoveryPointer, "kind" | "format"> | null>(null);
  const [originChangedNotice, setOriginChangedNotice] = useState(false);
  const quotaRef = useRef<MediaGenerationQuota | null>(null);
  const resultRef = useRef<MediaGenerationResult | null>(null);
  const progressRef = useRef(0);
  const generationKindRef = useRef<MediaGenerationKind>("image");
  const completionStartedRef = useRef(false);
  const accountEpochRef = useRef(0);
  const mountedRef = useRef(true);
  const pendingGenerationAttemptRef = useRef<{
    key: string;
    requestId: string;
  } | null>(null);
  const pendingRecoveryRef = useRef<{
    requestId: string;
    mediaId?: string;
    hydratedFromStorage?: boolean;
    epoch: number;
    run: () => Promise<MediaGenerationResult>;
    cancel: () => Promise<MediaGenerationResult | null>;
  } | null>(null);
  const generationAbortRef = useRef<{
    controller: AbortController;
    requestId: string;
    kind: MediaGenerationKind;
    format: MediaGenerationFormat;
    billingLocked: boolean;
    cancelRequested: boolean;
    recovering: boolean;
    backgroundRendering: boolean;
    recoveryPaused: boolean;
    recoveryController: AbortController | null;
    cancel: () => Promise<{ status: string }>;
    cancelTask: Promise<{ status: string }> | null;
  } | null>(null);
  const quotaRequestRef = useRef<{
    epoch: number;
    key: object;
    promise: Promise<MediaGenerationQuota | null>;
  } | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      generationAbortRef.current?.recoveryController?.abort();
      if (!generationAbortRef.current?.billingLocked) generationAbortRef.current?.controller.abort();
      generationAbortRef.current = null;
      pendingRecoveryRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (status !== "generating") return;
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setProgress((current) => {
        if (completionStartedRef.current) return current;
        const elapsedSeconds = (Date.now() - startedAt) / 1_000;
        const estimated = estimateGenerationProgress(
          elapsedSeconds,
          generationKindRef.current
        );
        // Math.max est volontairement à l'extérieur : une ancienne pulsation
        // ne peut jamais faire redescendre 100 % vers le plafond d'attente.
        const next = Math.max(current, Math.min(94, estimated));
        progressRef.current = next;
        return next;
      });
    }, 1_000);
    return () => window.clearInterval(timer);
  }, [status]);

  const loadQuota = useCallback(
    async ({ force = false, canApply = () => true, expectedAccountId }: { force?: boolean; canApply?: () => boolean; expectedAccountId?: string } = {}) => {
      if (!canApply()) return null;
      const requestEpoch = accountEpochRef.current;
      const requestKey = {};
      const currentRequest = quotaRequestRef.current;
      if (!force && currentRequest?.epoch === requestEpoch) {
        return currentRequest.promise;
      }

      const request = (async () => {
        if (mountedRef.current) {
          setStatus((current) =>
            current === "generating" ? current : "loading-quota"
          );
          setError("");
        }
        try {
          const response = await fetch("/api/media-generation/quota", {
            method: "GET",
            credentials: "include",
            cache: "no-store",
          });
          const payload = await readJson(response);
          if (!response.ok) {
            throw new Error(
              readErrorMessage(
                payload,
                "Impossible de charger le quota de génération.",
                response.status
              )
            );
          }
          const normalized = normalizeQuota(
            payload && typeof payload === "object" && "quota" in payload
              ? (payload as { quota?: unknown }).quota
              : payload
          );
          if (!mountedRef.current || requestEpoch !== accountEpochRef.current || quotaRequestRef.current?.key !== requestKey || !canApply() || (expectedAccountId && normalized.accountId !== expectedAccountId)) return null;
          if (mountedRef.current && requestEpoch === accountEpochRef.current) {
            quotaRef.current = normalized;
            setQuota(normalized);
            setStatus((current) =>
              current === "generating" ? current : "idle"
            );
          }
          return normalized;
        } catch (caught) {
          if (mountedRef.current && requestEpoch === accountEpochRef.current && quotaRequestRef.current?.key === requestKey && canApply()) {
            setError(
              getSafeClientErrorMessage(caught, "Impossible de charger le quota de génération.")
            );
            setStatus((current) =>
              current === "generating" ? current : "error"
            );
          }
          return null;
        } finally {
          if (quotaRequestRef.current?.key === requestKey) {
            quotaRequestRef.current = null;
          }
        }
      })();

      quotaRequestRef.current = {
        epoch: requestEpoch,
        key: requestKey,
        promise: request,
      };
      return request;
    },
    []
  );

  useInrAssistantRefresh({ topics: ["credits"], scopeKey: `studio-quota:${quota?.accountId ?? "loading"}`, blocked: status === "generating" || cancellationPending, refresh: async ({ accountId, canApply }) => {
    const nextQuota = await loadQuota({ force: true, canApply, expectedAccountId: accountId });
    return Boolean(nextQuota && canApply() && nextQuota.accountId === accountId);
  } });

  useEffect(() => {
    const handleActiveAccountChange = () => {
      generationAbortRef.current?.recoveryController?.abort();
      if (!generationAbortRef.current?.billingLocked) generationAbortRef.current?.controller.abort();
      generationAbortRef.current = null;
      // Switching accounts only hides the previous account's result. Its paid
      // draft and scoped recovery pointer remain available until explicit discard.
      accountEpochRef.current += 1;
      quotaRef.current = null;
      resultRef.current = null;
      pendingGenerationAttemptRef.current = null;
      pendingRecoveryRef.current = null;
      setQuota(null);
      setResult(null);
      setError("");
      setOriginChangedNotice(false);
      setCancellable(false);
      setCancellationPending(false);
      setCanRecover(false);
      setRecovering(false);
      setCanPauseRecovery(false);
      setRecoveryContext(null);
      completionStartedRef.current = false;
      progressRef.current = 0;
      setProgress(0);
      setStatus("loading-quota");
      void loadQuota({ force: true });
    };

    window.addEventListener(
      ACTIVE_INRCY_ACCOUNT_EVENT,
      handleActiveAccountChange
    );
    return () =>
      window.removeEventListener(
        ACTIVE_INRCY_ACCOUNT_EVENT,
        handleActiveAccountChange
      );
  }, [loadQuota]);

  const executeGeneration = useCallback(
    async (request: MediaGenerationRequest, recoveryPointer?: AiMediaGenerationRecoveryPointer, cancelBeforeRecovery = false): Promise<MediaGenerationResult> => {
      const submittedDurationSeconds = !recoveryPointer && request.kind === "video" &&
        typeof request.durationSeconds === "number" && Number.isSafeInteger(request.durationSeconds) && request.durationSeconds > 0
        ? request.durationSeconds : undefined;
      if (!mountedRef.current) throw new MediaGenerationAccountChangedError();
      if (generationAbortRef.current) throw new Error("Une génération est déjà en cours.");
      if (pendingRecoveryRef.current && !recoveryPointer) throw new Error("Récupérez le résultat de la tentative précédente avant de générer un autre média.");
      if (request.creationMode === "free") {
        const freePrompt = String(request.freePrompt || "").trim();
        const promptLimit = getAiMediaVisualBriefMaxChars(request.kind, "free");
        if (freePrompt.length < 3 || freePrompt.length > promptLimit) {
          throw new Error(`Décrivez votre ${request.kind === "video" ? "vidéo" : "image"} en 3 à ${promptLimit.toLocaleString("fr-FR")} caractères.`);
        }
        const spokenScript = request.kind === "video"
          ? normalizeAiMediaSpokenScript(request.spokenScript)
          : undefined;
        const explicitlyEmptySpokenScript = typeof spokenScript === "string" && !spokenScript.trim();
        const explicitImageText = request.kind === "image" && request.imageTextPosition !== undefined;
        const imageTextMode = explicitImageText ? request.textMode ?? (request.withText ? "exact" : "none") : "none";
        if (explicitImageText) {
          if (!["top", "center", "bottom"].includes(request.imageTextPosition!)) throw new Error("Position du texte image invalide.");
          if (imageTextMode !== "none" && imageTextMode !== "exact") throw new Error("Choisissez un texte image exact ou désactivez le texte.");
          if (request.withText !== undefined && typeof request.withText !== "boolean") throw new Error("L’option de texte image est invalide.");
          if (imageTextMode === "exact" && (typeof request.exactText !== "string" || !request.exactText.trim() || request.exactText.length > 600 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(request.exactText))) throw new Error("Saisissez un texte image exact entre 1 et 600 caractères.");
        }
        if (request.kind === "video") {
          const videoTextMode = request.textMode ?? (request.withText ? "exact" : "none");
          if (videoTextMode !== "none" && videoTextMode !== "exact") throw new Error("Choisissez un texte vidéo exact ou désactivez le texte.");
          if (videoTextMode === "exact" && (typeof request.exactText !== "string" || !request.exactText.trim() || request.exactText.length > 600 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(request.exactText))) throw new Error("Saisissez un texte vidéo exact entre 1 et 600 caractères.");
          if (request.videoTextPosition !== undefined && !["top", "center", "bottom"].includes(request.videoTextPosition)) throw new Error("Position du texte vidéo invalide.");
        }
        const withSubtitles = request.kind === "video"
          ? normalizeAiMediaWithSubtitles(request.withSubtitles, !explicitlyEmptySpokenScript && (request.withNarration === true || request.teamVideoSpeechMode === "characters"))
          : undefined;
        if (spokenScript?.trim() && !request.withNarration && request.teamVideoSpeechMode !== "characters") {
          throw new Error("Choisissez une voix off ou des personnages parlants pour utiliser les paroles.");
        }
        request = {
          ...request,
          operation: "generate", inputMode: "essential", subjectSource: "custom",
          freePrompt, idea: freePrompt.slice(0, 2_000), aiInstruction: "",
          spokenScript,
          withSubtitles,
          useBusinessDna: request.useBusinessDna === true,
          generationMode: request.inspirationImages?.length ? "inspiration" : "ai_free",
          peopleCriterion: "auto", settingCriterion: "auto", focusCriterion: "auto",
          textMode: request.kind === "video" ? request.textMode ?? (request.withText ? "exact" : "none") : imageTextMode,
          exactText: request.kind === "video" || imageTextMode === "exact" ? request.exactText : "",
          withText: request.kind === "video" ? request.textMode === "exact" || !request.textMode && request.withText === true : imageTextMode === "exact", textKeywords: [],
          videoTextPosition: request.kind === "video" && (request.textMode === "exact" || !request.textMode && request.withText === true) ? request.videoTextPosition ?? "bottom" : undefined,
          imageTextPosition: explicitImageText ? request.imageTextPosition : undefined,
          imagePurpose: "auto", imageStyle: "photo", visualDirection: "auto",
          typology: "service", visualStyle: "brand", shotType: "auto", creativity: "faithful",
          peopleMode: "auto", useBrandColors: false, logoMode: "none",
          videoEngine: request.videoEngine || "omni", teamVideoMode: "cinematic",
          teamVideoSpeechMode: explicitlyEmptySpokenScript ? "voiceover" : request.teamVideoSpeechMode || "voiceover",
          withNarration: explicitlyEmptySpokenScript || request.teamVideoSpeechMode === "characters" ? false : request.withNarration,
        };
      }
      assertAiMediaCharacterVoiceover(request);
      assertExplicitAiMediaCharacterVoiceGender(request);
      const cinematicAvatarIssue = getAiMediaHeygenCinematicAvatarIssue(request);
      if (cinematicAvatarIssue) throw new Error(cinematicAvatarIssue.message);
      if (request.kind === "video") {
        const retiredVideoEngine = getAiMediaVideoEngineRetirementIssue(request.videoEngine);
        if (retiredVideoEngine) throw new Error(retiredVideoEngine.message);
        if (request.creationMode === "free") {
          const speech = getAiMediaVideoSpeechState(request);
          if (speech.issue) throw new Error(speech.issue.message);
        } else if ([request.idea, request.aiInstruction].some(value => typeof value === "string" && value.length > getAiMediaVisualBriefMaxChars("video", "guided"))) {
          throw new Error("Décrivez le visuel de votre vidéo en 500 caractères maximum. Votre texte a été conservé.");
        }
        const voiceSelection = getCharacterVoiceSelectionState(request.inspirationImages || []);
        if (voiceSelection.missingSample) throw new Error("Insérez un vocal pour chaque personnage en voix fournie.");
        if (voiceSelection.hasProvidedVoice && request.teamVideoSpeechMode !== "characters") throw new Error("Les voix fournies sont utilisées en mode Personnages.");
        if (voiceSelection.hasProvidedVoice && !isAiMediaCharacterVoiceEngine(request.videoEngine)) throw new Error("Choisissez Wan 2.7, Kling ou HeyGen Avatar pour une vidéo avec une voix fournie.");
        if (voiceSelection.hasProvidedVoice && hasTooShortAiMediaCharacterVoice(request.videoEngine, request.inspirationImages || [])) throw new Error("Kling nécessite un vocal de 5 à 10 secondes pour chaque personnage.");
        if (voiceSelection.hasProvidedVoice && exceedsAiMediaCharacterVoiceEngineDuration(request.videoEngine, request.inspirationImages || [])) throw new Error("Les vocaux dépassent la durée acceptée par ce moteur. Raccourcissez vos échantillons ou choisissez Wan 2.7.");
      }
      const idea = String(request.idea || "").trim();
      const textMode = resolveMediaGenerationTextMode(request);
      if (request.subjectSource !== "profile" && !idea) {
        throw new Error(
          "Ajoutez une idée ou un contenu avant de générer le média."
        );
      }
      const attemptKey = buildGenerationAttemptKey(request, idea);
      const previousAttempt = pendingGenerationAttemptRef.current;
      const requestId =
        recoveryPointer?.requestId || (previousAttempt?.key === attemptKey
          ? previousAttempt.requestId
          : createRequestId());
      const originAccountId = quotaRef.current?.accountId || "";
      writeAiMediaGenerationRecovery(recoveryStorage(), originAccountId, {
        requestId, kind: request.kind, format: request.format,
        ...(recoveryPointer?.mediaId ? { mediaId: recoveryPointer.mediaId } : {}),
        ...(recoveryPointer?.phase ? { phase: recoveryPointer.phase } : {}),
      });
      pendingGenerationAttemptRef.current = { key: attemptKey, requestId };
      const clearCurrentAttempt = (keepDeliveredDraft = false) => {
        if (
          pendingGenerationAttemptRef.current?.key === attemptKey &&
          pendingGenerationAttemptRef.current.requestId === requestId
        ) {
          pendingGenerationAttemptRef.current = null;
        }
        if (pendingRecoveryRef.current?.requestId === requestId) pendingRecoveryRef.current = null;
        if (!keepDeliveredDraft) clearAiMediaGenerationRecovery(recoveryStorage(), originAccountId, requestId);
        if (mountedRef.current) { setCanRecover(false); setRecoveryContext(null); }
      };

      const requestEpoch = accountEpochRef.current;
      const controller = new AbortController();
      const activeGeneration = {
        controller, requestId, kind: request.kind, format: request.format, billingLocked: Boolean(recoveryPointer), cancelRequested: cancelBeforeRecovery,
        recovering: Boolean(recoveryPointer), backgroundRendering: recoveryPointer?.phase === "rendering", recoveryPaused: false, recoveryController: null as AbortController | null,
        cancel: () => requestGenerationCancellation(requestId, request.kind, request.source, originAccountId),
        cancelTask: null as Promise<{ status: string }> | null,
      };
      generationAbortRef.current = activeGeneration;
      generationKindRef.current = request.kind;
      completionStartedRef.current = false;
      progressRef.current = 4;
      setStatus("generating");
      setProgress(4);
      setError("");
      setResult(null);
      setOriginChangedNotice(false);
      setCancellable(!recoveryPointer);
      setCancellationPending(false);

      const recoverExistingAttempt = async (presentation: "generation" | "recovery" = "recovery") => {
        if (!mountedRef.current || requestEpoch !== accountEpochRef.current) throw new MediaGenerationAccountChangedError();
        activeGeneration.billingLocked = true;
        activeGeneration.recovering = true;
        activeGeneration.backgroundRendering = presentation === "generation";
        setCancellable(false);
        const recoveryController = new AbortController();
        activeGeneration.recoveryController = recoveryController;
        setRecovering(presentation === "recovery");
        setCanPauseRecovery(presentation === "recovery" && !activeGeneration.cancelRequested && !activeGeneration.cancelTask);
        const assertRecoveryCurrent = () => {
          if (!mountedRef.current || requestEpoch !== accountEpochRef.current || generationAbortRef.current !== activeGeneration) throw new MediaGenerationAccountChangedError();
          if (activeGeneration.recoveryPaused) throw new MediaGenerationRecoveryPausedError();
        };
        const interruptible = <T,>(task: Promise<T>): Promise<T> => {
          if (recoveryController.signal.aborted) {
            try { assertRecoveryCurrent(); } catch (error) { return Promise.reject(error); }
            return Promise.reject(new MediaGenerationAccountChangedError());
          }
          return new Promise<T>((resolve, reject) => {
            const aborted = () => {
              try { assertRecoveryCurrent(); } catch (error) { reject(error); return; }
              reject(new MediaGenerationAccountChangedError());
            };
            recoveryController.signal.addEventListener("abort", aborted, { once: true });
            task.then(value => { recoveryController.signal.removeEventListener("abort", aborted); resolve(value); }, error => { recoveryController.signal.removeEventListener("abort", aborted); reject(error); });
          });
        };
        const waitForNextCheck = () => new Promise<void>((resolve, reject) => {
          const aborted = () => {
            window.clearTimeout(timer);
            recoveryController.signal.removeEventListener("abort", aborted);
            try { assertRecoveryCurrent(); } catch (error) { reject(error); return; }
            reject(new MediaGenerationAccountChangedError());
          };
          const timer = window.setTimeout(() => { recoveryController.signal.removeEventListener("abort", aborted); resolve(); }, GENERATION_RECOVERY_POLL_MS);
          recoveryController.signal.addEventListener("abort", aborted, { once: true });
          if (recoveryController.signal.aborted) aborted();
        });
        if (activeGeneration.cancelTask) {
          const acknowledgement = await activeGeneration.cancelTask.catch(() => null);
          assertRecoveryCurrent();
          if (acknowledgement?.status === "failed" || acknowledgement?.status === "expired") {
            clearCurrentAttempt();
            void loadQuota({ force: true });
            throw new MediaGenerationCancelledError();
          }
        }
        let missingChecks = 0;
        let unavailableChecks = 0;
        for (let check = 0; check < GENERATION_RECOVERY_MAX_CHECKS; check += 1) {
          assertRecoveryCurrent();
          try {
            const response = await interruptible(fetch(`/api/media-generation/status?requestId=${encodeURIComponent(requestId)}`, {
              method: "GET", credentials: "include", cache: "no-store", signal: recoveryController.signal,
            }));
            const payload = await interruptible(readJson(response));
            const data = payload && typeof payload === "object" ? payload as Record<string, unknown> : null;
            assertRecoveryCurrent();
            if (response.ok && data?.ok === true && data.status === "completed" && data.item && typeof data.item === "object") {
              const recoveredQuota = await interruptible(loadQuota({ force: true }));
              assertRecoveryCurrent();
              return { ok: true, status: 200, payload: recoveredQuota ? { ...data, quota: recoveredQuota } : data };
            }
            if (response.ok && data?.ok === true && (data.status === "failed" || data.status === "expired")) {
              clearCurrentAttempt();
              void loadQuota({ force: true });
              if (activeGeneration.cancelRequested) throw new MediaGenerationCancelledError();
              return { ok: false, status: 502, payload: {
                ok: false, code: readErrorCode(payload) || "AI_MEDIA_GENERATION_FAILED",
                error: readErrorMessage(payload, "La génération a échoué sans cause identifiable. Réessayez ou contactez l’assistance avec le moteur et l’heure de la tentative."),
              } };
            }
            if (response.status === 404 && data?.status === "missing") {
              missingChecks += 1;
              unavailableChecks = 0;
              if (missingChecks >= GENERATION_RECOVERY_MAX_MISSING_CHECKS) break;
            } else if (response.status === 202 && data?.status === "processing") {
              missingChecks = 0;
              unavailableChecks = 0;
            } else if (response.status === 410 && data?.status === "completed") {
              clearCurrentAttempt();
              return { ok: false, status: 410, payload: { ok: false, error: "Le média enregistré n’est plus disponible." } };
            } else {
              unavailableChecks += 1;
              if (unavailableChecks >= GENERATION_RECOVERY_MAX_MISSING_CHECKS) break;
            }
          } catch (caught) {
            if (caught instanceof MediaGenerationAccountChangedError || caught instanceof MediaGenerationCancelledError || caught instanceof MediaGenerationRecoveryPausedError) throw caught;
            assertRecoveryCurrent();
            if (recoveryController.signal.aborted || !mountedRef.current || requestEpoch !== accountEpochRef.current) throw new MediaGenerationAccountChangedError();
            unavailableChecks += 1;
            if (unavailableChecks >= GENERATION_RECOVERY_MAX_MISSING_CHECKS) break;
          }
          await waitForNextCheck();
        }
        // A missing job or disconnected response never proves a free stop.
        // Keep the same request ID; recovery performs no generation POST.
        throw new Error("La génération n’a pas encore pu être vérifiée. Son identifiant est conservé pour récupérer le même média.");
      };

      const finishGeneration = async (publicResponse: Awaited<ReturnType<typeof readAiMediaGenerationResponse>>) => {
        if (activeGeneration.recoveryPaused) throw new MediaGenerationRecoveryPausedError();
        activeGeneration.billingLocked = true;
        if (generationAbortRef.current === activeGeneration) setCancellable(false);
        const payload = publicResponse.payload;
        if (!publicResponse.ok) {
          if (publicResponse.status === 429) {
            const responseQuota =
              payload && typeof payload === "object" && "quota" in payload
                ? (payload as { quota?: unknown }).quota
                : null;
            if (
              responseQuota &&
              typeof responseQuota === "object" &&
              mountedRef.current &&
              requestEpoch === accountEpochRef.current
            ) {
              const normalizedQuota = normalizeQuota(responseQuota, quotaRef.current);
              quotaRef.current = normalizedQuota;
              setQuota(normalizedQuota);
            }
            // Confirm the authoritative counter even when an older server did
            // not include it in the 429 response.
            void loadQuota({ force: true });
          }
          const errorCode = readErrorCode(payload);
          if (!shouldKeepGenerationRequestId(publicResponse.status, errorCode)) {
            clearCurrentAttempt();
          }
          throw createClientAiMediaGenerationError(payload, "La génération du média a échoué.", publicResponse.status);
        }
        // Une réponse 2xx tronquée reste incertaine : le serveur a pu enregistrer
        // le média. Conserver l'id permet au retry de rejouer le job au lieu de
        // payer une seconde génération.
        if (!payload || typeof payload !== "object") {
          throw new Error(
            "La réponse de génération est incomplète. Réessayez."
          );
        }
        const data = payload as Record<string, unknown>;
        if (data.ok !== true || !data.item || typeof data.item !== "object") {
          throw createClientAiMediaGenerationError(payload, "Le média généré est incomplet.");
        }
        if (!mountedRef.current || requestEpoch !== accountEpochRef.current) {
          if (mountedRef.current) {
            setOriginChangedNotice(true);
            void loadQuota({ force: true });
          }
          throw new MediaGenerationAccountChangedError();
        }
        const hasReturnedQuota = Boolean(
          data.quota && typeof data.quota === "object"
        );
        const normalizedQuota = hasReturnedQuota
          ? normalizeQuota(data.quota, quotaRef.current)
          : quotaRef.current || normalizeQuota(null);
        const soundtrackSource =
          data.soundtrack && typeof data.soundtrack === "object"
            ? (data.soundtrack as Record<string, unknown>)
            : null;
        const soundtrack =
          soundtrackSource && typeof soundtrackSource.id === "string"
            ? {
                id: soundtrackSource.id,
                name:
                  typeof soundtrackSource.name === "string"
                    ? soundtrackSource.name
                    : soundtrackSource.id,
              }
            : null;
        const rawVideoEngineResult = data.videoEngineResult;
        const videoEngineResult: MediaGenerationVideoEngineResult | null =
          normalizeAiMediaVideoEngine(rawVideoEngineResult) ||
          rawVideoEngineResult === "omni_veo_fallback" ||
          rawVideoEngineResult === "veo_omni_fallback" ||
          rawVideoEngineResult === "local_fallback"
            ? rawVideoEngineResult as MediaGenerationVideoEngineResult
            : null;
        const recordedEstimate = data.estimatedDurationSeconds;
        const estimatedDurationSeconds = typeof recordedEstimate === "number" && Number.isSafeInteger(recordedEstimate) && recordedEstimate > 0
          ? recordedEstimate : submittedDurationSeconds;
        const nextResult: MediaGenerationResult = {
          item: data.item as MediaLibraryPickerItem,
          format: ["square", "portrait", "story", "landscape"].includes(String(data.format)) ? data.format as MediaGenerationFormat : request.format,
          quota: normalizedQuota,
          soundtrack,
          videoEngineResult,
          ...(videoEngineResult === "heygen-avatar" && estimatedDurationSeconds !== undefined ? { estimatedDurationSeconds } : {}),
          recovered: !activeGeneration.backgroundRendering && (data.recovered === true || Boolean(recoveryPointer) || activeGeneration.recovering),
          creditsUsed: typeof data.creditsUsed === "number" && Number.isSafeInteger(data.creditsUsed) && data.creditsUsed >= 0 ? data.creditsUsed : null,
          draft: data.draft !== false,
        };
        if (mountedRef.current) {
          completionStartedRef.current = true;
          if (hasReturnedQuota) {
            quotaRef.current = normalizedQuota;
            setQuota(normalizedQuota);
          }
          await animateProgressToCompletion({
            from: progressRef.current,
            isActive: () =>
              mountedRef.current &&
              requestEpoch === accountEpochRef.current &&
              generationAbortRef.current === activeGeneration &&
              !activeGeneration.recoveryPaused &&
              (!controller.signal.aborted || activeGeneration.recovering),
            onProgress: (value) => {
              progressRef.current = Math.max(progressRef.current, value);
              setProgress((current) => Math.max(current, value));
            },
          });
        }
        if (!mountedRef.current || requestEpoch !== accountEpochRef.current) {
          throw new MediaGenerationAccountChangedError();
        }
        if (activeGeneration.recoveryPaused) throw new MediaGenerationRecoveryPausedError();
        if (
          (controller.signal.aborted && !activeGeneration.recovering) ||
          generationAbortRef.current !== activeGeneration
        ) {
          throw new MediaGenerationCancelledError();
        }
        if (mountedRef.current) {
          resultRef.current = nextResult;
          setResult(nextResult);
          setStatus("success");
          setCancellationPending(false);
          if (nextResult.draft) writeAiMediaGenerationRecovery(recoveryStorage(), originAccountId, {
            requestId, kind: request.kind, format: nextResult.format, mediaId: nextResult.item.id,
          });
          clearCurrentAttempt(nextResult.draft);
        }
        if (!hasReturnedQuota) {
          void loadQuota({ force: true });
        }
        return nextResult;
      };

      const runAttempt = async (action: () => Promise<MediaGenerationResult>) => {
        if (!mountedRef.current || requestEpoch !== accountEpochRef.current) throw new MediaGenerationAccountChangedError();
        generationAbortRef.current = activeGeneration;
        activeGeneration.recoveryPaused = false;
        generationKindRef.current = request.kind;
        completionStartedRef.current = false;
        progressRef.current = Math.max(4, progressRef.current);
        setStatus("generating");
        setProgress(progressRef.current);
        setError("");
        setCanRecover(false);
        setCancellationPending(activeGeneration.cancelRequested);
        setCancellable(!activeGeneration.billingLocked);
        try { return await action(); } catch (caught) {
        if (caught instanceof MediaGenerationAccountChangedError) throw caught;
        if (caught instanceof MediaGenerationRecoveryPausedError) {
          if (mountedRef.current && requestEpoch === accountEpochRef.current && generationAbortRef.current === activeGeneration) {
            setCanRecover(pendingRecoveryRef.current?.requestId === requestId);
            setRecoveryContext({ kind: request.kind, format: request.format });
            setCancellationPending(false);
            setError("");
            setStatus("idle");
          }
          throw caught;
        }
        if (
          caught instanceof MediaGenerationCancelledError
        ) {
          if (mountedRef.current && requestEpoch === accountEpochRef.current) {
            completionStartedRef.current = false;
            progressRef.current = 0;
            setCancellable(false);
            setCancellationPending(false);
            setError("");
            setStatus("idle");
            setProgress(0);
          }
          throw new MediaGenerationCancelledError();
        }
        if (!mountedRef.current || requestEpoch !== accountEpochRef.current) {
          throw new MediaGenerationAccountChangedError();
        }
        const message = getClientAiMediaGenerationErrorMessage(caught,
          getSafeClientErrorMessage(caught, "La génération du média a échoué."));
        if (mountedRef.current) {
          completionStartedRef.current = false;
          setError(message);
          setCanRecover(pendingRecoveryRef.current?.requestId === requestId);
          setCancellationPending(false);
          progressRef.current = 0;
          setStatus("error");
          setProgress(0);
        }
        throw caught instanceof Error ? caught : new Error(message);
      } finally {
        activeGeneration.recoveryController?.abort();
        if (generationAbortRef.current === activeGeneration) {
          generationAbortRef.current = null;
          if (mountedRef.current) { setCancellable(false); setRecovering(false); setCanPauseRecovery(false); }
        }
      }
      };

      const recover = () => runAttempt(() => recoverExistingAttempt(activeGeneration.backgroundRendering ? "generation" : "recovery").then(finishGeneration));
      const abandon = async () => {
        activeGeneration.cancelRequested = true;
        activeGeneration.cancelTask = activeGeneration.cancel();
        try { return await recover(); }
        catch (error) { if (error instanceof MediaGenerationCancelledError) return null; throw error; }
      };
      if (recoveryPointer) {
        pendingRecoveryRef.current = { requestId, mediaId: recoveryPointer.mediaId, epoch: requestEpoch, run: recover, cancel: abandon };
        if (cancelBeforeRecovery) activeGeneration.cancelTask = activeGeneration.cancel();
        return recover();
      }
      return runAttempt(async () => {
        let publicResponse: Awaited<ReturnType<typeof readAiMediaGenerationResponse>>;
        let billingAcknowledged = false;
        try {
        const providedNarrator = request.kind === "video" && request.withNarration && request.teamVideoSpeechMode !== "characters" && request.narrationVoiceMode === "provided";
        const response = await fetch("/api/media-generation/generate", {
          method: "POST",
          credentials: "include",
          cache: "no-store",
          headers: { "content-type": "application/json", accept: AI_MEDIA_GENERATION_STREAM_TYPE },
          signal: controller.signal,
          body: JSON.stringify({
            contractVersion: 4,
            creationMode: request.creationMode || "guided",
            freePrompt: request.creationMode === "free" ? request.freePrompt : undefined,
            publicationSubject: request.creationMode === "free" && request.kind === "image" ? request.publicationSubject : undefined,
            spokenScript: request.creationMode === "free" && request.kind === "video" ? request.spokenScript : undefined,
            ...(request.creationMode === "free" && request.kind === "video" && request.exactDialogue !== undefined ? { exactDialogue: request.exactDialogue } : {}),
            withSubtitles: request.creationMode === "free" && request.kind === "video" ? request.withSubtitles === true : undefined,
            useBusinessDna: request.creationMode === "free" ? request.useBusinessDna === true : undefined,
            operation: request.operation || "generate",
            inputMode: request.inputMode || "legacy",
            generationMode:
              request.operation === "modify"
                ? undefined
                : request.generationMode ||
                  (request.inspirationImages?.length
                    ? "inspiration"
                    : "ai_free"),
            peopleCriterion:
              request.operation === "modify"
                ? undefined
                : request.peopleCriterion || "auto",
            settingCriterion:
              request.operation === "modify"
                ? undefined
                : request.settingCriterion || "auto",
            focusCriterion:
              request.operation === "modify"
                ? undefined
                : request.focusCriterion || "auto",
            modificationSourceWidth:
              request.operation === "modify"
                ? request.modificationSourceWidth
                : undefined,
            modificationSourceHeight:
              request.operation === "modify"
                ? request.modificationSourceHeight
                : undefined,
            requestId,
            expectedCredits: request.expectedCredits,
            creditTariffVersion: request.creditTariffVersion,
            creditQuoteId: request.creditQuoteId,
            teamVideoProviderConsent: request.kind === "video" ? request.teamVideoProviderConsent : undefined,
            imageEngine: request.kind === "image" ? request.imageEngine || "openai" : undefined,
            videoResolution: request.kind === "video" ? request.videoResolution : undefined,
            kind: request.kind,
            subjectSource: request.subjectSource,
            idea,
            aiInstruction: normalizeMediaGenerationAiInstruction(request),
            textMode: request.textMode,
            exactText: request.exactText,
            videoTextPosition: request.kind === "video" && textMode === "exact" ? request.videoTextPosition ?? "bottom" : undefined,
            imageTextPosition: request.kind === "image" && request.creationMode === "free" ? request.imageTextPosition : undefined,
            withText: textMode !== "none",
            textKeywords: textMode === "ai" ? request.textKeywords : [],
            withMusic:
              request.kind === "video" ? Boolean(request.withMusic) : undefined,
            soundtrackId: request.kind === "video" && request.withMusic ? request.soundtrackId || undefined : undefined,
            soundtrackStartMs: request.kind === "video" && request.withMusic && request.soundtrackId &&
              typeof request.soundtrackStartMs === "number" && Number.isSafeInteger(request.soundtrackStartMs) &&
              request.soundtrackStartMs > 0 && request.soundtrackStartMs <= 86_400_000 ? request.soundtrackStartMs : undefined,
            withNarration:
              request.kind === "video"
                ? Boolean(request.withNarration)
                : undefined,
            narrationVoice:
              request.kind === "video" && (request.withNarration || request.withCharacterVoiceover || request.exactDialogue?.some(turn => turn.speaker === "ai_voice"))
                ? request.narrationVoice || "female"
                : undefined,
            narrationVoiceVariant:
              request.kind === "video" && (request.withNarration || request.withCharacterVoiceover || request.exactDialogue?.some(turn => turn.speaker === "ai_voice"))
                ? request.narrationVoiceVariant
                : undefined,
            narrationVoiceMode: providedNarrator ? "provided" : undefined,
            narrationVoiceSample: providedNarrator ? request.narrationVoiceSample : undefined,
            narrationVoiceConsent: providedNarrator ? request.narrationVoiceConsent === true : undefined,
            narrationVoiceGender: providedNarrator ? request.narrationVoiceGender || "auto" : undefined,
            characterVoiceGender: request.kind === "video" && request.teamVideoSpeechMode === "characters" && !request.inspirationImages?.some(image => image.role === "character") ? request.characterVoiceGender : undefined,
            ...(request.withCharacterVoiceover === true ? { withCharacterVoiceover: true } : {}),
            ...(request.requireExplicitCharacterVoiceGender === true ? { requireExplicitCharacterVoiceGender: true } : {}),
            characterVoiceVariant: request.kind === "video" && request.teamVideoSpeechMode === "characters" && !request.inspirationImages?.some(image => image.role === "character") ? request.characterVoiceVariant : undefined,
            format: request.format,
            typology: request.typology || "service",
            visualStyle: request.visualStyle || "brand",
            visualDirection: request.visualDirection || "auto",
            imagePurpose: request.imagePurpose || "auto",
            shotType: request.shotType || "auto",
            creativity: request.creativity || "faithful",
            videoEngine:
              request.kind === "video"
                ? request.videoEngine || "omni"
                : undefined,
            ...(request.heygenVideoMode === "cinematic" ? { heygenVideoMode: "cinematic" } : {}),
            imageStyle: request.imageStyle,
            peopleMode: request.peopleMode,
            useBrandColors: request.useBrandColors,
            logoMode: request.logoMode,
            teamVideoMode:
              hasAnimationSourceImage(
                request.kind,
                request.inspirationImages
              ) ||
              (request.kind === "video" && request.inputMode === "essential")
                ? request.inputMode === "essential"
                  ? "cinematic"
                  : request.teamVideoMode || "montage"
                : undefined,
            teamVideoSpeechMode:
              request.kind === "video" &&
              (request.inputMode === "essential" ||
                (hasAnimationSourceImage(
                  request.kind,
                  request.inspirationImages
                ) &&
                  request.teamVideoMode === "cinematic"))
                ? request.teamVideoSpeechMode || "voiceover"
                : undefined,
            teamVideoVeoConsent:
              request.kind === "video" &&
              (request.identityMode || request.videoCharacterMode) ===
                "reference_team" &&
              request.teamVideoMode === "cinematic"
                ? Boolean(request.teamVideoVeoConsent)
                : undefined,
            identityMode:
              request.peopleMode !== "none"
                ? request.identityMode || request.videoCharacterMode || "auto"
                : "auto",
            // Alias envoyé pendant la transition pour les serveurs vidéo plus anciens.
            videoCharacterMode:
              request.kind === "video"
                ? request.identityMode || request.videoCharacterMode || "auto"
                : undefined,
            identityConsent: hasStrictIdentityReferences(request)
              ? Boolean(request.identityConsent)
              : undefined,
            identityReferenceSetId: request.inspirationImages?.length
              ? request.identityReferenceSetId
              : undefined,
            durationSeconds:
              request.kind === "video"
                ? request.durationSeconds || 16
                : undefined,
            sceneMode: request.kind === "video" ? resolveMediaGenerationSceneMode(request) : undefined,
            connectScenes: resolveMediaGenerationConnectScenes(request),
            inspirationImages: request.inspirationImages?.length
              ? request.inspirationImages.map((image) => ({
                  mimeType: image.mimeType,
                  data: image.data,
                  role: image.role,
                  usage: image.usage,
                  characterIndex: image.characterIndex,
                  characterName: image.role === "character" ? image.characterName : undefined,
                  voiceMode: request.kind === "video" && image.role === "character" ? image.voiceMode || "ai" : undefined,
                  voiceSample: request.kind === "video" && isProvidedCharacterVoice(image) ? image.voiceSample : undefined,
                  aiVoiceGender: request.kind === "video" && image.role === "character" && !isProvidedCharacterVoice(image) ? image.aiVoiceGender : undefined,
                  aiVoiceVariant: request.kind === "video" && image.role === "character" && !isProvidedCharacterVoice(image) ? image.aiVoiceVariant : undefined,
                }))
              : undefined,
            source: request.source,
          }),
        });
        publicResponse = await readAiMediaGenerationResponse(response, (source) => {
          // Legacy JSON locks the UI at headers without a billing event.
          billingAcknowledged = source === "billing_locked";
          activeGeneration.billingLocked = true;
          if (mountedRef.current && requestEpoch === accountEpochRef.current && generationAbortRef.current === activeGeneration) setCancellable(false);
        });
        } catch {
          pendingRecoveryRef.current = { requestId, epoch: requestEpoch, run: recover, cancel: abandon };
          publicResponse = await recoverExistingAttempt();
        }
        const finalPayload = publicResponse.payload && typeof publicResponse.payload === "object" ? publicResponse.payload as Record<string, unknown> : null;
        const responseCode = readErrorCode(finalPayload);
        // The limiter runs before reservation. A refusal of a new request has
        // no job to poll, but cannot settle an earlier or already billed attempt.
        const refusedBeforeReservation = publicResponse.status === 503 && responseCode === "rate_limiter_unavailable" &&
          !billingAcknowledged && !activeGeneration.cancelRequested && previousAttempt?.requestId !== requestId;
        if ((publicResponse.ok && (finalPayload?.ok !== true || !finalPayload.item || typeof finalPayload.item !== "object")) ||
          // An error response can follow durable persistence or a lost ACK.
          // Only the scoped job status can confirm failure; this GET never
          // reserves credits or submits another provider generation.
          (!activeGeneration.recovering && publicResponse.status >= 500 && !refusedBeforeReservation &&
            !["AI_MEDIA_CREDITS_NOT_READY", "AI_MEDIA_STUDIO_DISABLED"].includes(responseCode)) ||
          shouldKeepGenerationRequestId(publicResponse.status, responseCode)) {
          pendingRecoveryRef.current = { requestId, epoch: requestEpoch, run: recover, cancel: abandon };
          const acceptedInBackground = publicResponse.status === 202 && responseCode === "AI_MEDIA_FINALIZATION_PENDING";
          if (acceptedInBackground) writeAiMediaGenerationRecovery(recoveryStorage(),originAccountId,{requestId,kind:request.kind,format:request.format,phase:"rendering"});
          publicResponse = await recoverExistingAttempt(acceptedInBackground ? "generation" : "recovery");
        }
        return finishGeneration(publicResponse);
      });
    },
    [loadQuota]
  );

  const generate = useCallback((request: MediaGenerationRequest) => executeGeneration(request), [executeGeneration]);

  useEffect(() => {
    const accountId = quota?.accountId;
    if (!accountId || generationAbortRef.current || pendingRecoveryRef.current || resultRef.current) return;
    const pointer = readAiMediaGenerationRecovery(recoveryStorage(), accountId);
    if (!pointer) return;
    if (pointer.phase === "rendering" && !pointer.mediaId) {
      void executeGeneration(recoveryRequest(pointer),pointer).catch(() => undefined);
      return;
    }
    setRecoveryContext({ kind: pointer.kind, format: pointer.format });
    pendingRecoveryRef.current = {
      requestId: pointer.requestId, mediaId: pointer.mediaId, hydratedFromStorage: true, epoch: accountEpochRef.current,
      run: () => executeGeneration(recoveryRequest(pointer), pointer),
      cancel: async () => {
        try { return await executeGeneration(recoveryRequest(pointer), pointer, true); }
        catch (error) { if (error instanceof MediaGenerationCancelledError) return null; throw error; }
      },
    };
    setCanRecover(true);
  }, [quota?.accountId, executeGeneration]);

  useEffect(() => {
    const accountId = quota?.accountId;
    if (!accountId) return;
    const epoch = accountEpochRef.current;
    const storageKey = `inrcy:media-generation-recovery:v1:${encodeURIComponent(accountId)}`;
    let disposed = false;
    let controller: AbortController | null = null;
    let timeout: number | undefined;
    const isCurrent = () => !disposed && mountedRef.current && epoch === accountEpochRef.current && quotaRef.current?.accountId === accountId;
    const reconcile = async () => {
      const pending = pendingRecoveryRef.current;
      if (!isCurrent() || controller || !pending || pending.epoch !== epoch || generationAbortRef.current || resultRef.current ||
        readAiMediaGenerationRecovery(recoveryStorage(), accountId)) return;
      controller = new AbortController();
      const activeController = controller;
      timeout = window.setTimeout(() => activeController.abort(), 10_000);
      try {
        // Another tab may have accepted this result. A removed local pointer
        // alone never proves success or authorizes losing a paid recovery.
        const response = await fetch(`/api/media-generation/status?requestId=${encodeURIComponent(pending.requestId)}`, {
          method: "GET", credentials: "include", cache: "no-store",
          signal: activeController.signal,
        });
        const payload = await readJson(response);
        const data = payload && typeof payload === "object" ? payload as Record<string, unknown> : null;
        const item = data?.item && typeof data.item === "object" ? data.item as Record<string, unknown> : null;
        if (!response.ok || data?.ok !== true || data.status !== "completed" || data.draft !== false ||
          typeof item?.id !== "string" || !item.id || (pending.mediaId && item.id !== pending.mediaId)) return;
        if (!isCurrent() || generationAbortRef.current || resultRef.current || pendingRecoveryRef.current !== pending ||
          readAiMediaGenerationRecovery(recoveryStorage(), accountId)) return;
        pendingRecoveryRef.current = null;
        if (pendingGenerationAttemptRef.current?.requestId === pending.requestId) pendingGenerationAttemptRef.current = null;
        setCanRecover(false);
        setRecoveryContext(null);
        setError("");
        setStatus("idle");
        // Keep every creative input and the current result untouched.
        void loadQuota({ force: true, expectedAccountId: accountId, canApply: isCurrent });
      } catch { /* An uncertain read keeps the exact recovery available. */ }
      finally {
        if (timeout !== undefined) window.clearTimeout(timeout);
        timeout = undefined;
        controller = null;
      }
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === storageKey || event.key === null) void reconcile();
    };
    const onFocus = () => { void reconcile(); };
    const onVisible = () => { if (window.document?.visibilityState === "visible") void reconcile(); };
    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", onFocus);
    window.document?.addEventListener("visibilitychange", onVisible);
    // Activity may resume after the other tab's storage event was missed.
    if (pendingRecoveryRef.current?.hydratedFromStorage) void reconcile();
    return () => {
      disposed = true;
      controller?.abort();
      if (timeout !== undefined) window.clearTimeout(timeout);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", onFocus);
      window.document?.removeEventListener("visibilitychange", onVisible);
    };
  }, [quota?.accountId, loadQuota]);

  const pauseRecovery = useCallback(() => {
    const active = generationAbortRef.current;
    if (!mountedRef.current || !active?.recovering || !active.recoveryController || active.recoveryPaused || active.cancelRequested || active.cancelTask ||
      pendingRecoveryRef.current?.requestId !== active.requestId || pendingRecoveryRef.current.epoch !== accountEpochRef.current) return false;
    active.recoveryPaused = true;
    active.recoveryController.abort();
    setRecovering(false);
    setCanPauseRecovery(false);
    setCanRecover(true);
    setRecoveryContext({ kind: active.kind, format: active.format });
    setCancellationPending(false);
    setError("");
    setStatus("idle");
    return true;
  }, []);

  const cancelGeneration = useCallback(() => {
    const active = generationAbortRef.current;
    if (!active || active.billingLocked) return false;
    active.cancelRequested = true;
    active.billingLocked = true;
    active.cancelTask = active.cancel();
    // The stream may be disconnected, but this scoped cancellation request
    // durably closes an absent key instead of treating a 404 as an ACK.
    void active.cancelTask.catch(() => undefined);
    active.controller.abort();
    if (mountedRef.current) {
      setCancellable(false);
      setCancellationPending(true);
      setError("");
    }
    return true;
  }, []);

  const retryRecovery = useCallback(() => {
    if (!mountedRef.current) throw new MediaGenerationAccountChangedError();
    if (generationAbortRef.current) throw new Error("Une génération est déjà en cours.");
    const pending = pendingRecoveryRef.current;
    if (!pending || pending.epoch !== accountEpochRef.current) throw new Error("Aucune génération en attente de récupération.");
    return pending.run();
  }, []);

  const cancelRecovery = useCallback(() => {
    if (!mountedRef.current) throw new MediaGenerationAccountChangedError();
    if (generationAbortRef.current) throw new Error("Une génération est déjà en cours.");
    const pending = pendingRecoveryRef.current;
    if (!pending || pending.epoch !== accountEpochRef.current) throw new Error("Aucune génération en attente de récupération.");
    return pending.cancel();
  }, []);

  const acceptDraft = useCallback(
    async (candidate?: MediaGenerationResult | null) => {
      const requested = candidate || resultRef.current;
      if (!requested) {
        throw new Error("Aucun média temporaire à valider.");
      }

      const latest = resultRef.current;
      if (latest?.item.id === requested.item.id && !latest.draft) {
        return latest;
      }
      if (!requested.draft) return requested;

      const requestEpoch = accountEpochRef.current;
      let acceptedItem: MediaLibraryPickerItem | null = null;
      let lastAcceptanceError = new Error(
        "Le média n’a pas pu être enregistré. Réessayez : le même média sera conservé."
      );

      // POST est idempotent côté serveur. Une réponse perdue après la promotion
      // du brouillon peut donc être rejouée sans créer de fichier ni consommer
      // un second quota.
      for (
        let attempt = 0;
        attempt < DRAFT_ACCEPT_RETRY_DELAYS_MS.length;
        attempt += 1
      ) {
        const delayMs = DRAFT_ACCEPT_RETRY_DELAYS_MS[attempt];
        if (delayMs > 0) await waitForDraftAcceptanceRetry(delayMs);
        if (!mountedRef.current || requestEpoch !== accountEpochRef.current) {
          throw new MediaGenerationAccountChangedError();
        }

        let retryableFailure = true;
        try {
          const response = await fetch(
            `${mediaDraftEndpoint(requested.item.id)}/accept`,
            {
              method: "POST",
              credentials: "include",
              cache: "no-store",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ contractVersion: 2 }),
            }
          );
          const payload = await readJson(response);
          const data =
            payload && typeof payload === "object"
              ? (payload as Record<string, unknown>)
              : null;

          if (
            response.ok &&
            data?.ok === true &&
            data.item &&
            typeof data.item === "object"
          ) {
            acceptedItem = data.item as MediaLibraryPickerItem;
            break;
          }

          lastAcceptanceError = new Error(
            readErrorMessage(
              payload,
              response.ok
                ? "La réponse de validation du média est incomplète."
                : "Le média n’a pas pu être enregistré.",
              response.ok ? undefined : response.status
            )
          );
          if (
            !response.ok &&
            !isRetryableDraftAcceptanceStatus(response.status)
          ) {
            retryableFailure = false;
          }
        } catch (caught) {
          if (caught instanceof MediaGenerationAccountChangedError)
            throw caught;
          lastAcceptanceError =
            caught instanceof Error ? caught : lastAcceptanceError;
        }
        const isLastAttempt =
          attempt === DRAFT_ACCEPT_RETRY_DELAYS_MS.length - 1;
        if (!retryableFailure || isLastAttempt) break;
      }

      // A successful library promotion can outlive every lost HTTP reply.
      // Read the owning job once before reporting failure, using only the
      // recovery pointer for this exact media and account. No generation POST.
      if (!acceptedItem && mountedRef.current && requestEpoch === accountEpochRef.current) {
        const pointer = readAiMediaGenerationRecovery(recoveryStorage(), quotaRef.current?.accountId || "");
        if (pointer?.mediaId === requested.item.id) {
          try {
            const { ok, payload } = await withBrowserRequestTimeout(10_000, async signal => {
              const response = await fetch(`/api/media-generation/status?requestId=${encodeURIComponent(pointer.requestId)}`, {
                credentials: "include", cache: "no-store", signal,
              });
              return { ok: response.ok, payload: await readJson(response) };
            });
            const data = payload && typeof payload === "object" ? payload as Record<string, unknown> : null;
            const item = data?.item && typeof data.item === "object" ? data.item as MediaLibraryPickerItem : null;
            if (ok && data?.ok === true && data.status === "completed" && data.draft === false && item?.id === requested.item.id) {
              acceptedItem = item;
            }
          } catch { /* Keep the paid draft and its recovery pointer on an uncertain read. */ }
        }
      }
      if (!acceptedItem) throw lastAcceptanceError;
      if (!mountedRef.current || requestEpoch !== accountEpochRef.current) {
        throw new MediaGenerationAccountChangedError();
      }

      const acceptedResult: MediaGenerationResult = {
        ...requested,
        item: acceptedItem,
        draft: false,
      };
      resultRef.current = acceptedResult;
      setResult(acceptedResult);
      clearAiMediaGenerationRecoveryForMedia(recoveryStorage(), quotaRef.current?.accountId || "", requested.item.id);
      return acceptedResult;
    },
    []
  );

  const discardDraft = useCallback(
    async (candidate?: MediaGenerationResult | null) => {
      const requested = candidate || resultRef.current;
      if (!requested || !requested.draft) return;
      const requestEpoch = accountEpochRef.current;
      const discardAccountId = requested.quota?.accountId || quotaRef.current?.accountId || null;
      const confirmed = await discardMediaGenerationDraft(requested.item.id, {
        accountId: discardAccountId,
        kind: requested.item.media_type === "video" ? "video" : "image",
        isCurrent: () => mountedRef.current && requestEpoch === accountEpochRef.current && quotaRef.current?.accountId === discardAccountId,
      });
      if (!mountedRef.current || requestEpoch !== accountEpochRef.current) return;
      if (!confirmed) throw new Error("La suppression du brouillon n’a pas encore pu être confirmée. Réessayez avant de générer un autre média.");
      if (resultRef.current?.item.id === requested.item.id) {
        resultRef.current = null;
        setResult(null);
        completionStartedRef.current = false;
        progressRef.current = 0;
        setProgress(0);
        setError("");
        setStatus("idle");
      }
    },
    []
  );

  const reset = useCallback(() => {
    // A normal reset must not hide a paid attempt or lose its idempotency key.
    // Account changes and unmount have their own presentation cleanup above.
    if (generationAbortRef.current?.billingLocked || pendingRecoveryRef.current) return;
    generationAbortRef.current?.controller.abort();
    generationAbortRef.current = null;
    pendingGenerationAttemptRef.current = null;
    pendingRecoveryRef.current = null;
    resultRef.current = null;
    completionStartedRef.current = false;
    progressRef.current = 0;
    setStatus("idle");
    setProgress(0);
    setError("");
    setResult(null);
    setOriginChangedNotice(false);
    setCancellable(false);
    setCancellationPending(false);
    setCanRecover(false);
    setRecoveryContext(null);
  }, []);

  return {
    quota,
    status,
    progress,
    error,
    result,
    originChangedNotice,
    cancellable,
    cancellationPending,
    canRecover,
    recovering,
    canPauseRecovery,
    recoveryContext,
    busy: status === "generating",
    quotaLoading: status === "loading-quota",
    loadQuota,
    generate,
    cancelGeneration,
    retryRecovery,
    pauseRecovery,
    cancelRecovery,
    acceptDraft,
    discardDraft,
    reset,
  };
}
