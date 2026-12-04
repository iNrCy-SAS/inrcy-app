const REDACTION = "[media-reference-redacted]";

export type AiVideoProviderFailurePhase = "input_storage" | "continuity" | "cost_reservation" |
  "provider_submission" | "asset_download" | "output_validation" | "cost_commit";
export type AiVideoProviderObservation = Readonly<{
  applicationRequestId?: string;
  gatewayGenerationId?: string;
  providerRequestId?: string;
  providerTaskId?: string;
  responseRequestId?: string;
  responseReceived?: boolean;
  responseHttpStatus?: number;
  resultReceived?: boolean;
}>;
export type AiVideoProviderFailureDiagnostics = AiVideoProviderObservation & Readonly<{
  phase?: AiVideoProviderFailurePhase;
  providerHttpStatus?: number;
  providerErrorName?: string;
  providerErrorType?: string;
  providerErrorCode?: string;
  clipIndex?: number;
  clipCount?: number;
  clipDurationSeconds?: number;
  completedClips?: number;
  elapsedMs?: number;
  clipElapsedMs?: number;
  committedCostMicroUsd?: number;
  currentClipAssetObserved?: boolean;
  callerAborted?: boolean;
  providerAborted?: boolean;
  deadlineExceeded?: boolean;
  deadlineKind?: "clip" | "film";
  overallBudgetMs?: number;
  clipBudgetMs?: number;
}>;

const VIDEO_FAILURE_PHASES = new Set<AiVideoProviderFailurePhase>([
  "input_storage", "continuity", "cost_reservation", "provider_submission",
  "asset_download", "output_validation", "cost_commit",
]);
const PROVIDER_ERROR_NAMES = new Set([
  "Error", "AbortError", "TimeoutError", "AI_APICallError", "APICallError", "GatewayResponseError",
  "GatewayTimeoutError", "GatewayInternalServerError", "GatewayInvalidRequestError",
  "GatewayRateLimitError", "GatewayFailedDependencyError", "GatewayModelNotFoundError",
  "GatewayAuthenticationError", "GatewayForbiddenError", "AI_NoVideoGeneratedError",
]);
const PROVIDER_ERROR_TYPES = new Set([
  "response_error", "timeout_error", "internal_server_error", "invalid_request_error",
  "rate_limit_exceeded", "failed_dependency", "model_not_found", "authentication_error", "forbidden",
]);
const PROVIDER_ERROR_CODES = new Set([
  "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT", "UND_ERR_CONNECT_TIMEOUT",
  "ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "ABORT_ERR",
]);

function safeVideoIdentifier(value: unknown): string | undefined {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/.test(value) ||
    /(?:token|secret|signature|authorization|bearer|private|prompt|base64)|^(?:sk[-_]|AIza|eyJ)/i.test(value)) return undefined;
  return value;
}

function videoRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

/** Only explicitly named correlation fields; never copy headers, bodies or URLs. */
export function safeAiVideoProviderObservation(value: unknown): AiVideoProviderObservation | undefined {
  const input = videoRecord(value), output: Record<string, unknown> = {};
  for (const key of ["applicationRequestId", "gatewayGenerationId", "providerRequestId", "providerTaskId", "responseRequestId"] as const) {
    const id = safeVideoIdentifier(input[key]);
    if (id) output[key] = id;
  }
  for (const key of ["responseReceived", "resultReceived"] as const) {
    if (typeof input[key] === "boolean") output[key] = input[key];
  }
  if (typeof input.responseHttpStatus === "number" && Number.isInteger(input.responseHttpStatus) &&
    input.responseHttpStatus >= 100 && input.responseHttpStatus <= 599) output.responseHttpStatus = input.responseHttpStatus;
  return Object.keys(output).length ? Object.freeze(output) as AiVideoProviderObservation : undefined;
}

function responseRequestId(headers: unknown) {
  const values = videoRecord(headers);
  return safeVideoIdentifier(values["x-request-id"] ?? values["X-Request-Id"]);
}

