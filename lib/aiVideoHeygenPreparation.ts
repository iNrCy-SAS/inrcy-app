import "server-only";
import { commitAiGatewayAccountAttempt, rollbackAiGatewayAccountAttempt, type AiGatewayAccountAttemptReservation } from "@/lib/aiGatewayAccountGuard";
import { HeygenApiError, assertHeygenCinematicAvatarRequest, type createHeygenApiClient, type HeygenStudioScene, type HeygenCinematicAvatarRequest, type HeygenVoiceDiagnosticOperation } from "./aiVideoHeygenApi.ts";
import type { AiMediaPendingVideo } from "./aiMediaPendingVideo.ts";
import { HEYGEN_PHOTO_AVATAR_CREATION_COST_MICRO_USD } from "./aiMediaHeygenBilling.ts";

export const HEYGEN_PREPARATION_FILE = "heygen-preparation.json";
export const HEYGEN_PREPARATION_MAX_BYTES = 131_072;
const MAX_WAIT_MS = 20 * 60_000;
const PRIVATE_VOICE_AVATAR_PROPAGATION_WAIT_MS = 120_000;
const ID = /^[a-zA-Z0-9_-]{1,180}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Fixed provider diagnostics only; no URLs, voice IDs, request text or raw errors. */
export type HeygenPreparationFailureDiagnostic = {
  phase: "voice_status" | "voice_binding";
  statusCode: number;
  upstreamCode: string;
  operation?: HeygenVoiceDiagnosticOperation;
};

/** Contains spoken text: store only in the existing private composition bucket. */
type HeygenPreparationBase = {
  accountId: string;
  jobId: string;
  createdAt: number;
  state: "waiting" | "submitting" | "submitted" | "failed";
  idempotencyKey: string;
  reservation: AiGatewayAccountAttemptReservation | null;
  videoId?: string;
  failureCode?: "voice_clone_failed" | "voice_binding_failed" | "voice_preparation_timeout" | "submission_rejected" | "submission_uncertain";
  failureDiagnostic?: HeygenPreparationFailureDiagnostic;
};
export type HeygenPreparedStudioVideo = HeygenPreparationBase & {
  version: 1;
  input: { title: string; aspect_ratio: string; resolution: string; scenes: HeygenStudioScene[] };
};
export type HeygenPreparedCinematicAvatarVideo = HeygenPreparationBase & {
  version: 2;
  kind: "cinematic_avatar";
  input: HeygenCinematicAvatarRequest;
  voiceBindings: Array<{ groupId: string; lookId: string; voiceId: string }>;
};
export type HeygenPreparedVideo = HeygenPreparedStudioVideo | HeygenPreparedCinematicAvatarVideo;

