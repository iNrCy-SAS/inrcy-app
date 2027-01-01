import * as scheduleBatch from "../../lib/publicationScheduleBatch.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import * as storyRetry from "../../lib/publicationStorySequenceRetry.ts";
import * as metaPublicationTargets from "../../lib/metaPublicationTargets.ts";
import { mergePreflightFailuresIntoPublicationSummary } from "../../lib/boosterPublicationOutcome.ts";
import { isBoosterPublicationPendingStatus } from "../../lib/boosterPublicationStatus.ts";
import { mapProgressRange, resolvePublicationBilanProgress } from "../../lib/boosterProgressPhases.ts";
import type { PublicationSubmissionContext } from "../../app/dashboard/booster/publier/publicationSubmissionContext.ts";
import type { PublishExecutionSummary } from "../../app/dashboard/_components/PublishExecutionResultModal.tsx";
import type { PendingImmediatePublishAfterSchedule } from "../../app/dashboard/booster/publier/publishModal.foundations.ts";
import { buildBoosterPublicationDispatchPlan, type BoosterChannelPreflightFailure } from "../../lib/boosterPublicationDispatchPlan.ts";
import { durationReviewItems } from "./booster-duration-readiness-fixture.mts";

type Json = Record<string, unknown>;
type Submission = ReturnType<typeof import("../../app/dashboard/booster/publier/publicationSubmission.ts").createPublicationSubmission>;
const read = (file: string) => readFileSync(`app/dashboard/booster/publier/${file}`, "utf8");
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
function fixture(scheduleFailure?: (payload: Json) => void, server: { rows: Map<string, Json>; verificationCalls: number; draftHash?: string } = { rows: new Map<string, Json>(), verificationCalls: 0 }) {
  const writes: Record<string, unknown[]> = {}, requests: Json[] = [], scheduled: Json[] = [], successes: Json[] = [];
  const state = {
    saving: false, draftSaving: false, scheduleSaving: false, voiceInputBusy: false,
    publishStartGuardRef: { current: false }, scheduleStartGuardRef: { current: false },
    scheduleSubmissionRef: { current: undefined as PendingImmediatePublishAfterSchedule | null | undefined },
    scheduleAllowRebase: false, scheduleSourceDraftId: undefined as string | undefined, scheduleTimezone: "Europe/Paris",
    authoritativeChannelsRef: { current: true }, connectedChannelsScopeRef: { current: "account-a" }, activeAccountId: "account-a",
    actorUserId: "actor-a", publicationActorScopeRef: { current: { actorUserId: "actor-a", accountId: "account-a" } },
    latestPublicationSummaryRef: { current: null as PublishExecutionSummary | null }, phasedPublicationProgressRef: { current: false },
    selectedChannels: ["facebook", "gmb"], i18nT: (key: string) => key, creationMode: "manual", idea: "Draft", theme: "",
    facebookPublicationPlacement: "classic", facebookStoryEnabled: false, instagramPublicationPlacement: "classic", instagramStoryEnabled: false,
    threadsPublicationMode: "classic", pinterestBoardId: "", pinterestBoardName: "", tiktokPublicationSettings: null,
    channelDetails: { facebook: { href: "https://example.test/facebook" }, gmb: { href: "https://example.test/gmb" } },
  };
  const media = { persistentMediaWorkspaceEnabled: false, mediaPipelineCutoverEnabled: false, images: [], videoFile: null, videoSettingsByChannel: {}, videoDurationSeconds: null, videoSourceMetadata: null, persistentMediaSynchronizing: false, persistentMediaStates: {}, videoVariantPreparationByChannel: {}, channelImageEditors: {}, imageMetaByKey: {}, unifiedMediaConsumptionClientAvailable: false, mediaWorkspaceClientKey: null, videoFormatByChannel: {}, videoAdaptationModeByChannel: {} };
  const posts = { facebook: { title: "Facebook", content: "Ready", cta: "" }, gmb: { title: "Google", content: "Ready", cta: "" } };
  let waitForIdle = async () => [] as unknown[];
  const preparation = {
    buildPreparedPostsByChannel: () => posts, getImagePreparationIssue: () => "", resolveChannelMediaMode: () => "none",
    waitForPersistentWorkspaceIdle: () => waitForIdle(), buildFinalReviewItems: (_posts: Json, channels: string[]) => channels.map(channel => ({ channel, label: channel, blockers: [] as string[], blockerCodes: [] as string[], publishable: true })),
    waitForPersistentWorkspaceReadiness: async (): Promise<string | null> => null, getPublicationSoundtracks: () => ({}),
    getPublicationSoundtrackStarts: () => ({}),
    filterPostsForSelectedChannels: (value: Json, channels: string[]) => Object.fromEntries(channels.map(channel => [channel, value[channel]])),
  };
  const actionValues: Json = {
    trackEvent: async (_type: string, payload: Json) => { requests.push(payload); const channels = payload.channels as string[]; return { publication_id: "publication-new", summary: { entries: channels.map(channel => ({ channel, label: channel, status: "published", ok: true })), successCount: channels.length, failureCount: 0, pendingCount: 0, allFailed: false } }; },
    onPublishSuccess: (result: Json) => successes.push(result), archivePersistentMediaWorkspace: async () => {},
    closeEmptyContentWarnings: () => {}, resetPublicationProgressPhases: () => {}, scrollToPublishArea: () => {},
    completePublicationProgress: () => {}, onUnsavedChange: () => {}, onClose: () => {},
  };
  const actions = new Proxy(actionValues, { get(target, key: string) { if (key in target) return target[key]; if (key.startsWith("set")) return (value: unknown) => { (writes[key] ||= []).push(value); }; throw new Error(`Unexpected action ${key}`); } });
  const modules: Record<string, Json> = {
    "@/lib/publicationScheduleBatch": { ...scheduleBatch,
      preparePublicationScheduleBatch: (args: Parameters<typeof scheduleBatch.preparePublicationScheduleBatch>[0]) => scheduleBatch.preparePublicationScheduleBatch({ ...args, sourceProof: async id => ({ sourceDraftId: id, sourceDraftHash: server.draftHash || "a".repeat(64) }), verify: async batch => {
        server.verificationCalls += 1;
        if (batch.manifest?.sourceDraftHash && batch.manifest.sourceDraftHash !== (server.draftHash || "a".repeat(64))) throw new Error("schedule_recovery_unavailable");
        const groups = (batch.manifest?.groups || []).filter(group => server.rows.has(group.requestId)).map(group => ({ key: group.key, result: server.rows.get(group.requestId) }));
        return { manifest: batch.manifest, groups, notCommitted: !groups.length };
      } }),
    },
    "@/lib/browserAccountCache": { getActiveBrowserUserId: () => state.activeAccountId },
    "../../_components/PublishExecutionProgress": { getPublicationDestinationStatus: (entry: Json) => isBoosterPublicationPendingStatus(entry.status) ? "pending" : entry.status === "skipped" ? "skipped" : entry.status === "published" ? "published" : entry.status === "published_with_warning" ? "warning" : "failed" },
    "@/lib/boosterPublicationOutcome": { mergePreflightFailuresIntoPublicationSummary },
    "@/lib/publicationStorySequenceRetry": storyRetry,
    "@/lib/boosterScheduleClient": { postBoosterScheduledAction: async (payload: Json) => { scheduled.push(payload); scheduleFailure?.(payload); const row = { ...payload, id: payload.scheduleRequestId, updatedAt: "2026-12-01T10:00:00Z" }; server.rows.set(String(payload.scheduleRequestId), row); return { ok: true, scheduledAction: row }; } },
    "@/lib/userFacingErrors": { getClientUserFacingErrorMessage: (error: Error) => error.message },
    "@/lib/boosterProgressPhases": { mapProgressRange, resolvePublicationBilanProgress },
    "@/lib/boosterPublicationStatus": { isBoosterPublicationPendingStatus },
    "./publishModal.shared": { CHANNEL_LABELS: { facebook: "Facebook", gmb: "Google", youtube_shorts: "YouTube", tiktok: "TikTok" }, clampPercent: (value: number) => Math.max(0, Math.min(100, Math.round(value))), getAutomaticVideoSettingsForPublication: () => ({ format: "original", adaptationMode: "fit" }), uploadPreparedImages: async () => { throw new Error("Unexpected media upload"); } },
    "./publishModal.foundations": { EMPTY_CHANNEL_DETAILS: {}, normalizeExternalHref: (value: string) => value || "" },
    "@/lib/metaPublicationTargets": metaPublicationTargets,
    "@/lib/mediaWorkspaceTimeout": { MEDIA_WORKSPACE_READINESS_TIMEOUT_MS: 35_000 },
  };
  let timerId = 0;
  const window = { setTimeout: (callback: () => void, delay: number) => { if (delay < 1_000) queueMicrotask(callback); return ++timerId; }, clearTimeout: () => {} };
  function load(file: string) { const exported: Json = {}; const code = ts.transpileModule(read(file), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText; new Function("exports", "require", "window", "fetch", code)(exported, (name: string) => { assert.ok(modules[name], `Unexpected dependency ${name}`); return modules[name]; }, window, () => { throw new Error("Unexpected fetch"); }); return exported; }
  modules["./publicationSubmissionPayload"] = load("publicationSubmissionPayload.ts");
  modules["./publicationTextReview"] = load("publicationTextReview.ts");
  const factory = load("publicationSubmission.ts").createPublicationSubmission as (read: () => PublicationSubmissionContext) => Submission;
  const api = factory(() => ({ state, media, preparation, actions }) as unknown as PublicationSubmissionContext);
  return { api, state, media, preparation, actionValues, posts, requests, scheduled, successes, writes, server, setWorkspaceWait: (fn: typeof waitForIdle) => { waitForIdle = fn; } };
}

test("duration preflight reaches the dispatch plan as a non-retryable failure and preserves the valid channel result", async () => {
  const f = fixture(), providerChannels: string[] = [];
  const reviews = durationReviewItems(31);
  assert.deepEqual(reviews.find(item => item.channel === "gmb")?.mediaBlockerCodes, ["video_duration_too_long"]);
  f.preparation.buildFinalReviewItems = () => reviews;
  f.actionValues.trackEvent = async (_type: string, payload: Json) => {
    f.requests.push(payload);
    const plan = buildBoosterPublicationDispatchPlan(payload.channels as string[], payload.clientPreflightFailuresByChannel as Record<string, BoosterChannelPreflightFailure>);
    assert.deepEqual(plan.failedChannels, ["gmb"]);
    assert.equal(plan.entries.find(entry => entry.channel === "gmb")?.status, "failed");
    providerChannels.push(...plan.dispatchableChannels);
    return { publication_id: "publication-new", summary: { entries: plan.dispatchableChannels.map(channel => ({ channel, label: channel, status: "published", ok: true })), successCount: plan.dispatchableChannels.length, failureCount: 0, pendingCount: 0 } };
  };
  await f.api.runPublish();
  assert.deepEqual(providerChannels, ["facebook"], "the invalid video never reaches provider dispatch");
  assert.deepEqual(f.requests[0].channels, ["facebook", "gmb"], "the API envelope retains failed destinations for reporting");
  const failure = (f.requests[0].clientPreflightFailuresByChannel as Record<string, Json>).gmb;
  assert.equal(failure.code, "video_duration_too_long");
  assert.equal(failure.retryable, false);
  const summary = f.successes[0].summary as PublishExecutionSummary;
  assert.deepEqual(summary.entries?.map(entry => [entry.channel, entry.status]), [["facebook", "published"], ["gmb", "failed"]]);
  assert.equal(summary.entries?.find(entry => entry.channel === "gmb")?.retryable, false);
  assert.equal(summary.failureCount, 1);
});

test("YouTube without an assigned video stays visible locally and is never enqueued", async () => {
  for (const withOtherVideo of [true, false]) {
    const f = fixture();
    f.state.selectedChannels = ["facebook", "youtube_shorts"];
    if (withOtherVideo) Object.assign(f.media, { videoFile: { name: "unassigned.mp4" } });
    const reviews = durationReviewItems(null, {
      selectedChannels: f.state.selectedChannels, connected: { facebook: true, youtube_shorts: true },
      resolveChannelMediaMode: () => "none", videoFile: f.media.videoFile,
    });
    assert.ok(reviews[1].blockerCodes.includes("youtube_video_required"));
    f.preparation.buildFinalReviewItems = (_posts, channels) => reviews.filter(item => channels.includes(item.channel));
    await f.api.runPublish();
    assert.equal(f.requests.length, 1);
    const [request] = f.requests;
    assert.deepEqual(request.channels, ["facebook"]);
    for (const key of ["clientPreflightFailuresByChannel", "mediaModeByChannel", "postByChannel", "videoSettingsByChannel"]) {
      assert.equal(Object.hasOwn(request[key] as Json, "youtube_shorts"), false);
    }
    assert.deepEqual(f.state.selectedChannels, ["facebook", "youtube_shorts"]);
    const summary = f.successes[0].summary as PublishExecutionSummary;
    assert.deepEqual(summary.entries?.map(entry => [entry.channel, entry.status]), [["facebook", "published"], ["youtube_shorts", "skipped"]]);
    assert.equal(summary.entries?.[1].code, "youtube_video_required");
    assert.equal(summary.entries?.[1].label, "YouTube");
    assert.equal(summary.entries?.[1].retryable, false);
    assert.equal(summary.failureCount, 0);
    assert.equal(summary.skippedCount, 1);
  }
  const alone = fixture();
  alone.state.selectedChannels = ["youtube_shorts"];
  await alone.api.runPublish();
  assert.equal(alone.requests.length, 0);
  assert.equal(alone.writes.setPublishError.at(-1), "requirement_youtube_video_required");
});

test("YouTube with a selected video still reaches the workspace and the delivery plan", async () => {
  const f = fixture();
  f.state.selectedChannels = ["youtube_shorts"];
  Object.assign(f.posts, { youtube_shorts: { title: "Short", content: "Ready", cta: "" } });
  Object.assign(f.media, { videoFile: { name: "short.mp4" }, videoDurationSeconds: 24,
    persistentMediaWorkspaceEnabled: true, mediaPipelineCutoverEnabled: true, unifiedMediaConsumptionClientAvailable: true });
  f.preparation.resolveChannelMediaMode = () => "video";
  f.preparation.buildFinalReviewItems = () => durationReviewItems(24, {
    selectedChannels: f.state.selectedChannels, connected: { youtube_shorts: true },
    persistentMediaWorkspaceEnabled: true, resolveChannelMediaMode: () => "video",
  });
  f.preparation.waitForPersistentWorkspaceReadiness = async () => "verified";
  await f.api.runPublish();
  assert.equal(f.requests.length, 1);
  assert.deepEqual(f.requests[0].channels, ["youtube_shorts"]);
  assert.deepEqual(f.requests[0].mediaModeByChannel, { youtube_shorts: "video" });
  assert.deepEqual(f.requests[0].clientPreflightFailuresByChannel, {});
  assert.equal((f.successes[0].summary as PublishExecutionSummary).skippedCount, 0);
});

test("TikTok duration remains a hard stop when another channel has a verified workspace video", async () => {
  const f = fixture();
  f.state.selectedChannels = ["gmb", "tiktok"];
  Object.assign(f.media, { videoFile: { name: "source.mp4" },
    persistentMediaWorkspaceEnabled: true, mediaPipelineCutoverEnabled: true, unifiedMediaConsumptionClientAvailable: true });
  f.preparation.resolveChannelMediaMode = () => "video";
  f.preparation.buildFinalReviewItems = () => durationReviewItems(null, {
    selectedChannels: f.state.selectedChannels, connected: { gmb: true, tiktok: true },
    persistentMediaWorkspaceEnabled: true, resolveChannelMediaMode: () => "video",
    tiktokDurationLimitVerified: true, tiktokMaxVideoDurationSeconds: 60, tiktokReviewCurrent: false,
  });
  f.preparation.waitForPersistentWorkspaceReadiness = async () => "verified";
  await f.api.runPublish();
  assert.equal(f.requests.length, 1);
  const checks = f.requests[0].clientPreflightFailuresByChannel as Record<string, Json>;
  assert.equal(checks.gmb.code, "video_duration_pending");
  assert.equal(checks.tiktok.code, "video_duration_unknown");
  assert.equal(checks.tiktok.retryable, false);
});

test("only an isolated missing duration on a real strict-workspace video may await server verification", async () => {
  const strict = {
    persistentMediaWorkspaceEnabled: true,
    persistentMediaStates: { video: { mediaType: "video", status: "uploading" } },
  };
  const reviews = durationReviewItems(null, strict);
  assert.equal(reviews[1].durationVerificationPending, true);
  assert.deepEqual(reviews[1].mediaWarnings, ["Vérification et préparation des médias"]);
  assert.deepEqual(reviews[1].blockers, []);
  assert.equal(durationReviewItems(null, strict, "schedule")[1].publishable, false);
  for (const change of [
    { mediaPipelineCutoverEnabled: false }, { persistentMediaWorkspaceEnabled: false },
    { videoFile: null }, { connected: { facebook: true, gmb: false } },
    { persistentMediaStates: { video: { mediaType: "video", status: "failed" } } },
    { selectedChannels: ["facebook", "tiktok"], connected: { facebook: true, tiktok: true }, resolveChannelMediaMode: () => "video" },
  ]) {
    const item = durationReviewItems(null, { ...strict, ...change })[1];
    assert.equal(item.durationVerificationPending, false);
    assert.equal(item.publishable, false);
  }
  assert.equal(durationReviewItems(31, strict)[1].publishable, false);
  assert.equal(durationReviewItems(24, strict)[1].durationVerificationPending, false);
  for (const workspace of [null, "verified"]) {
    const f = fixture();
    f.state.selectedChannels = ["gmb"];
    Object.assign(f.media, { ...strict, videoFile: { name: "source.mp4" }, mediaPipelineCutoverEnabled: true, unifiedMediaConsumptionClientAvailable: true });
    f.preparation.resolveChannelMediaMode = () => "video";
    f.preparation.buildFinalReviewItems = () => [reviews[1]];
    f.preparation.waitForPersistentWorkspaceReadiness = async () => workspace;
    await f.api.runPublish();
    if (!workspace) {
      assert.equal(f.requests.length, 0);
      assert.equal(f.writes.setPublishError.at(-1), "persistent_changed_during_verify");
      continue;
    }
    assert.equal(f.requests[0].mediaWorkspaceId, workspace);
    assert.deepEqual(f.requests[0].mediaModeByChannel, { gmb: "video" });
    assert.equal((f.requests[0].clientPreflightFailuresByChannel as Record<string, Json>).gmb.code, "video_duration_pending");
    assert.deepEqual(f.successes[0].preflightFailedChannels, []);
    assert.equal((f.successes[0].summary as PublishExecutionSummary).failureCount, 0);
  }
});

test("a second blocker keeps its code and matching localized explanation ahead of an unknown duration", async () => {
  const f = fixture();
  const reviews = durationReviewItems(null, {
    persistentMediaWorkspaceEnabled: true, persistentMediaStates: { video: { mediaType: "video", status: "failed" } },
  });
  assert.deepEqual(reviews[1].blockerCodes, ["video_duration_unknown", "media_upload_pending"]);
  f.preparation.buildFinalReviewItems = () => reviews;
  await f.api.runPublish();
  const failure = (f.requests[0].clientPreflightFailuresByChannel as Record<string, Json>).gmb;
  assert.equal(failure.code, "media_upload_pending");
  assert.equal(failure.error, reviews[1].blockers[1]);
  assert.equal(failure.retryable, false);
});

test("publication and schedule refuse connections outside the active account before dispatch", async () => {
  const f = fixture(); f.state.connectedChannelsScopeRef.current = "old-account";
  await f.api.runPublish();
  await f.api.performSchedulePublication([{ channel: "gmb", scheduledAt: "2099-04-05T10:00:00.000Z" }], f.posts, null);
  assert.deepEqual(f.requests, []); assert.deepEqual(f.scheduled, []);
  assert.deepEqual(f.writes.setPublishError, ["connections_loading"]);
  assert.deepEqual(f.writes.setScheduleError, ["connections_loading"]);
});

test("the publication lock rejects a second invocation and a changed account aborts before dispatch", async () => {
  const f = fixture(), gate = deferred<unknown[]>(); f.media.persistentMediaWorkspaceEnabled = true;
  f.setWorkspaceWait(() => gate.promise);
  const pending = f.api.runPublish();
  assert.equal(f.state.publishStartGuardRef.current, true);
  await f.api.runPublish();
  assert.equal(f.requests.length, 0);
  f.state.activeAccountId = "account-b"; f.state.publicationActorScopeRef.current.accountId = "account-b";
  gate.resolve([]); await pending;
  assert.deepEqual(f.requests, []); assert.deepEqual(f.successes, []);
  assert.equal(f.state.publishStartGuardRef.current, false);
  assert.deepEqual(f.writes.setSaving, [true, false]);
  assert.equal(f.writes.setPublishError.at(-1), "connections_loading");
});

test("a retry submits only the failed selection and preserves the successful channel in its result", async () => {
  const f = fixture();
  const previous = { publicationId: "publication-old", entries: [{ channel: "facebook", label: "Facebook", ok: true, status: "published" }, { channel: "gmb", label: "Google", ok: false, status: "failed", retryable: true }] };
  await f.api.runPublish({ channels: ["gmb"], retryPreviousSummary: previous });
  assert.equal(f.requests.length, 1); assert.deepEqual(f.requests[0].channels, ["gmb"]);
  assert.deepEqual(Object.keys(f.requests[0].postByChannel as Json), ["gmb"]);
  assert.equal(f.successes.length, 1);
  const summary = f.successes[0].summary as PublishExecutionSummary;
  assert.deepEqual(summary.entries?.map(entry => [entry.channel, entry.status]), [["facebook", "published"], ["gmb", "published"]]);
  assert.equal(summary.entries?.[0].publicationId, "publication-old");
  assert.equal(summary.entries?.[1].publicationId, "publication-new");
  assert.equal(f.state.publishStartGuardRef.current, false);
});

test("scheduling returns only explicitly selected immediate channels and dispatches them only when chained", async () => {
  const f = fixture();
  const request = await f.api.performSchedulePublication([{ channel: "gmb", scheduledAt: "2099-04-05T10:00:00.000Z" }], f.posts, null, ["facebook"]);
  assert.equal(f.scheduled.length, 1); assert.deepEqual(f.scheduled[0].channels, ["gmb"]);
  assert.equal(f.requests.length, 0); assert.ok(request);
  assert.deepEqual(request.immediateChannels, ["facebook"]);
  assert.equal(f.state.scheduleStartGuardRef.current, false);
  f.api.publishImmediateChannelsAfterSchedule(request);
  for (let turn = 0; turn < 20 && !f.successes.length; turn++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.requests.length, 1); assert.deepEqual(f.requests[0].channels, ["facebook"]);
  assert.equal(f.successes.length, 1);
  f.api.publishImmediateChannelsAfterSchedule(request);
  await f.api.runPublish();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.requests.length, 1, "the acknowledged editor and its explicit continuation cannot dispatch twice");
});