/** SDK result metadata only: a Gateway ID is never relabelled as a provider task ID. */
export function safeAiVideoProviderResultObservation(value: unknown, provider: string): AiVideoProviderObservation {
  const result = videoRecord(value), output: Record<string, unknown> = {};
  const responses = Array.isArray(result.responses) ? result.responses.slice(0, 2) : [];
  if (responses.length) output.responseReceived = true;
  if (Array.isArray(result.videos)) output.resultReceived = true;
  for (const response of [result, ...responses]) {
    const row = videoRecord(response), metadata = videoRecord(row.providerMetadata);
    const gateway = videoRecord(metadata.gateway), native = videoRecord(metadata[provider]);
    const video = videoRecord(Array.isArray(native.videos) ? native.videos[0] : undefined);
    output.gatewayGenerationId ||= safeVideoIdentifier(gateway.generationId);
    output.providerTaskId ||= safeVideoIdentifier(native.taskId) || safeVideoIdentifier(video.taskId);
    output.providerRequestId ||= safeVideoIdentifier(native.requestId) || safeVideoIdentifier(video.requestId);
    output.responseRequestId ||= responseRequestId(row.headers);
  }
  return safeAiVideoProviderObservation(output) || {};
}

/** No arbitrary SDK strings, URLs or response bodies enter diagnostics. */
export function safeAiVideoProviderFailureDiagnostics(value: unknown): AiVideoProviderFailureDiagnostics | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const input = value as Record<string, unknown>;
  const output: Record<string, unknown> = { ...safeAiVideoProviderObservation(input) };
  if (VIDEO_FAILURE_PHASES.has(input.phase as AiVideoProviderFailurePhase)) output.phase = input.phase;
  if (input.deadlineKind === "clip" || input.deadlineKind === "film") output.deadlineKind = input.deadlineKind;
  for (const [key, allowed] of [["providerErrorName", PROVIDER_ERROR_NAMES], ["providerErrorType", PROVIDER_ERROR_TYPES], ["providerErrorCode", PROVIDER_ERROR_CODES]] as const) {
    if (typeof input[key] === "string" && allowed.has(input[key])) output[key] = input[key];
  }
  const ranges = {
    providerHttpStatus: [400, 599], clipIndex: [0, 2], clipCount: [1, 2], clipDurationSeconds: [0, 30],
    completedClips: [0, 2], elapsedMs: [0, 86_400_000], clipElapsedMs: [0, 86_400_000],
    committedCostMicroUsd: [0, 1_000_000_000],
    overallBudgetMs: [1, 715_000], clipBudgetMs: [1, 600_000],
  } as const;
  for (const [key, [minimum, maximum]] of Object.entries(ranges)) {
    const number = input[key];
    if (typeof number === "number" && Number.isSafeInteger(number) && number >= minimum && number <= maximum) output[key] = number;
  }
  for (const key of ["currentClipAssetObserved", "callerAborted", "providerAborted", "deadlineExceeded"] as const) {
    if (typeof input[key] === "boolean") output[key] = input[key];
  }
  return Object.keys(output).length ? Object.freeze(output) as AiVideoProviderFailureDiagnostics : undefined;
}

/** Extract only machine categories before the private SDK error is discarded. */
export function safeAiVideoProviderErrorMetadata(error: unknown): AiVideoProviderFailureDiagnostics {
  const output: Record<string, unknown> = {};
  const seen = new Set<unknown>();
  let current = error;
  while (current && typeof current === "object" && !seen.has(current) && seen.size < 5) {
    seen.add(current);
    const record = current as Record<string, unknown>;
    if ((!output.providerErrorName || output.providerErrorName === "Error") && typeof record.name === "string" && PROVIDER_ERROR_NAMES.has(record.name)) output.providerErrorName = record.name;
    if (!output.providerErrorType && typeof record.type === "string" && PROVIDER_ERROR_TYPES.has(record.type)) output.providerErrorType = record.type;
    if (!output.providerErrorCode && typeof record.code === "string" && PROVIDER_ERROR_CODES.has(record.code)) output.providerErrorCode = record.code;
    if (!output.gatewayGenerationId && typeof record.name === "string" &&
      PROVIDER_ERROR_NAMES.has(record.name) && record.name.startsWith("Gateway")) {
      output.gatewayGenerationId = safeVideoIdentifier(record.generationId);
    }
    const status = record.statusCode ?? record.status;
    if (!output.providerHttpStatus && typeof status === "number" && Number.isInteger(status) && status >= 400 && status <= 599) output.providerHttpStatus = status;
    // A Gateway error's default status is not proof of an HTTP response.
    // APICallError retains actual response evidence, including an interrupted 2xx SSE.
    if ((record.name === "AI_APICallError" || record.name === "APICallError") &&
      typeof status === "number" && Number.isInteger(status) && status >= 100 && status <= 599 &&
      (record.responseHeaders && typeof record.responseHeaders === "object" || typeof record.responseBody === "string")) {
      output.responseReceived = true;
      output.responseHttpStatus ??= status;
      output.responseRequestId ||= responseRequestId(record.responseHeaders);
    }
    current = record.cause;
  }
  return safeAiVideoProviderFailureDiagnostics(output) || {};
}

