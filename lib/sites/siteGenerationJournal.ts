import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { siteAdminDatabase as supabaseAdmin } from "./siteAdminDatabase";
import { isSiteAdminPilotAccount } from "./siteAdminPilotPrincipal";
import { SiteApiError, siteId, type SiteAccess } from "./access";
import { requireSiteCreationAccess } from "./creationAccess";
import { requireSiteDraftReadAccess } from "./preflightDrafts";
import { parseSitePreflightDraft } from "./preflightDraftContracts";
import { parseGeneratedSite } from "./generatedProject";
import { publishedFileReference, requirePublishedFileReference } from "./sitePublishedProjectGuard";
import type { SitePipelineFinalWrite } from "./siteGenerationPipelineStore";
import { SITE_PROJECT_MAX_BYTES } from "./siteProjectLimits";
import { canonicalSiteGenerationInput, parseSiteGenerationRecoveryEnvelope, siteGenerationJournalHash, siteGenerationJournalUuid, type SiteGenerationCanonicalInput, type SiteGenerationJournalSnapshot, type SiteGenerationRecoveryEnvelope } from "./siteGenerationJournalContracts";
import { operateSiteGenerationCredits, siteGenerationCreditReference, type SiteGenerationCreditIdentity, type SiteGenerationCreditReceipt } from "./siteGenerationJournalCredits";
import type { SiteGeneratedProject } from "./generationContracts";
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const hash = (v: string) => createHash("sha256").update(v).digest("hex");
const invalid = (): never => { throw new SiteApiError("SITE_INVALID_RESPONSE", 503); };
const statuses = new Set(["processing", "completed", "known_failed", "unknown"]), credits = new Set(["not_started", "not_required", "reserved", "committed", "rolled_back", "refunded", "unknown"]);
type Lease = SiteGenerationCreditIdentity & { draftKey: string; workerId: string; fence: number; version: number };
export function parseSiteGenerationJournalSnapshot(value: unknown): SiteGenerationJournalSnapshot {
  if (!object(value) || !statuses.has(String(value.status)) || !Number.isSafeInteger(value.version) || Number(value.version) < 1 || typeof value.resultAvailable !== "boolean" || !credits.has(String(value.creditState))
    || value.retryAllowed !== false || typeof value.newAttemptAllowed !== "boolean" || typeof value.reconcileAllowed !== "boolean" || !(value.leaseExpiresAt === null || typeof value.leaseExpiresAt === "string" && Number.isFinite(Date.parse(value.leaseExpiresAt)))
    || !(value.errorCode === null || typeof value.errorCode === "string" && /^SITE_[A-Z0-9_]{1,90}$/u.test(value.errorCode))) return invalid();
  let recovery: SiteGenerationRecoveryEnvelope; try { recovery = parseSiteGenerationRecoveryEnvelope(value.recovery); } catch { return invalid(); }
  const draft = value.draft === null ? null : parseSitePreflightDraft(value.draft), stagedProject = value.stagedProject === null ? null : parseGeneratedSite(value.stagedProject);
  if (value.draft !== null && !draft || value.stagedProject !== null && !stagedProject || draft && stagedProject || value.resultAvailable !== !!(draft || stagedProject)) return invalid();
  const project = draft?.project ?? stagedProject;
  if (project) {
    if (!siteGenerationJournalHash(value.projectHash) || hash(JSON.stringify(project)) !== value.projectHash) return invalid();
    if (draft && (draft.draftKey !== recovery.draftKey || draft.prepareKey !== recovery.prepareKey || draft.publicationKey !== recovery.publicationKey || draft.projectHash !== value.projectHash
      || draft.domainContext !== null || recovery.publicationExpectedVersion !== null && draft.publicationExpectedVersion !== recovery.publicationExpectedVersion)) return invalid();
  } else if (value.projectHash !== null) return invalid();
  if (value.status === "completed" && !draft || value.status !== "completed" && draft || value.status === "known_failed" && project || value.reconcileAllowed && (!stagedProject || value.status === "completed")) return invalid();
  if (value.newAttemptAllowed && (value.status !== "known_failed" || !["not_started", "not_required", "rolled_back", "refunded"].includes(String(value.creditState)))
    || value.abandonAllowed === true && (value.status !== "unknown" || value.resultAvailable)) return invalid();
  return { status: value.status as SiteGenerationJournalSnapshot["status"], recovery, version: Number(value.version), resultAvailable: value.resultAvailable, projectHash: value.projectHash as string | null, stagedProject, draft,
    errorCode: value.errorCode as string | null, retryAllowed: false, newAttemptAllowed: value.newAttemptAllowed, reconcileAllowed: value.reconcileAllowed, abandonAllowed: value.abandonAllowed === true, leaseExpiresAt: value.leaseExpiresAt as string | null, creditState: value.creditState as SiteGenerationJournalSnapshot["creditState"] };
}
function leaseValue(value: unknown, accountId: string, recovery: SiteGenerationRecoveryEnvelope): Lease {
  if (!object(value) || !siteGenerationJournalUuid(value.journalId) || value.accountId !== accountId || value.draftKey !== recovery.draftKey || !siteGenerationJournalUuid(value.workerId)
    || ![value.fence, value.version, value.attempt].every(v => Number.isSafeInteger(v) && Number(v) >= 1)) return invalid();
  return { journalId: value.journalId, accountId, draftKey: recovery.draftKey, workerId: value.workerId, fence: Number(value.fence), version: Number(value.version), attempt: Number(value.attempt) };
}
async function rpc(name: string, args: Record<string, unknown>): Promise<unknown> {
  // Deliberately independent of the browser request signal: conserving an admitted result outlives a disconnected tab.
  const result = await supabaseAdmin.rpc(name, args).abortSignal(AbortSignal.timeout(30_000));
  if (result.error) {
    const message = result.error.message;
    if (message === "SITE_BASE_ALREADY_EXISTS") throw new SiteApiError("SITE_BASE_ALREADY_EXISTS",409);
    if (message === "SITE_WORKSPACE_PATH_CONFLICT") throw new SiteApiError("SITE_WORKSPACE_PATH_CONFLICT",409);
    if (message === "SITE_GENERATION_WINDOW_ACTIVE") throw new SiteApiError("SITE_GENERATION_WINDOW_ACTIVE",409);
    if (message === "SITE_GENERATION_CREDITS_INSUFFICIENT") throw new SiteApiError("SITE_GENERATION_CREDITS_INSUFFICIENT",429);
    if (message === "SITE_EDIT_WINDOW_EXHAUSTED") throw new SiteApiError("SITE_AI_EDITS_EXHAUSTED",429);
    if (message === "SITE_IMPORT_REFINEMENT_UNAVAILABLE") throw new SiteApiError("SITE_IMPORT_REFINEMENT_UNAVAILABLE",409);
    if (message === "SITE_GENERATION_JOURNAL_ACCESS_DENIED") throw new SiteApiError("SITE_ACCESS_DENIED", 403);
    if (message === "SITE_GENERATION_JOURNAL_CONFLICT") throw new SiteApiError("SITE_CONFLICT", 409);
    if (message === "SITE_GENERATION_JOURNAL_INVALID_REQUEST") throw new SiteApiError("SITE_INVALID_REQUEST", 400);
    throw new SiteApiError("SITE_AI_UNAVAILABLE", 503);
  }
  return result.data;
}
async function readFor(access: Pick<SiteAccess, "accountId" | "actorId">, draftKey: string | null, signal: AbortSignal): Promise<SiteGenerationJournalSnapshot | null> {
  const value = await rpc("site_generation_journal_read", { p_account_id: access.accountId, p_actor_id: access.actorId, p_draft_key: draftKey });
  if (value === null) return null;
  const journal = parseSiteGenerationJournalSnapshot(value), project = journal.draft?.project ?? journal.stagedProject;
  if (draftKey !== null && journal.recovery.draftKey !== draftKey.toLowerCase()) return invalid();
  return project && await publishedFileReference(access,project,signal) === null ? null : journal;
}
async function completeJournal(access: SiteAccess, recovery: SiteGenerationRecoveryEnvelope, version: number) {
  const value = await rpc("site_generation_journal_complete", { p_account_id: access.accountId, p_actor_id: access.actorId,
    p_draft_key: recovery.draftKey, p_input_hash: recovery.inputHash, p_expected_version: version });
  const result = parseSiteGenerationJournalSnapshot(value);
  if (result.recovery.draftKey !== recovery.draftKey || result.recovery.inputHash !== recovery.inputHash) return invalid();
  return result;
}
export class SiteGenerationJournalExecution {
  readonly identity: SiteGenerationCreditIdentity;
  private lease: Lease;
  private finalWrite?: SitePipelineFinalWrite;
  registerPipelineFinal(write: SitePipelineFinalWrite) {
    if (this.finalWrite) return invalid();
    this.finalWrite = write;
  }
  private snapshot: SiteGenerationJournalSnapshot;
  constructor(private readonly access: SiteAccess, lease: Lease, snapshot: SiteGenerationJournalSnapshot) { this.lease = lease; this.snapshot = snapshot; this.identity = { journalId: lease.journalId, accountId: lease.accountId, attempt: lease.attempt }; }
  private async step(event: string, payload: Record<string, unknown> = {}) {
    const value = await rpc("site_generation_journal_step", { p_account_id: this.access.accountId, p_draft_key: this.lease.draftKey, p_worker_id: this.lease.workerId, p_fence: this.lease.fence, p_expected_version: this.lease.version, p_event: event, p_payload: payload });
    if (!object(value)) return invalid(); this.snapshot = parseSiteGenerationJournalSnapshot(value.snapshot); this.lease = leaseValue(value.lease, this.access.accountId, this.snapshot.recovery); return this.snapshot;
  }
  async refresh() {
    const value = await rpc("site_generation_journal_peek", { p_account_id: this.access.accountId, p_draft_key: this.lease.draftKey, p_worker_id: this.lease.workerId, p_fence: this.lease.fence });
    if (!object(value)) return invalid(); this.snapshot = parseSiteGenerationJournalSnapshot(value.snapshot); this.lease = leaseValue(value.lease, this.access.accountId, this.snapshot.recovery); return this.snapshot;
  }
  pipelineIdentity() {
    return { accountId: this.access.accountId, actorId: this.access.actorId, journalId: this.lease.journalId,
      attempt: this.lease.attempt, workerId: this.lease.workerId, fence: this.lease.fence, inputHash: this.snapshot.recovery.inputHash };
  }
  markExternal() { return this.step("external_started"); }
  markProvider() { return this.step("provider_started"); }
  async bindCredit(receipt: SiteGenerationCreditReceipt) {
    if (receipt.reference !== siteGenerationCreditReference(this.identity) || !siteGenerationJournalHash(receipt.proofHash)) throw new SiteApiError("SITE_INVALID_REQUEST");
    const payload = { state: receipt.state === "denied" ? "rolled_back" : receipt.state, reference: receipt.reference, proofHash: receipt.proofHash, reason: receipt.reason };
    try { return await this.step("credit_observed", payload); }
    catch (error) { const current = await this.refresh().catch(() => null); if (!current) throw error; if (current.creditState === payload.state) return current; return this.step("credit_observed", payload); }
  }
  async stageResult(project: SiteGeneratedProject) {
    const normalized = parseGeneratedSite(project); if (!normalized) throw new SiteApiError("SITE_INVALID_REQUEST");
    const serialized = JSON.stringify(normalized); if (Buffer.byteLength(serialized) > SITE_PROJECT_MAX_BYTES) throw new SiteApiError("SITE_CONTENT_TOO_LARGE", 413);
    const projectHash = hash(serialized);
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        if (!this.finalWrite) return await this.step("result_saved", { projectSerialized: serialized, projectHash });
        await this.finalWrite(serialized, projectHash);
        const snapshot = await this.refresh();
        if (snapshot.projectHash !== projectHash || !snapshot.resultAvailable) return invalid();
        return snapshot;
      }
      catch (error) {
        const observed = await this.refresh().catch(() => null);
        if (observed?.projectHash === projectHash && observed.resultAvailable) return observed;
        if (!observed || observed.resultAvailable || !["processing", "unknown"].includes(observed.status) || attempt === 2) throw error;
        // Only re-deliver the same validated bytes under the same worker/fence.
        // A begin that materialized expiry may have advanced version, not authority.
      }
    }
    return invalid();
  }
  async complete() {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        this.snapshot = await completeJournal(this.access, this.snapshot.recovery, this.lease.version);
        this.lease.version = this.snapshot.version; return this.snapshot;
      } catch (error) {
        const observed = await this.refresh().catch(() => null);
        if (observed?.status === "completed") return observed;
        if (!observed || !observed.resultAvailable || attempt === 1) throw error;
      }
    }
    return invalid();
  }
  async fail(input: { errorCode: string; outcome: "known_failed" | "unknown"; definitiveFailure?: boolean }) {
    if (!/^SITE_[A-Z0-9_]{1,90}$/u.test(input.errorCode)) throw new SiteApiError("SITE_INVALID_REQUEST");
    try { return await this.step(input.outcome, { errorCode: input.errorCode, definitiveFailure: input.definitiveFailure === true }); }
    catch (error) {
      const current = await this.refresh().catch(() => null);
      if (!current) throw error;
      if (current.status === "completed") return current;
      return this.step(input.outcome, { errorCode: input.errorCode, definitiveFailure: input.definitiveFailure === true });
    }
  }
  async settleExistingCredit() {
    await this.refresh();
    if (!this.snapshot.resultAvailable) throw new SiteApiError("SITE_CONFLICT", 409);
    if (["committed", "not_required", "rolled_back"].includes(this.snapshot.creditState)) return this.snapshot;
    let receipt = await operateSiteGenerationCredits(this.identity, "observe");
    if (receipt.state === "reserved") receipt = await operateSiteGenerationCredits(this.identity, "commit");
    if (receipt.state !== "committed" && !(receipt.state === "rolled_back" && receipt.reason === "reservation_expired")) throw new SiteApiError("SITE_AI_UNAVAILABLE", 503);
    return this.bindCredit(receipt);
  }
}
export async function beginSiteGenerationJournal(access: SiteAccess, recoveryValue: unknown, input: SiteGenerationCanonicalInput | string, pageWriting = false): Promise<{ snapshot: SiteGenerationJournalSnapshot; execution: SiteGenerationJournalExecution | null; blockedByOther: boolean }> {
  let recovery: SiteGenerationRecoveryEnvelope, canonical: string;
  try { recovery = parseSiteGenerationRecoveryEnvelope(recoveryValue); canonical = typeof input === "string" ? input : canonicalSiteGenerationInput(input); }
  catch { throw new SiteApiError("SITE_INVALID_REQUEST"); }
  if (hash(canonical) !== recovery.inputHash) throw new SiteApiError("SITE_CONFLICT", 409);
  const value = await rpc("site_generation_journal_begin", { p_account_id: access.accountId, p_actor_id: access.actorId, p_recovery: recovery, p_input_serialized: canonical, p_worker_id: randomUUID(), p_lease_seconds: pageWriting ? 750 : 300 });
  if (!object(value) || typeof value.claimed !== "boolean" || typeof value.blockedByOther !== "boolean") return invalid();
  const snapshot = parseSiteGenerationJournalSnapshot(value.snapshot);
  const result = snapshot.draft?.project ?? snapshot.stagedProject;
  if (result) await requirePublishedFileReference(access,result,AbortSignal.timeout(10000));
  return { snapshot, execution: value.claimed ? new SiteGenerationJournalExecution(access, leaseValue(value.lease, access.accountId, recovery), snapshot) : null, blockedByOther: value.blockedByOther };
}
export async function readSiteGenerationJournal(request: Request) {
  const access = await requireSiteDraftReadAccess(request), params = new URL(request.url).searchParams;
  const draftKey = params.has("draftKey") ? siteId(params.get("draftKey")) : null, journal = await readFor(access, draftKey, request.signal);
  const current = await requireSiteDraftReadAccess(request); if (current.accountId !== access.accountId || current.actorId !== access.actorId) throw new SiteApiError("SITE_ACCOUNT_CHANGED", 409);
  return { ok: true as const, accountId: access.accountId, journal };
}
export async function reconcileSiteGenerationJournal(request: Request, draftKeyValue: unknown) {
  const access = await requireSiteCreationAccess(request), draftKey = siteId(draftKeyValue);
  let journal = await readFor(access, draftKey, request.signal);
  if (journal?.reconcileAllowed) {
    if (isSiteAdminPilotAccount(access.accountId)) {
      const execution = await executionFor(access, journal);
      await execution.settleExistingCredit();
      journal = await execution.complete();
    } else {
      // Private professional tables are available only through scoped RPCs.
      // The completion RPC verifies the receipt, version and immutable result.
      // Studio already settled when the result was staged.
      try { journal = await completeJournal(access, journal.recovery, journal.version); }
      catch (error) {
        const observed = await readFor(access, draftKey, request.signal).catch(() => null);
        if (observed?.status !== "completed" || observed.recovery.inputHash !== journal.recovery.inputHash) throw error;
        journal = observed;
      }
    }
  }
  const current = await requireSiteCreationAccess(request);
  if (current.accountId !== access.accountId || current.actorId !== access.actorId) throw new SiteApiError("SITE_ACCOUNT_CHANGED", 409);
  return { ok: true as const, accountId: access.accountId, journal };
}
async function executionFor(access: SiteAccess, journal: SiteGenerationJournalSnapshot) {
  const row = await supabaseAdmin.from("site_generation_journals").select("id,account_id,draft_key,worker_id,fence,version,attempt,input_hash").eq("account_id", access.accountId).eq("draft_key", journal.recovery.draftKey).maybeSingle();
  if (row.error || !row.data || row.data.input_hash !== journal.recovery.inputHash) throw new SiteApiError("SITE_AI_UNAVAILABLE", 503);
  return new SiteGenerationJournalExecution(access, leaseValue({ journalId: row.data.id, accountId: row.data.account_id, draftKey: row.data.draft_key, workerId: row.data.worker_id, fence: row.data.fence, version: row.data.version, attempt: row.data.attempt }, access.accountId, journal.recovery), journal);
}
export async function abandonSiteGenerationJournal(request: Request, draftKeyValue: unknown) {
  const access = await requireSiteCreationAccess(request), draftKey = siteId(draftKeyValue), journal = await readFor(access, draftKey, request.signal);
  if (!journal || journal.status === "known_failed" || journal.status === "completed") return { ok: true as const, accountId: access.accountId, journal };
  if (!journal.abandonAllowed) throw new SiteApiError("SITE_CONFLICT", 409);
  const claimed = await rpc("site_generation_journal_abandon_claim", { p_account_id: access.accountId, p_actor_id: access.actorId, p_draft_key: draftKey, p_expected_version: journal.version });
  if (!object(claimed)) return invalid();
  const snapshot = parseSiteGenerationJournalSnapshot(claimed.snapshot), execution = new SiteGenerationJournalExecution(access, leaseValue(claimed.lease, access.accountId, snapshot.recovery), snapshot);
  let proof: { state: string; reference: string | null; proofHash: string; reason: string };
  if (snapshot.creditState === "not_required") {
    const stored = claimed.creditProof;
    if (!object(stored) || stored.state !== "not_required" || !(stored.reference === null || typeof stored.reference === "string") || !siteGenerationJournalHash(stored.proofHash)
      || typeof stored.reason !== "string" || !/^[a-z_]{1,60}$/u.test(stored.reason)) return invalid();
    proof = { state: "not_required", reference: stored.reference, proofHash: stored.proofHash, reason: stored.reason };
  }
  else {
    let receipt = await operateSiteGenerationCredits(execution.identity, "observe");
    receipt = await operateSiteGenerationCredits(execution.identity, receipt.state === "committed" ? "refund" : "rollback");
    if (!["rolled_back", "refunded"].includes(receipt.state)) throw new SiteApiError("SITE_AI_UNAVAILABLE", 503);
    await execution.bindCredit(receipt); proof = { state: receipt.state, reference: receipt.reference, proofHash: receipt.proofHash, reason: receipt.reason };
  }
  const latest = await execution.refresh();
  const resolved = await rpc("site_generation_journal_resolve", { p_account_id: access.accountId, p_actor_id: access.actorId, p_draft_key: draftKey, p_expected_version: latest.version, p_abandon: true, p_credit_proof: proof });
  return { ok: true as const, accountId: access.accountId, journal: parseSiteGenerationJournalSnapshot(resolved) };
}
/** Internal result/credit reconciliation never reserves a new unit or calls the model. */
export async function observeSiteGenerationCredit(identity: SiteGenerationCreditIdentity) { return operateSiteGenerationCredits(identity, "observe"); }
