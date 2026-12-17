import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";

import { jsonUserFacingError } from "@/lib/apiUserFacingErrors";
import { requireUser } from "@/lib/requireUser";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { buildAsyncPublicationAggregate } from "@/lib/boosterAsyncPublication";
import { normalizeBoosterPublicationChannels } from "@/lib/boosterPublicationPolicy";
import { canRetryTiktokPublication } from "@/lib/inrsend/tiktokRetry";
import { publishStoredTiktokVideo } from "@/lib/tiktokVideoDelivery";
import { getOrganicTiktokAccessToken } from "@/lib/tiktokTokenRefresh";
import {
  fetchTiktokPublishStatus,
  getTiktokUserFacingError,
  tiktokDirectPostPhotos,
  type TiktokPublishResult,
  type TiktokPublicationSettings,
} from "@/lib/tiktokPublish";
import { asNumber, asRecord, asString } from "@/lib/tsSafe";

export const runtime = "nodejs";

type JsonRecord = Record<string, unknown>;

type AppEventRow = {
  id: string | number;
  payload: JsonRecord;
};

function firstString(...values: unknown[]) {
  for (const value of values) {
    const stringValue = asString(value);
    if (stringValue && stringValue.trim()) return stringValue.trim();
  }
  return "";
}

function firstArrayOfStrings(...values: unknown[]) {
  for (const value of values) {
    if (!Array.isArray(value)) continue;
    const strings = value.map((entry) => asString(entry)?.trim() || "").filter(Boolean);
    if (strings.length) return strings;
  }
  return [];
}

function isUsableTiktokSettings(value: unknown): value is TiktokPublicationSettings {
  const settings = asRecord(value);
  return Boolean(
    firstString(settings.privacyLevel) &&
      settings.musicUsageConfirmed === true &&
      ["none", "self", "branded", "both"].includes(firstString(settings.commercialContent)),
  );
}

function isTiktokCancelledResult(resultLike: unknown) {
  const result = asRecord(resultLike);
  const status = String(result.tiktok_status || result.status || "").toUpperCase();
  return result.cancelled === true || status === "CANCELLED" || status === "CANCELED";
}

