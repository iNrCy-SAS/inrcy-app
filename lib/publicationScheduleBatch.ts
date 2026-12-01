import { canonicalScheduleBatchValue, canonicalScheduleBatchBody, readPublicationScheduleBatchManifest, scheduleBatchHash,
  type PublicationScheduleBatchManifest } from "./publicationScheduleBatchProof.ts";

type Receipt = { requestId: string; body: Record<string, unknown>; result?: unknown; saved: boolean; attempted: boolean; rejectedBeforeMutation?: boolean; uncertain?: boolean };
export type PublicationScheduleBatch = { scope: string; intent: string; groups: Map<string, Receipt>; total: number;
  manifest?: PublicationScheduleBatchManifest };
export type PublicationScheduleGroupRequest = { key: string; kind: "PATCH" | "POST"; targetId?: string; body: Record<string, unknown> };
type Verification = { manifest?: unknown; groups?: Array<{ key: string; result: unknown }>; notCommitted?: boolean; pending?: boolean };
const journals = new WeakMap<object, PublicationScheduleBatch>();
const PREFIX = "inrcy:publication-schedule-batch:v1:";
const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
function storage() { return typeof window === "undefined" ? null : window.sessionStorage; }
function persist(batch: PublicationScheduleBatch) {
  const target = storage();
  if (target) target.setItem(PREFIX + batch.scope, JSON.stringify({ ...batch, groups: [...batch.groups] }));
}
function restore(scope: string): PublicationScheduleBatch | undefined {
  const raw = storage()?.getItem(PREFIX + scope);
  if (!raw) return;
  const value = JSON.parse(raw);
  if (value.scope !== scope || typeof value.intent !== "string" || !Array.isArray(value.groups) || !Number.isInteger(value.total)) throw new Error("schedule_recovery_unavailable");
  return { ...value, groups: new Map(value.groups) };
}
/** Detach a UI owner. Durable partial receipts survive account switches, close and reload. */
export function clearPublicationScheduleBatch(owner: object) { journals.delete(owner); }
export function publicationScheduleBatch(owner: object, intent: string, total: number, scope = intent): PublicationScheduleBatch {
  const attached = journals.get(owner);
  const previous = attached?.scope === scope ? attached : restore(scope);
  if (previous?.intent === intent) { journals.set(owner, previous); return previous; }
  const saved = previous ? [...previous.groups.values()].filter(group => group.saved).length : 0;
  if (previous && [...previous.groups.values()].some(group => group.attempted) && saved < previous.total) {
    journals.set(owner, previous);
    throw new Error("schedule_partial_changed");
  }
  const batch = { scope, intent, total, groups: new Map<string, Receipt>() };
  persist(batch); journals.set(owner, batch); return batch;
}
/** Release only a fully acknowledged operation so a later explicit edit can start afresh. */
export function completePublicationScheduleBatch(owner: object) {
  const batch = journals.get(owner);
  if (!batch || batch.groups.size !== batch.total || [...batch.groups.values()].some(group => !group.saved)) return;
  try { storage()?.removeItem(PREFIX + batch.scope); } catch { /* Cleanup cannot turn an acknowledged save into a failed save. */ }
  journals.delete(owner);
}
export function publicationScheduleBatchProgress(owner: object) {
  const batch = journals.get(owner); return { saved: batch ? [...batch.groups.values()].filter(group => group.saved).length : 0, total: batch?.total || 0 };
}
export async function verifyPublicationScheduleBatch(batch: PublicationScheduleBatch): Promise<Verification> {
  const response = await fetch("/api/agent/scheduled-actions/verify-batch", { method: "POST",
    headers: { "Content-Type": "application/json", "X-Inrcy-Expected-Account-Id": batch.manifest?.accountId || "" },
    body: JSON.stringify({ manifest: batch.manifest, receipts: [...batch.groups].map(([key, receipt]) => ({ key,
      ...(receipt.saved && typeof record(receipt.result).updatedAt === "string" ? { updatedAt: record(receipt.result).updatedAt } : {}),
    })) }) });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error("schedule_recovery_unavailable");
  return result as Verification;
}

