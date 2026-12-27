import "server-only";

import { asRecord, asString } from "@/lib/tsSafe";
import { fetchTiktokCreatorInfo } from "@/lib/tiktokOAuth";
import type { TiktokCommercialContent } from "@/lib/tiktokSettings";
import { buildTikTokVideoUploadPlan } from "@/lib/tiktokUploadPlan";
import {
  assertTikTokRangeVideoSize,
  probeTikTokRangeSource,
  TIKTOK_RANGE_UPLOAD_MAX_ATTEMPTS,
  TikTokRangeUploadError,
  uploadTikTokVideoFromRangeSource,
  validateTikTokCheckpointOffset,
  type TikTokRangeSource,
  type TikTokRangeSourceProbe,
  type TikTokVideoUploadCheckpoint,
} from "@/lib/tiktokRangeUpload";
import { validateVideoDurationForChannel } from "@/lib/videoPublicationPolicy";
import { normalizeTiktokCreatorDurationLimit } from "@/lib/tiktokCreatorDuration";
import {
  ensureFrenchPublicationErrorMessage,
  getProviderPublicationErrorMessage,
} from "@/lib/publicationErrorFrench";

export { buildTikTokVideoUploadPlan } from "@/lib/tiktokUploadPlan";

export type TiktokPublishStatus = {
  ok: boolean;
  status?: string | null;
  failReason?: string | null;
  shareUrl?: string | null;
  raw?: unknown;
  complete: boolean;
  failed: boolean;
  pending: boolean;
  statusFetchFailed?: boolean;
  retryable?: boolean;
  providerErrorCode?: string | null;
  uploadedBytes?: number | null;
  downloadedBytes?: number | null;
  publiclyAvailablePostIds?: string[];
};

export type TiktokPublishResult = {
  ok: boolean;
  publishId?: string | null;
  error?: string;
  raw?: unknown;
  creatorInfo?: Record<string, unknown>;
  privacyLevel?: string;
  status?: TiktokPublishStatus | null;
  shareUrl?: string | null;
};

export type TiktokPublicationSettings = {
  privacyLevel: string;
  allowComments: boolean;
  allowDuo: boolean;
  allowStitch: boolean;
  commercialContent?: TiktokCommercialContent;
  aiContent?: boolean;
  photoAutoMusic?: boolean;
  musicUsageConfirmed?: boolean;
};

type TiktokVideoPublishCommon = {
  accessToken: string;
  title: string;
  publicationSettings: TiktokPublicationSettings;
  videoDurationSeconds?: number | null;
};

type TiktokBufferedVideoPublish = TiktokVideoPublishCommon & {
  /** Compatibility only. Stored videos use signed links or the range upload fallback. */
  videoBuffer: Buffer;
  contentType?: string | null;
  rangeSource?: never;
};

type TiktokRangeVideoPublish = TiktokVideoPublishCommon & {
  rangeSource: TikTokRangeSource;
  verifiedSourceProbe?: TikTokRangeSourceProbe | null;
  checkpoint?: unknown;
  onCheckpoint?: (
    checkpoint: TikTokVideoUploadCheckpoint,
  ) => Promise<void> | void;
  videoBuffer?: never;
  contentType?: never;
};

type TiktokPostInfo = {
  privacy_level: string;
  title?: string;
  description?: string;
  disable_duet?: boolean;
  disable_comment?: boolean;
  disable_stitch?: boolean;
  auto_add_music?: boolean;
  brand_content_toggle: boolean;
  brand_organic_toggle: boolean;
  is_aigc?: boolean;
};

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function truncateUtf16(input: string, max: number) {
  return Array.from(String(input || "")).slice(0, max).join("");
}

function extractErrorMessage(data: unknown, fallback: string) {
  const rec = asRecord(data);
  const error = asRecord(rec.error);
  return asString(error.message) || asString(error.code) || asString(rec.message) || fallback;
}

function normalizePrivacyOptions(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((entry) => (asString(entry) || "").trim()).filter(Boolean);
}

function validatePublicationSettings({
  settings,
  creatorInfo,
  isPhoto,
  videoDurationSeconds,
}: {
  settings: TiktokPublicationSettings | null | undefined;
  creatorInfo: Record<string, unknown>;
  isPhoto: boolean;
  videoDurationSeconds?: number | null;
}) {
  if (!settings || !(asString(settings.privacyLevel) || "").trim()) {
    throw new Error("Validez les paramètres TikTok avant publication.");
  }
  if (!settings.musicUsageConfirmed) {
    throw new Error("Confirmez les règles TikTok et la Music Usage Confirmation avant publication.");
  }
  if (!["none", "self", "branded", "both"].includes(String(settings.commercialContent || ""))) {
    throw new Error("Choisissez la déclaration de contenu commercial TikTok avant publication.");
  }

  const options = normalizePrivacyOptions(creatorInfo.privacy_level_options);
  if (options.length && !options.includes(settings.privacyLevel)) {
    throw new Error("TikTok refuse ce niveau de confidentialité pour ce compte.");
  }

  if (settings.allowComments && creatorInfo.comment_disabled === true) {
    throw new Error("Les commentaires sont désactivés côté TikTok pour ce compte.");
  }
  if (!isPhoto && settings.allowDuo && creatorInfo.duet_disabled === true) {
    throw new Error("Le Duo est désactivé côté TikTok pour ce compte.");
  }
  if (!isPhoto && settings.allowStitch && creatorInfo.stitch_disabled === true) {
    throw new Error("Le Stitch est désactivé côté TikTok pour ce compte.");
  }

  if (!isPhoto) {
    const limit = normalizeTiktokCreatorDurationLimit(creatorInfo.max_video_post_duration_sec);
    if (limit === null) {
      throw new Error("La limite de durée TikTok n’a pas pu être vérifiée. Réessayez dans quelques instants.");
    }
    const durationValidation = validateVideoDurationForChannel({
      channel: "tiktok",
      durationSeconds: videoDurationSeconds,
      tiktokMaxDurationSeconds: limit,
      tiktokAccountLimitVerified: true,
      enforceAccountCapabilities: true,
    });
    if (!durationValidation.ok) {
      throw new Error(durationValidation.message);
    }
  }
}

