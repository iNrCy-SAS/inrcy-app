import type { OvhInfrastructureInventory } from "./ovhInfrastructure";

/** Browser-safe contract: credentials never belong in responses or persisted UI state. */
export type SiteErrorCode =
  | "SITE_PAGE_OPTION_REQUIRED" | "SITE_PAGE_BILLING_UNAVAILABLE" | "SITE_PAGE_QUOTE_CHANGED"
  | "SITE_BASE_ALREADY_EXISTS" | "SITE_WORKSPACE_PATH_CONFLICT" | "SITE_GENERATION_WINDOW_ACTIVE" | "SITE_GENERATION_CREDITS_INSUFFICIENT" | "SITE_AI_EDITS_EXHAUSTED" | "SITE_REBUILD_MODE_REQUIRED"
  | "SITE_AUTH_REQUIRED" | "SITE_ACCESS_DENIED" | "SITE_PREMIUM_REQUIRED" | "SITE_PRESTIGE_REQUIRED" | "SITE_ACCOUNT_CHANGED"
  | "SITE_INVALID_REQUEST" | "SITE_SERVICES_DETAILS_REQUIRED" | "SITE_ORIGIN_REJECTED" | "SITE_BODY_TOO_LARGE" | "SITE_CONFLICT"
  | "SITE_NOT_CONNECTED" | "SITE_STORAGE_UNAVAILABLE" | "SITE_ENCRYPTION_UNAVAILABLE"
  | "SITE_INVALID_URL" | "SITE_INVALID_CREDENTIALS" | "SITE_AUTH_FAILED" | "SITE_APP_PASSWORD_REQUIRED"
  | "SITE_PERMISSION_DENIED" | "SITE_REST_UNAVAILABLE" | "SITE_NETWORK_UNAVAILABLE" | "SITE_TIMEOUT"
  | "SITE_UNSAFE_URL" | "SITE_TLS_FAILED" | "SITE_REDIRECT_REQUIRED" | "SITE_INVALID_RESPONSE"
  | "SITE_OVH_INVALID_CONFIGURATION" | "SITE_OVH_AUTH_FAILED" | "SITE_OVH_UNAVAILABLE" | "SITE_UNAVAILABLE"
  | "SITE_CONNECTION_CHANGED" | "SITE_CONTENT_CHANGED" | "SITE_CONTENT_UNAVAILABLE" | "SITE_CONTENT_UNSUPPORTED" | "SITE_CONTENT_TOO_LARGE"
  | "SITE_EDITOR_UNSUPPORTED" | "SITE_INVALID_PATCH" | "SITE_CHANGE_NOT_FOUND" | "SITE_CHANGE_STATE_CONFLICT"
  | "SITE_WORDPRESS_REQUEST_UNCLEAR" | "SITE_WORDPRESS_REQUEST_UNSUPPORTED"
  | "SITE_PUBLISHED_CONFIRMATION_REQUIRED" | "SITE_RECONCILIATION_REQUIRED" | "SITE_AI_UNAVAILABLE"
  | "SITE_AI_PIPELINE_RECOVERY_REQUIRED" | "SITE_REFINEMENT_MODE_REQUIRED" | "SITE_CREATION_BUDGET_EXCEEDED"
  | "SITE_IMPORT_REFINEMENT_UNAVAILABLE" | "SITE_AI_INVALID_RESPONSE" | "SITE_AI_QUOTA_EXCEEDED" | "SITE_NOTHING_TO_APPLY";
export type SiteErrorResponse = { ok: false; code: SiteErrorCode; error: string };
export type SiteWordPressConnection = {
  id: string;
  version: number;
  status: "connected" | "needs_attention";
  siteUrl: string;
  siteName: string;
  connectedAs: string;
  checkedAt: string;
  capabilities: {
    readPages: boolean | null;
    editPages: boolean | null;
    publishPages: boolean | null;
    uploadMedia: boolean | null;
    manageOptions: boolean | null;
  };
  totals: { pages: number | null; posts: number | null; media: number | null };
  lastErrorCode: SiteErrorCode | null;
};
export type SiteWordPressState = {
  ok: true;
  accountId: string;
  persistence: { ready: boolean; code: "SITE_STORAGE_UNAVAILABLE" | "SITE_ENCRYPTION_UNAVAILABLE" | null };
  connection: SiteWordPressConnection | null;
  canManageInfrastructure: boolean;
};
export type SiteWordPressMutationResult = { ok: true; connection: SiteWordPressConnection };
export type SiteInfrastructureState = {
  ok: true;
  accountId: string;
  inventory: Omit<OvhInfrastructureInventory, "configuration" | "endpoint">;
};
