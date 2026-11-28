import type { AiMediaGenerationRequest } from "./aiMediaGenerationContracts.ts";
import type { AiMediaGatewayResult } from "./aiMediaGateway.ts";
import type { AiMediaImageProviderRequest } from "./aiMediaImageProviderRequest.ts";
import { getAiMediaImageModel, isAiMediaImageModelCompatible, type AiMediaImageEngine } from "./aiMediaModelCatalog.ts";
import { estimateAiMediaImageSupplierCostMicroUsd, quoteAiMediaCredits } from "./aiMediaCreditsPricing.ts";
import { getAiMediaTechnicalFallbackStatus } from "./aiMediaTechnicalFallback.ts";

const CANDIDATES: Readonly<Record<AiMediaImageEngine, readonly AiMediaImageEngine[]>> = {
  openai: ["gemini", "flux", "grok"], gemini: ["openai", "flux", "grok"],
  flux: ["grok"], grok: [], recraft: ["grok"],
};

/** No portrait may move to a different processor without destination consent. */
export function getAiMediaImageFallbackEngine(
  request: AiMediaGenerationRequest,
  input: Readonly<AiMediaImageProviderRequest>,
): AiMediaImageEngine | null {
  if (request.kind !== "image" || request.identityMode !== "auto" || input.identityMode !== "auto" ||
    input.referenceRoles?.some(reference => reference.role === "character")) return null;
  const primary = getAiMediaImageModel(input.imageEngine || request.imageEngine || "openai");
  const references = input.identityReferences?.length || 0;
  const totalReferences = references + Number(Boolean(input.officialLogo?.byteLength));
  const quote = quoteAiMediaCredits({ ...request, inspirationImagesCount: request.inspirationImages.length });
  return CANDIDATES[primary.id].find(engine => {
    if (!isAiMediaImageModelCompatible({ engine, operation: input.operation, inspirationImagesCount: totalReferences })) return false;
    const fallbackQuote = quoteAiMediaCredits({ ...request, imageEngine: engine, inspirationImagesCount: request.inspirationImages.length });
    if (fallbackQuote.totalCredits > quote.totalCredits) return false;
    const fallback = getAiMediaImageModel(engine);
    // OpenAI and Gemini share the same configured supplier reservation. Other
    // models have bounded catalogue rates and must also stay below that budget.
    if (primary.supplierBaseCostMicroUsd === null || fallback.supplierBaseCostMicroUsd === null) {
      return primary.transport === "existing" && fallback.transport === "existing";
    }
    return estimateAiMediaImageSupplierCostMicroUsd({ engine, referenceImagesCount: totalReferences, format: request.format, operation: input.operation }) <=
      estimateAiMediaImageSupplierCostMicroUsd({ engine: primary.id, referenceImagesCount: totalReferences, format: request.format, operation: input.operation });
  }) || null;
}

/** One job, one accepted quote, one bounded alternate image submission. */
export async function generateAiMediaImageWithTechnicalFallback(args: {
  request: AiMediaGenerationRequest;
  input: Readonly<AiMediaImageProviderRequest>;
  generate: (input: Readonly<AiMediaImageProviderRequest>, fallback: boolean) => Promise<AiMediaGatewayResult>;
}): Promise<AiMediaGatewayResult> {
  try {
    return await args.generate(args.input, false);
  } catch (primaryError) {
    args.input.signal?.throwIfAborted();
    if (!getAiMediaTechnicalFallbackStatus(primaryError)) throw primaryError;
    const engine = getAiMediaImageFallbackEngine(args.request, args.input);
    if (!engine) throw primaryError;
    // The prompt, operation, original sources, roles and official logo remain exact.
    // A secondary refusal is thrown directly and cannot be hidden by the outage.
    const result = await args.generate(Object.freeze({ ...args.input, imageEngine: engine }), true);
    return { ...result, warnings: [...result.warnings, `ai_media_image_technical_fallback:${args.input.imageEngine || "openai"}:${engine}`] };
  }
}