test("scheduling and publishing share a synchronous lock before React can update button state", async () => {
  const f = fixture(), gate = deferred<unknown[]>();
  const selections = [{ channel: "gmb", scheduledAt: "2099-04-05T10:00:00.000Z" }] as const;
  f.media.persistentMediaWorkspaceEnabled = true;
  f.setWorkspaceWait(() => gate.promise);
  const schedule = f.api.performSchedulePublication([...selections], f.posts, null);
  assert.equal(f.state.scheduleStartGuardRef.current, true);
  await f.api.runPublish();
  await f.api.performSchedulePublication([...selections], f.posts, null);
  assert.deepEqual(f.requests, []);
  assert.deepEqual(f.scheduled, []);
  gate.resolve([]);
  assert.equal(await schedule, null);
  assert.equal(f.scheduled.length, 1);

  // Keep the old render's selectedChannels and boolean state on purpose.
  // A queued event after ACK must not resend the submitted publication.
  await f.api.runPublish();
  assert.equal(await f.api.performSchedulePublication([...selections], f.posts, null), undefined);
  assert.deepEqual(f.requests, []);
  assert.equal(f.scheduled.length, 1);
});

test("a publication in flight cannot be scheduled by a stale render", async () => {
  const f = fixture(), gate = deferred<unknown[]>();
  f.media.persistentMediaWorkspaceEnabled = true;
  f.setWorkspaceWait(() => gate.promise);
  const publishing = f.api.runPublish();
  assert.equal(f.state.publishStartGuardRef.current, true);
  const scheduled = await f.api.performSchedulePublication([{ channel: "gmb", scheduledAt: "2099-04-05T10:00:00.000Z" }], f.posts, null);
  assert.equal(scheduled, undefined);
  gate.resolve([]);
  await publishing;
  assert.equal(f.requests.length, 1);
  assert.deepEqual(f.scheduled, []);
});

