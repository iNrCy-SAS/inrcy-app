import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { type TestContext } from "node:test";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";

type VideoDelivery = typeof import("../../lib/tiktokVideoDelivery.ts");
type Input = Parameters<VideoDelivery["publishStoredTiktokVideo"]>[0];
const fileId = "v_pub_file~v2.7654321";
const linkId = "v_pub_url~v2.1234567";
const upload = "https://open-upload.tiktokapis.com/upload/secure";
const storage = "https://storage.example.invalid/storage/v1/object/public/booster/";

function fixture(t: TestContext) {
  const account = randomUUID();
  const source = account + "/workspace-channel-videos/post/final.mp4";
  const bytes = Uint8Array.of(0, 0, 0, 20, 102, 116, 121, 112);
  const receipts = new Map<string, Record<string, unknown> | null>();
  const calls: string[] = [];
  const controls = {
    unavailable: false, proxy: 0, reject: "", timeout: false, putStatus: 201,
    status: "PROCESSING_DOWNLOAD", failReceipt: false, lostStorage: false,
  };
  const load = runtimeModules({
    "@/lib/supabaseAdmin": { supabaseAdmin: {
      storage: { from: () => ({ getPublicUrl: (path: string) => ({ data: { publicUrl: storage + path } }) }) },
    } },
    "@/lib/safeStorageSignedUrl": { createSafeStorageSignedUrl: async () => { throw Error("not used"); } },
    "@/lib/tiktokMediaUrl": { hostedVideoKey: (purpose: string) => Buffer.alloc(32, purpose === "sign" ? 5 : 6) },
    "@/lib/tiktokOAuth": { fetchTiktokCreatorInfo: async () => ({
      privacy_level_options: ["SELF_ONLY"], max_video_post_duration_sec: 60,
    }) },
    "@/lib/executionIdempotency": {
      acquireExecutionIdempotencyLock: async ({ idempotencyKey: id }: { idempotencyKey: string }) => {
        if (controls.unavailable) return { state: "unavailable", lock: null };
        if (receipts.has(id)) {
          const result = receipts.get(id);
          return { state: result ? "completed" : "running", lock: { id, result } };
        }
        receipts.set(id, null);
        return { state: "acquired", lock: { id } };
      },
      completeExecutionIdempotencyLockOrThrow: async ({lockId, result}: {lockId: string; result: Record<string, unknown>}) => {
        if (controls.failReceipt && result.publishId) throw Error("DB timeout");
        calls.push(result.publishId ? "receipt" : "reserved");
        receipts.set(lockId, result);
      },
      failExecutionIdempotencyLock: async ({ lockId }: {lockId: string}) => { receipts.delete(lockId); },
    },
  });
  const api = load<VideoDelivery>("lib/tiktokVideoDelivery.ts");
  const stream = load<typeof import("../../lib/tiktokHostedVideo.ts")>("lib/tiktokHostedVideo.ts");
  const request: Input = {
    userId: account, publicationId: randomUUID(), bucket: "booster", storagePath: source, contentType: "video/mp4",
    accessToken: "test-token", title: "Légende prévue", videoDurationSeconds: 8,
    publicationSettings: { privacyLevel: "SELF_ONLY", musicUsageConfirmed: true, commercialContent: "self",
      allowComments: false, allowStitch: false, allowDuo: false, aiContent: true },
  };
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (url === storage + source) {
      if (controls.lostStorage) return new Response(null, { status: 404 });
      const range = new Headers(init.headers).get("range");
      const end = range === "bytes=0-0" ? 0 : bytes.length - 1;
      return new Response(bytes.slice(0, end + 1), { status: range ? 206 : 200, headers: {
        "Content-Type": "video/mp4", "Content-Length": String(end + 1), ETag: '"stable"',
        ...(range ? { "Content-Range": "bytes 0-" + end + "/" + bytes.length } : {}),
      } });
    }
    if (url.startsWith("https://app.inrcy.com/api/media/tiktok?video=")) {
      calls.push("probe");
      if (controls.proxy) return new Response(null, { status: controls.proxy });
      return stream.serveTiktokHostedVideo(new Request(url, init), true);
    }
    if (url.endsWith("/video/init/")) {
      const { source_info: info, post_info: post } = JSON.parse(String(init.body));
      calls.push(info.source);
      assert.equal(post.privacy_level, "SELF_ONLY");
      assert.equal(post.title, request.title);
      if (info.source === "PULL_FROM_URL") {
        if (controls.timeout) throw Error("lost response " + info.video_url);
        if (controls.reject) return Response.json({ error: { code: controls.reject } }, { status: 403 });
        // Emulate TikTok retrieving the whole file via the real signed route.
        const media = await stream.serveTiktokHostedVideo(new Request(info.video_url), true);
        assert.equal(media.status, 200);
        assert.deepEqual(new Uint8Array(await media.arrayBuffer()), bytes);
        return Response.json({ data: { publish_id: linkId } });
      }
      return Response.json({ data: { publish_id: fileId, upload_url: upload } });
    }
    if (url === upload) {
      calls.push("PUT");
      assert.deepEqual(new Uint8Array(await new Response(init.body).arrayBuffer()), bytes);
      return new Response(null, {status: controls.putStatus, headers: { "Content-Range": "bytes 0-8/8" }});
    }
    if (url.endsWith("/status/fetch/")) {
      calls.push(JSON.parse(String(init.body)).publish_id);
      return Response.json({ data: { status: controls.status } });
    }
    throw Error("Unexpected request");
  });
  return { calls, controls, receipts, send: (patch: Partial<Input> = {}) => api.publishStoredTiktokVideo({ ...request, ...patch }) };
}

