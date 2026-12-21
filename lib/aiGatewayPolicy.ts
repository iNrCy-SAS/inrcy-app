import { AI_ENGINE_OPTIONS } from "./aiEnginePreference.ts";
import { ADS_CAMPAIGN_MODEL_CHAIN } from "./adsCampaignIntelligence.ts";
import { BUSINESS_DNA_OPERATION_MAX_DURATION_MS, BUSINESS_DNA_PRIMARY_TIMEOUT_MS } from "./businessDnaAnalysisTiming.ts";

export type AiGenerationFeature =
  | "booster.publish"
  | "assistant.chat"
  | "booster.media-understanding"
  | "agent.publish"
  | "agent.media-understanding"
  | "sites.generate"
  | "sites.domains.suggest"
  | "sites.improve"
  | "templates.generate"
  | "agent.campaign"
  | "mails.generate"
  | "ads.generate"
  | "mails.attachment-image"
  | "mails.attachment-video"
  | "reviews.google"
  | "business-dna.analyze"
  | "agent.stats-report"
  | "booster.transcript-cleanup"
  | "booster.transcribe"
  | "media.image"
  | "media.video";

export type AiFeaturePolicy = {
  maxOutputTokens: number;
  maxRetries: number;
  maxTimeoutMs: number;
  maxInputChars: number;
  maxImages: number;
  maxImageDataChars: number;
  defaultOperationMaxCalls: number;
  defaultOperationMaxReservedOutputTokens: number;
  defaultOperationMaxDurationMs: number;
};

/**
 * iNrAgent's editorial calls are inexpensive text operations and already have
 * strict per-operation, call and token budgets. A costly image/video session
 * must not consume the monetary fuse and then prevent iNrAgent from preparing
 * the professional's publications. Media generations keep the monetary guard.
 */
export function isAiGatewayAccountCostLimitEnforced(
  feature: AiGenerationFeature | undefined,
): boolean {
  return !feature?.startsWith("agent.");
}

const MB_AS_DATA_URL_CHARS = 1_450_000;

// La liste de sécurité est dérivée du catalogue visible par les professionnels.
// Un changement de modèle ne peut ainsi plus être oublié dans l'allowlist.
const DEFAULT_ALLOWED_AI_GATEWAY_MODELS = [
  ...AI_ENGINE_OPTIONS.map((option) => option.model),
  // Ads keeps a reviewed chain even if the everyday model catalogue changes.
  ...ADS_CAMPAIGN_MODEL_CHAIN,
];

const DEFAULT_ALLOWED_AI_GATEWAY_TRANSCRIPTION_MODELS = [
  "openai/gpt-4o-transcribe",
  "openai/gpt-4o-mini-transcribe",
  "openai/whisper-1",
] as const;


