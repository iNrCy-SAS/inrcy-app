import type { SiteDomainLaunch } from "@/lib/sites/domainLaunchContracts";
import type { SiteGeneratedProject } from "@/lib/sites/generationContracts";
import type { RetainedDomainSelection } from "./domainSelectionClient";
import { normalizeDomainName } from "./domainSelectionClient";
import { requestSiteJson, SiteConnectionRequestError } from "./siteConnectionClient";
import { directProjectHash } from "./siteDirectClient";

export type SiteDomainLaunchIntent = {
  version: 1; accountId: string; domain: string; mode: RetainedDomainSelection["mode"];
  projectHash: string; publicationId: string; idempotencyKey: string; id: string | null;
};
/** The intent records the initial release. The verified live launch reports the currently published release. */
export function isCompletedDomainLaunchIntent(intent: SiteDomainLaunchIntent, launch: SiteDomainLaunch | null): boolean {
  return launch?.live === true && launch.ownership === "verified" && intent.id !== null && intent.id === launch.id && intent.domain === launch.domain;
}
const uuid = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(value);
const hash = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);
const object = (value: unknown): Record<string, unknown> | null => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const statuses = new Set(["needs_verification", "needs_registration", "needs_configuration", "waiting_dns", "waiting_tls", "preparing", "live", "needs_attention"]);
const modes = new Set(["existing", "choose", "ai"]);
const text = (value: unknown, limit: number): value is string => typeof value === "string" && value.length > 0 && value.length <= limit && !/[\u0000-\u001f\u007f<>]/u.test(value);

