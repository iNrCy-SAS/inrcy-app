import {
  AI_MEDIA_PUBLIC_ERROR_CATALOG,
  classifyAiMediaGenerationError,
  isAiMediaContentPolicyRejection,
  isAiMediaProviderBillingFailure,
} from "./aiMediaGenerationPublicErrors.ts";
import { INR_AGENT_MEDIA_UNREADABLE, isPermanentlyUnreadableInrAgentMedia } from "./inrAgentMediaUnderstandingError.ts";

export const INR_AGENT_EDITORIAL_SLOT_CHANGED = "INR_AGENT_EDITORIAL_SLOT_CHANGED";
export const INR_AGENT_WRITER_TIMEOUT = "INR_AGENT_PUBLICATION_WRITER_TIMEOUT";
export const INR_AGENT_WRITER_TIMEOUT_MESSAGE = "La rédaction de la publication a dépassé le délai. Les médias déjà créés sont conservés.";
export const INR_AGENT_BANK_UNAVAILABLE_MESSAGE = "La banque iNrCy ne contient actuellement aucune image Magnific disponible pour ce métier.";

export function isInrAgentPublicationWriterTimeout(error: unknown) {
  if (!error || typeof error !== "object") return false;
  const { code, status, name, message } = error as Record<string, unknown>;
  if (code === "fetch_timeout" || code === "ai_operation_deadline_exceeded" || status === 408 || status === 504) return true;
  if (code && code !== "ai_gateway_unavailable") return false;
  return name === "TimeoutError" || /\b(?:timed out|timeout|deadline exceeded)\b/i.test(String(message || ""));
}

export const INR_AGENT_EDITORIAL_MAX_TRANSIENT_ATTEMPTS = 8;
export const INR_AGENT_EDITORIAL_MAX_QUOTA_ATTEMPTS = 12;
export const INR_AGENT_EDITORIAL_TRANSIENT_RETRY_DELAY_MS = 15 * 60 * 1000;
export const INR_AGENT_EDITORIAL_QUOTA_RETRY_DELAY_MS = 6 * 60 * 60 * 1000;
export const INR_AGENT_LEGACY_IMAGE_REPAIR_VERSION = 1;

// These retries only schedule an existing publication. Never spend a generation
// credit to retry scheduling. Four delays allow at most five attempts per revision.
const AUTOMATIC_SCHEDULE_DELAYS_MINUTES = [5, 15, 60, 180] as const;
const SCHEDULE_REVIEW_MESSAGES = {
  INR_AGENT_TIKTOK_SETTINGS_REQUIRED: "TikTok attend la validation de ses paramètres avant programmation.",
  INR_AGENT_DAILYMOTION_SETTINGS_REQUIRED: "Indiquez si la vidéo Dailymotion est destinée aux enfants avant programmation.",
  INR_AGENT_ADMIN_AUTOMATIC_PUBLISH_FORBIDDEN: "Cette publication attend une validation manuelle.",
  INR_AGENT_CHANNEL_REVIEW_REQUIRED: "Un canal sélectionné est vide ou attend sa validation.",
  INR_AGENT_SCHEDULE_IMAGE_FORMAT: "Vérifiez les formats des images avant de programmer la publication.",
  INR_AGENT_SCHEDULE_IMAGE_UNAVAILABLE: "Remplacez les images indisponibles avant de programmer la publication.",
  INR_AGENT_SCHEDULE_TEXT_TOO_LONG: "Raccourcissez les textes trop longs des canaux sélectionnés avant de programmer la publication.",
  INR_AGENT_SCHEDULE_MEDIA_REQUIRED: "Vérifiez les médias requis par les canaux sélectionnés avant de programmer la publication.",
  INR_AGENT_EDITORIAL_DATE_MISSING: "Vérifiez la date de la publication avant de la programmer.",
  INR_AGENT_SCHEDULE_DUPLICATE: "Une publication similaire est déjà programmée. Vérifiez le planning avant de poursuivre.",
  INR_AGENT_SCHEDULE_INPUT_REQUIRED: "Vérifiez les réglages et les canaux de la publication avant de la programmer.",
};

