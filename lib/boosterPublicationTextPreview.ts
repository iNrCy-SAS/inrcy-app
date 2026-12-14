import {
  buildBoosterHashtagLine,
  getBoosterInstagramCaptionState,
  buildBoosterMessage,
  type BoosterCtaContext,
  type BoosterPostLike,
} from "@/lib/boosterCta";
import { buildPinterestPublicationText, PINTEREST_DESCRIPTION_MAX_LENGTH } from "./pinterestTextRules.ts";
import { getXPostTextMetrics, X_POST_WEIGHTED_LENGTH_MAX } from "@/lib/xChannel";

export type BoosterPreviewChannel =
  | "instagram"
  | "threads"
  | "bluesky"
  | "snapchat"
  | "dailymotion"
  | "x"
  | "tiktok"
  | "youtube_shorts"
  | "pinterest";

export type BoosterPublicationTextPreview = {
  text: string;
  count: number;
  max: number;
  hashtagsOmitted: boolean;
};

function withOptionalHashtags(
  base: string,
  post: Partial<BoosterPostLike> | null | undefined,
  max: number,
  maxTags = 8,
): BoosterPublicationTextPreview {
  const tagLine = buildBoosterHashtagLine(post, base, maxTags);
  const withTags = [base, tagLine].filter(Boolean).join("\n\n");
  const hashtagsOmitted = Boolean(tagLine) && withTags.length > max;
  const text = hashtagsOmitted ? base : withTags;
  return { text, count: text.length, max, hashtagsOmitted };
}

function normalizeYoutubeHashtag(input: string): string {
  return String(input || "")
    .trim()
    .replace(/^#+/, "")
    .replace(/[^\p{L}\p{N}_]/gu, "")
    .slice(0, 40);
}

/**
 * Mirror the channel-specific text sent by Booster without publishing anything.
 * Instagram and Pinterest retain their complete text, including hashtags, and
 * report overflow. Other channels follow their own publisher hashtag policy.
 */
export function getBoosterPublicationTextPreview(
  channel: BoosterPreviewChannel,
  post: Partial<BoosterPostLike> | null | undefined,
  context?: BoosterCtaContext,
  options?: { youtubeAutoHashtags?: boolean; snapchatMode?: "story" | "spotlight" },
): BoosterPublicationTextPreview {
  if (channel === "dailymotion") {
    const text = buildBoosterMessage(channel, post, context);
    return { text, count: Array.from(text).length, max: 3000, hashtagsOmitted: false };
  }
  if (channel === "snapchat") {
    const content = String(post?.content || "").trim();
    const spotlight = options?.snapchatMode === "spotlight";
    const text = spotlight ? content : content.normalize("NFC");
    return { text, count: Array.from(text).length, max: spotlight ? 160 : 250, hashtagsOmitted: false };
  }
  if (channel === "bluesky") {
    const text = buildBoosterMessage(channel, post, context);
    const count = Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)).length;
    return { text, count, max: 300, hashtagsOmitted: false };
  }

  if (channel === "threads") {
    const text = buildBoosterMessage("threads", post, context);
    return { text, count: [...text].length, max: 500, hashtagsOmitted: Boolean(post?.hashtags?.length) };
  }

  if (channel === "pinterest") {
    const state = buildPinterestPublicationText(post, context, { includeTitle: false });
    return { text: state.description, count: state.descriptionLength, max: PINTEREST_DESCRIPTION_MAX_LENGTH, hashtagsOmitted: false };
  }

  if (channel === "tiktok") {
    return withOptionalHashtags(
      buildBoosterMessage("tiktok", post, context),
      post,
      2200,
    );
  }

  if (channel === "youtube_shorts") {
    const base = buildBoosterMessage("youtube_shorts", post, context);
    const normalizedTags = (Array.isArray(post?.hashtags) ? post.hashtags : [])
      .map((tag) => normalizeYoutubeHashtag(String(tag)))
      .filter(Boolean)
      .slice(0, 8);
    const youtubeTags = options?.youtubeAutoHashtags === false
      ? normalizedTags
      : Array.from(new Set(["iNrCy", ...normalizedTags]));
    const tagLine = buildBoosterHashtagLine(
      { ...(post || {}), hashtags: youtubeTags },
      base,
      8,
    );
    // Mirror the upload adapter, which trims and keeps at most 4,800
    // characters rather than rejecting a longer description.
    const text = [base, tagLine].filter(Boolean).join("\n\n").trim().slice(0, 4800);
    return { text, count: text.length, max: 4800, hashtagsOmitted: false };
  }

  if (channel === "instagram") {
    const state = getBoosterInstagramCaptionState(post, context);
    return { text: state.caption, count: state.length, max: state.max, hashtagsOmitted: false };
  }

  // The X publisher sends buildBoosterMessage; it does not append the
  // separately edited hashtags to the API text.
  const text = buildBoosterMessage("x", post, context);
  return {
    text,
    count: getXPostTextMetrics(text).weightedLength,
    max: X_POST_WEIGHTED_LENGTH_MAX,
    hashtagsOmitted: false,
  };
}
