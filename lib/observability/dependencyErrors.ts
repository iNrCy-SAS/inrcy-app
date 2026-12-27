// Redis errors can include the original command and customer identifiers.
// Only expose stable codes, never the provider's raw diagnostic.
export function kvFailureCode(error: unknown) {
  const message = error instanceof Error ? error.message : String(error ?? "");
  if (/budget (?:limit|exceeded)|exceeded (?:the |your )?(?:monthly )?budget/i.test(message)) return "kv_budget_exceeded";
  if (/suspended/i.test(message)) return "kv_suspended";
  if (/too many requests|rate limit|command limit/i.test(message)) return "kv_rate_limited";
  if (/timeout|timed out|aborted/i.test(message)) return "kv_timeout";
  if (/unauthorized|wrongpass|invalid token/i.test(message)) return "kv_unauthorized";
  return "kv_unavailable";
}

export function calendarSyncErrorCode(error: unknown) {
  const message = error instanceof Error ? error.message : String(error ?? "");
  const status = message.match(/^visio_google_api_failed:(\d{3}):/)?.[1];
  if (status) return "google_" + status;
  const code = message.split(":", 1)[0];
  if (/^(?:visio|inrcalendar|google|kv)_[a-z0-9_]{1,80}$/.test(code)) return code;
  if (/upstash|redis|database has been suspended|budget limit/i.test(message)) return kvFailureCode(error);
  return "unknown_sync_error";
}
