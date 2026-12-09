export const SITE_PATHS = ["connect", "import", "create"] as const;
export type SitePath = (typeof SITE_PATHS)[number];

export type SitePreparation = {
  version: 1;
  path: SitePath | null;
  notes: string;
};

export const EMPTY_SITE_PREPARATION: SitePreparation = { version: 1, path: null, notes: "" };
export const SITE_PREPARATION_NOTES_LIMIT = 2000;

export function isSitePath(value: unknown): value is SitePath {
  return typeof value === "string" && SITE_PATHS.includes(value as SitePath);
}

/** Local drafts are untrusted and never establish a connection or grant access. */
export function parseSitePreparation(value: unknown): SitePreparation | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  if (input.version !== 1 || !isSitePath(input.path) || typeof input.notes !== "string") return null;
  return { version: 1, path: input.path, notes: input.notes.slice(0, SITE_PREPARATION_NOTES_LIMIT) };
}

export function sitePreparationStorageKey(actorUserId: string, activeAccountId: string): string | null {
  if (!actorUserId || !activeAccountId) return null;
  return `inrcy:site-preparation:v1:${actorUserId}:${activeAccountId}`;
}
