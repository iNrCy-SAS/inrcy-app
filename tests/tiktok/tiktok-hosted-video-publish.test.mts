import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";

const accessToken = "fixture-secret-token";
const videoUrl = "https://app.inrcy.com/api/media/tiktok?video=fixture-payload.fixture-signature";
const publishId = "v_pub_url~v2.7207491698028322862";
const initUrl = "https://open.tiktokapis.com/v2/post/publish/video/init/";
const statusUrl = "https://open.tiktokapis.com/v2/post/publish/status/fetch/";
const leak = videoUrl + " " + accessToken;

function assertSafe(result: unknown) {
  assert.doesNotMatch(JSON.stringify(result), /fixture-(secret|payload|signature)|api\/media\/tiktok/);
}

function fixture(t: TestContext) {
  const events: string[] = [];
  const requests: RequestInit[] = [];
  const creator: Record<string, unknown> = {
    privacy_level_options: ["PUBLIC_TO_EVERYONE", "SELF_ONLY"], max_video_post_duration_sec: 60, extra: leak,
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
    "@/lib/tiktokHostedVideo": { isTiktokHostedVideoUrl: (url: string) => url === videoUrl },
    "@/lib/tiktokOAuth": { fetchTiktokCreatorInfo: async () => { events.push("creator"); return api.creator(); } },
  });
  const { tiktokDirectPostHostedVideo: send, fetchTiktokPublishStatus: check } =
    load<typeof import("../../lib/tiktokPublish.ts")>("lib/tiktokPublish.ts");
  const params = {
    accessToken, videoUrl, title: "Légende 🎬",
    publicationSettings: {
      privacyLevel: "PUBLIC_TO_EVERYONE", commercialContent: "both", allowComments: true,
      allowDuo: false, allowStitch: true, aiContent: true, musicUsageConfirmed: true,
    } as const,
    videoDurationSeconds: 10,
    onBeforeInit: async () => { await Promise.resolve(); events.push("claimed"); },
    onPublishId: async (id: string) => { await Promise.resolve(); events.push(id); },
  };
  return { api, creator, events, params, requests, send, check };
}

test("hosted TikTok video reserves before a single INIT and saves its ID before fetching status", async t => {
  const { events, params, requests, send } = fixture(t);
  const result = await send(params);
  assert.deepEqual(events, ["creator", "claimed", initUrl, publishId, statusUrl]);
  assert.equal(requests[0].method, "POST");
  for (const request of requests) {
    assert.equal(request.redirect, "error");
    assert.ok(request.signal);
    assert.equal(request.cache, "no-store");
    assert.equal(new Headers(request.headers).get("authorization"), "Bearer " + accessToken);
  }
  assert.deepEqual(JSON.parse(String(requests[0].body)), {
    source_info: { source: "PULL_FROM_URL", video_url: videoUrl },
    post_info: {
      title: params.title, privacy_level: "PUBLIC_TO_EVERYONE", disable_comment: false, disable_duet: true,
      disable_stitch: false, is_aigc: true, brand_content_toggle: true, brand_organic_toggle: true,
    },
  });
  assert.deepEqual(JSON.parse(String(requests[1].body)), { publish_id: publishId });
  assert.equal(result.ok, true);
  assert.equal(result.publishId, publishId);
  assert.equal(result.status?.pending, true);
  assert.equal(result.status?.downloadedBytes, 4096);
  assertSafe(result);
});

test("hosted TikTok video validates link, creator, settings, duration and lock before posting", async t => {
  const { api, creator, events, params, send } = fixture(t);
  for (const url of ["https://example.org", videoUrl + "x", videoUrl.replace("?video", "?private_video")]) {
    assert.equal((await send({ ...params, videoUrl: url })).ok, false);
  }
  assert.deepEqual(events, []);
  for (const change of [{ comment_disabled: true }, { stitch_disabled: true }, { max_video_post_duration_sec: 5 }]) {
    api.creator = async () => ({ ...creator, ...change });
    await assert.rejects(send(params));
  }
  api.creator = async () => creator;
  for (const change of [{ privacyLevel: "other" }, { musicUsageConfirmed: false }, { commercialContent: undefined }]) {
    await assert.rejects(send({ ...params, publicationSettings: { ...params.publicationSettings, ...change } }));
  }
  await assert.rejects(send({ ...params, onBeforeInit: async () => { throw new Error("reserved"); } }), /reserved/);
  api.creator = async () => { throw new Error(leak); };
  const result = await send(params);
  assert.equal(result.ok, false);
  assertSafe(result);
  api.creator = async () => { throw Object.assign(new Error(leak), { code: "access_token_invalid" }); };
  const reconnect = await send(params);
  assert.match(reconnect.error || "", /reconnecter/i);
  assertSafe(reconnect);
  assert.deepEqual(events, Array(9).fill("creator"));
});

