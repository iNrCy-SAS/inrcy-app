import {
  readAccountCacheValue,
  removeAccountCacheValue,
  writeAccountCacheValue,
} from "@/lib/browserAccountCache";

export type BrowserModuleSnapshot<T> = {
  cachedAt: number;
  data: T;
};

const SNAPSHOT_PREFIX = "inrcy_module_snapshot_v1";

function cacheKey(key: string) {
  return `${SNAPSHOT_PREFIX}:${key}`;
}

// These snapshots can be restored days later, before their network refresh.
// Never persist or replay a temporary Storage URL, even nested in HTML or raw
// publication data. Authenticated application URLs and public assets are safe to reuse.
function containsTemporaryMedia(key: string, serialized: string) {
  return (key === MODULE_SNAPSHOT_KEYS.inrSendDefault || key === MODULE_SNAPSHOT_KEYS.mediaLibraryDefault)
    && /\/storage\/v1\/(?:object|render\/image)\/sign\//i.test(serialized);
}

export function readModuleSnapshot<T>(key: string): BrowserModuleSnapshot<T> | null {
  try {
    const raw = readAccountCacheValue(cacheKey(key));
    if (!raw) return null;
    if (containsTemporaryMedia(key, raw)) {
      invalidateModuleSnapshot(key);
      return null;
    }
    const parsed = JSON.parse(raw) as BrowserModuleSnapshot<T>;
    if (!parsed || typeof parsed !== "object") return null;
    if (!Number.isFinite(Number(parsed.cachedAt))) return null;
    if (!("data" in parsed)) return null;
    return { cachedAt: Number(parsed.cachedAt), data: parsed.data };
  } catch {
    return null;
  }
}

export function readFreshModuleSnapshot<T>(key: string, maxAgeMs: number): BrowserModuleSnapshot<T> | null {
  const snapshot = readModuleSnapshot<T>(key);
  if (!snapshot) return null;
  if (Date.now() - snapshot.cachedAt > Math.max(0, maxAgeMs)) return null;
  return snapshot;
}

export function writeModuleSnapshot<T>(key: string, data: T) {
  try {
    const payload: BrowserModuleSnapshot<T> = { cachedAt: Date.now(), data };
    const serialized = JSON.stringify(payload);
    if (containsTemporaryMedia(key, serialized)) {
      invalidateModuleSnapshot(key);
      return;
    }
    writeAccountCacheValue(cacheKey(key), serialized);
  } catch {
    // Le cache est un confort UX. Une indisponibilité du stockage navigateur
    // ne doit jamais bloquer l'outil ni son actualisation réseau.
  }
}

export function invalidateModuleSnapshot(key: string) {
  removeAccountCacheValue(cacheKey(key));
}

export const MODULE_SNAPSHOT_KEYS = {
  crmDefault: "crm:default",
  inrSendDefault: "inrsend:publications:sent:default",
  agendaMonth: (year: number, monthIndex: number) => `agenda:${year}-${String(monthIndex + 1).padStart(2, "0")}`,
  agendaContacts: "agenda:contacts",
  agendaSettings: "agenda:settings",
  propulserMetrics: "propulser:metrics",
  fideliserMetrics: "fideliser:metrics",
  eReputationGoogle: "e-reputation:google",
  facturesList: "documents:factures:list",
  devisList: "documents:devis:list",
  mediaLibraryDefault: "media-library:default",
} as const;
