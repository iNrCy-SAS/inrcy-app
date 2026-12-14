import assert from "node:assert/strict";
import test from "node:test";
import { filterInrAgentLibraryVideoChannels as filter } from "../../lib/inrAgentLibraryVideo.ts";
import { VIDEO_PUBLICATION_POLICY_BY_CHANNEL } from "../../lib/videoPublicationPolicy.ts";
import type { BoosterVideoChannelKey } from "../../lib/boosterVideoSettings.ts";

const video = {
  name: "ma-video.mp4", type: "video/mp4", sizeBytes: 3000000, width: 1080, height: 1920,
  videoCodec: "h264", audioCodec: "aac", frameRate: 30, hasAudio: true,
  containerFormats: ["mp4"], pixelFormat: "yuv420p", durationSeconds: 30,
  tiktokMaxDurationSeconds: 60, tiktokAccountLimitVerified: true,
};

test("Google Business accepte 30 s, mais n’empêche pas les autres canaux au-delà", () => {
  const channels = ["gmb", "instagram", "tiktok", "facebook"] as const;
  assert.deepEqual(filter(channels, video), { channels, exclusions: [] });
  for (const seconds of [30.01, 31]) {
    const result = filter(channels, { ...video, durationSeconds: seconds });
    assert.deepEqual(result.channels, channels.slice(1));
    assert.deepEqual(result.exclusions.map(e => e.channel), ["gmb"]);
    assert.equal(result.exclusions[0].code, "video_duration_too_long");
    assert.match(result.exclusions[0].message, /Google Business.*30 secondes/);
  }
  assert.deepEqual(filter(["gmb"], { ...video, width: 480 }).channels, ["gmb"]);
  assert.deepEqual(filter(["gmb"], { ...video, width: 480, durationSeconds: 31 }).channels, []);
});

test("tous les canaux suivent la politique commune de durée, y compris les minimums", () => {
  for (const [channel, policy] of Object.entries(VIDEO_PUBLICATION_POLICY_BY_CHANNEL)) {
    const key = channel as BoosterVideoChannelKey;
    const valid = { ...video, tiktokMaxDurationSeconds: 600, youtubeLongUploadsStatus: "allowed" };
    assert.deepEqual(filter([key], valid).channels, [key], channel);
    for (const bound of [policy.minDurationSeconds, policy.maxDurationSeconds]) {
      if (!bound) continue;
      assert.deepEqual(filter([key], { ...valid, durationSeconds: bound }).channels, [key], channel);
      const durationSeconds = bound + (bound === policy.minDurationSeconds ? -0.01 : 0.01);
      assert.deepEqual(filter([key], { ...valid, durationSeconds }).channels, [], channel);
    }
  }
});

test("le compte TikTok et le statut des vidéos longues YouTube comptent séparément", () => {
  assert.deepEqual(filter(["tiktok", "bluesky"], { ...video, durationSeconds: 61 }).channels, ["bluesky"]);
  assert.deepEqual(filter(["tiktok", "linkedin"], { ...video, tiktokAccountLimitVerified: false }).channels, ["linkedin"]);
  assert.deepEqual(filter(["youtube_shorts", "facebook"], { ...video, durationSeconds: 901 }).channels, ["facebook"]);
  assert.deepEqual(filter(["youtube_shorts"], { ...video, durationSeconds: 901, youtubeLongUploadsStatus: "allowed" }).channels, ["youtube_shorts"]);
});

test("un original non vérifié ou incompatible ne part pas, même sans limite de durée", () => {
  for (const durationSeconds of [0, NaN, undefined, Infinity]) {
    assert.deepEqual(filter(["site_web","gmb"], { ...video, durationSeconds }).channels, []);
  }
  assert.deepEqual(filter(["linkedin","gmb"], { ...video, videoCodec: "hevc" }).channels, ["gmb"]);
  assert.deepEqual(filter(["x","bluesky","snapchat","facebook"], { ...video, name: "source.mov", type: "video/quicktime" }).channels, ["facebook"]);
  assert.deepEqual(filter(["pinterest", "instagram"], { ...video, durationSeconds: 2 }).channels, []);
});
