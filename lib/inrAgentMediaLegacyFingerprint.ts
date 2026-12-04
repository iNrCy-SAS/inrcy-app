import type { AiMediaGenerationRequest } from "./aiMediaGenerationContracts.ts";
import { createAiMediaRequestFingerprint } from "./aiMediaGenerationQuotaPolicy.ts";

/**
 * Before 11 November 2026, automatic images used `custom` for this same frozen
 * publication brief. Match that one historical request; never omit a field or
 * change the stored job. The caller must also require a frozen legacy snapshot.
 */
export function getInrAgentLegacyMediaFingerprint(request: AiMediaGenerationRequest): string | null {
  if (request.kind !== "image" || request.operation !== "generate" || request.source !== "booster" ||
    request.inputMode !== "essential" || request.creationMode === "free" || request.subjectSource !== "publication") return null;
  return createAiMediaRequestFingerprint({
    contract: "inrcy-agent-ai-media-v1",
    request: { ...request, subjectSource: "custom" },
  });
}
