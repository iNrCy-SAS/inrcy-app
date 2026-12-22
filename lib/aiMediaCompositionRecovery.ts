import "server-only";

import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { composeOriginalAiVideo } from "@/lib/aiMediaGeneratedVideo";
import { getExistingGeneratedAiMedia, saveGeneratedAiMediaDraft } from "@/lib/aiGeneratedMediaRegistry";
import { completeAiMediaGeneration, expireAiMediaGenerationReservations, failAiMediaGeneration } from "@/lib/aiMediaGenerationQuota";
import { AI_MEDIA_MAX_PROVIDER_VIDEO_DURATION_SECONDS, isAiMediaPendingVideo, type AiMediaPendingVideo } from "./aiMediaPendingVideo.ts";
import { findAiMediaSoundtrack, getAiMediaSoundtrackAssetRelativePath, isEpidemicSoundtrackId } from "@/lib/aiMediaSoundtrackCatalog";
import type { NormalizedAiVideo } from "@/lib/aiMediaNormalizer";
import type { HeygenPreparedVideo } from "./aiVideoHeygenPreparation.ts";

export type AiMediaCompositionInput = Omit<Parameters<typeof composeOriginalAiVideo>[0], "signal">;
export type AiMediaCompositionCheckpoint = { accountId: string; jobId: string; leaseToken: string };
export type AiMediaCompositionRecoveryOutcome =
  | { status: "idle" }
  | { status: "completed"; accountId: string; jobId: string; mediaId: string }
  | { status: "retry_pending" | "failed"; accountId: string; jobId: string };

const BUCKET = "inrcy-ai-composition";
const LEGACY_BUCKET = "inrcy-pro-media";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_CLIP_BYTES = 128 * 1024 * 1024;
const MAX_AUX_BYTES = 32 * 1024 * 1024;
const hash = (buffer: Buffer) => createHash("sha256").update(buffer).digest("hex");
function uuid(value: string) { if (!UUID.test(value)) throw new Error("ai_media_composition_scope_invalid"); return value.toLowerCase(); }
function prefix(accountId: string, jobId: string) { return `${uuid(accountId)}/_composition-recovery/${uuid(jobId)}/`; }
function parameters(checkpoint: AiMediaCompositionCheckpoint) {
  return { p_account_id: uuid(checkpoint.accountId), p_job_id: uuid(checkpoint.jobId), p_lease_token: uuid(checkpoint.leaseToken) };
}
async function rpc(name: string, args: Record<string, unknown> = {}) {
  const result = await supabaseAdmin.rpc(name, args);
  if (result.error) throw new Error(`ai_media_composition_rpc_failed:${name}`, { cause: result.error });
  return result.data;
}

type Asset = { file: string; bytes: number; sha256: string };
type Manifest = {
  version: 1 | 2; accountId: string; jobId: string; width: number; height: number; durationSeconds: number;
  pendingProvider?: AiMediaPendingVideo;
  nativeAudioMode: "ambience" | "dialogue" | "mute";
  preserveComposition?: boolean;
  /** Explicit render copy only; never the visual brief or generation prompt. */
  subtitles?: { script: string; source?: "native" } | null;
  clips: Array<Asset & { durationSeconds: number; sourceStartSeconds?: number }>;
  overlays: Asset[];
  narration: (Asset & { extension: "wav" | "mp3" | "ogg" | "aac"; mimeType: string; model: string; voice: string }) | null;
  soundtrack: (Asset & { id: string; durationSeconds: number }) | null;
  metadata: Record<string, unknown>;
};

function soundtrackStartMs(value: unknown, id: unknown): number {
  if (value === undefined || value === 0) return 0;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 ||
      (isEpidemicSoundtrackId(id) ? value > 86_400_000 : !findAiMediaSoundtrack(id) || value >= 24_000)) {
    throw new Error("ai_media_composition_soundtrack_invalid");
  }
  return value;
}

/** Persist diagnostics only: brief/prompt and unrelated dialogue never enter metadata. */
function safeMetadata(input: Record<string, unknown>) {
  const output: Record<string, unknown> = {};
  for (const key of ["provider", "model", "prompt_version", "prompt_sha256", "casting_variant_key", "soundtrack_id", "video_engine_result", "format", "video_engine", "video_resolution", "creation_mode", "heygen_video_mode"]) {
    const value = input[key];
    if (value === null) output[key] = null;
    else if (typeof value === "string" && !value.includes("://") && /^[a-z0-9_.:/+\-]{1,300}$/i.test(value)) output[key] = value;
  }
  for (const key of ["provider_request_ids", "warnings"]) if (Array.isArray(input[key])) {
    output[key] = input[key].filter(value => typeof value === "string" && !value.includes("://") && /^[a-z0-9_.:/+>\-]{1,300}$/i.test(value)).slice(0, 50);
  }
  for (const key of ["native_character_dialogue_preserved", "native_voiceover_preserved", "video_finishing_requested", "video_text_overlay_required"]) if (typeof input[key] === "boolean") output[key] = input[key];
  if (typeof input.estimated_cost_micro_usd === "number" && Number.isSafeInteger(input.estimated_cost_micro_usd) && input.estimated_cost_micro_usd >= 0) output.estimated_cost_micro_usd = input.estimated_cost_micro_usd;
  const soundtrack = input.soundtrack as { id?: unknown } | undefined;
  const definition = findAiMediaSoundtrack(soundtrack?.id);
  if (definition) output.soundtrack_id = definition.id;
  const startMs = soundtrackStartMs(input.soundtrack_start_ms, output.soundtrack_id);
  if (startMs) output.soundtrack_start_ms = startMs;
  if (isEpidemicSoundtrackId(output.soundtrack_id) && typeof input.soundtrack_sha256 === "string" && /^[a-f0-9]{64}$/.test(input.soundtrack_sha256)) {
    output.soundtrack_sha256 = input.soundtrack_sha256;
  }
  if (input.pipeline_timings_ms && typeof input.pipeline_timings_ms === "object") {
    output.pipeline_timings_ms = Object.fromEntries(Object.entries(input.pipeline_timings_ms).filter(([key, value]) =>
      /^[a-z0-9_]{1,80}$/i.test(key) && typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 3_600_000));
  }
  return output;
}

function validateLayout(input: Pick<Manifest, "width" | "height" | "durationSeconds" | "clips" | "overlays" | "nativeAudioMode">) {
  if (![input.width, input.height].every(n => Number.isInteger(n) && n >= 320 && n <= 2160) ||
    !Number.isInteger(input.durationSeconds) || input.durationSeconds < 4 || input.durationSeconds > 30 ||
    !["ambience", "dialogue", "mute"].includes(input.nativeAudioMode) ||
    !Array.isArray(input.clips) || input.clips.length < 1 || input.clips.length > 2 ||
    !Array.isArray(input.overlays) || input.overlays.length !== input.clips.length ||
    input.clips.some(c => !Number.isInteger(c.durationSeconds) || c.durationSeconds < 4 || c.durationSeconds > 30 ||
      (c.sourceStartSeconds !== undefined && (!Number.isFinite(c.sourceStartSeconds) || c.sourceStartSeconds < 0 || c.sourceStartSeconds > 30))) ||
    input.clips.reduce((total, c) => total + c.durationSeconds, 0) !== input.durationSeconds) throw new Error("ai_media_composition_manifest_invalid");
}

function validateSubtitles(value: Manifest["subtitles"]) {
  if (value != null && (typeof value !== "object" || (value.source !== undefined && value.source !== "native") || typeof value.script !== "string" || !value.script.trim() || value.script.length > 4_000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(value.script))) {
    throw new Error("ai_media_composition_subtitles_invalid");
  }
}

