import type { GoogleGenAIOptions } from "@google/genai";
import type { gaxios as GoogleAuthGaxios, IdentityPoolClientOptions } from "google-auth-library";
import { isAiMediaProviderBillingFailure, isAiMediaSpeechVerificationUnavailable } from "./aiMediaGenerationPublicErrors.ts";

// Gemini's Veo previews shut down on 2026-10-22. Retain versioned Vertex
// identifiers for explicitly configured direct tooling; Studio uses Gateway.
export const DEFAULT_VEO_MODEL = "veo-3.1-fast-generate-001";
export const DEFAULT_VEO_FALLBACK_MODELS: readonly string[] = Object.freeze([]);
export const DEFAULT_VEO_VERTEX_MODEL = "veo-3.1-fast-generate-001";
export const DEFAULT_VEO_VERTEX_FALLBACK_MODELS: readonly string[] = Object.freeze([]);
export type VeoApiBackend = "gemini" | "vertex";

export type VeoInspirationMode = "references" | "source" | "none";

export type VeoFailureKind =
  | "cancelled"
  | "billing"
  | "verification_unavailable"
  | "invalid_argument"
  | "rate_limited"
  | "unavailable"
  | "timeout"
  | "safety"
  | "authentication"
  | "permission"
  | "not_found"
  | "network"
  | "unknown";

export type VeoFailureClassification = {
  kind: VeoFailureKind;
  status: number;
  details: string;
  retryable: boolean;
  modelFallbackEligible: boolean;
};

const LEGACY_VEO_MODELS = new Set([
  "veo-3.1-generate-preview",
  "veo-3.1-fast-generate-preview",
  "veo-3.1-lite-generate-preview",
]);
const VERTEX_VEO_MODELS = new Set([
  "veo-3.1-generate-001",
  DEFAULT_VEO_VERTEX_MODEL,
  "veo-3.1-lite-generate-001",
  ...DEFAULT_VEO_VERTEX_FALLBACK_MODELS,
]);
const RETIRED_MODEL_PATTERN = /^veo-(?:2(?:\.0)?|3\.0)-/i;

function compact(value: unknown, max = 4_000) {
  return String(value ?? "")
    .replace(/\u0000/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function errorDetails(error: unknown) {
  const values: string[] = [];
  const visited = new Set<object>();

  const visit = (value: unknown, depth: number) => {
    if (value === null || value === undefined || depth > 5) return;
    if (typeof value === "string" || typeof value === "number") {
      values.push(String(value));
      return;
    }
    if (typeof value !== "object" || visited.has(value)) return;
    visited.add(value);

    const record = value as Record<string, unknown>;
    for (const key of [
      "name",
      "message",
      "status",
      "statusText",
      "code",
      "reason",
      "details",
      "error",
      "cause",
      "response",
      "data",
    ]) {
      if (key in record) visit(record[key], depth + 1);
    }
    if (depth === 0) {
      try {
        values.push(JSON.stringify(value));
      } catch {
        // The explicitly visited fields above are sufficient for cyclic errors.
      }
    }
  };

  visit(error, 0);
  return compact(values.join(" | ") || error);
}

function statusFromDetails(details: string) {
  const match = details.match(
    /(?:status|statusCode|http(?:Status)?|code)[^0-9]{0,12}(400|401|402|403|404|408|409|422|429|500|502|503|504)\b/i,
  ) || details.match(/\b(400|401|402|403|404|408|409|422|429|500|502|503|504)\b/);
  return match ? Number(match[1]) : 0;
}

export function resolveVeoApiBackend(value: unknown): VeoApiBackend {
  const backend = compact(value, 40).toLowerCase();
  if (!backend || backend === "vertex") return "vertex";
  if (backend === "gemini") throw new Error("ai_video_veo_legacy_backend_retired");
  throw new Error("ai_video_veo_backend_invalid");
}

/** Explicit project/location prevents the Gemini API key from selecting Express mode. */
export function resolveVeoVertexClientOptions(
  env: Readonly<Record<string, string | undefined>>,
): GoogleGenAIOptions {
  const project = (
    env.AI_MEDIA_VEO_VERTEX_PROJECT || env.GOOGLE_CLOUD_PROJECT || ""
  ).trim();
  const location = (env.AI_MEDIA_VEO_VERTEX_LOCATION || "us-central1").trim();
  if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project)) {
    throw new Error("ai_video_veo_vertex_project_missing_or_invalid");
  }
  if (location !== "us-central1") {
    throw new Error("ai_video_veo_vertex_location_unsupported");
  }
  const options: GoogleGenAIOptions = { vertexai: true, project, location, apiVersion: "v1beta1" };
  // Optional server-managed ADC/WIF configuration; never log or echo its contents.
  const rawCredentials = env.AI_MEDIA_VEO_VERTEX_CREDENTIALS_JSON?.trim();
  if (rawCredentials) {
    let credentials: NonNullable<GoogleGenAIOptions["googleAuthOptions"]>["credentials"];
    try {
      credentials = JSON.parse(rawCredentials);
    } catch {
      throw new Error("ai_video_veo_vertex_credentials_invalid");
    }
    if (!credentials || typeof credentials !== "object" || Array.isArray(credentials)) {
      throw new Error("ai_video_veo_vertex_credentials_invalid");
    }
    options.googleAuthOptions = { credentials };
  }
  return options;
}

