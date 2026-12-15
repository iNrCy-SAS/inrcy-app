export type SiteDomainLaunchStatus = "needs_verification" | "needs_registration" | "needs_configuration" | "waiting_dns" | "waiting_tls" | "preparing" | "live" | "needs_attention";
/** Safe DTO only. Provider roots, credentials, internal proofs and journal scopes never cross the route. */
export type SiteDomainLaunch = {
  id: string; domain: string; publicUrl: string; projectHash: string | null; publicationId: string | null; status: SiteDomainLaunchStatus; updatedAt: string;
  ownership: "unverified" | "verified"; live: boolean;
  mode?: "existing" | "choose" | "ai"; canCancel?: boolean;
  verification: { type: "TXT"; name: string; value: string } | null;
  instructions: { type: "A" | "AAAA" | "TXT"; name: string; value: string }[];
};
export type SiteDomainLaunchErrorCode = "SITE_DOMAIN_INVALID_REQUEST" | "SITE_DOMAIN_CONFLICT" | "SITE_DOMAIN_NOT_PREPARED"
  | "SITE_DOMAIN_UNAVAILABLE" | "SITE_DOMAIN_OWNERSHIP_REQUIRED" | "SITE_DOMAIN_ROUTING_CONFLICT"
  | "SITE_DOMAIN_CONFIGURATION_REQUIRED" | "SITE_DOMAIN_RECONCILIATION_REQUIRED";
export class SiteDomainLaunchError extends Error {
  constructor(readonly code: SiteDomainLaunchErrorCode, readonly status = 409) { super(code); }
}