const PENDING_RECEIPT = "ai_media_pending_video_receipt";
type PendingReceipt = { version: 1; accountId: string; jobId: string; actorAuthUserId: string; manifestPath: string; manifest: Manifest };

function checkpointFor(args: { accountId: string; jobId: string; checkpoint?: AiMediaCompositionCheckpoint }): AiMediaCompositionCheckpoint {
  const value = { accountId: uuid(args.accountId), jobId: uuid(args.jobId), leaseToken: args.checkpoint?.leaseToken || randomUUID() };
  uuid(value.leaseToken);
  if (args.checkpoint && (args.checkpoint.accountId !== value.accountId || args.checkpoint.jobId !== value.jobId)) throw new Error("ai_media_composition_scope_invalid");
  return value;
}
async function assertPrivateCompositionBucket() {
  const result = await supabaseAdmin.storage.getBucket(BUCKET);
  if (result.error || !result.data || result.data.public) throw new Error("ai_media_composition_private_bucket_required", { cause: result.error });
}
/** Reserve the private recovery anchor before an asynchronous supplier may charge. */
export async function startPendingAiMediaVideoAnchor(args: { accountId: string; jobId: string; authUserId: string }): Promise<AiMediaCompositionCheckpoint> {
  const checkpoint = checkpointFor(args);
  await assertPrivateCompositionBucket();
  await rpc("start_ai_media_composition_checkpoint_v2", { ...parameters(checkpoint), p_actor_auth_user_id: uuid(args.authUserId) });
  return checkpoint;
}
/** Compensate an unanchored preparation while retaining paid looks; a ready/claimed render is immutable. */
export async function abandonPendingHeygenVoicePreparation(args: {
  checkpoint: AiMediaCompositionCheckpoint; task: AiMediaPendingVideo; preparation: HeygenPreparedVideo;
}): Promise<boolean> {
  if (args.task.stage !== "voice_preparation" || !isAiMediaPendingVideo(args.task)) throw new Error("ai_media_composition_provider_invalid");
  const preparationModule = await import("./aiVideoHeygenPreparation.ts");
  const assertPreparation: typeof preparationModule.assertHeygenPreparedVideo = preparationModule.assertHeygenPreparedVideo;
  assertPreparation(args.preparation, args.checkpoint, args.task);
  if (args.preparation.state !== "waiting") throw new Error("ai_media_composition_provider_invalid");
  // This existing RPC atomically requires our exact token AND state=uploading.
  // A lost ready acknowledgement or another worker can never be compensated.
  if ((await rpc("abandon_ai_media_composition_checkpoint", parameters(args.checkpoint))) !== true) return false;
  const { cleanupHeygenTemporaryResources } = await import("./aiVideoProviderHeygen.ts");
  const settlement = await Promise.allSettled([
    cleanupHeygenTemporaryResources(args.task), preparationModule.settleHeygenPreparationAccount(args.task, args.preparation, false),
  ]);
  if (settlement.some(value => value.status === "rejected")) console.warn("[ai-media] abandoned voice preparation cleanup deferred", { jobId: args.checkpoint.jobId });
  await failAiMediaGeneration({ accountId: args.checkpoint.accountId, jobId: args.checkpoint.jobId,
    errorCode: "AI_MEDIA_VOICE_PREPARATION_SAVE_FAILED",
    errorMessage: "La préparation de la voix n’a pas pu être enregistrée. Aucun rendu vidéo n’a été lancé. Réessayez dans quelques instants." });
  return true;
}
function receiptJobQuery(scope: { accountId: string; jobId: string; actorAuthUserId: string }) {
  return supabaseAdmin.from("ai_media_generation_jobs").select("metadata").eq("account_id", uuid(scope.accountId))
    .eq("id", uuid(scope.jobId)).eq("actor_auth_user_id", uuid(scope.actorAuthUserId)).in("status", ["reserved", "processing"]);
}
function validatePendingReceipt(value: unknown, scope: { accountId: string; jobId: string; actorAuthUserId: string }, manifestPath?: string): PendingReceipt {
  if (!value || typeof value !== "object" || Array.isArray(value) || Buffer.byteLength(JSON.stringify(value)) > 16_384) throw new Error("ai_media_composition_receipt_invalid");
  const receipt = value as PendingReceipt;
  const expectedPrefix = prefix(scope.accountId,scope.jobId);
  const suffix = typeof receipt.manifestPath === "string" ? receipt.manifestPath.slice(expectedPrefix.length) : "";
  if (Object.keys(receipt).some(key => !["version","accountId","jobId","actorAuthUserId","manifestPath","manifest"].includes(key)) || receipt.version !== 1 ||
      receipt.accountId !== scope.accountId || receipt.jobId !== scope.jobId || receipt.actorAuthUserId !== scope.actorAuthUserId ||
      typeof receipt.manifestPath !== "string" || !receipt.manifestPath.startsWith(expectedPrefix) || !suffix.endsWith("/manifest.json") || !UUID.test(suffix.slice(0,-"/manifest.json".length)) ||
      (manifestPath !== undefined && receipt.manifestPath !== manifestPath)) throw new Error("ai_media_composition_receipt_scope_invalid");
  const manifest = receipt.manifest;
  if (!manifest || manifest.version !== 2 || manifest.accountId !== scope.accountId || manifest.jobId !== scope.jobId || !isAiMediaPendingVideo(manifest.pendingProvider) ||
      manifest.metadata?.provider !== "heygen-direct" || manifest.metadata?.video_engine !== "heygen-avatar" || manifest.metadata?.video_finishing_requested !== false ||
      manifest.narration !== null || manifest.soundtrack !== null || manifest.subtitles != null ||
      Object.keys(manifest).some(key => !["version","accountId","jobId","pendingProvider","width","height","durationSeconds","nativeAudioMode","preserveComposition","clips","overlays","narration","soundtrack","metadata"].includes(key))) throw new Error("ai_media_composition_receipt_invalid");
  const cleanMetadata = safeMetadata(manifest.metadata);
  if (Object.keys(manifest.metadata).length !== Object.keys(cleanMetadata).length || Object.entries(cleanMetadata).some(([key,value]) => JSON.stringify(value) !== JSON.stringify(manifest.metadata[key]))) throw new Error("ai_media_composition_receipt_invalid");
  if (Object.keys(manifest.pendingProvider).some(key => !["provider","model","videoId","temporaryVoiceIds","temporaryAvatarGroupIds","temporaryAssetIds","estimatedCostMicroUsd","stage","preparedVoice"].includes(key))) throw new Error("ai_media_composition_receipt_invalid");
  validateLayout(manifest);
  for (const [index,asset] of manifest.clips.entries()) if (asset.file !== "clip-"+index+".mp4" || asset.bytes !== 0 || asset.sha256 !== "0".repeat(64) || Object.keys(asset).some(key=>!["file","bytes","sha256","durationSeconds","sourceStartSeconds"].includes(key))) throw new Error("ai_media_composition_receipt_invalid");
  for (const [index,asset] of manifest.overlays.entries()) if (asset.file !== "overlay-"+index+".png" || asset.bytes !== 0 || asset.sha256 !== "0".repeat(64) || Object.keys(asset).some(key=>!["file","bytes","sha256"].includes(key))) throw new Error("ai_media_composition_receipt_invalid");
  return receipt;
}
async function readPendingReceipt(scope: { accountId: string; jobId: string; actorAuthUserId: string }, manifestPath: string): Promise<PendingReceipt> {
  const result = await receiptJobQuery(scope).maybeSingle();
  if (result.error || !result.data) throw new Error("ai_media_composition_receipt_unavailable");
  return validatePendingReceipt(result.data.metadata?.[PENDING_RECEIPT],scope,manifestPath);
}
async function persistPendingReceipt(receipt: PendingReceipt): Promise<PendingReceipt> {
  const scope = { accountId: receipt.accountId, jobId: receipt.jobId, actorAuthUserId: receipt.actorAuthUserId };
  for (let attempt = 0; attempt < 3; attempt++) {
    const selected = await receiptJobQuery(scope).maybeSingle();
    if (selected.error || !selected.data) continue;
    const previous = selected.data.metadata;
    if (previous != null && (typeof previous !== "object" || Array.isArray(previous))) throw new Error("ai_media_composition_receipt_invalid");
    if (previous?.[PENDING_RECEIPT] !== undefined) {
      const existing = validatePendingReceipt(previous[PENDING_RECEIPT],scope);
      if (existing.manifest.pendingProvider!.videoId !== receipt.manifest.pendingProvider!.videoId) throw new Error("ai_media_composition_receipt_conflict");
      return existing;
    }
    let update = supabaseAdmin.from("ai_media_generation_jobs").update({ metadata: { ...(previous || {}), [PENDING_RECEIPT]: receipt } })
      .eq("account_id",scope.accountId).eq("id",scope.jobId).eq("actor_auth_user_id",scope.actorAuthUserId).in("status",["reserved","processing"]);
    update = previous == null ? update.is("metadata",null) : update.eq("metadata",JSON.stringify(previous));
    const result = await update.select("metadata").maybeSingle();
    if (result.error || !result.data) continue;
    const confirmed = validatePendingReceipt(result.data.metadata?.[PENDING_RECEIPT],scope);
    if (confirmed.manifest.pendingProvider!.videoId !== receipt.manifest.pendingProvider!.videoId) throw new Error("ai_media_composition_receipt_conflict");
    return confirmed;
  }
  throw new Error("ai_media_composition_receipt_unavailable");
}
/** Redundant identifiers-only acknowledgement; spoken text never enters job metadata. */
async function recordPreparedVideoAcceptance(scope: { accountId: string; jobId: string; actorAuthUserId: string }, manifestPath: string, videoId: string) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const selected = await receiptJobQuery(scope).maybeSingle();
    if (selected.error || !selected.data) continue;
    const previous = selected.data.metadata;
    const receipt = JSON.parse(JSON.stringify(validatePendingReceipt(previous?.[PENDING_RECEIPT], scope, manifestPath))) as PendingReceipt;
    const task = receipt.manifest.pendingProvider!;
    if (!task.stage) {
      if (task.videoId !== videoId) throw new Error("ai_media_composition_receipt_conflict");
      return;
    }
    const { stage: _stage, ...acceptedTask } = task;
    void _stage;
    receipt.manifest.pendingProvider = { ...acceptedTask, videoId };
    receipt.manifest.metadata.provider_request_ids = [videoId];
    validatePendingReceipt(receipt, scope, manifestPath);
    const updated = await supabaseAdmin.from("ai_media_generation_jobs").update({ metadata: { ...previous, [PENDING_RECEIPT]: receipt } })
      .eq("account_id", scope.accountId).eq("id", scope.jobId).eq("actor_auth_user_id", scope.actorAuthUserId).in("status", ["reserved", "processing"])
      .eq("metadata", JSON.stringify(previous)).select("metadata").maybeSingle();
    if (!updated.error && updated.data) return;
  }
  throw new Error("ai_media_composition_receipt_unavailable");
}
async function readyCheckpoint(checkpoint: AiMediaCompositionCheckpoint, manifestPath: string) {
  try { await rpc("ready_ai_media_composition_checkpoint",{...parameters(checkpoint),p_manifest_path:manifestPath}); }
  catch (error) {
    const result = await supabaseAdmin.from("ai_media_composition_checkpoints").select("state,manifest_path").eq("account_id",checkpoint.accountId)
      .eq("job_id",checkpoint.jobId).eq("lease_token",checkpoint.leaseToken).eq("state","ready").eq("manifest_path",manifestPath).maybeSingle();
    if (result.error || !result.data) throw error;
  }
}

