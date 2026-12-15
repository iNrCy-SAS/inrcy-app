import type { SiteContentList, SiteWordPressDocument } from "@/lib/sites/workspaceContracts";
import { requestSiteJson, SiteConnectionRequestError } from "./siteConnectionClient";

// Only small list summaries survive a return to the module. Never persist data
// in browser storage, or reuse a document, access check or mutation response.
const lifetimeMs = 45_000;
const lists = new Map<string, { expires: number; list: SiteContentList }>();

export function recentWordPressList(key: string) {
  const entry = lists.get(key);
  if (entry && entry.expires > Date.now()) return entry.list;
  lists.delete(key);
  return null;
}

export function rememberWordPressList(key: string, list: SiteContentList) {
  lists.delete(key);
  if (lists.size >= 8) lists.delete(lists.keys().next().value!);
  lists.set(key, { expires: Date.now() + lifetimeMs, list });
}

export type WordPressTheme = {
  html: string; revision: string; scriptsDisabled: boolean;
  elements: { id: string; text: string; elementorKey?: string; sourceStart?: number; field?: "title" | "content" }[];
};

// A design or an extension can change independently of the post revision.
// Share the sanitized public preview only within the same document instance.
let themes = new WeakMap<SiteWordPressDocument, { accountId: string; path: string; expires: number; theme: WordPressTheme }>();

export function clearWordPressReads() {
  lists.clear();
  themes = new WeakMap();
}

export async function requestWordPressJson<T>(path: string, accountId: string, signal: AbortSignal, method = "GET", body?: unknown) {
  // Invalidate before sending, including when a write's response is lost.
  if (method !== "GET") clearWordPressReads();
  try {
    return await requestSiteJson<T>(path, accountId, signal, method, body);
  } catch (error) {
    if (!signal.aborted) clearWordPressReads();
    throw error;
  }
}

export async function readWordPressTheme(page: SiteWordPressDocument, path: string, accountId: string, signal: AbortSignal) {
  const cached = themes.get(page);
  if (cached && cached.accountId === accountId && cached.path === path && cached.expires > Date.now()) return cached.theme;
  const { preview } = await requestWordPressJson<{ preview: WordPressTheme }>(path, accountId, signal);
  if (preview?.scriptsDisabled !== true || preview.revision !== page.revision
    || !Array.isArray(preview.elements) || !preview.html?.includes('http-equiv="Content-Security-Policy"')
    || !preview.html.includes("script-src 'nonce-__INRCY_INTERNAL_NONCE__'")) {
    clearWordPressReads();
    throw new SiteConnectionRequestError("SITE_INVALID_RESPONSE");
  }
  if (!signal.aborted) themes.set(page, { accountId, path, expires: Date.now() + lifetimeMs, theme: preview });
  return preview;
}
