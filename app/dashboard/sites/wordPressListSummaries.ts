import type { SiteContentList } from "@/lib/sites/workspaceContracts";

// Keep in-memory documents, rendered previews and retained summaries in sync.
const invalidatingErrors = new Set([
  "SITE_AUTH_REQUIRED","SITE_AUTH_FAILED","SITE_INVALID_CREDENTIALS","SITE_APP_PASSWORD_REQUIRED",
  "SITE_PERMISSION_DENIED","SITE_ACCESS_DENIED","SITE_ACCOUNT_CHANGED","SITE_CONNECTION_CHANGED",
  "SITE_NOT_CONNECTED","SITE_WORKSPACE_PATH_CONFLICT","SITE_CONTENT_UNAVAILABLE","SITE_INVALID_RESPONSE","SITE_CONTENT_CHANGED",
]);
export function invalidatesWordPressRead(code:string) { return invalidatingErrors.has(code); }

const storageKey = "inrcy.wordpress-list-summaries.v1";
const retentionMs = 7 * 24 * 60 * 60_000;
type Entry = { key: string; savedAt: number; list: SiteContentList };
type Identity = { viewer: string; account: string; site: string; connection: string; version: number; kind: "pages" | "posts" };
const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const shortText = (value: unknown, length: number): value is string => typeof value === "string" && value.length <= length;

function identity(key: string, scope: string | null): Identity | null {
  try {
    const parts = JSON.parse(key);
    if (!Array.isArray(parts) || parts.length !== 4 || !parts.every(value => shortText(value, 2048))
      || !parts[0] || parts[0].length > 128 || !parts[1] || parts[1].length > 128
      || scope !== JSON.stringify(parts.slice(0, 2))) return null;
    const site = new URL(parts[2]), request = new URL(parts[3], "https://app.invalid");
    if (site.protocol !== "https:" || site.username || site.password || site.search || site.hash
      || request.origin !== "https://app.invalid" || request.pathname !== "/api/sites/wordpress/content" || request.hash) return null;
    const query = request.searchParams, names = [...query.keys()];
    if (names.length !== 5 || new Set(names).size !== 5 || names.some(name => !["connectionId", "connectionVersion", "kind", "page", "perPage"].includes(name))) return null;
    const kind = query.get("kind"), connection = query.get("connectionId"), version = Number(query.get("connectionVersion"));
    // Reopening starts on the first unfiltered page. Do not retain searches.
    if ((kind !== "pages" && kind !== "posts") || !connection || connection.length > 128 || !Number.isSafeInteger(version) || version < 1
      || query.get("page") !== "1" || query.get("perPage") !== "10") return null;
    return { viewer: parts[0], account: parts[1], site: parts[2], connection, version, kind };
  } catch { return null; }
}

function summary(value: unknown, owner: Identity, stored = false): SiteContentList | null {
  const list = record(value);
  if (list.ok !== true || list.accountId !== owner.account || list.kind !== owner.kind || list.page !== 1 || list.perPage !== 10
    || !Array.isArray(list.items) || list.items.length > 10) return null;
  const items: SiteContentList["items"] = [];
  for (const raw of list.items) {
    const item = record(raw);
    if (!Number.isSafeInteger(item.id) || Number(item.id) < 1 || items.some(other => other.id === item.id)
      || !shortText(item.title, 500) || !shortText(item.slug, 200) || !["publish", "draft", "pending", "private", "future"].includes(String(item.status))
      || !(item.modifiedAt == null || shortText(item.modifiedAt, 40) && Number.isFinite(Date.parse(item.modifiedAt)))) return null;
    if (stored && item.url != null) return null;
    // Whitelist only the list fields. No body, excerpt, audit or credentials.
    // The list opens documents by ID. Its live URL can contain a preview nonce.
    items.push({ id: Number(item.id), title: item.title, slug: item.slug, status: String(item.status), url: null,
      modifiedAt: item.modifiedAt == null ? null : item.modifiedAt as string });
  }
  const count = (value: unknown) => value == null ? null : Number.isSafeInteger(value) && Number(value) >= 0 ? Number(value) : undefined;
  const total = count(list.total), totalPages = count(list.totalPages), nextPage = count(list.nextPage);
  if (total === undefined || totalPages === undefined || nextPage === undefined || nextPage !== null && (nextPage !== 2 || totalPages !== null && nextPage > totalPages)) return null;
  return { ok: true, accountId: owner.account, kind: owner.kind, items, page: 1, perPage: 10, total, totalPages, nextPage };
}

function storage(): Storage | null { try { return typeof window === "undefined" ? null : window.localStorage; } catch { return null; } }
function sameConnection(left: Identity, right: Identity) {
  return left.viewer === right.viewer && left.account === right.account && left.site === right.site
    && left.connection === right.connection && left.version === right.version;
}

function entries(key: string, scope: string | null): Entry[] {
  const owner = identity(key, scope), disk = storage();
  if (!owner || !disk) return [];
  try {
    const raw = disk.getItem(storageKey);
    if (!raw) return [];
    if (raw.length > 64_000) throw Error();
    const saved = record(JSON.parse(raw));
    if (saved.version !== 1 || !Array.isArray(saved.entries) || saved.entries.length > 2) throw Error();
    const result: Entry[] = [];
    for (const value of saved.entries) {
      const entry = record(value), other = typeof entry.key === "string" ? identity(entry.key, scope) : null;
      if (!other || !sameConnection(owner, other) || typeof entry.savedAt !== "number" || !Number.isFinite(entry.savedAt)
        || entry.savedAt > Date.now() || Date.now() - entry.savedAt > retentionMs || result.some(saved => saved.key === entry.key)) continue;
      const list = summary(entry.list, other, true);
      if (list) result.push({ key: entry.key as string, savedAt: entry.savedAt, list });
    }
    if (result.length !== saved.entries.length) write(result);
    return result;
  } catch { clearWordPressListSummaries(); return []; }
}

function write(entries: Entry[]) {
  try {
    if (entries.length) storage()?.setItem(storageKey, JSON.stringify({ version: 1, entries }));
    else storage()?.removeItem(storageKey);
  } catch { /* Optional metadata retention must not block current reads. */ }
}

/** Called from a client effect, after the current connection has been verified. */
export function retainedWordPressListSummary(key: string, scope: string | null): { list: SiteContentList; expires: number } | null {
  const entry = entries(key, scope).find(entry => entry.key === key);
  return entry ? { list: entry.list, expires: entry.savedAt + retentionMs } : null;
}

export function rememberWordPressListSummary(key: string, value: SiteContentList, scope: string | null) {
  const owner = identity(key, scope), list = owner && summary(value, owner);
  if (!owner || !list) return;
  const previous = entries(key, scope).filter(entry => entry.key !== key && identity(entry.key, scope)?.kind !== owner.kind);
  write([...previous, { key, savedAt: Date.now(), list }].slice(-2));
}

export function clearWordPressListSummaries() { try { storage()?.removeItem(storageKey); } catch { /* Storage can be disabled. */ } }