export async function persistAiMediaCompositionCheckpoint(args: {
  accountId: string; jobId: string; authUserId: string; input: AiMediaCompositionInput; metadata: Record<string, unknown>;
  checkpoint?: AiMediaCompositionCheckpoint;
  pendingProvider?: AiMediaPendingVideo;
  /** Persist only the accepted supplier receipt before optional finishing becomes available. */
  providerReceiptOnly?: boolean;
  /** Speech-bearing data goes only to private storage, never the receipt metadata. */
  providerPreparation?: HeygenPreparedVideo;
}): Promise<AiMediaCompositionCheckpoint> {
  if (args.pendingProvider && !isAiMediaPendingVideo(args.pendingProvider)) throw new Error("ai_media_composition_provider_invalid");
  const checkpoint = checkpointFor(args);
  const layout = { ...args.input, nativeAudioMode: args.input.nativeAudioMode || "ambience" as const };
  validateLayout(layout as unknown as Manifest);
  validateSubtitles(args.input.subtitles);
  let folder = `${prefix(checkpoint.accountId, checkpoint.jobId)}${randomUUID()}/`;
  let receipt: PendingReceipt | undefined;
  let stage = "bucket";
  let checkpointStarted = false;
  let preparationPersisted = false;
  const upload = async (file: string, buffer: Buffer, contentType: string, maximum = MAX_AUX_BYTES): Promise<Asset> => {
    if (!buffer.length || buffer.length > maximum) throw new Error("ai_media_composition_asset_size_invalid");
    const result = await supabaseAdmin.storage.from(BUCKET).upload(folder + file, buffer, { contentType, upsert: false, cacheControl: "0" });
    if (result.error) throw new Error("ai_media_composition_upload_failed", { cause: result.error });
    return { file, bytes: buffer.length, sha256: hash(buffer) };
  };
  try {
    if (!args.pendingProvider) await assertPrivateCompositionBucket();
    stage = "start";
    await rpc("start_ai_media_composition_checkpoint_v2", { ...parameters(checkpoint), p_actor_auth_user_id: uuid(args.authUserId) });
    checkpointStarted = true;
    if (args.pendingProvider) {
      stage = "receipt";
      const task = args.pendingProvider;
      const metadata = safeMetadata(args.metadata);
      const finishingRequested = metadata.video_finishing_requested !== false;
      metadata.video_finishing_requested = false;
      if (finishingRequested && metadata.video_text_overlay_required !== true) metadata.warnings = [...new Set([...(Array.isArray(metadata.warnings) ? metadata.warnings : []),"video_finishing_unavailable_original_retained"])];
      // The basic receipt must also retain a licensed choice if the optional
      // overlay upload never completes. The audio itself is private to the job.
      if (!isEpidemicSoundtrackId(metadata.soundtrack_id) && !metadata.soundtrack_start_ms) delete metadata.soundtrack_id;
      const fallback: PendingReceipt = { version:1, accountId:checkpoint.accountId, jobId:checkpoint.jobId, actorAuthUserId:uuid(args.authUserId), manifestPath:folder+"manifest.json",
        manifest: { version:2, accountId:checkpoint.accountId, jobId:checkpoint.jobId, width:args.input.width, height:args.input.height, durationSeconds:args.input.durationSeconds,
          nativeAudioMode:layout.nativeAudioMode,preserveComposition:task.model === "heygen-avatar-iv",
          pendingProvider:{provider:task.provider,model:task.model,videoId:task.videoId,temporaryVoiceIds:[...task.temporaryVoiceIds],temporaryAvatarGroupIds:[...task.temporaryAvatarGroupIds],temporaryAssetIds:[...task.temporaryAssetIds],estimatedCostMicroUsd:task.estimatedCostMicroUsd,...(task.stage ? {stage:task.stage} : {}),...(task.preparedVoice ? {preparedVoice:true} : {})},
          clips:args.input.clips.map((clip,index)=>({file:"clip-"+index+".mp4",bytes:0,sha256:"0".repeat(64),durationSeconds:clip.durationSeconds,...(clip.sourceStartSeconds===undefined?{}:{sourceStartSeconds:clip.sourceStartSeconds})})),
          overlays:args.input.clips.map((_,index)=>({file:"overlay-"+index+".png",bytes:0,sha256:"0".repeat(64)})),narration:null,soundtrack:null,metadata } };
      validatePendingReceipt(fallback,{accountId:checkpoint.accountId,jobId:checkpoint.jobId,actorAuthUserId:uuid(args.authUserId)});
      try {
        receipt = await persistPendingReceipt(fallback);
        folder = receipt.manifestPath.slice(0,-"manifest.json".length);
      } catch (error) {
        if (error instanceof Error && /receipt_(?:conflict|scope_invalid|invalid)$/.test(error.message)) throw error;
        console.warn("[ai-media] accepted provider receipt deferred",{jobId:checkpoint.jobId,providerVideoId:task.videoId});
      }
      if (task.stage === "voice_preparation") {
        stage = "preparation";
        const preparationModule = await import("./aiVideoHeygenPreparation.ts");
        const assertHeygenPreparedVideo: typeof preparationModule.assertHeygenPreparedVideo = preparationModule.assertHeygenPreparedVideo;
        const { HEYGEN_PREPARATION_FILE, HEYGEN_PREPARATION_MAX_BYTES } = preparationModule;
        const providerPreparation = args.providerPreparation;
        assertHeygenPreparedVideo(providerPreparation, checkpoint, task);
        await assertPrivateCompositionBucket();
        const preparationPath = folder + HEYGEN_PREPARATION_FILE;
        const existing = await supabaseAdmin.storage.from(BUCKET).download(preparationPath);
        if (existing.data && !existing.error) {
          if (existing.data.size > HEYGEN_PREPARATION_MAX_BYTES) throw new Error("ai_media_heygen_preparation_invalid");
          const prepared = JSON.parse(await existing.data.text());
          assertHeygenPreparedVideo(prepared, checkpoint, task);
          if (prepared.idempotencyKey !== providerPreparation.idempotencyKey || JSON.stringify(prepared.input) !== JSON.stringify(providerPreparation.input)) throw new Error("ai_media_composition_receipt_conflict");
        } else await upload(HEYGEN_PREPARATION_FILE, Buffer.from(JSON.stringify(providerPreparation)), "application/json", HEYGEN_PREPARATION_MAX_BYTES);
        preparationPersisted = true;
      }
      if (args.providerReceiptOnly) {
        // Either independent private store is sufficient to recover the accepted native render.
        if (!receipt) {
          await assertPrivateCompositionBucket();
          await upload("manifest.json",Buffer.from(JSON.stringify(fallback.manifest)),"application/json",32_768);
        }
        await readyCheckpoint(checkpoint,(receipt || fallback).manifestPath);
        return checkpoint;
      }
      stage = "bucket";
      await assertPrivateCompositionBucket();
    }
    stage = "clips";
    const clips = [];
    for (const [i, clip] of args.input.clips.entries()) clips.push({
      ...(args.pendingProvider ? { file: `clip-${i}.mp4`, bytes: 0, sha256: "0".repeat(64) }
        : await upload(`clip-${i}.mp4`, clip.buffer, "video/mp4", MAX_CLIP_BYTES)),
      durationSeconds: clip.durationSeconds, ...(clip.sourceStartSeconds !== undefined ? { sourceStartSeconds: clip.sourceStartSeconds } : {}),
    });
    stage = "overlays";
    const overlays = [];
    for (const [i, buffer] of args.input.overlays.entries()) overlays.push(await upload(`overlay-${i}.png`, buffer, "image/png"));
    let narration: Manifest["narration"] = null;
    if (args.input.narration) {
      stage = "narration";
      const audio = args.input.narration;
      if (!["wav", "mp3", "ogg", "aac"].includes(audio.extension)) throw new Error("ai_media_composition_audio_invalid");
      narration = { ...await upload(`narration.${audio.extension}`, audio.buffer, audio.mimeType),
        extension: audio.extension, mimeType: audio.mimeType, model: "recovered-audio", voice: "preserved" };
    }
    let soundtrack: Manifest["soundtrack"] = null;
    const metadata = safeMetadata(args.metadata);
    // Both the bundled WAV and a project-scoped licensed file use the same timeline.
    const startMs = soundtrackStartMs(args.input.soundtrack?.startMs, args.input.soundtrack?.id);
    if (args.input.soundtrack && startMs) {
      metadata.soundtrack_id = args.input.soundtrack.id;
      metadata.soundtrack_start_ms = startMs;
    }
    if (args.input.soundtrack && isEpidemicSoundtrackId(args.input.soundtrack.id)) {
      const track = args.input.soundtrack;
      if (track.license !== "epidemic-sound-scale" || !/^[a-f0-9]{64}$/.test(track.sha256)) throw new Error("ai_media_composition_soundtrack_invalid");
      // Never read a caller-supplied path for external audio. The private
      // project cache retains the exact bytes for this account, job and ID.
      metadata.soundtrack_id = track.id;
      metadata.soundtrack_sha256 = track.sha256;
    } else if (args.input.soundtrack) {
      stage = "soundtrack";
      const track = args.input.soundtrack;
      if (!findAiMediaSoundtrack(track.id) || ![8,16,24].includes(track.durationSeconds)) throw new Error("ai_media_composition_soundtrack_invalid");
      const expectedPath = path.resolve(process.cwd(), "assets", "media-generation", "soundtracks", getAiMediaSoundtrackAssetRelativePath(track.id, track.durationSeconds));
      if (path.resolve(track.absolutePath) !== expectedPath) throw new Error("ai_media_composition_soundtrack_invalid");
      const audio = await readFile(expectedPath);
      if (hash(audio) !== track.sha256) throw new Error("ai_media_composition_soundtrack_changed");
      soundtrack = { ...await upload("soundtrack.wav", audio, "audio/wav"), id: track.id, durationSeconds: track.durationSeconds };
    }
    const manifest: Manifest = { version: args.pendingProvider ? 2 : 1, accountId: checkpoint.accountId, jobId: checkpoint.jobId,
      ...(args.pendingProvider ? { pendingProvider: args.pendingProvider } : {}),
      width: args.input.width, height: args.input.height, durationSeconds: args.input.durationSeconds, nativeAudioMode: layout.nativeAudioMode,
      preserveComposition: args.pendingProvider ? args.pendingProvider.model === "heygen-avatar-iv" : args.input.preserveComposition === true,
      ...(args.input.subtitles ? { subtitles: { script: args.input.subtitles.script, ...(args.input.subtitles.source === "native" ? {source:"native" as const} : {}) } } : {}),
      clips, overlays, narration, soundtrack, metadata };
    stage = "manifest";
    await upload("manifest.json", Buffer.from(JSON.stringify(manifest)), "application/json", 32_768);
    stage = "ready";
    await readyCheckpoint(checkpoint, folder + "manifest.json");
    return checkpoint;
  } catch (error) {
    const failure = error as { message?: unknown; cause?: { code?: unknown; statusCode?: unknown; status?: unknown } };
    const code = typeof failure?.message === "string" && /^ai_media_composition_[a-z_]+(?::[a-z_]+)?$/.test(failure.message)
      ? failure.message : "ai_media_composition_persistence_failed";
    const providerCode = failure?.cause?.code;
    const status = Number(failure?.cause?.statusCode ?? failure?.cause?.status);
    console.warn("[ai-media] composition checkpoint persistence failed", {
      jobId: checkpoint.jobId, stage, code,
      ...(typeof providerCode === "string" && /^[a-z0-9_]{1,64}$/i.test(providerCode) ? { storageCode: providerCode } : {}),
      ...(Number.isInteger(status) && status >= 100 && status <= 599 ? { status } : {}),
    });
    // No immediate object deletion: a lost ready-RPC response may have committed.
    // A healthy main composition may continue after this advisory failure.
    // Never release its credits or its ready lease while it is still running.
    if (args.pendingProvider) {
      if (receipt && (args.pendingProvider.stage !== "voice_preparation" || preparationPersisted)) { await readyCheckpoint(checkpoint,receipt.manifestPath); return checkpoint; }
      throw error;
    }
    if (checkpointStarted) await rpc("abandon_ai_media_composition_checkpoint", parameters(checkpoint)).catch(() => undefined);
    throw error;
  }
}