function commercialToggles(value: TiktokCommercialContent | undefined) {
  if (value === "both") return { brand_content_toggle: true, brand_organic_toggle: true };
  if (value === "branded") return { brand_content_toggle: true, brand_organic_toggle: false };
  if (value === "self") return { brand_content_toggle: false, brand_organic_toggle: true };
  return { brand_content_toggle: false, brand_organic_toggle: false };
}

function buildPostInfo({
  title,
  description,
  publicationSettings,
  creatorInfo,
  isPhoto,
  videoDurationSeconds,
}: {
  title: string;
  description?: string;
  publicationSettings: TiktokPublicationSettings;
  creatorInfo: Record<string, unknown>;
  isPhoto: boolean;
  videoDurationSeconds?: number | null;
}): TiktokPostInfo {
  validatePublicationSettings({ settings: publicationSettings, creatorInfo, isPhoto, videoDurationSeconds });
  const toggles = commercialToggles(publicationSettings.commercialContent);
  const postInfo: TiktokPostInfo = {
    privacy_level: publicationSettings.privacyLevel,
    disable_comment: !publicationSettings.allowComments,
    ...toggles,
  };

  if (isPhoto) {
    postInfo.title = truncateUtf16(title, 90);
    postInfo.description = truncateUtf16(description || title, 4000);
    postInfo.auto_add_music = Boolean(publicationSettings.photoAutoMusic);
  } else {
    postInfo.title = truncateUtf16(title, 2200);
    postInfo.disable_duet = !publicationSettings.allowDuo;
    postInfo.disable_stitch = !publicationSettings.allowStitch;
    postInfo.is_aigc = Boolean(publicationSettings.aiContent);
  }

  return postInfo;
}

async function postTikTokJson(
  accessToken: string,
  url: string,
  body: unknown,
  options?: Pick<RequestInit, "signal" | "redirect">,
) {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json; charset=UTF-8",
      },
      body: JSON.stringify(body),
      cache: "no-store",
      ...options,
    });
    // TikTok may send 64-bit post IDs as bare JSON numbers. Recover their
    // original digits before JS rounds them in both the receipt and diagnostics.
    const data: unknown = url.endsWith("/status/fetch/")
      ? await res.text().then(text => JSON.parse(text, (_key, value: unknown, context?: { source?: string }) => {
          if (typeof value === "number" && !Number.isSafeInteger(value) && context?.source && /^\d+$/.test(context.source)) return context.source;
          return value;
        })).catch(() => ({}))
      : await res.json().catch(() => ({}));
    const rec = asRecord(data);
    const error = asRecord(rec.error);
    const code = (asString(error.code) || "").trim();
    if (!res.ok || (code && code !== "ok")) {
      const retryable =
        res.status === 429 ||
        res.status >= 500 ||
        code === "rate_limit_exceeded" ||
        code === "internal_error";
      return {
        ok: false,
        error: extractErrorMessage(data, `TikTok HTTP ${res.status}`),
        errorCode: code || null,
        statusCode: res.status,
        retryable,
        raw: data,
      };
    }
    return {
      ok: true,
      raw: data,
      data: asRecord(rec.data),
      errorCode: null,
      statusCode: res.status,
      retryable: false,
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "TikTok est momentanément inaccessible.",
      errorCode: "network_error",
      statusCode: 0,
      retryable: true,
      raw: null,
    };
  }
}

async function postTikTokJsonWithBoundedHttpRetry(
  accessToken: string,
  url: string,
  body: unknown,
) {
  let response = await postTikTokJson(accessToken, url, body);
  for (
    let attempt = 1;
    !response.ok &&
    response.retryable &&
    response.statusCode > 0 &&
    attempt < TIKTOK_RANGE_UPLOAD_MAX_ATTEMPTS;
    attempt += 1
  ) {
    await sleep(500 * 2 ** (attempt - 1));
    response = await postTikTokJson(accessToken, url, body);
  }
  return response;
}

async function uploadTikTokVideoChunks({
  uploadUrl,
  videoBuffer,
  contentType,
  chunkSize,
  totalChunkCount,
}: {
  uploadUrl: string;
  videoBuffer: Buffer;
  contentType?: string | null;
  chunkSize: number;
  totalChunkCount: number;
}) {
  const size = videoBuffer.length;
  if (!uploadUrl || size <= 0 || chunkSize <= 0 || totalChunkCount <= 0) {
    return { ok: false, error: "TikTok n'a pas renvoyé d'URL d'upload vidéo.", raw: null as unknown };
  }

  const uploadContentType = contentType && contentType.startsWith("video/") ? contentType : "video/mp4";
  const responses: Array<{ status: number; body: string }> = [];

  for (let index = 0; index < totalChunkCount; index += 1) {
    const firstByte = index * chunkSize;
    const lastChunk = index === totalChunkCount - 1;
    const endExclusive = lastChunk
      ? size
      : Math.min(size, firstByte + chunkSize);
    const byteLength = endExclusive - firstByte;
    const chunk = videoBuffer.subarray(firstByte, endExclusive);
    const chunkBytes = new Uint8Array(byteLength);
    chunkBytes.set(chunk);
    const uploadBody = new Blob([chunkBytes.buffer], {
      type: uploadContentType,
    });

    let lastStatus = 0;
    let lastBody = "";
    let uploaded = false;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const res = await fetch(uploadUrl, {
        method: "PUT",
        headers: {
          "Content-Type": uploadContentType,
          "Content-Length": String(byteLength),
          "Content-Range": `bytes ${firstByte}-${endExclusive - 1}/${size}`,
        },
        body: uploadBody,
        cache: "no-store",
      });
      lastStatus = res.status;
      lastBody = await res.text().catch(() => "");
      if (res.ok) {
        uploaded = true;
        responses.push({ status: res.status, body: lastBody });
        break;
      }
      if (res.status !== 429 && res.status < 500) break;
      await sleep(600 * 2 ** attempt);
    }

    if (!uploaded) {
      return {
        ok: false,
        error:
          lastBody ||
          `TikTok upload vidéo HTTP ${lastStatus || "inconnu"} (morceau ${index + 1}/${totalChunkCount})`,
        raw: responses,
      };
    }
  }

  return { ok: true, raw: responses };
}