/** Do not persist the upstream error text, request body or credentials. */
export function automaticScheduleFailure(status: number, code: unknown, attempts: number, nowMs: number) {
  const known = typeof code === "string" && Object.hasOwn(SCHEDULE_REVIEW_MESSAGES, code)
    ? code as keyof typeof SCHEDULE_REVIEW_MESSAGES : null;
  if (known || (status >= 400 && status < 500 && ![408, 409, 425, 429].includes(status))) {
    const errorCode = known ?? "INR_AGENT_SCHEDULE_INPUT_REQUIRED";
    return { errorCode, message: SCHEDULE_REVIEW_MESSAGES[errorCode], retryAt: null };
  }
  const delay = AUTOMATIC_SCHEDULE_DELAYS_MINUTES[attempts - 1];
  return {
    errorCode: status ? "INR_AGENT_SCHEDULE_UNAVAILABLE" : "INR_AGENT_SCHEDULE_CONNECTION_FAILED",
    message: delay
      ? "Programmation temporairement indisponible. Une nouvelle tentative est prévue."
      : "La programmation automatique a échoué à plusieurs reprises. Vérifiez la publication ou programmez-la manuellement.",
    retryAt: delay ? new Date(nowMs + delay * 60_000).toISOString() : null,
  };
}

/** One deployment repair for old, unapproved image slots affected by the two
 * known media defects. It is not a general retry reset or a new plan epoch. */
export function shouldRearmLegacyInrAgentEditorialImage(args: {
  automationEnabled: boolean;
  status: string;
  scheduledFor?: string | null;
  validatedAt?: string | null;
  refusedAt?: string | null;
  mediaKind: unknown;
  metadata: Record<string, unknown>;
  nowMs: number;
}) {
  const metadata = args.metadata;
  const snapshot = metadata.editorialMediaGeneration;
  if (!args.automationEnabled || args.status !== "failed" || args.validatedAt || args.refusedAt ||
    args.mediaKind !== "image" || metadata.editorialPlan !== true || metadata.editorialState !== "failed" ||
    !(Date.parse(args.scheduledFor || "") > args.nowMs) ||
    (metadata.editorialLegacyImageRepairVersion != null && metadata.editorialLegacyImageRepairVersion !== 0) ||
    !snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) return false;
  const frozen = snapshot as Record<string, unknown>;
  if ((frozen.enginePolicyVersion != null && frozen.enginePolicyVersion !== 1) ||
    typeof frozen.idea !== "string" || !frozen.idea.trim() || typeof frozen.signature !== "string" || !frozen.signature) return false;
  const code = typeof metadata.editorialLastErrorCode === "string" ? metadata.editorialLastErrorCode.toUpperCase() : "";
  const message = typeof metadata.editorialLastError === "string" ? metadata.editorialLastError : "";
  const logoFailure = ["AI_MEDIA_LOGO_NO_SAFE_PLACEMENT", "AI_IMAGE_LOGO_COMPOSITION_FAILED"].includes(code || message.toUpperCase()) ||
    message === `${AI_MEDIA_PUBLIC_ERROR_CATALOG.AI_MEDIA_LOGO_NO_SAFE_PLACEMENT.reason} ${AI_MEDIA_PUBLIC_ERROR_CATALOG.AI_MEDIA_LOGO_NO_SAFE_PLACEMENT.action}`;
  if (code && !["AI_MEDIA_LOGO_NO_SAFE_PLACEMENT", "AI_IMAGE_LOGO_COMPOSITION_FAILED", "EDITORIAL_MEDIA_REQUIRED_UNAVAILABLE"].includes(code)) return false;
  const reason = normalizedError(metadata.editorialRetryReason);
  if (["quota", "content_policy", INR_AGENT_MEDIA_UNREADABLE].includes(reason) ||
    (!logoFailure && (metadata.editorialRetryable === false || !["", "transient_error", "interrupted_generation"].includes(reason)))) return false;
  return logoFailure || [
    "Le média de cette publication n’a pas pu être préparé. Réessayez dans quelques instants.",
    "Le carrousel doit contenir ses trois images avant validation. La préparation sera reprise sans regénérer les images déjà obtenues.",
  ].includes(message);
}

