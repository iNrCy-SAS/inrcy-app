import "server-only";

import { randomUUID } from "node:crypto";
import {
  acquireExecutionIdempotencyLock,
  completeExecutionIdempotencyLock,
  completeExecutionIdempotencyLockOrThrow,
  failExecutionIdempotencyLock,
} from "@/lib/executionIdempotency";
import { syncPublicationWorkspaceContext } from "@/lib/mediaWorkspaceConsumption";
import {
  BOOSTER_PUBLICATION_CHANNEL_LABELS as CHANNEL_LABELS,
  isBoosterPublicationChannel,
  isBoosterPublishFailureRetryable,
  type BoosterPublicationChannelKey,
} from "@/lib/boosterPublicationPolicy";
import { classifyBoosterPublicationResult } from "@/lib/boosterPublicationOutcome";
import { resolveMediaPreparationDisplayState } from "@/lib/mediaPreparationDisplay";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getPublicationTargetPredecessor } from "@/lib/boosterPublicationSequence";
import { classifyMetaPublicationRestriction, normalizeMetaPublicationRestrictionResult } from "@/lib/metaGraphErrorClassification";
import type {
  BoosterPublicationTarget,
  MetaPublicationPlacement,
} from "@/lib/metaPublicationTargets";

export const BOOSTER_ASYNC_JOB_EVENT_TYPE = "publish_async_job";
export const BOOSTER_ASYNC_CHANNEL_EVENT_TYPE = "publish_async_channel";
export const BOOSTER_ASYNC_CHANNEL_SCOPE = "booster_publish_channel";
export const BOOSTER_ASYNC_CHANNEL_LOCK_TTL_MS = 5 * 60 * 1000;
export const BOOSTER_ASYNC_PREPARATION_SCOPE = "booster_publish_preparation";
// A preparation worker can legitimately use most of publish-now's 180-second
// runtime. Recovery must therefore wait until that invocation cannot still be
// producing media derivatives, otherwise two FFmpeg workers could overlap.
export const BOOSTER_ASYNC_PREPARATION_LOCK_TTL_MS = 4 * 60 * 1000;
// Media normalization has its own bounded retry/terminal states. Keep enough
// publication-preparation recoveries for a long video job to finish in the
// background instead of turning a merely processing media into a global
// publication failure after two or three cron observations.
export const BOOSTER_ASYNC_PREPARATION_MAX_ATTEMPTS = 10;

export type BoosterAsyncChannelKey = BoosterPublicationChannelKey;

type JsonRecord = Record<string, unknown>;
type AppEventPayloadRow = { id: string; payload: unknown };
type AppEventParentRow = {
  id: string;
  module?: string | null;
  type?: string | null;
  payload: unknown;
  created_at?: string | null;
};

type AsyncChannelState = {
  channel: BoosterAsyncChannelKey;
  targetKey: string;
  placement: MetaPublicationPlacement | null;
  eventId: string;
  status: string;
  result: JsonRecord;
};

type AsyncJobDescriptor = {
  selected: BoosterAsyncChannelKey[];
  targets: BoosterPublicationTarget[];
  channelEventIds: JsonRecord;
  ids: string[];
  valid: boolean;
};

const TERMINAL_CHANNEL_STATUSES = new Set(["completed", "failed"]);

/** The database remains authoritative across cron, retries and continuations. */
export async function isAsyncPublicationTargetReady(params: {
  userId: string;
  publicationId: string;
  eventId: string;
}) {
  const { data: current, error } = await supabaseAdmin.from("app_events")
    .select("id,payload").eq("id", params.eventId).eq("user_id", params.userId)
    .eq("type", BOOSTER_ASYNC_CHANNEL_EVENT_TYPE).maybeSingle();
  if (error) throw new Error(`target_dependency_read_failed:${error.message}`);
  if (!current) return false;
  const payload = asRecord(current.payload);
  if (cleanString(payload.publication_id) !== params.publicationId) return false;
  if (TERMINAL_CHANNEL_STATUSES.has(cleanString(payload.status))) return true;
  if (payload.placement !== "story") return true;
  let predecessorId = cleanString(payload.dependsOnEventId);
  if (!predecessorId) {
    // Jobs queued before this change still obey the same ordering.
    const parent = await supabaseAdmin.from("app_events").select("payload")
      .eq("id", params.publicationId).eq("user_id", params.userId).maybeSingle();
    if (parent.error) throw new Error(`target_parent_read_failed:${parent.error.message}`);
    const parentPayload = asRecord(parent.data?.payload);
    const targets = Array.isArray(parentPayload.publicationTargets)
      ? parentPayload.publicationTargets.map(asRecord).map(target => ({ key: cleanString(target.key), channel: cleanString(target.channel), placement: target.placement }))
      : [];
    predecessorId = getPublicationTargetPredecessor({ key: cleanString(payload.targetKey), channel: cleanString(payload.channel), placement: payload.placement }, targets, asRecord(parentPayload.channelEventIds)) || "";
  }
  if (!predecessorId) return Number(payload.targetCount || 1) <= 1;
  if (predecessorId === params.eventId) return false;
  const predecessor = await supabaseAdmin.from("app_events").select("payload")
    .eq("id", predecessorId).eq("user_id", params.userId)
    .eq("type", BOOSTER_ASYNC_CHANNEL_EVENT_TYPE).maybeSingle();
  if (predecessor.error) throw new Error(`target_predecessor_read_failed:${predecessor.error.message}`);
  if (!predecessor.data) {
    const parent = await supabaseAdmin.from("app_events").select("payload")
      .eq("id", params.publicationId).eq("user_id", params.userId).maybeSingle();
    if (parent.error) throw new Error(`target_parent_read_failed:${parent.error.message}`);
    const parentPayload = asRecord(parent.data?.payload);
    const targets = Array.isArray(parentPayload.publicationTargets)
      ? parentPayload.publicationTargets.map(asRecord).map(target => ({ key: cleanString(target.key), channel: cleanString(target.channel), placement: target.placement })) : [];
    // The parent already treats a missing declared child as a terminal failure.
    // It must not strand an independent additional Story in an endless queue.
    return getPublicationTargetPredecessor({ key: cleanString(payload.targetKey), channel: cleanString(payload.channel), placement: payload.placement }, targets, asRecord(parentPayload.channelEventIds)) === predecessorId;
  }
  const previous = asRecord(predecessor.data?.payload);
  return previous.publication_id === params.publicationId && previous.channel === payload.channel &&
    TERMINAL_CHANNEL_STATUSES.has(cleanString(previous.status));
}
const FINALIZATION_CLAIM_ID_KEY = "_asyncFinalizationClaimId";
const FINALIZATION_CLAIMED_AT_KEY = "_asyncFinalizationClaimedAt";
const FINALIZATION_CLAIM_ID_PATH = `payload->>${FINALIZATION_CLAIM_ID_KEY}`;
const FINALIZATION_CLAIM_STALE_MS = 15_000;

