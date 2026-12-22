import type { SupabaseClient } from "@supabase/supabase-js";
import { isBoosterPublicationChannel } from "./boosterPublicationPolicy.ts";
import { isEpidemicSoundtrackId } from "./mediaSoundtrackSelection.ts";

const SCOPE = "booster_publish_channel";
const UUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const MAX_LOCKS = 32;
type Target = { userId: string; publicationId: string; channel: string; apply?: boolean };
type ExportRow = { account_id: string; platform: string; export_id: string; track_ids: string[] };

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("epidemic_invalid_lock");
  return value as Record<string, unknown>;
}

function recoverRows(raw: unknown, { userId, publicationId, channel }: Target): ExportRow[] {
  const lock = object(raw), metadata = object(lock.metadata), envelope = object(lock.result);
  const result = object(envelope.result), context = object(result.music_reporting_context);
  const prefix = publicationId + ":" + channel;
  const key = lock.idempotency_key;
  if (lock.user_id !== userId || lock.scope !== SCOPE || lock.status !== "completed" ||
      typeof key !== "string" || !key.startsWith(prefix) ||
      !/^(?::(?:classic|reel|story))?(?::(?:video|threads):[1-9]\d*)?$/.test(key.slice(prefix.length)) ||
      metadata.asyncDispatch !== true || metadata.publicationId !== publicationId || metadata.channel !== channel ||
      envelope.asyncDispatch !== true || envelope.publication_id !== publicationId || envelope.channel !== channel ||
      result.music_reporting_pending !== true || envelope.ok !== result.ok || typeof result.ok !== "boolean") {
    throw new Error("epidemic_invalid_lock");
  }
  const platforms: Record<string, string> = {
    facebook: "FACEBOOK", instagram: "INSTAGRAM", youtube_shorts: "YOUTUBE", tiktok: "TIKTOK", x: "TWITTER",
  };
  const platform = platforms[channel] ?? "OTHER";
  const trackId = context.trackId;
  if (!isEpidemicSoundtrackId(trackId) || trackId !== result.soundtrack_id) throw new Error("epidemic_unverified_track");
  const ids = context.exportIds;
  const meta = channel === "facebook" || channel === "instagram";
  const sequence = meta && Array.isArray(result.story_ids);
  if (context.platform !== platform || !Array.isArray(ids) || !ids.length || ids.length > 50 ||
      new Set(ids).size !== ids.length || (!sequence && (!result.ok || ids.length !== 1))) {
    throw new Error("epidemic_invalid_export");
  }
  // A partial sequence may be failed but already have confirmed Story IDs.
  const stories = new Set(sequence ? result.story_ids as unknown[] : []);
  const native = typeof result.external_id === "string" && result.external_id.trim() || publicationId;
  const placements = meta ? ["post", "classic", "reel", "story"] : ["post"];
  const expected = sequence
    ? [...stories].filter(id => typeof id === "string" && !!id.trim()).map(id => "social:" + channel + ":story:" + id)
    : placements.map(placement => "social:" + channel + ":" + placement + ":" + native);
  if (sequence && expected.length !== ids.length) throw new Error("epidemic_invalid_story_ids");
  return ids.map(id => {
    if (typeof id !== "string" || id.length > 512 || !expected.includes(id)) throw new Error("epidemic_invalid_export_id");
    return { account_id: userId, platform, export_id: id, track_ids: [trackId] };
  });
}

/** Operator-only repair. Read one account, publication and channel. No social
 * provider calls, no edits to historical results or sent outbox records. */
export async function reconcileEpidemicPublication(db: SupabaseClient, target: Target) {
  const { userId, publicationId, channel } = target;
  if (!UUID.test(userId) || !UUID.test(publicationId) || !isBoosterPublicationChannel(channel)) {
    throw new Error("epidemic_invalid_target");
  }
  const locks = await db.from("execution_idempotency_locks")
    .select("user_id,scope,status,idempotency_key,metadata,result")
    .eq("user_id", userId).eq("scope", SCOPE).eq("status", "completed")
    .like("idempotency_key", publicationId + ":%")
    .eq("result->>publication_id", publicationId).eq("result->>channel", channel)
    .eq("result->result->>music_reporting_pending", "true").limit(MAX_LOCKS + 1);
  if (locks.error || !locks.data || locks.data.length > MAX_LOCKS) throw new Error("epidemic_lock_read_failed");
  const rows = new Map<string, ExportRow>();
  for (const lock of locks.data) {
    for (const row of recoverRows(lock, target)) {
      const previous = rows.get(row.export_id);
      if (previous && previous.track_ids[0] !== row.track_ids[0]) throw new Error("epidemic_conflicting_tracks");
      rows.set(row.export_id, row);
    }
  }
  const events = [...rows.values()];
  if (!events.length) throw new Error("epidemic_no_pending_lock");
  if (events.length > 50) throw new Error("epidemic_too_many_exports");
  if (target.apply === true) {
    const { error } = await db.from("epidemic_music_exports").upsert(events, {
      onConflict: "account_id,platform,export_id", ignoreDuplicates: true,
    });
    if (error) throw new Error("epidemic_export_queue_unavailable");
  }
  return { mode: target.apply === true ? "upsert" : "preview", exports: events.map(row => row.export_id) };
}
