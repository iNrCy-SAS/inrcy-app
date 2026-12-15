import "server-only";
import { SiteApiError, readSiteBody, requireSiteAccess, requireSiteMutation, siteId, siteVersion } from "./access";
import { claimSiteChange, decryptSiteChangePayload, finishSiteChange, insertSiteChange, readSiteChange, siteChangeDto, type SiteChangeRow } from "./changeStore";
import { revalidateWorkspaceContext, resolveWorkspaceConnection, siteRevision, workspaceErrorCode, workspaceTarget, type SiteWorkspaceContext } from "./workspaceAccess";
import { WordPressContentError, readWordPressContent, updateWordPressContent, wordPressAlignmentVerified, type WordPressContentDocument } from "./wordpressContent";
import { WordPressConnectorError } from "./wordpress";
import type { SiteApplyResult, SiteReconcileResult, SiteWordPressPatch } from "./workspaceContracts";

// The provider session already has a45s deadline. Anchor the caller budget at its DB claim,
// and retain a second budget as a conservative grace period before reconciling a crashed writer.
export const SITE_WORDPRESS_WRITE_BUDGET_MS = 45_000;
export const SITE_WORDPRESS_APPLY_LEASE_MS = 90_000;

type ChangeRequest = { context: SiteWorkspaceContext; row: SiteChangeRow; body: Record<string, unknown>; version: number };

async function changeRequest(request: Request, id: unknown): Promise<ChangeRequest | Response> {
  const access = await requireSiteAccess(request);
  const limited = await requireSiteMutation(request, access);
  if (limited) return limited;
  const body = await readSiteBody(request);
  const version = siteVersion(body.version);
  const context = await resolveWorkspaceConnection(access, workspaceTarget(body));
  const row = await readSiteChange(context, siteId(id));
  if (row.account_id !== context.accountId || row.site_url !== context.siteUrl) throw new SiteApiError("SITE_CHANGE_NOT_FOUND", 404);
  return { context, row, body, version };
}
function publishedConfirmation(body: Record<string, unknown>): boolean {
  if (body.confirmPublished !== undefined && typeof body.confirmPublished !== "boolean") throw new SiteApiError("SITE_INVALID_REQUEST");
  return body.confirmPublished === true;
}
function checkVersion(row: SiteChangeRow, version: number) {
  if (row.version !== version) throw new SiteApiError("SITE_CHANGE_STATE_CONFLICT", 409);
}
function patchPresent(document: WordPressContentDocument, row: SiteChangeRow, patch: SiteWordPressPatch): boolean {
  return document.kind === row.content_kind && document.id === row.content_id && document.siteUrl === row.site_url
    && document.status === row.before_status && Object.entries(patch).every(([field, value]) => {
      const current = document[field as keyof SiteWordPressPatch];
      return !current.rawTruncated && current.raw !== null && current.raw === value;
    });
}
function result(context: SiteWorkspaceContext, row: SiteChangeRow, document: WordPressContentDocument): SiteApplyResult {
  return { ok: true, accountId: context.accountId, change: siteChangeDto(row), document, concurrency: "checked-not-atomic" };
}
async function currentDocument(request: Request, context: SiteWorkspaceContext, row: SiteChangeRow) {
  await revalidateWorkspaceContext(request, context);
  const document = await readWordPressContent(context.credentials, { kind: row.content_kind, id: row.content_id }, { signal: request.signal });
  if (document.siteUrl !== context.siteUrl || document.kind !== row.content_kind || document.id !== row.content_id) throw new SiteApiError("SITE_INVALID_RESPONSE", 502);
  siteRevision(document.revision);
  await revalidateWorkspaceContext(request, context);
  return document;
}

/** Bookkeeping only: a verified inverse proposal records which original change it reverted. */
async function finishRestoredOriginal(context: SiteWorkspaceContext, row: SiteChangeRow) {
  if (row.source !== "restore" || !row.restored_from_id) return;
  const original = await readSiteChange(context, row.restored_from_id);
  if (original.content_kind !== row.content_kind || original.content_id !== row.content_id || original.id === row.id) throw new SiteApiError("SITE_CHANGE_STATE_CONFLICT", 409);
  if (original.status === "reverted") return;
  if (original.status !== "applied" || original.after_revision !== row.base_revision) throw new SiteApiError("SITE_CHANGE_STATE_CONFLICT", 409);
  await finishSiteChange(context, original, "reverted", original.after_revision);
}