function normalizeStatus(value: unknown) {
  return String(asString(value) || "").trim().toUpperCase();
}

function numberOrNull(value: unknown) {
  const numberValue = typeof value === "number" ? value : Number(value);
  return Number.isFinite(numberValue) && numberValue >= 0 ? numberValue : null;
}

function stringArray(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value
    .map((entry) => String(entry ?? "").trim())
    .filter(Boolean);
}

function extractShareUrl(data: Record<string, unknown>) {
  return (
    asString(data.share_url) ||
    asString(data.post_url) ||
    asString(data.video_url) ||
    asString(data.public_url) ||
    asString(data.url) ||
    null
  );
}

function extractStatusFailReason(data: Record<string, unknown>, raw: unknown) {
  const direct =
    asString(data.fail_reason) ||
    asString(data.error_message) ||
    asString(data.message) ||
    asString(data.reason) ||
    "";
  if (direct.trim()) return direct.trim();
  const rec = asRecord(raw);
  const err = asRecord(rec.error);
  return (asString(err.message) || asString(err.code) || "").trim() || null;
}

export function getTiktokUserFacingError(
  error: unknown,
  mediaKind: "photo" | "video" | "media" = "media",
) {
  if (mediaKind === "video" && error === "url_ownership_unverified") {
    return "TikTok refuse le domaine utilisé pour le lien vidéo iNrCy.";
  }
  if (mediaKind === "video" && (error === "invalid_param" || error === "invalid_params")) {
    return "TikTok a refusé les paramètres de la vidéo. Vérifiez vos choix de publication.";
  }
  if (mediaKind === "video" && error === "reached_active_user_cap") {
    return "La limite quotidienne de comptes pouvant publier via iNrCy sur TikTok est atteinte.";
  }
  if (mediaKind === "video" && error === "spam_risk_user_banned_from_posting") {
    return "TikTok a suspendu les publications sur ce compte. Consultez les notifications TikTok.";
  }
  if (mediaKind === "video" && error === "spam_risk_text") {
    return "TikTok a refusé la légende de la vidéo. Vérifiez son contenu avant de publier.";
  }
  const providerMessage = getProviderPublicationErrorMessage("tiktok", error, {
    mediaKind,
  });
  if (providerMessage) return providerMessage;
  const message = String(error || "").toLowerCase();
  if (message.includes("url_ownership_unverified")) return "TikTok refuse le média : le domaine ou le préfixe d'URL iNrCy utilisé pour les médias doit être vérifié dans TikTok Developer.";
  if (message.includes("unaudited_client_can_only_post_to_private_accounts")) return "TikTok impose un compte privé et une visibilité privée tant que l'audit Direct Post n'est pas validé.";
  if (message.includes("privacy_level_option_mismatch")) return "TikTok refuse le niveau de confidentialité. Reconnecte le compte TikTok puis réessaie.";
  if (message.includes("scope_not_authorized")) return "TikTok n'a pas autorisé le scope nécessaire. Reconnecte TikTok avec toutes les autorisations.";
  if (message.includes("access_token_invalid")) return "Connexion TikTok expirée. Reconnecte TikTok dans Canaux.";
  if (
    message.includes("spam_risk") ||
    message.includes("rate_limit") ||
    message.includes("rate limit") ||
    message.includes("too many requests") ||
    message.includes("quota")
  ) return "TikTok limite temporairement la publication. Réessaie plus tard.";
  if (message.includes("video_pull_failed")) return "TikTok n’a pas pu télécharger la vidéo depuis iNrCy. Vérifiez que la vidéo est toujours disponible avant de réessayer.";
  if (message.includes("tiktok_video_file_upload_required")) return "La vidéo TikTok doit être disponible dans le stockage iNrCy. Réimporte la vidéo puis relance la publication.";
  if (message.includes("invalid_publish_id")) return "TikTok ne reconnaît plus l'identifiant de suivi de cette publication.";
  if (message.includes("token_not_authorized_for_specified_publish_id")) return "TikTok refuse le suivi de cette publication avec le compte actuellement connecté.";
  if (message.includes("internal_error") || message.includes("network_error")) return "TikTok ne permet pas de vérifier le statut pour le moment. iNrCy réessaiera automatiquement.";
  if (message.includes("file_format_check_failed")) {
    if (mediaKind === "photo") {
      return "TikTok refuse le format d’une photo. iNrCy doit utiliser sa variante JPEG compatible.";
    }
    if (mediaKind === "video") {
      return "TikTok refuse le format vidéo. Réessaie avec une vidéo MP4/H.264 courte et légère.";
    }
    return "TikTok refuse le format du média. Vérifie sa compatibilité puis réessaie.";
  }
  if (message.includes("duration_check_failed")) return "TikTok refuse la durée de cette vidéo. Réessaie avec une vidéo plus courte.";
  if (message.includes("frame_rate_check_failed")) return "TikTok refuse la fréquence d'image de cette vidéo. Réessaie avec une vidéo standard en 30 fps.";
  if (message.includes("photo_pull_failed")) return "TikTok n'arrive pas à récupérer la photo depuis l'URL iNrCy. Vérifie que le domaine/prefixe média est bien vérifié dans TikTok Developer, puis réessaie avec une image simple.";
  if (message.includes("picture_size_check_failed")) return "TikTok refuse la photo car ses dimensions ne respectent pas ses contraintes. iNrCy sert une version JPEG verticale optimisée ; réessaie avec le dernier correctif.";
  if (message.includes("photo") && (message.includes("not") || message.includes("failed"))) return "TikTok n'a pas accepté cette publication photo. Vérifie le format des images, le domaine média vérifié et réessaie.";
  if (message.includes("publish_cancelled") || message.includes("user_cancelled")) return "TikTok a annulé la publication. Réessaie depuis iNrCy.";
  return ensureFrenchPublicationErrorMessage(
    error,
    "TikTok n'a pas accepté la publication. Merci de réessayer.",
  );
}