const only = (value: object, keys: string[]) => Object.keys(value).every(key => keys.includes(key));
const identifier = (value: unknown) => typeof value === "string" && ID.test(value);
function validFailureDiagnostic(value: unknown): value is HeygenPreparationFailureDiagnostic {
  if (!value || typeof value !== "object" || Array.isArray(value) || !only(value, ["phase", "statusCode", "upstreamCode", "operation"])) return false;
  const item = value as HeygenPreparationFailureDiagnostic;
  return ["voice_status", "voice_binding"].includes(item.phase) && Number.isInteger(item.statusCode) && item.statusCode >= 0 && item.statusCode <= 599 &&
    typeof item.upstreamCode === "string" && /^[a-z][a-z0-9_]{0,79}$/i.test(item.upstreamCode) &&
    (item.operation === undefined || (item.phase === "voice_status" ? item.operation === "get_voice" : item.operation === "patch_avatar" || item.operation === "get_avatar"));
}
function failureDiagnostic(error: HeygenApiError, phase: HeygenPreparationFailureDiagnostic["phase"]): HeygenPreparationFailureDiagnostic {
  return {
    phase,
    statusCode: Number.isInteger(error.statusCode) && error.statusCode >= 0 && error.statusCode <= 599 ? error.statusCode : 0,
    upstreamCode: /^[a-z][a-z0-9_]{0,79}$/i.test(error.upstreamCode) ? error.upstreamCode : "request_failed",
    ...(error.operation === "get_voice" && phase === "voice_status" || (error.operation === "patch_avatar" || error.operation === "get_avatar") && phase === "voice_binding" ? { operation: error.operation } : {}),
  };
}
function asset(value: unknown): boolean {
  return Boolean(value && typeof value === "object" && only(value, ["type", "asset_id"]) &&
    (value as { type?: unknown }).type === "asset_id" && identifier((value as { asset_id?: unknown }).asset_id));
}
function text(value: unknown) { return typeof value === "string" && value.trim().length > 0 && value.length <= 8_000 && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(value); }
function scene(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const item = value as HeygenStudioScene;
  if (item.type === "image") return only(item, ["type", "source", "script", "voice_id", "duration"]) && asset(item.source) &&
    (item.script !== undefined ? text(item.script) && identifier(item.voice_id) && item.duration === undefined
      : item.voice_id === undefined && typeof item.duration === "number" && item.duration > 0 && item.duration <= 30);
  if (item.type !== "avatar_video" || !only(item, ["type", "input"]) || !item.input || typeof item.input !== "object") return false;
  const input = item.input;
  // Old cutout jobs remain resumable; complete scenes retain their own background.
  const nativeScene = (input.remove_background === false || input.remove_background === undefined) && input.background === undefined;
  const legacyCutout = input.remove_background === true && Boolean(input.background &&
    only(input.background, ["type", "source"]) && input.background.type === "image" && asset(input.background.source));
  // Already accepted jobs can omit the pin. New jobs explicitly retain Avatar IV,
  // never arbitrary engine settings supplied through a private checkpoint.
  const engine: unknown = input.engine;
  const validEngine = engine === undefined || Boolean(engine && typeof engine === "object" && !Array.isArray(engine) &&
    only(engine, ["type"]) && (engine as { type?: unknown }).type === "avatar_iv");
  return only(input, ["type", "avatar_id", "engine", "background", "remove_background", "expressiveness", "script", "voice_id", "audio_asset_id"]) &&
    input.type === "avatar" && identifier(input.avatar_id) && (nativeScene || legacyCutout) && validEngine &&
    (input.expressiveness === undefined || input.expressiveness === "low") &&
    (input.script !== undefined ? text(input.script) && identifier(input.voice_id) && input.audio_asset_id === undefined
      : identifier(input.audio_asset_id) && input.voice_id === undefined);
}

export function assertHeygenPreparedVideo(value: unknown, scope: { accountId: string; jobId: string }, task: AiMediaPendingVideo): asserts value is HeygenPreparedVideo {
  if (!value || typeof value !== "object" || Array.isArray(value) || Buffer.byteLength(JSON.stringify(value)) > HEYGEN_PREPARATION_MAX_BYTES) throw new Error("ai_media_heygen_preparation_invalid");
  const item = value as HeygenPreparedVideo;
  const input = item.input;
  const reservation = item.reservation;
  if (!only(item, ["version", "accountId", "jobId", "createdAt", "state", "idempotencyKey", "input", "reservation", "videoId", "failureCode", "failureDiagnostic", ...(item.version === 2 ? ["kind", "voiceBindings"] : [])]) ||
    ![1, 2].includes(item.version) || item.accountId !== scope.accountId || item.jobId !== scope.jobId ||
    !UUID.test(item.accountId) || !UUID.test(item.jobId) || !Number.isSafeInteger(item.createdAt) || item.createdAt <= 0 ||
    !["waiting", "submitting", "submitted", "failed"].includes(item.state) || !/^inrcy-[a-f0-9]{40}$/.test(item.idempotencyKey) ||
    !input || input.title !== item.idempotencyKey ||
    (item.state === "submitted" ? !identifier(item.videoId) : item.videoId !== undefined) ||
    (item.state === "failed" ? !["voice_clone_failed", "voice_binding_failed", "voice_preparation_timeout", "submission_rejected", "submission_uncertain"].includes(String(item.failureCode)) : item.failureCode !== undefined) ||
    (item.failureDiagnostic !== undefined && (item.state !== "failed" || !validFailureDiagnostic(item.failureDiagnostic)))) {
    throw new Error("ai_media_heygen_preparation_invalid");
  }
  // Every private clone must still be attached to its original scene, never swapped for a public voice.
  let usedVoices: Set<string | undefined>;
  if (item.version === 1) {
    const studio = item.input;
    if (task.model !== "heygen-avatar-iv" || !only(studio, ["title", "aspect_ratio", "resolution", "scenes"]) ||
      !["1:1", "4:5", "9:16", "16:9"].includes(studio.aspect_ratio) || !["720p", "1080p"].includes(studio.resolution) ||
      !Array.isArray(studio.scenes) || studio.scenes.length < 1 || studio.scenes.length > 50 || !studio.scenes.every(scene)) throw new Error("ai_media_heygen_preparation_invalid");
    usedVoices = new Set(studio.scenes.map(s => s.type === "image" ? s.voice_id : s.input.voice_id).filter(Boolean));
  } else {
    if (task.model !== "heygen-cinematic-avatar" || item.kind !== "cinematic_avatar") throw new Error("ai_media_heygen_preparation_invalid");
    try { assertHeygenCinematicAvatarRequest(item.input); } catch { throw new Error("ai_media_heygen_preparation_invalid"); }
    const bindings = item.voiceBindings;
    if (!Array.isArray(bindings) || bindings.length !== item.input.avatar_id.length || bindings.length < 1 || bindings.length > 3 ||
      bindings.some((binding, index) => !binding || !only(binding, ["groupId", "lookId", "voiceId"]) ||
        !identifier(binding.groupId) || !identifier(binding.lookId) || !identifier(binding.voiceId) || binding.lookId !== item.input.avatar_id[index] || !task.temporaryAvatarGroupIds.includes(binding.groupId)) ||
      new Set(bindings.map(binding => binding.groupId)).size !== bindings.length || task.temporaryAvatarGroupIds.length !== bindings.length ||
      (item.input.references || []).some(reference => !task.temporaryAssetIds.includes(reference.asset_id))) throw new Error("ai_media_heygen_preparation_invalid");
    usedVoices = new Set(bindings.map(binding => binding.voiceId));
  }
  if (!task.temporaryVoiceIds.every(id => usedVoices.has(id))) throw new Error("ai_media_heygen_preparation_invalid");
  if (reservation !== null && (!reservation || !only(reservation, ["id", "accountId", "estimatedInputTokens", "reservedOutputTokens", "estimatedCostMicroUsd", "windowIds", "state"]) ||
    !identifier(reservation.id) || reservation.accountId !== scope.accountId || reservation.state !== "reserved" ||
    reservation.estimatedInputTokens !== 0 || reservation.reservedOutputTokens !== 0 || reservation.estimatedCostMicroUsd !== task.estimatedCostMicroUsd ||
    !reservation.windowIds || !only(reservation.windowIds, ["day", "month"]) || !/^\d{4}-\d{2}-\d{2}$/.test(reservation.windowIds.day) || !/^\d{4}-\d{2}$/.test(reservation.windowIds.month))) {
    throw new Error("ai_media_heygen_preparation_invalid");
  }
}