/** A browser journal holds only the request identity, never proof that a domain is live. */
export function parseSiteDomainLaunchIntent(value: unknown, accountId: string): SiteDomainLaunchIntent | null {
  const raw = object(value), domain = normalizeDomainName(raw?.domain);
  if (!raw || raw.version !== 1 || raw.accountId !== accountId || !domain || domain !== raw.domain || !modes.has(String(raw.mode))
    || !hash(raw.projectHash) || !uuid(raw.publicationId) || !uuid(raw.idempotencyKey) || raw.id !== null && !uuid(raw.id)) return null;
  return { version: 1, accountId, domain, mode: raw.mode as SiteDomainLaunchIntent["mode"], projectHash: raw.projectHash,
    publicationId: raw.publicationId, idempotencyKey: raw.idempotencyKey, id: raw.id as string | null };
}
/** Parse only fresh server responses. Local data must never be passed here as publication proof. */
export function parseSiteDomainLaunch(value: unknown): SiteDomainLaunch | null {
  const raw = object(value), domain = normalizeDomainName(raw?.domain);
  if (!raw || !uuid(raw.id) || !domain || raw.domain !== domain || raw.publicUrl !== `https://${domain}/` || !statuses.has(String(raw.status))
    || typeof raw.updatedAt !== "string" || raw.updatedAt.length > 64 || !Number.isFinite(Date.parse(raw.updatedAt))
    || !["verified", "unverified"].includes(String(raw.ownership)) || raw.live !== (raw.status === "live")
    || raw.projectHash !== null && !hash(raw.projectHash) || raw.publicationId !== null && !uuid(raw.publicationId)
    || raw.live && (raw.ownership !== "verified" || !hash(raw.projectHash) || !uuid(raw.publicationId))
    || !Array.isArray(raw.instructions) || raw.instructions.length > 20) return null;
  const verification = raw.verification === null ? null : object(raw.verification);
  if (raw.verification !== null && (!verification || verification.type !== "TXT" || !text(verification.name, 253) || !text(verification.value, 2048))) return null;
  const instructions: SiteDomainLaunch["instructions"] = [];
  for (const value of raw.instructions) {
    const item = object(value);
    if (!item || !["A", "AAAA", "TXT"].includes(String(item.type)) || !text(item.name, 253) || !text(item.value, 2048)) return null;
    instructions.push({ type: item.type as "A" | "AAAA" | "TXT", name: item.name, value: item.value });
  }
  return { id: raw.id, domain, publicUrl: raw.publicUrl, projectHash: raw.projectHash as string | null, publicationId: raw.publicationId as string | null,
    ...(typeof raw.mode === "string" && modes.has(raw.mode) ? {mode: raw.mode as SiteDomainLaunch["mode"]} : {}),
    ...(raw.canCancel === true && !raw.live && raw.ownership === "unverified" ? {canCancel: true} : {}),
    status: raw.status as SiteDomainLaunch["status"], updatedAt: raw.updatedAt, ownership: raw.ownership as SiteDomainLaunch["ownership"], live: raw.live as boolean,
    verification: verification ? { type: "TXT", name: verification.name as string, value: verification.value as string } : null, instructions };
}
function parseResponse(value: unknown, accountId: string, required = false): SiteDomainLaunch | null {
  const raw = object(value);
  if (!raw || raw.ok !== true || raw.accountId !== accountId || required && raw.launch === null) throw new SiteConnectionRequestError("SITE_INVALID_RESPONSE");
  const launch = raw.launch === null ? null : parseSiteDomainLaunch(raw.launch);
  if (raw.launch !== null && !launch) throw new SiteConnectionRequestError("SITE_INVALID_RESPONSE");
  return launch;
}
export async function readSiteDomainLaunch(accountId: string, signal: AbortSignal): Promise<SiteDomainLaunch | null> {
  return parseResponse(await requestSiteJson<unknown>("/api/sites/direct/domains", accountId, signal), accountId);
}
export async function cancelSiteDomainLaunch(accountId: string, id: string, signal: AbortSignal) {
  const raw = await requestSiteJson<unknown>("/api/sites/direct/domains", accountId, signal, "POST", { action: "cancel", id });
  if (parseResponse(raw, accountId) !== null) throw new SiteConnectionRequestError("SITE_DOMAIN_CONFLICT");
}
export async function readSiteDomainLaunchState(accountId: string, signal: AbortSignal): Promise<{ launch: SiteDomainLaunch | null; launchAllowed: boolean }> {
  const raw = await requestSiteJson<unknown>("/api/sites/direct/domains", accountId, signal);
  return { launch: parseResponse(raw, accountId), launchAllowed: object(raw)?.launchAllowed === true };
}
export async function siteDomainMatchesProject(launch: SiteDomainLaunch | null, project: SiteGeneratedProject): Promise<boolean> {
  if (!launch?.live || !launch.projectHash) return false;
  // The media step can append visuals after publicationAllowed. Compare the
  // same normalized snapshot as the direct publication, even before reload.
  try { return await directProjectHash(project) === launch.projectHash; }
  catch { return false; }
}
export async function launchSiteDomain({ accountId, selection, publication, signal, intent: saved, persistIntent, onState }: {
  accountId: string; selection: RetainedDomainSelection; publication: { id: string; projectHash: string }; signal: AbortSignal;
  intent?: SiteDomainLaunchIntent | null; persistIntent: (intent: SiteDomainLaunchIntent) => void | boolean | Promise<void | boolean>;
  onState?: (launch: SiteDomainLaunch | null) => void;
}): Promise<SiteDomainLaunch> {
  const domain = normalizeDomainName(selection.domain);
  if (selection.accountId !== accountId || domain !== selection.domain || !modes.has(selection.mode) || !uuid(publication.id) || !hash(publication.projectHash)) throw new SiteConnectionRequestError("SITE_DOMAIN_INVALID_REQUEST");
  let retained = saved ? parseSiteDomainLaunchIntent(saved, accountId) : null;
  if (saved && !retained) throw new SiteConnectionRequestError("SITE_ACCOUNT_CHANGED");
  const persist = async () => {
    signal.throwIfAborted(); let accepted: boolean | void;
    try { accepted = await persistIntent(structuredClone(retained!)); } catch { throw new SiteConnectionRequestError("SITE_CREATE_STORAGE_UNAVAILABLE"); }
    if (accepted === false) throw new SiteConnectionRequestError("SITE_CREATE_STORAGE_UNAVAILABLE"); signal.throwIfAborted();
  };
  let launch = await readSiteDomainLaunch(accountId, signal); signal.throwIfAborted();
  if (launch && launch.domain !== domain && launch.ownership === "unverified" && ["needs_verification", "needs_registration"].includes(launch.status)) launch = null;
  if (launch && (launch.domain !== domain || launch.projectHash !== publication.projectHash ||
    (launch.publicationId !== publication.id && !(launch.live && retained?.id === launch.id)))) throw new SiteConnectionRequestError("SITE_DOMAIN_RECONCILIATION_REQUIRED");
  onState?.(launch);
  if (launch?.live) return launch;
  const same = retained?.domain === domain && retained.mode === selection.mode && retained.projectHash === publication.projectHash && retained.publicationId === publication.id;
  if (!same) retained = { version: 1, accountId, domain, mode: selection.mode, projectHash: publication.projectHash, publicationId: publication.id, idempotencyKey: crypto.randomUUID(), id: null };
  if (launch) retained = { ...retained!, id: launch.id };
  else if (retained!.id) throw new SiteConnectionRequestError("SITE_DOMAIN_RECONCILIATION_REQUIRED");
  await persist();
  if (!launch) {
    launch = parseResponse(await requestSiteJson<unknown>("/api/sites/direct/domains", accountId, signal, "POST", { action: "prepare", idempotencyKey: retained!.idempotencyKey, domain, mode: selection.mode, publicationId: publication.id }), accountId, true)!;
    signal.throwIfAborted();
    if (launch.domain !== domain || launch.projectHash !== publication.projectHash || launch.publicationId !== publication.id) throw new SiteConnectionRequestError("SITE_DOMAIN_RECONCILIATION_REQUIRED");
    retained = { ...retained!, id: launch.id }; await persist();
    onState?.(launch);
    // The static journal starts in needs_verification for all modes. A new
    // purchase must show its quote before asking for registrar or DNS proof.
    if (selection.mode !== "existing" && launch.ownership === "unverified") return launch;
  }
  if (launch.live || (launch.status === "needs_registration" && selection.mode === "existing")) return launch;
  await persist();
  launch = parseResponse(await requestSiteJson<unknown>("/api/sites/direct/domains", accountId, signal, "POST", { action: "advance", id: retained!.id }), accountId, true)!;
  signal.throwIfAborted();
  // Activation publishes an indexable release under a new publication ID.
  if (launch.id !== retained!.id || launch.domain !== domain || launch.projectHash !== publication.projectHash || (!launch.live && launch.publicationId !== publication.id)) throw new SiteConnectionRequestError("SITE_DOMAIN_RECONCILIATION_REQUIRED");
  onState?.(launch);
  return launch;
}