// Never persist provider messages or reflected media links from URL transfers.
// The watcher also reads this receipt long after the original request ended.
const videoInitRefusals = new Set([
  "invalid_param", "invalid_params", "access_token_invalid", "scope_not_authorized",
  "spam_risk_too_many_posts", "spam_risk_user_banned_from_posting", "reached_active_user_cap",
  "unaudited_client_can_only_post_to_private_accounts", "url_ownership_unverified",
  "privacy_level_option_mismatch", "rate_limit_exceeded",
]);

function hostedVideoCode(code: unknown) {
  if (typeof code !== "string") return null;
  return videoInitRefusals.has(code) || [
    "video_pull_failed", "file_format_check_failed", "duration_check_failed",
    "frame_rate_check_failed", "internal_error", "network_error", "spam_risk_text",
    "user_cancelled", "publish_cancelled", "invalid_publish_id",
    "token_not_authorized_for_specified_publish_id",
  ].includes(code) ? code : null;
}

function hostedVideoStatus(
  response: Awaited<ReturnType<typeof postTikTokJson>>,
  accessToken: string,
): TiktokPublishStatus {
  const data = asRecord(response.data);
  const state = normalizeStatus(data.status);
  const statusFetchFailed = !response.ok || !state;
  const failed = !statusFetchFailed && ["FAILED", "PUBLISH_FAILED", "ERROR"].includes(state);
  const complete = !statusFetchFailed && state === "PUBLISH_COMPLETE";
  const code = hostedVideoCode(response.errorCode ?? data.fail_reason);
  const shareUrl = asString(data.share_url) || asString(data.post_url) || "";
  const ids = stringArray(data.publicaly_available_post_id || data.publicly_available_post_id || data.post_ids);
  const logId = asString(asRecord(asRecord(response.raw).error).log_id) || "";
  return {
    ok: !statusFetchFailed && !failed,
    complete, failed, pending: !complete && !failed,
    status: statusFetchFailed ? "STATUS_FETCH_ERROR" : failed ? "FAILED" :
      complete || state === "PROCESSING_DOWNLOAD" ? state : "PROCESSING",
    statusFetchFailed, retryable: response.retryable,
    providerErrorCode: code,
    failReason: failed || statusFetchFailed
      ? getTiktokUserFacingError(code || (failed ? "TikTok a refusé la vidéo." : "network_error"), "video")
      : null,
    publiclyAvailablePostIds: ids.filter(id => /^\d{1,20}$/.test(id) && !id.includes(accessToken)),
    shareUrl: complete && /^https:\/\/(?:www\.)?tiktok\.com\/@[\w.]{1,24}\/video\/\d{1,20}\/?$/.test(shareUrl) &&
      !shareUrl.includes(accessToken) ? shareUrl : null,
    downloadedBytes: data.downloaded_bytes == null ? null : numberOrNull(data.downloaded_bytes),
    raw: { code, log_id: /^[A-Z0-9]{12,64}$/.test(logId) && !logId.includes(accessToken) ? logId : null },
  };
}

export async function fetchTiktokPublishStatus(
  accessToken: string,
  publishId: string,
  mediaKind: "photo" | "video" | "media" = "media",
  hostedVideo = false,
): Promise<TiktokPublishStatus> {
  const cleanPublishId = String(publishId || "").trim();
  if (!cleanPublishId) {
    return {
      ok: false,
      status: "MISSING_PUBLISH_ID",
      failReason: "TikTok n'a pas renvoyé d'identifiant de suivi.",
      complete: false,
      failed: true,
      pending: false,
      statusFetchFailed: false,
      retryable: false,
      providerErrorCode: "missing_publish_id",
    };
  }

  const byLink = hostedVideo || (mediaKind !== "photo" && cleanPublishId.startsWith("v_pub_url"));
  const response = await postTikTokJson(accessToken, "https://open.tiktokapis.com/v2/post/publish/status/fetch/", {
    publish_id: cleanPublishId,
  }, byLink ? { signal: AbortSignal.timeout(10_000), redirect: "error" } : undefined);
  if (byLink) return hostedVideoStatus(response, accessToken);

  if (!response.ok) {
    return {
      ok: false,
      status: "STATUS_FETCH_ERROR",
      failReason: getTiktokUserFacingError(
        response.error || response.errorCode || "TikTok n'a pas permis de lire le statut.",
        mediaKind,
      ),
      raw: response.raw,
      complete: false,
      failed: false,
      pending: true,
      statusFetchFailed: true,
      retryable: Boolean(response.retryable),
      providerErrorCode: response.errorCode || null,
    };
  }

  const data = asRecord(response.data);
  const status =
    normalizeStatus(data.status) ||
    normalizeStatus(data.publish_status) ||
    normalizeStatus(data.state) ||
    "PROCESSING";
  const failed = status === "FAILED" || status === "PUBLISH_FAILED" || status === "ERROR";
  const complete = status === "PUBLISH_COMPLETE" || status === "DONE" || status === "SUCCESS";
  const rawFailReason = failed
    ? extractStatusFailReason(data, response.raw) || "TikTok a refusé la publication."
    : null;
  const failReason = rawFailReason
    ? getTiktokUserFacingError(rawFailReason, mediaKind)
    : null;
  const publiclyAvailablePostIds = stringArray(
    data.publicaly_available_post_id || data.publicly_available_post_id || data.post_ids,
  );

  return {
    ok: !failed,
    status,
    failReason,
    shareUrl: extractShareUrl(data),
    raw: response.raw,
    complete,
    failed,
    pending: !complete && !failed,
    statusFetchFailed: false,
    retryable: false,
    providerErrorCode: null,
    uploadedBytes: numberOrNull(data.uploaded_bytes),
    downloadedBytes: numberOrNull(data.downloaded_bytes),
    publiclyAvailablePostIds,
  };
}

