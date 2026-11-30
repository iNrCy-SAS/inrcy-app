import { isAiMediaContentPolicyRejection, isAiMediaProviderBillingFailure } from "./aiMediaGenerationPublicErrors.ts";
import { getAiVideoProviderRecoverableStatus } from "./aiVideoProviderTypes.ts";

/** Persisted only after a definite rejection, absent output and a failed job. */
export const INR_AGENT_VIDEO_TECHNICAL_FAILURE = "INR_AGENT_VIDEO_TECHNICAL_FAILURE" as const;

/** Codes emitted by the local planning stages, before any video submission. */
export function isInrAgentEditorialVideoPlanningFailure(code: unknown) {
  return /^(?:ai_media_visible_copy_unavailable|ai_media_narration_unavailable:(?:ai_media_narration_copy_unavailable|ai_media_narration_unavailable)|ai_video_instruction_contract_too_long:\d+:\d+)$/.test(String(code || ""));
}

/** A different medium never bypasses moderation, consent, account or credit limits. */
export function canReplaceFailedInrAgentVideoWithImage(error: unknown): boolean {
  if (isAiMediaContentPolicyRejection(error) || isAiMediaProviderBillingFailure(error)) return false;
  if (error instanceof Error && "agentVideoPreflight" in error && error.agentVideoPreflight === true &&
    isInrAgentEditorialVideoPlanningFailure(error.message)) return true;
  if (![500, 502, 503].includes(getAiVideoProviderRecoverableStatus(error))) return false;
  let candidate = error;
  let rejectedBeforeOutput = false;
  for (let depth = 0; candidate && typeof candidate === "object" && depth < 6; depth++) {
    const failure = candidate as { name?: unknown; message?: unknown; code?: unknown; cause?: unknown; diagnostics?: unknown };
    if (/quota|limit|consent|authoriz|authentic|credential|reference|identity|credit|balance|billing|payment|pending|recover/i.test(
      [failure.name, failure.message, failure.code].join(" "),
    )) return false;
    const diagnostics = failure.diagnostics as Record<string, unknown> | undefined;
    // A preparation/overlay HTTP failure may happen after the film was paid.
    // Only the video gateway's definite pre-output rejection is certified here.
    if (diagnostics?.phase === "provider_submission" && diagnostics.completedClips === 0 &&
      diagnostics.committedCostMicroUsd === 0 && diagnostics.currentClipAssetObserved === false &&
      diagnostics.callerAborted === false && diagnostics.providerAborted === false && diagnostics.deadlineExceeded === false) {
      rejectedBeforeOutput = true;
    }
    candidate = failure.cause;
  }
  return rejectedBeforeOutput;
}
