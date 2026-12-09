import type { SiteWordPressConnection } from "@/lib/sites/contracts";

export type WordPressPoolQualification = "pending" | "ready" | "blocked";
export type WordPressPoolAssignmentStatus = "reserved" | "assigned" | "released";
/** Internal attestations, supplied only by the controlled reset/qualification process. */
export type WordPressPoolQualificationProof = {
  version: 1;
  proofId: string;
  backupVerified: true;
  installationScopeVerified: true;
  blankWordPressVerified: true;
  exclusiveCredentialsVerified: true;
  technicalUrlVerified: true;
};
/** Public DTO. No pool ID, filesystem/SQL locator, credential, lease or fencing token. */
export type WordPressPoolAssignment = {
  id: string;
  status: WordPressPoolAssignmentStatus | "needs_attention";
  technicalUrl: string;
  connection: SiteWordPressConnection | null;
  publicationAllowed: boolean;
  domainConnectionAllowed: false;
};
export type WordPressPoolErrorCode =
  | "SITE_POOL_INVALID_REQUEST" | "SITE_POOL_UNAVAILABLE" | "SITE_POOL_CONFLICT"
  | "SITE_POOL_RESERVATION_EXPIRED" | "SITE_POOL_NOT_READY" | "SITE_POOL_STORAGE_UNAVAILABLE"
  | "SITE_POOL_CREDENTIALS_UNAVAILABLE" | "SITE_POOL_RECONCILIATION_REQUIRED";
export class WordPressPoolError extends Error {
  constructor(readonly code: WordPressPoolErrorCode, readonly status = 409) { super(code); }
}
