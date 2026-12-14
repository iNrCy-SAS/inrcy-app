import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { filterInrAgentPublicationChannels, pendingInrAgentPublicationChannels, selectedInrAgentPublicationChannels, preparedInrAgentPublicationChannels, unvalidatedInrAgentPublicationChannels, withInrAgentPublicationChannelReview, withInrAgentPublicationChannelSelection } from "../../lib/inrAgentPublicationChannelSelection.ts";
import { buildScheduledPublicationRequest } from "../../lib/inrAgentScheduledPublication.ts";
import { runtimeModules } from "./runtime-module-loader.mts";

const originalVideo = {
  id: "original", storagePath: "users/account/video/2026/long.mp4", bucket: "inrcy-pro-media",
  kind: "video", mimeType: "video/mp4", duration: 180, size: 5_000_000,
};
const shortVideo = { ...originalVideo, id: "replacement", storagePath: "users/account/video/2026/short.mp4", duration: 12 };
const preflight = {
  mediaChoice: "libraryVideo", video: originalVideo, mediaAsset: originalVideo,
  videoChannelExclusionSource: { storagePath: originalVideo.storagePath, bucket: originalVideo.bucket },
  videoChannelExclusions: [
    { channel: "instagram", code: "too_long", message: "Trop longue" },
    { channel: "youtube_shorts", code: "unsupported", message: "Format incompatible" },
  ],
  autoDisabledChannels: ["instagram", "youtube_shorts"],
  selectedChannels: ["facebook"], postByChannel: { facebook: { title: "Atelier", content: "Visite" } },
};

test("video exclusions survive alias selection, revalidation, a stale plan and cron channel overrides", () => {
  const stale = ["facebook", "instagram", "youtube"];
  const rechecked = withInrAgentPublicationChannelSelection(preflight, stale, stale);
  assert.deepEqual(filterInrAgentPublicationChannels(rechecked, stale), ["facebook"]);
  assert.deepEqual(selectedInrAgentPublicationChannels(rechecked, stale), ["facebook"]);
  const awaiting = { ...rechecked, publicationChannelSelection: {
    version: 1, availableChannels: stale, pendingChannels: ["instagram"], unvalidatedChannels: ["youtube_shorts"],
  } };
  assert.deepEqual(pendingInrAgentPublicationChannels(awaiting), []);
  assert.deepEqual(unvalidatedInrAgentPublicationChannels(awaiting), []);
  const payload = { retainedPublicationPayload: rechecked, publishPayload: { channels: stale, video: originalVideo } };
  const request = buildScheduledPublicationRequest({ id: "scheduled", channels: stale, payload });
  assert.deepEqual(request?.body.channels, ["facebook"]);
  assert.deepEqual(request?.body.selectedChannels, ["facebook"]);
  assert.equal(buildScheduledPublicationRequest({ id: "disabled-only", channels: ["instagram"], payload }), null);
});

test("a replacement only lifts the restriction on that channel, and removing the video cannot send text alone", () => {
  const stale = ["facebook", "instagram", "youtube_shorts"];
  const edited = { ...preflight, videoByChannel: { instagram: shortVideo } };
  assert.deepEqual(filterInrAgentPublicationChannels(edited, stale), ["facebook", "instagram"]);
  for (const video of [{ ...originalVideo, id: "new", url: "https://example.test/other.mp4" }, null, {}]) {
    assert.deepEqual(filterInrAgentPublicationChannels({ ...preflight, videoByChannel: { instagram: video } }, stale), ["facebook"]);
  }
  assert.deepEqual(filterInrAgentPublicationChannels({ ...preflight, video: null }, stale), []);
  assert.deepEqual(filterInrAgentPublicationChannels({ ...preflight, videoByChannel: { facebook: null } }, stale), []);
  assert.deepEqual(filterInrAgentPublicationChannels({ ...preflight, mediaModeByChannel: { facebook: "none" } }, stale), []);
  assert.deepEqual(filterInrAgentPublicationChannels({ autoDisabledChannels: ["facebook"] }, ["facebook"]), ["facebook"]);
});

