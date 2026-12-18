export const PREMIUM_SOCIAL_CHANNELS = ["bluesky", "snapchat", "dailymotion"] as const;
export type PremiumSocialChannel = (typeof PREMIUM_SOCIAL_CHANNELS)[number];
export function isPremiumSocialChannel(value: unknown): value is PremiumSocialChannel {
  return value === "bluesky" || value === "snapchat" || value === "dailymotion";
}

/** Provider grouping and plan entitlement are separate. Bluesky is included on every plan. */
export function requiresPremiumSocialAccess(channel: unknown): channel is "snapchat" | "dailymotion" {
  return channel === "snapchat" || channel === "dailymotion";
}

export interface PremiumSocialPublishInput {
  accountId: string;
  text: string;
  title?: string;
  dailymotionForKids?: boolean;
  mediaUrls: string[];
  mediaKind: "none" | "image" | "video";
  link?: string;
  language?: string;
  format?: "story" | "spotlight";
  idempotencyKey?: string;
  altTexts?: string[];
}
export interface PremiumSocialPublishResult {
  externalId: string;
  url?: string | null;
  externalIds?: string[];
  status?: "published" | "processing";
}
export interface PremiumSocialConnection {
  connected: boolean;
  configured: boolean;
  label?: string | null;
  url?: string | null;
  needsReconnect?: boolean;
}
export interface PremiumSocialStats {
  views?: number;
  likes?: number;
  replies?: number;
  shares?: number;
  clicks?: number;
  quotes?: number;
}
