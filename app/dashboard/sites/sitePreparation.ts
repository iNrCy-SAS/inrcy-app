export const SITE_PATHS = ["connect", "create"] as const;
export type SitePath = (typeof SITE_PATHS)[number];

export function isSitePath(value: unknown): value is SitePath {
  return typeof value === "string" && SITE_PATHS.includes(value as SitePath);
}

export function sitePreparationStorageKey(actorUserId: string, activeAccountId: string): string | null {
  if (!actorUserId || !activeAccountId) return null;
  return `inrcy:site-preparation:v1:${actorUserId}:${activeAccountId}`;
}