export const VEO_VERTEX_WIF_PHASE_TIMEOUT_MS = 10_000;

async function withVeoWifTimeout<T>(run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error("ai_video_veo_vertex_federation_timeout");
      controller.abort(error);
      reject(error);
    }, VEO_VERTEX_WIF_PHASE_TIMEOUT_MS);
    timer.unref?.();
  });
  try {
    return await Promise.race([run(controller.signal), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Use renewable Vercel identity tokens instead of a persistent service-account key.
 * Token supply, STS wait and IAM each have a 10s deadline (30s maximum together).
 * The SDK does not forward the caller's AbortSignal into GoogleAuth. STS's own
 * HTTP transport is not publicly configurable in google-auth-library 10.9.1;
 * its request can finish later, but a timed-out exchange cannot continue to IAM.
 */
export async function createVeoVertexClientOptions(
  env: Readonly<Record<string, string | undefined>>,
  tokenSupplier?: () => Promise<string>,
): Promise<GoogleGenAIOptions> {
  const options = resolveVeoVertexClientOptions(env);
  const audience = env.AI_MEDIA_VEO_VERTEX_WIF_AUDIENCE?.trim();
  const serviceAccount = env.AI_MEDIA_VEO_VERTEX_SERVICE_ACCOUNT?.trim();
  if (!audience && !serviceAccount) return options;
  if (
    !audience ||
    !/^\/\/iam\.googleapis\.com\/projects\/\d+\/locations\/global\/workloadIdentityPools\/[a-z0-9-]+\/providers\/[a-z0-9-]+$/.test(audience) ||
    !serviceAccount ||
    !/^[a-z][a-z0-9-]*@[a-z][a-z0-9-]*\.iam\.gserviceaccount\.com$/.test(serviceAccount) ||
    options.googleAuthOptions?.credentials
  ) {
    throw new Error("ai_video_veo_vertex_federation_invalid");
  }
  const { IdentityPoolClient, gaxios } = await import("google-auth-library");
  const getToken = tokenSupplier || (await import("@vercel/oidc")).getVercelOidcToken;

  class BoundedWifTransport extends gaxios.Gaxios {
    async request<T = unknown>(requestOptions: GoogleAuthGaxios.GaxiosOptions = {}) {
      return withVeoWifTimeout((signal) => super.request<T>({
        ...requestOptions,
        signal: requestOptions.signal
          ? AbortSignal.any([requestOptions.signal, signal])
          : signal,
        // AuthClient normally enables its own HTTP retries. A single bounded
        // exchange lets the video provider decide whether to retry the work.
        retry: false,
        retryConfig: { ...requestOptions.retryConfig, retry: 0 },
      }));
    }
  }

  class BoundedIdentityPoolClient extends IdentityPoolClient {
    constructor(clientOptions: IdentityPoolClientOptions) {
      super({ ...clientOptions, transporter: new BoundedWifTransport() });
      // STS creates another Gaxios internally, ignoring transporterOptions.
      // Wrap its declared exchange API rather than reaching into that transport.
      const exchangeToken = this.stsCredential.exchangeToken.bind(this.stsCredential);
      this.stsCredential.exchangeToken = (...args: Parameters<typeof exchangeToken>) =>
        withVeoWifTimeout(() => exchangeToken(...args));
    }
  }

  const authClient = new BoundedIdentityPoolClient({
    audience,
    subject_token_type: "urn:ietf:params:oauth:token-type:jwt",
    token_url: "https://sts.googleapis.com/v1/token",
    service_account_impersonation_url:
      `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${serviceAccount}:generateAccessToken`,
    subject_token_supplier: { getSubjectToken: () => withVeoWifTimeout(() => getToken()) },
    scopes: ["https://www.googleapis.com/auth/cloud-platform"],
  });
  return { ...options, googleAuthOptions: { authClient } };
}

function veoModelForBackend(value: unknown, backend: VeoApiBackend) {
  const model = compact(value, 120).toLowerCase();
  // Preserve Fast/Lite/Standard overrides when switching the service explicitly.
  return backend === "vertex" && LEGACY_VEO_MODELS.has(model)
    ? model.replace(/-preview$/, "-001")
    : model;
}

export function isValidVeoModelId(value: unknown, backend: VeoApiBackend = "vertex") {
  const model = compact(value, 120).toLocaleLowerCase();
  return backend === "vertex" && VERTEX_VEO_MODELS.has(model) && !RETIRED_MODEL_PATTERN.test(model);
}

/**
 * Resolve one versioned Vertex model. Retired aliases may migrate within the
 * explicitly selected tier, but a fallback list never changes that tier.
 */
export function resolveVeoModelCandidates(args: {
  primary?: unknown;
  fallbacks?: unknown;
  backend?: VeoApiBackend;
}) {
  const backend = args.backend || "vertex";
  if (backend === "gemini") throw new Error("ai_video_veo_legacy_backend_retired");
  const configuredPrimary = veoModelForBackend(args.primary, backend);
  const defaultModel = backend === "vertex"
    ? DEFAULT_VEO_VERTEX_MODEL
    : DEFAULT_VEO_MODEL;
  const defaultFallbacks = backend === "vertex"
    ? DEFAULT_VEO_VERTEX_FALLBACK_MODELS
    : DEFAULT_VEO_FALLBACK_MODELS;
  const primary = isValidVeoModelId(configuredPrimary, backend)
    ? configuredPrimary.toLocaleLowerCase()
    : defaultModel;

  const rawFallbacks =
    args.fallbacks === undefined
      ? defaultFallbacks.join(",")
      : compact(args.fallbacks, 600);
  const candidates = [
    primary,
    ...rawFallbacks
      .split(",")
      .map((value) => veoModelForBackend(value, backend))
      .filter((value) => value === primary && isValidVeoModelId(value, backend)),
  ];
  return Array.from(new Set(candidates));
}

export function supportsVeoReferenceImages(model: string) {
  const normalized = compact(model, 120).toLocaleLowerCase();
  return (
    normalized === "veo-3.1-generate-preview" ||
    normalized === "veo-3.1-fast-generate-preview" ||
    normalized === "veo-3.1-generate-001" ||
    normalized === DEFAULT_VEO_VERTEX_MODEL
  );
}

/** Google only accepts referenceImages on the full/Fast Veo 3.1 models at 8s. */
export function selectVeoInspirationMode(args: {
  model: string;
  durationSeconds: number;
  imageCount: number;
}): VeoInspirationMode {
  if (args.imageCount <= 0) return "none";
  if (
    args.imageCount >= 1 &&
    args.durationSeconds === 8 &&
    supportsVeoReferenceImages(args.model)
  ) {
    return "references";
  }
  return "source";
}

export function nextVeoInspirationMode(
  mode: VeoInspirationMode,
): VeoInspirationMode | null {
  if (mode === "references") return "source";
  if (mode === "source") return "none";
  return null;
}

export function classifyVeoFailure(error: unknown): VeoFailureClassification {
  const details = errorDetails(error);
  const normalized = details.toLocaleLowerCase();
  const status = statusFromDetails(details);

  let kind: VeoFailureKind = "unknown";
  if (
    /aborterror|ai_media_generation_cancelled|the operation was aborted|user.?cancel/.test(
      normalized,
    )
  ) {
    kind = "cancelled";
  } else if (isAiMediaSpeechVerificationUnavailable(error)) {
    kind = "verification_unavailable";
  } else if (isAiMediaProviderBillingFailure(error)) {
    kind = "billing";
  } else if (
    /ai_video_(?:veo|omni)_safety_filtered|rai_media|responsible ai|safety filter|blockedreason|content policy|prohibited content/.test(
      normalized,
    )
  ) {
    kind = "safety";
  } else if (
    status === 401 ||
    /ai_video_(?:veo|omni)_credentials_rejected|unauthenticated|invalid api key|api key not valid|api key was reported as leaked/.test(
      normalized,
    )
  ) {
    kind = "authentication";
  } else if (
    status === 403 ||
    /ai_video_(?:veo|omni)_permission_denied|permission_denied|permission denied/.test(
      normalized,
    )
  ) {
    kind = "permission";
  } else if (
    status === 429 ||
    /ai_video_(?:veo|omni)_rate_limited|resource_exhausted|rate.?limit|too many requests/.test(
      normalized,
    )
  ) {
    kind = "rate_limited";
  } else if (
    status === 408 ||
    status === 504 ||
    /deadline_exceeded|timed out|timeout/.test(normalized)
  ) {
    kind = "timeout";
  } else if (
    status === 404 ||
    /ai_video_(?:veo|omni)_model_unavailable|not_found|not found|model.+(?:does not exist|is not available)/.test(
      normalized,
    )
  ) {
    kind = "not_found";
  } else if (
    status === 400 ||
    status === 422 ||
    /ai_video_(?:veo|omni)_configuration_rejected|invalid_argument|bad request|unsupported parameter|not supported/.test(
      normalized,
    )
  ) {
    kind = "invalid_argument";
  } else if (
    [500, 502, 503].includes(status) ||
    /ai_video_(?:veo|omni)_unavailable|\bunavailable\b|internal_server_error|internal error|bad gateway|backend error|service unavailable/.test(
      normalized,
    )
  ) {
    kind = "unavailable";
  } else if (
    /ai_video_(?:veo|omni)_network_failed|fetch failed|network error|econnreset|econnrefused|enotfound|socket hang up|connection reset|connection closed/.test(
      normalized,
    )
  ) {
    kind = "network";
  }

  const retryable = ["rate_limited", "unavailable", "timeout", "network"].includes(
    kind,
  );
  const modelFallbackEligible = [
    "invalid_argument",
    "rate_limited",
    "unavailable",
    "safety",
    "not_found",
    "network",
  ].includes(kind);

  return { kind, status, details, retryable, modelFallbackEligible };
}

/**
 * Creation POSTs have no provider idempotency key. Only a definite rejection
 * proves a second POST cannot create a duplicate paid clip. Polling/download
 * retries keep using classifyVeoFailure, because they do not create assets.
 */
export function isAmbiguousVideoCreationFailure(error: unknown): boolean {
  const { kind, status } = classifyVeoFailure(error);
  // HTTP failure wins over suggestive error text (a proxy 503 can mention a
  // rate limit or safety filter without proving the creation was rejected).
  if (status === 408 || status >= 500) return true;
  return !["billing", "invalid_argument", "rate_limited", "authentication", "permission", "not_found", "safety"].includes(kind);
}
