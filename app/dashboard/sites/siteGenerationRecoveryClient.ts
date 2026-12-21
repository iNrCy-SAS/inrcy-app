import type { SiteBlockTarget, SiteGeneratedProject, SiteGenerationResult, SiteRefinementMode } from "@/lib/sites/generationContracts";
import { parseGeneratedSite } from "@/lib/sites/generatedProject";
import { parseSitePreflightDraft, type SitePreflightDraft } from "@/lib/sites/preflightDraftContracts";
import { normalizeSiteProjectRedesign, type SiteProjectRedesign, normalizeSiteBlockTarget, canonicalSiteGenerationInput, normalizeSiteGenerationPreferences, parseSiteGenerationRecoveryEnvelope, siteGenerationJournalHash,
  type SiteGenerationOperation, type SiteGenerationPreferences, type SiteGenerationRecoveryEnvelope, type SiteGenerationJournalSnapshot } from "@/lib/sites/siteGenerationJournalContracts";
import type { SiteLaunchIntent } from "./siteCreateClient";
import { requestSiteJson, SiteConnectionRequestError } from "./siteConnectionClient";

type Input = { preferences: SiteGenerationPreferences; instruction: string; sourceProjectHash: string | null; refinementMode?: SiteRefinementMode; blockTarget?: SiteBlockTarget; redesign?: SiteProjectRedesign };
export type SiteGenerationRequestJournal = {
  version: 1; accountId: string; recovery: SiteGenerationRecoveryEnvelope; input: Input | null;
  status: "prepared" | "submitted" | SiteGenerationJournalSnapshot["status"]; newAttemptAllowed: boolean;
  abandonAllowed?: boolean;
};
export type SiteRecoveredGeneration = { result: SiteGenerationResult; draft: SitePreflightDraft; journal: SiteGenerationRequestJournal };
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const same = (a: SiteGenerationRecoveryEnvelope, b: SiteGenerationRecoveryEnvelope) => JSON.stringify(a) === JSON.stringify(b);
const invalid = (): never => { throw new SiteConnectionRequestError("SITE_INVALID_RESPONSE"); };
async function hash(text: string) {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))), b => b.toString(16).padStart(2, "0")).join("");
}
export class SiteGenerationPendingError extends SiteConnectionRequestError {
  constructor(readonly journal: SiteGenerationRequestJournal) { super("SITE_GENERATION_RECOVERY_PENDING"); }
}
/** Only these finite preparation errors are safe and useful outside the canonical failed journal. */
function knownFailureCode(current: SiteGenerationJournalSnapshot): string {
  return current.errorCode === "SITE_REBUILD_MODE_REQUIRED" || current.errorCode === "SITE_GENERATION_WINDOW_ACTIVE" || current.errorCode === "SITE_GENERATION_CREDITS_INSUFFICIENT" || current.errorCode === "SITE_AI_EDITS_EXHAUSTED"
    || current.errorCode === "SITE_BASE_ALREADY_EXISTS" || current.errorCode === "SITE_PAGE_OPTION_REQUIRED" || current.errorCode === "SITE_SERVICES_DETAILS_REQUIRED" || current.errorCode === "SITE_REFINEMENT_MODE_REQUIRED" || current.errorCode === "SITE_CREATION_BUDGET_EXCEEDED"
    || current.errorCode === "SITE_NOTHING_TO_APPLY" ? current.errorCode : "SITE_GENERATION_ATTEMPT_FAILED";
}
/** Local state is a resume reference, never proof that another AI call is safe. */
export function parseSiteGenerationRequestJournal(value: unknown, accountId: string): SiteGenerationRequestJournal | null {
  if (!object(value) || value.version !== 1 || value.accountId !== accountId || !["prepared", "submitted", "processing", "completed", "known_failed", "unknown"].includes(String(value.status)) || typeof value.newAttemptAllowed !== "boolean" || value.abandonAllowed !== undefined && typeof value.abandonAllowed !== "boolean") return null;
  try {
    const recovery = parseSiteGenerationRecoveryEnvelope(value.recovery);
    let input: Input | null = null;
    if (value.input !== null) {
      if (!object(value.input) || typeof value.input.instruction !== "string") return null;
      const redesign = normalizeSiteProjectRedesign(value.input.redesign);
      const refinementMode = value.input.refinementMode, blockTarget = normalizeSiteBlockTarget(value.input.blockTarget);
      if (refinementMode !== undefined && !["auto", "design", "text", "seo", "footer_surface", "news_surface", "news_title"].includes(String(refinementMode)) || recovery.operation !== "refine" && refinementMode !== undefined) return null;
      input = { preferences: normalizeSiteGenerationPreferences(value.input.preferences), instruction: value.input.instruction.trim(), sourceProjectHash: value.input.sourceProjectHash as string | null,
        ...(refinementMode && refinementMode !== "auto" ? { refinementMode: refinementMode as SiteRefinementMode } : {}), ...(blockTarget ? { blockTarget } : {}), ...(redesign ? { redesign } : {}) };
      canonicalSiteGenerationInput({ operation: recovery.operation, accountId, dnaRevision: recovery.dnaRevision, ...input });
    }
    return { version: 1, accountId, recovery, input, status: value.status as SiteGenerationRequestJournal["status"], newAttemptAllowed: value.newAttemptAllowed, abandonAllowed: value.abandonAllowed === true };
  } catch { return null; }
}
export function siteGenerationReference(accountId: string, snapshot: SiteGenerationJournalSnapshot, local?: SiteGenerationRequestJournal | null): SiteGenerationRequestJournal {
  return { version: 1, accountId, recovery: clone(snapshot.recovery), input: local && same(local.recovery, snapshot.recovery) ? clone(local.input) : null, status: snapshot.status, newAttemptAllowed: snapshot.newAttemptAllowed, abandonAllowed: snapshot.abandonAllowed === true };
}
/** Verify the exact account-scoped result and immutable preparation/publication keys. */
async function checkedSnapshot(value: unknown, expected?: SiteGenerationRecoveryEnvelope): Promise<SiteGenerationJournalSnapshot> {
  if (!object(value)) return invalid();
  let recovery: SiteGenerationRecoveryEnvelope;
  try { recovery = parseSiteGenerationRecoveryEnvelope(value.recovery); } catch { return invalid(); }
  if (expected && !same(recovery, expected) || !["processing", "completed", "known_failed", "unknown"].includes(String(value.status))
    || !Number.isSafeInteger(value.version) || Number(value.version) < 1 || typeof value.resultAvailable !== "boolean" || value.retryAllowed !== false || typeof value.newAttemptAllowed !== "boolean" || typeof value.reconcileAllowed !== "boolean"
    || value.newAttemptAllowed && (value.status !== "known_failed" || !["not_started", "not_required", "rolled_back", "refunded"].includes(String(value.creditState))) || value.errorCode !== null && (typeof value.errorCode !== "string" || !/^SITE_[A-Z0-9_]{1,100}$/u.test(value.errorCode))
    || value.leaseExpiresAt !== null && (typeof value.leaseExpiresAt !== "string" || !Number.isFinite(Date.parse(value.leaseExpiresAt)))
    || !["not_started", "not_required", "reserved", "committed", "rolled_back", "refunded", "unknown"].includes(String(value.creditState))) return invalid();
  if (value.abandonAllowed !== undefined && typeof value.abandonAllowed !== "boolean" || value.abandonAllowed === true && (value.resultAvailable || !["processing", "unknown"].includes(String(value.status)))) return invalid();
  const draft = value.draft === null ? null : parseSitePreflightDraft(value.draft), stagedProject = value.stagedProject === null ? null : parseGeneratedSite(value.stagedProject);
  if (value.draft !== null && !draft || value.stagedProject !== null && !stagedProject || draft && stagedProject || value.resultAvailable !== Boolean(draft || stagedProject)) return invalid();
  const project = draft?.project ?? stagedProject;
  if (project) {
    if (!siteGenerationJournalHash(value.projectHash) || await hash(JSON.stringify(project)) !== value.projectHash) return invalid();
  } else if (value.projectHash !== null) return invalid();
  if (draft && (draft.draftKey !== recovery.draftKey || draft.prepareKey !== recovery.prepareKey || draft.publicationKey !== recovery.publicationKey || draft.projectHash !== value.projectHash || draft.domainContext !== null
    || recovery.publicationExpectedVersion !== null && draft.publicationExpectedVersion !== recovery.publicationExpectedVersion)) return invalid();
  if (value.status === "completed" && !draft || value.status !== "completed" && draft || value.status === "known_failed" && project) return invalid();
  if (value.reconcileAllowed && (!stagedProject || value.status === "completed")) return invalid();
  return { status: value.status as SiteGenerationJournalSnapshot["status"], recovery, version: Number(value.version), resultAvailable: value.resultAvailable,
    projectHash: value.projectHash as string | null, draft, stagedProject, errorCode: value.errorCode as string | null, retryAllowed: false,
    newAttemptAllowed: value.newAttemptAllowed, reconcileAllowed: value.reconcileAllowed, abandonAllowed: value.abandonAllowed === true, leaseExpiresAt: value.leaseExpiresAt as string | null, creditState: value.creditState as SiteGenerationJournalSnapshot["creditState"] };
}
export async function readSiteGenerationJournal(accountId: string, signal: AbortSignal, recovery?: SiteGenerationRecoveryEnvelope): Promise<SiteGenerationJournalSnapshot | null> {
  const response = await requestSiteJson<{ accountId: string; journal: unknown }>("/api/sites/generation-journal" + (recovery ? "?draftKey=" + encodeURIComponent(recovery.draftKey) : ""), accountId, signal);
  signal.throwIfAborted(); if (response.accountId !== accountId) throw new SiteConnectionRequestError("SITE_ACCOUNT_CHANGED");
  return response.journal == null ? null : checkedSnapshot(response.journal, recovery);
}
type Common = { accountId: string; signal: AbortSignal; persist: (journal: SiteGenerationRequestJournal | null) => void | Promise<void>;
  onWaiting?: () => void; wait?: (signal: AbortSignal) => Promise<void>; maxPolls?: number };