test("the schedule builder preserves source-specific exclusions through per-date projection and cron", async () => {
  const load = runtimeModules({
    "@/lib/supabaseAdmin": { supabaseAdmin: {} }, "@/lib/inrAgentActions": {},
    "@/lib/boosterCtaPreferences": { normalizeCtaPhone: () => "", normalizeCtaWebsiteUrl: () => "" },
    "@/lib/inrAgentMediaPreparation": {}, "@/lib/inrAgentMediaFormatGeneration": {},
    "@/lib/scheduledPublicationMediaSnapshot": { getScheduledPublicationMediaWorkspaceId: () => "" },
    "@/lib/metaChannelRolloutServer": {}, "@/lib/storageContentUrl": { buildAbsoluteStorageContentUrl: () => "/private" },
    "@/app/api/booster/publish-now/publishNow.foundations": { normalizeTiktokPublicationSettings: () => null },
  });
  const { buildScheduledPayload } = load<typeof import("../../lib/inrAgentSchedulePayloadBuilder.ts")>("lib/inrAgentSchedulePayloadBuilder.ts");
  const { publicationPayloadForChannels } = load<typeof import("../../lib/inrAgentSchedulePolicy.ts")>("lib/inrAgentSchedulePolicy.ts");
  const stale = ["facebook", "instagram", "youtube_shorts"];
  const action = {
    id: "action", targetTool: "booster", actionType: "publication", automationKey: "publish",
    payload: { ...preflight, selectedChannels: stale, editorialPlan: { channels: stale } },
    targetChannels: stale, imageAssets: [originalVideo],
  } as unknown as Parameters<typeof buildScheduledPayload>[0];
  const built = await buildScheduledPayload(action, "account");
  assert.equal(built.actionType, "publication");
  assert.deepEqual(built.channels, ["facebook"]);
  const projected = publicationPayloadForChannels(built.payload, ["facebook"]);
  assert.deepEqual(projected.videoChannelExclusions, preflight.videoChannelExclusions);
  assert.deepEqual(projected.videoChannelExclusionSource, preflight.videoChannelExclusionSource);
  assert.deepEqual((projected.publishPayload as Record<string, unknown>).autoDisabledChannels, preflight.autoDisabledChannels);
  const request = buildScheduledPublicationRequest({ id: "cron", channels: stale, payload: projected });
  assert.deepEqual(request?.body.channels, ["facebook"]);
  const removed = { ...action, payload: { ...preflight, video: null } };
  await assert.rejects(buildScheduledPayload(removed, "account"), /au moins un canal/);
});

test("the channel confirmation endpoint checks the stored, account-scoped video before the atomic selection RPC", async () => {
  let saves = 0;
  let payload: Record<string, unknown> = preflight;
  const tables: string[] = [];
  const load = runtimeModules({
    "next/server": { NextResponse: { json: Response.json.bind(Response) } },
    "@/lib/inrAgentActions": {}, "@/lib/inrAgentScheduledActions": {},
    "@/app/api/booster/publish-now/publishNow.foundations": {},
    "@/lib/supabaseAdmin": { supabaseAdmin: {
      from(table: string) {
        tables.push(table);
        const filters: Record<string, unknown> = {};
        return {
          select() { return this; }, eq(key: string, value: unknown) { filters[key] = value; return this; },
          maybeSingle() { assert.deepEqual(filters, { user_id: "account", id: "target" }); return { data: { payload } }; },
        };
      },
      rpc: () => { saves++; return { data: { outcome: "saved" } }; },
    } },
  });
  const { saveAgentPublicationChannels } = load<typeof import("../../lib/inrAgentPublicationChannelSelectionServer.ts")>("lib/inrAgentPublicationChannelSelectionServer.ts");
  const options = { userId: "account", actorAuthUserId: "actor", channels: ["facebook", "instagram"], confirmPending: true, expectedUpdatedAt: new Date().toISOString() };
  assert.equal((await saveAgentPublicationChannels({ ...options, actionId: "target" })).status, 409);
  payload = { retainedPublicationPayload: preflight, publishPayload: { video: originalVideo } };
  assert.equal((await saveAgentPublicationChannels({ ...options, scheduledActionId: "target" })).status, 409);
  assert.equal(saves, 0);
  assert.deepEqual(tables, ["inr_agent_actions", "inr_agent_scheduled_actions"]);
  payload = { ...preflight, videoByChannel: { instagram: shortVideo } };
  assert.equal((await saveAgentPublicationChannels({ ...options, actionId: "target" })).status, 200);
  assert.equal(saves, 1);
});

