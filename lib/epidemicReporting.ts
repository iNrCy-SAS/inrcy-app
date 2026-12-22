import "server-only";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { isEpidemicSoundtrackId } from "@/lib/mediaSoundtrackSelection";
import { epidemicPreviewAccounts, reportEpidemicUsage } from "@/lib/epidemicSound";

type ExportEvent = {
  userId: string;
  exportId: string;
  platform: "LOCAL" | "INSTAGRAM" | "FACEBOOK" | "YOUTUBE" | "TWITTER" | "TIKTOK" | "OTHER";
  trackIds: string[];
};

function exportRow(event: ExportEvent) {
  const trackIds = Array.from(new Set(event.trackIds));
  if (!event.userId || !event.exportId || event.exportId.length > 512 || !trackIds.length || trackIds.length > 50 || !trackIds.every(isEpidemicSoundtrackId)) {
    throw new Error("epidemic_invalid_export");
  }
  return { account_id: event.userId, platform: event.platform, export_id: event.exportId, track_ids: trackIds };
}

/** One atomic insert per archive or Story sequence. Retries reuse published
 * Story IDs so the queue never emits a second event for the same clip. */
export async function queueEpidemicExports(events: readonly ExportEvent[]) {
  if (!events.length) return;
  const rows = events.map(exportRow);
  const { error } = await supabaseAdmin.from("epidemic_music_exports").upsert(rows.length === 1 ? rows[0] : rows,
    { onConflict: "account_id,platform,export_id", ignoreDuplicates: true });
  if (error) throw new Error("epidemic_export_queue_unavailable");
}

export async function queueEpidemicExport(event: ExportEvent) {
  return queueEpidemicExports([event]);
}

export async function flushEpidemicExports() {
  const accounts = epidemicPreviewAccounts();
  if (accounts?.length === 0) return { sent: 0, failed: 0 };
  const table = () => supabaseAdmin.from("epidemic_music_exports");
  const now = new Date();
  const due = table().select("id,account_id,platform,track_ids,attempts")
    .is("sent_at", null).lte("next_attempt_at", now.toISOString());
  if (accounts) due.in("account_id", accounts);
  const { data, error } = await due.order("next_attempt_at").limit(30);
  if (error || !data) throw new Error("epidemic_export_queue_unavailable");
  let sent = 0, failed = 0;
  // Claim via compare-and-swap before each call. A crashed worker's lease expires automatically.
  for (let i = 0; i < data.length; i += 5) {
    await Promise.all(data.slice(i, i + 5).map(async row => {
      const attempts = row.attempts + 1;
      const next = new Date(Date.now() + Math.min(3600, 60 * 2 ** Math.min(attempts, 6)) * 1000);
      const claim = await table().update({ attempts, next_attempt_at: next.toISOString() })
        .eq("id", row.id).eq("attempts", row.attempts).is("sent_at", null).select("id").maybeSingle();
      if (claim.error) { failed++; return; }
      if (!claim.data) return;
      try {
        await reportEpidemicUsage(row.account_id, row.platform, row.track_ids);
        const done = await table().update({ sent_at: new Date().toISOString() }).eq("id", row.id).eq("attempts", attempts).select("id").single();
        if (done.error) throw done.error;
        sent++;
      } catch { failed++; }
    }));
  }
  return { sent, failed };
}
