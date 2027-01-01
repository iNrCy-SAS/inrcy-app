import "server-only";

import { createPublishNowPostResolver } from "@/app/api/booster/publish-now/publishNow.channel-context";
import type { PostByChannel, PostPayload } from "@/app/api/booster/publish-now/publishNow.foundations";
import { publicationTextIssues, type PublicationTextChannel, type PublicationTextIssue } from "@/lib/boosterPublicationTextLimits";
import { loadBoosterCtaDefaults } from "@/lib/boosterCtaDefaultsServer";
import { getPreferredWebsiteUrlForChannel } from "@/lib/boosterCtaPreferences";
import { applyImageInteractionCtaFallback, getPrimaryImageInteractionLink } from "@/lib/boosterImageInteractionCta";
import { asRecord } from "@/lib/inrAgentSchedulePolicy";
import type { JsonRecord } from "@/lib/inrAgentScheduleTypes";
import { supabaseAdmin } from "@/lib/supabaseAdmin";

export function loadScheduleCtaDefaults(accountId: string) {
  return loadBoosterCtaDefaults({ supabase: supabaseAdmin, userId: accountId });
}

/** Validate the same fallback fields and CTA as dispatch, without shortening an approved post. */
export async function scheduledPublicationTextIssues(
  accountId: string,
  payload: JsonRecord,
  channels: PublicationTextChannel[],
  loadDefaults = () => loadScheduleCtaDefaults(accountId),
): Promise<PublicationTextIssue[]> {
  let defaults: Awaited<ReturnType<typeof loadDefaults>> | undefined;
  const post = (asRecord(payload.post) || {}) as PostPayload;
  const resolvePost = createPublishNowPostResolver({
    post, postByChannel: (asRecord(payload.postByChannel) || {}) as PostByChannel,
  });
  const issues: PublicationTextIssue[] = [];
  for (const channel of channels) {
    const rawMode = asRecord(payload.mediaModeByChannel)?.[channel];
    const mode = rawMode === "images" || rawMode === "video" || rawMode === "none"
      ? rawMode : payload.mediaType === "video" ? "video" : "images";
    const selected = asRecord(payload.imagesByChannel)?.[channel];
    const images = Array.isArray(selected) ? selected : payload.images;
    const link = mode === "images" && Array.isArray(images)
      ? getPrimaryImageInteractionLink(images) : null;
    const resolved = applyImageInteractionCtaFallback(channel, resolvePost(channel), link);
    if (!resolved.title && !resolved.content && !resolved.cta && !resolved.ctaMode &&
        !resolved.ctaUrl && !resolved.ctaPhone && !resolved.hashtags?.length && !(channel === "pinterest" && post.title)) continue;
    defaults ??= await loadDefaults();
    const context = { websiteUrl: getPreferredWebsiteUrlForChannel(channel, defaults), phone: defaults.phone };
    issues.push(...publicationTextIssues(channel, resolved, context, mode, post.title));
  }
  return issues;
}
