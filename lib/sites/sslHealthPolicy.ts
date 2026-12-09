/** Browser-safe. Local attempt counters never represent a remaining CA balance. */
export const SSL_HEALTH_CODES = ["ssl_budget_unmeasured", "ssl_monitoring_unknown", "ssl_issuance_blocked", "ssl_attention", "ssl_expiring", "ssl_unavailable", "ssl_inventory_stalled"] as const;
export type SslHealthCode = typeof SSL_HEALTH_CODES[number];
export type PoolSslDomain = {
  registeredDomain: string; providerRemaining: null; localAttemptLimit: number | null; localWindowSeconds: number | null; localAttemptsInWindow: number | null;
  nextDispatchAt: string | null; activeNetworkPermits: number | null; unresolvedEffects: number | null; knownRejectedEffects: number | null; unknownEffects: number | null;
  expiringCertificates: number | null; expiryWarnings: number | null; expiredCertificates: number | null; failedCertificates: number | null; unknownCertificates: number | null;
  lastHttpStatus: number | null; lastFailureAt: string | null; retryNotBefore: string | null; minimumValiditySeconds: number | null; certificateMaxAgeSeconds: number | null;
};
export type PoolSslCertificates = { unknownCertificates: number | null; ineligibleCertificates: number | null; expiryWarnings: number | null; expiredCertificates: number | null; failedCertificates: number | null };
const count = (v: unknown) => Number.isSafeInteger(v) && Number(v) >= 0 ? Number(v) : null;
const date = (v: unknown) => typeof v === "string" && v.length <= 40 && Number.isFinite(Date.parse(v)) ? new Date(v).toISOString() : null;
export function parsePoolSslCertificates(value: unknown): PoolSslCertificates {
  const r = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string,unknown> : {};
  return { unknownCertificates: count(r.unknownCertificates), ineligibleCertificates: count(r.ineligibleCertificates), expiryWarnings: count(r.expiryWarnings), expiredCertificates: count(r.expiredCertificates), failedCertificates: count(r.failedCertificates) };
}
export function evaluatePoolSslCertificates(inventory: PoolSslCertificates) {
  const resourceKey = "ssl-certificates:fleet";
  return ([
    ["ssl_monitoring_unknown", Object.values(inventory).some(v => v === null) || (inventory.unknownCertificates ?? 0) > 0, "warning"],
    ["ssl_expiring", (inventory.expiryWarnings ?? 0) > 0, "warning"],
    ["ssl_unavailable", (inventory.expiredCertificates ?? 0) + (inventory.failedCertificates ?? 0) > 0, "critical"],
  ] as const).map(([code,active,severity]) => ({ key: code + ":" + resourceKey, code, resourceKey, active, severity, details: { ...inventory } }));
}
export function parsePoolSslDomains(value: unknown): PoolSslDomain[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 32) throw Error("SITE_SQL_HEALTH_INVALID_RESPONSE");
  const rows = value.map(v => {
    if (!v || typeof v !== "object" || Array.isArray(v)) throw Error("SITE_SQL_HEALTH_INVALID_RESPONSE");
    const r = v as Record<string,unknown>;
    if (typeof r.registeredDomain !== "string" || !/^[a-z0-9][a-z0-9.-]{1,251}[a-z0-9]$/u.test(r.registeredDomain) || r.providerRemaining !== null) throw Error("SITE_SQL_HEALTH_INVALID_RESPONSE");
    return { registeredDomain: r.registeredDomain, providerRemaining: null,
      localAttemptLimit: count(r.localAttemptLimit), localWindowSeconds: count(r.localWindowSeconds), localAttemptsInWindow: count(r.localAttemptsInWindow), nextDispatchAt: date(r.nextDispatchAt), activeNetworkPermits: count(r.activeNetworkPermits),
      unresolvedEffects: count(r.unresolvedEffects), knownRejectedEffects: count(r.knownRejectedEffects), unknownEffects: count(r.unknownEffects), expiringCertificates: count(r.expiringCertificates), expiryWarnings: count(r.expiryWarnings), expiredCertificates: count(r.expiredCertificates), failedCertificates: count(r.failedCertificates), unknownCertificates: count(r.unknownCertificates),
      lastHttpStatus: count(r.lastHttpStatus), lastFailureAt: date(r.lastFailureAt), retryNotBefore: date(r.retryNotBefore), minimumValiditySeconds: count(r.minimumValiditySeconds), certificateMaxAgeSeconds: count(r.certificateMaxAgeSeconds) };
  });
  if (new Set(rows.map(r => r.registeredDomain)).size !== rows.length) throw Error("SITE_SQL_HEALTH_INVALID_RESPONSE");
  return rows as PoolSslDomain[];
}
export function evaluatePoolSslHealth(domains: readonly PoolSslDomain[], now: number) {
  type Finding = { key: string; code: SslHealthCode; resourceKey: string; active: boolean; severity: "warning" | "critical"; details: Record<string,number | boolean | string | null> };
  const findings: Finding[] = [];
  const add = (code: SslHealthCode, domain: string, active: boolean, severity: Finding["severity"], details: Finding["details"] = {}) => {
    const resourceKey = "ssl-domain:" + domain; findings.push({ key: code + ":" + resourceKey, code, resourceKey, active, severity, details });
  };
  if (!domains.length) { add("ssl_monitoring_unknown", "inrcy.fr", true, "warning", { observationKnown: false }); return findings; }
  for (const d of domains) {
    const known = [d.localAttemptLimit,d.localWindowSeconds,d.localAttemptsInWindow,d.activeNetworkPermits,d.unknownEffects].every(v => v !== null);
    add("ssl_budget_unmeasured", d.registeredDomain, true, "warning", { providerRemaining: null, localAttempts: d.localAttemptsInWindow, localLimit: d.localAttemptLimit, doesNotBlockByItself: true });
    add("ssl_monitoring_unknown", d.registeredDomain, !known, "warning", { metricsKnown: known });
    const limit = d.localAttemptLimit !== null && d.localAttemptsInWindow !== null && d.localAttemptsInWindow >= d.localAttemptLimit;
    const cooldown = !!d.nextDispatchAt && Date.parse(d.nextDispatchAt) > now;
    add("ssl_issuance_blocked", d.registeredDomain, limit || cooldown && (d.knownRejectedEffects ?? 0) > 0, "warning", { localLimitReached: limit, nextDispatchAt: d.nextDispatchAt, knownRejected: d.knownRejectedEffects, httpStatus: d.lastHttpStatus });
    add("ssl_attention", d.registeredDomain, (d.unknownEffects ?? 0) > 0 || (d.activeNetworkPermits ?? 0) > 1, "critical", { unknownEffects: d.unknownEffects, activeNetworkPermits: d.activeNetworkPermits });
  }
  return findings;
}
