import assert from "node:assert/strict";
import test from "node:test";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";
import { validatePremiumSocialPost } from "../../lib/premiumSocialPolicy.ts";
import { groupPublicationVideoSources, inrAgentChannelMediaSelection } from "../../lib/inrAgentChannelMedia.ts";
import { normalizeBoosterPublicationChannels } from "../../lib/boosterPublicationPolicy.ts";
import { preparedAgentChannelUsingExistingMedia } from "../../lib/inrAgentNewPublicationChannel.ts";
import { inrAgentManualPublishCreditBudget } from "../../lib/inrAgentManualCreditPolicy.ts";

const video = { accountId: "pro", mediaKind: "video" as const, mediaUrls: ["https://example.invalid/clip.mp4"],
  title: "Visite de l’atelier", dailymotionForKids: false, text: "" };
const load = runtimeModules({
  "@/lib/activityCatalog": {}, "@/lib/activitySectors": {}, "@/lib/inrAgentActions": {},
  "@/lib/mediaWorkspaceConsumption": {}, "@/lib/supabaseAdmin": {},
});

test("Dailymotion needs a single video, explicit audience and a separate title", () => {
  assert.deepEqual(normalizeBoosterPublicationChannels(["bluesky", "dailymotion", "dailymotion", "snapchat"]).channels,
    ["bluesky", "dailymotion", "snapchat"]);
  for (const dailymotionForKids of [true, false]) assert.equal(validatePremiumSocialPost("dailymotion", { ...video, dailymotionForKids }), null);
  assert.equal(validatePremiumSocialPost("dailymotion", { ...video, dailymotionForKids: undefined }), "dailymotion_audience_required");
  assert.equal(validatePremiumSocialPost("dailymotion", { ...video, title: "  " }), "dailymotion_title_invalid");
  assert.equal(validatePremiumSocialPost("dailymotion", { ...video, title: "a".repeat(256) }), "dailymotion_title_invalid");
  assert.equal(validatePremiumSocialPost("dailymotion", { ...video, text: "é".repeat(3001) }), "dailymotion_text_limit");
  assert.equal(validatePremiumSocialPost("dailymotion", { ...video, title: "é".repeat(255), text: "é".repeat(3000) }), null);
  assert.equal(validatePremiumSocialPost("dailymotion", { ...video, mediaKind: "image" }), "dailymotion_video_required");
  assert.equal(validatePremiumSocialPost("dailymotion", { ...video, mediaUrls: [...video.mediaUrls, ...video.mediaUrls] }), "dailymotion_video_required");
});

test("Dailymotion does not consume image credits and the preview matches the final description", () => {
  assert.equal(inrAgentManualPublishCreditBudget({ kind: "image", imageCount: 3, channels: ["dailymotion"] }), 0);
  assert.equal(preparedAgentChannelUsingExistingMedia({ channel: "dailymotion", post: {}, payload: {}, imageAssets: [{ kind: "image" }] }).mediaModeByChannel, "none");
  const { getBoosterPublicationTextPreview } = load<typeof import("../../lib/boosterPublicationTextPreview.ts")>("lib/boosterPublicationTextPreview.ts");
  const preview = getBoosterPublicationTextPreview("dailymotion", { title: "Titre", content: "Visite", ctaMode: "none", hashtags: ["atelier"] });
  assert.equal(preview.text, "Visite\n\n#atelier");
  assert.equal(preview.count, Array.from(preview.text).length);
  assert.equal(preview.max, 3000);
});

test("a silent Snapchat story stays silent through drafting, scheduling and publishing", () => {
  const draft = load<typeof import("../../app/api/agent/actions/actionPublishDraft.foundations.ts")>("app/api/agent/actions/actionPublishDraft.foundations.ts");
  const policy = load<typeof import("../../lib/inrAgentSchedulePolicy.ts")>("lib/inrAgentSchedulePolicy.ts");
  const { channelMediaReadiness } = load<typeof import("../../lib/inrAgentPublicationPreparationPolicy.ts")>("lib/inrAgentPublicationPreparationPolicy.ts");
  const { createPublishNowPostResolver } = load<typeof import("../../app/api/booster/publish-now/publishNow.channel-context.ts")>("app/api/booster/publish-now/publishNow.channel-context.ts");
  const other = { title: "Ailleurs", content: "À ne pas recopier 🔔", cta: "Cliquez", hashtags: ["photo"] };
  for (const channel of ["snapchat", "dailymotion"] as const) {
    assert.equal(draft.publishChannelRequiresMedia(channel), true);
    assert.equal(channelMediaReadiness(channel, null).ready, false);
    const post = { title: "Titre vidéo", content: "", cta: "" };
    assert.equal(draft.cleanBoosterPost({ ...post, text: "ancien contenu" }, other.content, channel).content, "");
    assert.equal(policy.ensurePublishablePost(policy.normalizePost(post), other.content, channel).content, "");
    const resolved = createPublishNowPostResolver({ post: other, postByChannel: { [channel]: post } })(channel);
    assert.equal(resolved.content, "");
    assert.deepEqual(resolved.hashtags, []);
    assert.equal(resolved.cta, "");
  }
  assert.equal(policy.isImageRequiredChannel("snapchat"), true);
  assert.equal(policy.isVideoOnlyChannel("dailymotion"), true);
  assert.equal(policy.isVideoOnlyChannel("snapchat"), false);
});