async function waitForTiktokInitialStatus(
  accessToken: string,
  publishId: string,
  mediaKind: "photo" | "video" | "media",
) {
  let lastStatus: TiktokPublishStatus | null = null;

  // TikTok traite les publications de façon asynchrone. Les photos passent par
  // PULL_FROM_URL et demandent souvent plus de quelques secondes. On attend
  // assez longtemps pour absorber les finalisations rapides, sans bloquer le
  // moteur global pendant une minute entière. Le watcher cron prend ensuite le relais.
  const delays = [0, 1500, 2500, 3500, 4500, 5500, 6500];
  for (const delay of delays) {
    if (delay > 0) await sleep(delay);
    lastStatus = await fetchTiktokPublishStatus(
      accessToken,
      publishId,
      mediaKind,
    );
    if (lastStatus.complete || lastStatus.failed) return lastStatus;
  }

  return lastStatus || {
    ok: true,
    status: "PROCESSING",
    failReason: null,
    complete: false,
    failed: false,
    pending: true,
  };
}

function statusToError(
  status: TiktokPublishStatus | null,
  mediaKind: "photo" | "video" | "media" = "media",
) {
  if (!status) return "TikTok n'a pas confirmé la publication.";
  if (status.failReason) {
    return getTiktokUserFacingError(status.failReason, mediaKind);
  }
  if (status.pending) return "TikTok traite encore la publication. Vérifiez le compte TikTok dans quelques instants.";
  return getTiktokUserFacingError(
    status.status || "tiktok_publish_not_complete",
    mediaKind,
  );
}

/**
 * Cette ancienne entrée accepte une URL arbitraire et reste désactivée.
 * Seul le parcours sécurisé peut transmettre un lien vidéo signé par iNrCy.
 */
export async function tiktokDirectPostVideo({
  accessToken: _accessToken,
  videoUrl: _videoUrl,
  title: _title,
  publicationSettings: _publicationSettings,
  videoDurationSeconds: _videoDurationSeconds,
}: {
  accessToken: string;
  videoUrl: string;
  title: string;
  publicationSettings: TiktokPublicationSettings;
  videoDurationSeconds?: number | null;
}): Promise<TiktokPublishResult> {
  return {
    ok: false,
    error: getTiktokUserFacingError(
      "tiktok_video_file_upload_required",
      "video",
    ),
    raw: {
      code: "tiktok_video_file_upload_required",
      transfer: "FILE_UPLOAD_ONLY",
    },
  };
}

function ensureTrustedTikTokUploadUrl(value: unknown) {
  const uploadUrl = String(value || "").trim();
  let parsed: URL;
  try {
    parsed = new URL(uploadUrl);
  } catch {
    throw new TikTokRangeUploadError(
      "tiktok_upload_checkpoint_invalid",
      "Le checkpoint TikTok contient une URL d'upload invalide.",
    );
  }
  if (
    parsed.protocol !== "https:" ||
    (parsed.hostname !== "tiktokapis.com" &&
      !parsed.hostname.endsWith(".tiktokapis.com"))
  ) {
    throw new TikTokRangeUploadError(
      "tiktok_upload_checkpoint_invalid",
      "Le checkpoint TikTok contient une destination non reconnue.",
    );
  }
  return parsed.toString();
}

function readTikTokVideoUploadCheckpoint(params: {
  value: unknown;
  sourceKey: string;
  totalBytes: number;
  contentType: string;
  chunkSize: number;
  totalChunkCount: number;
}) {
  const raw = asRecord(params.value);
  if (!Object.keys(raw).length) return null;
  const publishId = String(raw.publishId || "").trim();
  const sourceKey = String(raw.sourceKey || "").trim();
  const initializedAt = String(raw.initializedAt || "").trim();
  const totalBytes = Number(raw.totalBytes);
  const chunkSize = Number(raw.chunkSize);
  const totalChunkCount = Number(raw.totalChunkCount);
  const contentType = String(raw.contentType || "").trim().toLowerCase();
  if (
    Number(raw.version) !== 1 ||
    !publishId ||
    sourceKey !== params.sourceKey ||
    totalBytes !== params.totalBytes ||
    chunkSize !== params.chunkSize ||
    totalChunkCount !== params.totalChunkCount ||
    contentType !== params.contentType ||
    !initializedAt ||
    !Number.isFinite(Date.parse(initializedAt))
  ) {
    throw new TikTokRangeUploadError(
      "tiktok_upload_checkpoint_invalid",
      "Le checkpoint TikTok ne correspond plus à la vidéo ; l'upload n'est pas relancé pour éviter un doublon.",
    );
  }
  const nextOffset = validateTikTokCheckpointOffset({
    offset: raw.nextOffset,
    totalBytes,
    chunkSize,
    totalChunkCount,
  });
  return {
    version: 1,
    publishId,
    uploadUrl: ensureTrustedTikTokUploadUrl(raw.uploadUrl),
    sourceKey,
    totalBytes,
    contentType,
    chunkSize,
    totalChunkCount,
    nextOffset,
    initializedAt,
    updatedAt: String(raw.updatedAt || initializedAt),
  } satisfies TikTokVideoUploadCheckpoint;
}

function tiktokRangeErrorResult(params: {
  error: unknown;
  creatorInfo: Record<string, unknown>;
  privacyLevel: string;
  publishId?: string | null;
}) {
  const rangeError =
    params.error instanceof TikTokRangeUploadError
      ? params.error
      : new TikTokRangeUploadError(
          "tiktok_video_range_upload_failed",
          params.error instanceof Error
            ? params.error.message
            : "Le transfert vidéo TikTok a échoué.",
          { cause: params.error },
        );
  return {
    ok: false,
    publishId: params.publishId || null,
    error: getTiktokUserFacingError(rangeError.message, "video"),
    raw: {
      code: rangeError.code,
      retryable: rangeError.retryable,
      status: rangeError.status,
      transfer: "FILE_UPLOAD_RANGE_STREAM",
    },
    creatorInfo: params.creatorInfo,
    privacyLevel: params.privacyLevel,
  } satisfies TiktokPublishResult;
}

