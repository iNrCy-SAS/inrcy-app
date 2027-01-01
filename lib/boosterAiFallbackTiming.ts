// Keep the writer and its independent transport recovery inside the existing
// operation deadline, leaving a separate window for the one quality repair.
export const BOOSTER_QUALITY_REPAIR_RESERVE_MS = 10_000;
const DIRECT_FALLBACK_RESERVE_MS = 35_000;
const FINALIZATION_MARGIN_MS = 750;
const MINIMUM_ATTEMPT_MS = 5_000;

export function resolveBoosterStageTimeoutMs(args: {
  stage: "primary" | "gateway_model" | "openai_direct";
  hardDeadlineAt: number;
  requestedTimeoutMs: number;
  preserveDirectFallback: boolean;
  /** Only the first multichannel draft, when an independent recovery is enabled. */
  draftEngine?: string;
  now?: number;
}) {
  const remaining = args.hardDeadlineAt - (args.now ?? Date.now());
  if (remaining <= MINIMUM_ATTEMPT_MS + FINALIZATION_MARGIN_MS) return 0;

  const reserve = args.stage !== "openai_direct" && args.preserveDirectFallback
    ? DIRECT_FALLBACK_RESERVE_MS
    : 0;
  const available = remaining - reserve - FINALIZATION_MARGIN_MS;
  // A second Gateway request must never consume the independent recovery's
  // reservation. After a slow primary, go straight to the direct transport.
  if (args.stage === "gateway_model" && available < MINIMUM_ATTEMPT_MS) return 0;
  // Keep the 53s Claude text path viable. Avoid waiting 54–64s for a
  // stalled first draft and never shorten the recovery or the quality pass.
  const stageCap = args.stage === "gateway_model" ? 30_000
    : args.stage === "openai_direct" ? 45_000
    : args.draftEngine === "mistral" ? 42_000
    : args.draftEngine === "anthropic" ? 54_250
    : args.requestedTimeoutMs;
  return Math.min(
    args.requestedTimeoutMs,
    stageCap,
    remaining - FINALIZATION_MARGIN_MS,
    Math.max(MINIMUM_ATTEMPT_MS, available),
  );
}