type Client = ReturnType<typeof createHeygenApiClient>;
export type HeygenPreparationResult = { status: "pending" } | { status: "submitted"; videoId: string } | { status: "failed"; code: NonNullable<HeygenPreparedVideo["failureCode"]>; diagnostic?: HeygenPreparationFailureDiagnostic };

/** Settle the same reservation atomically, retaining paid looks even without a render. */
export async function settleHeygenPreparationAccount(task: AiMediaPendingVideo, preparation: HeygenPreparedVideo, billable: boolean): Promise<void> {
  const reservation = preparation.reservation ? { ...preparation.reservation } : null;
  const preparationCost = preparation.version === 2
    ? task.temporaryAvatarGroupIds.length * HEYGEN_PHOTO_AVATAR_CREATION_COST_MICRO_USD : 0;
  if (billable || preparationCost > 0) {
    await commitAiGatewayAccountAttempt({ reservation, feature: "media.video", model: task.model,
      usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
      actualCostMicroUsd: billable ? task.estimatedCostMicroUsd : preparationCost });
  } else await rollbackAiGatewayAccountAttempt(reservation);
}

/** Runs only under the existing composition lease. No cloning or asset generation occurs here. */
export async function resumeHeygenVoicePreparation(args: {
  task: AiMediaPendingVideo;
  preparation: HeygenPreparedVideo;
  client: Pick<Client, "getVoiceStatus" | "submitVideo"> & Partial<Pick<Client, "bindAvatarVoice" | "submitCinematicAvatarVideo">>;
  save: (value: HeygenPreparedVideo) => Promise<void>;
  accepted: (videoId: string) => Promise<void>;
  assertLease: () => Promise<void>;
  now?: number;
}): Promise<HeygenPreparationResult> {
  const { task, preparation, client } = args;
  assertHeygenPreparedVideo(preparation, preparation, task);
  const account = (billable: boolean) => settleHeygenPreparationAccount(task, preparation, billable);
  const fail = async (code: NonNullable<HeygenPreparedVideo["failureCode"]>, diagnostic?: HeygenPreparationFailureDiagnostic): Promise<HeygenPreparationResult> => {
    await args.save({ ...preparation, state: "failed", failureCode: code, ...(diagnostic ? { failureDiagnostic: diagnostic } : {}) });
    await account(code === "submission_uncertain");
    return { status: "failed", code, ...(diagnostic ? { diagnostic } : {}) };
  };
  if (preparation.state === "failed") { await account(preparation.failureCode === "submission_uncertain"); return { status: "failed", code: preparation.failureCode!, ...(preparation.failureDiagnostic ? { diagnostic: preparation.failureDiagnostic } : {}) }; }
  if (preparation.state === "submitted") { await account(true); return { status: "submitted", videoId: preparation.videoId! }; }
  const elapsed = (args.now ?? Date.now()) - preparation.createdAt;
  if (elapsed < -60_000) throw new Error("ai_media_heygen_preparation_invalid");
  if (elapsed > MAX_WAIT_MS) return fail(preparation.state === "submitting" ? "submission_uncertain" : "voice_preparation_timeout");
  // A process may have stopped after POST but before its acknowledgement. Never submit twice.
  if (preparation.state === "submitting") return { status: "pending" };
  const voiceIds = preparation.version === 2 ? [...new Set(preparation.voiceBindings.map(binding => binding.voiceId))] : task.temporaryVoiceIds;
  let states: Array<"ACTIVE" | "PENDING" | "FAILED">;
  try { states = await Promise.all(voiceIds.map(id => client.getVoiceStatus(id))); }
  catch (error) {
    if (preparation.version === 2 && error instanceof HeygenApiError && [0, 409, 429, 500, 502, 503, 504].includes(error.statusCode)) return { status: "pending" };
    if (preparation.version === 2 && error instanceof HeygenApiError) return fail("voice_binding_failed", failureDiagnostic(error, "voice_status"));
    throw error;
  }
  if (states.includes("FAILED")) return fail("voice_clone_failed");
  if (states.some(status => status !== "ACTIVE")) return { status: "pending" };
  if (preparation.version === 2) {
    if (!client.bindAvatarVoice || !client.submitCinematicAvatarVideo) throw new Error("ai_media_heygen_preparation_client_invalid");
    for (const [index, binding] of preparation.voiceBindings.entries()) {
      await args.assertLease();
      try { await client.bindAvatarVoice(binding.groupId, binding.voiceId, preparation.idempotencyKey + "-voice-" + index); }
      catch (error) {
        if (error instanceof HeygenApiError && [0, 409, 429, 500, 502, 503, 504].includes(error.statusCode)) return { status: "pending" };
        // An instant clone can already be ACTIVE while the avatar catalogue has
        // not published it yet. Retry only this tracked private clone and exact
        // rejection, with the same binding key, within the short preparation window.
        const bindingElapsed = (args.now ?? Date.now()) - preparation.createdAt;
        if (error instanceof HeygenApiError && error.statusCode === 400 && error.upstreamCode === "invalid_parameter" &&
          error.operation === "patch_avatar" && error.reason === "avatar_voice_not_found" &&
          task.temporaryVoiceIds.includes(binding.voiceId) && bindingElapsed >= 0 && bindingElapsed <= PRIVATE_VOICE_AVATAR_PROPAGATION_WAIT_MS) return { status: "pending" };
        if (error instanceof HeygenApiError) return fail("voice_binding_failed", failureDiagnostic(error, "voice_binding"));
        throw error;
      }
    }
  }
  await args.assertLease();
  const submitting: HeygenPreparedVideo = { ...preparation, state: "submitting" };
  await args.save(submitting); // Mandatory durable fence before the billable POST.
  await args.assertLease();
  let videoId: string;
  try { videoId = preparation.version === 2
    ? await client.submitCinematicAvatarVideo!(preparation.input, preparation.idempotencyKey)
    : await client.submitVideo(preparation.input, preparation.idempotencyKey); }
  catch (error) {
    if (preparation.version === 2 && error instanceof HeygenApiError && error.statusCode === 409) {
      if (error.upstreamCode === "resource_not_ready") {
        // An explicit readiness rejection accepted no video. Retain the same
        // identities and key while waiting; an in-flight replay stays fenced.
        await args.save({ ...preparation, state: "waiting" });
      } else await account(true);
      return { status: "pending" };
    }
    if (error instanceof HeygenApiError && !error.uncertain) return fail("submission_rejected");
    await account(true);
    return { status: "pending" };
  }
  const submitted: HeygenPreparedVideo = { ...preparation, state: "submitted", videoId };
  const stores = await Promise.allSettled([args.save(submitted), args.accepted(videoId)]);
  await account(true);
  if (stores.every(result => result.status === "rejected")) throw new Error("ai_media_heygen_preparation_receipt_unavailable");
  return { status: "submitted", videoId };
}
