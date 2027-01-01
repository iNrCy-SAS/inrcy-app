import "server-only";
import { resolveAiMediaEditorialReasoning } from "./aiGatewayReasoning.ts";
import { resolveBusinessDnaStageTimeoutMs } from "./businessDnaAnalysisTiming.ts";
import { resolveBoosterStageTimeoutMs } from "./boosterAiFallbackTiming.ts";
import { resolveSiteGenerationStageTimeoutMs } from "./siteGenerationFallbackTiming.ts";

import { fetchWithRetry } from "@/lib/observability/fetch";
import {
  cleanAiGatewayEnv,
  getAiGatewayCredential,
  normalizeAiGatewayBaseUrl,
  normalizeGatewayModelId,
} from "@/lib/aiGatewayConfig";
import {
  DEFAULT_AI_VISION_FALLBACK_MODEL,
  getAiEngineOption,
  resolveAiEngineRequestRouting,
  type AiJsonMode,
  type AiPreferredEngine,
} from "@/lib/aiEnginePreference";
import {
  AiOperationDeadlineExceededError,
  assertAllowedAiGatewayModel,
  getAiFeaturePolicy,
  reserveAiOperationBudget,
  type AiGenerationFeature,
  type AiOperationBudget,
} from "@/lib/aiGatewayPolicy";
import {
  commitAiGatewayAccountAttempt,
  recordAiGatewayAccountFailure,
  reserveAiGatewayAccountAttempt,
  rollbackAiGatewayAccountAttempt,
  type AiGatewayAccountAttemptReservation,
} from "@/lib/aiGatewayAccountGuard";
import {
  estimateAiGatewayCostMicroUsd,
  estimateInputTokensWithImages,
  resolveAiGatewayGuardPricing,
} from "@/lib/aiGatewayEconomics";
import {
  appendPromptOnlyJsonContract,
  extractAiGatewayResponseText,
  parseAiGatewayJsonObject,
} from "@/lib/aiGatewayResponse";
import { assertAiJsonMatchesSchema } from "@/lib/aiJsonSchemaValidation";
import {
  normalizeAiJsonResponseBeforeValidation,
  type AiJsonResponseNormalizer,
} from "@/lib/aiJsonResponseNormalization";
import { recordAiGatewayOperationCall } from "@/lib/aiGatewayOperationTelemetry";
import {
  attachAiGenerationFallbackInfo,
  buildAiGenerationFallbackInfo,
  getFallbackReason,
  getOpenAiDirectAccountingModel,
  getOpenAiDirectFallbackCredential,
  getOpenAiDirectFallbackModel,
  resolveGatewayFallbackRouting,
  type AiGenerationFallbackInfo,
  type AiGenerationFallbackReason,
  type AiGenerationTransport,
} from "@/lib/aiGenerationFallback";
import { resolveModelTemperature } from "@/lib/aiModelCapabilities";

export type { AiGenerationFeature, AiOperationBudget } from "@/lib/aiGatewayPolicy";

export type AiGenerationAttemptStage = "primary" | "gateway_model" | "openai_direct";

export type AiGenerationAttemptTrace = {
  stages: AiGenerationAttemptStage[];
  lastStage: AiGenerationAttemptStage | null;
  elapsedMs: number;
};

const AI_GENERATION_ATTEMPT_TRACE = Symbol.for("inrcy.ai-generation-attempt-trace");

type SiteAiNonDispatchReason = "account_limit" | "guard_unavailable" | "deadline";
const siteNonDispatch = new WeakMap<object, SiteAiNonDispatchReason>();

/** Evidence from the local single-call transport, never inferred from provider text. */
export function getSiteAiNonDispatchReason(error: unknown): SiteAiNonDispatchReason | null {
  return error && typeof error === "object" ? siteNonDispatch.get(error) ?? null : null;
}

function markSiteNonDispatch(error: unknown): void {
  if (!error || typeof error !== "object" || !("code" in error)) return;
  switch (error.code) {
    case "ai_gateway_account_limit_reached": siteNonDispatch.set(error, "account_limit"); break;
    case "ai_gateway_guard_unavailable": siteNonDispatch.set(error, "guard_unavailable"); break;
    case "ai_operation_deadline_exceeded": siteNonDispatch.set(error, "deadline"); break;
  }
}

export function getAiGenerationAttemptTrace(error: unknown): AiGenerationAttemptTrace | undefined {
  if (!error || typeof error !== "object") return undefined;
  return (error as Record<PropertyKey, unknown>)[AI_GENERATION_ATTEMPT_TRACE] as
    | AiGenerationAttemptTrace
    | undefined;
}

function attachAiGenerationAttemptTrace(error: unknown, trace: AiGenerationAttemptTrace): Error {
  const target = error instanceof Error ? error : new Error(String(error));
  if (!Object.isExtensible(target)) return target;
  Object.defineProperty(target, AI_GENERATION_ATTEMPT_TRACE, {
    value: trace,
    enumerable: false,
    configurable: true,
  });
  return target;
}

export class AiGatewayHttpError extends Error {
  code: "ai_gateway_rate_limit" | "ai_gateway_auth" | "ai_gateway_unavailable" | "ai_gateway_invalid_request" | "ai_gateway_request_failed";
  status: number;
  retryAfterSeconds?: number;

  constructor(status: number, message: string, retryAfterSeconds?: number) {
    super(message);
    this.name = "AiGatewayHttpError";
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
    this.code = status === 429
      ? "ai_gateway_rate_limit"
      : status === 401 || status === 403
        ? "ai_gateway_auth"
        : status === 404 || status >= 500
          ? "ai_gateway_unavailable"
          : [400, 409, 422].includes(status)
            ? "ai_gateway_invalid_request"
            : "ai_gateway_request_failed";
  }
}


type AiResponseJSON = Record<string, unknown>;

export type AiJsonResponseSchema = {
  /** Stable schema name sent to the Responses API. */
  name: string;
  schema: Record<string, unknown>;
  strict?: boolean;
};