function asRecord(value: unknown): JsonRecord {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonRecord)
    : {};
}

function cleanString(value: unknown) {
  return String(value || "").trim();
}

function getRequestedWorkspaceMediaTypes(
  parentPayload: JsonRecord,
  selectedChannels: readonly BoosterAsyncChannelKey[],
) {
  const preparationRequest = asRecord(parentPayload.preparationRequest);
  const modes = asRecord(
    preparationRequest.mediaModeByChannel || parentPayload.mediaModeByChannel,
  );
  const requested = new Set<"image" | "video">();
  for (const channel of selectedChannels) {
    const mode = cleanString(modes[channel]);
    if (mode === "video") requested.add("video");
    if (mode === "images") requested.add("image");
  }
  if (!requested.size) {
    const fallbackMediaType = cleanString(
      preparationRequest.mediaType || parentPayload.mediaType,
    );
    if (fallbackMediaType === "video") requested.add("video");
    if (fallbackMediaType === "images" || fallbackMediaType === "image") {
      requested.add("image");
    }
  }
  return Array.from(requested);
}

function asChannel(value: unknown): BoosterAsyncChannelKey | null {
  const channel = cleanString(value);
  return isBoosterPublicationChannel(channel) ? channel : null;
}

export function buildAsyncPublicationSummary(
  results: Record<string, unknown>,
  selected: BoosterAsyncChannelKey[],
) {
  const entries = selected.flatMap((channel) => {
    const channelResult = asRecord(results[channel]);
    const meta = channel === "facebook" || channel === "instagram";
    const placements = meta ? Object.entries(asRecord(channelResult.placements)) : [];
    const targets: Array<[string | null, JsonRecord]> = placements.length
      ? placements.map(([placement, result]) => [placement, asRecord(result)])
      : [[meta ? String(channelResult.placement || "classic") : null, channelResult]];
    return targets.map(([placement, rawValue]) => {
      const value = normalizeMetaPublicationRestrictionResult(rawValue, channel);
      const outcome = classifyBoosterPublicationResult(value.status === "processing" ? { ...value, pending: true } : value);
      const ok = outcome.ok;
      const code = cleanString(value.code) || null;
      const retryable = isBoosterPublishFailureRetryable({
        ok,
        code,
        retryable: value.retryable,
    });
    return {
      channel,
      targetKey: placement ? `${channel}:${placement}` : channel,
      placement,
      ...(channel === "threads" ? { threads_publication_mode: value.threads_publication_mode || "classic" } : {}),
      label: CHANNEL_LABELS[channel],
      ok,
      status: outcome.status,
      code,
      retryable,
      error: !ok ? cleanString(value.error) || "erreur" : null,
      warning: outcome.warningCode,
      warning_kind: outcome.warningKind,
      warning_message: outcome.warningMessage,
      ...(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value.story_sequence_resume_ref || "")) ? { story_sequence_resume_ref: value.story_sequence_resume_ref, published_image_count: value.published_image_count, expected_image_count: value.expected_image_count } : {}),
    };
    });
  });

  const successes = entries.filter((entry) => entry.ok && entry.status !== "processing");
  const failures = entries.filter((entry) => !entry.ok);
  const warnings = entries.filter(
    (entry) => entry.status === "published_with_warning",
  );
  const pending = entries.filter((entry) => entry.status === "processing");
  return {
    total: entries.length,
    successCount: successes.length,
    failureCount: failures.length,
    warningCount: warnings.length,
    mediaWarningCount: warnings.filter(
      (entry) => entry.warning_kind === "media_degraded",
    ).length,
    pendingCount: pending.length,
    allSucceeded: failures.length === 0 && pending.length === 0,
    allFailed: failures.length > 0 && successes.length === 0 && pending.length === 0,
    entries,
    successChannels: Array.from(new Set(successes.map((entry) => entry.channel))),
    failedChannels: Array.from(new Set(failures.map((entry) => entry.channel))),
  };
}

export function buildAsyncPublicationAggregate(
  results: Record<string, unknown>,
  selected: BoosterAsyncChannelKey[],
) {
  const summary = buildAsyncPublicationSummary(results, selected);
  const status = summary.allFailed
    ? "failed"
    : summary.failureCount > 0
      ? "partial"
      : "completed";
  const outcome = summary.allFailed
    ? "failed"
    : summary.failureCount > 0
      ? "partial"
      : summary.pendingCount > 0
        ? "external_processing"
        : summary.warningCount > 0
          ? "completed_with_warnings"
          : "completed";

  return { summary, status, outcome };
}

async function patchAsyncEvent(params: {
  userId: string;
  eventId: string;
  eventType: string;
  patch: JsonRecord;
  signal?: AbortSignal;
}) {
  params.signal?.throwIfAborted();
  const atomicPatch = {
    ...params.patch,
    updatedAt: new Date().toISOString(),
  };
  const atomicQuery = supabaseAdmin.rpc(
    "inrcy_patch_app_event_payload",
    {
      p_event_id: params.eventId,
      p_user_id: params.userId,
      p_event_type: params.eventType,
      p_patch: atomicPatch,
    },
  );
  const { data: atomicData, error: atomicError } = await (
    params.signal ? atomicQuery.abortSignal(params.signal) : atomicQuery
  );
  params.signal?.throwIfAborted();
  if (!atomicError) return atomicData ? asRecord(atomicData) : null;

  // Compatibilité de déploiement : le code peut précéder la migration de
  // quelques secondes. Toute autre erreur reste visible et n'est pas masquée
  // par un coûteux fallback non atomique.
  if (!["42883", "PGRST202"].includes(String(atomicError.code || ""))) {
    throw atomicError;
  }

  const readQuery = supabaseAdmin
    .from("app_events")
    .select("id,payload")
    .eq("id", params.eventId)
    .eq("user_id", params.userId)
    .eq("type", params.eventType);
  const { data, error } = await (params.signal ? readQuery.abortSignal(params.signal) : readQuery).maybeSingle();
  params.signal?.throwIfAborted();

  if (error) throw error;
  if (!data) return null;

  const nextPayload = {
    ...asRecord(data.payload),
    ...atomicPatch,
  };
  const updateQuery = supabaseAdmin
    .from("app_events")
    .update({ payload: nextPayload })
    .eq("id", params.eventId)
    .eq("user_id", params.userId)
    .eq("type", params.eventType);
  const { error: updateError } = await (
    params.signal ? updateQuery.abortSignal(params.signal) : updateQuery
  );
  params.signal?.throwIfAborted();
  if (updateError) throw updateError;
  return nextPayload;
}

export async function updateAsyncChannelEvent(params: {
  userId: string;
  eventId: string;
  patch: JsonRecord;
  signal?: AbortSignal;
}) {
  return patchAsyncEvent({
    ...params,
    eventType: BOOSTER_ASYNC_CHANNEL_EVENT_TYPE,
  });
}