function stringifySafely(value: unknown) {
  if (typeof value === "string") return value;
  if (value instanceof Error) return value.message;
  try {
    return JSON.stringify(value) ?? "";
  } catch {
    return "provider_error";
  }
}

/**
 * Retire les data URLs et les séquences base64 suffisamment longues pour
 * contenir un fichier. Cette fonction doit être appliquée avant tout log,
 * warning fournisseur ou message d’échec persistant.
 */
export function redactAiMediaSensitiveText(
  value: unknown,
  maxLength = 1_000,
) {
  const limit = Math.max(1, Math.min(4_000, Math.floor(maxLength)));
  return stringifySafely(value)
    .replace(
      /data:[a-z0-9.+-]+\/[a-z0-9.+-]+;base64,[a-z0-9+/=\s]+/gi,
      REDACTION,
    )
    .replace(
      /((?:"|')?(?:data|base64|image_?bytes|imageBytes)(?:"|')?\s*[:=]\s*(?:"|'))([a-z0-9+/=\s]{64,})((?:"|'))/gi,
      `$1${REDACTION}$3`,
    )
    .replace(
      /(^|[^a-z0-9+/])((?:[a-z0-9+/]{4}){24,}(?:[a-z0-9+/]{2}==|[a-z0-9+/]{3}=)?)(?=$|[^a-z0-9+/=])/gi,
      `$1${REDACTION}`,
    )
    .replace(/([?&](?:token|key|api_key|access_token|signature|x-amz-signature|x-goog-signature)=)[^\s"'&]+/gi, "$1[redacted]")
    .replace(/(\bBearer\s+)[a-z0-9._~+/-]+=*/gi, "$1[redacted]")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, limit);
}

export function safeAiMediaErrorMessage(error: unknown, maxLength = 1_000) {
  const message = redactAiMediaSensitiveText(
    error instanceof Error ? error.message : String(error || ""),
    maxLength,
  );
  if (message) return message;
  const name = error instanceof Error ? error.name : "";
  return redactAiMediaSensitiveText(
    name && name !== "Error" ? name : "ai_media_unknown_error",
    maxLength,
  );
}

/** Log only selected diagnostic fields, never provider payloads or stacks. */
export function safeAiMediaErrorDetails(error: unknown) {
  const causes: Array<{ name: string; message: string; code?: string; diagnostics?: AiVideoProviderFailureDiagnostics }> = [];
  const seen = new Set<unknown>();
  let current = error;
  while (current != null && !seen.has(current) && causes.length < 4) {
    seen.add(current);
    const record = current instanceof Error
      ? current as Error & { code?: unknown; cause?: unknown; diagnostics?: unknown }
      : null;
    const code = record && (typeof record.code === "string" || typeof record.code === "number")
      ? redactAiMediaSensitiveText(record.code, 120)
      : undefined;
    const diagnostics = safeAiVideoProviderFailureDiagnostics(record?.diagnostics);
    causes.push({
      name: redactAiMediaSensitiveText(record?.name || "UnknownError", 80),
      message: safeAiMediaErrorMessage(current, 600),
      ...(code ? { code } : {}),
      ...(diagnostics ? { diagnostics } : {}),
    });
    current = record?.cause;
  }
  return causes;
}
