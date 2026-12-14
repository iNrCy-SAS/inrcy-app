import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import {
  api, dailymotionConfig, exchangeToken, parseReference, profileUrl, uploadVideo, videoMetadata, videoStats, videoStatus,
} from "../../lib/dailymotion/protocol.ts";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";

const source = "https://media.example.test/source.mp4";
const post = { accountId: "account-a", title: "Test", text: "", dailymotionForKids: false,
  mediaKind: "video" as const, mediaUrls: [source] };
const callback = "/api/integrations/dailymotion/callback";
const env = { NODE_ENV: "production" as const, DAILYMOTION_CLIENT_ID: "fixture-client", DAILYMOTION_CLIENT_SECRET: "fixture-secret",
  DAILYMOTION_REDIRECT_URI: "https://app.example.test" + callback, INRCY_CREDENTIALS_SECRET: Buffer.alloc(32, 4).toString("base64") };

test("configuration accepts the exact registered redirect, HTTP only for local development", () => {
  const local = { ...env, DAILYMOTION_REDIRECT_URI: "http://localhost:3000" + callback };
  assert.ok(dailymotionConfig(env));
  assert.equal(dailymotionConfig(local), null);
  assert.ok(dailymotionConfig({ ...local, NODE_ENV: "development" }));
  for (const uri of ["http://app.example.test" + callback, env.DAILYMOTION_REDIRECT_URI + "?state=override",
    "https://user@app.example.test" + callback, "https://app.example.test/dashboard"]) {
    assert.equal(dailymotionConfig({ ...env, NODE_ENV: "development", DAILYMOTION_REDIRECT_URI: uri }), null);
  }
  assert.equal(dailymotionConfig({ ...env, INRCY_CREDENTIALS_SECRET: "broken" }), null);
});

test("scopes and token lifetime must allow durable delegated access", async t => {
  const cfg = dailymotionConfig(env)!;
  const mock = { access_token: "at", refresh_token: "rt", expires_in: 3600, scope: "userinfo" };
  t.mock.method(globalThis, "fetch", async () => Response.json(mock));
  await assert.rejects(exchangeToken(cfg, { code: "fixture" }), /permission_required/);
  mock.scope = "manage_videos";
  mock.expires_in = 0;
  await assert.rejects(exchangeToken(cfg, { code: "fixture" }), /token_failed/);
  mock.expires_in = 3600;
  mock.refresh_token = "";
  await assert.rejects(exchangeToken(cfg, { code: "fixture" }), /token_failed/);
  const updated = await exchangeToken(cfg, { refresh: "original", scope: "manage_videos" });
  assert.equal(updated.refresh, "original");
});

test("refuse untrusted API and file hosts and malformed ownership references", async t => {
  const host = "https://upload-test.dailymotion.com";
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return Response.json({ url: "https://evil.example.com/files/x" });
  });
  await assert.rejects(api("token")("//other.example.com/me"), /invalid_path/);
  for (const url of [host + "/logout", host.replace("https:", "http:") + "/upload", host + ":8080/upload",
    "https://example.test@upload-test.dailymotion.com/upload", host + ".example.org/upload"]) {
    await assert.rejects(uploadVideo(async () => ({ upload_url: url }), new Blob()), /invalid_upload/);
  }
  assert.equal(calls, 0);
  await assert.rejects(uploadVideo(async () => ({ upload_url: host + "/upload" }), new Blob()), /invalid_upload/);
  assert.equal(calls, 1);
  assert.equal(profileUrl("../admin"), null);
  assert.throws(() => parseReference("xprofile", "dailymotion:xprofile:../admin"), /invalid_reference/);
});

