import "server-only";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { buildAsyncPublicationAggregate } from "@/lib/boosterAsyncPublication";
import { normalizeBoosterPublicationChannels } from "@/lib/boosterPublicationPolicy";
import { isChannelReleased } from "@/lib/socialChannelRelease";

type Row = Record<string, unknown>;
type Channel = "dailymotion" | "snapchat";
const record = (value: unknown): Row => value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};

function pendingReceipt(payload: Row, channel: Channel): string | null {
  const result = record(record(payload.results)[channel]);
  if (result.ok !== true || result.pending !== true || result.deleted || result.cancelled ||
      result.status !== "processing" || typeof result.external_id !== "string") return null;
  if (channel === "snapchat") return result.snapchat_mode === "spotlight" &&
    /^snapchat:[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}:spotlight:[A-Za-z0-9_-]{1,300}$/i.test(result.external_id)
    ? result.external_id : null;
  return /^dailymotion:[A-Za-z0-9]{1,64}:[A-Za-z0-9]{1,64}$/.test(result.external_id) ? result.external_id : null;
}

export const pendingDailymotionReceipt = (payload: Row) => pendingReceipt(payload, "dailymotion");
export const pendingSnapchatReceipt = (payload: Row) => pendingReceipt(payload, "snapchat");

async function resolveReceipt(accountId: string, payload: Row, channel: Channel) {
  const id = pendingReceipt(payload, channel);
  if (!id) return;
  const status = channel === "snapchat"
    ? await (await import("@/lib/snapchat")).getSnapchatPostStatus(accountId, id)
    : await (await import("@/lib/dailymotion")).getDailymotionPostStatus(accountId, id);
  if (status !== "published" && status !== "failed") return;
  const ok = status === "published";
  const error = ok ? null : channel === "snapchat"
    ? "Snapchat a refusé ce Spotlight. Vérifiez son état dans Snapchat."
    : "Dailymotion n’a pas rendu la vidéo publique. Vérifiez son état dans le Studio Dailymotion.";
  const code = ok ? null : channel === "snapchat" ? "snapchat_spotlight_rejected" : "dailymotion_not_published";
  const result = { ...record(record(payload.results)[channel]), ok, pending: false, retryable: false, error, code,
    status: ok ? "delivered" : "failed" };
  return { channel, result };
}

/** Resolve confirmed uploads only. One conditional write covers both providers,
 * so moderation and encoding can settle together without losing either outcome. */
export async function reconcilePremiumSocialReceipts(accountId: string, eventId: string, actorAuthUserId?: string) {
  const event = await supabaseAdmin.from("app_events").select("payload")
    .eq("user_id", accountId).eq("id", eventId).eq("module", "booster").eq("type", "publish").maybeSingle();
  const payload = record(event.data?.payload);
  const publicationId = payload.publication_id;
  if (event.error || typeof publicationId !== "string" || !publicationId) return;
  const snapchatAccess = Boolean(actorAuthUserId && pendingSnapchatReceipt(payload)) &&
    await (await import("@/lib/premiumSocialAccess")).hasSnapchatAccess(accountId, actorAuthUserId);
  const channels = (["snapchat", "dailymotion"] as const).filter(channel =>
    (channel !== "snapchat" || snapchatAccess) && isChannelReleased(channel, snapchatAccess));
  const checks = await Promise.allSettled(channels.map(channel => resolveReceipt(accountId, payload, channel)));
  const changes = checks.flatMap(check => check.status === "fulfilled" && check.value ? [check.value] : []);
  if (!changes.length) return;
  const results = { ...record(payload.results) };
  for (const { channel, result } of changes) results[channel] = result;
  const attempted = normalizeBoosterPublicationChannels([
    ...(Array.isArray(payload.attemptedChannels) ? payload.attemptedChannels : []), ...Object.keys(results),
  ]).channels;
  const aggregate = buildAsyncPublicationAggregate(results, attempted);
  const next = { ...payload, ...aggregate, channels: aggregate.summary.successChannels, results, updatedAt: new Date().toISOString() };
  const saved = await supabaseAdmin.rpc("inrsend_compare_and_swap_event_payload", {
    p_user_id: accountId, p_event_id: eventId, p_publication_id: publicationId,
    p_expected_payload: payload, p_next_payload: next,
  });
  if (saved.error || saved.data !== true) return;
  await Promise.all(changes.map(({ channel, result }) =>
    supabaseAdmin.from("publication_deliveries").update({ status: result.status, error: result.error })
      .eq("user_id", accountId).eq("publication_id", publicationId)
      .eq("channel", channel).eq("status", "processing")));
}
