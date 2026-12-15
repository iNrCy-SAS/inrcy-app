import "server-only";
import { randomUUID } from "node:crypto";
import { siteWordPressTable } from "./siteWordPressStorage";
import { encryptToken, decryptToken } from "@/lib/oauthCrypto";
import { SiteApiError } from "./access";
import { validateWordPressContentPatch, type AlignmentProof, type WordPressContentDocument } from "./wordpressContent";
import { isWordPressAlignment } from "./wordpressBlockAlignment";
import { isBlockOperation, type BlockProof } from "./wordpressBlocks";
import type { SiteWorkspaceContext } from "./workspaceAccess";
import type { SiteContentKind, SiteWordPressChange, SiteWordPressChangeStatus, SiteWordPressChangeSummary, SiteWordPressPatch } from "./workspaceContracts";
import type { SiteErrorCode } from "./contracts";

export type SiteChangeRow = {
  id: string; account_id: string; connection_id: string; site_url: string;
  created_by?: string | null;
  content_kind: SiteContentKind; content_id: number; content_title: string; summary: string;
  source: SiteWordPressChangeSummary["source"]; status: SiteWordPressChangeStatus;
  payload_enc?: string; base_revision: string; after_revision: string | null;
  changed_fields: (keyof SiteWordPressPatch)[]; before_status: string; version: number;
  created_at: string; updated_at: string; applied_at: string | null; last_error_code: SiteErrorCode | null; restored_from_id: string | null;
};
const COLUMNS = "id,account_id,connection_id,site_url,content_kind,content_id,content_title,summary,source,status,base_revision,after_revision,changed_fields,before_status,version,created_at,updated_at,applied_at,last_error_code,restored_from_id";
const FIELDS = ["title", "excerpt", "content"] as const;
const MAX_BYTES = { title: 4096, excerpt: 32768, content: 262144 };
export type SiteChangePayload = { before: SiteWordPressPatch; patch: SiteWordPressPatch; alignment?: AlignmentProof; blockProof?: BlockProof };
function validBlockProof(value: unknown, source: SiteChangeRow["source"], patch: SiteWordPressPatch): value is BlockProof {
  if (!value || typeof value !== "object" || Object.keys(value).sort().join() !== "operation,reverse") return false;
  const proof = value as Record<string, unknown>;
  return isBlockOperation(proof.operation) && typeof proof.reverse === "boolean"
    && (source === "restore" || !proof.reverse && (source === "manual"
      || source === "ai" && ["add","up","down","remove","color"].includes(proof.operation.kind)))
    && Object.keys(patch).length === 1 && typeof patch.content === "string";
}
function dbError(error: { code?: string } | null) {
  if (!error) return;
  if (error.code === "23505") throw new SiteApiError("SITE_CHANGE_STATE_CONFLICT", 409);
  throw new SiteApiError("SITE_STORAGE_UNAVAILABLE", 503);
}
export function normalizeSitePatch(input: unknown, nullable = false): SiteWordPressPatch {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new SiteApiError("SITE_INVALID_PATCH", 422);
  const patch: SiteWordPressPatch = {};
  for (const [field, value] of Object.entries(input)) {
    if (!FIELDS.some(allowed => field === allowed)) throw new SiteApiError("SITE_INVALID_PATCH", 422);
    if (nullable && value === null) continue;
    if (typeof value !== "string" || /\u0000/u.test(value) || Buffer.byteLength(value, "utf8") > MAX_BYTES[field as keyof typeof MAX_BYTES]) throw new SiteApiError("SITE_INVALID_PATCH", 422);
    patch[field as keyof SiteWordPressPatch] = value;
  }
  if (!Object.keys(patch).length) throw new SiteApiError("SITE_NOTHING_TO_APPLY", 422);
  return patch;
}
export function siteChangeSummary(row: SiteChangeRow): SiteWordPressChangeSummary {
  return { id: row.id, version: row.version, kind: row.content_kind, contentId: row.content_id,
    contentTitle: row.content_title, summary: row.summary, source: row.source, status: row.status,
    baseRevision: row.base_revision, afterRevision: row.after_revision, changedFields: row.changed_fields,
    createdAt: row.created_at, appliedAt: row.applied_at, lastErrorCode: row.last_error_code, restoredFromId: row.restored_from_id };
}
export function decryptSiteChangePayload(row: SiteChangeRow): SiteChangePayload {
  try {
    if (!row.payload_enc) throw new Error();
    const value = JSON.parse(decryptToken(row.payload_enc));
    if (value.schema !== 1 || value.subject !== "wordpress-change" || value.id !== row.id || value.accountId !== row.account_id
      || value.siteUrl !== row.site_url || value.kind !== row.content_kind || value.contentId !== row.content_id) throw new Error();
    const before = normalizeSitePatch(value.before), patch = normalizeSitePatch(value.patch);
    if (Object.keys(before).sort().join() !== Object.keys(patch).sort().join()) throw new Error();
    if (value.blockProof !== undefined) {
      if (value.alignment !== undefined || !validBlockProof(value.blockProof, row.source, patch)) throw new Error();
      return { before, patch, blockProof: value.blockProof };
    }
    if (value.alignment !== undefined) {
      if (!isWordPressAlignment(value.alignment.operation) || typeof value.alignment.reverse !== "boolean" || row.source === "manual"
        || row.source === "ai" && value.alignment.reverse || Object.keys(patch).length !== 1 || typeof patch.content !== "string") throw new Error();
      return { before, patch, alignment: value.alignment };
    }
    return { before, patch };
  } catch { throw new SiteApiError("SITE_ENCRYPTION_UNAVAILABLE", 503); }
}
export function siteChangeDto(row: SiteChangeRow): SiteWordPressChange {
  const { before, patch } = decryptSiteChangePayload(row);
  return { ...siteChangeSummary(row), before, patch, requiresPublishedConfirmation: row.before_status !== "draft" };
}
export async function insertSiteChange(context: SiteWorkspaceContext, document: WordPressContentDocument, input: unknown,
  source: SiteChangeRow["source"], summary: string, restoredFromId: string | null = null, alignment?: AlignmentProof,
  id = randomUUID() as string, blockProof?: BlockProof): Promise<SiteChangeRow> {
  const patch = normalizeSitePatch(input);
  if (blockProof !== undefined && (alignment !== undefined || !validBlockProof(blockProof, source, patch))) throw new SiteApiError("SITE_INVALID_PATCH", 422);
  for (const field of FIELDS) if (patch[field] === document[field].raw) delete patch[field];
  if (!Object.keys(patch).length) throw new SiteApiError("SITE_NOTHING_TO_APPLY", 422);
  if (alignment && (source === "manual" || source === "ai" && alignment.reverse)) throw new SiteApiError("SITE_INVALID_PATCH", 422);
  validateWordPressContentPatch(document, patch, alignment, blockProof);
  const before: SiteWordPressPatch = {};
  for (const field of Object.keys(patch) as (keyof SiteWordPressPatch)[]) {
    const raw = document[field].raw;
    if (raw === null || document[field].rawTruncated) throw new SiteApiError("SITE_CONTENT_UNSUPPORTED", 422);
    before[field] = raw;
  }
  let encrypted: string;
  try { encrypted = encryptToken(JSON.stringify({ schema: 1, subject: "wordpress-change", id, accountId: context.accountId,
    siteUrl: context.siteUrl, kind: document.kind, contentId: document.id, before, patch,
    ...(alignment ? { alignment } : {}), ...(blockProof ? { blockProof } : {}) })); }
  catch { throw new SiteApiError("SITE_ENCRYPTION_UNAVAILABLE", 503); }
  if (encrypted.length > 2097152) throw new SiteApiError("SITE_CONTENT_TOO_LARGE", 413);
  const result = await siteWordPressTable(context.accountId, "changes").insert({ id, account_id: context.accountId,
    connection_id: context.connection.id, site_url: context.siteUrl, content_kind: document.kind, content_id: document.id,
    content_title: (document.title.raw ?? document.title.rendered).replace(/<[^>]*>/gu, "").slice(0, 300),
    summary: summary.replace(/[\u0000-\u001f]/gu, " ").trim().slice(0, 800), source, status: "proposed", payload_enc: encrypted,
    base_revision: document.revision, changed_fields: Object.keys(patch), before_status: document.status,
    created_by: context.actorId, restored_from_id: restoredFromId,
  }).select(`${COLUMNS},payload_enc`).single();
  dbError(result.error);
  if (!result.data) throw new SiteApiError("SITE_STORAGE_UNAVAILABLE", 503);
  return result.data as SiteChangeRow;
}
export async function readSiteChange(context: SiteWorkspaceContext, id: string): Promise<SiteChangeRow> {
  const result = await siteWordPressTable(context.accountId, "changes").select(`${COLUMNS},payload_enc,created_by`)
    .eq("account_id", context.accountId).eq("site_url", context.siteUrl).eq("id", id).maybeSingle();
  dbError(result.error);
  if (!result.data) throw new SiteApiError("SITE_CHANGE_NOT_FOUND", 404);
  return result.data as SiteChangeRow;
}
export async function listSiteChanges(context: SiteWorkspaceContext, kind: SiteContentKind, contentId: number, page: number, perPage = 6) {
  const start = (page - 1) * perPage;
  const result = await siteWordPressTable(context.accountId, "changes").select(COLUMNS).eq("account_id", context.accountId)
    .eq("site_url", context.siteUrl).eq("content_kind", kind).eq("content_id", contentId)
    .order("created_at", { ascending: false }).range(start, start + perPage);
  dbError(result.error);
  const rows = (result.data ?? []) as SiteChangeRow[];
  return { items: rows.slice(0, perPage).map(siteChangeSummary), page, perPage, hasMore: rows.length > perPage };
}
export async function claimSiteChange(context: SiteWorkspaceContext, row: SiteChangeRow, expectedVersion: number): Promise<SiteChangeRow> {
  if (row.version !== expectedVersion || !["proposed", "failed"].includes(row.status)) throw new SiteApiError(
    row.status === "reconcile_required" || row.status === "applying" ? "SITE_RECONCILIATION_REQUIRED" : "SITE_CHANGE_STATE_CONFLICT", 409);
  const result = await siteWordPressTable(context.accountId, "changes").update({ status: "applying", version: row.version + 1,
    last_error_code: null, applied_by: context.actorId, updated_at: new Date().toISOString() })
    .eq("account_id", context.accountId).eq("site_url", context.siteUrl).eq("id", row.id).eq("version", expectedVersion)
    .in("status", ["proposed", "failed"]).select(`${COLUMNS},payload_enc`).maybeSingle();
  dbError(result.error);
  if (!result.data) throw new SiteApiError("SITE_CHANGE_STATE_CONFLICT", 409);
  return result.data as SiteChangeRow;
}
export async function finishSiteChange(context: SiteWorkspaceContext, row: SiteChangeRow,
  status: SiteWordPressChangeStatus, revision: string | null = null, errorCode: SiteErrorCode | null = null): Promise<SiteChangeRow> {
  const result = await siteWordPressTable(context.accountId, "changes").update({ status, version: row.version + 1,
    after_revision: revision, last_error_code: errorCode, updated_at: new Date().toISOString(),
    ...(status === "applied" ? { applied_at: new Date().toISOString(), applied_by: context.actorId } : {}),
  }).eq("account_id", context.accountId).eq("site_url", context.siteUrl).eq("id", row.id).eq("version", row.version)
    .select(`${COLUMNS},payload_enc`).maybeSingle();
  dbError(result.error);
  if (!result.data) throw new SiteApiError("SITE_CHANGE_STATE_CONFLICT", 409);
  return result.data as SiteChangeRow;
}
