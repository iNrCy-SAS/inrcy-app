import type { SiteContentList, SiteWordPressDocument, SiteWordPressSeoAudit } from "@/lib/sites/workspaceContracts";
import type { SiteWordPressState } from "@/lib/sites/contracts";
import { requestSiteJson, SiteConnectionRequestError } from "./siteConnectionClient";
import { clearWordPressSeoScores } from "./wordPressSeoScores";
import { siteReadDeadline } from "./siteReadDeadline";
import { clearWordPressListSummaries, rememberWordPressListSummary, retainedWordPressListSummary } from "./wordPressListSummaries";

// Bodies, audits, previews and connection proofs stay in this tab's memory.
// A bounded whitelist of list metadata can survive reload; server checks still
// precede every write and the retained list is always revalidated.
const lifetimeMs = 45_000;
const retentionMs = 30 * 60_000;
const lists = new Map<string, { expires: number; freshUntil: number; list: SiteContentList }>();
const documents = new Map<string, { expires: number; document: SiteWordPressDocument }>();
const connections = new Map<string, { expires: number; state: SiteWordPressState }>();
const audits = new Map<string, { expires: number; audit: SiteWordPressSeoAudit }>();
let scope: string | null = null;
let generation = 0;

/** Async warmup may only commit into the generation it started reading. */
export function wordPressReadsGeneration() { return generation; }

export function wordPressReadScope(viewerId: string | undefined, accountId: string) {
  const key = viewerId ? JSON.stringify([viewerId, accountId]) : null;
  if (scope !== key) { clearWordPressReads({ preserveSeoSummaries: scope === null && key !== null, preserveListSummaries: scope === null && key !== null }); scope = key; }
  return key;
}

export function recentWordPressState(key: string | null) {
  const entry = key && connections.get(key);
  return entry && entry.expires > Date.now() ? entry.state : null;
}
export function rememberWordPressState(key: string | null, state: SiteWordPressState) {
  if (key && key === scope && state.persistence.ready && state.connection?.status === "connected") {
    connections.set(key, { expires: Date.now() + retentionMs, state });
  }
}

export function recentWordPressDocument(key: string | null) {
  const entry = key && documents.get(key);
  if (entry && entry.expires > Date.now()) return entry.document;
  if (key) documents.delete(key);
  return null;
}
export function rememberWordPressDocument(key: string | null, document: SiteWordPressDocument) {
  if (!key) return;
  documents.delete(key);
  if (documents.size >= 12) documents.delete(documents.keys().next().value!);
  documents.set(key, { expires: Date.now() + retentionMs, document });
}

export function recentWordPressList(key: string) {
  const entry = lists.get(key);
  if (entry && entry.expires > Date.now()) return entry.list;
  lists.delete(key);
  return null;
}

export function rememberWordPressList(key: string, list: SiteContentList) {
  lists.delete(key);
  if (lists.size >= 8) lists.delete(lists.keys().next().value!);
  lists.set(key, { expires: Date.now() + retentionMs, freshUntil: Date.now() + lifetimeMs, list });
  rememberWordPressListSummary(key, list, scope);
}

/** Storage is consulted only after hydration, never from an initial render. */
export function hydrateWordPressList(key: string) {
  if (recentWordPressList(key)) return;
  const retained = retainedWordPressListSummary(key, scope);
  if (retained) lists.set(key, { ...retained, freshUntil: 0 });
}

export function freshWordPressList(key: string) {
  return (lists.get(key)?.freshUntil ?? 0) > Date.now();
}

export function recentWordPressAudit(documentKey:string|null,revision:string) {
  if(!documentKey)return null;
  const key=JSON.stringify([documentKey,revision]),entry=audits.get(key);
  if(entry && entry.expires>Date.now())return entry.audit;
  audits.delete(key);return null;
}
export function rememberWordPressAudit(documentKey:string|null,document:SiteWordPressDocument,audit:SiteWordPressSeoAudit) {
  if(!documentKey || audit.contentRevision!==document.revision)return;
  const key=JSON.stringify([documentKey,document.revision]);audits.delete(key);
  if(audits.size>=12)audits.delete(audits.keys().next().value!);
  audits.set(key,{expires:Date.now()+retentionMs,audit});
}