test("unchecking and rechecking retain every prepared text and media", () => {
  const original = { selectedChannels: ["site_web", "instagram"], channels: ["site_web", "instagram"], postByChannel: { instagram: { content: "Keep this caption" } }, imagesByChannel: { instagram: [{ id: "original-image" }] }, videoByChannel: { instagram: { id: "original-video" } } };
  const unchecked = withInrAgentPublicationChannelSelection(original, original.channels, ["site_web"]);
  assert.deepEqual(filterInrAgentPublicationChannels(unchecked, original.channels), ["site_web"]);
  assert.equal(unchecked.postByChannel, original.postByChannel);
  assert.equal(unchecked.imagesByChannel, original.imagesByChannel);
  assert.equal(unchecked.videoByChannel, original.videoByChannel);
  const restored = withInrAgentPublicationChannelSelection(unchecked, original.channels, original.channels);
  assert.deepEqual(filterInrAgentPublicationChannels(restored, original.channels), original.channels);
  assert.deepEqual(original.channels, ["site_web", "instagram"]);
});

test("zero selected never falls back to configured or scheduled channels", () => {
  const payload = withInrAgentPublicationChannelSelection({ publishPayload: { channels: ["facebook"], postByChannel: { facebook: { content: "Retained" } } } }, ["facebook"], []);
  assert.deepEqual(filterInrAgentPublicationChannels(payload, ["facebook"]), []);
  assert.equal(buildScheduledPublicationRequest({ id: "paused", channels: ["facebook"], payload }), null);
});

test("scheduled dispatch filters the final choice while retaining per-channel content", () => {
  const payload = withInrAgentPublicationChannelSelection({ publishPayload: { channels: ["instagram", "facebook"], postByChannel: { instagram: { content: "IG" }, facebook: { content: "FB" } }, videoByChannel: { instagram: { id: "video" } } } }, ["instagram", "facebook"], ["facebook"]);
  const request = buildScheduledPublicationRequest({ id: "future", channels: ["instagram", "facebook"], payload });
  assert.deepEqual(request?.body.channels, ["facebook"]);
  assert.deepEqual(request?.body.selectedChannels, ["facebook"]);
  assert.deepEqual(request?.body.postByChannel, payload.publishPayload && (payload.publishPayload as Record<string,unknown>).postByChannel);
});

test("aliases and saved available channels keep unchecked previews accessible", () => {
  const payload = withInrAgentPublicationChannelSelection({ channels: ["siteWeb", "youtube"] }, ["site_web", "youtube_shorts"], ["site_web"]);
  assert.deepEqual(filterInrAgentPublicationChannels(payload, ["siteWeb", "youtube"]), ["siteWeb"]);
  assert.deepEqual(preparedInrAgentPublicationChannels(payload, []), ["site_web", "youtube_shorts"]);
  assert.throws(() => withInrAgentPublicationChannelSelection({}, ["instagram"], ["unknown-channel"]));
  assert.throws(() => withInrAgentPublicationChannelSelection({}, ["instagram"], "instagram"));
});

