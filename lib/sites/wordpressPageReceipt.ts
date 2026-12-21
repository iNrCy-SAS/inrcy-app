import "server-only";
import { createHash } from "node:crypto";
import { acquireExecutionIdempotencyLock, completeExecutionIdempotencyLockOrThrow, failExecutionIdempotencyLock } from "@/lib/executionIdempotency";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { SiteApiError } from "./access";
import { requireWorkspacePath } from "./siteWorkspacePath";
import { WordPressConnectorError } from "./wordpress";
import { createWordPressPageDraft, publishWordPressPage, readWordPressContent, wordPressPagePatch, WordPressContentError, type WordPressPageDraft } from "./wordpressContent";
import type { SiteWorkspaceContext } from "./workspaceAccess";

type PageCommand = { action: "create"; draft: WordPressPageDraft }
  | { action: "publish"; id: number; expectedRevision: string; confirmPublish: true };
const reconcile = () => new SiteApiError("SITE_RECONCILIATION_REQUIRED", 409);

function pageIdentity(accountId: string, operation: "ai" | "create" | "publish", parts: unknown[]) {
  const scope = "site_wordpress_page_" + operation;
  const hash = createHash("sha256").update(JSON.stringify([scope, 1, accountId, ...parts])).digest("hex");
  return { scope, hash };
}

/** Recovery is a lookup only. In particular it cannot insert or reclaim a
 * missing, failed or expired lease, even with a fully funded wallet. */
export async function readPageGenerationReceipt(accountId: string, parts: unknown[]) {
  const { scope, hash } = pageIdentity(accountId, "ai", parts);
  const { data, error } = await supabaseAdmin.from("execution_idempotency_locks")
    .select("id,status,result").eq("user_id", accountId).eq("scope", scope).eq("idempotency_key", hash).maybeSingle();
  if (error) throw new SiteApiError("SITE_STORAGE_UNAVAILABLE", 503);
  if (data?.status === "running") throw new SiteApiError("SITE_CHANGE_STATE_CONFLICT", 409);
  if (data?.status !== "completed") throw new SiteApiError("SITE_CHANGE_NOT_FOUND", 404);
  return { hash, lockId: data.id as string, result: data.result as Record<string, unknown> | null };
}

export async function claimPageOperation(accountId: string, operation: "ai" | "create" | "publish", parts: unknown[]) {
  const { scope, hash } = pageIdentity(accountId, operation, parts);
  const receipt = await acquireExecutionIdempotencyLock({
    supabase: supabaseAdmin, userId: accountId, scope, idempotencyKey: hash, ttlMs: 180_000,
  });
  if (!receipt.lock) throw new SiteApiError("SITE_STORAGE_UNAVAILABLE", 503);
  const lockId = receipt.lock.id;
  return {
    state: receipt.state, result: receipt.lock.result, lockId, hash,
    async save(result: Record<string, unknown>) {
      try { await completeExecutionIdempotencyLockOrThrow({ supabase: supabaseAdmin, lockId, result }); }
      catch { throw new SiteApiError("SITE_STORAGE_UNAVAILABLE", 503); }
    },
    retry: (result?: Record<string, unknown>) => failExecutionIdempotencyLock({ supabase: supabaseAdmin, lockId, result, error: "SITE_PAGE_NOT_SENT" }),
  };
}

/** The account and destination, not a browser key, identify the operation across
 * tabs. Only a verified ID is returned and every replay re-reads WordPress. */
export async function writeWordPressPage(context: SiteWorkspaceContext, command: PageCommand, signal: AbortSignal, guard: () => Promise<void>) {
  const patch = command.action === "create" ? wordPressPagePatch(command.draft) : null;
  const receipt = await claimPageOperation(context.accountId, command.action,
    command.action === "create" ? [context.siteUrl, patch] : [context.siteUrl, command.id, command.expectedRevision]);
  if (receipt.state === "running") throw reconcile();
  if (receipt.state === "completed") {
    const id = receipt.result?.remoteId;
    if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 1) throw reconcile();
    const document = await readWordPressContent(context.credentials, { kind: "pages", id }, { signal });
    if (patch ? document.status !== "draft" || document.title.raw !== patch.title || document.excerpt.raw !== patch.excerpt
      || document.content.raw !== patch.content : document.status !== "publish" || document.revision !== receipt.result?.revision) throw reconcile();
    return { document, replayed: true };
  }

  let dispatched = false, guardError: unknown;
  const beforeWrite = async () => {
    try {
      await guard();
      await requireWorkspacePath(context, "connect", signal);
      // Mark completed *before* POST. Even a process crash and an expired lease
      // must not allow replay of an uncertain external write on another server.
      await receipt.save({ pending: true });
      signal.throwIfAborted();
      dispatched = true;
    } catch (error) {
      // writeAndVerify masks guard failures; preserve our own local code.
      guardError = error;
      throw error;
    }
  };
  let saved;
  try {
    saved = command.action === "create"
      ? await createWordPressPageDraft(context.credentials, command.draft, { signal, beforeWrite })
      : await publishWordPressPage(context.credentials, command, { signal, beforeWrite });
  } catch (error) {
    if (!dispatched || error instanceof WordPressConnectorError && ["WP_AUTH_FAILED", "WP_PERMISSION_DENIED"].includes(error.code)) {
      await receipt.retry();
      throw guardError ?? error;
    }
    // A created ID with a failed readback may still be verified later against
    // the reviewed copy. A timeout without an ID is never automatically retried.
    if (patch && error instanceof WordPressContentError && error.remoteId) {
      try { await receipt.save({ remoteId: error.remoteId }); } catch { throw reconcile(); }
    }
    throw reconcile();
  }
  const { document } = saved;
  try { await receipt.save({ remoteId: document.id, ...(command.action === "publish" && { revision: document.revision }) }); }
  catch { throw reconcile(); }
  return { document };
}
