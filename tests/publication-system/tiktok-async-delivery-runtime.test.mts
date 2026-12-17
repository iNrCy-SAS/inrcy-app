import assert from "node:assert/strict";
import test from "node:test";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";

type Row = Record<string, unknown>;
const scope = { userId: "account", publicationId: "post" };
const upload = {
  ok: true, external_id: "upload-id", tiktok_status: "PROCESSING_UPLOAD",
  tiktok_uploaded_bytes: 4096, tiktok_public_post_ids: [], warning: true,
};

// Run the public finalizer with completed workers and an independent delivery
// table. Evaluate filters at write time, including a possible newer receipt.
async function finalize(results: Record<string, Row>, statuses: Record<string, string>) {
  const channels = Object.keys(results);
  const channelEventIds = Object.fromEntries(channels.map(channel => [channel, "child-" + channel]));
  const parent: { type: string; payload: Row } = {
    type: "publish_async_job", payload: { channels, channelEventIds },
  };
  const children = channels.map(channel => ({
    id: channelEventIds[channel],
    payload: { status: results[channel].ok === false ? "failed" : "completed", result: results[channel] },
  }));
  const deliveries = channels.map(channel => ({
    channel, user_id: scope.userId, publication_id: scope.publicationId,
    status: statuses[channel], error: statuses[channel] === "failed" ? "Newer failure" : null,
  }));
  let commits = 0;
  let cleanups = 0;
  const changed: string[] = [];
  const supabaseAdmin = {
    from(table: string) {
      if (table === "app_events") {
        const query = {
          select() { return query; }, eq() { return query; }, is() { return query; },
          in() { return query; }, not() { return query; }, limit: async () => ({ data: [] }),
          maybeSingle: async () => ({ data: parent }),
          update(patch: Row) { Object.assign(parent, patch); return query; },
          delete() { cleanups++; return query; },
          data: children,
        };
        return query;
      }
      assert.equal(table, "publication_deliveries");
      const filters: Record<string, unknown[]> = {};
      let patch: Row;
      const query = {
        update(row: Row) { patch = row; return query; },
        eq(key: string, value: unknown) { filters[key] = [value]; return query; },
        in(key: string, values: unknown[]) { filters[key] = values; return query; },
        then(resolve: (result: { error: null }) => void) {
          for (const delivery of deliveries) {
            if (Object.entries(filters).every(([key, values]) => values.includes(delivery[key as keyof typeof delivery]))) {
              changed.push(delivery.channel);
              Object.assign(delivery, patch);
            }
          }
          resolve({ error: null });
        },
      };
      return query;
    },
  };
  const load = runtimeModules({
    "@/lib/supabaseAdmin": { supabaseAdmin },
    "@/lib/mediaWorkspaceConsumption": {},
    "@/lib/executionIdempotency": { completeExecutionIdempotencyLockOrThrow: async () => { commits++; } },
  });
  const { finalizeAsyncPublicationIfReady } = load<typeof import("../../lib/boosterAsyncPublication.ts")>("lib/boosterAsyncPublication.ts");
  assert.equal((await finalizeAsyncPublicationIfReady(scope)).finalized, true);
  assert.equal(parent.type, "publish");
  assert.equal((await finalizeAsyncPublicationIfReady(scope)).finalized, true);
  assert.equal(commits, 1);
  assert.equal(cleanups, 1);
  return { payload: parent.payload, deliveries, changed };
}

test("a completed TikTok upload keeps its watcher while a confirmed sibling settles", async () => {
  const receipt = await finalize({ tiktok: upload, bluesky: { ok: true } }, { tiktok: "processing", bluesky: "processing" });
  assert.equal(receipt.payload.outcome, "external_processing");
  assert.deepEqual(receipt.payload.channels, ["bluesky"]);
  assert.deepEqual(receipt.deliveries.map(row => row.status), ["processing", "delivered"]);
  assert.deepEqual(receipt.changed, ["bluesky"]);
});

test("a queued receipt becomes watchable even if the worker processing update was missed", async () => {
  const receipt = await finalize({
    tiktok: { ...upload, tiktok_status: "PROCESSING_DOWNLOAD" },
    snapchat: { ok: true, pending: true, status: "processing" },
    dailymotion: { ok: true, pending: true, status: "processing" },
  }, { tiktok: "queued", snapchat: "queued", dailymotion: "processing" });
  assert.deepEqual(receipt.deliveries.map(row => row.status), ["processing", "processing", "processing"]);
});

test("a late async balance cannot reopen settled or cancelled receipts", async () => {
  for (const status of ["delivered", "failed", "deleted"]) {
    const receipt = await finalize({ tiktok: upload }, { tiktok: status });
    assert.deepEqual(receipt.changed, []);
    assert.equal(receipt.deliveries[0].status, status);
    if (status === "failed") assert.equal(receipt.deliveries[0].error, "Newer failure");
  }
});

test("terminal TikTok results settle only live deliveries", async () => {
  const confirmed = { ok: true, tiktok_status: "PUBLISH_COMPLETE" };
  const success = await finalize({ tiktok: confirmed }, { tiktok: "processing" });
  assert.equal(success.deliveries[0].status, "delivered");
  const refusal = await finalize({ tiktok: { ok: false, error: "Refused" } }, { tiktok: "processing" });
  assert.equal(refusal.deliveries[0].status, "failed");
  assert.equal(refusal.deliveries[0].error, "Refused");
  const cancelled = await finalize({ tiktok: confirmed }, { tiktok: "deleted" });
  assert.deepEqual(cancelled.changed, []);
});