/** Browser receipts are only hints: every resumed group is checked against the
 * server's persisted manifest/content before any remaining request is sent. */
export async function preparePublicationScheduleBatch(args: {
  owner: object; scope: string; accountId: string; actorUserId: string; intent: string;
  selectionSignature: string; allowRebase?: boolean; sourceDraftId?: string; requests: PublicationScheduleGroupRequest[];
  verify?: (batch: PublicationScheduleBatch) => Promise<Verification>;
  sourceProof?: (id: string) => Promise<{ sourceDraftId: string; sourceDraftHash: string }>;
}): Promise<PublicationScheduleBatch> {
  const attached = journals.get(args.owner);
  let previous = attached?.scope === args.scope ? attached : restore(args.scope);
  const intentHash = await scheduleBatchHash(args.intent);
  let reuseIdentities: PublicationScheduleBatchManifest["groups"] = [];
  if (previous && [...previous.groups.values()].some(group => group.attempted)) {
    const manifest = readPublicationScheduleBatchManifest(previous.manifest);
    if (!manifest || manifest.scope !== args.scope || manifest.accountId !== args.accountId || manifest.actorUserId !== args.actorUserId
      || previous.total !== manifest.groups.length || previous.groups.size !== manifest.groups.length) throw new Error("schedule_recovery_unavailable");
    for (const group of manifest.groups) {
      const receipt = previous.groups.get(group.key);
      if (!receipt || receipt.requestId !== group.requestId || await scheduleBatchHash(canonicalScheduleBatchBody(receipt.body)) !== group.bodyHash) {
        throw new Error("schedule_recovery_unavailable");
      }
    }
    // Both the original browser copy and any server response may be stale. Do
    // not use cached saved flags/results as proof of the current revision.
    const verified = await (args.verify || verifyPublicationScheduleBatch)(previous);
    if (canonicalScheduleBatchValue(readPublicationScheduleBatchManifest(verified.manifest)) !== canonicalScheduleBatchValue(manifest)) throw new Error("schedule_recovery_unavailable");
    if (verified.pending) throw new Error("schedule_recovery_unavailable");
    const found = new Map((verified.groups || []).map(group => [group.key, group.result]));
    for (const [key, receipt] of previous.groups) if (receipt.saved && !found.has(key)) throw new Error("schedule_recovery_unavailable");
    if (verified.notCommitted && !found.size && intentHash !== manifest.intentHash) {
      const attempts = [...previous.groups.values()].filter(group => group.attempted);
      if (!attempts.length || attempts.some(group => !group.rejectedBeforeMutation || group.uncertain)) throw new Error("schedule_partial_changed");
      // Reusing the identities prevents an older concurrent request from
      // creating another row if it eventually arrives. The server rejects a
      // different manifest/body at an already committed identity.
      reuseIdentities = manifest.groups; previous = undefined;
    } else {
      if (manifest.selectionSignature !== args.selectionSignature
        || intentHash !== manifest.intentHash && !(args.allowRebase && (!args.sourceDraftId || manifest.sourceDraftId === args.sourceDraftId && manifest.sourceDraftHash && manifest.sourceDraftClean === true))) throw new Error("schedule_partial_changed");
      for (const [key, receipt] of previous.groups) {
        if (found.has(key)) { receipt.saved = true; receipt.result = found.get(key); }
      }
      journals.set(args.owner, previous); persist(previous); return previous;
    }
  }
  if (!args.requests.length || args.requests.length > 20 || new Set(args.requests.map(group => group.key)).size !== args.requests.length) throw new Error("schedule_recovery_unavailable");
  const batch: PublicationScheduleBatch = { scope: args.scope, intent: args.intent, total: args.requests.length, groups: new Map() };
  const manifest: PublicationScheduleBatchManifest = { version: 1, id: crypto.randomUUID(), accountId: args.accountId,
    actorUserId: args.actorUserId, scope: args.scope, intentHash, selectionSignature: args.selectionSignature, groups: [] };
  for (const request of args.requests) {
    const reused = reuseIdentities.find(group => group.key === request.key && group.kind === request.kind
      && (request.kind === "POST" || group.targetId === request.targetId));
    const requestId = reused?.requestId || crypto.randomUUID(), body = structuredClone(request.body);
    const targetId = request.kind === "POST" ? requestId : request.targetId;
    if (!targetId) throw new Error("schedule_recovery_unavailable");
    batch.groups.set(request.key, { requestId, body, saved: false, attempted: false });
    manifest.groups.push({ key: request.key, kind: request.kind, requestId, targetId,
      bodyHash: await scheduleBatchHash(canonicalScheduleBatchBody(body)),
      ...(request.kind === "PATCH" && typeof body.expectedUpdatedAt === "string" ? { expectedUpdatedAt: body.expectedUpdatedAt } : {}),
    });
  }
  if (args.sourceDraftId) {
    const proof = args.sourceProof ? await args.sourceProof(args.sourceDraftId) : await (async () => {
      const response = await fetch("/api/agent/scheduled-actions/verify-batch", { method: "POST",
        headers: { "Content-Type": "application/json", "X-Inrcy-Expected-Account-Id": args.accountId },
        body: JSON.stringify({ sourceDraftId: args.sourceDraftId }) });
      const value = await response.json().catch(() => null);
      if (!response.ok || !value) throw new Error("schedule_recovery_unavailable");
      return value as { sourceDraftId: string; sourceDraftHash: string };
    })();
    if (proof.sourceDraftId !== args.sourceDraftId || !/^[0-9a-f]{64}$/.test(proof.sourceDraftHash)) throw new Error("schedule_recovery_unavailable");
    manifest.sourceDraftId = proof.sourceDraftId; manifest.sourceDraftHash = proof.sourceDraftHash; manifest.sourceDraftClean = args.allowRebase === true;
  }
  batch.manifest = manifest;
  persist(batch); journals.set(args.owner, batch); return batch;
}

