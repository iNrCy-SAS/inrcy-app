export const SITE_DESIGN_IDENTITIES = ["luxury", "dynamic", "authentic"] as const;
export type SiteDesignIdentity = typeof SITE_DESIGN_IDENTITIES[number];

export function isSiteDesignIdentity(value: unknown): value is SiteDesignIdentity {
  return SITE_DESIGN_IDENTITIES.some(identity => identity === value);
}

/** Only the explicit choice at the end of the saved visual direction opts a new site in. */
export function siteDesignIdentityFromDirection(value: unknown): SiteDesignIdentity | undefined {
  if (typeof value !== "string") return undefined;
  const lastLine = value.split(/\r?\n/u).at(-1);
  return SITE_DESIGN_IDENTITIES.find(identity => lastLine === `[iNrCy design: ${identity}]`);
}
