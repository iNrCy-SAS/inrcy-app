const DEFAULT_TRACES_SAMPLE_RATE = 0.04;

export function resolveTracesSampleRate(value: string | undefined): number {
  const rate = Number.parseFloat(value ?? "");
  return Number.isFinite(rate) ? Math.min(1, Math.max(0, rate)) : DEFAULT_TRACES_SAMPLE_RATE;
}