/** Pending dates may be shown as an unverified draft; saving still requires the
 * server verification above and an explicit confirmation of these selections. */
export function recoverablePublicationScheduleSelections(scope: string, accountId: string, actorUserId: string) {
  try {
    const batch = restore(scope), manifest = readPublicationScheduleBatchManifest(batch?.manifest);
    if (!batch || !manifest || manifest.accountId !== accountId || manifest.actorUserId !== actorUserId
      || ![...batch.groups.values()].some(group => group.attempted) || [...batch.groups.values()].every(group => group.saved)) return null;
    const parsed: unknown = JSON.parse(manifest.selectionSignature);
    const selections = Array.isArray(parsed) ? parsed : record(parsed).selections;
    if (!Array.isArray(selections) || !selections.length || selections.length > 20
      || selections.some(value => typeof record(value).channel !== "string" || typeof record(value).scheduledAt !== "string" || !Number.isFinite(Date.parse(String(record(value).scheduledAt))))) return null;
    return selections as Array<{ channel: string; scheduledAt: string }>;
  } catch { return null; }
}

export async function savePublicationScheduleGroup<T>(batch: PublicationScheduleBatch, key: string, body: Record<string, unknown>, save: (body: Record<string, unknown>) => Promise<T>): Promise<T> {
  let receipt = batch.groups.get(key);
  if (!receipt) {
    receipt = { requestId: globalThis.crypto.randomUUID(), body: structuredClone(body), saved: false, attempted: false };
    batch.groups.set(key, receipt);
  }
  if (receipt.saved) return receipt.result as T;
  receipt.attempted = true;
  persist(batch);
  try {
    const result = await save({ ...receipt.body, ...(batch.manifest ? { payload: { ...record(receipt.body.payload), scheduledBatchManifest: batch.manifest } } : {}), scheduleRequestId: receipt.requestId });
    receipt.result = result; receipt.saved = true;
    persist(batch); return result;
  } catch (error) {
    const failure = record(error), payload = record(failure.payload);
    if (failure.status === 400 && (failure.scheduleRejectedBeforeMutation === true || payload.scheduleRejectedBeforeMutation === true)) receipt.rejectedBeforeMutation = true;
    else receipt.uncertain = true;
    try { persist(batch); } catch { /* A missing browser proof must fail closed on a later recovery. */ }
    throw error;
  }
}
