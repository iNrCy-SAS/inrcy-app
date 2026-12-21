import { staticSiteHash, staticSiteUuid } from "@/lib/sites/siteStaticContracts";
import { requestSiteJson, SiteConnectionRequestError } from "./siteConnectionClient";
import { domainSelectionStorageKey } from "./domainSelectionClient";
import { creationDraftKey } from "./siteCreationDraft";
import { generatedSiteStorageKey } from "./siteGeneratedProject";
import { siteImagePendingKey } from "./siteImagesClient";
import { legacyQuickDraftKey, quickDraftKey } from "./siteQuickCreateDraft";

const endpoint = "/api/sites/delete";
const operation = (value: unknown) => staticSiteUuid(value) && value === value.toLowerCase() && value !== "00000000-0000-0000-0000-000000000000";
export type DeletionRequest = { projectId: string; version: string; operationId: string; confirm: true };
type Check = {
  accountId: string; projectId: string | null; version: string | null; operationId: string | null;
  allowed: boolean; reason: string | null; published: boolean; siteUrl: string | null; nextEligibleAt: string | null;
};
export type DeletionPlan = Pick<Check, "published" | "siteUrl" | "nextEligibleAt"> & { request: DeletionRequest; receiptOnly: boolean };

// A closed tab cannot confirm a deletion. Retain only request identifiers
// through reloads in this tab, and always require a fresh check and consent.
export function readDeletionAttempt(key: string, projectId: string): DeletionRequest | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) || "null");
    if (saved?.projectId === projectId && staticSiteHash(saved.version) && operation(saved.operationId)) {
      return { projectId, version: saved.version, operationId: saved.operationId, confirm: true };
    }
  } catch { /* Session storage may be disabled. */ }
  return null;
}

export function rememberDeletionAttempt(key: string, request: DeletionRequest | null) {
  try {
    if (request) sessionStorage.setItem(key, JSON.stringify({ projectId: request.projectId, version: request.version, operationId: request.operationId }));
    else sessionStorage.removeItem(key);
  } catch { /* The active dialog also holds its own retry key in memory. */ }
}

export function deletionErrorKey(code: string): string {
  switch (code) {
    case "SITE_DELETE_BUSY": case "busy": return "siteDeleteBusy";
    case "SITE_DELETE_DOMAIN": case "SITE_DELETE_BILLING": case "domain": case "billing": return "siteDeleteBlocked";
    case "SITE_DELETE_CONFLICT": case "SITE_ACCOUNT_CHANGED": case "SITE_LOCAL_DRAFT_CHANGED":
    case "no_site": case "conflict": return "siteDeleteChanged";
    case "SITE_DELETE_DISABLED": case "SITE_DELETE_HOST": case "SITE_DELETE_WORDPRESS":
    case "SITE_ACCESS_DENIED": case "SITE_AUTH_REQUIRED": case "disabled": case "host": case "wordpress": return "siteDeleteUnavailable";
    default: return "siteDeleteUnconfirmed";
  }
}

export async function planDeletion(accountId: string, projectId: string, previous: DeletionRequest | null, signal: AbortSignal): Promise<DeletionPlan> {
  const data = await requestSiteJson<Check>(endpoint, accountId, signal);
  const conflict = new SiteConnectionRequestError("SITE_DELETE_CONFLICT");
  if (data.accountId !== accountId || !projectId) throw conflict;
  if (data.allowed === false) {
    // When the server completed the deletion but the response was lost,
    // a replay of the exact request can retrieve the original receipt.
    if (data.reason === "no_site" && data.projectId === null && previous?.projectId === projectId) {
      return { request: previous, receiptOnly: true, published: false, siteUrl: null, nextEligibleAt: null };
    }
    throw new SiteConnectionRequestError(data.reason || "SITE_DELETE_DISABLED");
  }
  if (data.allowed !== true || data.reason !== null || data.projectId !== projectId || typeof data.published !== "boolean"
    || !staticSiteHash(data.version) || data.operationId !== null && !operation(data.operationId)
    || data.published !== (typeof data.siteUrl === "string")
    || data.nextEligibleAt !== null && (typeof data.nextEligibleAt !== "string" || !Number.isFinite(Date.parse(data.nextEligibleAt)))) throw conflict;
  if (data.siteUrl !== null) {
    const url = new URL(data.siteUrl);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) throw conflict;
  }
  const retry = previous?.version === data.version && previous.projectId === projectId ? previous.operationId : null;
  const request = { projectId, version: data.version, operationId: data.operationId || retry || crypto.randomUUID(), confirm: true as const };
  return { request, receiptOnly: false, published: data.published, siteUrl: data.siteUrl, nextEligibleAt: data.nextEligibleAt };
}

export async function deleteSite(accountId: string, request: DeletionRequest, signal: AbortSignal) {
  const receipt = await requestSiteJson<{accountId: string; projectId: string; operationId: string; deleted: boolean}>(endpoint, accountId, signal, "POST", request);
  if (receipt.accountId !== accountId || receipt.deleted !== true || receipt.projectId !== request.projectId
    || receipt.operationId !== request.operationId) throw new SiteConnectionRequestError("SITE_DELETE_UNCONFIRMED");
}

// Capture exact values before sending. A second tab may have started a new site
// while the host was being cleaned up. Never clear another actor or project.
export function captureSiteDrafts(storageKey: string, accountId: string, projectId: string) {
  const match = /^inrcy:site-preparation:v1:([^:]+):([^:]+)$/.exec(storageKey);
  if (!match || match[2] !== accountId || !projectId) throw new SiteConnectionRequestError("SITE_ACCOUNT_CHANGED");
  const quick = quickDraftKey(storageKey);
  const values = new Map<string, string>();
  for (const key of [quick, quick + ":native", legacyQuickDraftKey(storageKey), generatedSiteStorageKey(storageKey),
    creationDraftKey(storageKey), domainSelectionStorageKey(storageKey), siteImagePendingKey(accountId, projectId)]) {
    if (!key) continue;
    const raw = localStorage.getItem(key);
    if (!raw) continue;
    try {
      const row = JSON.parse(raw);
      const owners = [row.accountId, row.result?.accountId, row.generationJournal?.accountId];
      const projects = [row.projectId, row.project?.id, row.result?.project?.id, row.generationJournal?.projectId];
      if (owners.some(id => id && id !== accountId) || projects.some(id => id && id !== projectId)) continue;
      values.set(key, raw);
    } catch { /* Leave unrecognised data untouched. */ }
  }
  return () => {
    for (const [key, raw] of values) {
      if (localStorage.getItem(key) === raw) localStorage.removeItem(key);
    }
  };
}
