export type PublicationScheduleBatchManifest = {
  version: 1; id: string; accountId: string; actorUserId: string; scope: string;
  intentHash: string; selectionSignature: string; sourceDraftId?: string; sourceDraftHash?: string; sourceDraftClean?: boolean;
  groups: Array<{ key: string; requestId: string; targetId: string; kind: "PATCH" | "POST"; bodyHash: string; expectedUpdatedAt?: string }>;
};
type RecordValue = Record<string, unknown>;
const record = (value: unknown): RecordValue => value && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : {};
function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0).map(([key,item]) => [key,sorted(item)]));
  return value;
}
export function canonicalScheduleBatchValue(value: unknown) { return JSON.stringify(sorted(JSON.parse(JSON.stringify(value)))); }
export function canonicalScheduleBatchBody(value: unknown) {
  const body = { ...record(value) }; const payload = { ...record(body.payload) };
  delete body.scheduleRequestId; delete body.requestId; delete body.expectedAccountId;
  delete payload.scheduledBatchManifest; delete payload.scheduledBatchCommit;
  if ("payload" in body) body.payload = payload;
  return canonicalScheduleBatchValue(body);
}
/** Hash the actual persisted revision, excluding only the receipt envelope itself. */
export function canonicalScheduledBatchRow(value: unknown) {
  const row = record(value); const payload = { ...record(row.payload) };
  delete payload.scheduledBatchManifest; delete payload.scheduledBatchCommit; delete payload.scheduledMutationRequest;
  const date = String(row.scheduled_at ?? row.scheduledAt ?? "");
  return canonicalScheduleBatchValue({ id: row.id, userId: row.user_id ?? row.userId,
    automationKey: row.automation_key ?? row.automationKey ?? null, actionType: row.action_type ?? row.actionType,
    targetTool: row.target_tool ?? row.targetTool, source: row.source, title: row.title ?? "", summary: row.summary ?? "",
    scheduledAt: Number.isFinite(Date.parse(date)) ? new Date(date).toISOString() : date,
    timezone: row.timezone ?? "Europe/Paris", channels: row.channels || [], payload });
}
export async function scheduleBatchHash(value: string) {
  const bytes = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2,"0")).join("");
}
export function readPublicationScheduleBatchManifest(value: unknown): PublicationScheduleBatchManifest | null {
  const manifest = record(value), uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, hash = /^[0-9a-f]{64}$/;
  if (manifest.version !== 1 || typeof manifest.id !== "string" || !uuid.test(manifest.id)
    || typeof manifest.accountId !== "string" || !manifest.accountId || typeof manifest.actorUserId !== "string" || !manifest.actorUserId
    || typeof manifest.scope !== "string" || manifest.scope.length > 500 || !manifest.scope
    || typeof manifest.intentHash !== "string" || !hash.test(manifest.intentHash)
    || typeof manifest.selectionSignature !== "string" || manifest.selectionSignature.length > 10_000
    || !Array.isArray(manifest.groups) || !manifest.groups.length || manifest.groups.length > 20) return null;
  if ((manifest.sourceDraftId !== undefined || manifest.sourceDraftHash !== undefined)
    && (typeof manifest.sourceDraftId !== "string" || !uuid.test(manifest.sourceDraftId)
      || typeof manifest.sourceDraftHash !== "string" || !hash.test(manifest.sourceDraftHash))) return null;
  const keys = new Set(), ids = new Set();
  for (const raw of manifest.groups) {
    const group = record(raw);
    if (typeof group.key !== "string" || !/^\d{1,2}$/.test(group.key) || keys.has(group.key)
      || typeof group.requestId !== "string" || !uuid.test(group.requestId) || ids.has(group.requestId)
      || typeof group.targetId !== "string" || !uuid.test(group.targetId) || !["PATCH","POST"].includes(String(group.kind))
      || typeof group.bodyHash !== "string" || !hash.test(group.bodyHash)) return null;
    keys.add(group.key); ids.add(group.requestId);
  }
  return manifest as PublicationScheduleBatchManifest;
}
