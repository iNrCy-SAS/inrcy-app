import assert from "node:assert/strict";
import test from "node:test";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";

type Row = Record<string, unknown>;
const user = "account";
const video = "account/old/clip.mp4";
const other = "account/other/clip.mp4";

function fixture() {
  const tables: Record<string, Row[]> = {
    publication_workspaces: ["editable", "snapshot"].map(id => ({ id, account_id: user, revision: 1 })),
    publication_workspace_media: ["editable", "snapshot"].map(workspace_id => ({
      workspace_id, media_id: "clip",
      publication_workspaces: { account_id: user },
      pro_media_library: { user_id: user, media_type: "video", storage_path: video },
    })),
    pro_media_library: [
      { id: "clip", user_id: user, bucket_name: "booster", storage_path: video },
      { id: "copy", user_id: user, bucket_name: "booster", storage_path: other },
    ],
    inr_agent_scheduled_actions: [{
      id: "job", user_id: user, status: "scheduled",
      payload: { publishPayload: { mediaWorkspaceId: "snapshot", sourceMediaWorkspaceId: "editable" } },
    }],
    inr_agent_actions: [],
  };
  const removed: string[] = [];
  const db = {
    from(table: string) {
      const filters: Array<(row: Row) => boolean> = [];
      let deleting = false;
      let update: Row | undefined;
      let single = false;
      let start = 0;
      let end = Infinity;
      const query = {
        select() { return query; }, order() { return query; }, limit(count: number) { end = count; return query; },
        range(from: number, to: number) { start = from; end = to + 1; return query; },
        maybeSingle() { single = true; return query; },
        eq(key: string, value: unknown) {
          filters.push(row => key.split(".").reduce<unknown>((a, part) => (a as Row)?.[part], row) === value);
          return query;
        },
        in(key: string, values: unknown[]) { filters.push(row => values.includes(row[key])); return query; },
        delete() { deleting = true; return query; },
        update(patch: Row) { update = patch; return query; },
        then(resolve: (result: unknown) => unknown) {
          const matches = (tables[table] || []).filter(row => filters.every(filter => filter(row)));
          const page = matches.slice(start, end);
          if (deleting) tables[table] = tables[table].filter(row => !page.includes(row));
          if (update) for (const row of page) Object.assign(row, update);
          return resolve({ data: single ? page[0] : page, count: matches.length, error: null });
        },
      };
      return query;
    },
    storage: { from: () => ({ async remove(paths: string[]) { removed.push(...paths); return { error: null }; } }) },
  };
  const load = runtimeModules({
    "next/server": { NextResponse: { json: (body: unknown, init?: ResponseInit) => Response.json(body, init) } },
    "@/lib/requireUser": { requireUser: async () => ({ activeUserId: user }) },
    "@/lib/rateLimit": { enforceRateLimit: async () => null },
    "@/lib/supabaseAdmin": { supabaseAdmin: db },
    "@/lib/mediaImageRecoverySummary": {}, "@/lib/mediaStoredUploadIntegrity": {}, "@/lib/safeStorageSignedUrl": {},
  });
  const { cleanupUnusedBoosterVideoStorage } = load<typeof import("../../lib/boosterVideoStorageCleanup.ts")>("lib/boosterVideoStorageCleanup.ts");
  const { POST } = load<typeof import("../../app/api/media-pipeline/workspace/route.ts")>("app/api/media-pipeline/workspace/route.ts");
  const clear = (workspaceId: string) => POST(new Request("https://fixture.invalid/workspace", {
    method: "POST", body: JSON.stringify({ action: "clear_media", workspaceId }),
  }));
  return { tables, removed, clear, cleanup: () => cleanupUnusedBoosterVideoStorage(user, [video, other]) };
}

test("clearing an editable draft leaves the active private snapshot intact, including its shared video", async () => {
  const h = fixture();
  assert.equal((await h.clear("snapshot")).status, 409);
  assert.equal((await h.clear("editable")).status, 200);
  assert.deepEqual(h.tables.publication_workspace_media.map(row => row.workspace_id), ["snapshot"]);
  assert.deepEqual(await h.cleanup(), { kept: [video], removed: [other] });
  assert.deepEqual(h.removed, [other]);
  assert.equal(h.tables.pro_media_library[0].upload_status, undefined);
  h.tables.inr_agent_scheduled_actions[0].status = "cancelled";
  assert.equal((await h.clear("snapshot")).status, 200);
});

test("Booster video cleanup protects a schedule by path, library ID, or the scheduled source action", async () => {
  for (const direct of [{ mediaId: "clip" }, { storagePath: video }, null]) {
    const h = fixture();
    h.tables.publication_workspace_media = [];
    h.tables.inr_agent_scheduled_actions[0].payload = { publishPayload: { videoByChannel: { instagram: direct } } };
    if (!direct) h.tables.inr_agent_actions.push({
      id: "source", user_id: user, status: "scheduled", action_type: "publication", image_assets: [{ mediaId: "clip" }],
    });
    assert.deepEqual(await h.cleanup(), { kept: [video], removed: [other] });
    assert.deepEqual(h.removed, [other]);
  }
});
