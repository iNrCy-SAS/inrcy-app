import "server-only";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { SiteApiError, siteError, siteJson, type SiteAccess } from "./access";
import { isSiteNonDispatchFailure } from "./siteGenerationNonDispatch";
import { requireSiteCreationAccess } from "./creationAccess";
import { beginSiteGenerationJournal, type SiteGenerationJournalExecution } from "./siteGenerationJournal";
import { reserveSiteGenerationCredits, operateSiteGenerationCredits, type SiteGenerationCreditReceipt } from "./siteGenerationJournalCredits";
import type { SiteGenerationCanonicalInput, SiteGenerationJournalSnapshot } from "./siteGenerationJournalContracts";
import type { SiteDurableGenerationResult, SiteGeneratedProject } from "./generationContracts";

function resultFor(accountId: string, snapshot: SiteGenerationJournalSnapshot): SiteDurableGenerationResult {
  if (snapshot.status !== "completed" || !snapshot.draft) throw new SiteApiError("SITE_INVALID_RESPONSE", 503);
  return { ok: true, accountId, version: 1, dnaRevision: snapshot.recovery.dnaRevision, persisted: true,
    project: snapshot.draft.project, recovery: snapshot };
}
async function assertSameAccess(request: Request, admitted: SiteAccess) {
  const current = await requireSiteCreationAccess(request);
  if (current.accountId !== admitted.accountId || current.actorId !== admitted.actorId) throw new SiteApiError("SITE_ACCOUNT_CHANGED", 409);
}
const released = (receipt: SiteGenerationCreditReceipt | null) => !!receipt && ["not_required", "rolled_back", "refunded", "denied"].includes(receipt.state);
const safeError = (error: unknown) => error instanceof SiteApiError ? error
  : error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError") ? new SiteApiError("SITE_TIMEOUT", 408)
  : new SiteApiError("SITE_AI_UNAVAILABLE", 503);

/** Shared admission for generation and refinement. No model or quota call is allowed before a unique durable claim. */
export async function runDurableSiteGeneration(options: {
  request: Request; access: SiteAccess; recovery: unknown; canonical: SiteGenerationCanonicalInput;
  pageWriting?: boolean;
  assertCurrent(): Promise<void>;
  authorizeBeforeDebit?(execution: SiteGenerationJournalExecution, newCharge: boolean): Promise<void>;
  build(beforeCall: () => Promise<void>, execution: SiteGenerationJournalExecution): Promise<SiteGeneratedProject>;
}): Promise<SiteDurableGenerationResult | Response> {
  const { request, access } = options;
  request.signal.throwIfAborted();
  const admission = await beginSiteGenerationJournal(access, options.recovery, options.canonical, options.pageWriting);
  if (!admission.execution) {
    await assertSameAccess(request, access);
    // A replay only reads an existing result/status. It can never create another credit reservation or provider call.
    return !admission.blockedByOther && admission.snapshot.status === "completed" ? resultFor(access.accountId, admission.snapshot)
      : siteJson({ ok: true, accountId: access.accountId, journal: admission.snapshot, blockedByOther: admission.blockedByOther }, 202);
  }
  const execution: SiteGenerationJournalExecution = admission.execution;
  let receipt: SiteGenerationCreditReceipt | null = null, providerStarted = false, quotaAttempted = false, produced = false, staged = false, completed = false;
  const settleFailure = async (error: SiteApiError) => {
    // A valid durably staged generation is one completed AI action, even when its HTTP response is lost.
    // Never refund it after a concurrent or unacknowledged draft completion.
    if (staged) {
      if (receipt?.state !== "not_required") {
        try { receipt = await operateSiteGenerationCredits(execution.identity, "commit"); }
        catch { receipt = null; }
      }
    } else if (produced) {
      // Staging acknowledgement is ambiguous: neither charge nor release until a journal read proves the outcome.
      receipt = null;
    } else if (quotaAttempted && receipt?.state !== "not_required") {
      // A cancellation tombstone also fences a delayed Redis reserve whose acknowledgement was lost.
      try { receipt = await operateSiteGenerationCredits(execution.identity, "refund"); }
      catch { receipt = null; }
    }
    if (receipt) await execution.bindCredit(receipt).catch(() => undefined);
    const definitiveFailure = error.code === "SITE_AI_INVALID_RESPONSE" || error.code === "SITE_CREATION_BUDGET_EXCEEDED"
      || (options.canonical.operation === "refine" && !produced && error.code === "SITE_NOTHING_TO_APPLY") || isSiteNonDispatchFailure(error);
    const knownFailure = !produced && (!providerStarted || definitiveFailure) && (!quotaAttempted || released(receipt));
    await execution.fail({ errorCode: error.code, outcome: knownFailure ? "known_failed" : "unknown", definitiveFailure }).catch(() => undefined);
  };
  try {
    request.signal.throwIfAborted(); await options.assertCurrent();
    await options.authorizeBeforeDebit?.(execution, admission.snapshot.creditState === "not_started");
    // This durable barrier precedes ALL external effects, including Redis.
    await execution.markExternal();
    const quota = await reserveSiteGenerationCredits(execution.identity, supabaseAdmin,access.actorId,() => { quotaAttempted = true; });
    quotaAttempted = quota.receipt.state !== "not_required";
    receipt = quota.receipt; await execution.bindCredit(receipt);
    if (quota.errorResponse) {
      const error = new SiteApiError(quota.errorResponse.status === 429 ? "SITE_AI_QUOTA_EXCEEDED" : "SITE_AI_UNAVAILABLE", quota.errorResponse.status);
      await settleFailure(error);
      const response = siteError(error), retry = quota.errorResponse.headers.get("Retry-After");
      if (retry) response.headers.set("Retry-After", retry);
      return response;
    }
    if (receipt.state !== "reserved" && receipt.state !== "not_required") throw new SiteApiError("SITE_AI_UNAVAILABLE", 503);
    const project = await options.build(async () => {
      request.signal.throwIfAborted(); await options.assertCurrent();
      if (!providerStarted) { await execution.markProvider(); providerStarted = true; }
    }, execution);
    // No browser cancellation/ADN/commercial check occurs between the validated output and its durable staging.
    produced = true; await execution.stageResult(project); staged = true;
    await options.assertCurrent(); request.signal.throwIfAborted();
    if (receipt.state !== "not_required") {
      receipt = await operateSiteGenerationCredits(execution.identity, "commit");
      await execution.bindCredit(receipt);
      if (receipt.state !== "committed" && !(receipt.state === "rolled_back" && receipt.reason === "reservation_expired")) throw new SiteApiError("SITE_AI_UNAVAILABLE", 503);
    }
    await assertSameAccess(request, access); request.signal.throwIfAborted();
    const snapshot = await execution.complete(); completed = snapshot.status === "completed";
    // Even an ambiguous draft acknowledgement leaves the immutable result available for reconciliation.
    await assertSameAccess(request, access);
    return completed ? resultFor(access.accountId, snapshot) : siteJson({ ok: true, accountId: access.accountId, journal: snapshot, blockedByOther: false }, 202);
  } catch (error) {
    const safe = safeError(error);
    if (!completed) await settleFailure(safe);
    throw safe;
  }
}
