import assert from "node:assert/strict";
import test from "node:test";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";

type Row = Record<string, unknown>;
type Path = "watcher" | "route";
type Status = "PUBLISH_COMPLETE" | "FAILED";
const route = "app/api/inrsend/publications/[publicationId]/tiktok/status/route.ts";
const userId = "account", publicationId = "post", publishId = "upload-id";

function pendingPayload() {
  return {
    publication_id: publicationId, attemptedChannels: ["tiktok"], channels: [] as string[],
    status: "completed", outcome: "external_processing",
    summary: { pendingCount: 1, successCount: 0, failureCount: 0, entries: [{ channel: "tiktok", status: "processing" }] },
    results: { tiktok: {
      ok: true, external_id: publishId, status: "processing", pending: true, processing: true,
      tiktok_status: "PROCESSING_UPLOAD", tiktok_uploaded_bytes: 1437072, warning: true, warning_message: "Upload",
    } },
  };
}

// A real publish parent is read through the API or watcher. Only the provider,
// session and database are simulated, including a conflicting commit after the read.
async function reconcile(path: Path, status: Status, race?: "event" | "delivery") {
  const complete = status === "PUBLISH_COMPLETE";
  const event = { id: publicationId, user_id: userId, type: "publish", module: "booster", payload: pendingPayload() };
  const delivery: Row = { user_id: userId, publication_id: publicationId, channel: "tiktok", status: "processing", error: null };
  const tables: Record<string, Row[]> = {
    publication_deliveries: [delivery], app_events: [event],
    integrations: [{ user_id: userId, provider: "tiktok", source: "tiktok", product: "tiktok" }],
  };
  const writes: string[] = [];
  const supabaseAdmin = {
    from(table: string) {
      let rows = tables[table];
      let patch: Row | undefined;
      const query = {
        select() { return query; }, order() { return query; }, limit() { return query; }, gte() { return query; },
        eq(key: string, value: unknown) { rows = rows.filter(row => row[key] === value); return query; },
        neq(key: string, value: unknown) { rows = rows.filter(row => row[key] !== value); return query; },
        in(key: string, values: unknown[]) { rows = rows.filter(row => values.includes(row[key])); return query; },
        maybeSingle: async () => ({ data: structuredClone(rows[0] ?? null), error: null }),
        update(values: Row) { writes.push(table); patch = values; return query; },
        then(resolve: (result: { data: Row[]; error: null }) => void) {
          if (patch) for (const row of rows) Object.assign(row, patch);
          resolve({ data: structuredClone(rows), error: null });
        },
      };
      return query;
    },
    async rpc(name: string, args: Row) {
      assert.equal(name, "inrsend_compare_and_swap_event_payload");
      assert.equal(args.p_user_id, userId);
      assert.equal(args.p_event_id, event.id);
      assert.equal(args.p_publication_id, publicationId);
      assert.deepEqual(args.p_expected_payload, pendingPayload());
      const next = args.p_next_payload as typeof event.payload;
      assert.equal(next.publication_id, publicationId);
      assert.equal(next.results.tiktok.tiktok_status, status);
      writes.push("compare-and-swap");
      if (race === "event") {
        event.payload.results.tiktok.external_id = "newer-upload";
        return { data: false, error: null };
      }
      event.payload = structuredClone(next);
      if (race === "delivery") {
        delivery.status = "failed";
        delivery.error = "Newer failure";
      }
      return { data: true, error: null };
    },
  };
  const load = runtimeModules({
    "next/server": { NextResponse: Response },
    "@/lib/requireUser": { requireUser: async () => ({ activeUserId: userId }) },
    "@/lib/apiUserFacingErrors": { jsonUserFacingError: (error: unknown, init: ResponseInit) => Response.json({ error: String(error) }, init) },
    "@/lib/supabaseAdmin": { supabaseAdmin },
    "@/lib/mediaWorkspaceConsumption": {}, "@/lib/executionIdempotency": {},
    "@/lib/tiktokTokenRefresh": { getOrganicTiktokAccessToken: async () => "fixture" },
    "@/lib/tiktokPublish": {
      getTiktokUserFacingError: (reason: string) => reason,
      fetchTiktokPublishStatus: async (token: string, id: string) => {
        assert.equal(token, "fixture");
        assert.equal(id, publishId);
        return { status, ok: complete, complete, failed: !complete, pending: false, failReason: complete ? null : "Refused" };
      },
    },
  });
  if (path === "watcher") {
    const watcher = load<typeof import("../../lib/tiktokPendingPublicationWatcher.ts")>("lib/tiktokPendingPublicationWatcher.ts");
    const result = await watcher.processPendingTiktokPublications();
    assert.equal(result.scanned, 1);
    assert.equal(result.errors, 0);
  } else {
    const api = load<{ GET: (request: Request, context: { params: Promise<{ publicationId: string }> }) => Promise<Response> }>(route);
    const response = await api.GET(new Request("https://example.test/status"), { params: Promise.resolve({ publicationId }) });
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    if (race === "event") {
      assert.equal(body.changed, true);
      assert.equal(body.result, undefined);
    } else {
      assert.deepEqual(body.result, event.payload.results.tiktok);
    }
  }
  return { payload: event.payload, delivery, writes };
}

for (const path of ["watcher", "route"] as const) {
  for (const status of ["PUBLISH_COMPLETE", "FAILED"] as const) test(`TikTok ${path} reconciles a processing receipt after ${status}`, async () => {
    const { payload, delivery, writes } = await reconcile(path, status);
    const complete = status === "PUBLISH_COMPLETE";
    const receipt = payload.results.tiktok;
    assert.deepEqual(writes, ["compare-and-swap", "publication_deliveries"]);
    assert.equal(receipt.status, complete ? "delivered" : "failed");
    assert.equal(receipt.pending, false);
    assert.equal(receipt.processing, false);
    assert.equal(delivery.status, receipt.status);
    assert.equal(delivery.error, complete ? null : "Refused");
    assert.equal(payload.summary.pendingCount, 0);
    assert.equal(payload.summary.successCount, complete ? 1 : 0);
    assert.equal(payload.summary.failureCount, complete ? 0 : 1);
    assert.equal(payload.summary.entries[0].status, complete ? "published" : "failed");
    assert.equal(payload.outcome, complete ? "completed" : "failed");
    assert.deepEqual(payload.channels, complete ? ["tiktok"] : []);
  });

  test(`TikTok ${path} leaves a newer delivery alone when the publish parent changed`, async () => {
    const { payload, delivery, writes } = await reconcile(path, "PUBLISH_COMPLETE", "event");
    assert.deepEqual(writes, ["compare-and-swap"]);
    assert.equal(payload.results.tiktok.external_id, "newer-upload");
    assert.equal(delivery.status, "processing");
  });

  test(`TikTok ${path} does not overwrite a delivery settled after the event commit`, async () => {
    const { delivery, writes } = await reconcile(path, "PUBLISH_COMPLETE", "delivery");
    assert.deepEqual(writes, ["compare-and-swap", "publication_deliveries"]);
    assert.equal(delivery.status, "failed");
    assert.equal(delivery.error, "Newer failure");
  });
}
