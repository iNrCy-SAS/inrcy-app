import { isChannelReleased } from "../socialChannelRelease.ts";
/** Remove unavailable providers even from cached payloads. Historical stats keep
 * X by default. Surfaces offering public links must supply the current X right. */
export function withoutThreadsData<T>(value: T, enabled: boolean, premiumSocialEnabled = true, xChannelAccess = true, snapchatAccess = false): T {
  const snapchat = premiumSocialEnabled && isChannelReleased("snapchat", snapchatAccess);
  const dailymotion = premiumSocialEnabled && isChannelReleased("dailymotion");
  if (enabled && snapchat && dailymotion && xChannelAccess) return value;
  const hidden = (key: unknown) => typeof key === "string" &&
    ((!snapchat && /^snapchat(?:$|[A-Z_])/.test(key)) ||
      (!dailymotion && /^dailymotion(?:$|[A-Z_])/.test(key)) ||
      (!enabled && /^threads(?:$|[A-Z_])/.test(key)) ||
      (!xChannelAccess && /^x(?:$|[A-Z_])/.test(key)) ||
      (!premiumSocialEnabled && /^bluesky(?:$|[A-Z_])/.test(key)));
  function strip(input: unknown): unknown {
    if (input === null || typeof input !== "object") return input;
    if (Array.isArray(input)) {
      return input.filter((item) => {
        if (!item || typeof item !== "object") return !hidden(item);
        const entry = item as Record<string, unknown>;
        return ![entry.key, entry.channel, entry.channel_key, entry.cube].some(hidden);
      }).map(strip);
    }
    return Object.fromEntries(Object.entries(input).filter(([key]) => !hidden(key))
      .map(([key, child]) => [key, strip(child)]));
  }
  return strip(value) as T;
}