async function appliedReplay(request: Request, context: SiteWorkspaceContext, row: SiteChangeRow): Promise<SiteApplyResult> {
  // A repeated request may carry its original version. Already-applied changes never write again.
  const payload = decryptSiteChangePayload(row);
  const document = await currentDocument(request, context, row);
  if (!patchPresent(document, row, payload.patch) || (payload.alignment || payload.blockProof) && document.revision !== row.after_revision
    || payload.alignment && !wordPressAlignmentVerified(document, payload.alignment)) throw new SiteApiError("SITE_CONTENT_CHANGED", 409);
  await finishRestoredOriginal(context, row);
  await revalidateWorkspaceContext(request, context);
  return result(context, row, document);
}

async function applyPreparedChange(request: Request, context: SiteWorkspaceContext, row: SiteChangeRow, version: number, confirmPublished: boolean): Promise<SiteApplyResult> {
  if (row.status === "applied") return appliedReplay(request, context, row);
  checkVersion(row, version);
  if (row.status === "applying" || row.status === "reconcile_required") throw new SiteApiError("SITE_RECONCILIATION_REQUIRED", 409);
  if (row.status !== "proposed" && row.status !== "failed") throw new SiteApiError("SITE_CHANGE_STATE_CONFLICT", 409);
  const payload = decryptSiteChangePayload(row);
  if (row.before_status !== "draft" && !confirmPublished) throw new SiteApiError("SITE_PUBLISHED_CONFIRMATION_REQUIRED", 409);
  // The encrypted before snapshot already exists. CAS/unique locking happens before any WP call.
  const claimed = await claimSiteChange(context, row, version);
  let writeEntered = false, finalized = false;
  const budget = new AbortController();
  const signal = AbortSignal.any([request.signal, budget.signal]);
  const expiresAt = Date.parse(claimed.updated_at) + SITE_WORDPRESS_WRITE_BUDGET_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const assertActive = () => { if (!Number.isFinite(expiresAt) || Date.now() >= expiresAt || signal.aborted) throw new SiteApiError("SITE_TIMEOUT", 408); };
  try {
    assertActive();
    timer = setTimeout(() => budget.abort(), Math.min(SITE_WORDPRESS_WRITE_BUDGET_MS, expiresAt - Date.now()));
    await revalidateWorkspaceContext(request, context);
    assertActive();
    writeEntered = true;
    const updated = await updateWordPressContent(context.credentials, {
      kind: claimed.content_kind, id: claimed.content_id, expectedRevision: claimed.base_revision,
      patch: payload.patch, allowPublishedUpdate: confirmPublished,
    }, { signal, alignment: payload.alignment, blockProof: payload.blockProof, beforeWrite: async () => {
      assertActive();
      await revalidateWorkspaceContext(request, context);
      assertActive();
    } });
    if (updated.verified !== true || !patchPresent(updated.document, claimed, payload.patch)) throw new WordPressContentError("WP_CONTENT_VERIFICATION_FAILED", "applied-unverified", claimed.content_id);
    siteRevision(updated.document.revision);
    // Keep the child write lock until both restoration history records can be finalized.
    await finishRestoredOriginal(context, claimed);
    const applied = await finishSiteChange(context, claimed, "applied", updated.document.revision);
    finalized = true;
    // Record a verified provider outcome even if authority changes during its request; never expose it afterwards.
    await revalidateWorkspaceContext(request, context);
    return result(context, applied, updated.document);
  } catch (error) {
    if (finalized) throw error;
    const knownNotSent = error instanceof WordPressContentError ? error.outcome === "not-sent" : error instanceof WordPressConnectorError;
    const ambiguous = writeEntered && !knownNotSent;
    const errorCode = ambiguous ? "SITE_RECONCILIATION_REQUIRED" : workspaceErrorCode(error);
    const status = ambiguous ? "reconcile_required" : errorCode === "SITE_CONTENT_CHANGED" ? "conflict" : "failed";
    try { await finishSiteChange(context, claimed, status, null, errorCode); }
    catch { // The applying row continues to hold the unique write lock until GET-only reconciliation.
      throw new SiteApiError("SITE_RECONCILIATION_REQUIRED", 409);
    }
    if (ambiguous) throw new SiteApiError("SITE_RECONCILIATION_REQUIRED", 409);
    throw error;
  } finally { if (timer !== undefined) clearTimeout(timer); budget.abort(); }
}

