import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { BoosterPublicationChannelKey as Channel } from "../../lib/boosterPublicationPolicy.ts";
import {
  getWorkspaceVideoDurationFailure,
  getWorkspaceVideoDurationReviewChannels,
} from "../../lib/boosterWorkspaceVideoDuration.ts";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";

type Row = Record<string, unknown>;
const route = readFileSync(new URL("../../app/api/booster/publish-now/route.ts", import.meta.url), "utf8");
const networks: Channel[] = ["gmb", "instagram", "facebook", "threads", "linkedin", "youtube_shorts", "x"];
const unknownDuration = { code: "video_duration_pending", source: "client_preflight", error: "Durée à vérifier" };

test("les sept contrôles de durée attendent la préparation sans réactiver de destination refusée", async () => {
  const rows: { payload: Row }[] = [];
  const load = runtimeModules({
    "@/lib/boosterAsyncPublication": { BOOSTER_ASYNC_JOB_EVENT_TYPE: "job", BOOSTER_ASYNC_CHANNEL_EVENT_TYPE: "channel" },
    "@/lib/executionIdempotency": { acquireExecutionIdempotencyLock: async () => ({ state: "acquired", lock: { id: "lock" } }) },
    "@/lib/supabaseAdmin": { supabaseAdmin: { from: () => ({
      insert: async (items: typeof rows) => { rows.push(...items); return { error: null }; },
    }) } },
  });
  const ingress = load<typeof import("../../lib/boosterPublicationIngress.ts")>("lib/boosterPublicationIngress.ts");
  const channels: Channel[] = ["site_web", ...networks, "pinterest"];
  const failures = ingress.normalizeClientPreflightFailuresByChannel({
    ...Object.fromEntries(networks.map(channel => [channel, unknownDuration])),
    pinterest: { code: "pinterest_board_required", error: "Tableau absent" },
  }, channels);
  const mediaModes = Object.fromEntries(channels.map(channel => [channel, "video"]));
  const review = getWorkspaceVideoDurationReviewChannels({
    channels, failures, mediaModes, strictMediaCutover: true, workspaceId: "workspace",
  });
  assert.deepEqual(review, networks);
  for (const channel of review) delete failures[channel];
  const result = await ingress.enqueueBoosterPublication({
    userId: "owner", channels, videoDurationReviewChannels: review, module: "booster",
    finalEventType: "publish", workspacePurpose: "publish", idempotencyScope: "test",
    idempotencyKey: "once", idempotencyTtlMs: 1000, idempotencyMetadata: {},
    body: {
      mediaWorkspaceId: "workspace", mediaPipelineCutoverV1: true, mediaModeByChannel: mediaModes,
      clientPreflightFailuresByChannel: failures, _asyncVideoDurationReviewChannels: ["pinterest"],
    },
  });
  assert.equal(result.state, "accepted");
  assert.deepEqual(result.preparationRequest._asyncVideoDurationReviewChannels, networks);
  const children = rows.slice(1).map(row => row.payload);
  assert.equal(children.length, channels.length);
  for (const child of children) {
    assert.equal(child.status, child.channel === "pinterest" ? "failed" : "preparing");
    assert.equal(child.attempt, 0);
  }
});

test("le mode vidéo, le workspace strict et le code client exact sont indispensables", () => {
  const input = {
    channels: ["x"] as Channel[], failures: { x: unknownDuration }, mediaModes: { x: "video" },
    strictMediaCutover: true, workspaceId: "workspace",
  };
  for (const override of [
    { mediaModes: { x: "images" } }, { mediaModes: {} }, { workspaceId: " " }, { strictMediaCutover: false },
    { failures: { x: { ...unknownDuration, source: "server_preflight" } } },
    { channels: ["tiktok"] as Channel[], failures: { tiktok: unknownDuration }, mediaModes: { tiktok: "video" } },
    ...["video_duration_unknown", "video_duration_too_short", "video_duration_too_long", "video_duration_account_limit_unknown",
      "video_duration_long_upload_not_allowed", "video_format_invalid", "x_premium_required"].map(
      code => ({ failures: { x: { ...unknownDuration, code } } }),
    ),
  ]) assert.deepEqual(getWorkspaceVideoDurationReviewChannels({ ...input, ...override }), []);
  assert.match(route, /!cronUserId && requestedOriginSource === "booster_manual" && !body.origin\?\.scheduledActionId/);
  assert.ok(route.indexOf("delete clientPreflightFailuresByChannel[channel]") < route.indexOf("const dispatchableSelected"));
});

test("le contrôle serveur utilise la preuve du workspace avant les variantes et les limites de compte", () => {
  const start = route.indexOf("const hasTrustedPublicationVideoCompatibilityProof =");
  const end = route.indexOf("if (requestedOriginSource.startsWith(", start);
  assert.ok(start > 0 && end > start);
  const check = new Function(
    "publicationVideo", "workspaceHasVideo", "strictMediaCutover", "activePreparationSelected",
    "getWorkspaceVideoDurationFailure", "setPreflightFailure",
    `const internalAsyncPreparationDispatch = true, internalAsyncDispatch = false,
        fallbackVideoCompatibilityProbedByServer = false, deferredPreparationChannels = new Set(),
        body = { _asyncVideoDurationReviewChannels: activePreparationSelected };
      ${route.slice(start, end)}`,
  );
  const review = (proof: string | null, duration: number | null, workspace = true, strict = true) => {
    const errors: Record<string, string> = {};
    check({ sourceMetadata: { compatibilityProof: proof }, duration }, workspace, strict, networks,
      getWorkspaceVideoDurationFailure, (channel: string, failure: { code: string }) => { errors[channel] = failure.code; });
    return errors;
  };
  assert.deepEqual(review("server_ffmpeg", 24), {});
  assert.deepEqual(review("canonical_derivative", 24), {});
  const blocked = Object.fromEntries(networks.map(channel => [channel, "video_duration_unknown"]));
  for (const duration of [null, 0, -1, Infinity, NaN]) assert.deepEqual(review("server_ffmpeg", duration), blocked);
  assert.deepEqual(review(null, 24), blocked);
  assert.deepEqual(review("browser", 24), blocked);
  assert.deepEqual(review("server_ffmpeg", 24, false), blocked);
  assert.deepEqual(review("server_ffmpeg", 24, true, false), blocked);
  assert.equal(review("server_ffmpeg", 1).instagram, "video_duration_too_short");
  assert.equal(review("server_ffmpeg", 601).x, "video_duration_too_long");
  assert.ok(end < route.indexOf("const videoVariantRequest ="));
  assert.match(route, /validateVideoDurationForChannel\(\{\s*channel: "youtube_shorts",[\s\S]{0,250}enforceAccountCapabilities: true/);
});
