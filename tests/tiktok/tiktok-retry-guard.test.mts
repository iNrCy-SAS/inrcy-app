import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";
import { canRetryTiktokPublication } from "../../lib/inrsend/tiktokRetry.ts";

type Row = Record<string, unknown>;
const route = "app/api/inrsend/publications/[publicationId]/tiktok/retry/route.ts";
const settings = { privacyLevel: "SELF_ONLY", musicUsageConfirmed: true, commercialContent: "self", aiContent: true };
const failed = {
  ok: false, status: "failed", external_id: "first", tiktok_status: "FAILED", tiktok_media_type: "video",
  diagnostics: {
    publicationSettings: settings, caption: "Le texte #validé", status: { status: "FAILED", failed: true },
    videoSource: { storagePath: "users/account/clip.mp4", bucket: "inrcy-pro-media", type: "video/mp4", duration: 12 },
    mediaUrls: ["https://app.inrcy.com/api/media/tiktok?video=old-secret"],
  },
};
const leak = "https://app.inrcy.com/api/media/tiktok?video=new-secret";
const processing = {
  ok: true, publishId: "second", transfer: "PULL_FROM_URL", raw: { video_url: leak },
  status: { status: "PROCESSING_DOWNLOAD", pending: true, downloadedBytes: 1024, raw: { url: leak } },
};

function fixture() {
  const calls: Row[] = [];
  const state = {
    result: failed as Row, other: "initial", delivery: "failed",
    current: { failed: true, status: "FAILED" } as Row,
    send: async (): Promise<Row> => processing,
  };
  const payload = () => ({ publication_id: "post", results: { tiktok: state.result, facebook: { title: state.other } } });
  const provider = async (input: Row) => { calls.push(input); return state.send(); };
  const load = runtimeModules({
    "next/server": { NextResponse: Response },
    "@/lib/requireUser": { requireUser: async () => ({ activeUserId: "account" }) },
    "@/lib/apiUserFacingErrors": { jsonUserFacingError: (message: string, opts: Row) => Response.json({ message }, { status: Number(opts.status) }) },
    "@/lib/tiktokTokenRefresh": { getOrganicTiktokAccessToken: async () => "fake-token" },
    "@/lib/tiktokPublish": {
      tiktokDirectPostPhotos: provider, getTiktokUserFacingError: () => "refus",
      fetchTiktokPublishStatus: async () => state.current,
    },
    "@/lib/tiktokVideoDelivery": { publishStoredTiktokVideo: provider },
    "@/lib/boosterAsyncPublication": {
      buildAsyncPublicationAggregate: () => ({ summary: { pendingCount: 0, successChannels: [] } }),
    },
    "@/lib/boosterPublicationPolicy": { normalizeBoosterPublicationChannels: (channels: string[]) => ({ channels }) },
    "@/lib/supabaseAdmin": { supabaseAdmin: {
      from(table: string) {
        const filters: Row = {};
        let patch: Row = {};
        const run = () => {
          assert.equal(filters.user_id, "account");
          if (table === "app_events") {
            assert.equal(filters["payload->>publication_id"], "post");
            return { data: { id: "event", payload: structuredClone(payload()) } };
          }
          assert.equal(table, "publication_deliveries");
          assert.equal(filters.publication_id, "post");
          assert.equal(filters.channel, "tiktok");
          if (filters.status !== state.delivery) return { data: null };
          state.delivery = String(patch.status);
          return { data: patch };
        };
        return {
          select() { return this; }, order() { return this; },
          eq(key: string, value: string) { filters[key] = value; return this; },
          limit() { return table === "integrations" ? { data: [{}] } : this; },
          update(values: Row) { patch = values; return this; },
          maybeSingle: run, then(resolve: (result: unknown) => void) { resolve(run()); },
        };
      },
      rpc(name: string, params: Row) {
        assert.equal(name, "inrsend_compare_and_swap_event_payload");
        assert.equal(params.p_user_id, "account");
        assert.equal(params.p_publication_id, "post");
        assert.equal(params.p_event_id, "event");
        const expected = (params.p_expected_payload as ReturnType<typeof payload>).results;
        if (JSON.stringify(expected) !== JSON.stringify(payload().results)) return { data: false };
        const results = (params.p_next_payload as ReturnType<typeof payload>).results;
        state.result = JSON.parse(JSON.stringify(results.tiktok));
        state.other = results.facebook.title;
        return { data: true };
      },
    } },
  });
  const { POST } = load<{ POST(request: Request, context: unknown): Promise<Response> }>(route);
  const retry = (body: Row = {}) => POST(new Request("https://example.test", { method: "POST", body: JSON.stringify(body) }),
    { params: Promise.resolve({ publicationId: "post" }) });
  return { calls, retry, state };
}

