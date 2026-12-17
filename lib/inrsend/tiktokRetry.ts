import { asRecord } from "../tsSafe.ts";

const FAILURES = new Set(["FAILED", "PUBLISH_FAILED", "ERROR", "SEND_FAILED"]);

// A local timeout or a failed status check is not a rejection from TikTok.
// Both the retry button and the server require a final, consistent failure.
export function canRetryTiktokPublication(value: unknown): boolean {
  const result = asRecord(value);
  const diagnostics = asRecord(result.diagnostics);
  const receipt = asRecord(diagnostics.status);
  const statuses = [result.tiktok_status, result.status, result.state, receipt.status]
    .map(status => String(status || "").trim().toUpperCase()).filter(Boolean);
  if (!statuses.length || !statuses.every(status => FAILURES.has(status))) return false;
  if (result.ok === true || result.pending || result.processing || result.deleted || result.cancelled ||
      result.tiktok_timed_out || result.tiktok_status_fetch_failed || result.tiktok_stalled ||
      diagnostics.cancelled || receipt.complete || receipt.pending || receipt.statusFetchFailed ||
      (Array.isArray(result.tiktok_public_post_ids) && result.tiktok_public_post_ids.length)) return false;
  if (result.requestMayHaveSucceeded || result.uncertain || result.tiktok_uncertain || diagnostics.uncertain ||
      result.outcome_unknown || result.outcome === "outcome_unknown" || result.code === "outcome_unknown") return false;
  // A local failure after sending the last chunk can still produce a post.
  if (result.external_id || result.publish_id || diagnostics.publish_id || diagnostics.publishId) {
    return receipt.failed === true && Boolean(receipt.status);
  }
  return Boolean(result.tiktok_status);
}
