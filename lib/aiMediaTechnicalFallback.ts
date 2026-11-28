import { isAiMediaContentPolicyRejection, isAiMediaProviderBillingFailure } from "./aiMediaGenerationPublicErrors.ts";

/** An unavailable response is not proof that a paid submission was rejected. */
export function getAiMediaTechnicalFallbackStatus(error: unknown): number {
  if (isAiMediaContentPolicyRejection(error) || isAiMediaProviderBillingFailure(error)) return 0;
  const seen = new Set<object>();
  const pending: unknown[] = [error];
  let status = 0;
  while (pending.length && seen.size < 32) {
    const value = pending.shift();
    if (!value || typeof value !== "object" || seen.has(value)) continue;
    seen.add(value);
    const record = value as Record<string, unknown>;
    const text = [record.name, record.code, record.message].join(" ");
    const diagnostics = record.diagnostics as Record<string, unknown> | undefined;
    if (record.billable === true || record.uncertain === true || record.submissionUncertain === true ||
      diagnostics?.currentClipAssetObserved === true || Number(diagnostics?.completedClips || 0) > 0 || Number(diagnostics?.committedCostMicroUsd || 0) > 0 ||
      /billable|uncertain|abort|cancel|timeout|timed.?out|fetch failed|socket|econn|network|credential|account.?limit|guard.?unavailable|idempotency|pending|consent|permission/i.test(text)) return 0;
    const candidate = Number(record.statusCode || record.status || 0);
    if (candidate >= 400 && candidate <= 599) {
      if (![429, 500, 502, 503].includes(candidate)) return 0;
      status ||= candidate;
    }
    pending.push(record.cause);
    if (Array.isArray(record.errors)) pending.push(...record.errors.slice(0, 8));
  }
  return status;
}
