/** Shared SSL policy. These limits bound OUR attempts, never the CA's remaining balance. */
export const SSL_DOMAIN = "inrcy.fr";
export const SSL_CERTIFICATE_MAX_AGE_MS = 60 * 60 * 1000;
export const SSL_MINIMUM_READY_VALIDITY_MS = 7 * 86400000;
export const SSL_WARNING_VALIDITY_MS = 14 * 86400000;
export type SslControl = { version: 1; state: "deferred" | "pending" | "attention"; dispatched: boolean; notBefore: string; reason: "domain_cooldown" | "local_attempt_limit" | "network_permit_busy" | "effect_reconciliation" | "issuance_unknown"; effectId: string };
export type SslControlledResult = { sslControl: SslControl; taskId?: number };
const validTime = (n: number) => Number.isSafeInteger(n) && n > 0 && n < 8e15;
export function sslRetryNotBefore(header: string | null, now: number): string | null {
  if (!validTime(now)) throw Error("SITE_SQL_SSL_INVALID_TIME");
  if (header === null || header.length > 128 || /[^\x20-\x7e]/u.test(header)) return null;
  const value = header.trim(); let deadline: number;
  if (/^[0-9]{1,10}$/u.test(value)) deadline = now + Number(value) * 1000;
  else { deadline = Date.parse(value); if (!/^[A-Z][a-z]{2}, [0-3][0-9] [A-Z][a-z]{2} [0-9]{4} [0-2][0-9]:[0-5][0-9]:[0-5][0-9] GMT$/u.test(value) || !Number.isFinite(deadline) || new Date(deadline).toUTCString() !== value) return null; }
  return validTime(deadline) ? new Date(Math.max(now, deadline)).toISOString() : null;
}
export const sslDate = (v: unknown): v is string => typeof v === "string" && v.length <= 40 && Number.isFinite(Date.parse(v));
export function sslControlResult(effectId: string, state: SslControl["state"], dispatched: boolean, notBefore: string, reason: SslControl["reason"], taskId?: number): SslControlledResult {
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(effectId) || !sslDate(notBefore)) throw Error("SITE_SQL_SSL_INVALID_RESPONSE");
  return { sslControl: { version: 1, effectId, state, dispatched, notBefore, reason }, ...(Number.isSafeInteger(taskId) && Number(taskId) > 0 ? { taskId } : {}) };
}
