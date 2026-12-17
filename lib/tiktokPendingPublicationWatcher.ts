import "server-only";

import {
  buildAsyncPublicationAggregate,
  type BoosterAsyncChannelKey,
} from "@/lib/boosterAsyncPublication";
import { isBoosterPublicationChannel } from "@/lib/boosterPublicationPolicy";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getOrganicTiktokAccessToken } from "@/lib/tiktokTokenRefresh";
import { fetchTiktokPublishStatus, getTiktokUserFacingError } from "@/lib/tiktokPublish";
import {
  hasMeaningfulTiktokResultChange,
  shouldUpdateTiktokDelivery,
} from "@/lib/tiktokStatusPersistence";
import { asRecord } from "@/lib/tsSafe";

type JsonRecord = Record<string, unknown>;
type EventRow = {
  id: string | number;
  user_id: string;
  payload: unknown;
  created_at?: string | null;
};
type PendingDeliveryRow = {
  publication_id: string;
  user_id: string;
  status?: string | null;
  error?: string | null;
  created_at?: string | null;
};

const TERMINAL_STATUSES = new Set([
  "PUBLISH_COMPLETE",
  "DONE",
  "SUCCESS",
  "FAILED",
  "PUBLISH_FAILED",
  "ERROR",
  "CANCELLED",
  "CANCELED",
]);
const WATCHER_CONCURRENCY = 4;

function publicationChannels(
  payload: JsonRecord,
  results: JsonRecord,
): BoosterAsyncChannelKey[] {
  const summaryEntries = Array.isArray(asRecord(payload.summary).entries)
    ? (asRecord(payload.summary).entries as unknown[])
    : [];
  const candidates = Array.isArray(payload.attemptedChannels)
    ? payload.attemptedChannels
    : summaryEntries.length > 0
      ? summaryEntries.map((entry) => asRecord(entry).channel)
      : Object.keys(results);
  return Array.from(
    new Set(
      candidates
        .map((value) => String(value || "").trim())
        .filter(isBoosterPublicationChannel),
    ),
  );
}