export async function hasAiMediaCompositionCheckpoint(args: { accountId: string; jobId: string; readyOnly?: boolean }): Promise<boolean> {
  if (args.readyOnly) {
    const result = await supabaseAdmin.from("ai_media_composition_checkpoints").select("job_id").eq("account_id",uuid(args.accountId)).eq("job_id",uuid(args.jobId)).eq("state","ready").maybeSingle();
    if (result.error) throw new Error("ai_media_composition_claim_unavailable");
    return Boolean(result.data);
  }
  return (await rpc("has_ai_media_composition_checkpoint", { p_account_id: uuid(args.accountId), p_job_id: uuid(args.jobId) })) === true;
}
/** An unclaimable lease is pending only while its owning job and checkpoint remain active. */
export async function hasActiveAiMediaCompositionCheckpoint(scope: { accountId: string; jobId: string }): Promise<boolean> {
  const job = await supabaseAdmin.from("ai_media_generation_jobs").select("status")
    .eq("account_id", uuid(scope.accountId)).eq("id", uuid(scope.jobId)).maybeSingle();
  if (job.error) throw new Error("ai_media_composition_claim_unavailable");
  if (!job.data || !["reserved", "processing"].includes(job.data.status)) return false;
  return hasAiMediaCompositionCheckpoint(scope);
}

