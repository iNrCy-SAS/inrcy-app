import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { runtimeModules } from "./runtime-module-loader.mts";
import { canonicalScheduleBatchBody } from "../../lib/publicationScheduleBatchProof.ts";
const service = runtimeModules()<typeof import("../../lib/publicationScheduleBatchServer.ts")>("lib/publicationScheduleBatchServer.ts");
const account = "11111111-1111-4111-8111-111111111111", actor = "22222222-2222-4222-8222-222222222222";
const target = "33333333-3333-4333-8333-333333333333", requestId = "44444444-4444-4444-8444-444444444444", batchId = "55555555-5555-4555-8555-555555555555";
const revision = "2026-11-01T10:00:00.000Z";
type Row = Record<string, unknown>;
function fixture(kind: "PATCH" | "POST" = "PATCH") {
  const body: Row = { title: "Confirmed content", expectedUpdatedAt: revision, scheduledAt: "2099-12-01T10:00:00.000Z", payload: { kind: "manual_publish_schedule", publishPayload: { source: "booster_scheduled", postByChannel: { facebook: { content: "Exact text" } } } }, scheduleRequestId: requestId };
  const manifest = { version: 1 as const, id: batchId, accountId: account, actorUserId: actor, scope: "agent:" + account + ":" + target, intentHash: "a".repeat(64), selectionSignature: "facebook:2099-12-01T10:00:00Z", groups: [{ key: "0", requestId, targetId: kind === "POST" ? requestId : target, kind, bodyHash: createHash("sha256").update(canonicalScheduleBatchBody(body)).digest("hex"), ...(kind === "PATCH" ? { expectedUpdatedAt: revision } : {}) }] };
  body.payload = { ...body.payload as Row, scheduledBatchManifest: manifest };
  const mutation = service.validateScheduledBatchMutation({ body, accountId: account, actorUserId: actor, kind, requestId, targetId: manifest.groups[0].targetId }); assert.ok(mutation);
  const row: Row = { id: manifest.groups[0].targetId, user_id: account, source: "manual", action_type: "publication", automation_key: "publish", target_tool: "booster", title: body.title, summary: "", scheduled_at: body.scheduledAt, timezone: "Europe/Paris", channels: ["facebook"], status: "scheduled", attempt_count: 0, executed_at: null, updated_at: "2026-11-02T10:00:00.000Z", payload: { ...body.payload as Row, scheduledMutationRequest: { id: requestId } } };
  row.payload = service.payloadWithScheduledBatchCommit(row, mutation, account);
  return { body, manifest, mutation, row };
}
test("the server stores proof only for the exact planned body/account/actor/request and target", () => {
  const { body, manifest } = fixture();
  for (const change of [{ title: "Another text" }, { scheduledAt: "2099-12-02T10:00:00Z" }]) assert.throws(() => service.validateScheduledBatchMutation({ body: { ...body, ...change }, accountId: account, actorUserId: actor, kind: "PATCH", requestId, targetId: target }), service.ScheduledBatchProofError);
  for (const context of [{ accountId: "another-account", actorUserId: actor }, { accountId: account, actorUserId: "another-actor" }]) assert.throws(() => service.assertScheduledBatchContext(manifest, context.accountId, context.actorUserId), service.ScheduledBatchProofError);
});
test("a lost-response receipt requires unchanged persisted content even when the old manifest and request marker survived another edit", () => {
  const { row, manifest } = fixture();
  assert.equal(service.inspectScheduledBatchReceipt({ row, manifest, group: manifest.groups[0], accountId: account }), "committed");
  assert.throws(() => service.inspectScheduledBatchReceipt({ row: { ...row, title: "Third party edit" }, manifest, group: manifest.groups[0], accountId: account }), service.ScheduledBatchProofError);
  assert.throws(() => service.inspectScheduledBatchReceipt({ row, manifest, group: manifest.groups[0], accountId: account, updatedAt: revision }), service.ScheduledBatchProofError);
});
test("a transient snapshot is pending, while an untouched original PATCH or absent POST is not committed", () => {
  const { row, manifest } = fixture();
  const payload = { ...row.payload as Row, scheduledBatchPreparationPending: true };
  assert.equal(service.inspectScheduledBatchReceipt({ row: { ...row, payload }, manifest, group: manifest.groups[0], accountId: account }), "pending");
  const original = { ...row, updated_at: revision, payload: {} };
  assert.equal(service.inspectScheduledBatchReceipt({ row: original, manifest, group: manifest.groups[0], accountId: account }), "absent");
  assert.throws(() => service.inspectScheduledBatchReceipt({ row: { ...original, updated_at: "new-version" }, manifest, group: manifest.groups[0], accountId: account }), service.ScheduledBatchProofError);
  const post = fixture("POST");
  assert.equal(service.inspectScheduledBatchReceipt({ row: null, manifest: post.manifest, group: post.manifest.groups[0], accountId: account }), "absent");
});
test("started or completed rows never authorize the remaining groups of an old batch", () => {
  const { row, manifest } = fixture();
  for (const patch of [{ status: "running" }, { status: "done" }, { attempt_count: 1 }, { executed_at: revision }]) assert.throws(() => service.inspectScheduledBatchReceipt({ row: { ...row, ...patch }, manifest, group: manifest.groups[0], accountId: account }), service.ScheduledBatchProofError);
});
test("verification reads only the active account and returns the server receipt without exposing a write path", async () => {
  const { row, manifest } = fixture(); let reads = 0;
  const route = runtimeModules({ "next/server": { NextResponse: Response }, "@/lib/requireUser": { requireUser: async () => ({ activeUserId: account, authUserId: actor }) },
    "@/lib/dashboardEditionServer": { getDashboardEditionForAuthUser: async () => "basic", premiumRequiredApiResponse: () => Response.json({}, { status: 403 }) },
    "@/lib/supabaseAdmin": { supabaseAdmin: { from(table: string) { assert.equal(table, "inr_agent_scheduled_actions"); return { select() { return this; }, eq(k: string, v: unknown) { assert.equal(k, "user_id"); assert.equal(v, account); return this; }, in(k: string, ids: string[]) { assert.equal(k, "id"); assert.deepEqual(ids, [target]); reads++; return Promise.resolve({ data: [row], error: null }); } }; } } },
  })<typeof import("../../app/api/agent/scheduled-actions/verify-batch/route.ts")>("app/api/agent/scheduled-actions/verify-batch/route.ts");
  const call = (value: unknown) => route.POST(new Request("https://fixture.invalid/api/agent/scheduled-actions/verify-batch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(value) }));
  const response = await call({ manifest, receipts: [] }); assert.equal(response.status, 200);
  const result = await response.json(); assert.equal(result.groups[0].result.id, target); assert.equal(result.notCommitted, false); assert.equal(reads, 1);
  assert.equal((await call({ manifest: { ...manifest, accountId: "foreign" } })).status, 409); assert.equal(reads, 1);
});

test("the source draft proof is account-scoped and a later draft save prevents rebasing", async () => {
  const { row, manifest } = fixture();
  const draftId = "66666666-6666-4666-8666-666666666666";
  let payload = { saved_at: "2026-11-01T10:00:00Z", posts: { facebook: "Original draft" } };
  const route = runtimeModules({ "next/server": { NextResponse: Response }, "@/lib/requireUser": { requireUser: async () => ({ activeUserId: account, authUserId: actor }) },
    "@/lib/dashboardEditionServer": { getDashboardEditionForAuthUser: async () => "premium" },
    "@/lib/supabaseAdmin": { supabaseAdmin: { from(table: string) {
      const filters: Row = {};
      return { select() { return this; }, eq(k: string, v: unknown) { filters[k] = v; return this; },
        async maybeSingle() { assert.equal(table, "app_events"); assert.deepEqual(filters, { id: draftId, user_id: account, module: "booster", type: "publish_draft" }); return { data: { id: draftId, payload }, error: null }; },
        in() { assert.equal(table, "inr_agent_scheduled_actions"); assert.equal(filters.user_id, account); return Promise.resolve({ data: [row], error: null }); } };
    } } },
  })<typeof import("../../app/api/agent/scheduled-actions/verify-batch/route.ts")>("app/api/agent/scheduled-actions/verify-batch/route.ts");
  const call = (body: unknown) => route.POST(new Request("https://fixture.invalid/api/agent/scheduled-actions/verify-batch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
  const source = await (await call({ sourceDraftId: draftId })).json();
  assert.equal(source.sourceDraftId, draftId); assert.equal(source.sourceDraftHash.length, 64);
  payload = { ...payload, saved_at: "2026-11-02T10:00:00Z" };
  assert.equal((await call({ manifest: { ...manifest, ...source }, receipts: [] })).status, 409);
});