export async function tiktokDirectPostVideoFileUpload(
  params: TiktokBufferedVideoPublish | TiktokRangeVideoPublish,
): Promise<TiktokPublishResult> {
  const {
    accessToken,
    title,
    publicationSettings,
    videoDurationSeconds,
  } = params;
  const creatorInfo = await fetchTiktokCreatorInfo(accessToken);
  const postInfo = buildPostInfo({ title, publicationSettings, creatorInfo, isPhoto: false, videoDurationSeconds });

  if ("rangeSource" in params && params.rangeSource) {
    let publishId: string | null = null;
    try {
      const probe =
        params.verifiedSourceProbe ||
        (await probeTikTokRangeSource({ source: params.rangeSource }));
      const videoSize = assertTikTokRangeVideoSize(probe.totalBytes);
      const contentType = String(probe.contentType || "video/mp4").toLowerCase();
      const uploadPlan = buildTikTokVideoUploadPlan(videoSize);
      let checkpoint = readTikTokVideoUploadCheckpoint({
        value: params.checkpoint,
        sourceKey: params.rangeSource.sourceKey,
        totalBytes: videoSize,
        contentType,
        chunkSize: uploadPlan.chunkSize,
        totalChunkCount: uploadPlan.totalChunkCount,
      });

      if (!checkpoint) {
        const response = await postTikTokJsonWithBoundedHttpRetry(
          accessToken,
          "https://open.tiktokapis.com/v2/post/publish/video/init/",
          {
            post_info: postInfo,
            source_info: {
              source: "FILE_UPLOAD",
              video_size: videoSize,
              chunk_size: uploadPlan.chunkSize,
              total_chunk_count: uploadPlan.totalChunkCount,
            },
          },
        );
        if (!response.ok) {
          return {
            ok: false,
            error: getTiktokUserFacingError(response.error, "video"),
            raw: response.raw,
            creatorInfo,
            privacyLevel: postInfo.privacy_level,
          };
        }

        const data = asRecord(response.data);
        publishId = String(data.publish_id || "").trim() || null;
        const uploadUrl = ensureTrustedTikTokUploadUrl(data.upload_url);
        if (!publishId) {
          throw new TikTokRangeUploadError(
            "tiktok_publish_id_missing",
            "TikTok n'a pas renvoyé d'identifiant de suivi.",
          );
        }
        const initializedAt = new Date().toISOString();
        checkpoint = {
          version: 1,
          publishId,
          uploadUrl,
          sourceKey: params.rangeSource.sourceKey,
          totalBytes: videoSize,
          contentType,
          chunkSize: uploadPlan.chunkSize,
          totalChunkCount: uploadPlan.totalChunkCount,
          nextOffset: 0,
          initializedAt,
          updatedAt: initializedAt,
        };
        await params.onCheckpoint?.(checkpoint);
      } else {
        publishId = checkpoint.publishId;
      }

      const upload = await uploadTikTokVideoFromRangeSource({
        source: params.rangeSource,
        uploadUrl: checkpoint.uploadUrl,
        contentType: checkpoint.contentType,
        totalBytes: checkpoint.totalBytes,
        chunkSize: checkpoint.chunkSize,
        totalChunkCount: checkpoint.totalChunkCount,
        initialOffset: checkpoint.nextOffset,
        onProgress: async (progress) => {
          checkpoint = {
            ...checkpoint!,
            nextOffset: progress.nextOffset,
            updatedAt: new Date().toISOString(),
          };
          await params.onCheckpoint?.(checkpoint);
        },
      });

      // Le 201 final confirme déjà que tous les octets sont chez TikTok. Une
      // seule lecture de statut suffit ici ; le watcher durable suit ensuite
      // la modération sans garder le worker d'upload ouvert ~24 secondes.
      const status = await fetchTiktokPublishStatus(
        accessToken,
        checkpoint.publishId,
        "video",
      );
      if (status.failed) {
        return {
          ok: false,
          publishId: checkpoint.publishId,
          error: statusToError(status, "video"),
          raw: {
            transfer: "FILE_UPLOAD_RANGE_STREAM",
            uploadedChunks: upload.responses,
          },
          creatorInfo,
          privacyLevel: postInfo.privacy_level,
          status,
        };
      }
      return {
        ok: true,
        publishId: checkpoint.publishId,
        raw: {
          transfer: "FILE_UPLOAD_RANGE_STREAM",
          uploadedChunks: upload.responses,
          resumedAtOffset: Number(
            asRecord(params.checkpoint).nextOffset || 0,
          ),
        },
        creatorInfo,
        privacyLevel: postInfo.privacy_level,
        status,
        shareUrl: status.shareUrl || null,
      };
    } catch (error) {
      return tiktokRangeErrorResult({
        error,
        creatorInfo,
        privacyLevel: postInfo.privacy_level,
        publishId,
      });
    }
  }

  const { videoBuffer, contentType } = params;
  const videoSize = videoBuffer.length;

  if (!videoSize) {
    return {
      ok: false,
      error: "Vidéo TikTok vide ou introuvable.",
      creatorInfo,
      privacyLevel: postInfo.privacy_level,
    };
  }

  const uploadPlan = buildTikTokVideoUploadPlan(videoSize);
  const response = await postTikTokJson(accessToken, "https://open.tiktokapis.com/v2/post/publish/video/init/", {
    post_info: postInfo,
    source_info: {
      source: "FILE_UPLOAD",
      video_size: videoSize,
      chunk_size: uploadPlan.chunkSize,
      total_chunk_count: uploadPlan.totalChunkCount,
    },
  });

  if (!response.ok) return { ok: false, error: getTiktokUserFacingError(response.error, "video"), raw: response.raw, creatorInfo, privacyLevel: postInfo.privacy_level };

  const data = asRecord(response.data);
  const publishId = asString(data.publish_id);
  const uploadUrl = asString(data.upload_url);
  const upload = await uploadTikTokVideoChunks({
    uploadUrl: uploadUrl || "",
    videoBuffer,
    contentType,
    chunkSize: uploadPlan.chunkSize,
    totalChunkCount: uploadPlan.totalChunkCount,
  });
  if (!upload.ok) {
    return {
      ok: false,
      publishId,
      error: getTiktokUserFacingError(upload.error || "tiktok_video_upload_failed", "video"),
      raw: { init: response.raw, upload: upload.raw },
      creatorInfo,
      privacyLevel: postInfo.privacy_level,
    };
  }

  const status = await waitForTiktokInitialStatus(
    accessToken,
    publishId || "",
    "video",
  );

  if (status.failed) {
    return {
      ok: false,
      publishId,
      error: statusToError(status, "video"),
      raw: { init: response.raw, upload: upload.raw },
      creatorInfo,
      privacyLevel: postInfo.privacy_level,
      status,
    };
  }

  return {
    ok: true,
    publishId,
    raw: { init: response.raw, upload: upload.raw },
    creatorInfo,
    privacyLevel: postInfo.privacy_level,
    status,
    shareUrl: status.shareUrl || null,
  };
}