test("video requires the creator's actual duration limit before reserving or initializing a post", async t => {
  const { creator, events, params, send } = fixture(t);
  delete creator.max_video_post_duration_sec;
  await assert.rejects(send(params), /limite de durée TikTok/);
  for (const limit of [null, 0, -1, 10.5, 2 ** 31, Infinity, NaN, true, [90], "", "bad", "0x60", "1e2"]) {
    creator.max_video_post_duration_sec = limit;
    await assert.rejects(send(params), /limite de durée TikTok/);
  }
  creator.max_video_post_duration_sec = 9;
  await assert.rejects(send(params), /trop longue/);
  assert.ok(events.every(event => event === "creator"));
  for (const limit of [10, "10"]) {
    creator.max_video_post_duration_sec = limit;
    events.length = 0;
    assert.equal((await send(params)).ok, true);
    assert.deepEqual(events, ["creator", "claimed", initUrl, publishId, statusUrl]);
  }
});

test("only explicit TikTok URL ownership refusal without any ID permits fallback", async t => {
  const { api, events, params, send } = fixture(t);
  for (const [status, code, rejected] of [
    [400, "url_ownership_unverified", true], [403, "url_ownership_unverified", true],
    [400, "invalid_param", false], [401, "access_token_invalid", false], [403, "privacy_level_option_mismatch", false],
    [429, "rate_limit_exceeded", false],
  ] as const) {
    events.length = 0;
    api.init = async () => Response.json({ error: { code, message: leak }, data: {} }, { status });
    const result = await send(params);
    assert.equal(result.ok, false);
    assert.equal(result.linkRejected, rejected);
    assert.equal(result.uncertain, false);
    assert.doesNotMatch(result.error || "", /_|photos/i);
    assertSafe(result);
    assert.deepEqual(events, ["creator", "claimed", initUrl]);
  }
});

test("uncertain INIT never causes another send, provider text or signed link disclosure", async t => {
  const { api, events, params, send } = fixture(t);
  for (const init of [
    async () => Response.json({ error: { code: "url_ownership_unverified", message: leak } }, { status: 503 }),
    async () => Response.json({ error: { code: "url_ownership_unverified" }, data: { publish_id: "fixture-signature" } }, { status: 403 }),
    async () => Response.json({ data: { publish_id: accessToken } }),
    async () => Response.json({ data: { publish_id: videoUrl } }),
    async () => Response.json({ error: { code: "ok" } }),
    async () => new Response("broken"),
    async () => { throw new Error(leak); },
  ]) {
    events.length = 0;
    api.init = init;
    const result = await send(params);
    assert.equal(result.ok, false);
    assert.equal(result.uncertain, true);
    assert.equal(result.linkRejected, false);
    assertSafe(result);
    assert.deepEqual(events, ["creator", "claimed", initUrl]);
  }
});

test("a received ID takes priority over an inconsistent HTTP error, storage or status failure", async t => {
  const { api, params, events, send } = fixture(t);
  api.init = async () => Response.json({ error: { code: "url_ownership_unverified" }, data: { publish_id: publishId } }, { status: 403 });
  api.status = async () => { throw new Error(leak); };
  const result = await send({ ...params, onPublishId: async id => { events.push(id); throw new Error(leak); } });
  assert.deepEqual(events, ["creator", "claimed", initUrl, publishId, statusUrl]);
  assert.equal(result.publishId, publishId);
  assert.ok(!result.linkRejected);
  assert.equal(result.ok, true);
  assert.equal(result.status?.statusFetchFailed, true);
  assert.equal(result.status?.pending, true);
  assertSafe(result);
});

test("hosted video follow-up exposes only confirmed TikTok links, precise post IDs and safe failure details", async t => {
  const { api, check, events, params, send } = fixture(t);
  api.status = async () => Response.json({ data: { status: "FAILED", fail_reason: "video_pull_failed", video_url: videoUrl, publicaly_available_post_id: [leak] } });
  const result = await send(params);
  assert.equal(result.ok, false);
  assert.equal(result.status?.failed, true);
  assert.match(result.error || "", /télécharger/);
  assert.ok(!result.linkRejected);
  assertSafe(result);
  api.status = async () => Response.json({ data: { status: "SUCCESS", share_url: videoUrl } });
  const unconfirmed = await check(accessToken, publishId);
  assertSafe(unconfirmed);
  assert.equal(unconfirmed.pending, true);
  const postId = "7207491698028322862";
  const shareUrl = "https://www.tiktok.com/@studio/video/" + postId;
  api.status = async () => new Response('{"data":{"status":"PUBLISH_COMPLETE","share_url":"' + shareUrl +
    '","publicaly_available_post_id":[' + postId + '],"video_url":"' + videoUrl + '"}}');
  const confirmed = await check(accessToken, publishId);
  assert.equal(confirmed.complete, true);
  assert.equal(confirmed.shareUrl, shareUrl);
  assert.deepEqual(confirmed.publiclyAvailablePostIds, [postId]);
  assertSafe(confirmed);
  assert.deepEqual(events, ["creator", "claimed", initUrl, publishId, statusUrl, statusUrl, statusUrl]);
});
