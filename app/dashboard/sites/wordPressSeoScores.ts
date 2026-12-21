import type { SiteContentList, SiteContentSeoScores, SiteWordPressDocument, SiteWordPressSeoAudit, SiteWorkspaceTarget } from "@/lib/sites/workspaceContracts";
import { requestSiteJson } from "./siteConnectionClient";
import { checkedWordPressSeoQuality, type WordPressSeoQuality } from "./wordPressSeoQuality";
import { SEO_PAGE_QUALITY_VERSION } from "@/lib/sites/seoPageQuality";
import { clearWordPressListSummaries, invalidatesWordPressRead } from "./wordPressListSummaries";

export type WordPressSeoScore = {
  score: number | null;
  state: "ready" | "unavailable" | "unanalysed";
  revision?: string;
  quality?: WordPressSeoQuality;
};

// Persist only verified numerical summaries, never WordPress documents or credentials.
// Public metadata may change independently: retain the last result during a background check.
const freshMs = 45_000, retentionMs = 7 * 24 * 60 * 60_000, maximumEntries = 80;
const storageKey = "inrcy.wordpress-seo-scores.v2";
// Previous summaries did not inspect generic image descriptions or ambiguous links.
const checksRevision = 5;
const cache = new Map<string, { savedAt: number; value: WordPressSeoScore }>();
let hydrated = false;
let generation = 0;
const unavailable: WordPressSeoScore = { score: null, state: "unavailable" };
const unanalysed: WordPressSeoScore = { score: null, state: "unanalysed" };
type Summary = Pick<SiteWordPressDocument, "id" | "status" | "modifiedAt">;

function scopeParts(scope: string | null): [string, string, string, number, string] | null {
  try {
    const parts = scope && JSON.parse(scope);
    if (!Array.isArray(parts) || parts.length !== 5 || !parts.slice(0, 3).every(value => typeof value === "string" && value.length > 0 && value.length <= 128)
      || !Number.isSafeInteger(parts[3]) || parts[3] < 1 || typeof parts[4] !== "string" || parts[4].length > 2048) return null;
    const url = new URL(parts[4]);
    return url.protocol === "https:" && !url.username && !url.password && !url.search && !url.hash ? parts as [string, string, string, number, string] : null;
  } catch { return null; }
}

function cacheKey(scope: string | null, kind: SiteContentList["kind"], item: Summary) {
  return scopeParts(scope) && (kind === "pages" || kind === "posts") && Number.isSafeInteger(item.id) && item.id > 0
    && typeof item.status === "string" && item.status.length > 0 && item.status.length <= 40
    && typeof item.modifiedAt === "string" && item.modifiedAt.length <= 40 && Number.isFinite(Date.parse(item.modifiedAt))
    ? JSON.stringify([SEO_PAGE_QUALITY_VERSION, scope, kind, item.id, item.status, item.modifiedAt]) : null;
}

function storage(): Storage | null {
  try { return typeof window === "undefined" ? null : window.localStorage; } catch { return null; }
}

/** Called after hydration, before the list request resolves. Render stays storage-free. */
export function hydrateWordPressSeoScores() {
  const disk = storage();
  if (hydrated || !disk) return;
  hydrated = true;
  try {
    const raw = disk.getItem(storageKey);
    if (!raw) return;
    if (raw.length > 128_000) throw Error();
    const saved = JSON.parse(raw);
    if (saved.version !== SEO_PAGE_QUALITY_VERSION || saved.checksRevision !== checksRevision || !Array.isArray(saved.entries) || saved.entries.length > maximumEntries) throw Error();
    for (const entry of saved.entries) {
      if (typeof entry?.key !== "string" || !Number.isFinite(entry.savedAt) || entry.savedAt > Date.now() || Date.now() - entry.savedAt > retentionMs) continue;
      const key = JSON.parse(entry.key);
      if (!Array.isArray(key) || key.length !== 6 || key[0] !== SEO_PAGE_QUALITY_VERSION || entry.key !== cacheKey(key[1], key[2], { id: key[3], status: key[4], modifiedAt: key[5] })) continue;
      const value = checkedScore(entry.value?.score, entry.value?.revision, entry.value?.quality);
      if (value.state === "ready" && value.score !== null) cache.set(entry.key, { savedAt: entry.savedAt, value });
    }
  } catch {
    cache.clear();
    try { disk.removeItem(storageKey); } catch { /* Storage may be disabled. */ }
  }
}

function persist() {
  try {
    storage()?.setItem(storageKey, JSON.stringify({ version: SEO_PAGE_QUALITY_VERSION, checksRevision,
      entries: [...cache].filter(([, entry]) => Date.now() - entry.savedAt <= retentionMs)
        .map(([key, entry]) => ({ key, ...entry })) }));
  } catch { /* Private browsing and storage limits must not block analysis. */ }
}

function remember(key: string | null, value: WordPressSeoScore) {
  if (!key || value.state !== "ready" || value.score === null) return;
  cache.delete(key);
  if (cache.size >= maximumEntries) cache.delete(cache.keys().next().value!);
  cache.set(key, { value, savedAt: Date.now() });
}

