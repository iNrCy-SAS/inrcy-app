import type { SiteContentList, SiteWordPressDocument, SiteWordPressSeoAudit } from "@/lib/sites/workspaceContracts";
import type { SiteWordPressState } from "@/lib/sites/contracts";
import { requestSiteJson, SiteConnectionRequestError } from "./siteConnectionClient";
import { clearWordPressSeoScores } from "./wordPressSeoScores";
import { siteReadDeadline } from "./siteReadDeadline";
import { clearWordPressListSummaries, invalidatesWordPressRead, rememberWordPressListSummary, retainedWordPressListSummary } from "./wordPressListSummaries";
export { invalidatesWordPressRead };

// Bodies, audits, previews and connection proofs stay in this tab's memory.
// A bounded whitelist of list metadata can survive reload; server checks still
// precede every write and the retained list is always revalidated.
const lifetimeMs = 45_000;
const retentionMs = 30 * 60_000;
const lists = new Map<string, { expires: number; freshUntil: number; list: SiteContentList }>();
const documents = new Map<string, { expires: number; freshUntil: number; document: SiteWordPressDocument }>();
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
  documents.set(key, { expires: Date.now() + retentionMs, freshUntil: Date.now() + lifetimeMs, document });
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
  quality?: SiteWordPressSeoAudit["quality"];
  elements: { id: string; text: string; elementorKey?: string; sourceStart?: number; field?: "title" | "content" }[];
};

// Include the revision, connection/version path, account and current identity.
// A short TTL also catches theme changes made directly in WordPress.
const themes = new Map<string, { expires: number; freshUntil: number; theme: WordPressTheme }>();
const unavailableThemes = new WeakMap<SiteWordPressDocument, string>();
function themeKey(page: SiteWordPressDocument, path: string, accountId: string) {
  return JSON.stringify([scope,generation,accountId,path,page.kind,page.id,page.revision,page.status,page.url]);
}
export function recentWordPressTheme(page: SiteWordPressDocument, path: string, accountId: string) {
  const key = themeKey(page,path,accountId), entry = themes.get(key);
  if (entry && entry.expires > Date.now()) return entry.theme;
  themes.delete(key);
  return null;
}

// Only a complete, recently verified pair can skip a network round trip.
// The list-only warmup never primes the theme. Hits don't extend freshness.
export function freshWordPressEditor(key:string | null, page:SiteWordPressDocument, path:string, accountId:string) {
  const entry = key ? documents.get(key) : undefined;
  const theme = themes.get(themeKey(page,path,accountId));
  const now = Date.now();
  return entry?.document === page && entry.freshUntil > now && Boolean(theme && theme.freshUntil > now);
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

export async function requestWordPressJson<T>(path: string, accountId: string, signal: AbortSignal, method = "GET", body?: unknown, prefetch = false, onProgress?: (percent: number) => void) {
  // Invalidate before sending, including when a write's response is lost.
  if (method !== "GET") clearWordPressReads();
  const deadline = method === "GET" ? siteReadDeadline(signal,25_000) : null;
  try {
    return await requestSiteJson<T>(path, accountId, deadline?.signal ?? signal, method, body, prefetch ? {Purpose:"prefetch"} : undefined, onProgress);
  } catch (error) {
    if (!signal.aborted && deadline?.didTimeout()) throw new SiteConnectionRequestError("SITE_TIMEOUT");
    if (!signal.aborted && error instanceof SiteConnectionRequestError && invalidatesWordPressRead(error.code)) clearWordPressReads();
    throw error;
  } finally { deadline?.dispose(); }
}

export function rememberWordPressTheme(page: SiteWordPressDocument, path: string, accountId: string, preview: WordPressTheme | null) {
  const key = themeKey(page,path,accountId);
  if (preview === null) {
    // An explicit failure from the combined response is already a completed
    // attempt. Don't immediately repeat the same slow public request.
    themes.delete(key);
    unavailableThemes.set(page,key);
    return;
  }
  if (preview?.scriptsDisabled !== true || preview.revision !== page.revision
    || !Array.isArray(preview.elements) || typeof preview.html !== "string" || !preview.html.includes('http-equiv="Content-Security-Policy"')
    || !preview.html.includes("script-src 'nonce-__INRCY_INTERNAL_NONCE__'")) {
    clearWordPressReads();
    throw new SiteConnectionRequestError(preview?.revision !== page.revision ? "SITE_CONTENT_CHANGED" : "SITE_INVALID_RESPONSE");
  }
  unavailableThemes.delete(page);
  themes.delete(key);
  if (themes.size >= 12) themes.delete(themes.keys().next().value!);
  themes.set(key, { expires: Date.now() + retentionMs, freshUntil: Date.now() + lifetimeMs, theme: preview });
}

export function wordPressThemeUnavailable(page: SiteWordPressDocument, path: string, accountId: string) {
  return unavailableThemes.get(page) === themeKey(page,path,accountId);
}

export type WordPressPreviewQualityHandler = (page: SiteWordPressDocument, quality: SiteWordPressSeoAudit["quality"]) => void;

export async function readWordPressTheme(page: SiteWordPressDocument, path: string, accountId: string, signal: AbortSignal, prefetch = false, onPreviewQuality?: WordPressPreviewQualityHandler) {
  const key = themeKey(page,path,accountId), cached = recentWordPressTheme(page,path,accountId);
  if (cached && (themes.get(key)?.freshUntil ?? 0)>Date.now()) return cached;
  // Allow a discarded Strict Mode mount to cancel before dispatching a GET.
  await Promise.resolve();
  signal.throwIfAborted();
  if (key !== themeKey(page,path,accountId)) throw new SiteConnectionRequestError("SITE_CONTENT_CHANGED");
  const { preview } = await requestWordPressJson<{ preview: WordPressTheme }>(path, accountId, signal,"GET",undefined,prefetch);
  if (signal.aborted || key !== themeKey(page,path,accountId)) throw new SiteConnectionRequestError("SITE_CONTENT_CHANGED");
  if (!preview) throw new SiteConnectionRequestError("SITE_INVALID_RESPONSE");
  rememberWordPressTheme(page,path,accountId,preview);
  // Only a new, checked response can update the score. Mounting a cached
  // preview must never overwrite a later audit or renew a stale score.
  if (preview.quality) onPreviewQuality?.(page,preview.quality);
  return preview;
}