type AiGenerateJsonBaseOptions = {
  feature: AiGenerationFeature;
  /** Établissement / compte actif iNrCy. Utilisé uniquement pour les garde-fous économiques. */
  accountId?: string;
  /** Budget partagé entre plusieurs sous-appels d'une même action utilisateur. */
  budget?: AiOperationBudget;
  system: string;
  input: string;
  images?: Array<{ dataUrl: string; detail?: "low" | "high" | "auto" }>;
  /** Keep sensitive images on the selected provider; never use cross-provider fallback. */
  allowProviderFallback?: boolean;
  /** Sites can repair a schema failure once from their authoritative brief. */
  returnInvalidOutputToCaller?: boolean;
  /** A Booster quality repair continues on the transport that recovered its writer. */
  fallbackContinuation?: AiGenerationFallbackInfo;
  /** Server-side publication orchestration only. A repair has its own time budget. */
  publicationPass?: "primary" | "repair";
  maxOutputTokens?: number;
  temperature?: number;
  retries?: number;
  timeoutMs?: number;
  /** Deadline absolue partagée par une action utilisateur et ses sous-appels. */
  deadlineAt?: number;
  /** Optional JSON Schema for reliable multi-provider structured output. */
  responseSchema?: AiJsonResponseSchema;
  /** Optional business normalization applied after parsing and before final schema validation. */
  normalizeResponseBeforeValidation?: AiJsonResponseNormalizer;
  /** Called when a provider stage starts; never receives credentials or prompt content. */
  onStage?: (stage: AiGenerationAttemptStage) => void;
};

type AiGenerateJsonRouting =
  | { engine: AiPreferredEngine; model?: never }
  | { model: string; engine?: never };

export type AiGenerateJsonOptions = AiGenerateJsonBaseOptions & AiGenerateJsonRouting;

const warnedFallbackPricingModels = new Set<string>();

function warnIfFallbackGuardPricing(model: string) {
  const resolution = resolveAiGatewayGuardPricing(model);
  if (resolution.source !== "conservative_fallback" || warnedFallbackPricingModels.has(model)) return;
  warnedFallbackPricingModels.add(model);
  console.info("[ai-gateway] conservative guard pricing active", {
    model,
    pricingSource: resolution.source,
    message: "AI_GATEWAY_MODEL_PRICING_JSON absent/incomplet pour ce modèle ; iNrCy conserve un garde-fou monétaire conservateur.",
  });
}

function resolveHardDeadlineAt(opts: AiGenerateJsonOptions, policyMaxDurationMs: number): number {
  const candidates = [
    Number(opts.deadlineAt || 0),
    opts.budget ? opts.budget.startedAt + opts.budget.maxDurationMs : 0,
  ].filter((value) => Number.isFinite(value) && value > 0);
  return candidates.length ? Math.min(...candidates) : Date.now() + policyMaxDurationMs;
}

export { normalizeGatewayModelId } from "@/lib/aiGatewayConfig";

export function hasAiGenerationCredentials(): boolean {
  return Boolean(getAiGatewayCredential() || getOpenAiDirectFallbackCredential());
}

type ResolvedAiRequestRouting = {
  model: string;
  jsonMode: AiJsonMode;
};

function resolveRequestedRouting(
  opts: AiGenerateJsonOptions,
  hasImages: boolean,
): ResolvedAiRequestRouting {
  if ("model" in opts && cleanAiGatewayEnv(opts.model)) {
    return {
      model: cleanAiGatewayEnv(opts.model),
      jsonMode: "strict",
    };
  }

  if ("engine" in opts && opts.engine) {
    return resolveAiEngineRequestRouting(opts.engine, hasImages);
  }

  // Le type TypeScript empêche normalement ce cas. On garde un garde-fou runtime.
  return {
    model:
      (hasImages ? cleanAiGatewayEnv(process.env.AI_GATEWAY_VISION_MODEL) : "") ||
      cleanAiGatewayEnv(process.env.AI_GATEWAY_MODEL) ||
      (hasImages
        ? DEFAULT_AI_VISION_FALLBACK_MODEL
        : getAiEngineOption("openai").model),
    jsonMode: "strict",
  };
}


function normalizeJsonSchemaName(value: unknown): string {
  const normalized = String(value || "inrcy_response")
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, "_")
    .slice(0, 64);
  return normalized || "inrcy_response";
}

function getOutputDiagnostics(json: any) {
  const output = Array.isArray(json?.output) ? json.output : [];
  return {
    responseStatus: typeof json?.status === "string" ? json.status : undefined,
    incompleteReason:
      typeof json?.incomplete_details?.reason === "string"
        ? json.incomplete_details.reason
        : undefined,
    outputItemTypes: output
      .map((item: any) => (typeof item?.type === "string" ? item.type : "unknown"))
      .slice(0, 12),
    contentPartTypes: output
      .flatMap((item: any) => (Array.isArray(item?.content) ? item.content : []))
      .map((part: any) => (typeof part?.type === "string" ? part.type : "unknown"))
      .slice(0, 20),
  };
}

function parseUsage(json: any) {
  const usage = json?.usage && typeof json.usage === "object" ? json.usage : {};
  const inputTokens = Math.max(0, Math.floor(Number(usage.input_tokens ?? usage.prompt_tokens ?? 0) || 0));
  const outputTokens = Math.max(0, Math.floor(Number(usage.output_tokens ?? usage.completion_tokens ?? 0) || 0));
  const totalTokens = Math.max(
    0,
    Math.floor(Number(usage.total_tokens ?? inputTokens + outputTokens) || inputTokens + outputTokens),
  );
  return { inputTokens, outputTokens, totalTokens };
}

