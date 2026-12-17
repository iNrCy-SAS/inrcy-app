import type { SiteErrorCode } from "./contracts";
import type { WordPressContentSummary } from "./wordpress";
import type { readWordPressContent } from "./wordpressContent";
import type { auditWordPressSeo } from "./wordpressSeo";
import type { SeoPageQuality } from "./seoPageQuality";

export type SiteContentKind = "pages" | "posts";
export type SiteWordPressDocument = Awaited<ReturnType<typeof readWordPressContent>>;
export type SiteWordPressSeoAudit = Awaited<ReturnType<typeof auditWordPressSeo>>;
export type SiteWordPressPatch = { title?: string; excerpt?: string; content?: string };
export type SiteWorkspaceTarget = { connectionId: string; connectionVersion: number };
export type SiteContentList = {
  ok: true; accountId: string; kind: SiteContentKind; items: WordPressContentSummary[];
  page: number; perPage: number; total: number | null; totalPages: number | null; nextPage: number | null;
};
export type SiteContentDetail = { ok: true; accountId: string; document: SiteWordPressDocument };
export type SiteContentAudit = { ok: true; accountId: string; audit: SiteWordPressSeoAudit };
export type SiteContentSeoScores = SiteWorkspaceTarget & {
  ok: true; accountId: string; kind: SiteContentKind;
  scores: Array<{ id: number; revision: string; modifiedAt: string | null; status: string; score: number | null; quality?: SeoPageQuality }>;
  /** Requested IDs whose content read failed transiently; never a score or fresh proof. */
  retryableIds?: number[];
};
export type SiteWordPressChangeStatus = "proposed" | "applying" | "applied" | "failed" | "conflict" | "reverted" | "reconcile_required";
export type SiteWordPressChangeSummary = {
  id: string; version: number; kind: SiteContentKind; contentId: number;
  contentTitle: string; summary: string; source: "manual" | "ai" | "restore";
  status: SiteWordPressChangeStatus; baseRevision: string; afterRevision: string | null;
  changedFields: (keyof SiteWordPressPatch)[]; createdAt: string; appliedAt: string | null;
  lastErrorCode: SiteErrorCode | null; restoredFromId: string | null;
};
export type SiteWordPressChange = SiteWordPressChangeSummary & {
  before: SiteWordPressPatch;
  patch: SiteWordPressPatch;
  requiresPublishedConfirmation: boolean;
};
export type SiteProposalRequest = SiteWorkspaceTarget & {
  kind: SiteContentKind; contentId: number; revision: string;
  mode: "manual" | "ai"; patch?: SiteWordPressPatch; instruction?: string; locale?: string;
};
export type SiteChangeResult = { ok: true; accountId: string; change: SiteWordPressChange };
export type SiteApplyRequest = SiteWorkspaceTarget & { version: number; confirmPublished: boolean };
export type SiteApplyResult = SiteChangeResult & { document: SiteWordPressDocument; concurrency: "checked-not-atomic" };
export type SiteHistoryResult = {
  ok: true; accountId: string; items: SiteWordPressChangeSummary[]; page: number; perPage: number; hasMore: boolean;
};

export type SiteReconcileRequest = SiteWorkspaceTarget & { version: number; acceptCurrentRevision?: string };
export type SiteReconcileResult = SiteChangeResult & { document: SiteWordPressDocument };