test("iNr’Send only offers and processes retries after a confirmed TikTok failure", async () => {
  const modal = readFileSync(new URL("../../app/dashboard/mails/_components/MailboxDetailsModal.tsx", import.meta.url), "utf8");
  assert.match(modal, /canRetryTiktokPublication\(activePublicationResult\)/);
  assert.doesNotMatch(modal, /tiktok_retry_pending_message/);
  const { calls, retry, state } = fixture();
  for (const patch of [
    ...["PUBLISH_COMPLETE", "PROCESSING_UPLOAD", "PROCESSING_DOWNLOAD", "STATUS_FETCH_ERROR",
      "PROCESSING_TIMEOUT", "SUBMISSION_UNKNOWN", "CANCELLED", "CANCELED", "UNKNOWN"].map(tiktok_status => ({ tiktok_status })),
    { pending: true }, { processing: true }, { ok: true }, { cancelled: true }, { deleted: true },
    { tiktok_status_fetch_failed: true }, { tiktok_public_post_ids: ["live"] },
    { diagnostics: { ...failed.diagnostics, status: { pending: true } } },
    { diagnostics: { ...failed.diagnostics, status: null } }, { requestMayHaveSucceeded: true },
    { uncertain: true }, { code: "outcome_unknown" },
    { diagnostics: { ...failed.diagnostics, status: null }, uncertain: true },
  ]) {
    state.result = { ...failed, ...patch };
    assert.equal(canRetryTiktokPublication(state.result), false);
    assert.equal((await retry()).status, 409);
  }
  state.result = failed;
  state.current = { status: "PUBLISH_COMPLETE", complete: true };
  assert.equal((await retry()).status, 409);
  state.current = { status: "STATUS_FETCH_ERROR", statusFetchFailed: true };
  assert.equal((await retry()).status, 409);
  state.current = { status: "FAILED", failed: true };
  assert.equal((await retry({ expectedPublishId: "obsolete" })).status, 409);
  for (const status of ["deleted", "delivered", "processing"]) {
    state.delivery = status;
    assert.equal((await retry()).status, 409);
    assert.equal(state.delivery, status);
    assert.deepEqual(state.result, failed);
  }
  assert.equal(calls.length, 0);
});

test("one concurrent retry per failed receipt, including a parallel history update", async () => {
  const { calls, retry, state } = fixture();
  state.send = async () => { state.other = "new"; return processing; };
  const responses = await Promise.all([retry(), retry()]);
  assert.deepEqual(responses.map(res => res.status).sort(), [200, 409]);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], {
    accessToken: "fake-token", userId: "account", publicationId: "post", retryOf: "first",
    title: "Le texte #validé", publicationSettings: settings, storagePath: "users/account/clip.mp4",
    bucket: "inrcy-pro-media", contentType: "video/mp4", videoDurationSeconds: 12,
  });
  assert.equal(state.other, "new");
  assert.equal(state.result.external_id, "second");
  assert.equal(state.result.tiktok_status, "PROCESSING_DOWNLOAD");
  assert.equal(state.result.tiktok_downloaded_bytes, 1024);
  assert.equal(state.delivery, "processing");
  assert.equal((state.result.diagnostics as Row).transfer, "PULL_FROM_URL");
  assert.doesNotMatch(JSON.stringify(state.result), /secret|token|api\/media\/tiktok/);
  assert.equal((await retry()).status, 409);
});