function validatePayloadAgainstPolicy(
  opts: AiGenerateJsonOptions,
  maxOutputTokens: number,
  effectiveSystemPrompt: string,
) {
  const policy = getAiFeaturePolicy(opts.feature);
  const systemChars = String(effectiveSystemPrompt || "").length;
  const inputCharsOnly = String(opts.input || "").length;
  const inputChars = systemChars + inputCharsOnly;
  if (inputChars > policy.maxInputChars) {
    console.error("[ai-gateway] input policy exceeded", {
      feature: opts.feature,
      accountId: opts.accountId || undefined,
      systemChars,
      inputChars: inputCharsOnly,
      totalChars: inputChars,
      maxInputChars: policy.maxInputChars,
    });
    throw new Error(
      `La demande IA est trop volumineuse pour cette action (${inputChars}/${policy.maxInputChars} caractères).`,
    );
  }

  const images = Array.isArray(opts.images) ? opts.images : [];
  if (images.length > policy.maxImages) {
    throw new Error(`Trop d'images ont été envoyées à l'IA pour cette action (maximum ${policy.maxImages}).`);
  }

  const imageDataChars = images.reduce((sum, image) => sum + String(image?.dataUrl || "").length, 0);
  if (imageDataChars > policy.maxImageDataChars) {
    throw new Error("Les médias envoyés à l'IA sont trop volumineux pour cette action.");
  }

}

type AiJsonExecutionTarget = {
  transport: AiGenerationTransport;
  stage: AiGenerationAttemptStage;
  requestModel: string;
  accountingModel: string;
  jsonMode: AiJsonMode;
  credential: string;
  baseUrl: string;
  retries: number;
  timeoutMs: number;
  deadlineAt: number;
  engine?: AiPreferredEngine;
};

function buildEffectiveSystemPrompt(
  opts: AiGenerateJsonOptions,
  jsonMode: AiJsonMode,
): string {
  return jsonMode === "prompt-only"
    ? [
        appendPromptOnlyJsonContract(opts.system),
        opts.responseSchema
          ? `SCHÉMA JSON OBLIGATOIRE (respecte exactement cette structure) :\n${JSON.stringify(opts.responseSchema.schema)}`
          : "",
      ]
        .filter(Boolean)
        .join("\n\n")
    : opts.system;
}

function buildStructuredFormat(
  opts: AiGenerateJsonOptions,
  jsonMode: AiJsonMode,
) {
  return opts.responseSchema && jsonMode === "strict"
    ? {
        type: "json_schema",
        name: normalizeJsonSchemaName(opts.responseSchema.name),
        strict: opts.responseSchema.strict !== false,
        schema: opts.responseSchema.schema,
      }
    : jsonMode === "strict"
      ? { type: "json_object" }
      : undefined;
}

function resolveFallbackStageTimeoutMs(args: {
  hardDeadlineAt: number;
  requestedTimeoutMs: number;
  reserveForNextStagesMs: number;
  maxStageMs: number;
}) {
  const remaining = args.hardDeadlineAt - Date.now();
  if (remaining <= 5_750) throw new AiOperationDeadlineExceededError();
  const available = Math.max(5_000, remaining - Math.max(0, args.reserveForNextStagesMs));
  return Math.max(
    5_000,
    Math.min(args.requestedTimeoutMs, args.maxStageMs, available),
  );
}

function resolveNextStagesReserveMs(
  hardDeadlineAt: number,
  remainingStages: 0 | 1 | 2,
) {
  if (remainingStages <= 0) return 0;
  const remaining = Math.max(0, hardDeadlineAt - Date.now());

  // Réserve proportionnelle : les opérations courtes (ex. compréhension média)
  // gardent la majorité de leur temps pour le moteur choisi, tandis que les
  // opérations longues conservent assez de marge pour les deux secours.
  if (remainingStages === 2) {
    return Math.min(32_000, Math.max(8_000, Math.floor(remaining * 0.25)));
  }
  return Math.min(15_000, Math.max(5_000, Math.floor(remaining * 0.18)));
}

function resolveAdsStageTimeoutMs(args: {
  stage: AiGenerationAttemptStage;
  hardDeadlineAt: number;
  requestedTimeoutMs: number;
  gatewayFallbackAvailable: boolean;
  directFallbackAvailable: boolean;
}) {
  const remaining = args.hardDeadlineAt - Date.now();
  if (remaining <= 5_750) throw new AiOperationDeadlineExceededError();

  // ads.generate partage 60 s entre trois moteurs : 26 s pour le stratège,
  // environ 18 s pour Gemini et au moins 16 s pour OpenAI direct. Si un
  // secours n'est pas configuré, son temps revient aux moteurs disponibles.
  const reserveForLaterMs = args.stage === "primary"
    ? args.gatewayFallbackAvailable && args.directFallbackAvailable
      ? 34_000
      : args.gatewayFallbackAvailable || args.directFallbackAvailable
        ? 22_000
        : 0
    : args.stage === "gateway_model" && args.directFallbackAvailable
      ? 16_000
      : 0;
  const stageCapMs = args.stage === "primary"
    ? args.gatewayFallbackAvailable && args.directFallbackAvailable
      ? 26_000
      : args.gatewayFallbackAvailable || args.directFallbackAvailable
        ? 38_000
        : 55_000
    : args.stage === "gateway_model"
      ? args.directFallbackAvailable ? 18_000 : 28_000
      : 28_000;

  return Math.max(
    5_000,
    Math.min(args.requestedTimeoutMs, stageCapMs, remaining - reserveForLaterMs),
  );
}

function hasTimeForFallback(deadlineAt: number, minimumMs = 5_750) {
  return deadlineAt - Date.now() > minimumMs;
}

