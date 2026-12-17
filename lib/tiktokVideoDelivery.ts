import "server-only";

import { createHash } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { createSafeStorageSignedUrl } from "@/lib/safeStorageSignedUrl";
import { acquireExecutionIdempotencyLock, completeExecutionIdempotencyLockOrThrow, failExecutionIdempotencyLock } from "@/lib/executionIdempotency";
import { buildTiktokHostedVideoUrl, isTiktokVideoStoragePath } from "@/lib/tiktokHostedVideo";
import {
  fetchTiktokPublishStatus, tiktokDirectPostHostedVideo, tiktokDirectPostVideoFileUpload,
  type TiktokPublicationSettings, type TiktokPublishResult,
} from "@/lib/tiktokPublish";
import {
  probeTikTokRangeSource, type TikTokRangeSource, type TikTokRangeSourceProbe, type TikTokVideoUploadCheckpoint,
} from "@/lib/tiktokRangeUpload";

type StorageVideo = { userId: string; bucket: string; storagePath: string; contentType: string };
type VideoRequest = StorageVideo & {
  publicationId: string;
  accessToken: string;
  title: string;
  publicationSettings: TiktokPublicationSettings;
  videoDurationSeconds: number | null;
  retryOf?: string;
  verifiedSourceProbe?: TikTokRangeSourceProbe | null;
  checkpoint?: unknown;
  onCheckpoint?: (checkpoint: TikTokVideoUploadCheckpoint) => Promise<void>;
};
type Transfer = "FILE_UPLOAD" | "PULL_FROM_URL";
type Delivery = TiktokPublishResult & { transfer: Transfer; uncertain?: boolean; fallbackReason?: string };

export function createTikTokStorageRangeSource({ userId, bucket, storagePath, contentType }: StorageVideo): TikTokRangeSource | null {
  if (!isTiktokVideoStoragePath(userId, bucket, storagePath)) return null;
  return {
    sourceKey: `supabase:${bucket}:${storagePath}`,
    declaredContentType: contentType,
    getUrl: async () => {
      const url = bucket === "booster"
        ? supabaseAdmin.storage.from(bucket).getPublicUrl(storagePath).data.publicUrl
        : await createSafeStorageSignedUrl(bucket, storagePath, 15 * 60);
      if (!url) throw new Error("tiktok_storage_url_missing");
      return url;
    },
  };
}

// A server-side probe checks the actual domain TikTok will read, not only
// the underlying Storage object. No raw URL or transport error is persisted.
async function prepareLink(video: StorageVideo, probe: TikTokRangeSourceProbe) {
  try {
    const videoUrl = buildTiktokHostedVideoUrl({
      userId: video.userId, bucket: video.bucket, storagePath: video.storagePath,
      sizeBytes: probe.totalBytes, contentType: probe.contentType, etag: probe.etag,
    });
    const res = await fetch(videoUrl, {
      method: "GET", headers: { Range: "bytes=0-0", "Accept-Encoding": "identity" },
      redirect: "error", cache: "no-store", credentials: "omit", signal: AbortSignal.timeout(12_000),
    });
    const length = res.headers.get("content-length");
    const valid = !res.redirected && res.status === 206 && (length === null || length === "1") &&
      res.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() === probe.contentType &&
      res.headers.get("content-range") === `bytes 0-0/${probe.totalBytes}`;
    if (!valid || !res.body) {
      await res.body?.cancel().catch(() => undefined);
      if ([404, 409, 410, 412, 416].includes(res.status)) return { invalid: true };
      return { fallback: "link_unavailable" };
    }
    const reader = res.body.getReader();
    try {
      const first = await reader.read();
      if (!first.done && first.value.byteLength === 1 && (await reader.read()).done) return { videoUrl };
      return { fallback: "link_incomplete" };
    } finally {
      await reader.cancel().catch(() => undefined);
    }
  } catch {
    return { fallback: "link_unavailable" };
  }
}

function unconfirmed(transfer: Transfer): Delivery {
  return {
    ok: false, transfer, uncertain: true,
    error: "Envoi TikTok non confirmé. Vérifiez le compte TikTok avant de publier à nouveau pour éviter un doublon.",
  };
}

async function follow(accessToken: string, publishId: string, transfer: Transfer): Promise<Delivery> {
  const status = await fetchTiktokPublishStatus(accessToken, publishId, "video", transfer === "PULL_FROM_URL");
  return {
    ok: !status.failed, publishId, transfer, status, shareUrl: status.shareUrl,
    ...(status.failed ? { error: status.failReason || "TikTok a refusé la vidéo." } : {}),
  };
}

