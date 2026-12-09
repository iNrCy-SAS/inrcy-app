export type SitePublicationReceipt = {
  version: number;
  projectHash: string;
  pages: { key: string; id: number; slug: string; url: string; owned: true }[];
  lastOperation: { id: string; status: "applied"; projectHash: string } | null;
  noindex: boolean;
};
/** Issued only by the server from the current account's completed domain journal. */
export type SitePublicationLiveBinding = { operationId: string; assignmentId: string; publicUrl: string; projectHash: string };
export type SitePublication = {
  id: string;
  idempotencyKey: string;
  status: "pending" | "applied" | "needs_attention";
  projectHash: string;
  expectedVersion: number;
  technicalUrl: string;
  receipt: SitePublicationReceipt | null;
  liveBinding?: SitePublicationLiveBinding | null;
};
export type SitePublishErrorCode = "SITE_PUBLISH_INVALID_REQUEST" | "SITE_PUBLISH_CONFLICT" | "SITE_PUBLISH_NOT_PREPARED"
  | "SITE_PUBLISH_UNAVAILABLE" | "SITE_PUBLISH_RECONCILIATION_REQUIRED";
export class SitePublishError extends Error {
  constructor(readonly code: SitePublishErrorCode, readonly status = 409) { super(code); }
}
