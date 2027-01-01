import { BOOSTER_CHANNEL_TITLE_MAX_LENGTH } from "./boosterChannelRules.ts";
import { sanitizeBoosterPostForStructuredCta, type BoosterCtaContext, type BoosterPostLike } from "./boosterCta.ts";
import { getBoosterPublicationTextPreview } from "./boosterPublicationTextPreview.ts";
import { buildPinterestPublicationText } from "./pinterestTextRules.ts";

export type PublicationTextChannel = "x" | "pinterest" | "instagram" | "tiktok";
export type PublicationTextIssue = {
  channel: PublicationTextChannel;
  field: "post" | "title" | "description" | "caption";
  length: number;
  limit: number;
};

/** Check the resolved copy, including the selected image CTA. The caller
 * excludes Story-only targets. Never modify a post to make it fit. */
export function publicationTextIssues(
  channel: PublicationTextChannel,
  post: BoosterPostLike,
  context: BoosterCtaContext,
  mode: "images" | "video" | "none",
  fallbackTitle?: string,
): PublicationTextIssue[] {
  if (channel === "pinterest") {
    const pin = sanitizeBoosterPostForStructuredCta(post, context);
    const text = buildPinterestPublicationText(
      { ...pin, title: pin.title || fallbackTitle || "Publication iNrCy" }, context, { includeTitle: false },
    );
    return text.issues.map(({ field, length, limit }) => ({ channel, field, length, limit }));
  }

  const issues: PublicationTextIssue[] = [];
  // TikTok sends a separate native title for photos. Its upload adapter
  // otherwise cuts that field by Unicode code point, even on an approved post.
  if (channel === "tiktok" && mode === "images") {
    const length = Array.from(post.title || "").length;
    const limit = BOOSTER_CHANNEL_TITLE_MAX_LENGTH.tiktok;
    if (length > limit) issues.push({ channel, field: "title", length, limit });
  }
  // The publisher keeps all Instagram hashtags, omits optional TikTok tags
  // only on overflow, and counts the final X message with URL weighting.
  const { count, max } = getBoosterPublicationTextPreview(channel, post, context);
  if (count > max) issues.push({ channel, field: channel === "x" ? "post" : "caption", length: count, limit: max });
  return issues;
}