export const AI_FEATURE_POLICIES: Readonly<Record<AiGenerationFeature, AiFeaturePolicy>> = {
  "assistant.chat": {
    maxOutputTokens: 6_000,
    maxRetries: 0,
    maxTimeoutMs: 35_000,
    maxInputChars: 30_000,
    maxImages: 0,
    maxImageDataChars: 0,
    defaultOperationMaxCalls: 4,
    defaultOperationMaxReservedOutputTokens: 24_000,
    defaultOperationMaxDurationMs: 100_000,
  },
  "booster.publish": {
    maxOutputTokens: 12_000,
    maxRetries: 1,
    maxTimeoutMs: 70_000,
    // Le Prompt Compiler V2 compacte fortement le contexte. 72k reste un dernier
    // garde-fou défensif pour les cas média/transcription atypiques, pas une cible.
    maxInputChars: 72_000,
    // Five source photos plus the three existing video keyframes.
    maxImages: 8,
    maxImageDataChars: 40 * MB_AS_DATA_URL_CHARS,
    // V2 Étape 3 : un appel principal pour tous les canaux, puis au maximum
    // une réparation ciblée unique. Le nombre de canaux ne multiplie plus les appels.
    defaultOperationMaxCalls: 2,
    defaultOperationMaxReservedOutputTokens: 24_000,
    // 30 s reste la cible UX. Ce budget laisse toutefois une vraie place au
    // basculement fournisseur, afin qu'une première latence ne force jamais le
    // professionnel à cliquer une seconde fois.
    defaultOperationMaxDurationMs: 100_000,
  },
  "agent.media-understanding": {
    maxOutputTokens: 900,
    maxRetries: 0,
    maxTimeoutMs: 32_000,
    maxInputChars: 12_000,
    maxImages: 5,
    maxImageDataChars: 40 * MB_AS_DATA_URL_CHARS,
    defaultOperationMaxCalls: 1,
    defaultOperationMaxReservedOutputTokens: 900,
    defaultOperationMaxDurationMs: 35_000,
  },
  "booster.media-understanding": {
    maxOutputTokens: 900,
    maxRetries: 0,
    maxTimeoutMs: 32_000,
    maxInputChars: 12_000,
    // Five source photos plus the three existing video keyframes.
    maxImages: 8,
    maxImageDataChars: 40 * MB_AS_DATA_URL_CHARS,
    defaultOperationMaxCalls: 1,
    defaultOperationMaxReservedOutputTokens: 900,
    defaultOperationMaxDurationMs: 35_000,
  },
  "agent.publish": {
    maxOutputTokens: 12_000,
    maxRetries: 1,
    maxTimeoutMs: 72_000,
    // iNrAgent réutilise le même Prompt Compiler et le même orchestrateur Booster.
    maxInputChars: 72_000,
    maxImages: 5,
    maxImageDataChars: 40 * MB_AS_DATA_URL_CHARS,
    // iNrAgent réutilise le même orchestrateur 1 appel + 1 réparation max.
    defaultOperationMaxCalls: 2,
    defaultOperationMaxReservedOutputTokens: 24_000,
    defaultOperationMaxDurationMs: 110_000,
  },
  "sites.generate": {
    maxOutputTokens: 18000,
    maxRetries: 0,
    maxTimeoutMs: 110000,
    maxInputChars: 96000,
    maxImages: 0,
    maxImageDataChars: 0,
    defaultOperationMaxCalls: 3,
    defaultOperationMaxReservedOutputTokens: 54000,
    defaultOperationMaxDurationMs: 240000,
  },
  "sites.domains.suggest": {
    // Reasoning and all three names share this single, non-retryable response.
    maxOutputTokens: 2400,
    maxRetries: 0,
    maxTimeoutMs: 35000,
    maxInputChars: 12000,
    maxImages: 0,
    maxImageDataChars: 0,
    defaultOperationMaxCalls: 1,
    defaultOperationMaxReservedOutputTokens: 2400,
    defaultOperationMaxDurationMs: 40000,
  },
  "sites.improve": {
    maxOutputTokens: 4500,
    maxRetries: 0,
    maxTimeoutMs: 35000,
    maxInputChars: 32000,
    maxImages: 0,
    maxImageDataChars: 0,
    defaultOperationMaxCalls: 2,
    defaultOperationMaxReservedOutputTokens: 9000,
    defaultOperationMaxDurationMs: 75000,
  },
  "templates.generate": {
    maxOutputTokens: 3000,
    maxRetries: 1,
    maxTimeoutMs: 50_000,
    maxInputChars: 28_000,
    maxImages: 4,
    maxImageDataChars: 32 * MB_AS_DATA_URL_CHARS,
    defaultOperationMaxCalls: 2,
    defaultOperationMaxReservedOutputTokens: 5500,
    defaultOperationMaxDurationMs: 90_000,
  },
  "agent.campaign": {
    maxOutputTokens: 3000,
    maxRetries: 1,
    maxTimeoutMs: 50_000,
    maxInputChars: 28_000,
    maxImages: 4,
    maxImageDataChars: 32 * MB_AS_DATA_URL_CHARS,
    defaultOperationMaxCalls: 2,
    defaultOperationMaxReservedOutputTokens: 5500,
    defaultOperationMaxDurationMs: 90_000,
  },
  "mails.generate": {
    maxOutputTokens: 2200,
    maxRetries: 1,
    maxTimeoutMs: 50_000,
    maxInputChars: 28_000,
    maxImages: 0,
    maxImageDataChars: 0,
    defaultOperationMaxCalls: 1,
    defaultOperationMaxReservedOutputTokens: 2200,
    defaultOperationMaxDurationMs: 60_000,
  },
  "ads.generate": {
    maxOutputTokens: 8_000,
    maxRetries: 0,
    maxTimeoutMs: 50_000,
    maxInputChars: 28_000,
    maxImages: 0,
    maxImageDataChars: 0,
    defaultOperationMaxCalls: 3,
    defaultOperationMaxReservedOutputTokens: 24_000,
    defaultOperationMaxDurationMs: 115_000,
  },
  "mails.attachment-image": {
    maxOutputTokens: 900,
    maxRetries: 0,
    maxTimeoutMs: 45_000,
    maxInputChars: 10_000,
    maxImages: 1,
    maxImageDataChars: 10 * MB_AS_DATA_URL_CHARS,
    defaultOperationMaxCalls: 1,
    defaultOperationMaxReservedOutputTokens: 900,
    defaultOperationMaxDurationMs: 50_000,
  },
  "mails.attachment-video": {
    maxOutputTokens: 1000,
    maxRetries: 0,
    maxTimeoutMs: 60_000,
    maxInputChars: 12_000,
    maxImages: 6,
    maxImageDataChars: 24 * MB_AS_DATA_URL_CHARS,
    defaultOperationMaxCalls: 1,
    defaultOperationMaxReservedOutputTokens: 1000,
    defaultOperationMaxDurationMs: 65_000,
  },
  "reviews.google": {
    maxOutputTokens: 1000,
    maxRetries: 1,
    maxTimeoutMs: 40_000,
    maxInputChars: 16_000,
    maxImages: 0,
    maxImageDataChars: 0,
    defaultOperationMaxCalls: 1,
    defaultOperationMaxReservedOutputTokens: 1000,
    defaultOperationMaxDurationMs: 50_000,
  },
  "business-dna.analyze": {
    // Une analyse approfondie lit jusqu'à douze mois de matière et peut lancer
    // une unique passe de complément tolérante aux pannes.
    maxOutputTokens: 8_000,
    maxRetries: 1,
    maxTimeoutMs: BUSINESS_DNA_PRIMARY_TIMEOUT_MS,
    maxInputChars: 150_000,
    maxImages: 0,
    maxImageDataChars: 0,
    defaultOperationMaxCalls: 2,
    defaultOperationMaxReservedOutputTokens: 15_200,
    defaultOperationMaxDurationMs: BUSINESS_DNA_OPERATION_MAX_DURATION_MS,
  },
  "agent.stats-report": {
    maxOutputTokens: 1800,
    maxRetries: 1,
    maxTimeoutMs: 55_000,
    maxInputChars: 30_000,
    maxImages: 0,
    maxImageDataChars: 0,
    defaultOperationMaxCalls: 1,
    defaultOperationMaxReservedOutputTokens: 1800,
    defaultOperationMaxDurationMs: 65_000,
  },
  "booster.transcript-cleanup": {
    maxOutputTokens: 700,
    maxRetries: 0,
    maxTimeoutMs: 30_000,
    maxInputChars: 14_000,
    maxImages: 0,
    maxImageDataChars: 0,
    defaultOperationMaxCalls: 1,
    defaultOperationMaxReservedOutputTokens: 700,
    defaultOperationMaxDurationMs: 35_000,
  },
  "booster.transcribe": {
    maxOutputTokens: 128,
    maxRetries: 1,
    maxTimeoutMs: 90_000,
    maxInputChars: 0,
    maxImages: 0,
    maxImageDataChars: 0,
    defaultOperationMaxCalls: 2,
    defaultOperationMaxReservedOutputTokens: 128,
    defaultOperationMaxDurationMs: 110_000,
  },
  "media.image": {
    // Le mini-copywriter retourne une accroche + la copie structurée de chaque
    // scène. 128 tokens tronquait régulièrement le JSON avant sa fermeture.
    maxOutputTokens: 1536,
    maxRetries: 0,
    maxTimeoutMs: 300_000,
    maxInputChars: 12_000,
    maxImages: 0,
    maxImageDataChars: 0,
    defaultOperationMaxCalls: 1,
    defaultOperationMaxReservedOutputTokens: 1536,
    defaultOperationMaxDurationMs: 300_000,
  },
  "media.video": {
    maxOutputTokens: 2048,
    maxRetries: 0,
    maxTimeoutMs: 900_000,
    maxInputChars: 12_000,
    maxImages: 0,
    maxImageDataChars: 0,
    defaultOperationMaxCalls: 1,
    defaultOperationMaxReservedOutputTokens: 2048,
    defaultOperationMaxDurationMs: 900_000,
  },
};

