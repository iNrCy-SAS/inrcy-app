import type { SiteContentList, SiteContentSeoScores, SiteWordPressDocument, SiteWordPressSeoAudit, SiteWorkspaceTarget } from "@/lib/sites/workspaceContracts";
import { requestSiteJson } from "./siteConnectionClient";
import { checkedWordPressSeoQuality, type WordPressSeoQuality } from "./wordPressSeoQuality";

export type WordPressSeoScore = {
  score: number | null;
  state: "ready" | "unavailable" | "unanalysed";
  revision?: string;
  quality?: WordPressSeoQuality;
};

// In-memory summaries only. The caller's scope binds viewer, account, connection ID,
// version and site URL. WordPress may update the public head without changing a post.
const cache = new Map<string, { expires: number; value: WordPressSeoScore }>();
let generation = 0;
const unavailable: WordPressSeoScore = { score: null, state: "unavailable" };
const unanalysed: WordPressSeoScore = { score: null, state: "unanalysed" };
type Summary = Pick<SiteWordPressDocument, "id" | "status" | "modifiedAt">;

function cacheKey(scope: string | null, kind: SiteContentList["kind"], item: Summary) {
  return scope && item.modifiedAt ? JSON.stringify([scope, kind, item.id, item.status, item.modifiedAt]) : null;
}

function remember(key: string | null, value: WordPressSeoScore) {
  if (!key || value.state !== "ready") return;
  cache.delete(key);
  if (cache.size >= 80) cache.delete(cache.keys().next().value!);
  cache.set(key, { value, expires: Date.now() + 45_000 });
}

function checkedScore(score: number | null, revision: string, value?: unknown): WordPressSeoScore {
  if (typeof revision !== "string" || !/^[a-f0-9]{64}$/u.test(revision)) return unavailable;
  const quality = value === undefined ? undefined : checkedWordPressSeoQuality(value);
  if (quality === null || quality && quality.score !== score) return unavailable;
  if (score === null && !quality) return unanalysed;
  if (score !== null && (!Number.isInteger(score) || score < 0 || score > 100)) return unavailable;
  return { score, revision, state: "ready", ...(quality ? { quality } : {}) };
}

export function clearWordPressSeoScores() {
  generation++;
  cache.clear();
}

export function rememberWordPressSeoScore(scope: string | null, doc: SiteWordPressDocument, audit: SiteWordPressSeoAudit) {
  if (doc.revision !== audit.contentRevision) return;
  remember(cacheKey(scope, doc.kind, doc), checkedScore(audit.score, audit.contentRevision, audit.quality));
}

export function recentWordPressSeoScores(scope: string | null, list: SiteContentList) {
  const scores = new Map<number, WordPressSeoScore>();
  for (const item of list.items) {
    const key = cacheKey(scope, list.kind, item);
    const cached = key ? cache.get(key) : undefined;
    if (cached && cached.expires > Date.now()) scores.set(item.id, cached.value);
    else if (key) cache.delete(key);
  }
  return scores;
}

export async function readWordPressSeoScores(scope: string | null, context: SiteWorkspaceTarget, list: SiteContentList, signal: AbortSignal) {
  const scores = recentWordPressSeoScores(scope, list);
  const items = list.items.filter(item => !scores.has(item.id));
  if (!items.length || signal.aborted) return scores;
  const started = generation;
  const query = new URLSearchParams({
    connectionId: context.connectionId, connectionVersion: String(context.connectionVersion),
    ids: items.map(item => item.id).join(","),
  });
  const result = await requestSiteJson<SiteContentSeoScores>(
    "/api/sites/wordpress/content/" + list.kind + "/seo-scores?" + query,
    list.accountId, signal,
  ).catch(() => null);
  if (signal.aborted || generation !== started) return recentWordPressSeoScores(scope, list);
  const valid = result && result.accountId === list.accountId && result.kind === list.kind &&
    result.connectionId === context.connectionId && result.connectionVersion === context.connectionVersion &&
    Array.isArray(result.scores);
  for (const item of items) {
    const row = valid && result.scores.find(entry => entry?.id === item.id);
    // A changed post is not the version currently displayed. Wait for a fresh list.
    const value = !row ? unavailable : row.modifiedAt !== item.modifiedAt || row.status !== item.status
      ? unanalysed : checkedScore(row.score, row.revision, row.quality);
    scores.set(item.id, value);
    remember(cacheKey(scope, list.kind, item), value);
  }
  return scores;
}
