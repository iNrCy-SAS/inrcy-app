import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { publicationScheduleTextMessage } from "../../app/dashboard/booster/publier/publicationTextReview.ts";
import { durationReviewItems } from "./booster-duration-readiness-fixture.mts";

const editor = {
  selectedChannels: ["instagram", "tiktok", "pinterest", "facebook"],
  connected: { facebook: true, instagram: true, tiktok: true, pinterest: true },
  resolveChannelMediaMode: () => "images", getPublishImageKeysForChannel: () => ["one"],
  channelImageEditors: {}, imageMetaByKey: { one: {} }, getOptimizedTransform: () => ({}), pinterestBoardId: "board", pinterestBoardName: "Board",
  getReviewPostForChannel: () => ({ content: "x".repeat(2201), title: "t".repeat(101) }),
};

test("Booster blocks overlong captions, photo titles and Pin fields before immediate and scheduled sends, without blocking Facebook", () => {
  for (const purpose of ["publish", "schedule"] as const) {
    const [instagram, tiktok, pin, facebook] = durationReviewItems(null, editor, purpose);
    assert.deepEqual(instagram.blockerCodes, ["instagram_caption_too_long"]);
    assert.match(instagram.blockers[0], /Instagram.*2304\/2200/);
    assert.deepEqual(tiktok.blockerCodes, ["tiktok_title_too_long", "tiktok_caption_too_long"]);
    assert.match(tiktok.blockers[0], /TikTok.*101\/90/);
    assert.match(tiktok.blockers[1], /TikTok.*2304\/2200/);
    assert.deepEqual(pin.blockerCodes, ["pinterest_title_too_long", "pinterest_description_too_long"]);
    assert.match(pin.blockers[1], /Pinterest.*2201\/800/);
    assert.equal(facebook.publishable, true);
  }
});

test("Instagram only sends captions for feeds or Reels and an immediate Story remains independently publishable", () => {
  const selected = { ...editor, selectedChannels: ["instagram"] };
  for (const purpose of ["publish", "schedule"] as const) {
    assert.equal(durationReviewItems(null, { ...selected, instagramPublicationPlacement: "story" }, purpose)[0].publishable, true);
  }
  const combined = { ...selected, instagramStoryEnabled: true };
  const [delivery] = durationReviewItems(null, combined);
  assert.equal(delivery.publishable, true);
  assert.deepEqual(Object.keys(delivery.targetFailures), ["instagram:classic"]);
  assert.equal(delivery.targetFailures["instagram:classic"].code, "instagram_caption_too_long");
  assert.deepEqual(durationReviewItems(null, combined, "schedule")[0].blockerCodes, ["instagram_caption_too_long"]);
});

test("Booster shows X weighted overflow, checks a selected image link and ignores deselected drafts", () => {
  const [x] = durationReviewItems(null, {
    ...editor, selectedChannels: ["x"], connected: { x: true }, getReviewPostForChannel: () => ({ content: "界".repeat(141) }),
  });
  assert.deepEqual(x.blockerCodes, ["x_text_too_long"]);
  assert.match(x.blockers[0], /X.*282\/280/);
  const image = { interactions: { version: 1, items: [{ text: "Visiter notre site", linkUrl: "https://example.test/offre" }] } };
  const selected = {
    ...editor, selectedChannels: ["instagram"], imageMetaByKey: { one: image },
    getReviewPostForChannel: () => ({ content: "x".repeat(2194) }),
  };
  assert.deepEqual(durationReviewItems(null, selected)[0].blockerCodes, ["instagram_caption_too_long"]);
  assert.equal(durationReviewItems(null, { ...selected, getPublishImageKeysForChannel: () => ["two"] })[0].publishable, true);
  assert.deepEqual(durationReviewItems(null, { ...selected, selectedChannels: ["facebook"] }).map(item => item.channel), ["facebook"]);
});

test("server-side scheduling refusals expose only approved labels and counts in all ten Booster languages", () => {
  const payload = { code: "INR_AGENT_SCHEDULE_TEXT_TOO_LONG", error: "private diagnostic", issues: [
    { channel: "pinterest", field: "description", length: 801, limit: 800 },
    { channel: "tiktok", field: "title", length: 91, limit: 90 },
    { channel: "instagram", field: "caption", length: 2211, limit: 2200 },
    { channel: "x", field: "post", length: 282, limit: 280 },
    { channel: "private", field: "post", length: 100, limit: 10 },
    { channel: "tiktok", field: "caption", length: "private", limit: 10 },
  ] };
  for (const locale of ["fr-FR", "de-DE", "en-GB", "es-ES", "it-IT", "nl-NL", "pt-PT", "th-TH", "tr-TR", "zh-CN"]) {
    const messages = JSON.parse(readFileSync(new URL(`../../messages/${locale}/booster.json`, import.meta.url), "utf8")) as Record<string, string>;
    const translate = (key: string, values: Record<string, unknown>) => messages[key].replace(/\{(\w+)\}/g, (_, field) => String(values[field]));
    const message = publicationScheduleTextMessage({ payload }, translate as Parameters<typeof publicationScheduleTextMessage>[1]);
    for (const issue of payload.issues.slice(0, 4)) assert.ok(message.includes(`${issue.length}/${issue.limit}`), locale);
    assert.match(message, /Instagram/);
    assert.doesNotMatch(message, /private|diagnostic|undefined/);
  }
});