export function getAiFeaturePolicy(feature: AiGenerationFeature): AiFeaturePolicy {
  return AI_FEATURE_POLICIES[feature];
}

function cleanModelId(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function getDefaultAllowedAiGatewayModels(extraModels: unknown = ""): Set<string> {
  const models = new Set<string>(DEFAULT_ALLOWED_AI_GATEWAY_MODELS);

  for (const raw of String(extraModels || "").split(/[\s,;]+/)) {
    const model = cleanModelId(raw);
    if (model) models.add(model);
  }

  return models;
}

export function assertAllowedAiGatewayModel(model: string, extraModels: unknown = "", feature?: AiGenerationFeature): void {
  const siteModel = feature === "sites.generate" && ["anthropic/claude-sonnet-5.5", "anthropic/claude-opus-5.5", "openai/gpt-6.2-sol", "openai/gpt-6.1-sol"].includes(model);
  if (!siteModel && !getDefaultAllowedAiGatewayModels(extraModels).has(model)) {
    throw new Error(`Modèle IA non autorisé par la politique iNrCy : ${model}`);
  }
}

export function getDefaultAllowedAiGatewayTranscriptionModels(extraModels: unknown = ""): Set<string> {
  const models = new Set<string>(DEFAULT_ALLOWED_AI_GATEWAY_TRANSCRIPTION_MODELS);

  for (const raw of String(extraModels || "").split(/[\s,;]+/)) {
    const model = cleanModelId(raw);
    if (model) models.add(model);
  }

  return models;
}

export function assertAllowedAiGatewayTranscriptionModel(
  model: string,
  extraModels: unknown = "",
): void {
  if (!getDefaultAllowedAiGatewayTranscriptionModels(extraModels).has(model)) {
    throw new Error(`Modèle de transcription non autorisé par la politique iNrCy : ${model}`);
  }
}

export class AiOperationBudgetExceededError extends Error {
  code = "ai_operation_budget_exceeded" as const;

  constructor(message = "La génération IA a atteint sa limite de sécurité. Merci de relancer la génération.") {
    super(message);
    this.name = "AiOperationBudgetExceededError";
  }
}

export class AiOperationDeadlineExceededError extends Error {
  code = "ai_operation_deadline_exceeded" as const;

  constructor(message = "La génération IA a dépassé sa durée de sécurité. Merci de relancer.") {
    super(message);
    this.name = "AiOperationDeadlineExceededError";
  }
}

export type AiOperationBudget = {
  id: string;
  feature: AiGenerationFeature;
  maxCalls: number;
  calls: number;
  maxReservedOutputTokens: number;
  reservedOutputTokens: number;
  startedAt: number;
  maxDurationMs: number;
};

let operationSequence = 0;

export function createAiOperationBudget(
  feature: AiGenerationFeature,
  overrides: Partial<Pick<AiOperationBudget, "maxCalls" | "maxReservedOutputTokens" | "maxDurationMs">> = {},
): AiOperationBudget {
  const policy = getAiFeaturePolicy(feature);
  operationSequence += 1;
  return {
    id: `${feature}:${Date.now().toString(36)}:${operationSequence.toString(36)}`,
    feature,
    maxCalls: Math.max(1, Math.floor(overrides.maxCalls ?? policy.defaultOperationMaxCalls)),
    calls: 0,
    maxReservedOutputTokens: Math.max(
      128,
      Math.floor(overrides.maxReservedOutputTokens ?? policy.defaultOperationMaxReservedOutputTokens),
    ),
    reservedOutputTokens: 0,
    startedAt: Date.now(),
    maxDurationMs: Math.max(5000, Math.floor(overrides.maxDurationMs ?? policy.defaultOperationMaxDurationMs)),
  };
}

export function reserveAiOperationBudget(
  budget: AiOperationBudget | undefined,
  requestedOutputTokens: number,
): void {
  if (!budget) return;

  if (Date.now() - budget.startedAt > budget.maxDurationMs) {
    throw new AiOperationDeadlineExceededError("La génération IA a dépassé sa durée de sécurité. Merci de relancer.");
  }

  const nextCalls = budget.calls + 1;
  if (nextCalls > budget.maxCalls) {
    throw new AiOperationBudgetExceededError("La génération IA a atteint le nombre maximal de reprises de sécurité.");
  }

  const safeRequestedTokens = Math.max(128, Math.floor(requestedOutputTokens || 0));
  const nextReserved = budget.reservedOutputTokens + safeRequestedTokens;
  if (nextReserved > budget.maxReservedOutputTokens) {
    throw new AiOperationBudgetExceededError("La génération IA a atteint son budget maximal de sortie pour cette action.");
  }

  budget.calls = nextCalls;
  budget.reservedOutputTokens = nextReserved;
}