test("checked empty channels are retained for review but never dispatched", () => {
  const payload=withInrAgentPublicationChannelSelection({postByChannel:{facebook:{content:"Existing"}}},["facebook"],["facebook","threads"]);
  assert.deepEqual(pendingInrAgentPublicationChannels(payload),["threads"]);
  assert.deepEqual(selectedInrAgentPublicationChannels(payload,["facebook"]),["facebook","threads"]);
  assert.deepEqual(filterInrAgentPublicationChannels(payload,["facebook","threads"]),["facebook"]);
  const unvalidated={...payload,publicationChannelSelection:{version:1,availableChannels:["facebook","threads"],excludedChannels:[],unvalidatedChannels:["threads"]}};
  assert.deepEqual(selectedInrAgentPublicationChannels(unvalidated,["facebook","threads"]),["facebook","threads"]);
  assert.deepEqual(filterInrAgentPublicationChannels(unvalidated,["facebook","threads"]),["facebook"]);
});

function suspendProviders(t: TestContext) {
  for (const key of ["NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED", "NEXT_PUBLIC_INRCY_DAILYMOTION_ENABLED"]) {
    const previous = process.env[key];
    delete process.env[key];
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
  }
}

test("suspended channels neither block approved channels nor fall back to another destination", t => {
  suspendProviders(t);
  const channels = ["snapchat", "facebook", "dailymotion", "bluesky", "x", "instagram"];
  const payload = { publishPayload: { channels, postByChannel: { snapchat: { content: "Retained" } } },
    publicationChannelSelection: { version: 1, availableChannels: channels, excludedChannels: ["instagram"] } };
  const original = structuredClone(payload);
  assert.deepEqual(filterInrAgentPublicationChannels(payload, channels), ["facebook", "bluesky", "x"]);
  const request = buildScheduledPublicationRequest({ id: "mixed", channels, payload });
  assert.deepEqual(request?.body.channels, ["facebook", "bluesky", "x"]);
  assert.deepEqual(request?.body.selectedChannels, request?.body.channels);
  for (const only of [["snapchat"], ["dailymotion"], ["snapchat", "dailymotion", "instagram"]]) {
    assert.deepEqual(filterInrAgentPublicationChannels(payload, only), []);
    assert.equal(buildScheduledPublicationRequest({ id: "held", channels: only, payload }), null);
  }
  process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED = "true";
  assert.deepEqual(filterInrAgentPublicationChannels(payload, channels), ["snapchat", "facebook", "bluesky", "x"]);
  process.env.NEXT_PUBLIC_INRCY_DAILYMOTION_ENABLED = "true";
  assert.deepEqual(filterInrAgentPublicationChannels(payload, channels), channels.slice(0, -1));
  assert.deepEqual(payload, original);
});

test("a TikTok review during suspension preserves all previous pending, unapproved and excluded channels", t => {
  suspendProviders(t);
  const channels = ["snapchat", "dailymotion", "facebook", "tiktok", "instagram"];
  const payload = { channels, publicationChannelSelection: { version: 1, availableChannels: channels,
    pendingChannels: ["snapchat"], unvalidatedChannels: ["dailymotion"], excludedChannels: ["instagram"] } };
  assert.deepEqual(selectedInrAgentPublicationChannels(payload, channels), ["facebook", "tiktok"]);
  assert.deepEqual(pendingInrAgentPublicationChannels(payload), []);
  assert.deepEqual(unvalidatedInrAgentPublicationChannels(payload), []);
  const reviewed = withInrAgentPublicationChannelReview(payload, channels, ["tiktok"], "action");
  assert.deepEqual(unvalidatedInrAgentPublicationChannels(reviewed), ["tiktok"]);
  assert.deepEqual(filterInrAgentPublicationChannels(reviewed, channels), ["facebook"]);
  process.env.NEXT_PUBLIC_INRCY_SNAPCHAT_ENABLED = "true";
  process.env.NEXT_PUBLIC_INRCY_DAILYMOTION_ENABLED = "true";
  assert.deepEqual(pendingInrAgentPublicationChannels(reviewed), ["snapchat"]);
  assert.deepEqual(unvalidatedInrAgentPublicationChannels(reviewed), ["dailymotion", "tiktok"]);
  assert.deepEqual(filterInrAgentPublicationChannels(reviewed, channels), ["facebook"]);
  assert.deepEqual(filterInrAgentPublicationChannels(reviewed, ["instagram", "tiktok", "snapchat", "dailymotion"]), []);
});