test("a forged immediate continuation cannot publish channels outside the acknowledged schedule choice", async () => {
  const f = fixture();
  const request = await f.api.performSchedulePublication([{ channel: "gmb", scheduledAt: "2099-04-05T10:00:00.000Z" }], f.posts, null, ["facebook"]);
  assert.ok(request);
  f.api.publishImmediateChannelsAfterSchedule({ ...request, immediateChannels: ["gmb"] });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.requests.length, 0);
  f.api.publishImmediateChannelsAfterSchedule(request);
  for (let turn = 0; turn < 20 && !f.successes.length; turn++) await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(f.requests.map(payload => payload.channels), [["facebook"]]);
});

test("media preparation rejection preserves the draft, releases the scheduling lock and allows a single successful retry", async () => {
  const f = fixture();
  const selections = [{ channel: "gmb", scheduledAt: "2099-04-05T10:00:00.000Z" }] as const;
  const message = "Les médias sont encore en cours de préparation.";
  f.preparation.waitForPersistentWorkspaceReadiness = async () => { throw new Error(message); };
  await assert.rejects(f.api.performSchedulePublication([...selections], f.posts, null, ["facebook"]), { message });
  assert.equal(f.scheduled.length, 0);
  assert.deepEqual(f.requests, []);
  assert.equal(f.writes.setScheduleError.at(-1), message);
  assert.equal(f.writes.setPublishError.at(-1), message);
  assert.deepEqual(f.writes.setScheduleSaving, [true, false]);
  assert.equal(f.state.scheduleStartGuardRef.current, false);
  for (const action of ["setChannels", "setScheduleReviewPosts", "setTiktokPublicationSettings"]) assert.equal(f.writes[action], undefined, action);

  f.preparation.waitForPersistentWorkspaceReadiness = async () => null;
  const request = await f.api.performSchedulePublication([...selections], f.posts, null, ["facebook"]);
  assert.ok(request);
  assert.equal(f.scheduled.length, 1);
  assert.deepEqual(f.scheduled[0].channels, ["gmb"]);
  assert.deepEqual(f.requests, [], "retrying a schedule never publishes the immediate channel by itself");
  assert.equal(f.state.scheduleStartGuardRef.current, false);
  assert.deepEqual(f.writes.setScheduleSaving, [true, false, true, false]);
});