export type WordPressTheme = {
  html: string; revision: string; scriptsDisabled: boolean;
  elements: { id: string; text: string; elementorKey?: string; sourceStart?: number; field?: "title" | "content" }[];
};

// Include the revision, connection/version path, account and current identity.
// A short TTL also catches theme changes made directly in WordPress.
const themes = new Map<string, { expires: number; freshUntil: number; theme: WordPressTheme }>();
function themeKey(page: SiteWordPressDocument, path: string, accountId: string) {
  return JSON.stringify([scope,generation,accountId,path,page.kind,page.id,page.revision]);
}
export function recentWordPressTheme(page: SiteWordPressDocument, path: string, accountId: string) {
  const key = themeKey(page,path,accountId), entry = themes.get(key);
  if (entry && entry.expires > Date.now()) return entry.theme;
  themes.delete(key);
  return null;
}

export function clearWordPressReads({ preserveSeoSummaries = false, preserveListSummaries = false } = {}) {
  generation++;
  lists.clear();
  documents.clear();
  connections.clear();
  audits.clear();
  themes.clear();
  clearWordPressSeoScores({ persistent: !preserveSeoSummaries });
  if (!preserveListSummaries) clearWordPressListSummaries();
}

export async function requestWordPressJson<T>(path: string, accountId: string, signal: AbortSignal, method = "GET", body?: unknown, prefetch = false) {
  // Invalidate before sending, including when a write's response is lost.
  if (method !== "GET") clearWordPressReads();
  const deadline = method === "GET" ? siteReadDeadline(signal,25_000) : null;
  try {
    return await requestSiteJson<T>(path, accountId, deadline?.signal ?? signal, method, body, prefetch ? {Purpose:"prefetch"} : undefined);
  } catch (error) {
    if (!signal.aborted && deadline?.didTimeout()) throw new SiteConnectionRequestError("SITE_TIMEOUT");
    if (!signal.aborted && error instanceof SiteConnectionRequestError && ["SITE_AUTH_REQUIRED","SITE_AUTH_FAILED","SITE_INVALID_CREDENTIALS","SITE_PERMISSION_DENIED","SITE_ACCESS_DENIED","SITE_ACCOUNT_CHANGED","SITE_CONNECTION_CHANGED","SITE_NOT_CONNECTED","SITE_CONTENT_CHANGED","SITE_INVALID_RESPONSE"].includes(error.code)) clearWordPressReads();
    throw error;
  } finally { deadline?.dispose(); }
}

export async function readWordPressTheme(page: SiteWordPressDocument, path: string, accountId: string, signal: AbortSignal, prefetch = false) {
  const key = themeKey(page,path,accountId), cached = recentWordPressTheme(page,path,accountId);
  if (cached && (themes.get(key)?.freshUntil ?? 0)>Date.now()) return cached;
  const { preview } = await requestWordPressJson<{ preview: WordPressTheme }>(path, accountId, signal,"GET",undefined,prefetch);
  if (preview?.scriptsDisabled !== true || preview.revision !== page.revision
    || !Array.isArray(preview.elements) || !preview.html?.includes('http-equiv="Content-Security-Policy"')
    || !preview.html.includes("script-src 'nonce-__INRCY_INTERNAL_NONCE__'")) {
    clearWordPressReads();
    throw new SiteConnectionRequestError("SITE_INVALID_RESPONSE");
  }
  if (!signal.aborted && key === themeKey(page,path,accountId)) {
    if (themes.size >= 12) themes.delete(themes.keys().next().value!);
    themes.set(key, { expires: Date.now() + retentionMs, freshUntil: Date.now() + lifetimeMs, theme: preview });
  }
  return preview;
}