export async function updateAsyncPublicationJobEvent(params: {
  userId: string;
  publicationId: string;
  patch: JsonRecord;
}) {
  return patchAsyncEvent({
    userId: params.userId,
    eventId: params.publicationId,
    eventType: BOOSTER_ASYNC_JOB_EVENT_TYPE,
    patch: params.patch,
  });
}

export async function materializePreparingAsyncChannelEvent(params: {
  userId: string;
  eventId: string;
  payload: JsonRecord;
}) {
  const nextPayload = {
    ...params.payload,
    updatedAt: new Date().toISOString(),
  };
  const { data: updatedRows, error: updateError } = await supabaseAdmin
    .from("app_events")
    .update({ payload: nextPayload })
    .eq("id", params.eventId)
    .eq("user_id", params.userId)
    .eq("type", BOOSTER_ASYNC_CHANNEL_EVENT_TYPE)
    .eq("payload->>status", "preparing")
    .select("id,payload");
  if (updateError) throw updateError;
  const updated = updatedRows?.[0] ?? null;
  if (updated) return asRecord(updated.payload);

  // A recovered preparation must never put an already queued/processing or
  // terminal channel back in the queue. Return its current durable state.
  const { data: current, error: currentError } = await supabaseAdmin
    .from("app_events")
    .select("id,payload")
    .eq("id", params.eventId)
    .eq("user_id", params.userId)
    .eq("type", BOOSTER_ASYNC_CHANNEL_EVENT_TYPE)
    .maybeSingle();
  if (currentError) throw currentError;
  if (!current) throw new Error("async_channel_placeholder_missing");
  return asRecord(current.payload);
}

export async function acquireAsyncPublicationPreparationLease(params: {
  userId: string;
  publicationId: string;
}) {
  return acquireExecutionIdempotencyLock({
    supabase: supabaseAdmin,
    userId: params.userId,
    scope: BOOSTER_ASYNC_PREPARATION_SCOPE,
    idempotencyKey: params.publicationId,
    ttlMs: BOOSTER_ASYNC_PREPARATION_LOCK_TTL_MS,
    metadata: {
      publicationId: params.publicationId,
      asyncPreparation: true,
    },
  });
}

export async function completeAsyncPublicationPreparationLease(params: {
  lockId?: string | null;
  publicationId: string;
}) {
  await completeExecutionIdempotencyLock({
    supabase: supabaseAdmin,
    lockId: params.lockId,
    result: {
      ok: true,
      publication_id: params.publicationId,
      preparationCompleted: true,
    },
    metadata: {
      publicationId: params.publicationId,
      asyncPreparation: true,
    },
  });
}

export async function failAsyncPublicationPreparationLease(params: {
  lockId?: string | null;
  publicationId: string;
  error: string;
}) {
  await failExecutionIdempotencyLock({
    supabase: supabaseAdmin,
    lockId: params.lockId,
    error: params.error,
    result: {
      publicationId: params.publicationId,
      preparationCompleted: false,
    },
    metadata: {
      publicationId: params.publicationId,
      asyncPreparation: true,
      stage: "media_preparation",
    },
  });
}

export async function failPreparingAsyncPublicationChannels(params: {
  userId: string;
  channelEventIds: string[];
  error: string;
}) {
  if (!params.channelEventIds.length) return [] as BoosterAsyncChannelKey[];
  const { data, error } = await supabaseAdmin
    .from("app_events")
    .select("id,payload")
    .eq("user_id", params.userId)
    .eq("type", BOOSTER_ASYNC_CHANNEL_EVENT_TYPE)
    .in("id", params.channelEventIds)
    .eq("payload->>status", "preparing");
  if (error) throw error;

  const rows = (data || []) as AppEventPayloadRow[];
  const failedChannels = rows
    .map((row) => ({
      row,
      channel: asChannel(asRecord(row.payload).channel),
    }))
    .filter(
      (
        entry,
      ): entry is { row: AppEventPayloadRow; channel: BoosterAsyncChannelKey } =>
        Boolean(entry.channel),
    );
  await Promise.all(
    failedChannels.map(({ row, channel }) =>
      updateAsyncChannelEvent({
        userId: params.userId,
        eventId: row.id,
        patch: {
          status: "failed",
          result: {
            ok: false,
            code: "async_preparation_exhausted",
            retryable: true,
            error: params.error,
          },
          channel,
          completedAt: new Date().toISOString(),
        },
      }),
    ),
  );
  return failedChannels.map((entry) => entry.channel);
}

function readAsyncJobDescriptor(payload: JsonRecord): AsyncJobDescriptor {
  const selected = (Array.isArray(payload.channels) ? payload.channels : [])
    .map(asChannel)
    .filter((value): value is BoosterAsyncChannelKey => Boolean(value));
  const channelEventIds = asRecord(payload.channelEventIds);
  const selectedSet = new Set(selected);
  const persistedTargets = Array.isArray(payload.publicationTargets)
    ? payload.publicationTargets.flatMap((value) => {
        const raw = asRecord(value);
        const channel = asChannel(raw.channel);
        const key = cleanString(raw.key);
        if (!channel || !selectedSet.has(channel) || !key) return [];
        const rawPlacement = cleanString(raw.placement);
        const placement: MetaPublicationPlacement | null = [
          "classic",
          "reel",
          "story",
        ].includes(rawPlacement)
          ? (rawPlacement as MetaPublicationPlacement)
          : null;
        return [{ key, channel, placement }];
      })
    : [];
  const targets: BoosterPublicationTarget[] = persistedTargets.length
    ? persistedTargets
    : selected.map((channel) => ({
        key: channel,
        channel,
        placement: null,
      }));
  const ids = targets
    .map((target) => cleanString(channelEventIds[target.key]))
    .filter(Boolean);
  const targetKeys = targets.map((target) => target.key);
  const targetedChannels = new Set(targets.map((target) => target.channel));
  return {
    selected,
    targets,
    channelEventIds,
    ids,
    valid:
      selected.length > 0 &&
      ids.length === targets.length &&
      new Set(ids).size === ids.length &&
      new Set(targetKeys).size === targetKeys.length &&
      selected.every((channel) => targetedChannels.has(channel)),
  };
}

function isFinalizationClaimFresh(payload: JsonRecord) {
  const claimId = cleanString(payload[FINALIZATION_CLAIM_ID_KEY]);
  const claimedAt = Date.parse(cleanString(payload[FINALIZATION_CLAIMED_AT_KEY]));
  if (!claimId || !Number.isFinite(claimedAt)) return false;
  const ageMs = Date.now() - claimedAt;
  return ageMs >= -5_000 && ageMs < FINALIZATION_CLAIM_STALE_MS;
}

function withoutFinalizationClaim(payload: JsonRecord) {
  const cleanPayload = { ...payload };
  delete cleanPayload[FINALIZATION_CLAIM_ID_KEY];
  delete cleanPayload[FINALIZATION_CLAIMED_AT_KEY];
  return cleanPayload;
}