test("durable video scheduling verifies the original before recording and leaves channel adaptations to the background worker", async () => {
  const f = fixture(), source = deferred<string>();
  Object.assign(f.media, { persistentMediaWorkspaceEnabled: true, mediaPipelineCutoverEnabled: true, unifiedMediaConsumptionClientAvailable: true, videoFile: { name: "source.mp4", type: "video/mp4" }, mediaWorkspaceClientKey: "workspace-client" });
  const calls: unknown[][] = [];
  Object.assign(f.preparation, {
    resolveChannelMediaMode: () => "video",
    waitForPersistentWorkspaceReadiness: (...args: unknown[]) => { calls.push(args); return source.promise; },
    ensureCutoverVideoVariantsReady: async () => { throw new Error("Channel adaptations are still processing"); },
  });
  const pending = f.api.performSchedulePublication([{ channel: "gmb", scheduledAt: "2099-04-05T10:00:00.000Z" }], f.posts, null);
  for (let turn = 0; turn < 10 && !calls.length; turn++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls[0]?.[0], "schedule");
  assert.deepEqual(calls[0]?.[2], ["video"]);
  assert.equal(f.scheduled.length, 0, "an incomplete source upload must never be accepted");
  source.resolve("durable-workspace");
  assert.equal(await pending, null);
  assert.equal(f.scheduled.length, 1);
  const payload = f.scheduled[0].payload as Json, publishPayload = payload.publishPayload as Json;
  assert.equal(publishPayload.mediaWorkspaceId, "durable-workspace");
  assert.equal(publishPayload.mediaPipelineCutoverV1, true);
  assert.deepEqual(publishPayload.videoSettingsByChannel, { gmb: { format: "original", adaptationMode: "fit" } });
  assert.deepEqual(f.requests, [], "recording a schedule must not publish now");
  assert.equal(f.state.scheduleStartGuardRef.current, false);
});