export async function releaseAiMediaCompositionCheckpoint(checkpoint: AiMediaCompositionCheckpoint): Promise<boolean> {
  return (await rpc("release_ai_media_composition_checkpoint", parameters(checkpoint))) === true;
}
export async function finishAiMediaCompositionCheckpoint(checkpoint: AiMediaCompositionCheckpoint): Promise<boolean> {
  return (await rpc("finish_ai_media_composition_checkpoint", parameters(checkpoint))) === true;
}

/** An after-generation task may claim only its existing private montage. */
async function claimScopedCheckpoint(scope: { accountId: string; jobId: string }) {
  const job = await supabaseAdmin.from("ai_media_generation_jobs").select("status")
    .eq("account_id", uuid(scope.accountId)).eq("id", uuid(scope.jobId)).maybeSingle();
  if (job.error) throw new Error("ai_media_composition_claim_unavailable");
  if (!job.data || !["reserved", "processing"].includes(job.data.status)) return [];
  const now = new Date();
  const selected = await supabaseAdmin.from("ai_media_composition_checkpoints").select("*")
    .eq("account_id", uuid(scope.accountId)).eq("job_id", uuid(scope.jobId)).eq("state", "ready")
    .lte("lease_until", now.toISOString()).gt("expires_at", new Date(now.getTime() + 900_000).toISOString()).lt("attempts", 3).maybeSingle();
  if (selected.error) throw new Error("ai_media_composition_claim_unavailable");
  if (!selected.data) return [];
  const row = selected.data;
  // The token and attempt counter are compared atomically, including against a
  // concurrent cron claim. Only one request owns the paid result at a time.
  const claimed = await supabaseAdmin.from("ai_media_composition_checkpoints").update({
    lease_token: randomUUID(), lease_until: new Date(now.getTime() + 900_000).toISOString(), attempts: row.attempts + 1,
    updated_at: now.toISOString(),
  }).eq("account_id", scope.accountId).eq("job_id", scope.jobId).eq("state", "ready")
    .eq("lease_token", row.lease_token).eq("attempts", row.attempts).lte("lease_until", now.toISOString()).select("*").maybeSingle();
  if (claimed.error) throw new Error("ai_media_composition_claim_unavailable");
  return claimed.data ? [claimed.data] : [];
}

async function deferProviderCheckpoint(checkpoint: AiMediaCompositionCheckpoint, attempts: number) {
  const now = new Date();
  const deferred = await supabaseAdmin.from("ai_media_composition_checkpoints").update({
    // A running render is not a failed composition attempt.
    attempts: Math.max(0, attempts - 1), lease_until: new Date(now.getTime() + 30_000).toISOString(), updated_at: now.toISOString(),
  }).eq("account_id", checkpoint.accountId).eq("job_id", checkpoint.jobId).eq("lease_token", checkpoint.leaseToken)
    .eq("state", "ready").eq("attempts", attempts).select("job_id").maybeSingle();
  if (deferred.error || !deferred.data) throw new Error("ai_media_composition_defer_unavailable");
}