async function loadAsyncPublicationParent(params: {
  userId: string;
  publicationId: string;
}) {
  const { data, error } = await supabaseAdmin
    .from("app_events")
    .select("id,module,type,payload,created_at")
    .eq("id", params.publicationId)
    .eq("user_id", params.userId)
    .maybeSingle();
  if (error) throw error;
  return (data || null) as AppEventParentRow | null;
}

export async function isAsyncPublicationMarkedSubscriptionInactive(params: {
  userId: string;
  publicationId: string;
}) {
  const { data, error } = await supabaseAdmin
    .from("app_events")
    .select("id")
    .eq("id", params.publicationId)
    .eq("user_id", params.userId)
    .not("payload->>subscriptionInactiveAt", "is", null)
    .maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

export async function isAsyncPublicationMarkedInrAgentAuthorizationRevoked(params: {
  userId: string;
  publicationId: string;
}) {
  const { data, error } = await supabaseAdmin.from("app_events").select("id")
    .eq("id", params.publicationId).eq("user_id", params.userId)
    .not("payload->>inrAgentAuthorizationRevokedAt", "is", null).maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

async function loadAsyncChannelStates(params: {
  userId: string;
  descriptor: AsyncJobDescriptor;
}) {
  const { data, error } = params.descriptor.ids.length
    ? await supabaseAdmin
        .from("app_events")
        .select("id,payload")
        .eq("user_id", params.userId)
        .eq("type", BOOSTER_ASYNC_CHANNEL_EVENT_TYPE)
        .in("id", params.descriptor.ids)
    : { data: [], error: null };
  if (error) throw error;

  const eventById = new Map<string, JsonRecord>(
    ((data || []) as AppEventPayloadRow[]).map((row) => [
      String(row.id),
      asRecord(row.payload),
    ]),
  );
  return params.descriptor.targets.map<AsyncChannelState>((target) => {
    const eventId = cleanString(
      params.descriptor.channelEventIds[target.key],
    );
    const payload = eventById.get(eventId);
    if (!payload) {
      // The parent descriptor is authoritative. A missing technical child is
      // one isolated terminal failure, never an eternal synthetic queue item.
      return {
        channel: target.channel,
        targetKey: target.key,
        placement: target.placement,
        eventId,
        status: "failed",
        result: {
          ok: false,
          code: "async_channel_event_missing",
          retryable: true,
          error: "Le suivi technique de ce canal est introuvable.",
        },
      };
    }
    return {
      channel: target.channel,
      targetKey: target.key,
      placement: target.placement,
      eventId,
      status: cleanString(payload.status) || "queued",
      result: { ...normalizeMetaPublicationRestrictionResult(payload.result, target.channel), ...(target.channel === "threads" ? {
        threads_publication_mode: asRecord(payload.result).threads_publication_mode || payload.threadsPublicationMode ||
          asRecord(asRecord(payload.dispatchRequest).threadsPublicationSettings).mode || "classic",
      } : {}) },
    };
  });
}

async function hasPendingAsyncChannelEvent(params: {
  userId: string;
  ids: string[];
}) {
  if (!params.ids.length) return true;
  // Every channel calls the finalizer. Reading at most one pending row avoids
  // N complete N-row scans; only the claimed winner loads every result.
  const { data, error } = await supabaseAdmin
    .from("app_events")
    .select("id")
    .eq("user_id", params.userId)
    .eq("type", BOOSTER_ASYNC_CHANNEL_EVENT_TYPE)
    .in("id", params.ids)
    .not("payload->>status", "in", '("completed","failed")')
    .limit(1);
  if (error) throw error;
  return Array.isArray(data) && data.length > 0;
}

async function claimAsyncPublicationFinalization(params: {
  userId: string;
  publicationId: string;
  parentPayload: JsonRecord;
}) {
  if (isFinalizationClaimFresh(params.parentPayload)) return null;

  const previousClaimId = cleanString(
    params.parentPayload[FINALIZATION_CLAIM_ID_KEY],
  );
  const claimId = randomUUID();
  const claimedPayload = {
    ...withoutFinalizationClaim(params.parentPayload),
    [FINALIZATION_CLAIM_ID_KEY]: claimId,
    [FINALIZATION_CLAIMED_AT_KEY]: new Date().toISOString(),
  };
  let claimQuery = supabaseAdmin
    .from("app_events")
    .update({ payload: claimedPayload })
    .eq("id", params.publicationId)
    .eq("user_id", params.userId)
    .eq("type", BOOSTER_ASYNC_JOB_EVENT_TYPE);
  claimQuery = previousClaimId
    ? claimQuery.eq(FINALIZATION_CLAIM_ID_PATH, previousClaimId)
    : claimQuery.is(FINALIZATION_CLAIM_ID_PATH, null);
  const { data, error } = await claimQuery.select("id");
  if (error) throw error;
  if (!Array.isArray(data) || data.length === 0) return null;
  return { claimId };
}

async function releaseAsyncPublicationFinalizationClaim(params: {
  userId: string;
  publicationId: string;
  parentPayload: JsonRecord;
  claimId: string;
}) {
  const { error } = await supabaseAdmin
    .from("app_events")
    .update({ payload: withoutFinalizationClaim(params.parentPayload) })
    .eq("id", params.publicationId)
    .eq("user_id", params.userId)
    .eq("type", BOOSTER_ASYNC_JOB_EVENT_TYPE)
    .eq(FINALIZATION_CLAIM_ID_PATH, params.claimId);
  if (error) {
    console.warn("[booster-async] finalization claim release failed", {
      publicationId: params.publicationId,
      message: error.message,
    });
  }
}

function getTargetResultLabel(state: AsyncChannelState) {
  if (state.placement === "story") return "Story";
  if (state.placement === "reel") return "Reel";
  if (state.placement === "classic") return "Classique";
  return CHANNEL_LABELS[state.channel];
}

function aggregateChannelTargetResults(
  channel: BoosterAsyncChannelKey,
  states: AsyncChannelState[],
) {
  if (states.length === 1 && states[0]?.targetKey === channel && channel !== "facebook" && channel !== "instagram") {
    return Object.keys(states[0].result).length
      ? states[0].result
      : {
          ok: states[0].status === "completed",
          error:
            states[0].status === "failed"
              ? "La publication n'a pas pu être finalisée sur ce canal."
              : null,
        };
  }

  const placementResults = Object.fromEntries(
    states.map((state) => [
      state.placement || state.targetKey,
      Object.keys(state.result).length
        ? state.result
        : {
            ok: state.status === "completed",
            error:
              state.status === "failed"
                ? "Ce format n'a pas pu être publié."
                : null,
          },
    ]),
  );
  const successes = states.filter(
    (state) => state.status === "completed" && state.result.ok !== false,
  );
  const failures = states.filter(
    (state) => state.status === "failed" || state.result.ok === false,
  );
  const failedStory = failures.find(state => state.placement === "story" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(state.result.story_sequence_resume_ref || "")));
  if (failedStory) {
    const story = failedStory.result;
    const alreadyPublished = states.flatMap(state => state === failedStory ? Array.isArray(story.story_ids) ? story.story_ids.map(cleanString).filter(Boolean) : [] : state.status === "completed" && state.result.ok !== false ? [cleanString(state.result.external_id)].filter(Boolean) : []);
    return { ok: false, code: "meta_story_sequence_incomplete", retryable: story.retryable === true, error: [successes.length ? `${CHANNEL_LABELS[channel]} a déjà publié : ${successes.map(getTargetResultLabel).join(", ")}.` : "", cleanString(story.error) || "La séquence de Stories n’est pas entièrement publiée."].filter(Boolean).join(" "), placements: placementResults, failed_placements: failures.map(state => state.placement || state.targetKey), external_ids: alreadyPublished, story_sequence_resume_ref: story.story_sequence_resume_ref, published_image_count: story.published_image_count, expected_image_count: story.expected_image_count, story_ids: story.story_ids, requestMayHaveSucceeded: story.requestMayHaveSucceeded === true };
  }
  const externalIds = successes
    .map((state) => cleanString(state.result.external_id))
    .filter(Boolean);
  const successfulWarnings = successes
    .map((state) => {
      const outcome = classifyBoosterPublicationResult(state.result);
      return outcome.status === "published_with_warning"
        ? {
            code: outcome.warningCode,
            kind: outcome.warningKind,
            message: outcome.warningMessage,
          }
        : null;
    })
    .filter(
      (warning): warning is {
        code: string | null;
        kind: "media_degraded" | "degraded";
        message: string | null;
      } => Boolean(warning),
    );
  const successfulWarningMessages = Array.from(
    new Set(
      successfulWarnings
        .map((warning) => cleanString(warning.message))
        .filter(Boolean),
    ),
  );

  if (successes.length === states.length) {
    const firstWarning = successfulWarnings[0] || null;
    const completedStory = successes.find(state => state.placement === "story" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(state.result.story_sequence_resume_ref || "")))?.result;
    return {
      ok: true,
      external_id: externalIds[0] || null,
      external_ids: externalIds,
      placements: placementResults,
      ...(completedStory ? { story_sequence_resume_ref: completedStory.story_sequence_resume_ref, published_image_count: completedStory.published_image_count, expected_image_count: completedStory.expected_image_count, story_ids: completedStory.story_ids } : {}),
      ...(firstWarning
        ? {
            warning: firstWarning.code || true,
            warning_kind: firstWarning.kind,
            warning_message:
              successfulWarningMessages.join(" · ") || firstWarning.message,
          }
        : {}),
    };
  }

  const failedLabels = failures.map(getTargetResultLabel).join(", ");
  if (successes.length > 0) {
    return {
      ok: true,
      external_id: externalIds[0] || null,
      external_ids: externalIds,
      placements: placementResults,
      warning: "meta_placement_partial_failure",
      warning_message: [
        `${CHANNEL_LABELS[channel]} a publié une partie des formats. À vérifier : ${failedLabels}.`,
        ...successfulWarningMessages,
      ]
        .filter(Boolean)
        .join(" "),
      failed_placements: failures.map(
        (state) => state.placement || state.targetKey,
      ),
    };
  }

  return {
    ok: false,
    code: "meta_placements_failed",
    retryable: false,
    placements: placementResults,
    error:
      failures
        .map((state) => cleanString(state.result.error))
        .filter(Boolean)
        .join(" · ") ||
      `Aucun format ${CHANNEL_LABELS[channel]} n'a pu être publié.`,
  };
}