test("a partial real Booster scheduling loop retries only its missing group across attempts", async () => {
 let fail=true;const f=fixture(payload=>{if((payload.channels as string[]).includes("gmb")&&fail){fail=false;throw Error("network interrupted");}});
 const selections=[{channel:"facebook" as const,scheduledAt:"2099-04-05T10:00:00.000Z"},{channel:"gmb" as const,scheduledAt:"2099-04-06T10:00:00.000Z"}];
 await assert.rejects(f.api.performSchedulePublication(selections,f.posts,null),/schedule_partial_saved/);
 assert.equal(f.scheduled.length,2);assert.equal(f.state.scheduleSubmissionRef.current,undefined);
 await f.api.performSchedulePublication(selections,f.posts,null);
 assert.equal(f.scheduled.length,3);assert.equal(f.scheduled[1].scheduleRequestId,f.scheduled[2].scheduleRequestId);
 assert.deepEqual(f.scheduled.map(row=>row.channels),[["facebook"],["gmb"],["gmb"]]);
});

test("account switch after the first group stops scheduling the remaining groups",async()=>{
 const f: ReturnType<typeof fixture> = fixture(() => {
   f.state.activeAccountId = "account-b";
   f.state.publicationActorScopeRef.current = {actorUserId:"actor-a",accountId:"account-b"};
 });
 await f.api.performSchedulePublication([{channel:"facebook",scheduledAt:"2099-04-05T10:00:00Z"},{channel:"gmb",scheduledAt:"2099-04-06T10:00:00Z"}],f.posts,null);
 assert.equal(f.scheduled.length,1);assert.equal(f.scheduled[0].expectedAccountId,"account-a");
});

