import assert from "node:assert/strict";
import test from "node:test";
import { runtimeModules } from "./runtime-module-loader.mts";
import { canReviseInrAgentPublication } from "../../lib/inrAgentPublicationRevision.ts";

const firstDate = "2099-11-11T17:00:00.000Z";
function action(status = "scheduled") {
  return { id: "source-action", automationKey: "publish", actionType: "publication", targetTool: "booster", status,
    scheduledFor: firstDate, validatedAt: "2026-10-20T12:00:00Z", completedAt: null, updatedAt: "2026-10-21T12:00:00Z",
    targetChannels: ["facebook", "instagram"], payload: {
      idea: "Sujet existant", selectedChannels: ["facebook", "instagram"],
      postByChannel: { facebook: { content: "Facebook initial" }, instagram: { content: "Instagram initial" } },
    } };
}
function harness({ status = "scheduled", outcome = "saved", saveFails = false } = {}) {
  const original = action(status);
  const rpcCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const source = { id: original.id, status, updated_at: original.updatedAt, payload: structuredClone(original.payload),
    scheduled_for: original.scheduledFor, validated_at: original.validatedAt };
  const db = {
    async rpc(name: string, args: Record<string, unknown>) {
      rpcCalls.push({ name, args });
      if (saveFails) return { error: { message: "transaction rolled back" }, data: null };
      if (outcome !== "saved") return { error: null, data: { outcome } };
      Object.assign(source, { payload: structuredClone(args.p_payload), status: "pending_validation", validated_at: null,
        updated_at: "2026-10-22T12:00:00Z" });
      return { error: null, data: { outcome: "saved", action: structuredClone(source) } };
    },
    from() { throw new Error("A revision must use only one atomic transaction"); },
  };
  const load = runtimeModules({
    "@/lib/supabaseAdmin": { supabaseAdmin: db },
    "@/lib/inrAgentActions": { rowToInrAgentAction: (row: Record<string, unknown>) => ({ ...original, ...row,
      updatedAt: row.updated_at, validatedAt: row.validated_at, scheduledFor: row.scheduled_for }) },
  });
  const revisionModule = load<{ saveInrAgentPublicationRevision: (args: Record<string, unknown>) => Promise<ReturnType<typeof action>> }>("lib/inrAgentPublicationRevisionServer.ts");
  return { ...revisionModule, original, source, rpcCalls };
}

test("validées et programmées restent modifiables, une diffusion commencée reste protégée", () => {
  for (const status of ["prepared", "pending_validation", "pending", "draft", "validated", "scheduled"]) {
    assert.equal(canReviseInrAgentPublication(action(status)), true, status);
  }
  for (const status of ["executing", "completed", "refused", "cancelled", "failed"]) {
    assert.equal(canReviseInrAgentPublication(action(status)), false, status);
  }
  assert.equal(canReviseInrAgentPublication({ ...action(), completedAt: "2026-10-23T10:00:00Z" }), false);
});

test("une nouvelle version attend validation au même instant pour chaque canal", async () => {
  const h = harness();
  const payload = structuredClone(h.original.payload);
  payload.postByChannel.facebook.content = "Nouvelle version Facebook";
  const saved = await h.saveInrAgentPublicationRevision({ accountId: "account", action: h.original, payload,
    previewText: "Nouveau texte", imageAssets: [{ url: "/image-b.png" }] });
  assert.equal(saved.id, h.original.id);
  assert.equal(saved.status, "pending_validation");
  assert.equal(saved.validatedAt, null);
  assert.equal(saved.payload.postByChannel.instagram.content, "Instagram initial");
  assert.equal(h.rpcCalls.length, 1);
  assert.equal(h.rpcCalls[0].name, "inrcy_save_publication_revision");
  assert.deepEqual(h.rpcCalls[0].args, {
    p_user_id: "account", p_action_id: h.original.id, p_expected_updated_at: h.original.updatedAt,
    p_payload: payload, p_selected_channels: ["facebook", "instagram"],
    p_has_preview: true, p_preview_text: "Nouveau texte", p_has_images: true,
    p_image_assets: [{ url: "/image-b.png" }], p_require_future: false,
  });
});

test("une action encore en attente est sauvegardée sans toucher aux programmations", async () => {
  const h = harness({ status: "pending_validation" });
  await h.saveInrAgentPublicationRevision({ accountId: "account", action: h.original, payload: h.original.payload });
  assert.equal(h.rpcCalls.length, 1);
  assert.equal(h.rpcCalls[0].name, "inrcy_save_publication_revision");
  assert.equal(h.rpcCalls[0].args.p_has_preview, false);
  assert.equal(h.rpcCalls[0].args.p_has_images, false);
});

test("une course avec le dispatcher ne remplace jamais les contenus ni les jobs en cours", async () => {
  const h = harness({ outcome: "publication_started" }); const before = structuredClone(h.source);
  await assert.rejects(h.saveInrAgentPublicationRevision({ accountId: "account", action: h.original, payload: { idea: "Nouveau" } }), /diffusion a commencé/);
  assert.deepEqual(h.source, before);
  assert.equal(h.rpcCalls.length, 1);
});

test("une version périmée échoue avec un conflit sans réactiver une ancienne diffusion", async () => {
  const h = harness({ outcome: "stale" }); const before = structuredClone(h.source);
  await assert.rejects(h.saveInrAgentPublicationRevision({ accountId: "account", action: h.original, payload: { idea: "Nouveau" } }), /publication a changé/);
  assert.deepEqual(h.source, before);
  assert.equal(h.rpcCalls.length, 1);
});

test("un échec d’écriture restaure la programmation précédente quand sa révision est toujours inchangée", async () => {
  // The SQL regression suite also injects a real trigger failure after retiring the
  // children. Here the server boundary must surface that rollback without retrying.
  const h = harness({ saveFails: true }); const before = structuredClone(h.source);
  await assert.rejects(h.saveInrAgentPublicationRevision({ accountId: "account", action: h.original, payload: { idea: "Nouveau" } }),
    (error: Error & { status?: number }) => error.status === 503 && /atomique/.test(error.message));
  assert.deepEqual(h.source, before);
  assert.equal(h.rpcCalls.length, 1);
});