async function getTiktokAccessToken(userId: string) {
  const { data, error } = await supabaseAdmin
    .from("integrations")
    .select("access_token_enc,refresh_token_enc,meta,expires_at")
    .eq("user_id", userId)
    .eq("provider", "tiktok")
    .eq("source", "tiktok")
    .eq("product", "tiktok")
    .order("updated_at", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(1);

  if (error) throw error;
  const row = asRecord(Array.isArray(data) ? data[0] : null);
  return getOrganicTiktokAccessToken({ supabase: supabaseAdmin, userId, snapshot: row, skewSeconds: 120 });
}

function statusLabel(
  status: string | null | undefined,
  fetchFailed: boolean,
  stalled = false,
) {
  if (fetchFailed) return "Vérification temporairement impossible";
  if (stalled) return "Traitement prolongé";
  const value = String(status || "").toUpperCase();
  if (value === "PUBLISH_COMPLETE" || value === "DONE" || value === "SUCCESS") return "Publié";
  if (value === "FAILED" || value === "PUBLISH_FAILED" || value === "ERROR") return "Échec";
  if (value === "PROCESSING_UPLOAD") return "Upload TikTok en cours";
  if (value === "PROCESSING_DOWNLOAD") return "Téléchargement TikTok en cours";
  return "En traitement";
}

function statusMessage(
  status: Awaited<ReturnType<typeof fetchTiktokPublishStatus>>,
  stalled = false,
) {
  if (status.failed) return getTiktokUserFacingError(status.failReason || status.status || "tiktok_publish_failed");
  if (status.statusFetchFailed) return getTiktokUserFacingError(status.failReason || status.providerErrorCode || "internal_error");
  if (status.complete) return "TikTok confirme que la publication est terminée.";
  if (stalled) {
    return "TikTok conserve la publication en traitement sans progression récente. iNrSend continue le suivi.";
  }
  return "TikTok traite encore la publication. iNrSend poursuit automatiquement le suivi.";
}

function dateMs(value: unknown) {
  const timestamp = Date.parse(String(value || ""));
  return Number.isFinite(timestamp) ? timestamp : null;
}

function isPendingTikTokResult(resultLike: unknown) {
  const result = asRecord(resultLike);
  const publishId = String(result.external_id || asRecord(result.diagnostics).publish_id || "").trim();
  const status = String(result.tiktok_status || asRecord(asRecord(result.diagnostics).status).status || "").toUpperCase();
  return Boolean(
    publishId &&
      result.cancelled !== true &&
      !TERMINAL_STATUSES.has(status) &&
      result.status !== "cancelled",
  );
}

async function persistStatus(
  row: EventRow,
  delivery: PendingDeliveryRow,
  publicationId: string,
  status: Awaited<ReturnType<typeof fetchTiktokPublishStatus>>,
) {
  const payload = asRecord(row.payload);
  const results = asRecord(payload.results);
  const current = asRecord(results.tiktok);
  const diagnostics = asRecord(current.diagnostics);
  const diagnosticStatus = asRecord(diagnostics.status);
  const publishId = String(current.external_id || diagnostics.publish_id || "").trim();
  const nowIso = new Date().toISOString();
  const previousStatus = String(
    current.tiktok_status || diagnosticStatus.status || "",
  ).toUpperCase();
  const previousUploadedBytes = Number(
    current.tiktok_uploaded_bytes ?? diagnosticStatus.uploadedBytes ?? -1,
  );
  const previousDownloadedBytes = Number(
    current.tiktok_downloaded_bytes ?? diagnosticStatus.downloadedBytes ?? -1,
  );
  const nextUploadedBytes =
    status.uploadedBytes ??
    current.tiktok_uploaded_bytes ??
    diagnosticStatus.uploadedBytes ??
    null;
  const nextDownloadedBytes =
    status.downloadedBytes ??
    current.tiktok_downloaded_bytes ??
    diagnosticStatus.downloadedBytes ??
    null;
  const progressChanged =
    Boolean(status.status && String(status.status).toUpperCase() !== previousStatus) ||
    (status.uploadedBytes != null && status.uploadedBytes !== previousUploadedBytes) ||
    (status.downloadedBytes != null && status.downloadedBytes !== previousDownloadedBytes);
  const submittedAt = String(
    current.tiktok_submitted_at ||
      diagnostics.submitted_at ||
      row.created_at ||
      nowIso,
  );
  const previousProgressAt = String(
    current.tiktok_status_progress_at ||
      diagnostics.status_progress_at ||
      submittedAt,
  );
  const progressAt = progressChanged ? nowIso : previousProgressAt;
  const submittedAtMs = dateMs(submittedAt);
  const progressAtMs = dateMs(progressAt);
  const nowMs = Date.now();
  const stalled = Boolean(
    status.pending &&
      !status.statusFetchFailed &&
      submittedAtMs !== null &&
      progressAtMs !== null &&
      nowMs - submittedAtMs >= 15 * 60 * 1000 &&
      nowMs - progressAtMs >= 10 * 60 * 1000,
  );
  const message = statusMessage(status, stalled);
  const nextResult: JsonRecord = {
    ...current,
    ok: status.failed ? false : true,
    status: status.failed ? "failed" : status.complete ? "delivered" : "processing",
    pending: !status.complete && !status.failed,
    processing: !status.complete && !status.failed,
    external_id: publishId,
    share_url: status.shareUrl || current.share_url || null,
    external_url: status.shareUrl || current.external_url || current.profile_url || null,
    tiktok_status: status.status || current.tiktok_status || "PROCESSING",
    tiktok_status_label: statusLabel(
      status.status,
      Boolean(status.statusFetchFailed),
      stalled,
    ),
    tiktok_status_message: message,
    tiktok_status_checked_at: nowIso,
    tiktok_submitted_at: submittedAt,
    tiktok_status_progress_at: progressAt,
    tiktok_status_fetch_failed: Boolean(status.statusFetchFailed),
    tiktok_status_fetch_error: status.statusFetchFailed ? status.failReason || status.providerErrorCode || null : null,
    tiktok_fail_reason: status.failed ? status.failReason || null : null,
    tiktok_provider_error_code: status.providerErrorCode || null,
    tiktok_status_retryable: Boolean(status.retryable),
    tiktok_uploaded_bytes: nextUploadedBytes,
    tiktok_downloaded_bytes: nextDownloadedBytes,
    tiktok_public_post_ids: status.publiclyAvailablePostIds?.length
      ? status.publiclyAvailablePostIds
      : current.tiktok_public_post_ids || [],
    tiktok_stalled: stalled,
    warning: Boolean(status.pending || status.statusFetchFailed),
    warning_message: status.pending || status.statusFetchFailed ? message : null,
    error: status.failed ? message : null,
    diagnostics: {
      ...diagnostics,
      publish_id: publishId,
      status,
      share_url: status.shareUrl || diagnostics.share_url || null,
      submitted_at: submittedAt,
      status_progress_at: progressAt,
      status_checked_at: nowIso,
      stalled,
    },
  };
  const terminal = status.complete || status.failed;
  const shouldPersistEvent = hasMeaningfulTiktokResultChange(
    current,
    nextResult,
  );
  if (shouldPersistEvent) {
    const nextResults = { ...results, tiktok: nextResult };
    const selectedChannels = publicationChannels(payload, nextResults);
    const aggregate = buildAsyncPublicationAggregate(
      nextResults,
      selectedChannels,
    );
    const nextPayload = {
      ...payload,
      attemptedChannels: selectedChannels,
      channels: aggregate.summary.successChannels,
      results: nextResults,
      summary: aggregate.summary,
      status: aggregate.status,
      outcome: aggregate.outcome,
      updatedAt: nowIso,
      ...(terminal
        ? { completedAt: nowIso, externalCompletedAt: nowIso }
        : {}),
    };

    // A user may have refreshed, cancelled or retried while TikTok responded.
    // Never replace a newer receipt or another channel's completed balance.
    const { data: saved, error: eventError } = await supabaseAdmin.rpc("inrsend_compare_and_swap_event_payload", {
      p_user_id: row.user_id,
      p_event_id: row.id,
      p_publication_id: publicationId,
      p_expected_payload: payload,
      p_next_payload: nextPayload,
    });
    if (eventError) throw eventError;
    if (saved !== true) return { shouldPersistEvent: false, shouldPersistDelivery: false };
  }

  const nextDeliveryStatus = status.failed
    ? "failed"
    : status.complete
      ? "delivered"
      : "processing";
  const nextDeliveryError = status.failed ? message : null;
  const shouldPersistDelivery = shouldUpdateTiktokDelivery(
    delivery,
    nextDeliveryStatus,
    nextDeliveryError,
  );
  if (shouldPersistDelivery) {
    const { error: deliveryError } = await supabaseAdmin
      .from("publication_deliveries")
      .update({
        status: nextDeliveryStatus,
        error: nextDeliveryError,
      })
      .eq("user_id", row.user_id)
      .eq("publication_id", publicationId)
      .eq("channel", "tiktok")
      .eq("status", "processing");
    if (deliveryError) throw deliveryError;
  }

  return { shouldPersistEvent, shouldPersistDelivery };
}

export async function processPendingTiktokPublications({ limit = 75 }: { limit?: number } = {}) {
  const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const normalizedLimit = Math.max(1, Math.min(100, Math.round(limit || 75)));
  // `publication_deliveries` is the small, indexed source of pending work.
  // Loading 500 seven-day JSON app_events every minute was one of the main
  // avoidable Supabase CPU consumers.
  const { data: deliveryData, error: deliveryError } = await supabaseAdmin
    .from("publication_deliveries")
    .select("publication_id,user_id,status,error,created_at")
    .eq("channel", "tiktok")
    .eq("status", "processing")
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(normalizedLimit);
  if (deliveryError) throw deliveryError;

  const deliveries = (deliveryData || []) as PendingDeliveryRow[];
  const deliveryByKey = new Map(
    deliveries.map((row) => [
      `${String(row.user_id)}:${String(row.publication_id)}`,
      row,
    ]),
  );
  const deliveryKeys = new Set(
    deliveries.map(
      (row) => `${String(row.user_id)}:${String(row.publication_id)}`,
    ),
  );
  const publicationIds = Array.from(
    new Set(
      deliveries.map((row) => String(row.publication_id || "").trim()),
    ),
  ).filter(Boolean);
  const { data: eventData, error: eventError } = publicationIds.length
    ? await supabaseAdmin
        .from("app_events")
        .select("id,user_id,payload,created_at")
        .eq("module", "booster")
        .eq("type", "publish")
        .in("id", publicationIds)
    : { data: [], error: null };
  if (eventError) throw eventError;

  const candidates = ((eventData || []) as EventRow[])
    .map((row) => {
      const payload = asRecord(row.payload);
      const publicationId = String(payload.publication_id || "").trim();
      const result = asRecord(asRecord(payload.results).tiktok);
      return {
        row,
        publicationId,
        result,
        delivery: deliveryByKey.get(`${row.user_id}:${publicationId}`) || null,
      };
    })
    .filter(
      (entry) =>
        entry.publicationId &&
        entry.delivery &&
        deliveryKeys.has(`${entry.row.user_id}:${entry.publicationId}`) &&
        isPendingTikTokResult(entry.result),
    )
    .slice(0, normalizedLimit);

  const tokenCache = new Map<string, Promise<string>>();
  const getToken = (userId: string) => {
    const existing = tokenCache.get(userId);
    if (existing) return existing;
    const promise = getTiktokAccessToken(userId);
    tokenCache.set(userId, promise);
    return promise;
  };

  let completed = 0;
  let failed = 0;
  let pending = 0;
  let errors = 0;

  let cursor = 0;
  const processNext = async (): Promise<void> => {
    while (cursor < candidates.length) {
      const candidate = candidates[cursor];
      cursor += 1;
      try {
        const token = await getToken(candidate.row.user_id);
        if (!token) {
          errors += 1;
          continue;
        }
        const publishId = String(
          candidate.result.external_id ||
            asRecord(candidate.result.diagnostics).publish_id ||
            "",
        ).trim();
        const status = await fetchTiktokPublishStatus(token, publishId);
        await persistStatus(
          candidate.row,
          candidate.delivery!,
          candidate.publicationId,
          status,
        );
        if (status.complete) completed += 1;
        else if (status.failed) failed += 1;
        else pending += 1;
      } catch (watchError) {
        errors += 1;
        console.warn("[tiktok-publication-watcher] status refresh failed", {
          publicationId: candidate.publicationId,
          message:
            watchError instanceof Error
              ? watchError.message
              : String(watchError || ""),
        });
      }
    }
  };
  await Promise.all(
    Array.from(
      { length: Math.min(WATCHER_CONCURRENCY, candidates.length) },
      () => processNext(),
    ),
  );

  return {
    scanned: candidates.length,
    completed,
    failed,
    pending,
    errors,
  };
}
