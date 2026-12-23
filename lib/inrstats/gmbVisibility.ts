import type { ChannelStates } from "@/lib/channelConnectionState";

type GmbState = Pick<ChannelStates["gmb"], "resource_id" | "verification_status">;
type Metrics = Record<string, unknown>;
export type GmbHold = "pending" | "required" | "restricted";
export const GMB_HOLD_RECHECK_MS = 5 * 60 * 60_000;

export function isGmbHold(value: unknown): value is GmbHold {
  return value === "pending" || value === "required" || value === "restricted";
}

// Only the explicit Google eligibility response for the still-selected business
// can explain a refusal. A past status alone must never mask a new API failure.
export function confirmedGmbHold(metrics: Metrics, state: GmbState): GmbHold | null {
  const status = metrics.business_eligibility;
  return isGmbHold(status) && metrics.verification_status === status && metrics.needs_reconnect === false &&
    state?.verification_status === status && state.resource_id && metrics.location === state.resource_id
    ? status : null;
}

// A healthy overview keeps its usual lifetime. Eligibility evidence expires or
// changes independently of the 12-hour cache. A transient failure must expire
// before the hourly cron retries, including entries written before this policy.
export function canReuseGmbOverview(metrics: Metrics, state: GmbState, generatedAt: unknown, now = Date.now()) {
  if (!metrics.error && metrics.needs_reconnect !== true) return true;
  const age = now - Date.parse(String(generatedAt));
  if (!Number.isFinite(age) || age < 0) return false;
  if (isGmbHold(metrics.business_eligibility)) {
    return age < GMB_HOLD_RECHECK_MS && confirmedGmbHold(metrics, state) !== null;
  }
  return age < 30 * 60_000;
}