async function getLatestTiktokIntegration(userId: string) {
  const { data, error } = await supabaseAdmin
    .from("integrations")
    .select("status,resource_id,resource_label,display_name,access_token_enc,refresh_token_enc,scopes,meta,expires_at")
    .eq("user_id", userId)
    .eq("provider", "tiktok")
    .eq("source", "tiktok")
    .eq("product", "tiktok")
    .order("updated_at", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(1);

  if (error) throw error;
  return Array.isArray(data) ? data[0] ?? null : null;
}

async function getTiktokAccessToken(userId: string, rowLike: unknown) {
  return getOrganicTiktokAccessToken({ supabase: supabaseAdmin, userId, snapshot: asRecord(rowLike), skewSeconds: 120 });
}

async function loadAppEvent(userId: string, publicationId: string) {
  const { data, error } = await supabaseAdmin
    .from("app_events")
    .select("id,payload")
    .eq("user_id", userId)
    .eq("module", "booster")
    .eq("type", "publish")
    .eq("payload->>publication_id", publicationId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  return data as AppEventRow | null;
}

function pickTiktokVideo(payload: JsonRecord) {
  const videoByChannel = asRecord(payload.videoByChannel);
  const candidate = asRecord(videoByChannel.tiktok);
  const fallback = asRecord(payload.video);
  return Object.keys(candidate).length ? candidate : fallback;
}

function pickTiktokTitle(payload: JsonRecord) {
  const postByChannel = asRecord(payload.postByChannel);
  const tiktokPost = asRecord(postByChannel.tiktok);
  const post = asRecord(payload.post);
  return firstString(
    tiktokPost.content,
    tiktokPost.text,
    tiktokPost.title,
    post.content,
    post.text,
    post.title,
    payload.content,
    payload.title,
    "Publication iNrCy",
  );
}

type Attempt = TiktokPublishResult & {
  transfer?: "PULL_FROM_URL" | "FILE_UPLOAD";
  uncertain?: boolean;
  fallbackReason?: string | null;
};

function withResult(payload: JsonRecord, result: JsonRecord) {
  const results: JsonRecord = { ...asRecord(payload.results), tiktok: result };
  const { channels } = normalizeBoosterPublicationChannels([
    ...(Array.isArray(payload.attemptedChannels) ? payload.attemptedChannels : []),
    ...Object.keys(results),
  ]);
  const aggregate = buildAsyncPublicationAggregate(results, channels);
  const now = new Date().toISOString();
  return {
    ...payload,
    ...aggregate,
    attemptedChannels: channels,
    channels: aggregate.summary.successChannels,
    results,
    updatedAt: now,
    externalCompletedAt: aggregate.summary.pendingCount > 0 ? null : now,
  };
}

async function replacePayload(userId: string, event: AppEventRow, nextPayload: JsonRecord) {
  const { data: saved, error } = await supabaseAdmin.rpc("inrsend_compare_and_swap_event_payload", {
    p_user_id: userId,
    p_event_id: event.id,
    p_publication_id: event.payload.publication_id,
    p_expected_payload: event.payload,
    p_next_payload: nextPayload,
  });
  if (error) throw error;
  return saved === true;
}

// Another channel may change while TikTok processes the request. Merge only
// into our reservation. Never issue another network submission on a conflict.
async function saveReceipt(userId: string, publicationId: string, reserved: AppEventRow, retryId: string, result: JsonRecord) {
  let event: AppEventRow | null = reserved;
  for (let attempt = 0; attempt < 3 && event; attempt++) {
    const current = asRecord(asRecord(event.payload.results).tiktok);
    if (event.id !== reserved.id || current.tiktok_retry_id !== retryId || isTiktokCancelledResult(current)) return null;
    const next = withResult(event.payload, result);
    if (await replacePayload(userId, event, next)) {
      const { error } = await supabaseAdmin.from("publication_deliveries")
        .update({ status: result.status, error: result.error })
        .eq("user_id", userId)
        .eq("publication_id", publicationId)
        .eq("channel", "tiktok")
        .eq("status", "processing");
      if (error) throw error;
      return next;
    }
    event = await loadAppEvent(userId, publicationId);
  }
  return null;
}

function conflict() {
  return jsonUserFacingError(
    "Un échec TikTok confirmé est nécessaire pour retenter l’envoi. Actualisez le statut avant de continuer.",
    { status: 409, code: "tiktok_retry_conflict" },
  );
}

function retryResult(attempt: Attempt, reservation: JsonRecord, isVideo: boolean) {
  const receipt = attempt.status;
  const publishId = firstString(attempt.publishId);
  const complete = Boolean(publishId && receipt?.complete && !receipt.statusFetchFailed && !receipt.failed);
  const failed = Boolean(receipt?.failed && !receipt.statusFetchFailed && !receipt.complete && receipt.status !== "MISSING_PUBLISH_ID")
    || (!publishId && !attempt.ok && !attempt.uncertain && !receipt);
  const uncertain = !complete && !failed && (attempt.uncertain === true || !publishId);
  const pending = !complete && !failed && !!publishId;
  const status = complete ? "delivered" : pending ? "processing" : "failed";
  const message = uncertain
    ? "TikTok n’a pas confirmé le résultat de l’envoi. Vérifiez le compte avant toute autre publication."
    : failed ? attempt.error || getTiktokUserFacingError("tiktok_publish_failed")
    : pending ? "TikTok traite encore la publication. iNrSend poursuit le suivi." : null;
  const shareUrl = attempt.shareUrl && /^https:\/\/(?:[a-z0-9-]+\.)*tiktok\.com\//i.test(attempt.shareUrl)
    ? attempt.shareUrl : null;

  // Persist the provider receipt, never the temporary video URL or upload URL.
  const safeReceipt = receipt ? { ...receipt, raw: undefined, shareUrl } : null;
  return {
    ...reservation,
    tiktok_retry_id: undefined,
    ok: complete || pending,
    status,
    pending,
    processing: pending,
    uncertain,
    ...(uncertain ? { code: "tiktok_submission_unknown", requestMayHaveSucceeded: true, retryable: false } : {}),
    error: complete || pending ? null : message,
    warning: pending,
    warning_message: pending ? message : null,
    external_id: publishId || null,
    external_url: shareUrl || reservation.profile_url || null,
    share_url: shareUrl,
    tiktok_status: pending ? receipt?.status || "PROCESSING" : complete ? "PUBLISH_COMPLETE" : failed ? "FAILED" : "SUBMISSION_UNKNOWN",
    tiktok_status_label: complete ? "Publié" : uncertain || receipt?.statusFetchFailed ? "Vérification impossible" : pending ? "En traitement" : "Échec",
    tiktok_status_message: message,
    tiktok_status_checked_at: new Date().toISOString(),
    tiktok_status_fetch_failed: Boolean(receipt?.statusFetchFailed),
    tiktok_fail_reason: failed ? receipt?.failReason || null : null,
    tiktok_uploaded_bytes: receipt?.uploadedBytes ?? null,
    tiktok_downloaded_bytes: receipt?.downloadedBytes ?? null,
    tiktok_public_post_ids: receipt?.publiclyAvailablePostIds || [],
    diagnostics: {
      ...asRecord(reservation.diagnostics),
      transfer: isVideo ? attempt.transfer : "PULL_FROM_URL",
      fallbackReason: attempt.fallbackReason,
      publish_id: publishId || null,
      status: safeReceipt,
      share_url: shareUrl,
      ...(!isVideo ? { raw: attempt.raw } : {}),
    },
  };
}

async function handler(request: Request, context: { params: Promise<{ publicationId: string }> }) {
  try {
    const { errorResponse, activeUserId } = await requireUser();
    if (errorResponse) return errorResponse;

    const params = await context.params;
    const publicationId = String(params.publicationId || "").trim();
    if (!publicationId) return jsonUserFacingError("Paramètres invalides.", { status: 400, code: "invalid_input" });

    const event = await loadAppEvent(activeUserId, publicationId);
    if (!event?.id) return jsonUserFacingError("Publication iNrSend introuvable.", { status: 404, code: "publication_not_found" });

    const payload = asRecord(event.payload);
    const results = asRecord(payload.results);
    const previous = asRecord(results.tiktok);
    if (isTiktokCancelledResult(previous)) {
      return jsonUserFacingError(
        "Cette publication a été annulée dans iNrSend. Crée une nouvelle publication depuis Booster pour la renvoyer.",
        { status: 409, code: "tiktok_publication_cancelled" },
      );
    }
    if (!canRetryTiktokPublication(previous)) return conflict();
    const diagnostics = asRecord(previous.diagnostics);
    const priorId = firstString(previous.external_id, previous.publish_id, diagnostics.publish_id, diagnostics.publishId);
    const priorDate = firstString(previous.tiktok_submitted_at, diagnostics.submitted_at);
    const body = asRecord(await request.json().catch(() => null));
    if ((body.expectedPublishId !== undefined && body.expectedPublishId !== priorId) ||
        (body.expectedSubmittedAt !== undefined && body.expectedSubmittedAt !== priorDate)) return conflict();
    const settingsCandidate = diagnostics.publicationSettings || previous.publicationSettings;
    if (!isUsableTiktokSettings(settingsCandidate)) {
      return jsonUserFacingError("Paramètres TikTok introuvables. Relance la publication depuis Booster pour revalider l'écran TikTok.", { status: 400, code: "missing_tiktok_settings" });
    }
    const publicationSettings = settingsCandidate;

    const integration = await getLatestTiktokIntegration(activeUserId);
    const accessToken = await getTiktokAccessToken(activeUserId, integration);
    if (!accessToken) {
      return jsonUserFacingError("Connexion TikTok expirée. Reconnecte TikTok dans Canaux.", { status: 401, code: "tiktok_reconnect_required" });
    }

    const mediaType = firstString(previous.tiktok_media_type, previous.media_type, diagnostics.mediaType, asRecord(payload.mediaModeByChannel).tiktok).toLowerCase();
    const isVideo = mediaType === "video";
    const title = firstString(diagnostics.caption, pickTiktokTitle(payload));
    const video = diagnostics.videoSource ? asRecord(diagnostics.videoSource) : pickTiktokVideo(payload);
    const storagePath = firstString(video.storagePath, video.storage_path, video.path, payload.video_path);
    const videoSource = {
      storagePath,
      bucket: firstString(video.bucket, "booster"),
      type: firstString(video.type, video.contentType, video.mime_type),
      duration: asNumber(video.duration) ?? asNumber(video.durationSeconds) ?? asNumber(video.video_duration_seconds),
    };
    const mediaUrls = isVideo ? [] : firstArrayOfStrings(
      diagnostics.mediaUrls, previous.mediaUrls, payload.publishableUrls, payload.socialFeedPublishableUrls,
    ).slice(0, 35);
    if (isVideo && !storagePath) {
      return jsonUserFacingError("Vidéo TikTok introuvable. Réimportez-la depuis Booster.", { status: 404, code: "tiktok_video_file_upload_required" });
    }
    if (!isVideo && !mediaUrls.length) {
      return jsonUserFacingError("Photos TikTok introuvables pour retenter l'envoi.", { status: 404, code: "missing_tiktok_photos" });
    }

    if (priorId) {
      // Re-read the exact receipt before the claim. A transport timeout can
      // otherwise look like a locally failed transfer that TikTok accepted.
      const current = await fetchTiktokPublishStatus(accessToken, priorId, isVideo ? "video" : "photo");
      if (!current.failed || current.complete || current.pending || current.statusFetchFailed ||
          !["FAILED", "PUBLISH_FAILED", "ERROR"].includes(String(current.status))) return conflict();
    }
    const retryOf = priorId || firstString(diagnostics.retry_at, priorDate, event.id);
    const retryId = randomUUID();
    const now = new Date().toISOString();
    const reservation = {
      ok: true, status: "processing", pending: true, processing: true,
      tiktok_status: "RETRY_IN_PROGRESS", tiktok_retry_id: retryId,
      tiktok_submitted_at: now, tiktok_status_checked_at: now,
      tiktok_media_type: isVideo ? "video" : "photos",
      media_type: isVideo ? "video" : "photos",
      media_count: isVideo ? 1 : mediaUrls.length,
      profile_url: previous.profile_url || null,
      username: previous.username,
      diagnostics: {
        provider: "tiktok", mode: "direct_post", retry_at: now, retry_of: retryOf,
        publicationSettings, privacyLevel: publicationSettings.privacyLevel, mediaType: isVideo ? "video" : "photos", mediaUrls,
        ...(isVideo ? { videoSource, caption: title } : {}),
      },
    };
    // Competing requests cannot both replace this exact failed attempt.
    const reserved = { id: event.id, payload: withResult(payload, reservation) };
    if (request.signal.aborted || !await replacePayload(activeUserId, event, reserved.payload)) return conflict();
    const { data: claimed, error: claimError } = await supabaseAdmin.from("publication_deliveries")
      .update({ status: "processing", error: null })
      .eq("user_id", activeUserId)
      .eq("publication_id", publicationId)
      .eq("channel", "tiktok")
      .eq("status", "failed")
      .select("status")
      .maybeSingle();
    if (claimError || !claimed) {
      await replacePayload(activeUserId, reserved, payload);
      if (claimError) throw claimError;
      return conflict();
    }

    let attempt: Attempt;
    try {
      if (isVideo) {
        attempt = await publishStoredTiktokVideo({
          accessToken, userId: activeUserId, publicationId, retryOf, title, publicationSettings,
          storagePath, bucket: videoSource.bucket, contentType: videoSource.type, videoDurationSeconds: videoSource.duration,
        });
      } else {
        attempt = await tiktokDirectPostPhotos({
          accessToken, imageUrls: mediaUrls,
          title: firstString(asRecord(asRecord(payload.postByChannel).tiktok).title, asRecord(payload.post).title, "Publication iNrCy"),
          description: title, publicationSettings,
        });
        if (!attempt.ok && !attempt.publishId && !asRecord(asRecord(attempt.raw).error).code) attempt.uncertain = true;
      }
    } catch {
      // The response can be lost after acceptance. Don't restore a retryable failure.
      attempt = { ok: false, uncertain: true };
    }
    const result = retryResult(attempt, reservation, isVideo);
    const next = await saveReceipt(activeUserId, publicationId, reserved, retryId, result);
    if (!next) return conflict();
    return NextResponse.json({
      ok: result.ok,
      publication_id: publicationId,
      message: result.tiktok_status_message || "Nouvel envoi TikTok publié.",
      result,
      payload: next,
    });
  } catch (e: unknown) {
    return jsonUserFacingError(e, {
      status: 500,
      fallback: "Impossible de retenter l'envoi TikTok pour le moment.",
      code: "tiktok_retry_failed",
    });
  }
}

export const POST = handler;