function pendingChannels(channelStates: AsyncChannelState[]) {
  return Array.from(
    new Set(
      channelStates
        .filter((state) => !TERMINAL_CHANNEL_STATUSES.has(state.status))
        .map((state) => state.channel),
    ),
  );
}

function buildCompletedPublicationStatus(
  publicationId: string,
  payload: JsonRecord,
) {
  // Old receipts retained provider diagnostics but lost their non-retryable
  // classification in the summary. Repair the response without changing history.
  const results = { ...asRecord(payload.results) };
  for (const channel of ["facebook", "instagram"]) {
    if (results[channel]) results[channel] = normalizeMetaPublicationRestrictionResult(results[channel], channel);
  }
  const previousSummary = asRecord(payload.summary);
  const entries = Array.isArray(previousSummary.entries) ? previousSummary.entries.map((value) => {
    const entry = asRecord(value);
    const channel = cleanString(entry.channel);
    if (entry.ok === true || (channel !== "facebook" && channel !== "instagram")) return value;
    const result = asRecord(results[channel]);
    const placements = asRecord(result.placements);
    const placement = cleanString(entry.placement) || cleanString(entry.targetKey).split(":")[1] ||
      (Object.keys(placements).length === 1 ? Object.keys(placements)[0] : "");
    const target = placement && Object.keys(placements).length ? placements[placement] : result;
    const restriction = classifyMetaPublicationRestriction(target, channel);
    return restriction ? { ...entry, code: restriction.code, retryable: false } : value;
  }) : null;
  return {
    ok: String(payload.status || "") !== "failed",
    done: true,
    queued: false,
    publication_id: publicationId,
    ...payload,
    ...(payload.results ? { results } : {}),
    ...(entries ? { summary: { ...previousSummary, entries,
      ...(Object.prototype.hasOwnProperty.call(previousSummary, "retryableFailureCount") ? {
        retryableFailureCount: entries.filter((value) => {
          const entry = asRecord(value);
          return entry.ok === false && isBoosterPublishFailureRetryable({ ok: false, code: entry.code, retryable: entry.retryable });
        }).length,
      } : {}),
    } } : {}),
  };
}

