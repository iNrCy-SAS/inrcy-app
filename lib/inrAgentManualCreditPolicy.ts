import { quoteAiMediaCredits } from "./aiMediaCreditsPricing.ts";
import { buildInrAgentMediaFormatPlan, type InrAgentMediaFormat } from "./inrAgentMediaFormats.ts";
import { INR_AGENT_VIDEO_ENGINE, INR_AGENT_VIDEO_RESOLUTION } from "./inrAgentVideoPolicy.ts";

export type InrAgentManualCreditAvailability = {
  ready: boolean;
  allowed: boolean;
  unlimited: boolean;
  remaining: number | null;
  required: number;
};

export function inrAgentManualMediaUnitBudget(kind: "image" | "video", format: InrAgentMediaFormat) {
  return quoteAiMediaCredits({
    kind, format, operation: "generate", creationMode: "free", imageEngine: "openai",
    videoEngine: INR_AGENT_VIDEO_ENGINE, videoResolution: INR_AGENT_VIDEO_RESOLUTION, durationSeconds: 8,
    withNarration: true, teamVideoSpeechMode: "voiceover", inputMode: "essential",
  }).totalCredits;
}

/** A full manual publication must fit before its first billable call.
 * Video reserves room for the optional narration chosen by the creative mix.
 * Only actual successful generations are charged, at their normal exact quote.
 */
export function inrAgentManualPublishCreditBudget(args: {
  kind: "image" | "video";
  imageCount: number;
  channels: readonly string[];
  stockOnly?: boolean;
}) {
  if (args.stockOnly) return 0;
  const channels = args.channels.filter(channel => args.kind === "video" || (channel !== "youtube_shorts" && channel !== "dailymotion"));
  const plan = buildInrAgentMediaFormatPlan({kind: args.kind, channels});
  const parts = args.kind === "image" ? Math.max(1, Math.min(5, args.imageCount)) : 1;
  return plan.formats.reduce((sum, format) => sum + parts * inrAgentManualMediaUnitBudget(args.kind, format), 0);
}

export function inrAgentManualCreditAvailability(args: {
  ready: boolean;
  unlimited: boolean;
  remaining: number;
  required: number;
  stockOnly?: boolean;
}): InrAgentManualCreditAvailability {
  return {
    ready: args.stockOnly || args.ready, unlimited: args.unlimited, required: args.required,
    remaining: args.unlimited ? null : args.remaining,
    allowed: args.stockOnly === true || args.ready && (args.unlimited || args.remaining >= Math.max(1, args.required)),
  };
}