export async function applySiteWordPressChange(request: Request, id: unknown): Promise<SiteApplyResult | Response> {
  const input = await changeRequest(request, id);
  if (input instanceof Response) return input;
  return applyPreparedChange(request, input.context, input.row, input.version, publishedConfirmation(input.body));
}

export async function restoreSiteWordPressChange(request: Request, id: unknown): Promise<SiteApplyResult | Response> {
  const input = await changeRequest(request, id);
  if (input instanceof Response) return input;
  const { context, row, version, body } = input;
  checkVersion(row, version);
  if (row.status !== "applied" || !row.after_revision) throw new SiteApiError("SITE_CHANGE_STATE_CONFLICT", 409);
  const confirmPublished = publishedConfirmation(body);
  if (row.before_status !== "draft" && !confirmPublished) throw new SiteApiError("SITE_PUBLISHED_CONFIRMATION_REQUIRED", 409);
  const payload = decryptSiteChangePayload(row);
  const document = await currentDocument(request, context, row);
  if (document.revision !== row.after_revision) throw new SiteApiError("SITE_CONTENT_CHANGED", 409);
  const original = await readSiteChange(context, row.id);
  checkVersion(original, version);
  if (original.status !== "applied" || original.after_revision !== document.revision) throw new SiteApiError("SITE_CHANGE_STATE_CONFLICT", 409);
  await revalidateWorkspaceContext(request, context);
  // A restoration is a new encrypted, reviewable proposal with its own before snapshot and CAS claim.
  const inverse = await insertSiteChange(context, document, payload.before, "restore", `Restauration : ${row.content_title}`, row.id,
    payload.alignment && { operation: payload.alignment.operation, reverse: !payload.alignment.reverse }, undefined,
    payload.blockProof && { operation: payload.blockProof.operation, reverse: !payload.blockProof.reverse });
  return applyPreparedChange(request, context, inverse, inverse.version, confirmPublished);
}

export async function reconcileSiteWordPressChange(request: Request, id: unknown): Promise<SiteReconcileResult | Response> {
  const input = await changeRequest(request, id);
  if (input instanceof Response) return input;
  const { context, row, version, body } = input;
  if (row.status === "applied") return appliedReplay(request, context, row);
  checkVersion(row, version);
  if (row.status !== "applying" && row.status !== "reconcile_required") throw new SiteApiError("SITE_CHANGE_STATE_CONFLICT", 409);
  if (row.status === "applying") {
    const claimedAt = Date.parse(row.updated_at);
    // Fail closed on missing/invalid/future timestamps; a live writer keeps its unique lock.
    if (!Number.isFinite(claimedAt) || Date.now() - claimedAt < SITE_WORDPRESS_APPLY_LEASE_MS) throw new SiteApiError("SITE_RECONCILIATION_REQUIRED", 409);
  }
  const acceptedRevision = body.acceptCurrentRevision === undefined ? null : siteRevision(body.acceptCurrentRevision);
  const payload = decryptSiteChangePayload(row);
  const document = await currentDocument(request, context, row);
  let reconciled = row;
  if (patchPresent(document, row, payload.patch) && (!payload.alignment || wordPressAlignmentVerified(document, payload.alignment))) {
    await finishRestoredOriginal(context, row);
    reconciled = await finishSiteChange(context, row, "applied", document.revision);
  } else if (acceptedRevision !== null) {
    if (acceptedRevision !== document.revision) throw new SiteApiError("SITE_CONTENT_CHANGED", 409);
    const unchanged = document.revision === row.base_revision;
    reconciled = await finishSiteChange(context, row, unchanged ? "failed" : "conflict", null, unchanged ? "SITE_RECONCILIATION_REQUIRED" : "SITE_CONTENT_CHANGED");
  } else if (row.status === "applying") {
    reconciled = await finishSiteChange(context, row, "reconcile_required", null, "SITE_RECONCILIATION_REQUIRED");
  }
  await revalidateWorkspaceContext(request, context);
  return { ok: true, accountId: context.accountId, change: siteChangeDto(reconciled), document };
}
