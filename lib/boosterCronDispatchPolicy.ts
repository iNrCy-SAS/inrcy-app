export const BOOSTER_DISPATCH_DEFAULT_RETRY_AFTER_MS = 60_000;
export const BOOSTER_DISPATCH_MAX_RETRY_AFTER_MS = 15 * 60_000;

// publish-now owns a 180s execution window. Its dispatcher must survive that
// response, including a primary followed by a Story on the same channel.
export const BOOSTER_CRON_RUNTIME_MS = 480_000;
export const BOOSTER_WORKER_DISPATCH_TIMEOUT_MS = 200_000;
export const BOOSTER_CRON_METADATA_TIMEOUT_MS = 10_000;
export const BOOSTER_CRON_CLEANUP_MARGIN_MS = 30_000;

export function getBoosterCronDispatchDeadlineAt(nowMs = Date.now()) {
  return Number.isFinite(nowMs) ? nowMs + BOOSTER_CRON_RUNTIME_MS : 0;
}

/** Leave unstarted jobs durable and untouched when a full worker cannot fit. */
export function getBoosterCronDispatchTimeoutMs(
  deadlineAt: number,
  nowMs = Date.now(),
) {
  if (!Number.isFinite(deadlineAt) || !Number.isFinite(nowMs)) return 0;
  return deadlineAt - nowMs >=
    BOOSTER_WORKER_DISPATCH_TIMEOUT_MS + BOOSTER_CRON_CLEANUP_MARGIN_MS
    ? BOOSTER_WORKER_DISPATCH_TIMEOUT_MS
    : 0;
}

/** Reserve the complete metadata write before charging a channel attempt. */
export function getBoosterCronMetadataTimeoutMs(
  deadlineAt: number,
  nowMs = Date.now(),
) {
  return getBoosterCronDispatchTimeoutMs(
    deadlineAt,
    nowMs + BOOSTER_CRON_METADATA_TIMEOUT_MS,
  ) ? BOOSTER_CRON_METADATA_TIMEOUT_MS : 0;
}

/**
 * Retry-After accepts either a whole number of seconds or an HTTP date.
 * The value comes from an internal route, but remains bounded so a malformed
 * response cannot freeze a durable publication forever.
 */
export function parseBoosterDispatchRetryAfterMs(
  value: string | null | undefined,
  nowMs = Date.now(),
) {
  const raw = String(value || "").trim();
  let requestedMs = BOOSTER_DISPATCH_DEFAULT_RETRY_AFTER_MS;

  if (/^\d+$/.test(raw)) {
    requestedMs = Number(raw) * 1_000;
  } else if (raw) {
    const retryAtMs = Date.parse(raw);
    if (Number.isFinite(retryAtMs)) requestedMs = retryAtMs - nowMs;
  }

  if (!Number.isFinite(requestedMs) || requestedMs <= 0) {
    requestedMs = BOOSTER_DISPATCH_DEFAULT_RETRY_AFTER_MS;
  }

  return Math.max(
    1_000,
    Math.min(BOOSTER_DISPATCH_MAX_RETRY_AFTER_MS, Math.ceil(requestedMs)),
  );
}