function normalizedError(value: unknown) {
  const parts: string[] = [];
  const seen = new Set<object>();
  function collect(input: unknown, depth: number) {
    if (depth > 4) return;
    if (typeof input === "string") parts.push(input);
    else if (input && typeof input === "object" && !seen.has(input)) {
      seen.add(input);
      const error = input as Record<string, unknown>;
      for (const key of ["code", "message", "cause"]) collect(error[key], depth + 1);
    }
  }
  collect(value, 0);
  return parts.join(" ")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

/** Preserve the route's machine-readable cause without exposing diagnostics. */
export function inrAgentEditorialErrorCode(value: unknown): string | null {
  const code = value && typeof value === "object" && "code" in value ? value.code : value;
  if (typeof code === "string" && /^[a-z][a-z0-9_]{2,119}$/i.test(code)) return code.toUpperCase();
  return classifyAiMediaGenerationError(value)?.code ?? null;
}

export function inrAgentEditorialPreparationError(body: Record<string, unknown>, status: number) {
  const message = typeof body.error === "string" ? body.error : typeof body.message === "string" ? body.message : "";
  return Object.assign(new Error(message.trim().slice(0, 1_000) || `Préparation éditoriale refusée (${status}).`), {
    code: inrAgentEditorialErrorCode(body),
    status,
    ...(typeof body.retryable === "boolean" ? { retryable: body.retryable } : {}),
  });
}

/** Only explicit terminal media states. Provider failures and pending receipts
 * keep their existing recovery paths, including when a status is unknown. */
export function inrAgentEditorialMediaRefusal(value: unknown) {
  const code = typeof value === "string" ? value.toUpperCase() : "";
  switch (code) {
    case "INR_AGENT_MEDIA_ENGINE_UNAVAILABLE":
      return { code, status: 422, message: "Aucun moteur disponible ne prend en charge cette combinaison de format, de références et de budget. Vérifiez Réglages — Publier." };
    case "INR_AGENT_AI_MEDIA_RETRY_EXHAUSTED":
      return { code, status: 409, message: "Les tentatives de création de ce média sont épuisées. Vérifiez les réglages avant de relancer la préparation." };
    case "INR_AGENT_AI_MEDIA_EXPIRED_REQUIRES_REVIEW":
      return { code, status: 409, message: "La réservation de ce média a expiré. Vérifiez les médias déjà créés avant de relancer la préparation." };
    default:
      return null;
  }
}

export function inrAgentEditorialPublicErrorMessage(error: unknown) {
  const code = inrAgentEditorialErrorCode(error);
  const refusal = inrAgentEditorialMediaRefusal(code);
  if (refusal) return refusal.message;
  if (code === "AI_QUOTA_UNAVAILABLE") return "La vérification du quota IA est temporairement indisponible. Réessayez dans quelques minutes.";
  if (code === INR_AGENT_WRITER_TIMEOUT) return INR_AGENT_WRITER_TIMEOUT_MESSAGE;
  if (code === "INR_AGENT_LIBRARY_UNAVAILABLE") return "Aucun import disponible. Ajoutez une photo ou une vidéo dans la médiathèque.";
  if (code === "INR_AGENT_LIBRARY_NO_COMPATIBLE_CHANNEL") return "Aucun média importé ne convient aux canaux choisis. Ajoutez un fichier compatible ou modifiez les canaux.";
  if (code === "INR_AGENT_LIBRARY_MEDIA_UNREADABLE") return "Le média importé n’a pas pu être analysé.";
  if (code === "INR_AGENT_IMAGE_BANK_UNAVAILABLE") return INR_AGENT_BANK_UNAVAILABLE_MESSAGE;
  if (code === "INR_AGENT_AI_MEDIA_CREDIT_RECONCILIATION_REQUIRED") {
    return "Le média déjà créé est conservé. Sa reprise nécessite une vérification par l’assistance.";
  }
  if (code && Object.hasOwn(AI_MEDIA_PUBLIC_ERROR_CATALOG, code)) {
    const entry = AI_MEDIA_PUBLIC_ERROR_CATALOG[code as keyof typeof AI_MEDIA_PUBLIC_ERROR_CATALOG];
    return `${entry.reason} ${entry.action}`;
  }
  if (code === INR_AGENT_MEDIA_UNREADABLE.toUpperCase()) {
    return "Le média avec vos références obligatoires n’a pas pu être préparé. Vérifiez Réglages — Publier, puis reprenez la génération.";
  }
  if (inrAgentEditorialRetryReason(error) === "finalization_pending") {
    return "Le média est en cours de finalisation ou de récupération. Les fichiers déjà créés sont conservés.";
  }
  // Internal responses and thrown errors may contain private transport details.
  const entry = AI_MEDIA_PUBLIC_ERROR_CATALOG.AI_MEDIA_GENERATION_FAILED;
  return `${entry.reason} ${entry.action}`;
}

export function inrAgentEditorialRetryReason(error: unknown) {
  const code = inrAgentEditorialErrorCode(error);
  const diagnostic = normalizedError(error);
  if (isAiMediaContentPolicyRejection(error)) return "content_policy";
  if (isPermanentlyUnreadableInrAgentMedia(error) || code === INR_AGENT_MEDIA_UNREADABLE.toUpperCase()) return INR_AGENT_MEDIA_UNREADABLE;
  if (inrAgentEditorialMediaRefusal(code)) return "configuration";
  const properties = error && typeof error === "object" ? error as Record<string, unknown> : {};
  const publicError = code && Object.hasOwn(AI_MEDIA_PUBLIC_ERROR_CATALOG, code)
    ? AI_MEDIA_PUBLIC_ERROR_CATALOG[code as keyof typeof AI_MEDIA_PUBLIC_ERROR_CATALOG] : null;
  // Neither a transport 503 nor retryable:true can authorize repeated requests
  // that need consent, credentials, settings or a different user reference.
  const configuration = (publicError && publicError.status >= 400 && publicError.status < 500 &&
      publicError.status !== 429 && code !== "AI_MEDIA_QUOTA_REACHED") ||
    /consent_required|credentials_(?:missing|rejected)|permission_denied|authentication_error|reference_required|references_unsupported|configuration_rejected|not_configured|engine_snapshot_unavailable|engine_unavailable|idempotency_conflict/.test(diagnostic);
  if (configuration || isAiMediaProviderBillingFailure(error)) return "configuration";
  if (properties.retryable === false) return "permanent_error";
  if (code === "AI_QUOTA_UNAVAILABLE") return "transient_error";
  if (isInrAgentEditorialQuotaLimitError(error) || properties.status === 429) return "quota";
  if ([400, 401, 403, 404, 405, 410, 422].includes(Number(properties.status))) return "configuration";
  if (/finalization|finalisation|recovery_pending|generation_in_progress/.test(diagnostic)) return "finalization_pending";
  return "transient_error";
}

function isPermanentReason(reason: string) {
  return ["content_policy", INR_AGENT_MEDIA_UNREADABLE, "configuration", "permanent_error"].includes(reason);
}

/** Resume future calendar slots stopped by the former media-wallet rule only. */
export function shouldResumeInrAgentMediaCreditFailure(args: {
  status: string;
  editorialPlan: unknown;
  scheduledFor: string | null;
  refusedAt?: string | null;
  error: unknown;
  nowMs: number;
}) {
  const message = normalizedError(args.error);
  return args.editorialPlan === true &&
    (args.status === "draft" || args.status === "failed") &&
    !args.refusedAt &&
    Date.parse(args.scheduledFor || "") > args.nowMs &&
    (message.includes("le quota de medias est insuffisant pour terminer cette publication") ||
      message.includes("inr_agent_ai_media_quota_reached"));
}

/**
 * Provider quotas and the account-level AI Gateway fuse are temporary limits.
 * They must never turn an autonomous editorial slot into a permanent failure.
 */
export function isInrAgentEditorialQuotaLimitError(value: unknown) {
  const message = normalizedError(value);
  if (isQuotaCheckUnavailable(message)) return false;
  return (
    /\bquota\b|_quota_|rate.?limit|too many requests|\b429\b/.test(message) ||
    message.includes("ai_gateway_account_limit_reached") ||
    /limite.{0,100}securite ia/.test(message) ||
    /ai.{0,100}safety limit/.test(message)
  );
}

// A failed quota check blocks generation, but says nothing about credits left.
function isQuotaCheckUnavailable(message: string) {
  return /\bai_quota_unavailable\b|(?:protection de|verification du) quota [^\n]{0,40}indisponible/.test(message);
}

function maxAttemptsFor(error: unknown, retryReason?: unknown) {
  // Older drafts can still carry the previous, incorrect "quota" reason.
  if (isQuotaCheckUnavailable(normalizedError(error))) return INR_AGENT_EDITORIAL_MAX_TRANSIENT_ATTEMPTS;
  return isInrAgentEditorialQuotaLimitError(error) ||
    normalizedError(retryReason) === "quota"
    ? INR_AGENT_EDITORIAL_MAX_QUOTA_ATTEMPTS
    : INR_AGENT_EDITORIAL_MAX_TRANSIENT_ATTEMPTS;
}

export function inrAgentEditorialRetryDecision(args: {
  error: unknown;
  attempts: number;
  nowMs: number;
}) {
  const reason = inrAgentEditorialRetryReason(args.error);
  if (isPermanentReason(reason)) {
    return { quotaLimited: false, retry: false, retryAt: null } as const;
  }
  const quotaLimited = reason === "quota";
  const maxAttempts = quotaLimited ? INR_AGENT_EDITORIAL_MAX_QUOTA_ATTEMPTS : INR_AGENT_EDITORIAL_MAX_TRANSIENT_ATTEMPTS;
  const retry = Math.max(0, args.attempts) < maxAttempts;
  const delayMs = quotaLimited
    ? INR_AGENT_EDITORIAL_QUOTA_RETRY_DELAY_MS
    : INR_AGENT_EDITORIAL_TRANSIENT_RETRY_DELAY_MS;
  return {
    quotaLimited,
    retry,
    retryAt: retry ? new Date(args.nowMs + delayMs).toISOString() : null,
  } as const;
}

export function shouldRecoverInrAgentEditorialFailure(args: {
  status: string;
  editorialState: string;
  attempts: number;
  error: unknown;
  retryReason?: unknown;
  errorCode?: unknown;
  retryable?: unknown;
}) {
  const error = { message: args.error, code: args.errorCode, retryable: args.retryable };
  const reason = inrAgentEditorialRetryReason(error);
  const quotaLimited = reason === "quota";
  const retryReason = normalizedError(args.retryReason);
  if (isPermanentReason(retryReason) || isPermanentReason(reason)) return false;
  const transientFailure = retryReason === "transient_error" || retryReason === "finalization_pending";
  const maxAttempts = maxAttemptsFor(error, args.retryReason);
  return (
    args.status === "failed" &&
    args.editorialState === "failed" &&
    Math.max(0, args.attempts) < maxAttempts &&
    (quotaLimited || retryReason === "quota" || transientFailure)
  );
}

/** Failed rows below the retry limit still own their idea until a retry succeeds or stops. */
export function isTerminalInrAgentEditorialFailure(args: {
  status: string;
  editorialState: string;
  attempts: number;
  error: unknown;
  retryReason?: unknown;
  errorCode?: unknown;
  retryable?: unknown;
}) {
  const reason = inrAgentEditorialRetryReason({ message: args.error, code: args.errorCode, retryable: args.retryable });
  return args.status === "failed" &&
    args.editorialState === "failed" &&
    (isPermanentReason(normalizedError(args.retryReason)) || isPermanentReason(reason) ||
      Math.max(0, args.attempts) >= maxAttemptsFor({ message: args.error, code: args.errorCode }, args.retryReason));
}