test("Booster predeclares all three groups and a fresh owner verifies partial receipts before resuming unreached groups", async () => {
 const records=new Map<string,string>(),oldWindow=Object.getOwnPropertyDescriptor(globalThis,"window");
 Object.defineProperty(globalThis,"window",{configurable:true,value:{sessionStorage:{getItem:(key:string)=>records.get(key)||null,setItem:(key:string,value:string)=>records.set(key,value),removeItem:(key:string)=>records.delete(key)}}});
 try {
  const server={rows:new Map<string,Json>(),verificationCalls:0};let fail=true;
  const first=fixture(payload=>{if((payload.channels as string[]).includes("gmb")&&fail){fail=false;throw Error("network interrupted");}},server);
  function allChannels(f:ReturnType<typeof fixture>){f.state.selectedChannels=["facebook","gmb","instagram"];(f.posts as Json).instagram={title:"Instagram",content:"Ready",cta:""};}
  allChannels(first);
  const selections=[{channel:"facebook" as const,scheduledAt:"2099-04-05T10:00:00Z"},{channel:"gmb" as const,scheduledAt:"2099-04-06T10:00:00Z"},{channel:"instagram" as const,scheduledAt:"2099-04-07T10:00:00Z"}];
  await assert.rejects(first.api.performSchedulePublication(selections,first.posts,null),/schedule_partial_saved/);
  assert.equal(first.scheduled.length,2);
  const manifest=(first.scheduled[0].payload as Json).scheduledBatchManifest as {groups:Array<{requestId:string}>};
  assert.equal(manifest.groups.length,3,"all groups exist before the first POST");
  const afterReload=fixture(undefined,server);allChannels(afterReload);
  await afterReload.api.performSchedulePublication(selections,afterReload.posts,null);
  assert.equal(server.verificationCalls,1);assert.equal(server.rows.size,3);
  assert.deepEqual(afterReload.scheduled.map(row=>row.channels),[["gmb"],["instagram"]]);
  assert.equal(afterReload.scheduled[0].scheduleRequestId,manifest.groups[1].requestId);
  assert.equal(afterReload.scheduled[1].scheduleRequestId,manifest.groups[2].requestId);
 }finally{if(oldWindow)Object.defineProperty(globalThis,"window",oldWindow);else Reflect.deleteProperty(globalThis,"window");}
});