/** Recover existing renders, or finish one accepted voice preparation under its original lease. */
export async function recoverNextAiMediaCompositionCheckpoint(scope?: { accountId: string; jobId: string }): Promise<AiMediaCompositionRecoveryOutcome> {
  const rows = scope ? await claimScopedCheckpoint(scope) : await rpc("claim_ai_media_composition_checkpoint_v2");
  const row = Array.isArray(rows) ? rows[0] : null;
  if (!row) return { status: "idle" };
  const checkpoint: AiMediaCompositionCheckpoint = { accountId: uuid(row.account_id), jobId: uuid(row.job_id), leaseToken: uuid(row.lease_token) };
  let directory: string | undefined;
  let licensedAudio: AiMediaCompositionInput["soundtrack"] = null;
  let stage = "existing_result";
  let pendingProvider: AiMediaPendingVideo | undefined;
  try {
    const existing = await getExistingGeneratedAiMedia(checkpoint);
    if (existing) {
      await completeAiMediaGeneration({ ...checkpoint, mediaId: existing.id });
      await finishAiMediaCompositionCheckpoint(checkpoint);
      return { status: "completed", accountId: checkpoint.accountId, jobId: checkpoint.jobId, mediaId: existing.id };
    }
    const manifestPath = String(row.manifest_path || "");
    const storageBucket = String(row.storage_bucket || "");
    if (![BUCKET, LEGACY_BUCKET].includes(storageBucket)) throw new Error("ai_media_composition_bucket_invalid");
    stage = "download";
    const expectedPrefix = prefix(checkpoint.accountId, checkpoint.jobId);
    const suffix = manifestPath.slice(expectedPrefix.length);
    if (!manifestPath.startsWith(expectedPrefix) || !suffix.endsWith("/manifest.json") || !UUID.test(suffix.slice(0, -"/manifest.json".length))) throw new Error("ai_media_composition_path_invalid");
    const folder = manifestPath.slice(0, -"manifest.json".length);
    const download = async (storagePath: string, maximum: number) => {
      const result = await supabaseAdmin.storage.from(storageBucket).download(storagePath);
      if (result.error || !result.data || result.data.size > maximum) throw new Error("ai_media_composition_download_failed");
      return Buffer.from(await result.data.arrayBuffer());
    };
    let manifest: Manifest;
    try { manifest = JSON.parse((await download(manifestPath, 32_768)).toString("utf8")) as Manifest; }
    catch (error) {
      if (storageBucket !== BUCKET) throw error;
      manifest = (await readPendingReceipt({accountId:checkpoint.accountId,jobId:checkpoint.jobId,actorAuthUserId:uuid(row.actor_auth_user_id)},manifestPath)).manifest;
    }
    if (![1,2].includes(manifest.version) || manifest.accountId !== checkpoint.accountId || manifest.jobId !== checkpoint.jobId) throw new Error("ai_media_composition_scope_invalid");
    if (manifest.version === 2) {
      if (!isAiMediaPendingVideo(manifest.pendingProvider) || manifest.metadata?.provider !== "heygen-direct" || manifest.metadata?.video_engine !== "heygen-avatar") throw new Error("ai_media_composition_provider_invalid");
      pendingProvider = manifest.pendingProvider;
    } else if (manifest.pendingProvider) throw new Error("ai_media_composition_provider_invalid");
    validateLayout(manifest);
    validateSubtitles(manifest.subtitles);
    const licensedId = manifest.metadata?.soundtrack_id;
    const licensedSha = manifest.metadata?.soundtrack_sha256;
    const requiresLicensedAudio = typeof licensedId === "string" && isEpidemicSoundtrackId(licensedId);
    const startMs = soundtrackStartMs(manifest.metadata?.soundtrack_start_ms, licensedId);
    if (startMs && manifest.soundtrack && (manifest.soundtrack.id !== licensedId || manifest.soundtrack.durationSeconds !== 24)) {
      throw new Error("ai_media_composition_soundtrack_invalid");
    }
    if (requiresLicensedAudio && (storageBucket !== BUCKET || manifest.soundtrack || typeof licensedSha !== "string" || !/^[a-f0-9]{64}$/.test(licensedSha))) {
      throw new Error("ai_media_composition_soundtrack_invalid");
    }
    const readAsset = async (asset: Asset, expectedFile: string, maximum = MAX_AUX_BYTES) => {
      if (asset.file !== expectedFile || !Number.isInteger(asset.bytes) || asset.bytes <= 0 || asset.bytes > maximum || !/^[0-9a-f]{64}$/.test(asset.sha256)) throw new Error("ai_media_composition_asset_invalid");
      const buffer = await download(folder + asset.file, maximum);
      if (buffer.length !== asset.bytes || hash(buffer) !== asset.sha256) throw new Error("ai_media_composition_asset_corrupt");
      return buffer;
    };
    let providerVideo: Buffer | undefined;
    let providerDimensions: { width: number; height: number } | undefined;
    let compositionDurationSeconds = manifest.durationSeconds;
    if (pendingProvider) {
      stage = "provider_status";
      const { createHeygenApiClient } = await import("./aiVideoHeygenApi.ts");
      const client = createHeygenApiClient({ apiKey: process.env.HEYGEN_API_KEY || "" });
      if (pendingProvider.stage === "voice_preparation" || pendingProvider.preparedVoice) {
        const scope = { accountId: checkpoint.accountId, jobId: checkpoint.jobId, actorAuthUserId: uuid(row.actor_auth_user_id) };
        // The metadata receipt may already contain an accepted render even if the private
        // submission-state write lost its acknowledgement. Prefer that existing ID.
        const accepted = await readPendingReceipt(scope, manifestPath).catch(() => undefined);
        if (accepted && !accepted.manifest.pendingProvider!.stage) pendingProvider = accepted.manifest.pendingProvider!;
        {
          const preparationModule = await import("./aiVideoHeygenPreparation.ts");
          const assertHeygenPreparedVideo: typeof preparationModule.assertHeygenPreparedVideo = preparationModule.assertHeygenPreparedVideo;
          const { resumeHeygenVoicePreparation, HEYGEN_PREPARATION_FILE, HEYGEN_PREPARATION_MAX_BYTES } = preparationModule;
          let preparation = JSON.parse((await download(folder + HEYGEN_PREPARATION_FILE, HEYGEN_PREPARATION_MAX_BYTES)).toString("utf8"));
          assertHeygenPreparedVideo(preparation, checkpoint, pendingProvider);
          if (!pendingProvider.stage) {
            // Repeat atomic supplier settlement if its first acknowledgement failed.
            // An accepted ID always wins over an older private submitting fence.
            preparation = { ...preparation, state: "submitted", videoId: pendingProvider.videoId };
            delete preparation.failureCode;
            delete preparation.failureDiagnostic;
          }
          const resumed = await resumeHeygenVoicePreparation({ task: pendingProvider, preparation, client,
            assertLease: async () => { await rpc("assert_ai_media_composition_lease", parameters(checkpoint)); },
            save: async value => {
              assertHeygenPreparedVideo(value, checkpoint, pendingProvider!);
              const saved = await supabaseAdmin.storage.from(storageBucket).upload(folder + HEYGEN_PREPARATION_FILE,
                Buffer.from(JSON.stringify(value)), { contentType: "application/json", upsert: true, cacheControl: "0" });
              if (saved.error) throw new Error("ai_media_composition_upload_failed");
            },
            accepted: videoId => recordPreparedVideoAcceptance(scope, manifestPath, videoId),
          });
          if (resumed.status === "pending") {
            await deferProviderCheckpoint(checkpoint, row.attempts);
            return { status: "retry_pending", accountId: checkpoint.accountId, jobId: checkpoint.jobId };
          }
          if (resumed.status === "failed") {
            await failAiMediaGeneration({ accountId: checkpoint.accountId, jobId: checkpoint.jobId,
              errorCode: resumed.code.startsWith("voice_") ? "AI_MEDIA_CHARACTER_VOICE_UNAVAILABLE" : "AI_MEDIA_GENERATION_FAILED",
              errorMessage: resumed.code.startsWith("voice_") ? "HeyGen n’a pas pu préparer la voix enregistrée pour cette vidéo." : "HeyGen n’a pas pu terminer cette vidéo.",
              metadata: { provider_failure_code: resumed.code, ...(resumed.diagnostic ? {
                provider_failure_phase: resumed.diagnostic.phase,
                provider_failure_status_code: resumed.diagnostic.statusCode,
                provider_failure_upstream_code: resumed.diagnostic.upstreamCode,
                ...(resumed.diagnostic.operation ? { provider_failure_operation: resumed.diagnostic.operation } : {}),
              } : {}) } });
            await supabaseAdmin.from("ai_media_composition_checkpoints").update({ state: "failed", lease_until: new Date().toISOString() })
              .eq("account_id", checkpoint.accountId).eq("job_id", checkpoint.jobId).eq("lease_token", checkpoint.leaseToken);
            const { cleanupHeygenTemporaryResources } = await import("./aiVideoProviderHeygen.ts");
            // An ambiguous paid submission may still be rendering upstream.
            if (resumed.code !== "submission_uncertain") await cleanupHeygenTemporaryResources(pendingProvider);
            return { status: "failed", accountId: checkpoint.accountId, jobId: checkpoint.jobId };
          }
          const { stage: _stage, ...renderTask } = pendingProvider;
          void _stage;
          pendingProvider = { ...renderTask, videoId: resumed.videoId };
        }
        manifest.metadata.provider_request_ids = [pendingProvider.videoId];
      }
      // Cinematic Avatar shares /v3/videos with Studio, never the separate
      // /v3/models/videos endpoint used by the existing cinematic provider.
      const result = pendingProvider.model === "heygen-video-1"
        ? await client.getCinematicVideo(pendingProvider.videoId)
        : await client.getVideo(pendingProvider.videoId);
      if (result.status === "pending" || result.status === "processing") {
        await deferProviderCheckpoint(checkpoint, row.attempts);
        return { status: "retry_pending", accountId: checkpoint.accountId, jobId: checkpoint.jobId };
      }
      if (result.status === "failed") {
        await failAiMediaGeneration({ accountId: checkpoint.accountId, jobId: checkpoint.jobId,
          errorCode: "AI_MEDIA_GENERATION_FAILED", errorMessage: "HeyGen n’a pas pu terminer cette vidéo.",
          metadata: { provider_failure_code: result.failureCode || "generation_failed" } });
        await supabaseAdmin.from("ai_media_composition_checkpoints").update({ state: "failed", lease_until: new Date().toISOString() })
          .eq("account_id", checkpoint.accountId).eq("job_id", checkpoint.jobId).eq("lease_token", checkpoint.leaseToken);
        const { cleanupHeygenTemporaryResources } = await import("./aiVideoProviderHeygen.ts");
        await cleanupHeygenTemporaryResources(pendingProvider);
        return { status: "failed", accountId: checkpoint.accountId, jobId: checkpoint.jobId };
      }
      stage = "provider_download";
      console.info("[ai-media] HeyGen render ready", { jobId: checkpoint.jobId, durationSeconds: result.durationSeconds,
        requestedDurationSeconds: manifest.durationSeconds });
      // Studio avatar scenes follow their speech. Keep the whole existing render,
      // including fractional seconds, instead of rejecting or cutting its dialogue.
      if (typeof result.durationSeconds !== "number" || !Number.isFinite(result.durationSeconds) || result.durationSeconds <= 0 || result.durationSeconds > AI_MEDIA_MAX_PROVIDER_VIDEO_DURATION_SECONDS) {
        throw new Error("ai_media_composition_provider_duration_invalid");
      }
      compositionDurationSeconds = result.durationSeconds;
      if (result.width && result.height) providerDimensions = { width: result.width, height: result.height };
      providerVideo = await client.downloadVideo(result.videoUrl!);
    }
    const clips: AiMediaCompositionInput["clips"] = [];
    const durationScale = compositionDurationSeconds / manifest.durationSeconds;
    for (const [i, clip] of manifest.clips.entries()) clips.push({ buffer: providerVideo || await readAsset(clip, `clip-${i}.mp4`, MAX_CLIP_BYTES),
      durationSeconds: clip.durationSeconds * durationScale,
      sourceStartSeconds: clip.sourceStartSeconds === undefined ? undefined : clip.sourceStartSeconds * durationScale });
    let soundtrack: AiMediaCompositionInput["soundtrack"] = null;
    await rpc("assert_ai_media_composition_lease", parameters(checkpoint));
    stage = "compose";
    const originalProviderMedia: NormalizedAiVideo | undefined = providerVideo ? {
      kind: "video", buffer: providerVideo, extension: "mp4", mimeType: "video/mp4",
      width: providerDimensions?.width ?? Math.round(manifest.width * (manifest.metadata.video_resolution === "720p" ? 2/3 : 1)),
      height: providerDimensions?.height ?? Math.round(manifest.height * (manifest.metadata.video_resolution === "720p" ? 2/3 : 1)),
      durationSeconds: compositionDurationSeconds,
    } : undefined;
    let finishingUnavailable = false;
    let originalProviderMuted = false;
    let media: NormalizedAiVideo;
    const requiredTextOverlay = manifest.metadata.video_text_overlay_required === true;
    const mayRetainOriginalProvider = manifest.nativeAudioMode !== "mute" && !manifest.narration;
    if (requiresLicensedAudio) {
      const { loadAiMediaSoundtrack } = await import("@/lib/aiMediaGenerationSoundtracks");
      licensedAudio = await loadAiMediaSoundtrack("", {
        accountId: checkpoint.accountId, projectId: `studio:${checkpoint.jobId}`, soundtrackId: licensedId,
        actorAuthUserId: uuid(row.actor_auth_user_id),
        expectedSha256: String(licensedSha), durationSeconds: manifest.durationSeconds,
        ...(startMs ? { startMs } : {}),
      });
      soundtrack = licensedAudio;
    } else if (pendingProvider && startMs && !manifest.soundtrack && manifest.metadata.video_finishing_requested === false) {
      // The provider receipt can survive an interrupted upload of the local WAV.
      const definition = findAiMediaSoundtrack(licensedId);
      if (!definition) throw new Error("ai_media_composition_soundtrack_invalid");
      const { loadAiMediaSoundtrack } = await import("@/lib/aiMediaGenerationSoundtracks");
      soundtrack = await loadAiMediaSoundtrack("", { soundtrackId: definition.id, durationSeconds: 24, startMs });
    }
    const composeMutedProviderVideo = async () => {
      if (!originalProviderMedia || (manifest.nativeAudioMode !== "mute" && !soundtrack) || manifest.narration || requiredTextOverlay) {
        throw new Error("ai_media_composition_audio_policy_required");
      }
      // The paid render remains reusable, but an unrequested native voice must
      // never escape through the optional-finishing fallback.
      const emptyOverlay = await sharp({ create: { width: manifest.width, height: manifest.height, channels: 4,
        background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
      return composeOriginalAiVideo({ clips, overlays: clips.map(() => emptyOverlay),
        width: manifest.width, height: manifest.height, durationSeconds: compositionDurationSeconds,
        nativeAudioMode: manifest.nativeAudioMode, soundtrack, narration: null, durationFromAudio: true, preserveComposition: true });
    };
    if (originalProviderMedia && manifest.metadata.video_finishing_requested === false && !requiredTextOverlay && !manifest.narration) {
      media = mayRetainOriginalProvider && !soundtrack ? originalProviderMedia : await composeMutedProviderVideo();
      originalProviderMuted = !mayRetainOriginalProvider;
    } else {
      try {
        const overlays = [];
        for (const [i, overlay] of manifest.overlays.entries()) overlays.push(await readAsset(overlay, `overlay-${i}.png`));
        if (manifest.soundtrack) {
          const track = manifest.soundtrack;
          const definition = findAiMediaSoundtrack(track.id);
          if (!definition || ![8,16,24].includes(track.durationSeconds)) throw new Error("ai_media_composition_soundtrack_invalid");
          directory = await mkdtemp(path.join(tmpdir(), "inrcy-composition-recovery-"));
          const absolutePath = path.join(directory, "soundtrack.wav");
          await writeFile(absolutePath, await readAsset(track, "soundtrack.wav"));
          soundtrack = { ...definition, absolutePath, fileName: "soundtrack.wav", sha256: track.sha256, sizeBytes: track.bytes,
            durationSeconds: track.durationSeconds, ...(startMs ? { startMs } : {}) };
        }
        let narration: AiMediaCompositionInput["narration"] = null;
        if (manifest.narration) {
          const audio = manifest.narration;
          if (!["wav","mp3","ogg","aac"].includes(audio.extension)) throw new Error("ai_media_composition_audio_invalid");
          narration = { buffer: await readAsset(audio, `narration.${audio.extension}`), extension: audio.extension, mimeType: "audio/octet-stream", model: "recovered-audio", voice: "preserved" };
        }
        media = await composeOriginalAiVideo({ clips, overlays, width: manifest.width, height: manifest.height,
          durationSeconds: compositionDurationSeconds, nativeAudioMode: manifest.nativeAudioMode, soundtrack, narration,
          ...(pendingProvider ? { durationFromAudio: true } : {}),
          ...(manifest.subtitles ? { subtitles: { script: manifest.subtitles.script, ...(manifest.subtitles.source === "native" ? {source:"native" as const} : {}) } } : {}),
          preserveComposition: pendingProvider ? pendingProvider.model === "heygen-avatar-iv" : manifest.preserveComposition === true });
      } catch (error) {
        if (!originalProviderMedia || requiredTextOverlay || manifest.narration || requiresLicensedAudio || startMs) throw error;
        // Optional finishing cannot discard a successful paid render or relax
        // its audio policy. If muting also fails, keep the checkpoint for retry.
        soundtrack = null;
        media = mayRetainOriginalProvider ? originalProviderMedia : await composeMutedProviderVideo();
        originalProviderMuted = !mayRetainOriginalProvider;
        finishingUnavailable = true;
        console.warn("[ai-media] provider video retained without optional finishing", { jobId: checkpoint.jobId, nativeAudioMode: manifest.nativeAudioMode });
      }
    }
    await rpc("assert_ai_media_composition_lease", parameters(checkpoint));
    stage = "persist";
    const metadata = safeMetadata(manifest.metadata || {});
    if (!soundtrack) {
      delete metadata.soundtrack_id;
      delete metadata.soundtrack_start_ms;
    }
    if (pendingProvider) {
      metadata.duration_seconds = compositionDurationSeconds;
      metadata.requested_duration_seconds = manifest.durationSeconds;
    }
    const provider = String(metadata.provider || "");
    metadata.video_engine_result ||= provider.startsWith("inrcy-") ? "local_fallback"
      : metadata.video_engine === "veo" && provider.includes("google-gemini-omni") ? "veo_omni_fallback"
      : provider.includes("+") ? "omni_veo_fallback" : provider === "google-gemini-omni" ? "omni" : metadata.video_engine || "veo";
    const warnings = [...new Set([
      ...(Array.isArray(metadata.warnings) ? metadata.warnings : []).map(warning =>
        originalProviderMuted && warning === "video_finishing_unavailable_original_retained"
          ? "video_finishing_unavailable_silent_motion_retained" : warning),
      ...(finishingUnavailable ? [originalProviderMuted ? "video_finishing_unavailable_silent_motion_retained" : "video_finishing_unavailable_original_retained"] : []),
    ])];
    metadata.warnings = warnings;
    const item = await saveGeneratedAiMediaDraft({ ...checkpoint, authUserId: uuid(row.actor_auth_user_id), title: "Vidéo générée par iNrCy", media,
      metadata: {
        provenance: { source: "inrcy_original_ai_video_engine", recovered_composition: true,
          prompt_version: metadata.prompt_version, prompt_sha256: metadata.prompt_sha256, casting_variant_key: metadata.casting_variant_key,
          format: metadata.format, video_engine: metadata.video_engine, video_resolution: metadata.video_resolution, creation_mode: metadata.creation_mode,
          ...(metadata.heygen_video_mode ? { heygen_video_mode: metadata.heygen_video_mode } : {}),
          duration_seconds: compositionDurationSeconds, ...(pendingProvider ? { requested_duration_seconds: manifest.durationSeconds } : {}),
          active_account_id: checkpoint.accountId, actor_auth_user_id: row.actor_auth_user_id },
        gateway: { provider: metadata.provider, model: metadata.model, provider_request_ids: metadata.provider_request_ids,
          native_character_dialogue_preserved: metadata.native_character_dialogue_preserved, native_voiceover_preserved: metadata.native_voiceover_preserved,
          estimated_cost_micro_usd: metadata.estimated_cost_micro_usd, warnings, quality_assurance: { policy: "provider_output", blocking: false, final_video: { status: "not_requested" } } },
        soundtrack: soundtrack ? { id: soundtrack.id, name: soundtrack.name, file_name: soundtrack.fileName,
          ...(soundtrack.startMs ? { start_ms: soundtrack.startMs } : {}),
          ...(soundtrack.attribution ? { attribution: soundtrack.attribution } : {}),
          duration_seconds: soundtrack.durationSeconds, license: soundtrack.license, sha256: soundtrack.sha256, size_bytes: soundtrack.sizeBytes } : null,
      } });
    stage = "finalize";
    await completeAiMediaGeneration({ ...checkpoint, mediaId: item.id, metadata });
    await finishAiMediaCompositionCheckpoint(checkpoint);
    if (pendingProvider) {
      const { cleanupHeygenTemporaryResources } = await import("./aiVideoProviderHeygen.ts");
      await cleanupHeygenTemporaryResources(pendingProvider).catch(() => undefined);
    }
    return { status: "completed", accountId: checkpoint.accountId, jobId: checkpoint.jobId, mediaId: item.id };
  } catch (error) {
    const prefix = error instanceof Error ? error.message.split(":", 1)[0] : "";
    const code = /^(?:ai_media_[a-z_]+|ai_original_video_[a-z_]+|ai_video_heygen_[a-z_]+|ffmpeg_unavailable)$/.test(prefix) ? prefix : "unclassified_failure";
    console.warn("[ai-media] composition recovery deferred", { accountId: checkpoint.accountId, jobId: checkpoint.jobId, stage, code });
    if (pendingProvider && ["provider_status", "provider_download"].includes(stage)) {
      await deferProviderCheckpoint(checkpoint, row.attempts);
      return { status: "retry_pending", accountId: checkpoint.accountId, jobId: checkpoint.jobId };
    }
    await releaseAiMediaCompositionCheckpoint(checkpoint);
    const active = await hasAiMediaCompositionCheckpoint(checkpoint);
    if (!active) await expireAiMediaGenerationReservations({ batchSize: 100 });
    return { status: active ? "retry_pending" : "failed", accountId: checkpoint.accountId, jobId: checkpoint.jobId };
  } finally {
    await licensedAudio?.cleanup?.().catch(() => undefined);
    if (directory) await rm(directory, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function purgeExpiredAiMediaCompositionObjects(limit = 100): Promise<number> {
  const rows = await rpc("list_expired_ai_media_composition_objects_v2", { p_batch_size: Number.isFinite(limit) ? Math.max(1, Math.min(100, Math.floor(limit))) : 100 });
  const id = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
  const allowed = new RegExp(`^${id}/_composition-recovery/${id}/${id}/(manifest[.]json|heygen-preparation[.]json|clip-[01][.]mp4|overlay-[01][.]png|narration[.](wav|mp3|ogg|aac)|soundtrack[.]wav)$`);
  const candidates = (Array.isArray(rows) ? rows : []).filter(row =>
    [BUCKET, LEGACY_BUCKET].includes(row.storage_bucket) && allowed.test(String(row.storage_path))).slice(0, 100);
  let removed = 0;
  for (const bucket of [BUCKET, LEGACY_BUCKET]) {
    const paths = [...new Set(candidates.filter(row => row.storage_bucket === bucket).map(row => String(row.storage_path)))];
    if (!paths.length) continue;
    const result = await supabaseAdmin.storage.from(bucket).remove(paths);
    if (result.error) throw new Error("ai_media_composition_cleanup_failed");
    removed += paths.length;
  }
  return removed;
}
