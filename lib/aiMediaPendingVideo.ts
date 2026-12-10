import type { HeygenPreparedVideo } from "./aiVideoHeygenPreparation.ts";

export const AI_MEDIA_MAX_PROVIDER_VIDEO_DURATION_SECONDS = 3_600;

/** Bounded to the maximum two-plan speech envelope at HeyGen pricing. */
export const AI_MEDIA_HEYGEN_MAX_ESTIMATED_COST_MICRO_USD = 400_000_000;

/** Persisted provider identifiers only; never credentials, recordings or signed URLs. */
export type AiMediaPendingVideo = {
  provider: "heygen-direct";
  model: "heygen-avatar-iv" | "heygen-video-1" | "heygen-cinematic-avatar";
  videoId: string;
  temporaryVoiceIds: string[];
  temporaryAvatarGroupIds: string[];
  temporaryAssetIds: string[];
  estimatedCostMicroUsd: number;
  /** Accepted private voice preparation, before any billable video POST. */
  stage?: "voice_preparation";
  /** Private preparation also holds the idempotent supplier-accounting reservation. */
  preparedVoice?: true;
};

const ID = /^[a-zA-Z0-9_-]{1,180}$/;
export function isAiMediaPendingVideo(value: unknown): value is AiMediaPendingVideo {
  if (!value || typeof value !== "object") return false;
  const task = value as AiMediaPendingVideo;
  return task.provider === "heygen-direct" && ["heygen-avatar-iv", "heygen-video-1", "heygen-cinematic-avatar"].includes(task.model) &&
    (task.stage === undefined || (task.stage === "voice_preparation" && task.videoId === "voice-preparation" &&
      (task.model === "heygen-avatar-iv" && task.temporaryVoiceIds?.length > 0 || task.model === "heygen-cinematic-avatar"))) &&
    (task.preparedVoice === undefined || task.preparedVoice === true && task.model !== "heygen-video-1") &&
    typeof task.videoId === "string" && ID.test(task.videoId) &&
    Array.isArray(task.temporaryVoiceIds) && task.temporaryVoiceIds.length <= (task.model === "heygen-cinematic-avatar" ? 3 : 4) &&
    task.temporaryVoiceIds.every(id => typeof id === "string" && ID.test(id)) &&
    Array.isArray(task.temporaryAvatarGroupIds) && task.temporaryAvatarGroupIds.length <= (task.model === "heygen-cinematic-avatar" ? 3 : 5) &&
    (task.model !== "heygen-cinematic-avatar" || task.temporaryAvatarGroupIds.length > 0) &&
    task.temporaryAvatarGroupIds.every(id => typeof id === "string" && ID.test(id)) &&
    // Avatar IV can retain one original photo and one separate background for
    // each of five looks, plus a shared silence asset. Cinematic keeps its cap.
    Array.isArray(task.temporaryAssetIds) && task.temporaryAssetIds.length <= (task.model === "heygen-avatar-iv" ? 11 : task.model === "heygen-cinematic-avatar" ? 6 : 5) &&
    task.temporaryAssetIds.every(id => typeof id === "string" && ID.test(id)) &&
    Number.isSafeInteger(task.estimatedCostMicroUsd) && task.estimatedCostMicroUsd >= 0 && task.estimatedCostMicroUsd <= AI_MEDIA_HEYGEN_MAX_ESTIMATED_COST_MICRO_USD;
}

/** A successful asynchronous submission, not a provider or quality failure. */
export class AiVideoProviderPending extends Error {
  readonly task: AiMediaPendingVideo;
  private readonly accepted?: () => Promise<void>;
  private acceptance?: Promise<void>;
  /** Transient input for private checkpoint storage; never job metadata. */
  readonly preparation?: HeygenPreparedVideo;
  constructor(task: AiMediaPendingVideo, accepted?: () => Promise<void>, preparation?: HeygenPreparedVideo) {
    super("ai_media_provider_pending");
    this.name = "AiVideoProviderPending";
    if (!isAiMediaPendingVideo(task)) throw new Error("ai_media_pending_video_invalid");
    this.task = task;
    this.accepted = accepted;
    this.preparation = preparation;
  }
  /** Run only after the caller has anchored this accepted ID in its checkpoint. */
  recordAcceptance(): Promise<void> { return this.acceptance ??= this.accepted?.() ?? Promise.resolve(); }
}

export function isAiVideoProviderPending(error: unknown): error is AiVideoProviderPending {
  return error instanceof AiVideoProviderPending;
}