test("missing receipts and lost responses do not turn into a success or a second transfer", async () => {
  const { calls, retry, state } = fixture();
  for (const response of [{ ok: false, uncertain: true }, { ok: true }, null]) {
    state.result = failed;
    state.delivery = "failed";
    state.send = async () => { if (!response) throw new Error("transport"); return response; };
    await retry();
    assert.equal(state.result.tiktok_status, "SUBMISSION_UNKNOWN");
    assert.equal(state.result.uncertain, true);
    assert.equal(state.result.external_id, null);
    assert.equal((await retry()).status, 409);
  }
  assert.equal(calls.length, 3);
});

test("once TikTok has an ID, an interrupted upload is tracked without resubmitting", async () => {
  const { calls, retry, state } = fixture();
  state.send = async () => ({ ok: false, publishId: "known", transfer: "FILE_UPLOAD", error: "timeout" });
  await retry();
  assert.equal(state.delivery, "processing");
  assert.equal(state.result.external_id, "known");
  assert.equal(state.result.pending, true);
  assert.equal((await retry()).status, 409);
  assert.equal(calls.length, 1);
});

test("stale confirmation and missing consent do not reserve or transmit", async () => {
  const { calls, retry, state } = fixture();
  assert.equal((await retry({ expectedSubmittedAt: "older" })).status, 409);
  state.result = { ...failed, diagnostics: { ...failed.diagnostics, publicationSettings: { ...settings, musicUsageConfirmed: false } } };
  assert.equal((await retry()).status, 400);
  assert.equal(state.delivery, "failed");
  assert.equal(calls.length, 0);
});

test("a concurrent cancellation is never undone when the retry response arrives", async () => {
  const { calls, retry, state } = fixture();
  state.send = async () => {
    state.result = { ...state.result, cancelled: true, tiktok_status: "CANCELLED" };
    state.delivery = "deleted";
    return processing;
  };
  assert.equal((await retry()).status, 409);
  assert.equal(state.result.tiktok_status, "CANCELLED");
  assert.equal(state.delivery, "deleted");
  assert.equal(calls.length, 1);
});

test("a new rejection permits a new retry, using the new attempt identity and actual transfer", async () => {
  const { calls, retry, state } = fixture();
  state.send = async () => ({ ok: false, publishId: "second", transfer: "PULL_FROM_URL", status: { failed: true, status: "FAILED" } });
  await retry();
  assert.equal(state.delivery, "failed");
  assert.equal((await retry({ expectedPublishId: "first" })).status, 409);
  state.send = async () => ({ ok: true, publishId: "third", transfer: "FILE_UPLOAD", status: { complete: true, status: "PUBLISH_COMPLETE" } });
  await retry({ expectedPublishId: "second" });
  assert.equal(calls[1].retryOf, "second");
  assert.equal(state.delivery, "delivered");
  assert.equal((state.result.diagnostics as Row).transfer, "FILE_UPLOAD");
  assert.equal((await retry()).status, 409);
});

test("photo retry preserves image sources and consent", async () => {
  const { calls, retry, state } = fixture();
  state.result = { ...failed, tiktok_media_type: "photos", diagnostics: { ...failed.diagnostics, mediaUrls: ["photo-1","photo-2"] } };
  await retry();
  assert.deepEqual(calls[0].imageUrls, ["photo-1", "photo-2"]);
  assert.deepEqual(calls[0].publicationSettings, settings);
  assert.equal(state.result.media_count, 2);
});
