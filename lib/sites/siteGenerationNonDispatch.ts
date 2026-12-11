import "server-only";
import { SiteApiError } from "./access";

const known = new WeakSet<SiteApiError>();

/** Called only with the gateway's private proof that its first HTTP request was never sent. */
export function siteNonDispatchFailure(reason: "account_limit" | "guard_unavailable" | "deadline"): SiteApiError {
  const failure = reason === "account_limit" ? new SiteApiError("SITE_AI_QUOTA_EXCEEDED", 429)
    : reason === "deadline" ? new SiteApiError("SITE_TIMEOUT", 408) : new SiteApiError("SITE_AI_UNAVAILABLE", 503);
  known.add(failure);
  return failure;
}

export function isSiteNonDispatchFailure(error: SiteApiError): boolean {
  return known.has(error);
}
