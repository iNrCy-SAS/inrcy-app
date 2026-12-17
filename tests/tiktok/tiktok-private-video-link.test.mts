import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";

const accessToken = "fixture-secret-token";
const videoUrl = "https://app.inrcy.com/api/media/tiktok?private_video=fixture-payload.fixture-signature";
const publishId = "v_pub_url~v2.7207491698028322862";
const initUrl = "https://open.tiktokapis.com/v2/post/publish/video/init/";
const statusUrl = "https://open.tiktokapis.com/v2/post/publish/status/fetch/";
const settings = {
  privacyLevel: "SELF_ONLY", commercialContent: "self", allowComments: false,
  allowDuo: false, allowStitch: false, aiContent: true, musicUsageConfirmed: true,
} as const;
const leak = `${videoUrl} ${accessToken}`;
function assertSafe(result: unknown) {
  assert.doesNotMatch(JSON.stringify(result), /private_video|fixture-(secret|payload|signature)|api\/media\/tiktok/);
}

function fixture(t: TestContext) {
  const events: string[] = [];
  const requests: RequestInit[] = [];
  const creator: Record<string, unknown> = {
    creator_username: "InRCy", privacy_level_options: ["SELF_ONLY"], max_video_post_duration_sec: 60,
    extra: leak,
  };
  const api = {
    creator: async () => creator,
    init: async () => Response.json({ data: { publish_id: publishId, video_url: videoUrl }, error: { code: "ok" } }),
    status: async () => Response.json({ data: { status: "PROCESSING_DOWNLOAD", downloaded_bytes: 4096, share_url: videoUrl } }),
  };
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async (input, init) => {
    events.push(String(input));
    requests.push(init ?? {});
    if (input === initUrl) return api.init();
    if (input === statusUrl) return api.status();
    throw new Error("Unexpected request");
  };
  const load = runtimeModules({
    "@/lib/tiktokPrivateVideoMedia": { isPrivateVideoUrl: (url: string) => url === videoUrl },
    "@/lib/tiktokOAuth": { fetchTiktokCreatorInfo: async () => { events.push("creator"); return api.creator(); } },
  });
  const { tiktokDirectPostPrivateVideoLink: send } = load<typeof import("../../lib/tiktokPublish.ts")>("lib/tiktokPublish.ts");
  const params = {
    accessToken, videoUrl, title: "Test privé", publicationSettings: settings, videoDurationSeconds: 10,
    expectedUsername: " @Inrcy ", onAccepted: async (id: string) => { await Promise.resolve(); events.push(id); },
  };
  return { api, creator, events, params, requests, send };
}

test("private TikTok pilot sends exactly one INIT and persists acceptance before checking status", async t => {
  const { events, params, requests, send } = fixture(t);
  const result = await send(params);
  assert.deepEqual(events, ["creator", initUrl, publishId, statusUrl]);
  assert.equal(requests[0].method, "POST");
  assert.equal(requests[0].redirect, "error");
  assert.equal(new Headers(requests[0].headers).get("authorization"), `Bearer ${accessToken}`);
  assert.deepEqual(JSON.parse(String(requests[0].body)), {
    source_info: { source: "PULL_FROM_URL", video_url: videoUrl },
    post_info: {
      title: params.title, privacy_level: "SELF_ONLY", disable_comment: true, disable_duet: true,
      disable_stitch: true, is_aigc: true, brand_content_toggle: false, brand_organic_toggle: true,
    },
  });
  assert.deepEqual(JSON.parse(String(requests[1].body)), { publish_id: publishId });
  assert.equal(result.ok, true);
  assert.equal(result.publishId, publishId);
  assert.equal(result.status?.pending, true);
  assert.equal(result.status?.downloadedBytes, 4096);
  assertSafe(result);
});

test("private pilot refuses changed settings and invalid media before contacting TikTok", async t => {
  const { events, params, send } = fixture(t);
  for (const change of [
    { privacyLevel: "PUBLIC_TO_EVERYONE" }, { aiContent: false }, { musicUsageConfirmed: false },
    { commercialContent: "none" as const }, { allowComments: true }, { allowStitch: true }, { allowDuo: true },
  ]) {
    assert.equal((await send({ ...params, publicationSettings: { ...settings, ...change } })).ok, false);
  }
  for (const url of [videoUrl.replace("https:", "http:"), videoUrl.replace("app.inrcy.com", "example.org"), videoUrl + "x"]) {
    const result = await send({ ...params, videoUrl: url });
    assert.equal(result.ok, false);
    assertSafe(result);
  }
  assert.deepEqual(events, []);
});

test("creator identity, available visibility and duration are rechecked on every attempt", async t => {
  const { api, creator, events, params, send } = fixture(t);
  for (const change of [
    { creator_username: "inrcy2" }, { creator_username: undefined, creator_nickname: "InRCy" },
    { privacy_level_options: [] }, { privacy_level_options: ["PUBLIC_TO_EVERYONE"] },
    { max_video_post_duration_sec: 5 },
  ]) {
    api.creator = async () => ({ ...creator, ...change });
    assert.equal((await send(params)).ok, false);
  }
  api.creator = async () => { throw new Error(leak); };
  const result = await send(params);
  assert.equal(result.ok, false);
  assertSafe(result);
  assert.deepEqual(events, Array(6).fill("creator"));
});

test("INIT failures never trigger another INIT, a fallback, an acceptance callback or leaked diagnostics", async t => {
  const { api, events, params, send } = fixture(t);
  for (const init of [
    async () => Response.json({ error: { code: "internal_error", message: leak } }, { status: 503 }),
    async () => Response.json({ data: { publish_id: publishId }, error: { code: leak } }),
    async () => Response.json({ data: {}, error: { code: "ok" } }),
    async () => Response.json({ data: { publish_id: videoUrl }, error: { code: "ok" } }),
    async () => Response.json({ data: { publish_id: accessToken }, error: { code: "ok" } }),
    async () => { throw new Error(leak); },
  ]) {
    events.length = 0;
    api.init = init;
    const result = await send(params);
    assert.equal(result.ok, false);
    assertSafe(result);
    assert.deepEqual(events, ["creator", initUrl]);
  }
});

test("acceptance persistence failure preserves the publish ID and stops before status", async t => {
  const { events, params, send } = fixture(t);
  const result = await send({ ...params, onAccepted: async () => { throw new Error(leak); } });
  assert.equal(result.ok, false);
  assert.equal(result.publishId, publishId);
  assertSafe(result);
  assert.deepEqual(events, ["creator", initUrl]);
});

test("private status responses expose neither the signed URL nor provider text, even on failure", async t => {
  const { api, events, params, send } = fixture(t);
  for (const state of ["FAILED", "PUBLISH_COMPLETE", "STATUS_FETCH_ERROR"]) {
    events.length = 0;
    api.status = async () => state === "STATUS_FETCH_ERROR"
      ? Response.json({ error: { code: leak, message: leak } }, { status: 500 })
      : Response.json({ data: { status: state, fail_reason: leak, video_url: videoUrl, post_ids: [leak] } });
    const result = await send(params);
    assert.equal(result.ok, state !== "FAILED");
    assert.equal(result.status?.status, state);
    assert.equal(result.status?.pending, state === "STATUS_FETCH_ERROR");
    assert.equal(result.status?.complete, state === "PUBLISH_COMPLETE");
    assertSafe(result);
    assert.deepEqual(events, ["creator", initUrl, publishId, statusUrl]);
  }
});
