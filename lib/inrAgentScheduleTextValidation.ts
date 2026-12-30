import "server-only";

import { createPublishNowPostResolver } from "@/app/api/booster/publish-now/publishNow.channel-context";
import type { PostByChannel, PostPayload } from "@/app/api/booster/publish-now/publishNow.foundations";
import { buildBoosterMessage, sanitizeBoosterPostForStructuredCta } from "@/lib/boosterCta";
import { loadBoosterCtaDefaults } from "@/lib/boosterCtaDefaultsServer";
import { getPreferredWebsiteUrlForChannel } from "@/lib/boosterCtaPreferences";
import { applyImageInteractionCtaFallback, getPrimaryImageInteractionLink } from "@/lib/boosterImageInteractionCta";
import { asRecord } from "@/lib/inrAgentSchedulePolicy";
import type { JsonRecord } from "@/lib/inrAgentScheduleTypes";
import { buildPinterestPublicationText } from "@/lib/pinterestTextRules";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getXPostTextMetrics } from "@/lib/xChannel";

type Channel = "x" | "pinterest";
type TextIssue = {
  channel: Channel;
  field: "post" | "title" | "description";
  length: number;
  limit: number;
};

export function loadScheduleCtaDefaults(accountId: string) {
  return loadBoosterCtaDefaults({ supabase: supabaseAdmin, userId: accountId });
}

/** Validate the same fallback fields and CTA as dispatch, without shortening an approved post. */
export async function scheduledPublicationTextIssues(
  accountId: string,
  payload: JsonRecord,
  channels: Channel[],
  loadDefaults = () => loadScheduleCtaDefaults(accountId),
): Promise<TextIssue[]> {
  const defaults = await loadDefaults();
  const post = (asRecord(payload.post) || {}) as PostPayload;
  const resolvePost = createPublishNowPostResolver({
    post, postByChannel: (asRecord(payload.postByChannel) || {}) as PostByChannel,
  });
  const issues: TextIssue[] = [];
  for (const channel of channels) {
    const context = { websiteUrl: getPreferredWebsiteUrlForChannel(channel, defaults), phone: defaults.phone };
    const selected = asRecord(payload.imagesByChannel)?.[channel];
    const images = Array.isArray(selected) ? selected : payload.images;
    const link = asRecord(payload.mediaModeByChannel)?.[channel] === "images" && Array.isArray(images)
      ? getPrimaryImageInteractionLink(images) : null;
    const resolved = applyImageInteractionCtaFallback(channel, resolvePost(channel), link);
    if (channel === "x") {
      const { weightedLength, max } = getXPostTextMetrics(buildBoosterMessage("x", resolved, context));
      if (weightedLength > max) issues.push({ channel, field: "post", length: weightedLength, limit: max });
    } else {
      const pin = sanitizeBoosterPostForStructuredCta(resolved, context);
      const text = buildPinterestPublicationText(
        { ...pin, title: pin.title || post.title || "Publication iNrCy" }, context, { includeTitle: false },
      );
      for (const { field, length, limit } of text.issues) issues.push({ channel, field, length, limit });
    }
  }
  return issues;
}
