import type { PremiumSocialPublishInput, PremiumSocialChannel } from "./premiumSocialTypes.ts";

export function isActivePremiumContract(row: Record<string, unknown> | null, now = Date.now()): boolean {
  if (!row || row.status !== "active" || !/^(?:inrcy[- _])?premium$/i.test(String(row.plan || "").trim())) return false;
  const start = row.start_date == null ? -Infinity : Date.parse(String(row.start_date));
  const end = row.end_date == null ? Infinity : Date.parse(String(row.end_date).replace(/^(\d{4}-\d{2}-\d{2})$/, "$1T23:59:59.999Z"));
  return start <= now && end >= now;
}

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
// Story captions are rendered as an overlay. Spotlight descriptions are separate metadata.
export function isSnapchatStoryCaptionValid(text: string): boolean {
  const caption = text.trim().normalize("NFC");
  return Array.from(caption).length <= 250 &&
    !/[^\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Nd}\p{P}\p{Zs}]/u.test(caption) &&
    !/[\p{Extended_Pictographic}\p{Regional_Indicator}]/u.test(caption);
}

export function validatePremiumSocialPost(channel: PremiumSocialChannel, input: PremiumSocialPublishInput) {
  const count = input.mediaUrls.length;
  let text = input.text.trim();
  if (channel === "bluesky" && input.link && !text.includes(input.link)) text = [text, input.link].filter(Boolean).join("\n\n");
  if (input.mediaUrls.some(url => !url?.trim()) || (input.mediaKind === "none") !== (count === 0)) return "invalid_media";
  if (channel === "bluesky") {
    if (!text && !count && !input.link) return "bluesky_empty_post";
    if (count > (input.mediaKind === "video" ? 1 : 4)) return "bluesky_media_limit";
    if (new TextEncoder().encode(text).length > 3000 || [...segmenter.segment(text)].length > 300) return "bluesky_text_limit";
  } else if (channel === "dailymotion") {
    if (count !== 1 || input.mediaKind !== "video") return "dailymotion_video_required";
    if (typeof input.dailymotionForKids !== "boolean") return "dailymotion_audience_required";
    const title = input.title?.trim() || "";
    if (!title || Array.from(title).length > 255) return "dailymotion_title_invalid";
    if (Array.from(text).length > 3000) return "dailymotion_text_limit";
  } else {
    if (count !== 1) return "snapchat_single_media_required";
    if (input.format === "spotlight") {
      if (input.mediaKind !== "video") return "snapchat_spotlight_video_required";
      if (Array.from(text).length > 160) return "snapchat_spotlight_text_limit";
    } else if (!isSnapchatStoryCaptionValid(text)) return "snapchat_story_caption_invalid";
  }
  return null;
}