function buildProcessingPublicationStatus(
  publicationId: string,
  channelStates: AsyncChannelState[],
  selectedChannels: BoosterAsyncChannelKey[],
  mediaPreparation?: {
    progress: number;
    status: string;
    mediaCount: number;
    completedCount: number;
    phase: "preparation";
    phaseProgress: number | null;
  } | null,
) {
  const entries = selectedChannels.flatMap((channel) => {
    const states = channelStates.filter((state) => state.channel === channel);
    return (states.length ? states : [{ channel, targetKey: channel, placement: null, eventId: "", status: "preparing", result: {} }]).map(state => {
      const terminal = TERMINAL_CHANNEL_STATUSES.has(state.status);
      const result = normalizeMetaPublicationRestrictionResult(state.result, channel);
      const outcome = terminal ? classifyBoosterPublicationResult(result) : null;
      const placement = channel === "facebook" || channel === "instagram" ? state.placement || "classic" : null;
      const technicalStatus = terminal ? outcome?.ok ? "completed" : "failed" : state.status;
      return {
        channel,
        targetKey: placement ? `${channel}:${placement}` : channel,
        placement,
        label: CHANNEL_LABELS[channel],
        ...(channel === "threads" ? { threads_publication_mode: result.threads_publication_mode || "classic" } : {}),
        status: outcome?.status || technicalStatus,
        technicalStatus,
        ok: terminal ? result.ok !== false : null,
        code: result.code || null,
        retryable: terminal && isBoosterPublishFailureRetryable({ ok: result.ok !== false,
          code: cleanString(result.code), retryable: result.retryable }),
        error: cleanString(result.error) || null,
        warning: outcome?.warningCode || null,
        warning_kind: outcome?.warningKind || null,
        warning_message: outcome?.warningMessage || null,
        ...(technicalStatus === "preparing" && mediaPreparation ? { processingProgress: mediaPreparation.progress } : {}),
      };
    });
  });

  const pendingCount = entries.filter(
    (entry) => !TERMINAL_CHANNEL_STATUSES.has(entry.technicalStatus),
  ).length;

  return {
    ok: true,
    done: false,
    queued: true,
    publication_id: publicationId,
    status: pendingCount > 0 ? "processing" : "finalizing",
    ...(mediaPreparation ? { mediaPreparation } : {}),
    pollAfterMs: pendingCount > 0 ? 3_000 : 1_500,
    summary: {
      total: entries.length,
      successCount: entries.filter((entry) => entry.ok === true).length,
      failureCount: entries.filter((entry) => entry.ok === false).length,
      pendingCount,
      allSucceeded: false,
      allFailed: false,
      entries,
      successChannels: entries
        .filter((entry) => entry.ok === true)
        .map((entry) => entry.channel),
      failedChannels: entries
        .filter((entry) => entry.ok === false)
        .map((entry) => entry.channel),
    },
  };
}

async function loadWorkspacePreparationProgress(params: {
  userId: string;
  workspaceId: string;
  requestedMediaTypes?: readonly ("image" | "video")[];
}) {
  if (!params.workspaceId) return null;
  const { data, error } = await supabaseAdmin
    .from("publication_workspace_media")
    .select(
      "media_id,pro_media_library!inner(user_id,media_type,size_bytes,upload_status,upload_progress,processing_status,processing_progress)",
    )
    .eq("workspace_id", params.workspaceId)
    .eq("pro_media_library.user_id", params.userId);
  if (error) throw error;

  const requestedMediaTypes = new Set(params.requestedMediaTypes || []);
  const rows = (data || []).flatMap((row: any) => {
    const media = Array.isArray(row.pro_media_library)
      ? row.pro_media_library[0]
      : row.pro_media_library;
    const mediaType = cleanString(media?.media_type);
    if (requestedMediaTypes.size > 0 && !requestedMediaTypes.has(mediaType as "image" | "video")) {
      return [];
    }
    const uploadStatus = cleanString(media?.upload_status);
    const processingStatus = cleanString(media?.processing_status);
    const progress =
      uploadStatus !== "uploaded"
        ? Math.min(20, Math.max(0, Number(media?.upload_progress || 0) * 0.2))
        : processingStatus === "ready"
          ? 100
          : Math.min(99, Math.max(1, Number(media?.processing_progress || 0)));
    return [{
      progress,
      mediaType,
      sizeBytes: Number(media?.size_bytes || 0),
      processingStatus,
      processingProgress: Number(media?.processing_progress || 0),
    }];
  });
  if (!rows.length) return null;

  const progress = Math.round(
    rows.reduce((sum, row) => sum + row.progress, 0) / rows.length,
  );
  const completedCount = rows.filter(
    (row) => row.processingStatus === "ready",
  ).length;
  const displayState = resolveMediaPreparationDisplayState(rows);
  return {
    progress,
    status: completedCount === rows.length ? "ready" : "processing",
    mediaCount: rows.length,
    completedCount,
    phase: displayState.phase,
    phaseProgress: displayState.phaseProgress,
  };
}

async function runFinalizationSideEffects(params: {
  userId: string;
  publicationId: string;
  parentPayload: JsonRecord;
  descriptor: AsyncJobDescriptor;
  results: Record<string, unknown>;
  summary: ReturnType<typeof buildAsyncPublicationSummary>;
}) {
  const operations: Array<{ name: string; promise: Promise<unknown> }> = [];
  const workspaceId = cleanString(params.parentPayload.mediaWorkspaceId);
  if (workspaceId) {
    operations.push({
      name: "workspace",
      promise: syncPublicationWorkspaceContext({
        accountId: params.userId,
        workspaceId,
        operation: "publish",
        status: params.summary.allFailed ? "failed" : "published",
        metadata: {
          publicationId: params.publicationId,
          summary: params.summary,
          successfulChannels: params.summary.successChannels,
          failureStage: params.summary.allFailed ? "publish_results" : null,
        },
      }),
    });
  }

  operations.push({
    name: "deliveries",
    promise: Promise.all(
      params.descriptor.selected.map(async (channel) => {
        const result = asRecord(params.results[channel]);
        const failed = result.ok === false;
        // A completed worker can still be waiting for provider confirmation.
        // Keep the receipt visible to the watcher without reopening the job.
        const pending = !failed && params.summary.entries.some(
          (entry) => entry.channel === channel && entry.status === "processing",
        );
        const { error } = await supabaseAdmin
          .from("publication_deliveries")
          .update({
            status: failed ? "failed" : pending ? "processing" : "delivered",
            error: failed ? cleanString(result.error) || "Échec de publication." : null,
          })
          .eq("publication_id", params.publicationId)
          .eq("user_id", params.userId)
          .eq("channel", channel)
          // A watcher or cancellation may already have settled this delivery.
          .in("status", pending ? ["queued"] : ["queued", "processing"]);
        if (error) throw error;
      }),
    ),
  });

  // Channel events are purely technical. Remove them only after the parent
  // contains the complete detailed balance consumed by iNr'Send.
  operations.push({
    name: "channel_cleanup",
    promise: Promise.resolve(
      supabaseAdmin
        .from("app_events")
        .delete()
        .eq("user_id", params.userId)
        .eq("type", BOOSTER_ASYNC_CHANNEL_EVENT_TYPE)
        .in("id", params.descriptor.ids),
    ).then(({ error }) => {
      if (error) throw error;
    }),
  });

  const settled = await Promise.allSettled(
    operations.map((operation) => operation.promise),
  );
  settled.forEach((result, index) => {
    if (result.status === "fulfilled") return;
    console.warn("[booster-async] finalization side effect failed", {
      publicationId: params.publicationId,
      operation: operations[index]?.name || "unknown",
      message:
        result.reason instanceof Error
          ? result.reason.message
          : String(result.reason || ""),
    });
  });
}