test("TikTok reads the chosen bytes via a private signed link, then a worker replay only checks the receipt", async t => {
  const { calls, controls, receipts, send } = fixture(t);
  const result = await send();
  assert.equal(result.transfer, "PULL_FROM_URL");
  assert.equal(result.status?.pending, true);
  assert.deepEqual(calls, ["probe", "reserved", "PULL_FROM_URL", "receipt", linkId]);
  assert.doesNotMatch(JSON.stringify([result, ...receipts.values()]), /test-token|video=|storage\.example|workspace-channel/);
  controls.lostStorage = true;
  controls.status = "PUBLISH_COMPLETE";
  assert.equal((await send()).status?.complete, true);
  assert.deepEqual(calls.slice(5), [linkId]);
});

test("inaccessible endpoint uses the same media via FILE_UPLOAD and a checkpoint never changes transports", async t => {
  const { calls, controls, send } = fixture(t);
  controls.proxy = 503;
  controls.status = "PROCESSING_UPLOAD";
  const points: unknown[] = [];
  const result = await send({ onCheckpoint: async cp => { points.push(cp); } });
  assert.equal(result.transfer, "FILE_UPLOAD");
  assert.equal(result.fallbackReason, "link_unavailable");
  assert.equal(points.length, 2);
  assert.deepEqual(calls, ["probe", "reserved", "FILE_UPLOAD", "receipt", "PUT", fileId]);
  controls.proxy = 0;
  assert.equal((await send({ checkpoint: points.at(-1) })).publishId, fileId);
  assert.deepEqual(calls.slice(6), [fileId]);
  assert.equal((await send({ checkpoint: {} })).uncertain, true);
  assert.equal(calls.length, 7);
});

test("only an unambiguous ownership rejection before an ID permits switching to file upload", async t => {
  const { calls, controls, send } = fixture(t);
  controls.reject = "url_ownership_unverified";
  const sent = await send();
  assert.equal(sent.transfer, "FILE_UPLOAD");
  assert.equal(sent.publishId, fileId);
  assert.deepEqual(calls, ["probe","reserved","PULL_FROM_URL","reserved","FILE_UPLOAD","receipt","PUT",fileId]);
  controls.reject = "privacy_level_option_mismatch";
  const denied = await send({ publicationId: randomUUID() });
  assert.equal(denied.ok, false);
  assert.equal(denied.uncertain, false);
  assert.deepEqual(calls.slice(8), ["probe","reserved","PULL_FROM_URL"]);
});

test("an ambiguous INIT cannot become a second linked or file submission, even after a worker restart", async t => {
  const { calls, controls, send } = fixture(t);
  controls.timeout = true;
  assert.equal((await send()).uncertain, true);
  controls.timeout = false;
  assert.equal((await send()).uncertain, true);
  assert.deepEqual(calls, ["probe", "reserved", "PULL_FROM_URL"]);
});

test("concurrent workers and a lost receipt write cannot create two posts", async t => {
  const { calls, controls, send } = fixture(t);
  controls.failReceipt = true;
  const results = await Promise.all([send(), send()]);
  assert.equal(results.filter(r => r.publishId === linkId).length, 1);
  assert.equal((await send()).uncertain, true);
  assert.deepEqual(calls, ["probe", "reserved", "PULL_FROM_URL", linkId]);
});

test("lost file PUT acknowledgement follows the existing ID without enabling another submission", async t => {
  const { calls, controls, send } = fixture(t);
  controls.proxy = 503;
  controls.putStatus = 403;
  controls.status = "PROCESSING_UPLOAD";
  const result = await send();
  assert.equal(result.status?.pending, true);
  assert.equal(result.publishId, fileId);
  assert.equal((await send()).publishId, fileId);
  assert.deepEqual(calls, ["probe", "reserved", "FILE_UPLOAD", "receipt", "PUT", fileId, fileId]);
});

test("no transfer when the owner, object or reservation cannot be verified", async t => {
  const { calls, controls, send } = fixture(t);
  assert.equal((await send({userId: randomUUID()})).ok, false);
  controls.unavailable = true;
  assert.equal((await send()).ok, false);
  controls.unavailable = false;
  for (const proxy of [404, 409, 412, 416]) {
    controls.proxy = proxy;
    assert.equal((await send()).ok, false);
  }
  assert.deepEqual(calls, ["probe", "probe", "probe", "probe"]);
});

test("failed asynchronous download stays failed until an explicit, idempotent retry", async t => {
  const { calls, controls, send } = fixture(t);
  controls.status = "FAILED";
  const failed = await send();
  assert.equal(failed.ok, false);
  assert.equal(failed.publishId, linkId);
  controls.status = "PUBLISH_COMPLETE";
  const retry = { retryOf: linkId };
  assert.equal((await send(retry)).status?.complete, true);
  assert.equal((await send(retry)).status?.complete, true);
  assert.equal(calls.filter(c => c === "PULL_FROM_URL").length, 2);
  assert.ok(!calls.includes("FILE_UPLOAD"));
});