export async function tiktokDirectPostHostedVideo({
  accessToken, videoUrl, title, publicationSettings, videoDurationSeconds, onBeforeInit, onPublishId,
}: TiktokVideoPublishCommon & {
  videoUrl: string;
  onBeforeInit: () => Promise<void>;
  onPublishId: (publishId: string) => Promise<void>;
}): Promise<TiktokPublishResult & { uncertain?: boolean; linkRejected?: boolean }> {
  const { isTiktokHostedVideoUrl } = await import("@/lib/tiktokHostedVideo");
  if (!accessToken?.trim() || !isTiktokHostedVideoUrl(videoUrl)) {
    return { ok: false, error: "Le lien vidéo TikTok est invalide ou expiré." };
  }
  let creatorInfo: Record<string, unknown>;
  try {
    creatorInfo = await fetchTiktokCreatorInfo(accessToken);
  } catch (error) {
    const code = hostedVideoCode(asRecord(error).code);
    if (code === "access_token_invalid" || code === "scope_not_authorized" || code === "rate_limit_exceeded") {
      return { ok: false, error: getTiktokUserFacingError(code, "video") };
    }
    return { ok: false, error: "Impossible de vérifier les autorisations du compte TikTok pour le moment." };
  }
  const postInfo = buildPostInfo({
    title, publicationSettings, creatorInfo, isPhoto: false, videoDurationSeconds,
  });
  const transfer = "PULL_FROM_URL";
  const privacyLevel = postInfo.privacy_level;

  // Only the owner of the reservation may issue INIT. Never replay it on a
  // redirect, timeout, malformed response or upstream error.
  await onBeforeInit();
  const response = await postTikTokJson(accessToken, "https://open.tiktokapis.com/v2/post/publish/video/init/", {
    post_info: postInfo,
    source_info: { source: transfer, video_url: videoUrl },
  }, { signal: AbortSignal.timeout(20_000), redirect: "error" });
  const payload = asRecord(response.raw);
  const id = asRecord(payload.data).publish_id;
  const secretParts = new URL(videoUrl).searchParams.get("video")?.split(".") ?? [];
  if (typeof id !== "string" || !/^[a-zA-Z0-9_.:~-]{1,256}$/.test(id) ||
      id.includes(accessToken) || secretParts.some(part => part && id.includes(part))) {
    // A provider error may still carry an ID. Only a clear rejection with
    // no ID and no conflicting signals can permit the caller to use a file.
    const code = hostedVideoCode(response.errorCode);
    const rejected = id == null && code && videoInitRefusals.has(code) &&
      [400, 401, 403, 429].includes(response.statusCode);
    return {
      ok: false, privacyLevel, uncertain: !rejected,
      linkRejected: code === "url_ownership_unverified" && id == null && [400, 403].includes(response.statusCode),
      error: rejected
        ? getTiktokUserFacingError(code, "video")
        : "TikTok n’a pas confirmé le lancement. Vérifiez le compte avant tout nouvel envoi.",
      raw: { transfer, status: response.statusCode, code: code ?? "init_unconfirmed" },
    };
  }

  // A usable publish ID always takes precedence over an inconsistent HTTP
  // status. Preserve it in the delivery even if saving the checkpoint failed.
  let trackingFailed = false;
  try {
    await onPublishId(id);
  } catch {
    trackingFailed = true;
  }
  const status = await fetchTiktokPublishStatus(accessToken, id, "video", true);
  return {
    ok: !status.failed, publishId: id, privacyLevel, status, shareUrl: status.shareUrl,
    raw: { transfer, trackingFailed, code: status.providerErrorCode },
    ...(status.failed ? { error: status.failReason || "TikTok a refusé la vidéo." } : {}),
  };
}

// Private pilot only. Never return arbitrary provider text, the signed media URL
// or raw responses to a delivery log, including when a request fails.
function privateTikTokCode(value: unknown) {
  const allowed = [
    "access_token_invalid", "scope_not_authorized", "url_ownership_unverified",
    "invalid_params", "privacy_level_option_mismatch", "rate_limit_exceeded",
    "video_pull_failed", "file_format_check_failed", "duration_check_failed",
    "frame_rate_check_failed", "internal_error", "network_error",
  ];
  return typeof value === "string" && allowed.includes(value) ? value : null;
}

