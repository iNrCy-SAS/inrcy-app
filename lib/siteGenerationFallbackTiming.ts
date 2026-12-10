export type SiteGenerationStage = "primary" | "gateway_model" | "openai_direct";

/** Six-page structured output shares the existing 240 s operation deadline.
 * Generic 30/28 s fallbacks are too short for this same long-form contract.
 * Keep five seconds inside that deadline and time for configured later stages. */
export function resolveSiteGenerationStageTimeoutMs(input: {
  stage: SiteGenerationStage; hardDeadlineAt: number; requestedTimeoutMs: number;
  gatewayFallbackAvailable: boolean; directFallbackAvailable: boolean; now?: number;
}) {
  const remaining=input.hardDeadlineAt-(input.now??Date.now());
  if(remaining<=5750)return 0;
  const reserve=input.stage==="primary"
    ? (input.gatewayFallbackAvailable?70000:0)+(input.directFallbackAvailable?55000:0)
    : input.stage==="gateway_model"&&input.directFallbackAvailable?55000:0;
  const available=remaining-reserve-5000;
  // With a short inherited deadline, let the current stage use the remaining
  // bounded time rather than inventing time for all optional fallback stages.
  return Math.max(0,Math.min(input.requestedTimeoutMs,110000,available>=5000?available:remaining-5000));
}
