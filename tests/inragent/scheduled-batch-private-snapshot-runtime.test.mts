import assert from "node:assert/strict";
import test from "node:test";
import { runtimeModules } from "./runtime-module-loader.mts";
type Row = Record<string, unknown>;
test("private batch snapshot attempts preserve all prepared link settings and never reuse another attempt's unfinished graph", async () => {
  const account = "account", source = "source-workspace";
  const workspaces: Row[] = [], copied: Row[] = [];
  const original = [{ media_id: "image-A", position: 0, media_role: "primary", selected_channels: ["instagram"], media_settings: { prepared_variants: [{ storage_path: "native-4-5.png" }], rotate: 90 }, channel_settings: { instagram: { imageKeys: ["B", "A"], frame: "portrait" } }, added_by_auth_user_id: "actor" },
    { media_id: "video-B", position: 5, media_role: "secondary", selected_channels: ["facebook"], media_settings: { prepared_video: { storage_path: "native-9-16.mp4" } }, channel_settings: { facebook: { adaptationMode: "preserve" } }, added_by_auth_user_id: "actor" }];
  const { snapshotScheduledPublicationWorkspace } = runtimeModules({ "@/lib/supabaseAdmin": { supabaseAdmin: { from(table: string) {
    let insert: unknown; const filters: Row = {};
    const q = { select() { return this; }, eq(k: string, v: unknown) { filters[k] = v; return this; }, order() { return this; }, insert(value: unknown) { insert = value; return this; },
      async maybeSingle() { assert.equal(table, "publication_workspaces"); assert.equal(filters.account_id, account);
        return { data: filters.id === source ? { id: source, created_by_auth_user_id: "actor", generated_content: { facebook: { content: "Exact text" } }, selected_channels: ["instagram", "facebook"], generation_options: { preset: "native" }, workspace_metadata: { original: true }, revision: 3 } : workspaces.find(w => w.client_workspace_key === filters.client_workspace_key) || null, error: null }; },
      async single() { assert.equal(table, "publication_workspaces"); const row = { ...insert as Row, id: "snapshot-" + (workspaces.length + 1) }; workspaces.push(row); return { data: row, error: null }; },
      then(resolve: (result: { data?: unknown; error: null }) => unknown) {
        if (table === "publication_workspace_media" && insert) { copied.push(...structuredClone(insert as Row[])); return Promise.resolve(resolve({ error: null })); }
        assert.equal(table, "publication_workspace_media"); assert.equal(filters.workspace_id, source); return Promise.resolve(resolve({ data: original, error: null }));
      } };
    return q;
  } } } })<typeof import("../../lib/scheduledPublicationMediaSnapshot.ts")>("lib/scheduledPublicationMediaSnapshot.ts");
  const params = { accountId: account, scheduledActionId: "same-request", scheduledAt: "2099-12-01T10:00:00Z", sourceWorkspaceId: source, selectedChannels: ["instagram", "facebook"] };
  const one = await snapshotScheduledPublicationWorkspace({ ...params, snapshotAttemptId: "attempt-one" });
  const two = await snapshotScheduledPublicationWorkspace({ ...params, snapshotAttemptId: "attempt-two" });
  assert.ok(one?.created && two?.created); assert.notEqual(one.workspaceId, two.workspaceId);
  assert.equal(workspaces.length, 2);
  for (const result of [one, two]) {
    const links = copied.filter(link => link.workspace_id === result.workspaceId);
    assert.deepEqual(links.map(link => { const fields = { ...link }; delete fields.workspace_id; return fields; }), original);
  }
  assert.notEqual(workspaces[0].client_workspace_key, workspaces[1].client_workspace_key);
  assert.deepEqual(workspaces[0].generation_options, { preset: "native" });
  assert.equal((workspaces[0].workspace_metadata as Row).snapshot_attempt_id, "attempt-one");
});