// One durable reservation per publication (or per explicitly failed receipt
// on a manual retry). An interrupted worker can only read the existing ID.
export async function publishStoredTiktokVideo(input: VideoRequest): Promise<Delivery> {
  const { userId, publicationId, accessToken, title, videoDurationSeconds, publicationSettings } = input;
  const source = createTikTokStorageRangeSource(input);
  const missing: Delivery = { ok: false, transfer: "PULL_FROM_URL", error: "Vidéo TikTok indisponible ou modifiée. Vérifiez le fichier dans la médiathèque." };
  if (!publicationId) return missing;
  const probe = source && (input.verifiedSourceProbe ?? await probeTikTokRangeSource({ source }).catch(() => null));
  const common = { accessToken, title, publicationSettings, videoDurationSeconds };
  const upload = async (onCheckpoint: VideoRequest["onCheckpoint"]): Promise<Delivery> => {
    if (!source || !probe) return unconfirmed("FILE_UPLOAD");
    const result = await tiktokDirectPostVideoFileUpload({
      ...common, rangeSource: source, verifiedSourceProbe: probe, checkpoint: input.checkpoint, onCheckpoint,
    });
    if (!result.ok && !result.status?.failed) {
      // A broken connection during the last PUT can hide a completed upload.
      if (result.publishId) return follow(accessToken, result.publishId, "FILE_UPLOAD");
      return unconfirmed("FILE_UPLOAD");
    }
    return { ...result, transfer: "FILE_UPLOAD" };
  };
  // An old transfer already has its own durable ID and validated chunk offsets.
  // Never switch it to a new transfer, even if its checkpoint is unreadable.
  if (input.checkpoint != null) {
    if (typeof input.checkpoint !== "object" || !("publishId" in input.checkpoint)) return unconfirmed("FILE_UPLOAD");
    const { publishId } = input.checkpoint;
    if (typeof publishId !== "string" || !publishId.trim()) return unconfirmed("FILE_UPLOAD");
    if (!probe || !source) return follow(accessToken, publishId, "FILE_UPLOAD");
    return upload(input.onCheckpoint);
  }

  const reservation = await acquireExecutionIdempotencyLock({
    supabase: supabaseAdmin, userId, scope: "tiktok.video",
    idempotencyKey: createHash("sha256").update(JSON.stringify([publicationId, input.retryOf || null])).digest("hex"),
  });
  if (reservation.state === "completed") {
    const prior = reservation.lock.result;
    const transfer = prior?.transfer === "FILE_UPLOAD" ? "FILE_UPLOAD" : "PULL_FROM_URL";
    if (typeof prior?.publishId === "string" && prior.publishId) return follow(accessToken, prior.publishId, transfer);
    return unconfirmed(transfer);
  }
  if (reservation.state !== "acquired" || !reservation.lock) return unconfirmed("PULL_FROM_URL");
  const receipt = { supabase: supabaseAdmin, lockId: reservation.lock.id };
  let committed = false;
  let transfer: Transfer = "PULL_FROM_URL";
  let knownId = "";
  const save = async (publishId?: string) => {
    if (publishId) knownId = publishId;
    await completeExecutionIdempotencyLockOrThrow({ ...receipt, result: { transfer, publishId: publishId || null } });
    committed = true;
  };

  try {
    if (!source || !probe) return missing;
    const link = await prepareLink(input, probe);
    if (link.invalid) return missing;
    let fallbackReason = link.fallback;
    if (link.videoUrl) {
      const result = await tiktokDirectPostHostedVideo({
        ...common, videoUrl: link.videoUrl, onBeforeInit: () => save(), onPublishId: save,
      });
      // Only an explicit rejection of URL ownership *before* TikTok assigned
      // any publish ID can safely switch an attempted link to a file.
      if (!result.linkRejected || result.publishId || knownId || result.uncertain || result.ok) {
        return { ...result, transfer };
      }
      fallbackReason = "url_ownership_unverified";
    }

    transfer = "FILE_UPLOAD";
    await save();
    const result = await upload(async checkpoint => {
      await input.onCheckpoint?.(checkpoint);
      if (!knownId) await save(checkpoint.publishId);
    });
    return { ...result, fallbackReason };
  } catch (error) {
    if (knownId) return follow(accessToken, knownId, transfer);
    if (committed) return unconfirmed(transfer);
    throw error;
  } finally {
    if (!committed) await failExecutionIdempotencyLock({ ...receipt, error: "tiktok_video_not_started" });
  }
}
