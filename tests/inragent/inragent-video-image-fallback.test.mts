import assert from "node:assert/strict";
import test from "node:test";
import { canReplaceFailedInrAgentVideoWithImage } from "../../lib/inrAgentMediaFallback.ts";
import { AiVideoProviderBillableFailure } from "../../lib/aiVideoProviderTypes.ts";

const diagnostics = { phase: "provider_submission", completedClips: 0, committedCostMicroUsd: 0,
  currentClipAssetObserved: false, callerAborted: false, providerAborted: false, deadlineExceeded: false };
const rejection = (statusCode = 503, message = "Video provider unavailable") => Object.assign(new Error(message), { statusCode, diagnostics });

test("only certified technical video rejections before any output can fall back to an image", () => {
  for (const status of [500, 502, 503]) {
    assert.equal(canReplaceFailedInrAgentVideoWithImage(rejection(status)), true);
    assert.equal(canReplaceFailedInrAgentVideoWithImage(new Error("generation failed", { cause: rejection(status) })), true);
  }
  for (const status of [400, 401, 403, 408, 429, 504]) assert.equal(canReplaceFailedInrAgentVideoWithImage(rejection(status)), false);
  assert.equal(canReplaceFailedInrAgentVideoWithImage(Object.assign(new Error("overlay unavailable"), { statusCode: 503 })), false);
  for (const patch of [{ phase: "output_validation" }, { phase: "asset_download" }, { completedClips: 1 },
    { committedCostMicroUsd: 1 }, { currentClipAssetObserved: true }, { callerAborted: true }, { providerAborted: true }, { deadlineExceeded: true }]) {
    assert.equal(canReplaceFailedInrAgentVideoWithImage(Object.assign(rejection(), { diagnostics: { ...diagnostics, ...patch } })), false);
  }
});

test("an image fallback never bypasses policy, credit, consent, identity or an uncertain paid video", () => {
  for (const message of ["content_policy_violation", "safety policy rejection", "AI_MEDIA_CONTENT_POLICY_REJECTED", "quota exceeded",
    "insufficient balance", "billing hard limit", "AiGatewayAccountLimitError", "credentials invalid", "consent required",
    "identity reference unavailable", "network connection interrupted", "socket closed", "fetch failed", "request timed out",
    "ai_video_gateway_timeout", "ai_media_provider_pending", "video requires recovery", "request cancelled"]) {
    assert.equal(canReplaceFailedInrAgentVideoWithImage(rejection(503, message)), false, message);
    assert.equal(canReplaceFailedInrAgentVideoWithImage(new Error("generation failed", { cause: rejection(503, message) })), false, message);
  }
  assert.equal(canReplaceFailedInrAgentVideoWithImage(new AiVideoProviderBillableFailure({
    provider: "google", model: "veo", stage: "download", cause: rejection(),
  })), false);
});
