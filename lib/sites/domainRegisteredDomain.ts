import "server-only";
import { parse } from "tldts";
import { publicDomain } from "./domainLaunchState";

/** PSL scope is computed from the server-validated hostname, including private
 * suffixes. Unknown suffixes share a conservative fallback until recognized. */
export function registeredDomainBudget(value: string) {
  const hostname = publicDomain(value), result = parse(hostname, { allowPrivateDomains: true });
  if (result.domain && (result.isIcann || result.isPrivate)) {
    return { sslBudgetScope: result.domain, sslBudgetSource: result.isPrivate ? "psl_private" as const : "psl_icann" as const, sslBudgetVersion: "tldts-7.6.6" as const };
  }
  return { sslBudgetScope: "unrecognized-suffix.inrcy.invalid", sslBudgetSource: "unrecognized_suffix" as const, sslBudgetVersion: "tldts-7.6.6" as const };
}