function checkedScore(score: number | null, revision: string, value?: unknown): WordPressSeoScore {
  if (typeof revision !== "string" || !/^[a-f0-9]{64}$/u.test(revision)) return unavailable;
  const verified = checkedWordPressSeoQuality(value);
  if (!verified || verified.version !== SEO_PAGE_QUALITY_VERSION || verified.score !== score) return unavailable;
  const quality: WordPressSeoQuality = { version: verified.version, level: verified.level, score: verified.score,
    technicalScore: verified.technicalScore, contentScore: verified.contentScore, blockers: verified.blockers, known: verified.known, total: verified.total };
  if (score !== null && (!Number.isInteger(score) || score < 0 || score > 100)) return unavailable;
  return { score, revision, state: "ready", ...(quality ? { quality } : {}) };
}

export function clearWordPressSeoScores({ persistent = true } = {}) {
  generation++;
  cache.clear();
  hydrated = false;
  if (persistent) try { storage()?.removeItem(storageKey); } catch { /* No storage access is required. */ }
}

export function rememberWordPressSeoScore(scope: string | null, doc: SiteWordPressDocument, audit: Pick<SiteWordPressSeoAudit, "contentRevision" | "score" | "quality">) {
  if (doc.revision !== audit.contentRevision) return;
  hydrateWordPressSeoScores();
  remember(cacheKey(scope, doc.kind, doc), checkedScore(audit.score, audit.contentRevision, audit.quality));
  persist();
}

export function recentWordPressSeoScores(scope: string | null, list: SiteContentList) {
  const scores = new Map<number, WordPressSeoScore>();
  if (scopeParts(scope)?.[1] !== list.accountId) return scores;
  for (const item of list.items) {
    const key = cacheKey(scope, list.kind, item);
    const cached = key ? cache.get(key) : undefined;
    if (cached && Date.now() - cached.savedAt <= retentionMs) scores.set(item.id, cached.value);
    else if (key) cache.delete(key);
  }
  return scores;
}

// The same post ID can have a different live version by the time the editor opens.
export function recentWordPressEditorQuality(scope: string | null, doc: SiteWordPressDocument) {
  const key = cacheKey(scope,doc.kind,doc);
  const entry = key ? cache.get(key) : undefined;
  return entry && Date.now() - entry.savedAt <= retentionMs && entry.value.revision === doc.revision
    ? entry.value.quality : undefined;
}

export async function readWordPressSeoScores(scope: string | null, context: SiteWorkspaceTarget, list: SiteContentList, signal: AbortSignal, onInvalidated?: (code: string) => void) {
  const owner = scopeParts(scope);
  if (!owner || owner[1] !== list.accountId || owner[2] !== context.connectionId || owner[3] !== context.connectionVersion) return new Map<number, WordPressSeoScore>();
  hydrateWordPressSeoScores();
  const scores = recentWordPressSeoScores(scope, list);
  const items = list.items.filter(item => {
    const key = cacheKey(scope, list.kind, item), entry = key && cache.get(key);
    return !entry || Date.now() - entry.savedAt >= freshMs;
  });
  if (!items.length || signal.aborted) return scores;
  const started = generation;
  const query = new URLSearchParams({
    connectionId: context.connectionId, connectionVersion: String(context.connectionVersion),
    ids: items.map(item => item.id).join(","),
  });
  let failure: string | undefined;
  const result = await requestSiteJson<SiteContentSeoScores>(
    "/api/sites/wordpress/content/" + list.kind + "/seo-scores?" + query,
    list.accountId, signal,
  ).catch(error => { failure = error && typeof error.code === "string" ? error.code : undefined; return null; });
  if (signal.aborted || generation !== started) return recentWordPressSeoScores(scope, list);
  const requested = new Set(items.map(item => item.id));
  const valid = result && result.accountId === list.accountId && result.kind === list.kind &&
    result.connectionId === context.connectionId && result.connectionVersion === context.connectionVersion &&
    Array.isArray(result.scores) && (result.retryableIds === undefined || Array.isArray(result.retryableIds)
      && result.retryableIds.length <= Math.min(10, items.length) && new Set(result.retryableIds).size === result.retryableIds.length
      && result.retryableIds.every(id => Number.isSafeInteger(id) && id > 0 && requested.has(id) && !result.scores.some(row => row?.id === id)));
  const denied = failure && invalidatesWordPressRead(failure);
  if (denied || result && !valid) {
    clearWordPressSeoScores();
    clearWordPressListSummaries();
    onInvalidated?.(failure ?? "SITE_INVALID_RESPONSE");
    return new Map(list.items.map(item => [item.id, unavailable]));
  }
  const retryable = new Set(valid ? result.retryableIds ?? [] : []);
  for (const item of items) {
    // A temporary revalidation failure does not invalidate a previously verified revision.
    if (!result && scores.has(item.id)) continue;
    const key = cacheKey(scope, list.kind, item);
    const previous = scores.get(item.id), retained = key ? cache.get(key) : undefined;
    if (retryable.has(item.id) && previous?.state === "ready" && retained?.value.state === "ready"
      && retained.value.score !== null && retained.value.revision === previous.revision && Date.now() - retained.savedAt <= retentionMs) {
      // This is the already verified version, not a fresh audit. Keep its exact
      // timestamp so repeated network failures can never extend its lifetime.
      scores.set(item.id, retained.value); continue;
    }
    const row = valid && result.scores.find(entry => entry?.id === item.id);
    // A changed post is not the version currently displayed. Wait for a fresh list.
    const value = !row ? unavailable : row.modifiedAt !== item.modifiedAt || row.status !== item.status
      ? unanalysed : checkedScore(row.score, row.revision, row.quality);
    scores.set(item.id, value);
    if (key) cache.delete(key);
    remember(key, value);
  }
  persist();
  return scores;
}