async function finalizeClaimedAsyncPublication(params: {
  userId: string;
  publicationId: string;
  parentPayload: JsonRecord;
  descriptor: AsyncJobDescriptor;
  channelStates: AsyncChannelState[];
  claimId: string;
}) {
  const stillPending = pendingChannels(params.channelStates);
  if (stillPending.length > 0) {
    await releaseAsyncPublicationFinalizationClaim(params);
    return { finalized: false, pendingChannels: stillPending };
  }

  const results = Object.fromEntries(
    params.descriptor.selected.map((channel) => [
      channel,
      aggregateChannelTargetResults(
        channel,
        params.channelStates.filter((state) => state.channel === channel),
      ),
    ]),
  );
  const aggregate = buildAsyncPublicationAggregate(
    results,
    params.descriptor.selected,
  );
  const finalPayloadBase = asRecord(params.parentPayload.finalPayloadBase);
  const finalEventType =
    cleanString(params.parentPayload.finalEventType) || "publish";
  const completedAt = new Date().toISOString();
  const finalPayload = {
    ...finalPayloadBase,
    ...(cleanString(params.parentPayload.subscriptionInactiveAt)
      ? {
          subscriptionInactiveAt: cleanString(
            params.parentPayload.subscriptionInactiveAt,
          ),
        }
      : {}),
    ...(cleanString(params.parentPayload.inrAgentAuthorizationRevokedAt)
      ? { inrAgentAuthorizationRevokedAt: cleanString(params.parentPayload.inrAgentAuthorizationRevokedAt) }
      : {}),
    publication_id: params.publicationId,
    attemptedChannels: params.descriptor.selected,
    channels: aggregate.summary.successChannels,
    results,
    summary: aggregate.summary,
    status: aggregate.status,
    outcome: aggregate.outcome,
    completedAt,
    updatedAt: completedAt,
    asyncDispatch: true,
  };

  // The execution key is the first terminal commit. If this strict write
  // fails, the claim is released and cron retries while every child row still
  // exists. An all-failed balance is terminal too: the same key must never
  // authorize a second publication attempt.
  const parentLockId = cleanString(
    params.parentPayload.parentIdempotencyLockId,
  );
  await completeExecutionIdempotencyLockOrThrow({
    supabase: supabaseAdmin,
    lockId: parentLockId || null,
    result: {
      ok: !aggregate.summary.allFailed,
      ...(aggregate.summary.allFailed
        ? { error: "Aucun canal publié avec succès." }
        : {}),
      publication_id: params.publicationId,
      results,
      summary: aggregate.summary,
      queued: false,
      asyncDispatch: true,
    },
    metadata: {
      publicationId: params.publicationId,
      summary: aggregate.summary,
      asyncDispatch: true,
      terminalOutcome: aggregate.outcome,
    },
  });

  const { data: updatedRows, error: updateError } = await supabaseAdmin
    .from("app_events")
    .update({ type: finalEventType, payload: finalPayload })
    .eq("id", params.publicationId)
    .eq("user_id", params.userId)
    .eq("type", BOOSTER_ASYNC_JOB_EVENT_TYPE)
    .eq(FINALIZATION_CLAIM_ID_PATH, params.claimId)
    .select("id");
  if (updateError) throw updateError;

  if (!Array.isArray(updatedRows) || updatedRows.length === 0) {
    const current = await loadAsyncPublicationParent(params);
    return {
      finalized:
        Boolean(current) &&
        String(current?.type || "") !== BOOSTER_ASYNC_JOB_EVENT_TYPE,
      payload: asRecord(current?.payload),
      summary: aggregate.summary,
    };
  }

  // Only the worker that committed the final event reports the outcome.
  // An HTTP 202 can still lead to rejections before any provider is called.
  if (aggregate.summary.failureCount > 0) {
    const { entries, successCount, failureCount, pendingCount } = aggregate.summary;
    const failed = entries.filter(entry => !entry.ok);
    const onlyPageQuota = failed.length === failureCount && failed.every(
      entry => entry.channel === "facebook" && entry.code === "facebook_page_rate_limited",
    );
    const report = aggregate.summary.allFailed && !onlyPageQuota ? console.error : console.warn;
    report("[booster-async] publication_delivery_incomplete", {
      publicationId: params.publicationId,
      outcome: aggregate.outcome,
      successCount,
      failureCount,
      pendingCount,
      failures: failed.map(({ channel, placement, code, retryable }) => ({
        channel,
        placement: placement === "story" || placement === "classic" ? placement : null,
        code: code && /^[a-z0-9_]{1,80}$/i.test(code) ? code : "unknown",
        retryable,
      })),
    });
  }

  await runFinalizationSideEffects({
    userId: params.userId,
    publicationId: params.publicationId,
    parentPayload: params.parentPayload,
    descriptor: params.descriptor,
    results,
    summary: aggregate.summary,
  });

  return {
    finalized: true,
    payload: finalPayload,
    summary: aggregate.summary,
    results,
  };
}

export async function finalizeAsyncPublicationIfReady(params: {
  userId: string;
  publicationId: string;
}) {
  const parent = await loadAsyncPublicationParent(params);
  if (!parent) return { finalized: false, missing: true };
  if (String(parent.type || "") !== BOOSTER_ASYNC_JOB_EVENT_TYPE) {
    return {
      finalized: true,
      payload: asRecord(parent.payload),
      eventType: String(parent.type || "publish"),
    };
  }

  const parentPayload = asRecord(parent.payload);
  const descriptor = readAsyncJobDescriptor(parentPayload);
  if (!descriptor.valid) return { finalized: false, invalidJob: true };
  if (isFinalizationClaimFresh(parentPayload)) {
    return { finalized: false, finalizing: true };
  }
  if (
    await hasPendingAsyncChannelEvent({
      userId: params.userId,
      ids: descriptor.ids,
    })
  ) {
    return { finalized: false, pending: true };
  }

  const claim = await claimAsyncPublicationFinalization({
    ...params,
    parentPayload,
  });
  if (!claim) return { finalized: false, finalizing: true };

  try {
    const channelStates = await loadAsyncChannelStates({
      userId: params.userId,
      descriptor,
    });
    return await finalizeClaimedAsyncPublication({
      ...params,
      parentPayload,
      descriptor,
      channelStates,
      claimId: claim.claimId,
    });
  } catch (error) {
    await releaseAsyncPublicationFinalizationClaim({
      ...params,
      parentPayload,
      claimId: claim.claimId,
    });
    throw error;
  }
}

