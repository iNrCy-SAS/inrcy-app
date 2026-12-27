import { BOOSTER_ASYNC_CHANNEL_EVENT_TYPE, BOOSTER_ASYNC_JOB_EVENT_TYPE } from "@/lib/boosterAsyncPublication";
import type { ExecutionIdempotencyLock } from "@/lib/executionIdempotency";
import type { IntegrationTokenRefreshLockError } from "@/lib/integrationTokenRefreshLock";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { asRecord } from "@/lib/tsSafe";

type Channel = "x" | "bluesky" | "tiktok";
type Payload = Record<string, unknown>;

// Match the durable dispatch budget in cron/booster-publications, including
// the initial dispatch. Keep a second bound independent of HTTP 425 rollbacks.
const MAX_DISPATCH_ATTEMPTS = 3;

export async function claimRefreshGuardedChannel(args: {
  userId: string;
  publicationId: string;
  eventId: string;
  channel: Channel;
  lock: ExecutionIdempotencyLock | null;
  tiktokCheckpoint?: unknown;
}) {
  const { userId, publicationId, eventId, channel, lock } = args;
  if (!lock?.id || lock.status !== "running" || lock.user_id !== userId) return null;

  const [parent, child, delivery] = await Promise.all([
    supabaseAdmin.from("app_events").select("id")
      .eq("user_id", userId).eq("id", publicationId).eq("type", BOOSTER_ASYNC_JOB_EVENT_TYPE)
      .in("payload->>status", ["queued", "preparing", "dispatching"])
      .is("payload->>subscriptionInactiveAt", null).is("payload->>inrAgentAuthorizationRevokedAt", null)
      .maybeSingle(),
    supabaseAdmin.from("app_events").select("payload")
      .eq("user_id", userId).eq("id", eventId).eq("type", BOOSTER_ASYNC_CHANNEL_EVENT_TYPE)
      .eq("payload->>publication_id", publicationId).eq("payload->>channel", channel)
      .maybeSingle(),
    supabaseAdmin.from("publication_deliveries").select("id,status")
      .eq("user_id", userId).eq("publication_id", publicationId).eq("channel", channel)
      .in("status", ["queued", "processing"]).maybeSingle(),
  ]);
  if (parent.error || child.error || delivery.error) throw parent.error || child.error || delivery.error;
  if (!parent.data || !child.data || !delivery.data) return null;
  const payload = asRecord(child.data.payload);
  const request = asRecord(payload.dispatchRequest);
  const attempt = Number(payload.attempt);
  const deferrals = Number(payload.refreshLockDeferrals ?? 0);
  const checkpoint = asRecord(payload.tiktokUploadCheckpoint);
  // A stale processing worker may already have posted. Only the existing
  // TikTok upload protocol can resume its own confirmed provider operation.
  const resumingUpload = channel === "tiktok" && Boolean(checkpoint.publishId) &&
    checkpoint.publishId === asRecord(args.tiktokCheckpoint).publishId;
  if (request._asyncChannelEventId !== eventId || request._asyncPublicationId !== publicationId ||
      !Array.isArray(request.channels) || request.channels.length !== 1 || request.channels[0] !== channel ||
      payload.result != null || payload.completedAt || payload.external_id ||
      payload.requestMayHaveSucceeded || payload.outcome_unknown || payload.delivery_unknown ||
      (payload.status !== "queued" && !(payload.status === "processing" && resumingUpload)) ||
      (!resumingUpload && deferrals === 0 && (payload.startedAt || delivery.data.status !== "queued")) ||
      ((payload.tiktokUploadCheckpoint != null || args.tiktokCheckpoint != null) && !resumingUpload) ||
      !Number.isInteger(attempt) || attempt < 1 || attempt > MAX_DISPATCH_ATTEMPTS ||
      !Number.isInteger(deferrals) || deferrals < 0 || deferrals >= MAX_DISPATCH_ATTEMPTS ||
      Date.parse(String(payload.dispatchDeferredUntil || "")) > Date.now()) return null;

  // Compare the revision as well as status so that a late worker cannot
  // overwrite a cancellation, a receipt or a newer upload checkpoint.
  async function transition(from: Payload, to: Payload) {
    let update = supabaseAdmin.from("app_events").update({ payload: to })
      .eq("user_id", userId).eq("id", eventId).eq("type", BOOSTER_ASYNC_CHANNEL_EVENT_TYPE)
      .eq("payload->>publication_id", publicationId).eq("payload->>channel", channel)
      .eq("payload->>status", String(from.status)).eq("payload->>attempt", String(attempt))
      .is("payload->>result", null).is("payload->>completedAt", null);
    update = from.updatedAt ? update.eq("payload->>updatedAt", String(from.updatedAt))
      : update.is("payload->>updatedAt", null);
    const { data, error } = await update.select("id");
    if (error) throw error;
    return data?.length === 1 && data[0].id === eventId;
  }

  const startedAt = new Date().toISOString();
  const processing = { ...payload, status: "processing", startedAt, updatedAt: startedAt };
  if (!await transition(payload, processing)) return null;
  if (delivery.data.status === "queued") {
    const updated = await supabaseAdmin.from("publication_deliveries")
      .update({ status: "processing", error: null })
      .eq("user_id", userId).eq("id", delivery.data.id).eq("status", "queued").select("id");
    if (updated.error) throw updated.error;
    if (updated.data?.length !== 1) return null;
  }

  // Keep the SAME execution key running through its original expiry. A
  // duplicate initial dispatch will therefore receive 425, never a new claim.
  const retryAt = Date.parse(String(lock.expires_at || "")) + 1_000;
  const canDefer = !resumingUpload && attempt < MAX_DISPATCH_ATTEMPTS &&
    deferrals < MAX_DISPATCH_ATTEMPTS - 1 && Number.isFinite(retryAt);
  return {
    resumingUpload,
    defer: canDefer ? async (error: IntegrationTokenRefreshLockError) => {
      const delayMs = Math.max(60_000, retryAt - Date.now());
      const queued = await transition(processing, {
        ...processing, status: "queued", updatedAt: new Date().toISOString(),
        dispatchDeferredUntil: new Date(Date.now() + delayMs).toISOString(),
        refreshLockDeferrals: deferrals + 1, lastRefreshLockError: error.code,
      });
      return queued ? delayMs : null;
    } : null,
  };
}