test("soundtrack edits after a partial Booster save cannot be replayed as the old intent", async()=>{
 let fail=true;const f=fixture(payload=>{if((payload.channels as string[]).includes("gmb")&&fail){fail=false;throw Error("network interrupted");}});
 const selections=[{channel:"facebook" as const,scheduledAt:"2099-04-05T10:00:00Z"},{channel:"gmb" as const,scheduledAt:"2099-04-06T10:00:00Z"}];
 await assert.rejects(f.api.performSchedulePublication(selections,f.posts,null),/schedule_partial_saved/);
 f.preparation.getPublicationSoundtracks=()=>({facebook:{mediaId:"another-soundtrack"}});
 await assert.rejects(f.api.performSchedulePublication(selections,f.posts,null),/schedule_partial_changed/);
 assert.equal(f.scheduled.length,2);assert.equal(f.server.verificationCalls,1);
});

test("an offset edit alone cannot reuse a partially saved schedule", async()=>{
 let fail=true;const f=fixture(payload=>{if((payload.channels as string[]).includes("gmb")&&fail){fail=false;throw Error("network interrupted");}});
 const selections=[{channel:"facebook" as const,scheduledAt:"2099-04-05T10:00:00Z"},{channel:"gmb" as const,scheduledAt:"2099-04-06T10:00:00Z"}];
 f.preparation.getPublicationSoundtracks=()=>({facebook:"horizon-clair"});
 f.preparation.getPublicationSoundtrackStarts=()=>({facebook:2350});
 await assert.rejects(f.api.performSchedulePublication(selections,f.posts,null),/schedule_partial_saved/);
 f.preparation.getPublicationSoundtrackStarts=()=>({facebook:3250});
 await assert.rejects(f.api.performSchedulePublication(selections,f.posts,null),/schedule_partial_changed/);
 assert.equal(f.scheduled.length,2);
});

