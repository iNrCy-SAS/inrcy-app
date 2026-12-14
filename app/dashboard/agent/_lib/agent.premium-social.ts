import { isSnapchatStoryCaptionValid } from "@/lib/premiumSocialPolicy";
import { getBoosterPublicationTextPreview } from "@/lib/boosterPublicationTextPreview";
import type { BoosterCtaContext, BoosterPostLike } from "@/lib/boosterCta";

export type SnapchatMode = "story" | "spotlight";

export function readSnapchatMode(payload?: Record<string, unknown> | null): SnapchatMode {
  const nested = payload?.publishPayload as Record<string, unknown> | undefined;
  return (payload?.snapchatMode ?? nested?.snapchatMode) === "spotlight" ? "spotlight" : "story";
}

export function applySnapchatMode(payload: Record<string, unknown>, snapchatMode: SnapchatMode) {
  const nested = payload.publishPayload;
  return {
    ...payload, snapchatMode,
    ...(nested && typeof nested === "object" ? { publishPayload: { ...nested, snapchatMode } } : {}),
  };
}

export function readDailymotionAudience(payload?: Record<string, unknown> | null): boolean | undefined {
  const nested = payload?.publishPayload as Record<string, unknown> | undefined;
  const value = payload?.dailymotionForKids ?? nested?.dailymotionForKids;
  return typeof value === "boolean" ? value : undefined;
}

export function applyDailymotionAudience(payload: Record<string, unknown>, dailymotionForKids: boolean) {
  const nested = payload.publishPayload;
  return {
    ...payload, dailymotionForKids,
    ...(nested && typeof nested === "object" ? { publishPayload: { ...nested, dailymotionForKids } } : {}),
  };
}

export function reviewSocialCaption(channel: string | null, draft: Partial<BoosterPostLike> & { body: string },
  context: BoosterCtaContext, snapchatMode: SnapchatMode) {
  if (channel !== "snapchat" && channel !== "bluesky" && channel !== "dailymotion") return null;
  const { text, count, max } = getBoosterPublicationTextPreview(channel, { ...draft, content: draft.body }, context, { snapchatMode });
  if (channel === "dailymotion") {
    const title = String(draft.title || "").trim();
    const invalid = !title || Array.from(title).length > 255 || count > max;
    const hint = !title ? "dailymotion_title_required" : "dailymotion_format_hint";
    return { count, max, invalid, hint } as const;
  }
  const story = channel === "snapchat" && snapchatMode === "story";
  const invalid = (story ? !isSnapchatStoryCaptionValid(text) : count > max) ||
    (channel === "bluesky" && new TextEncoder().encode(text).length > 3000);
  const hint = channel === "bluesky" ? "bluesky_format_hint" : story ? "snapchat_caption_hint" : "snapchat_spotlight_hint";
  return { count, max, invalid, hint } as const;
}
