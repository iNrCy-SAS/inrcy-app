import type { StaticPublication } from "@/lib/sites/siteStaticContracts";
import type { StaticPublicAvailability } from "@/lib/sites/siteStaticAvailability";
import { requestSiteJson, SiteConnectionRequestError } from "./siteConnectionClient";
import { siteReadDeadline } from "./siteReadDeadline";

export const directPublicationIdentity = (p: StaticPublication) => JSON.stringify([p.id, p.siteId, p.projectHash, p.version, p.manifestHash, p.baseUrl]);
const uuid = (value: unknown) => typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(value);
const hash = (value: unknown) => typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);
export async function readDirectPublicAvailability(accountId: string, publication: StaticPublication, signal: AbortSignal): Promise<StaticPublicAvailability> {
  if (!uuid(accountId) || !uuid(publication.id) || publication.status !== "applied" || publication.phase !== "applied" || !hash(publication.manifestHash)) throw new SiteConnectionRequestError("SITE_STATIC_INVALID_REQUEST");
  const value = await requestSiteJson<unknown>("/api/sites/direct/verify?publicationId=" + encodeURIComponent(publication.id), accountId, signal);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new SiteConnectionRequestError("SITE_INVALID_RESPONSE");
  const p = value as Record<string, unknown>;
  if (Object.keys(p).length !== 9 || !["ok", "accountId", "publicVerified", "siteId", "publicationId", "projectHash", "version", "manifestHash", "baseUrl"].every(key => Object.hasOwn(p, key))
    || p.ok !== true || p.accountId !== accountId || typeof p.publicVerified !== "boolean" || p.siteId !== publication.siteId || p.publicationId !== publication.id
    || p.projectHash !== publication.projectHash || p.version !== publication.version || p.manifestHash !== publication.manifestHash || p.baseUrl !== publication.baseUrl) throw new SiteConnectionRequestError("SITE_INVALID_RESPONSE");
  return p as StaticPublicAvailability;
}
const wait = (signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  signal.throwIfAborted(); const timer = setTimeout(() => { signal.removeEventListener("abort", abort); resolve(); }, 2500);
  const abort = () => { clearTimeout(timer); signal.removeEventListener("abort", abort); reject(new SiteConnectionRequestError("SITE_ABORTED")); }; signal.addEventListener("abort", abort, { once: true });
});
/** At most 36 read-only probes and 90 seconds overall. Never POST or restart a publication. */
export async function waitForDirectPublicAvailability(input: { accountId: string; publication: StaticPublication; signal: AbortSignal;
  onPending?: () => void; wait?: (signal: AbortSignal) => Promise<void>; maxAttempts?: number }): Promise<StaticPublicAvailability> {
  const attempts = input.maxAttempts ?? 36;
  if (!Number.isSafeInteger(attempts) || attempts < 1 || attempts > 36) throw new SiteConnectionRequestError("SITE_STATIC_INVALID_REQUEST");
  const deadline = siteReadDeadline(input.signal,90_000), signal = deadline.signal;
  try{
  for (let attempt = 0; attempt < attempts; attempt++) {
    try { signal.throwIfAborted(); const proof = await readDirectPublicAvailability(input.accountId, input.publication, signal); signal.throwIfAborted(); if (proof.publicVerified) return proof; }
    catch (error) {
      input.signal.throwIfAborted();
      if (deadline.didTimeout()) break;
      if (error instanceof SiteConnectionRequestError ? !["SITE_STATIC_UNAVAILABLE", "SITE_UNAVAILABLE", "SITE_TIMEOUT", "SITE_REQUEST_FAILED"].includes(error.code) : !(error instanceof TypeError)) throw error;
    }
    input.onPending?.();
    if (attempt + 1 < attempts) {
      try { await (input.wait ?? wait)(signal); } catch { input.signal.throwIfAborted(); break; }
    }
  }
  throw new SiteConnectionRequestError("SITE_STATIC_RECONCILIATION_REQUIRED");
  }finally{deadline.dispose();}
}
