import "server-only";
import { createHash } from "node:crypto";
import { canonicalScheduleBatchBody, canonicalScheduleBatchValue, canonicalScheduledBatchRow, readPublicationScheduleBatchManifest, type PublicationScheduleBatchManifest } from "./publicationScheduleBatchProof";

type Row = Record<string, unknown>;
type BatchGroup = PublicationScheduleBatchManifest["groups"][number];
export type ScheduledBatchMutation = { manifest: PublicationScheduleBatchManifest; group: BatchGroup };
export class ScheduledBatchProofError extends Error {
  constructor(message = "La programmation a changé. Vérifiez le planning avant de reprendre ce lot.", readonly status = 409, readonly code = "SCHEDULE_BATCH_CONFLICT") { super(message); }
}
const record = (value: unknown): Row => value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};
export const scheduledBatchDigest = (value: string) => createHash("sha256").update(value).digest("hex");
export function assertScheduledBatchContext(value: unknown, accountId: string, actorUserId: string) {
  const manifest = readPublicationScheduleBatchManifest(value);
  if (!manifest || manifest.accountId !== accountId || manifest.actorUserId !== actorUserId) throw new ScheduledBatchProofError();
  const targets = new Set<string>(); let patches = 0;
  for (const group of manifest.groups) {
    if (targets.has(group.targetId) || group.kind === "POST" && group.targetId !== group.requestId) throw new ScheduledBatchProofError();
    if (group.kind === "PATCH") {
      patches += 1;
      if (group.key !== "0" || typeof record(group).expectedUpdatedAt !== "string" || !record(group).expectedUpdatedAt) throw new ScheduledBatchProofError();
    }
    targets.add(group.targetId);
  }
  if (patches > 1) throw new ScheduledBatchProofError();
  return manifest;
}
export function validateScheduledBatchMutation(args: { body: unknown; accountId: string; actorUserId: string; kind: "PATCH" | "POST"; requestId: string; targetId: string }): ScheduledBatchMutation | null {
  const body = record(args.body), raw = record(body.payload).scheduledBatchManifest;
  if (!raw) return null;
  // Ordinary editors/Assistant can copy an old receipt envelope. They invalidate
  // that receipt instead of being forced to join its previous batch operation.
  if (args.kind === "PATCH" && !args.requestId) return null;
  const manifest = assertScheduledBatchContext(raw, args.accountId, args.actorUserId);
  const group = manifest.groups.find(g => g.kind === args.kind && g.requestId === args.requestId && g.targetId === args.targetId);
  if (!group || group.bodyHash !== scheduledBatchDigest(canonicalScheduleBatchBody(body))
    || args.kind === "PATCH" && record(group).expectedUpdatedAt !== body.expectedUpdatedAt) throw new ScheduledBatchProofError();
  return { manifest, group };
}
export function withoutScheduledBatchProof(value: unknown) {
  const payload = { ...record(value) }; delete payload.scheduledBatchManifest; delete payload.scheduledBatchCommit; delete payload.scheduledBatchPreparationPending;
  return payload;
}
/** Hash and receipt are saved with the exact final content in the same write. */
export function payloadWithScheduledBatchCommit(row: Row, batch: ScheduledBatchMutation, accountId: string) {
  const payload = { ...withoutScheduledBatchProof(row.payload), scheduledBatchManifest: batch.manifest };
  const contentHash = scheduledBatchDigest(canonicalScheduledBatchRow({ ...row, user_id: accountId, payload }));
  return { ...payload, scheduledBatchCommit: { version: 1, manifestId: batch.manifest.id, requestId: batch.group.requestId, bodyHash: batch.group.bodyHash, contentHash } };
}
export function inspectScheduledBatchReceipt(args: { row: Row | null; manifest: PublicationScheduleBatchManifest; group: BatchGroup; accountId: string; updatedAt?: unknown }) {
  const { row, manifest, group } = args;
  if (!row) {
    if (group.kind === "PATCH") throw new ScheduledBatchProofError();
    return "absent" as const;
  }
  const payload = record(row.payload), storedManifest = readPublicationScheduleBatchManifest(payload.scheduledBatchManifest), commit = record(payload.scheduledBatchCommit);
  const sameManifest = Boolean(storedManifest && canonicalScheduleBatchValue(storedManifest) === canonicalScheduleBatchValue(manifest));
  if (!sameManifest) {
    if (group.kind === "PATCH" && row.updated_at === record(group).expectedUpdatedAt
      && row.status === "scheduled" && Number(row.attempt_count || 0) === 0 && !row.executed_at) return "absent" as const;
    throw new ScheduledBatchProofError();
  }
  if (row.status !== "scheduled" || Number(row.attempt_count || 0) !== 0 || row.executed_at || Date.parse(String(row.scheduled_at)) <= Date.now()) throw new ScheduledBatchProofError();
  if (!commit.contentHash || payload.scheduledBatchPreparationPending === true) return "pending" as const;
  if (commit.version !== 1 || commit.manifestId !== manifest.id || commit.requestId !== group.requestId || commit.bodyHash !== group.bodyHash
    || group.kind === "POST" && row.id !== group.requestId
    || group.kind === "PATCH" && record(payload.scheduledMutationRequest).id !== group.requestId
    || typeof args.updatedAt === "string" && args.updatedAt !== row.updated_at
    || commit.contentHash !== scheduledBatchDigest(canonicalScheduledBatchRow({ ...row, user_id: args.accountId }))) throw new ScheduledBatchProofError();
  return "committed" as const;
}