function classifyRejectedEditorialOption(error: unknown, opts: AiGenerateJsonOptions, model: string) {
  // Only these server-selected options can warrant a transport change here.
  // An ordinary invalid prompt or field must still fail on the first attempt.
  if ((opts.feature === "templates.generate" || opts.feature === "agent.publish") &&
      model === "mistral/mistral-large-4" && opts.responseSchema &&
      error instanceof AiGatewayHttpError && [400, 422].includes(error.status)) {
    const detail = error.message.replace(/[\\"'`]/g, "").replace(/\s+/g, " ");
    if (
      /\breasoning[._]effort (?:is )?(?:not supported|unsupported)\b/i.test(detail) ||
      /\binvalid value for reasoning[._]effort[.:, ]+expected one of\b/i.test(detail) ||
      /\bunsupported value\s*:\s*text\.format\b/i.test(detail)
    ) {
      return { eligible: true, skipGatewayModelFallback: false, reason: "provider_incompatible" as const };
    }
  }
  return null;
}

function classifyAiAttemptFallback(error: unknown, hasImages: boolean) {
  const classification = getFallbackReason(error);
  if (classification.eligible) return classification;

  const record = error && typeof error === "object"
    ? (error as { code?: unknown; status?: unknown })
    : null;
  const code = String(record?.code || "");
  const status = Number(record?.status || 0);

  // Les fournisseurs multimodaux ne décrivent pas tous de la même manière une
  // incompatibilité vision + JSON Schema. Lorsqu'un autre moteur peut traiter
  // exactement les mêmes captures, on bascule au lieu de renvoyer un 502.
  if (
    hasImages &&
    (code === "ai_gateway_invalid_request" || [400, 409, 422].includes(status))
  ) {
    return {
      eligible: true,
      skipGatewayModelFallback: false,
      reason: "provider_incompatible" as const,
    };
  }

  return classification;
}

async function executeAiJsonAttempt<T extends AiResponseJSON>(args: {
  opts: AiGenerateJsonOptions;
  policyMaxOutputTokens: number;
  temperature?: number;
  hasImages: boolean;
  target: AiJsonExecutionTarget;
}): Promise<T> {
  const { opts, target, hasImages, temperature } = args;
  const requestTemperature = resolveModelTemperature(target.requestModel, temperature);
  const reasoning = resolveAiMediaEditorialReasoning(opts.feature, target.requestModel);
  const effectiveSystemPrompt = buildEffectiveSystemPrompt(opts, target.jsonMode);
  const structuredFormat = buildStructuredFormat(opts, target.jsonMode);
  const userContent: Array<Record<string, unknown>> = [
    { type: "input_text", text: opts.input },
    ...((opts.images || []).map((image) => ({
      type: "input_image",
      image_url: image.dataUrl,
      detail: image.detail || "low",
    }))),
  ];

  const requestStartedAt = Date.now();
  const estimatedInputTokens = estimateInputTokensWithImages({
    textChars: String(effectiveSystemPrompt || "").length + String(opts.input || "").length,
    imageCount: opts.images?.length || 0,
    imageDetail: opts.images?.some((image) => image.detail === "high") ? "high" : "low",
  });
  warnIfFallbackGuardPricing(target.accountingModel);
  const estimatedCostMicroUsd = estimateAiGatewayCostMicroUsd(target.accountingModel, {
    inputTokens: estimatedInputTokens,
    outputTokens: args.policyMaxOutputTokens,
  });

  const attemptReservations = new Map<number, AiGatewayAccountAttemptReservation | null>();
  const strictSite = opts.feature === "sites.generate" && opts.allowProviderFallback === false && target.retries === 0;
  const publicationJson = (opts.feature === "booster.publish" || opts.feature === "agent.publish")
    && Boolean(opts.publicationPass) && target.retries === 0;
  let interruptedAcceptedResponse = false;
  const estimatedUsage = { inputTokens: estimatedInputTokens, outputTokens: args.policyMaxOutputTokens,
    totalTokens: estimatedInputTokens + args.policyMaxOutputTokens };
  let successfulReservation: AiGatewayAccountAttemptReservation | null = null;
  let httpAttempts = 0;
  let res: Response;

  try {
    res = await fetchWithRetry(`${target.baseUrl}/responses`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${target.credential}`,
      },
      body: JSON.stringify({
        model: target.requestModel,
        max_output_tokens: args.policyMaxOutputTokens,
        ...(reasoning ? { reasoning } : {}),
        ...(requestTemperature === undefined ? {} : { temperature: requestTemperature }),
        ...(target.transport === "openai_direct" ? { store: false } : {}),
        ...(structuredFormat
          ? {
              text: {
                format: structuredFormat,
              },
            }
          : {}),
        input: [
          { role: "system", content: [{ type: "input_text", text: effectiveSystemPrompt }] },
          { role: "user", content: userContent },
        ],
      }),
      retries: target.retries,
      timeoutMs: target.timeoutMs,
      deadlineAt: target.deadlineAt,
      // Receiving headers alone does not mean that the draft has arrived.
      bufferResponseBody: strictSite || publicationJson,
      callerReportsFailure: true,
      onDispatch: () => { httpAttempts++; },
      // Un 404 indique généralement un modèle ou un endpoint indisponible :
      // basculer immédiatement vers le moteur de secours au lieu de perdre un essai.
      retryStatuses: [408, 500, 502, 503, 504],
      onAttempt: async (attempt) => {
        const reservation = await reserveAiGatewayAccountAttempt(opts.accountId, {
          feature: opts.feature,
          estimatedInputTokens,
          reservedOutputTokens: args.policyMaxOutputTokens,
          estimatedCostMicroUsd,
        });
        attemptReservations.set(attempt, reservation);
      },
      onAttemptSettled: async ({ attempt, dispatched, response, error }) => {
        const reservation = attemptReservations.get(attempt) || null;
        if (strictSite && dispatched === false && httpAttempts === 0) markSiteNonDispatch(error);
        if (publicationJson && dispatched && error && response?.ok) interruptedAcceptedResponse = true;
        if (interruptedAcceptedResponse || (strictSite && dispatched && error && (!response || response.ok))) {
          // A paid request may have completed remotely. Settle this one reservation
          // conservatively, without another attempt or a second functional quota.
          await commitAiGatewayAccountAttempt({ reservation, feature: opts.feature,
            model: target.accountingModel, usage: estimatedUsage });
          return;
        }
        if (response?.ok) {
          successfulReservation = reservation;
          return;
        }
        await rollbackAiGatewayAccountAttempt(reservation).catch((error) => {
          console.warn("[ai-generation] attempt reservation rollback unavailable", {
            feature: opts.feature,
            model: target.accountingModel,
            transport: target.transport,
            stage: target.stage,
            attempt,
            message: error instanceof Error ? error.message : String(error),
          });
        });
      },
    });
  } catch (error) {
    const failedDurationMs = Date.now() - requestStartedAt;
    await recordAiGatewayAccountFailure({
      accountId: opts.accountId,
      feature: opts.feature,
      model: target.accountingModel,
      status: 0,
    }).catch(() => undefined);
    recordAiGatewayOperationCall({
      feature: opts.feature,
      engine: target.engine,
      model: target.accountingModel,
      transport: target.transport,
      fallbackStage: target.stage,
      status: "failure",
      inputTokens: interruptedAcceptedResponse ? estimatedUsage.inputTokens : 0,
      outputTokens: interruptedAcceptedResponse ? estimatedUsage.outputTokens : 0,
      totalTokens: interruptedAcceptedResponse ? estimatedUsage.totalTokens : 0,
      reservedOutputTokens: args.policyMaxOutputTokens,
      costMicroUsd: interruptedAcceptedResponse ? estimatedCostMicroUsd : 0,
      pricingSource: resolveAiGatewayGuardPricing(target.accountingModel).source,
      usageEstimated: interruptedAcceptedResponse,
      durationMs: failedDurationMs,
      hasImages,
      httpAttempts,
    });
    // A provider timeout can be recovered by the existing fallback chain.
    // Track every attempt above and report a terminal failure at the boundary.
    const classification = getFallbackReason(error);
    const log = classification.eligible && classification.reason === "transport_error" ? console.warn : console.error;
    log("[ai-generation] transport failed", {
      feature: opts.feature,
      model: target.accountingModel,
      engine: target.engine,
      transport: target.transport,
      stage: target.stage,
      accountId: opts.accountId || undefined,
      hasImages,
      httpAttempts,
      durationMs: failedDurationMs,
      reason: classification.reason,
    });
    throw error;
  }

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    const retryAfterHeader = Number.parseInt(String(res.headers.get("Retry-After") || ""), 10);
    const retryAfterSeconds = Number.isFinite(retryAfterHeader) && retryAfterHeader > 0
      ? retryAfterHeader
      : undefined;
    await recordAiGatewayAccountFailure({
      accountId: opts.accountId,
      feature: opts.feature,
      model: target.accountingModel,
      status: res.status,
    }).catch(() => undefined);
    const failedDurationMs = Date.now() - requestStartedAt;
    const safeDetail = String(text || res.statusText || "").trim().slice(0, 500);
    console.error("[ai-generation] request failed", {
      feature: opts.feature,
      model: target.accountingModel,
      engine: target.engine,
      transport: target.transport,
      stage: target.stage,
      accountId: opts.accountId || undefined,
      hasImages,
      structuredOutput: Boolean(structuredFormat),
      status: res.status,
      detail: safeDetail || undefined,
      durationMs: failedDurationMs,
    });
    recordAiGatewayOperationCall({
      feature: opts.feature,
      engine: target.engine,
      model: target.accountingModel,
      transport: target.transport,
      fallbackStage: target.stage,
      status: "failure",
      statusCode: res.status,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      reservedOutputTokens: args.policyMaxOutputTokens,
      costMicroUsd: 0,
      pricingSource: resolveAiGatewayGuardPricing(target.accountingModel).source,
      usageEstimated: false,
      durationMs: failedDurationMs,
      hasImages,
      httpAttempts,
    });
    const sourceLabel = target.transport === "openai_direct" ? "OpenAI direct" : "AI Gateway";
    throw new AiGatewayHttpError(
      res.status,
      `${sourceLabel} error (${res.status}): ${safeDetail || "Erreur fournisseur"}`,
      retryAfterSeconds,
    );
  }

  let json: any;
  try {
    json = await res.json();
  } catch (error) {
    await commitAiGatewayAccountAttempt({
      reservation: successfulReservation,
      feature: opts.feature,
      model: target.accountingModel,
      usage: estimatedUsage,
    }).catch(() => undefined);
    throw error;
  }

  const usage = parseUsage(json);
  const usageForGuard = usage.totalTokens > 0
    ? usage
    : estimatedUsage;
  const requireCompleteMessage = opts.feature === "templates.generate" || opts.feature === "sites.domains.suggest" ||
    (opts.feature === "business-dna.analyze" && target.requestModel === "google/gemini-3-flash") ||
    (["agent.publish", "booster.publish"].includes(opts.feature) && target.requestModel === "mistral/mistral-large-4");
  const contentText = extractAiGatewayResponseText(requireCompleteMessage && Array.isArray(json?.output)
    ? { ...json, output: json.output.filter((item: { type?: string } | null) => item?.type === "message") }
    : json);

  await commitAiGatewayAccountAttempt({
    reservation: successfulReservation,
    feature: opts.feature,
    model: target.accountingModel,
    usage: usageForGuard,
  }).catch((error) => {
    console.error("[ai-generation] atomic usage commit unavailable", {
      feature: opts.feature,
      model: target.accountingModel,
      transport: target.transport,
      stage: target.stage,
      message: error instanceof Error ? error.message : String(error),
    });
  });

  const actualCostMicroUsd = estimateAiGatewayCostMicroUsd(target.accountingModel, usageForGuard);
  const pricingSource = resolveAiGatewayGuardPricing(target.accountingModel).source;
  // A billable HTTP response can still be an unusable draft.
  const recordOutput = (status: "success" | "failure") => recordAiGatewayOperationCall({
    feature: opts.feature,
    engine: target.engine,
    model: target.accountingModel,
    transport: target.transport,
    fallbackStage: target.stage,
    status,
    inputTokens: usageForGuard.inputTokens,
    outputTokens: usageForGuard.outputTokens,
    totalTokens: usageForGuard.totalTokens,
    reservedOutputTokens: args.policyMaxOutputTokens,
    costMicroUsd: actualCostMicroUsd,
    pricingSource,
    usageEstimated: usage.totalTokens <= 0,
    durationMs: Date.now() - requestStartedAt,
    hasImages,
    httpAttempts,
  });

  console.info("[ai-generation] usage", {
    feature: opts.feature,
    model: target.accountingModel,
    engine: target.engine,
    transport: target.transport,
    stage: target.stage,
    accountId: opts.accountId || undefined,
    hasImages,
    structuredOutput: Boolean(structuredFormat),
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    totalTokens: usage.totalTokens,
    guardUsageEstimated: usage.totalTokens <= 0,
    durationMs: Date.now() - requestStartedAt,
  });

  if (!contentText) {
    recordOutput("failure");
    const status = typeof json?.status === "string" ? ` (${json.status})` : "";
    console.error("[ai-generation] empty output", JSON.stringify({
      ...getOutputDiagnostics(json),
      feature: opts.feature,
      model: target.accountingModel,
      engine: target.engine,
      transport: target.transport,
      stage: target.stage,
      accountId: opts.accountId || undefined,
      hasImages,
      durationMs: Date.now() - requestStartedAt,
    }));
    throw new Error(`Service IA : contenu de sortie manquant${status}`);
  }

  try {
    // A partial response can contain a valid-looking JSON object (for example
    // in a reasoning block). Never publish a fragment as a complete response.
    if (requireCompleteMessage && (json?.status === "incomplete" || json?.incomplete_details?.reason ||
      (usage.outputTokens >= args.policyMaxOutputTokens && json?.status !== "completed"))) {
      throw new Error("Sortie JSON incomplète.");
    }
    const parsed = requireCompleteMessage ? JSON.parse(contentText) as T : parseAiGatewayJsonObject<T>(contentText);
    const normalized = normalizeAiJsonResponseBeforeValidation(
      parsed,
      opts.normalizeResponseBeforeValidation,
    );
    if (opts.responseSchema) {
      assertAiJsonMatchesSchema(normalized, opts.responseSchema.schema);
    }
    recordOutput("success");
    return normalized as T;
  } catch (error) {
    recordOutput("failure");
    // JSON.parse and schema errors may include fragments of the professional's content.
    const safeError = requireCompleteMessage ? new Error("Sortie JSON incomplète ou invalide.") : error;
    console.error("[ai-generation] invalid structured output", {
      feature: opts.feature,
      model: target.accountingModel,
      engine: target.engine,
      transport: target.transport,
      stage: target.stage,
      accountId: opts.accountId || undefined,
      structuredOutput: Boolean(structuredFormat),
      contentChars: contentText.length,
      ...getOutputDiagnostics(json),
      message: safeError instanceof Error ? safeError.message : String(safeError),
    });
    throw safeError;
  }
}

/**
 * Point d'entrée unique de génération IA iNrCy.
 *
 * Chaîne de sécurité bornée :
 * 1. moteur choisi par le professionnel via Vercel AI Gateway ;
 * 2. un seul modèle de secours via la Gateway ;
 * 3. OpenAI direct, une seule fois, uniquement si OPENAI_API_KEY est présente.
 *
 * Les quotas produit ne sont débités qu'une fois par action utilisateur, tandis
 * que les garde-fous économiques comptabilisent chaque véritable appel fournisseur.
 */
export async function aiGenerateJSON<T extends AiResponseJSON>(opts: AiGenerateJsonOptions): Promise<T> {
  const policy = getAiFeaturePolicy(opts.feature);
  const hasImages = Array.isArray(opts.images) && opts.images.length > 0;
  const primaryRouting = resolveRequestedRouting(opts, hasImages);
  const primaryModel = normalizeGatewayModelId(primaryRouting.model);
  const primaryEngine = "engine" in opts ? opts.engine : undefined;
  assertAllowedAiGatewayModel(primaryModel, process.env.AI_GATEWAY_ALLOWED_MODELS, opts.feature);

  const maxOutputTokens = Math.max(
    128,
    Math.min(policy.maxOutputTokens, opts.maxOutputTokens ?? 700),
  );
  const temperature = typeof opts.temperature === "number"
    ? Math.max(0, Math.min(2, opts.temperature))
    : undefined;
  const requestedTimeoutMs = Math.max(
    5_000,
    Math.min(policy.maxTimeoutMs, Math.floor(opts.timeoutMs ?? policy.maxTimeoutMs)),
  );
  const hardDeadlineAt = resolveHardDeadlineAt(opts, policy.defaultOperationMaxDurationMs);
  const primarySystemPrompt = buildEffectiveSystemPrompt(opts, primaryRouting.jsonMode);

  validatePayloadAgainstPolicy(opts, maxOutputTokens, primarySystemPrompt);
  // Un appel logique peut utiliser un transport de secours sans multiplier le quota
  // fonctionnel. La réserve d'opération reste donc unique ; les appels réels sont
  // comptabilisés séparément par aiGatewayAccountGuard.
  try {
    reserveAiOperationBudget(opts.budget, maxOutputTokens);
  } catch (error) {
    if (opts.feature === "sites.generate" && opts.allowProviderFallback === false) markSiteNonDispatch(error);
    throw error;
  }

  const gatewayCredential = getAiGatewayCredential();
  const directCredential = getOpenAiDirectFallbackCredential();
  const gatewayBaseUrl = normalizeAiGatewayBaseUrl(process.env.AI_GATEWAY_BASE_URL);
  let lastError: unknown = gatewayCredential
    ? null
    : Object.assign(new Error("Configuration AI Gateway manquante."), {
        code: "ai_gateway_auth",
        status: 401,
      });
  let fallbackReason: AiGenerationFallbackReason = gatewayCredential
    ? "transport_error"
    : "gateway_credentials_missing";

  const generationStartedAt = Date.now();
  const attemptedStages: AiGenerationAttemptStage[] = [];
  const gatewayFallbackAvailable = opts.allowProviderFallback !== false &&
    Boolean(gatewayCredential && resolveGatewayFallbackRouting(primaryModel));
  const directFallbackAvailable = opts.allowProviderFallback !== false && Boolean(directCredential);
  const publicationWriter = opts.feature === "booster.publish" || opts.feature === "agent.publish";
  const boosterContinuation = publicationWriter && opts.allowProviderFallback !== false
    ? opts.fallbackContinuation
    : undefined;
  const recoverableDraft = publicationWriter && opts.publicationPass === "primary"
    && directFallbackAvailable && !boosterContinuation;
  const boosterStageTimeout = (stage: AiGenerationAttemptStage) => {
    const timeout = resolveBoosterStageTimeoutMs({
      stage, hardDeadlineAt, requestedTimeoutMs,
      draftEngine: recoverableDraft ? primaryEngine : undefined,
      preserveDirectFallback: !boosterContinuation && (directFallbackAvailable ||
        stage === "primary" && opts.feature === "agent.publish" && gatewayFallbackAvailable),
    });
    if (!timeout) throw new AiOperationDeadlineExceededError();
    return timeout;
  };
  const dnaStageTimeout = (stage: AiGenerationAttemptStage) => {
    const timeout = resolveBusinessDnaStageTimeoutMs({
      stage, hardDeadlineAt, requestedTimeoutMs,
      gatewayFallbackAvailable, directFallbackAvailable,
    });
    if (!timeout) throw new AiOperationDeadlineExceededError();
    return timeout;
  };
  const siteStageTimeout = (stage: AiGenerationAttemptStage) => {
    const timeout=resolveSiteGenerationStageTimeoutMs({stage,hardDeadlineAt,requestedTimeoutMs,gatewayFallbackAvailable,directFallbackAvailable});
    if (!timeout) {
      const error = new AiOperationDeadlineExceededError();
      if (stage === "primary" && opts.allowProviderFallback === false) markSiteNonDispatch(error);
      throw error;
    }
    return timeout;
  };
  const markStage = (stage: AiGenerationAttemptStage) => {
    attemptedStages.push(stage);
    try {
      opts.onStage?.(stage);
    } catch (error) {
      console.warn("[ai-generation] stage callback failed", {
        feature: opts.feature,
        stage,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  };

  try {
  if (gatewayCredential && !(boosterContinuation?.transport === "openai_direct" && directFallbackAvailable)) {
    const primaryTimeoutMs = opts.feature === "sites.generate"
      ? siteStageTimeout("primary")
      : opts.feature === "business-dna.analyze"
      ? dnaStageTimeout("primary")
      : publicationWriter && (directFallbackAvailable || opts.feature === "agent.publish" && gatewayFallbackAvailable)
      ? boosterStageTimeout("primary")
      : opts.feature === "ads.generate"
      ? resolveAdsStageTimeoutMs({
          stage: "primary",
          hardDeadlineAt,
          requestedTimeoutMs,
          gatewayFallbackAvailable,
          directFallbackAvailable,
        })
      : resolveFallbackStageTimeoutMs({
          hardDeadlineAt,
          requestedTimeoutMs,
          reserveForNextStagesMs: resolveNextStagesReserveMs(
            hardDeadlineAt,
            directCredential ? 2 : 1,
          ),
          maxStageMs: requestedTimeoutMs,
        });

    try {
      // Une tentative par niveau : on préfère basculer vers un fournisseur différent
      // plutôt que de rejouer longuement le même modèle en panne.
      markStage("primary");
      return await executeAiJsonAttempt<T>({
        opts,
        policyMaxOutputTokens: maxOutputTokens,
        temperature,
        hasImages,
        target: {
          transport: "vercel_ai_gateway",
          stage: "primary",
          requestModel: primaryModel,
          accountingModel: primaryModel,
          jsonMode: primaryRouting.jsonMode,
          credential: gatewayCredential,
          baseUrl: gatewayBaseUrl,
          retries: opts.feature === "ads.generate"
            ? 0
            : Math.max(0, Math.min(1, opts.retries ?? 0)),
          timeoutMs: primaryTimeoutMs,
          deadlineAt: hardDeadlineAt,
          engine: primaryEngine,
        },
      });
    } catch (error) {
      lastError = error;
      if (opts.allowProviderFallback === false) throw error;
      const classification = classifyRejectedEditorialOption(error, opts, primaryModel)
        ?? classifyAiAttemptFallback(error, hasImages);
      if(opts.feature==="sites.generate"&&opts.returnInvalidOutputToCaller&&classification.reason==="invalid_output")throw error;
      if (!classification.eligible) throw error;
      fallbackReason = classification.reason;

      const boosterGatewayTimeoutMs = publicationWriter && directFallbackAvailable
        ? resolveBoosterStageTimeoutMs({
            stage: "gateway_model", hardDeadlineAt, requestedTimeoutMs,
            preserveDirectFallback: !boosterContinuation,
          })
        : undefined;
      // Avoid paying for a second multimodal request with only a few seconds
      // to finish. Keep the existing direct recovery and operation deadline.
      const shortAgentWindow = opts.feature === "agent.publish" && hasImages && directFallbackAvailable &&
        boosterGatewayTimeoutMs !== undefined && boosterGatewayTimeoutMs < 10_000;
      // After a full transport timeout, spend the saved time on the independent
      // recovery, not another request through the same slow Gateway.
      const draftTimedOut = recoverableDraft && classification.reason === "transport_error"
        && (Date.now() - generationStartedAt >= primaryTimeoutMs ||
          (error instanceof Error && "code" in error && error.code === "fetch_timeout"));
      const gatewayFallback = classification.skipGatewayModelFallback || boosterGatewayTimeoutMs === 0 || shortAgentWindow || draftTimedOut
        ? null
        : resolveGatewayFallbackRouting(primaryModel);

      if (gatewayFallback && hasTimeForFallback(hardDeadlineAt, directCredential ? 12_000 : 7_000)) {
        assertAllowedAiGatewayModel(
          gatewayFallback.model,
          process.env.AI_GATEWAY_ALLOWED_MODELS,
          opts.feature,
        );
        const gatewayFallbackTimeoutMs = opts.feature === "sites.generate"
          ? siteStageTimeout("gateway_model")
          : opts.feature === "business-dna.analyze"
          ? dnaStageTimeout("gateway_model")
          : boosterGatewayTimeoutMs !== undefined
          ? boosterGatewayTimeoutMs
          : opts.feature === "ads.generate"
          ? resolveAdsStageTimeoutMs({
              stage: "gateway_model",
              hardDeadlineAt,
              requestedTimeoutMs,
              gatewayFallbackAvailable,
              directFallbackAvailable,
            })
          : resolveFallbackStageTimeoutMs({
              hardDeadlineAt,
              requestedTimeoutMs,
              reserveForNextStagesMs: resolveNextStagesReserveMs(
                hardDeadlineAt,
                directCredential ? 1 : 0,
              ),
              maxStageMs: 30_000,
            });

        console.warn("[ai-fallback] gateway model fallback", {
          feature: opts.feature,
          accountId: opts.accountId || undefined,
          primaryEngine,
          primaryModel,
          fallbackEngine: gatewayFallback.engine,
          fallbackModel: gatewayFallback.model,
          reason: fallbackReason,
        });

        try {
          markStage("gateway_model");
          const result = await executeAiJsonAttempt<T>({
            opts,
            policyMaxOutputTokens: maxOutputTokens,
            temperature,
            hasImages,
            target: {
              transport: "vercel_ai_gateway",
              stage: "gateway_model",
              requestModel: gatewayFallback.model,
              accountingModel: gatewayFallback.model,
              jsonMode: gatewayFallback.jsonMode,
              credential: gatewayCredential,
              baseUrl: gatewayBaseUrl,
              retries: 0,
              timeoutMs: gatewayFallbackTimeoutMs,
              deadlineAt: hardDeadlineAt,
              engine: gatewayFallback.engine,
            },
          });
          return attachAiGenerationFallbackInfo(
            result,
            buildAiGenerationFallbackInfo({
              stage: "gateway_model",
              reason: fallbackReason,
              primaryEngine: boosterContinuation?.primaryEngine ?? primaryEngine,
              primaryModel: boosterContinuation?.primaryModel ?? primaryModel,
              finalEngine: gatewayFallback.engine,
              finalModel: gatewayFallback.model,
              transport: "vercel_ai_gateway",
            }),
          );
        } catch (error) {
          lastError = error;
          const fallbackClassification = classifyAiAttemptFallback(error, hasImages);
          if(opts.feature==="sites.generate"&&opts.returnInvalidOutputToCaller&&fallbackClassification.reason==="invalid_output")throw error;
          if (!fallbackClassification.eligible) throw error;
          fallbackReason = fallbackClassification.reason;
        }
      }
    }
  }

  if (opts.allowProviderFallback !== false && directCredential && hasTimeForFallback(hardDeadlineAt)) {
    const directModel = getOpenAiDirectFallbackModel();
    const accountingModel = getOpenAiDirectAccountingModel();
    const directTimeoutMs = opts.feature === "sites.generate"
      ? siteStageTimeout("openai_direct")
      : opts.feature === "business-dna.analyze"
      ? dnaStageTimeout("openai_direct")
      : publicationWriter && (gatewayCredential || opts.feature === "agent.publish")
      ? boosterStageTimeout("openai_direct")
      : opts.feature === "ads.generate"
      ? resolveAdsStageTimeoutMs({
          stage: "openai_direct",
          hardDeadlineAt,
          requestedTimeoutMs,
          gatewayFallbackAvailable,
          directFallbackAvailable,
        })
      : resolveFallbackStageTimeoutMs({
          hardDeadlineAt,
          requestedTimeoutMs,
          reserveForNextStagesMs: 0,
          maxStageMs: 28_000,
        });

    // A targeted quality pass on the recovered writer is not another outage.
    // Its outcome and usage are still recorded by executeAiJsonAttempt.
    if (boosterContinuation?.transport !== "openai_direct") {
      console.warn("[ai-fallback] OpenAI direct emergency fallback", {
        feature: opts.feature,
        accountId: opts.accountId || undefined,
        primaryEngine,
        primaryModel,
        directModel,
        reason: fallbackReason,
      });
    }

    markStage("openai_direct");
    const result = await executeAiJsonAttempt<T>({
      opts,
      policyMaxOutputTokens: maxOutputTokens,
      temperature,
      hasImages,
      target: {
        transport: "openai_direct",
        stage: "openai_direct",
        requestModel: directModel,
        accountingModel,
        jsonMode: "strict",
        credential: directCredential,
        baseUrl: "https://api.openai.com/v1",
        retries: 0,
        timeoutMs: directTimeoutMs,
        deadlineAt: hardDeadlineAt,
        engine: "openai",
      },
    });

    return attachAiGenerationFallbackInfo(
      result,
      buildAiGenerationFallbackInfo({
        stage: "openai_direct",
        reason: boosterContinuation?.transport === "openai_direct"
          ? boosterContinuation.reason
          : fallbackReason,
        primaryEngine: boosterContinuation?.primaryEngine ?? primaryEngine,
        primaryModel: boosterContinuation?.primaryModel ?? primaryModel,
        finalEngine: "openai",
        finalModel: accountingModel,
        transport: "openai_direct",
      }),
    );
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("La génération IA n'a pas pu aboutir après les tentatives de secours.");
  } catch (error) {
    const failure = getFallbackReason(error);
    if (failure.eligible && failure.reason === "transport_error") {
      console.error("[ai-generation] transport unavailable after attempts", {
        feature: opts.feature, stages: attemptedStages, elapsedMs: Date.now() - generationStartedAt,
      });
    }
    if (opts.feature !== "ads.generate") throw error;
    throw attachAiGenerationAttemptTrace(error, {
      stages: attemptedStages,
      lastStage: attemptedStages.at(-1) || null,
      elapsedMs: Date.now() - generationStartedAt,
    });
  }
}