test("audience is an explicit boolean and the title and description limits count Unicode code points", () => {
  assert.throws(() => videoMetadata({ ...post, dailymotionForKids: undefined }), /audience_required/);
  assert.throws(() => videoMetadata({ ...post, title: " " }), /title_invalid/);
  assert.throws(() => videoMetadata({ ...post, title: "A".repeat(256) }), /title_invalid/);
  assert.throws(() => videoMetadata({ ...post, text: "A".repeat(3001) }), /text_limit/);
  assert.throws(() => videoMetadata({ ...post, mediaKind: "image" }), /video_required/);
  assert.throws(() => videoMetadata({ ...post, mediaUrls: [source, source] }), /video_required/);
  const metadata = videoMetadata({ ...post, title: "😀".repeat(255), text: "İ".repeat(3000), dailymotionForKids: true,
    language: "tr-TR" });
  assert.equal(metadata.is_created_for_kids, "true");
  assert.equal(metadata.language, "tr");
  assert.equal(metadata.description, "İ".repeat(3000));
  assert.equal(videoMetadata(post).is_created_for_kids, "false");
});

test("only explicit public readiness and actual likes are counted", () => {
  const active = { published: true, private: false, status: "ready" };
  assert.equal(videoStatus(active), "published");
  assert.equal(videoStatus({ ...active, status: "waiting" }), "processing");
  assert.equal(videoStatus({ ...active, private: true }), "failed");
  assert.equal(videoStatus({ status: "deleted" }), "failed");
  assert.deepEqual(videoStats({ views_total: 123 }), {});
  assert.deepEqual(videoStats({ likes_total: -1 }), {});
  assert.deepEqual(videoStats({ likes_total: 0 }), { likes: 0 });
});

function mediaFixture() {
  const sample = "....ftypisom........";
  const data = { sample, response: () => new Response(sample), paths: [] as string[],
    video: { orientedWidth: 720, orientedHeight: 1280, durationSeconds: 8, videoCodec: "h264" } };
  const load = runtimeModules({
    "@/lib/publicMediaDownload": {
      fetchPublicMediaResponse(url: string) { assert.equal(url, source); return data.response(); },
    },
    "@/lib/mediaRules": { INR_MEDIA_VIDEO_PUBLISH_MAX_BYTES: 32 },
    "@/lib/mediaVideoNormalizer": {
      resolveVideoNormalizationFfmpegPath: async () => "fixture",
      probeVideoSource: async (params: { inputPath: string; inputOptions: string[] }) => {
        data.paths.push(params.inputPath);
        assert.ok(existsSync(params.inputPath));
        assert.deepEqual(params.inputOptions, ["-protocol_whitelist", "file,pipe", "-format_whitelist", "mov", "-enable_drefs", "0"]);
        return data.video;
      },
    },
  });
  return { data, ...load<typeof import("../../lib/dailymotion/media.ts")>("lib/dailymotion/media.ts") };
}

test("media sources are bounded even without a content length, checked and cleaned up", async () => {
  const { data, withVideo } = mediaFixture();
  const fail = async () => assert.fail("Should not upload");
  await assert.rejects(withVideo("file:///test.mp4", fail), /invalid_media/);
  data.response = () => new Response("a".repeat(33));
  await assert.rejects(withVideo(source, fail), /media_too_large/);
  data.response = () => new Response("invalid");
  await assert.rejects(withVideo(source, fail), /mp4_required/);
  data.response = () => new Response(data.sample);
  data.video.videoCodec = "";
  await assert.rejects(withVideo(source, fail), /invalid_media/);
  assert.ok(data.paths.every(path => !existsSync(path)));
});

test("multipart uses the original verified bytes and a stable digest across arbitrary chunk boundaries", async () => {
  const { data, withVideo } = mediaFixture();
  const bytes = Buffer.from(data.sample);
  data.response = () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(bytes.subarray(0, 7)); controller.enqueue(bytes.subarray(7)); controller.close(); },
  }));
  const digest = await withVideo(source, async (file, hash) => {
    assert.equal(await file.text(), data.sample);
    assert.equal(file.type, "video/mp4");
    return hash;
  });
  assert.equal(digest, createHash("sha256").update(bytes).digest("hex"));
  assert.ok(data.paths.every(path => !existsSync(path)));
});