export async function terminateAsyncPublicationForInactiveSubscription(params: {
  userId: string;
  publicationId: string;
  reason?: "inr_agent_admin_authorization_revoked";
}) {
  const adminAuthorizationRevoked = params.reason === "inr_agent_admin_authorization_revoked";
  const markerKey = adminAuthorizationRevoked ? "inrAgentAuthorizationRevokedAt" : "subscriptionInactiveAt";
  const parent = await loadAsyncPublicationParent(params);
  if (!parent) throw new Error("async_publication_parent_missing");
  if (String(parent.type || "") !== BOOSTER_ASYNC_JOB_EVENT_TYPE) {
    if (cleanString(asRecord(parent.payload)[markerKey])) {
      // Finalization can commit the parent before its best-effort technical
      // cleanup. Remove any orphaned children so the cron cannot rediscover
      // the old work forever after a transient cleanup failure.
      const { error: cleanupError } = await supabaseAdmin
        .from("app_events")
        .delete()
        .eq("user_id", params.userId)
        .eq("type", BOOSTER_ASYNC_CHANNEL_EVENT_TYPE)
        .eq("payload->>publication_id", params.publicationId);
      if (cleanupError) throw cleanupError;
    }
    return { finalized: true, alreadyTerminal: true };
  }

  const parentPayload = asRecord(parent.payload);
  // This marker is written first and never cleared while the parent is a job.
  // A partial channel update can therefore be resumed after subscription
  // reactivation without dispatching a formerly blocked publication.
  const subscriptionInactiveAt =
    cleanString(parentPayload.subscriptionInactiveAt) || new Date().toISOString();
  const marked = adminAuthorizationRevoked
    ? await updateAsyncPublicationJobEvent({ ...params,
        patch: { inrAgentAuthorizationRevokedAt: cleanString(parentPayload.inrAgentAuthorizationRevokedAt) || new Date().toISOString() } })
    : await updateAsyncPublicationJobEvent({ ...params, patch: { subscriptionInactiveAt } });
  if (!marked) {
    const current = await loadAsyncPublicationParent(params);
    if (current && current.type !== BOOSTER_ASYNC_JOB_EVENT_TYPE) {
      return { finalized: true, alreadyTerminal: true };
    }
    throw new Error("async_publication_subscription_marker_missing");
  }

  const descriptor = readAsyncJobDescriptor(parentPayload);
  if (!descriptor.valid) throw new Error("async_publication_descriptor_invalid");

  const { data, error } = await supabaseAdmin
    .from("app_events")
    .select("id,payload")
    .eq("user_id", params.userId)
    .eq("type", BOOSTER_ASYNC_CHANNEL_EVENT_TYPE)
    .in("id", descriptor.ids);
  if (error) throw error;

  const now = new Date().toISOString();
  for (const row of (data || []) as AppEventPayloadRow[]) {
    const payload = asRecord(row.payload);
    const persistedStatus = cleanString(payload.status);
    if (TERMINAL_CHANNEL_STATUSES.has(persistedStatus)) continue;

    // Compare-and-swap the observed status: a concurrent worker that has just
    // completed a channel must not have its successful result overwritten.
    const nextPayload = {
      ...payload,
      status: "failed",
      result: {
        ok: false,
        ...(adminAuthorizationRevoked ? {
          code: "inr_agent_admin_authorization_revoked",
          error: "Publication automatique annulée : son autorisation administrateur n’est plus active.",
        } : { code: "subscription_inactive", error: "Publication annulée : abonnement inactif." }),
        retryable: false,
      },
      completedAt: now,
      updatedAt: now,
    };
    let query = supabaseAdmin
      .from("app_events")
      .update({ payload: nextPayload })
      .eq("id", row.id)
      .eq("user_id", params.userId)
      .eq("type", BOOSTER_ASYNC_CHANNEL_EVENT_TYPE);
    query = persistedStatus
      ? query.eq("payload->>status", persistedStatus)
      : query.is("payload->>status", null);
    const { error: updateError } = await query;
    if (updateError) throw updateError;
  }

  // The existing finalizer commits the parent idempotency key, aggregates any
  // already completed channels, updates deliveries, and removes technical rows.
  // If a worker raced a compare-and-swap, the marked-parent cron sweep retries.
  return finalizeAsyncPublicationIfReady(params);
}

export async function terminateAsyncPublicationForRevokedInrAgentAuthorization(params: { userId: string; publicationId: string }) {
  return terminateAsyncPublicationForInactiveSubscription({ ...params, reason: "inr_agent_admin_authorization_revoked" });
}

export async function readAsyncPublicationStatus(params: {
  userId: string;
  publicationId: string;
  /** Assistant status checks must not finalize history or claim work. */
  readOnly?: boolean;
}) {
  const parent = await loadAsyncPublicationParent(params);
  if (!parent) return null;

  const type = String(parent.type || "");
  const parentPayload = asRecord(parent.payload);
  if (type !== BOOSTER_ASYNC_JOB_EVENT_TYPE) {
    return buildCompletedPublicationStatus(params.publicationId, parentPayload);
  }

  // One coherent parent/children snapshot serves both the response and the
  // recovery finalization. The status route no longer reads both sets twice.
  const descriptor = readAsyncJobDescriptor(parentPayload);
  const channelStates = await loadAsyncChannelStates({
    userId: params.userId,
    descriptor,
  });
  if (params.readOnly && descriptor.valid && descriptor.selected.length > 0 && pendingChannels(channelStates).length === 0) {
    return { ...buildProcessingPublicationStatus(params.publicationId, channelStates, descriptor.selected), done: true, queued: false, finalizationPending: true };
  }
  if (
    !params.readOnly &&
    descriptor.valid &&
    pendingChannels(channelStates).length === 0 &&
    !isFinalizationClaimFresh(parentPayload)
  ) {
    const claim = await claimAsyncPublicationFinalization({
      ...params,
      parentPayload,
    });
    if (claim) {
      try {
        const finalization = await finalizeClaimedAsyncPublication({
          ...params,
          parentPayload,
          descriptor,
          channelStates,
          claimId: claim.claimId,
        });
        if (finalization.finalized && finalization.payload) {
          return buildCompletedPublicationStatus(
            params.publicationId,
            asRecord(finalization.payload),
          );
        }
      } catch (error) {
        await releaseAsyncPublicationFinalizationClaim({
          ...params,
          parentPayload,
          claimId: claim.claimId,
        });
        throw error;
      }
    }
  }

  const hasPreparingChannel = channelStates.some(
    (state) => state.status === "preparing",
  );
  let mediaPreparation: Awaited<
    ReturnType<typeof loadWorkspacePreparationProgress>
  > = null;
  if (hasPreparingChannel || cleanString(parentPayload.stage) === "media_preparation") {
    const workspaceId = cleanString(parentPayload.mediaWorkspaceId);
    if (workspaceId) {
      try {
        mediaPreparation = await loadWorkspacePreparationProgress({
          userId: params.userId,
          workspaceId,
          requestedMediaTypes: getRequestedWorkspaceMediaTypes(
            parentPayload,
            channelStates.some((state) => state.status === "preparing")
              ? channelStates
                  .filter((state) => state.status === "preparing")
                  .map((state) => state.channel)
              : descriptor.selected,
          ),
        });
      } catch (error) {
        console.warn("[booster-async] workspace progress unavailable", {
          publicationId: params.publicationId,
          workspaceId,
          error,
        });
      }
    }
  }

  return buildProcessingPublicationStatus(
    params.publicationId,
    channelStates,
    descriptor.selected,
    mediaPreparation,
  );
}