for (const { savedDraftChanged, originalDirty } of [{ savedDraftChanged: false, originalDirty: false }, { savedDraftChanged: true, originalDirty: false }, { savedDraftChanged: false, originalDirty: true }]) test("Booster reload " + (originalDirty ? "refuses hidden unsaved content from the original partial operation" : savedDraftChanged ? "refuses a saved draft changed after the partial operation" : "recovers reconstructed image metadata only with unchanged server draft proof"), async()=>{
 const records=new Map<string,string>(),oldWindow=Object.getOwnPropertyDescriptor(globalThis,"window");
 Object.defineProperty(globalThis,"window",{configurable:true,value:{sessionStorage:{getItem:(key:string)=>records.get(key)||null,setItem:(key:string,value:string)=>records.set(key,value),removeItem:(key:string)=>records.delete(key)}}});
 try {
  const server={rows:new Map<string,Json>(),verificationCalls:0,draftHash:"a".repeat(64)};let fail=true;
  const first=fixture(payload=>{if((payload.channels as string[]).includes("gmb")&&fail){fail=false;throw Error("network interrupted");}},server);
  first.state.scheduleSourceDraftId="00000000-0000-4000-8000-000000000001";first.state.scheduleAllowRebase=!originalDirty;
  if(originalDirty)first.state.idea="Unsaved content visible only before reload";
  const selections=[{channel:"facebook" as const,scheduledAt:"2099-04-05T10:00:00Z"},{channel:"gmb" as const,scheduledAt:"2099-04-06T10:00:00Z"}];
  await assert.rejects(first.api.performSchedulePublication(selections,first.posts,null),/schedule_partial_saved/);
  if(savedDraftChanged)server.draftHash="b".repeat(64);
  const restored=fixture(undefined,server);restored.state.scheduleSourceDraftId=first.state.scheduleSourceDraftId;restored.state.scheduleAllowRebase=true;
  restored.media.imageMetaByKey={restored:{width:1080,height:1080,ratio:1}};
  if(savedDraftChanged)restored.state.idea="The draft was explicitly edited and saved";
  if(savedDraftChanged || originalDirty){await assert.rejects(restored.api.performSchedulePublication(selections,restored.posts,null));assert.equal(restored.scheduled.length,0);}
  else{await restored.api.performSchedulePublication(selections,restored.posts,null);assert.deepEqual(restored.scheduled.map(row=>row.channels),[["gmb"]]);assert.equal(restored.scheduled[0].scheduleRequestId,first.scheduled[1].scheduleRequestId);}
  assert.equal(server.verificationCalls,1);
 }finally{if(oldWindow)Object.defineProperty(globalThis,"window",oldWindow);else Reflect.deleteProperty(globalThis,"window");}
});

test("Booster records the account timezone rather than a hardcoded Paris timezone", async()=>{
 const f=fixture();f.state.scheduleTimezone="America/New_York";
 await f.api.performSchedulePublication([{channel:"gmb",scheduledAt:"2099-04-05T13:00:00Z"}],f.posts,null);
 assert.equal(f.scheduled[0].timezone,"America/New_York");
});

test("immediate and scheduled publication preserve an explicit Dailymotion audience without carrying it to Snapchat", async () => {
  function dailyFixture() {
    const f = fixture();
    Object.assign(f.state, { selectedChannels: ["dailymotion", "snapchat"], dailymotionForKids: false, snapchatMode: "story", channelDetails: { dailymotion: {}, snapchat: {} } });
    Object.assign(f.posts, { dailymotion: { title: "Video", content: "", cta: "" }, snapchat: { title: "", content: "", cta: "" } });
    Object.assign(f.media, { persistentMediaWorkspaceEnabled: true, mediaPipelineCutoverEnabled: true, unifiedMediaConsumptionClientAvailable: true, videoFile: { name: "source.mp4", type: "video/mp4" }, mediaWorkspaceClientKey: "workspace-client" });
    Object.assign(f.preparation, { resolveChannelMediaMode: () => "video", waitForPersistentWorkspaceReadiness: async () => "durable-workspace" });
    return f;
  }
  const f = dailyFixture();
  await f.api.performSchedulePublication([{ channel: "dailymotion", scheduledAt: "2099-04-05T10:00:00.000Z" }, { channel: "snapchat", scheduledAt: "2099-04-05T11:00:00.000Z" }], f.posts, null);
  assert.equal(f.scheduled.length, 2);
  const [daily, snap] = f.scheduled.map(row => (row.payload as Json).publishPayload as Json);
  assert.equal(daily.dailymotionForKids, false);
  assert.equal("snapchatMode" in daily, false);
  assert.equal("dailymotionForKids" in snap, false);
  assert.equal(snap.snapchatMode, "story");
  const immediate = dailyFixture();
  await immediate.api.runPublish();
  assert.equal(immediate.requests.length, 1, JSON.stringify(immediate.writes.setPublishError));
  assert.equal(immediate.requests[0].dailymotionForKids, false);
  assert.equal(immediate.requests[0].snapchatMode, "story");
  assert.deepEqual(immediate.writes.setEmptyContentWarningChannels, undefined);
});