/** Close only a server-proven expired attempt after a separate explicit confirmation. Never starts another request. */
export async function abandonSiteGenerationRequest(options: Common & { acknowledged: true }, saved: SiteGenerationRequestJournal): Promise<SiteGenerationRequestJournal> {
  const { accountId, signal } = options;
  const journal = parseSiteGenerationRequestJournal(saved, accountId);
  if (!journal || options.acknowledged !== true) throw new SiteConnectionRequestError("SITE_INVALID_REQUEST");
  const current = await readSiteGenerationJournal(accountId, signal, journal.recovery);
  if (!current?.abandonAllowed || current.resultAvailable || !["processing", "unknown"].includes(current.status)) throw new SiteGenerationPendingError(journal);
  const response = await requestSiteJson<{ accountId: string; journal: unknown }>("/api/sites/generation-journal", accountId, signal, "POST", { action: "abandon", draftKey: journal.recovery.draftKey, acknowledged: true });
  signal.throwIfAborted(); if (response.accountId !== accountId) throw new SiteConnectionRequestError("SITE_ACCOUNT_CHANGED");
  const snapshot = await checkedSnapshot(response.journal, journal.recovery), next = siteGenerationReference(accountId, snapshot, journal);
  signal.throwIfAborted(); await options.persist(next); signal.throwIfAborted(); return next;
}
async function wait(signal: AbortSignal) {
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => { signal.removeEventListener("abort", aborted); resolve(); }, 2000);
    const aborted = () => { clearTimeout(timer); signal.removeEventListener("abort", aborted); reject(signal.reason ?? new DOMException("Aborted", "AbortError")); };
    signal.addEventListener("abort", aborted, { once: true }); if (signal.aborted) aborted();
  });
}
async function prepared(input: { operation: SiteGenerationOperation; dnaRevision: string; preferences: unknown; instruction: string; project?: SiteGeneratedProject; refinementMode?: SiteRefinementMode; blockTarget?: SiteBlockTarget; redesign?: SiteProjectRedesign; intent: SiteLaunchIntent }, accountId: string): Promise<SiteGenerationRequestJournal> {
  if (input.intent.accountId !== accountId || !input.intent.publicationKey) throw new SiteConnectionRequestError("SITE_ACCOUNT_CHANGED");
  const source = input.operation === "refine" ? parseGeneratedSite(input.project) : null;
  if (input.operation === "refine" && !source) throw new SiteConnectionRequestError("SITE_INVALID_REQUEST");
  const sourceProjectHash = source ? await hash(JSON.stringify(source)) : null;
  if (input.refinementMode !== undefined && !["auto", "design", "text", "seo", "footer_surface", "news_surface", "news_title"].includes(input.refinementMode) || input.operation !== "refine" && input.refinementMode !== undefined) throw new SiteConnectionRequestError("SITE_INVALID_REQUEST");
  const blockTarget = normalizeSiteBlockTarget(input.blockTarget);
  const redesign = normalizeSiteProjectRedesign(input.redesign);
  const mode = { ...(redesign ? { redesign } : {}), ...(input.refinementMode && input.refinementMode !== "auto" ? { refinementMode: input.refinementMode } : {}), ...(blockTarget ? { blockTarget } : {}) };
  const preferences = normalizeSiteGenerationPreferences(input.preferences), canonical = canonicalSiteGenerationInput({ operation: input.operation, accountId, dnaRevision: input.dnaRevision, preferences, instruction: input.instruction, sourceProjectHash, ...mode });
  return { version: 1, accountId, recovery: parseSiteGenerationRecoveryEnvelope({ version: 1, operation: input.operation, draftKey: input.intent.prepareKey, prepareKey: input.intent.prepareKey,
    publicationKey: input.intent.publicationKey, expectedDraftVersion: 0, inputHash: await hash(canonical), dnaRevision: input.dnaRevision, publicationExpectedVersion: input.intent.publicationExpectedVersion ?? null }),
    input: { preferences, instruction: input.instruction.trim(), sourceProjectHash, ...mode }, status: "prepared", newAttemptAllowed: false };
}
/** An explicit new request may replace a terminal journal only after a fresh server decision. */
export async function requestRecoverableSiteGeneration(options: Common & { operation: SiteGenerationOperation; dnaRevision: string; preferences: unknown; instruction: string; project?: SiteGeneratedProject; refinementMode?: SiteRefinementMode; blockTarget?: SiteBlockTarget; redesign?: SiteProjectRedesign;
  intent: SiteLaunchIntent; previous?: SiteGenerationRequestJournal | null }): Promise<SiteRecoveredGeneration> {
  const { accountId, signal } = options;
  let journal = await prepared(options, accountId), allocateKey = true; signal.throwIfAborted();
  const previous = parseSiteGenerationRequestJournal(options.previous, accountId);
  if (previous) {
    let current: SiteGenerationJournalSnapshot | null;
    try { current = await readSiteGenerationJournal(accountId, signal, previous.recovery); }
    catch (issue) { signal.throwIfAborted(); if (issue instanceof SiteConnectionRequestError && ["SITE_ACCOUNT_CHANGED", "SITE_INVALID_RESPONSE"].includes(issue.code)) throw issue; current = null; }
    if (previous.recovery.inputHash === journal.recovery.inputHash) {
      if (!current || current.status !== "known_failed" || !current.newAttemptAllowed) { journal = previous; allocateKey = false; }
    } else if (!current || current.status !== "completed" && !(current.status === "known_failed" && current.newAttemptAllowed)) {
      if (current?.status === "known_failed") throw new SiteConnectionRequestError(knownFailureCode(current));
      throw new SiteGenerationPendingError(previous);
    }
  } else {
    // Another device may already own the only active request. A read never starts AI.
    const active = await readSiteGenerationJournal(accountId, signal);
    if (active && ["processing", "unknown"].includes(active.status)) {
      const reference = siteGenerationReference(accountId, active); await options.persist(reference); signal.throwIfAborted();
      throw new SiteGenerationPendingError(reference);
    }
  }
  if (allocateKey) journal.recovery.draftKey = crypto.randomUUID();
  const source = options.project ? parseGeneratedSite(options.project) : null;
  const prior = previous?.status === "completed" && previous.recovery.draftKey !== journal.recovery.draftKey ? previous : null;
  return resumeSiteGeneration({...options, persist: value => options.persist(value ?? prior)}, journal, source ?? undefined);
}
/** GET polling and an identical POST replay use the original journal; an unknown outcome never makes a new key. */
export async function resumeSiteGeneration(options: Common, saved: SiteGenerationRequestJournal, sourceProject?: SiteGeneratedProject): Promise<SiteRecoveredGeneration> {
  const { accountId, signal } = options;
  const parsed = parseSiteGenerationRequestJournal(saved, accountId); if (!parsed) throw new SiteConnectionRequestError("SITE_ACCOUNT_CHANGED");
  let journal: SiteGenerationRequestJournal = parsed;
  const remember = async (value: SiteGenerationRequestJournal) => { signal.throwIfAborted(); journal = clone(value); await options.persist(clone(value)); signal.throwIfAborted(); };
  await remember(journal);
  if (journal.input) {
    const canonical = canonicalSiteGenerationInput({ operation: journal.recovery.operation, accountId, dnaRevision: journal.recovery.dnaRevision, ...journal.input });
    if (await hash(canonical) !== journal.recovery.inputHash) return invalid();
  }
  const post = async () => {
    if (!journal!.input) throw new SiteGenerationPendingError(journal!);
    // The original source is required only for an identical provider request replay.
    // A GET or draft-only reconcile can restore an already durable refinement without it.
    if (journal.recovery.operation === "refine" && (!sourceProject || await hash(JSON.stringify(parseGeneratedSite(sourceProject))) !== journal.input.sourceProjectHash)) throw new SiteGenerationPendingError(journal);
    await remember({ ...journal!, status: "submitted", newAttemptAllowed: false });
    const { recovery, input } = journal!;
    const body = { dnaRevision: recovery.dnaRevision, answers: input!.preferences, recovery,
      ...(recovery.operation === "generate" ? { instructions: input!.instruction } : { project: sourceProject, instruction: input!.instruction, ...(input!.redesign ? { redesign: input!.redesign } : {}), ...(input!.blockTarget ? { blockTarget: input!.blockTarget } : {}),
        ...(input!.refinementMode && input!.refinementMode !== "auto" ? { refinementMode: input!.refinementMode } : {}) }) };
    const response = await requestSiteJson<{ accountId: string; recovery?: unknown; journal?: unknown; project?: unknown; blockedByOther?: boolean }>(recovery.operation === "generate" ? "/api/sites/generate" : "/api/sites/refine", accountId, signal, "POST", body);
    signal.throwIfAborted(); if (response.accountId !== accountId) throw new SiteConnectionRequestError("SITE_ACCOUNT_CHANGED");
    if (response.recovery !== undefined && response.journal !== undefined) return invalid();
    if (response.blockedByOther !== undefined && typeof response.blockedByOther !== "boolean") return invalid();
    const snapshot = await checkedSnapshot(response.recovery ?? response.journal, response.blockedByOther ? undefined : recovery);
    if (response.blockedByOther) {
      const reference = siteGenerationReference(accountId, snapshot); await remember(reference);
      throw new SiteGenerationPendingError(reference);
    }
    if (response.project !== undefined) { const result = parseGeneratedSite(response.project); if (!result || await hash(JSON.stringify(result)) !== snapshot.projectHash) return invalid(); }
    return snapshot;
  };
  let current: SiteGenerationJournalSnapshot | null = null;
  try { current = await readSiteGenerationJournal(accountId, signal, journal.recovery); }
  catch (issue) { signal.throwIfAborted(); if (issue instanceof SiteConnectionRequestError && ["SITE_ACCOUNT_CHANGED", "SITE_INVALID_RESPONSE"].includes(issue.code)) throw issue; }
  // Missing read acknowledgement is not failure proof. The exact replay is arbitrated by the server's atomic claim.
  if (!current && journal.input) {
    try { current = await post(); }
    catch (issue) {
      signal.throwIfAborted();
      // This guard runs before the journal is created. A refused replay cannot settle a prior submission.
      if (issue instanceof SiteConnectionRequestError && issue.code === "SITE_GENERATION_RATE_LIMITED") {
        if (saved.status === "prepared") await options.persist(null);
        throw issue;
      }
      // These admissions roll back atomically before a journal or provider call exists.
      // An authoritative refusal must leave the approved draft open for manual editing.
      if (issue instanceof SiteConnectionRequestError && ["SITE_AI_EDITS_EXHAUSTED","SITE_GENERATION_CREDITS_INSUFFICIENT","SITE_GENERATION_WINDOW_ACTIVE"].includes(issue.code)) {
        await options.persist(null);
        throw issue;
      }
      if (issue instanceof SiteConnectionRequestError && ["SITE_ACCOUNT_CHANGED", "SITE_INVALID_RESPONSE", "SITE_PRESTIGE_REQUIRED", "SITE_ACCESS_DENIED", "SITE_BASE_ALREADY_EXISTS", "SITE_PAGE_OPTION_REQUIRED", "SITE_GENERATION_RECOVERY_PENDING"].includes(issue.code)) throw issue;
      try { current = await readSiteGenerationJournal(accountId, signal, journal.recovery); } catch { signal.throwIfAborted(); }
    }
  }
  let reconciled = false;
  const maxPolls = Number.isSafeInteger(options.maxPolls) && Number(options.maxPolls) >= 0 && Number(options.maxPolls) <= 135 ? Number(options.maxPolls) : 135;
  for (let poll = 0; poll <= maxPolls; poll++) {
    signal.throwIfAborted();
    if (current) {
      await remember(siteGenerationReference(accountId, current, journal));
      if (current.status === "completed" && current.draft) return { result: { ok: true, accountId, version: 1, dnaRevision: current.recovery.dnaRevision, persisted: true, project: current.draft.project }, draft: current.draft, journal };
      if (current.status === "known_failed") throw new SiteConnectionRequestError(knownFailureCode(current));
      if (current.reconcileAllowed && !reconciled) {
        reconciled = true;
        try {
          const response = await requestSiteJson<{ accountId: string; journal: unknown }>("/api/sites/generation-journal", accountId, signal, "POST", { action: "reconcile", draftKey: journal.recovery.draftKey });
          signal.throwIfAborted(); if (response.accountId !== accountId) throw new SiteConnectionRequestError("SITE_ACCOUNT_CHANGED"); current = await checkedSnapshot(response.journal, journal.recovery);
          if (current.status === "completed" && current.draft) {
            await remember(siteGenerationReference(accountId, current, journal));
            return { result: { ok: true, accountId, version: 1, dnaRevision: current.recovery.dnaRevision, persisted: true, project: current.draft.project }, draft: current.draft, journal };
          }
        } catch (issue) { signal.throwIfAborted(); if (issue instanceof SiteConnectionRequestError && ["SITE_ACCOUNT_CHANGED", "SITE_INVALID_RESPONSE", "SITE_PRESTIGE_REQUIRED", "SITE_ACCESS_DENIED"].includes(issue.code)) throw issue; }
      }
    } else await remember({ ...journal, status: "unknown", newAttemptAllowed: false });
    options.onWaiting?.(); if (poll === maxPolls) break;
    await (options.wait ?? wait)(signal);
    try { current = await readSiteGenerationJournal(accountId, signal, journal.recovery); }
    catch (issue) { signal.throwIfAborted(); if (issue instanceof SiteConnectionRequestError && ["SITE_ACCOUNT_CHANGED", "SITE_INVALID_RESPONSE"].includes(issue.code)) throw issue; }
  }
  throw new SiteGenerationPendingError(journal);
}
