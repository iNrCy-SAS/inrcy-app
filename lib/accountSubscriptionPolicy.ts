export type AccountSubscriptionGateRow = {
  status?: string | null;
  trial_end_at?: string | null;
  start_date?: string | null;
};

/** New trials and missing-date repairs only. Granted end dates always win. */
export const TRIAL_DURATION_DAYS = 14;
const TRIAL_DURATION_MS = TRIAL_DURATION_DAYS * 24 * 60 * 60 * 1000;

function dateMs(value: unknown): number | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function getAccountTrialEndMs(subscription?: AccountSubscriptionGateRow | null): number | null {
  const trialEndMs = dateMs(subscription?.trial_end_at);
  if (trialEndMs !== null) return trialEndMs;
  const startMs = dateMs(subscription?.start_date);
  return startMs === null ? null : startMs + TRIAL_DURATION_MS;
}

export function isTrialStillValid(subscription?: AccountSubscriptionGateRow | null, nowMs = Date.now()): boolean {
  if (String(subscription?.status || "").trim().toLowerCase() !== "trialing") return false;
  const end = getAccountTrialEndMs(subscription);
  return end !== null && end > nowMs;
}

/** Match the dashboard's access gate, even before the billing cron updates status. */
export function hasActiveAccountSubscription(subscription?: AccountSubscriptionGateRow | null, nowMs = Date.now()): boolean {
  return String(subscription?.status || "").trim().toLowerCase() === "active" || isTrialStillValid(subscription, nowMs);
}
