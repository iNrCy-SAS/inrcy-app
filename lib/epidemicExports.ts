import "server-only";

import { queueEpidemicExport, queueEpidemicExports } from "@/lib/epidemicReporting";
import { epidemicCredit, studioMusicCredit, type EpidemicCredit } from "@/lib/epidemicCredit";
import { INSTAGRAM_CAPTION_MAX_LENGTH } from "@/lib/instagramCaptionLimits";
import { supabaseAdmin } from "@/lib/supabaseAdmin";

export async function reportStudioDownload(userId: string, mediaId: string, music: EpidemicCredit) {
  // Two explicit downloads are two exports, even when the file is unchanged.
  await queueEpidemicExport({ userId, exportId: `download:${mediaId}:${crypto.randomUUID()}`, platform: "LOCAL", trackIds: [music.id] });
}

export type StudioArchiveMusic = { credit: EpidemicCredit; userId: string; mediaId: string };

export async function reportStudioArchive(items: StudioArchiveMusic[]) {
  const archiveId = crypto.randomUUID();
  await queueEpidemicExports(items.map(({ userId, mediaId, credit }) => ({
    userId, exportId: `download:${mediaId}:${archiveId}`, platform: "LOCAL", trackIds: [credit.id],
  })));
}

async function lookupStudioCredit(userId: string, mediaId: string) {
  if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(mediaId)) return null;
  const { data, error } = await supabaseAdmin.from("pro_media_library")
    .select("source,media_type,soundtrack:media_metadata->soundtrack")
    .eq("user_id", userId).eq("id", mediaId).eq("media_type", "video").maybeSingle();
  if (error) throw new Error("epidemic_studio_credit_unavailable");
  return data ? studioMusicCredit(data) : null;
}

/** Reuse the same verified music for the caption and the export report.
 * undefined tells the reporter to retry an unavailable Studio lookup. */
export async function resolveReelCredit(userId: string, source:
  | { studioMediaId?: string | null }
  | { renderedMusic: Record<string, unknown> | null | undefined }
) {
  if ("renderedMusic" in source) {
    return epidemicCredit(source.renderedMusic?.soundtrackId, source.renderedMusic?.soundtrackAttribution);
  }
  if (!source.studioMediaId) return null;
  try {
    return await lookupStudioCredit(userId, source.studioMediaId);
  } catch {
    return undefined;
  }
}

/** Keep the same conservative budget on both Meta destinations. A credit
 * must never shorten the author's copy or inject mentions or hashtags. */
export function withReelCredit(caption: string, music?: EpidemicCredit | null) {
  const credit = music?.attribution.replace(/\s+/gu, " ").trim();
  if (!credit || /[@#＠＃]/u.test(credit)) return caption;
  if (caption.replace(/\s+/gu, " ").toLowerCase().includes(credit.toLowerCase())) return caption;
  const enriched = caption ? `${caption}\n\n${credit}` : credit;
  return enriched.length <= INSTAGRAM_CAPTION_MAX_LENGTH ? enriched : caption;
}

function platformFor(channel: string) {
  switch (channel) {
    case "facebook": return "FACEBOOK";
    case "instagram": return "INSTAGRAM";
    case "youtube_shorts": return "YOUTUBE";
    case "tiktok": return "TIKTOK";
    case "x": return "TWITTER";
    default: return "OTHER";
  }
}

type ExportArgs = {
  userId: string;
  publicationId: string;
  channel: string;
  placement?: string | null;
  result: Record<string, unknown>;
  studioMediaId?: string | null;
  reelCredit?: EpidemicCredit | null;
};

/** Called after provider dispatch, before saving the delivery result. Never
 * make an already published post retryable because the outbox was offline. */
export async function reportPublishedMusic(args: ExportArgs) {
  const { userId, channel, result, publicationId, placement, studioMediaId, reelCredit } = args;
  const meta = channel === "instagram" || channel === "facebook";
  // A Story sequence can stop halfway. The checkpoint includes earlier clips
  // on resume, even under a new publication ID. Deduplicate by native story ID.
  const sequence = meta && Array.isArray(result.story_ids);
  const storyIds = sequence ? [...new Set((result.story_ids as unknown[]).filter((id): id is string =>
    typeof id === "string" && !!id.trim()))] : [];
  if (sequence ? !storyIds.length : result.ok !== true) return;
  const motion = sequence ? epidemicCredit(result.soundtrack_id, result.soundtrack_attribution)
    : meta ? reelCredit : null;
  if (!motion && (!studioMediaId || reelCredit === null)) return;
  const externalId = typeof result.external_id === "string" ? result.external_id.trim() : "";
  const exportIds = sequence ? storyIds.map(id => `social:${channel}:story:${id}`)
    : [`social:${channel}:${placement || "post"}:${externalId || publicationId}`];
  let music = motion;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      music ??= await lookupStudioCredit(userId, studioMediaId || "");
      if (!music) return;
      result.soundtrack_id = music.id;
      result.soundtrack_attribution = music.attribution;
      const trackId = music.id;
      await queueEpidemicExports(exportIds.map(exportId => ({ userId, exportId, platform: platformFor(channel), trackIds: [trackId] })));
      return;
    } catch {
      if (attempt === 0) continue;
      result.music_reporting_pending = true;
      // Retain the exact export identities in the server's completed channel
      // lock. Never derive the soundtrack from a draft during reconciliation.
      result.music_reporting_context = { platform: platformFor(channel), exportIds, trackId: music?.id ?? null };
      console.error("[epidemic] export queue unavailable", { publicationId, channel, userId });
    }
  }
}