export async function tiktokDirectPostPrivateVideoLink({
  accessToken, videoUrl, title, publicationSettings, videoDurationSeconds, expectedUsername, onAccepted,
}: TiktokVideoPublishCommon & {
  videoUrl: string;
  expectedUsername: string;
  onAccepted: (publishId: string) => Promise<void>;
}): Promise<TiktokPublishResult> {
  const normalizeUsername = (name: unknown) =>
    typeof name === "string" ? name.trim().replace(/^@/, "").toLowerCase() : "";
  const username = normalizeUsername(expectedUsername);
  const settings = { ...publicationSettings };
  const transfer = "PULL_FROM_URL";
  const privacyLevel = "SELF_ONLY";
  if (
    !accessToken?.trim() || !/^[a-z0-9._]+$/.test(username) || typeof onAccepted !== "function" ||
    settings.privacyLevel !== privacyLevel || settings.commercialContent !== "self" ||
    settings.aiContent !== true || settings.musicUsageConfirmed !== true ||
    settings.allowComments !== false || settings.allowDuo !== false || settings.allowStitch !== false
  ) {
    return { ok: false, error: "Les réglages du test privé TikTok ne sont pas conformes." };
  }

  let postInfo: TiktokPostInfo;
  try {
    const { isPrivateVideoUrl } = await import("@/lib/tiktokPrivateVideoMedia");
    if (!isPrivateVideoUrl(videoUrl)) {
      return { ok: false, error: "Le lien vidéo privé iNrCy est invalide ou expiré." };
    }
    const creatorInfo = await fetchTiktokCreatorInfo(accessToken);
    if (
      normalizeUsername(creatorInfo.creator_username) !== username ||
      !normalizePrivacyOptions(creatorInfo.privacy_level_options).includes(privacyLevel)
    ) {
      return { ok: false, error: "Impossible de confirmer le compte TikTok attendu et sa visibilité privée." };
    }
    postInfo = buildPostInfo({
      title, publicationSettings: settings, creatorInfo, isPhoto: false, videoDurationSeconds,
    });
  } catch {
    return { ok: false, error: "Impossible de valider le compte ou la vidéo pour ce test privé TikTok." };
  }

  // One INIT only. In particular a redirect must not replay the POST.
  let publishId: string;
  try {
    const response = await fetch("https://open.tiktokapis.com/v2/post/publish/video/init/", {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json; charset=UTF-8" },
      body: JSON.stringify({ post_info: postInfo, source_info: { source: transfer, video_url: videoUrl } }),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(20_000),
    });
    const payload = asRecord(await response.json().catch(() => null));
    const code = asRecord(payload.error).code;
    const id = asRecord(payload.data).publish_id;
    if (
      !response.ok || code !== "ok" || typeof id !== "string" ||
      !/^[a-zA-Z0-9_.:~-]{1,256}$/.test(id) || id.includes(accessToken) ||
      videoUrl.split("private_video=")[1].split(".").some(part => part && id.includes(part))
    ) {
      return {
        ok: false, privacyLevel, error: "TikTok n’a pas confirmé le lancement du test privé.",
        raw: { transfer, status: response.status, code: privateTikTokCode(code) ?? "init_unconfirmed" },
      };
    }
    publishId = id;
  } catch {
    return {
      ok: false, privacyLevel, error: "La réponse de TikTok est incertaine. Vérifiez le compte avant tout nouvel envoi.",
      raw: { transfer, code: "init_unconfirmed" },
    };
  }
  try {
    await onAccepted(publishId);
  } catch {
    return {
      ok: false, publishId, privacyLevel, error: "TikTok a accepté l’envoi mais son suivi n’a pas été enregistré.",
      raw: { transfer, code: "tracking_failed" },
    };
  }

  const receipt = await fetchTiktokPublishStatus(accessToken, publishId, "video");
  const code = privateTikTokCode(receipt.providerErrorCode ?? asRecord(asRecord(receipt.raw).data).fail_reason);
  const status: TiktokPublishStatus = {
    ok: receipt.ok, complete: receipt.complete, failed: receipt.failed, pending: receipt.pending,
    status: receipt.failed ? "FAILED" : receipt.complete ? "PUBLISH_COMPLETE" :
      receipt.statusFetchFailed ? "STATUS_FETCH_ERROR" :
      receipt.status === "PROCESSING_DOWNLOAD" ? "PROCESSING_DOWNLOAD" : "PROCESSING",
    providerErrorCode: code,
    failReason: receipt.failed ? "TikTok a refusé la vidéo privée." : null,
    statusFetchFailed: receipt.statusFetchFailed, retryable: receipt.retryable,
    uploadedBytes: receipt.uploadedBytes, downloadedBytes: receipt.downloadedBytes,
  };
  return {
    ok: !status.failed, publishId, privacyLevel, status, shareUrl: null,
    creatorInfo: { creator_username: username }, raw: { transfer, code },
    ...(status.failed ? { error: status.failReason! } : {}),
  };
}

export async function tiktokDirectPostPhotos({
  accessToken,
  imageUrls,
  title,
  description,
  publicationSettings,
}: {
  accessToken: string;
  imageUrls: string[];
  title: string;
  description: string;
  publicationSettings: TiktokPublicationSettings;
}): Promise<TiktokPublishResult> {
  const creatorInfo = await fetchTiktokCreatorInfo(accessToken);
  const postInfo = buildPostInfo({ title, description, publicationSettings, creatorInfo, isPhoto: true });

  const response = await postTikTokJson(accessToken, "https://open.tiktokapis.com/v2/post/publish/content/init/", {
    media_type: "PHOTO",
    post_mode: "DIRECT_POST",
    post_info: postInfo,
    source_info: {
      source: "PULL_FROM_URL",
      photo_images: imageUrls.slice(0, 35),
      photo_cover_index: 0,
    },
  });

  if (!response.ok) return { ok: false, error: getTiktokUserFacingError(response.error, "photo"), raw: response.raw, creatorInfo, privacyLevel: postInfo.privacy_level };
  const data = asRecord(response.data);
  const publishId = asString(data.publish_id);
  const status = await waitForTiktokInitialStatus(
    accessToken,
    publishId || "",
    "photo",
  );

  if (status.failed) {
    return {
      ok: false,
      publishId,
      error: statusToError(status, "photo"),
      raw: response.raw,
      creatorInfo,
      privacyLevel: postInfo.privacy_level,
      status,
    };
  }

  return { ok: true, publishId, raw: response.raw, creatorInfo, privacyLevel: postInfo.privacy_level, status, shareUrl: status.shareUrl || null };
}
