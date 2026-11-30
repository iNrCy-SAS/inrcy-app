type Receipt = { requestId: string; body: Record<string, unknown>; result?: unknown; saved: boolean; attempted: boolean };
export type PublicationScheduleBatch = { scope: string; intent: string; groups: Map<string, Receipt>; total: number };
const journals = new WeakMap<object, PublicationScheduleBatch>();
const PREFIX = "inrcy:publication-schedule-batch:v1:";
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
export function publicationScheduleBatchProgress(owner: object) {
  const batch = journals.get(owner); return { saved: batch ? [...batch.groups.values()].filter(group => group.saved).length : 0, total: batch?.total || 0 };
}
export async function savePublicationScheduleGroup<T>(batch: PublicationScheduleBatch, key: string, body: Record<string, unknown>, save: (body: Record<string, unknown>) => Promise<T>): Promise<T> {
  let receipt = batch.groups.get(key);
  if (!receipt) {
    receipt = { requestId: globalThis.crypto.randomUUID(), body: structuredClone(body), saved: false, attempted: false };
    batch.groups.set(key, receipt);
  }
  if (receipt.saved) return receipt.result as T;
  receipt.attempted = true;
  // Persist the UUID and exact body before dispatch: an interrupted response must
  // resume this request, including its original compare-and-swap version.
  persist(batch);
  const result = await save({ ...receipt.body, scheduleRequestId: receipt.requestId });
  receipt.result = result; receipt.saved = true;
  persist(batch); return result;
}