test("mixed drafts, silent selections and ghost mode never take another channel’s media", () => {
  const media = inrAgentChannelMediaSelection({ hasImages: true, hasVideo: true, ghostThreads: true,
    payload: { videoByChannel: { snapchat: null, dailymotion: { storagePath: "a/clip.mp4" } },
      mediaModeByChannel: { threads: "video", bluesky: "none", snapchat: "video" },
      publishPayload: { videoByChannel: { snapchat: { id: "stale" } }, mediaModeByChannel: { instagram: "images" } } } });
  assert.deepEqual(media("threads"), { mode: "none", video: false, images: false });
  assert.deepEqual(media("bluesky"), { mode: "none", video: false, images: false });
  assert.deepEqual(media("instagram"), { mode: "images", video: false, images: true });
  assert.deepEqual(media("snapchat"), { mode: "video", video: false, images: false });
  assert.deepEqual(media("dailymotion"), { mode: "video", video: true, images: false });
});

test("the durable request preserves the exact video and false audience, while a strict workspace remains authoritative", () => {
  const { buildDurablePreparationInput } = load<typeof import("../../lib/boosterPublicationIngress.ts")>("lib/boosterPublicationIngress.ts");
  const original = { name: "same.mp4", storagePath: "a/1.mp4" };
  const alternate = { name: "same.mp4", storagePath: "a/2.mp4" };
  const body = buildDurablePreparationInput({ video: original, videoByChannel: { dailymotion: alternate, snapchat: original }, dailymotionForKids: false });
  assert.equal(body.dailymotionForKids, false);
  const channels = ["instagram", "dailymotion", "snapchat"];
  const groups = groupPublicationVideoSources({ channels, body, useChannelSources: true });
  assert.deepEqual(groups.map(group => group.channels), [["instagram", "snapchat"], ["dailymotion"]]);
  assert.deepEqual(groups.map(group => group.body.video), [original, alternate]);
  assert.equal(groupPublicationVideoSources({ channels, body, useChannelSources: false }).length, 1);
});

test("encoding reconciliation is account-scoped, conditional, and never makes a second publication", async () => {
  for (const status of ["processing", "failed", "published", "race"] as const) {
    const stored = { publication_id: "publication", attemptedChannels: ["bluesky", "dailymotion"], results: {
      bluesky: { ok: true }, dailymotion: { ok: true, pending: true, status: "processing", external_id: "dailymotion:abc:xyz" } } };
    let saved: Record<string, unknown> | undefined;
    const writes: unknown[] = [];
    const scope: unknown[] = [];
    const run = runtimeModules({
      "@/lib/mediaWorkspaceConsumption": {},
      "@/lib/socialChannelRelease": { isChannelReleased: () => true },
      "@/lib/dailymotion": { getDailymotionPostStatus(account: string, receipt: string) {
        assert.equal(account, "account"); assert.equal(receipt, "dailymotion:abc:xyz"); return status === "race" ? "published" : status;
      } },
      "@/lib/supabaseAdmin": { supabaseAdmin: {
        from() { return {
          select() { return this; }, eq(key: string, value: string) { scope.push([key, value]); return this; },
          update(value: unknown) { writes.push(value); return this; }, maybeSingle() { return { data: { payload: stored } }; },
        }; },
        rpc(name: string, args: Record<string, unknown>) {
          assert.equal(name, "inrsend_compare_and_swap_event_payload");
          assert.equal(args.p_user_id, "account"); assert.equal(args.p_expected_payload, stored);
          saved = args.p_next_payload as Record<string, unknown>; return { data: status !== "race" };
        },
      } },
    });
    const check = run<typeof import("../../lib/inrsend/premiumSocialStatus.ts")>("lib/inrsend/premiumSocialStatus.ts");
    assert.equal(check.pendingDailymotionReceipt({ results: { dailymotion: { ...stored.results.dailymotion, deleted: true } } }), null);
    await check.reconcilePremiumSocialReceipts("account", "event");
    assert.deepEqual(scope[0], ["user_id", "account"]);
    assert.equal(writes.length, status === "processing" || status === "race" ? 0 : 1);
    if (status === "processing") assert.equal(saved, undefined);
    else assert.deepEqual(saved?.channels, status === "failed" ? ["bluesky"] : ["bluesky", "dailymotion"]);
  }
});
