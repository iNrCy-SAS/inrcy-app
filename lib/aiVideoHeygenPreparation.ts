import "server-only";
import { commitAiGatewayAccountAttempt, rollbackAiGatewayAccountAttempt, type AiGatewayAccountAttemptReservation } from "@/lib/aiGatewayAccountGuard";
import { HeygenApiError, type createHeygenApiClient, type HeygenStudioScene } from "./aiVideoHeygenApi.ts";
import type { AiMediaPendingVideo } from "./aiMediaPendingVideo.ts";

export const HEYGEN_PREPARATION_FILE = "heygen-preparation.json";
export const HEYGEN_PREPARATION_MAX_BYTES = 131_072;
const MAX_WAIT_MS = 20 * 60_000;
const ID = /^[a-zA-Z0-9_-]{1,180}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Contains spoken text: store only in the existing private composition bucket. */
export type HeygenPreparedVideo = {
  version: 1;
  accountId: string;
  jobId: string;
  createdAt: number;
  state: "waiting" | "submitting" | "submitted" | "failed";
  idempotencyKey: string;
  input: { title: string; aspect_ratio: string; resolution: string; scenes: HeygenStudioScene[] };
  reservation: AiGatewayAccountAttemptReservation | null;
  videoId?: string;
  failureCode?: "voice_clone_failed" | "voice_preparation_timeout" | "submission_rejected" | "submission_uncertain";
};

const only = (value: object, keys: string[]) => Object.keys(value).every(key => keys.includes(key));
const identifier = (value: unknown) => typeof value === "string" && ID.test(value);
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
  if (!only(item, ["version", "accountId", "jobId", "createdAt", "state", "idempotencyKey", "input", "reservation", "videoId", "failureCode"]) ||
    item.version !== 1 || item.accountId !== scope.accountId || item.jobId !== scope.jobId ||
    !UUID.test(item.accountId) || !UUID.test(item.jobId) || !Number.isSafeInteger(item.createdAt) || item.createdAt <= 0 ||
    !["waiting", "submitting", "submitted", "failed"].includes(item.state) || !/^inrcy-[a-f0-9]{40}$/.test(item.idempotencyKey) ||
    !input || !only(input, ["title", "aspect_ratio", "resolution", "scenes"]) || input.title !== item.idempotencyKey ||
    !["1:1", "4:5", "9:16", "16:9"].includes(input.aspect_ratio) || !["720p", "1080p"].includes(input.resolution) ||
    !Array.isArray(input.scenes) || input.scenes.length < 1 || input.scenes.length > 50 || !input.scenes.every(scene) ||
    (item.state === "submitted" ? !identifier(item.videoId) : item.videoId !== undefined) ||
    (item.state === "failed" ? !["voice_clone_failed", "voice_preparation_timeout", "submission_rejected", "submission_uncertain"].includes(String(item.failureCode)) : item.failureCode !== undefined)) {
    throw new Error("ai_media_heygen_preparation_invalid");
  }
  // Every private clone must still be attached to its original scene, never swapped for a public voice.
  const usedVoices = new Set(input.scenes.map(s => s.type === "image" ? s.voice_id : s.input.voice_id).filter(Boolean));
  if (!task.temporaryVoiceIds.every(id => usedVoices.has(id))) throw new Error("ai_media_heygen_preparation_invalid");
  if (reservation !== null && (!reservation || !only(reservation, ["id", "accountId", "estimatedInputTokens", "reservedOutputTokens", "estimatedCostMicroUsd", "windowIds", "state"]) ||
    !identifier(reservation.id) || reservation.accountId !== scope.accountId || reservation.state !== "reserved" ||
    reservation.estimatedInputTokens !== 0 || reservation.reservedOutputTokens !== 0 || reservation.estimatedCostMicroUsd !== task.estimatedCostMicroUsd ||
    !reservation.windowIds || !only(reservation.windowIds, ["day", "month"]) || !/^\d{4}-\d{2}-\d{2}$/.test(reservation.windowIds.day) || !/^\d{4}-\d{2}$/.test(reservation.windowIds.month))) {
    throw new Error("ai_media_heygen_preparation_invalid");
  }
}

type Client = ReturnType<typeof createHeygenApiClient>;
export type HeygenPreparationResult = { status: "pending" } | { status: "submitted"; videoId: string } | { status: "failed"; code: NonNullable<HeygenPreparedVideo["failureCode"]> };

/** Runs only under the existing composition lease. No cloning or asset generation occurs here. */
export async function resumeHeygenVoicePreparation(args: {
  task: AiMediaPendingVideo;
  preparation: HeygenPreparedVideo;
  client: Pick<Client, "getVoiceStatus" | "submitVideo">;
  save: (value: HeygenPreparedVideo) => Promise<void>;
  accepted: (videoId: string) => Promise<void>;
  assertLease: () => Promise<void>;
  now?: number;
}): Promise<HeygenPreparationResult> {
  const { task, preparation, client } = args;
  assertHeygenPreparedVideo(preparation, preparation, task);
  const account = async (billable: boolean) => {
    // Redis commits/rollbacks are atomic and idempotent, including on another worker.
    const reservation = preparation.reservation ? { ...preparation.reservation } : null;
    if (billable) await commitAiGatewayAccountAttempt({ reservation, feature: "media.video", model: task.model,
      usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 }, actualCostMicroUsd: task.estimatedCostMicroUsd });
    else await rollbackAiGatewayAccountAttempt(reservation);
  };
  const fail = async (code: NonNullable<HeygenPreparedVideo["failureCode"]>): Promise<HeygenPreparationResult> => {
    await args.save({ ...preparation, state: "failed", failureCode: code });
    await account(code === "submission_uncertain");
    return { status: "failed", code };
  };
  if (preparation.state === "failed") { await account(preparation.failureCode === "submission_uncertain"); return { status: "failed", code: preparation.failureCode! }; }
  if (preparation.state === "submitted") { await account(true); return { status: "submitted", videoId: preparation.videoId! }; }
  const elapsed = (args.now ?? Date.now()) - preparation.createdAt;
  if (elapsed < -60_000) throw new Error("ai_media_heygen_preparation_invalid");
  if (elapsed > MAX_WAIT_MS) return fail(preparation.state === "submitting" ? "submission_uncertain" : "voice_preparation_timeout");
  // A process may have stopped after POST but before its acknowledgement. Never submit twice.
  if (preparation.state === "submitting") return { status: "pending" };
  const states = await Promise.all(task.temporaryVoiceIds.map(id => client.getVoiceStatus(id)));
  if (states.includes("FAILED")) return fail("voice_clone_failed");
  if (states.some(status => status !== "ACTIVE")) return { status: "pending" };
  await args.assertLease();
  const submitting: HeygenPreparedVideo = { ...preparation, state: "submitting" };
  await args.save(submitting); // Mandatory durable fence before the billable POST.
  await args.assertLease();
  let videoId: string;
  try { videoId = await client.submitVideo(preparation.input, preparation.idempotencyKey); }
  catch (error) {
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
