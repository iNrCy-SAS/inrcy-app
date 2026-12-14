import { isChannelReleased } from "./socialChannelRelease.ts";
/** Apply the trusted account's channel rights to API payloads and older browser snapshots. */
export function isMetaPilotChannelVisible(channel: unknown, enabled: boolean, premiumSocialAccess = false, xChannelAccess = false, snapchatAccess = false): boolean {
  const key = String(channel || "").trim().toLowerCase().split(":", 1)[0];
  if (!isChannelReleased(key, snapchatAccess)) return false;
  if (key === "x" || key === "twitter" || key === "twitter_x" || key === "x_twitter") return xChannelAccess;
  if (key === "threads") return enabled;
  return premiumSocialAccess || (key !== "snapchat" && key !== "bluesky" && key !== "dailymotion");
}

function inaccessibleItem(item: unknown, enabled: boolean, premium: boolean, xChannelAccess: boolean, snapchatAccess: boolean): boolean {
  if (!item || typeof item !== "object" || Array.isArray(item)) return false;
  const row = item as Record<string, unknown>;
  const visible = (key: unknown) => isMetaPilotChannelVisible(key, enabled, premium, xChannelAccess, snapchatAccess);
  if (![row.channel, row.channel_key, row.targetKey, row.source, row.key].every(visible)) return true;
  const payload = row.payload && typeof row.payload === "object" ? row.payload as Record<string, unknown> : {};
  const channels = row.targetChannels ?? row.channels ?? payload.channels ?? payload.targetChannels;
  return Array.isArray(channels) && channels.length > 0 && !channels.some(visible);
}

export function filterMetaPilotItems<T>(items: readonly T[], enabled: boolean, premiumSocialAccess = false, xChannelAccess = false, snapchatAccess = false): T[] {
  return items.filter(item => !inaccessibleItem(item, enabled, premiumSocialAccess, xChannelAccess, snapchatAccess))
    .map(item => filterMetaPilotPayload(item, enabled, premiumSocialAccess, xChannelAccess, snapchatAccess));
}

export function filterMetaPilotPayload<T>(value: T, enabled: boolean, premiumSocialAccess = false, xChannelAccess = false, snapchatAccess = false): T {
  if (value === null || typeof value !== "object" ||
    (enabled && premiumSocialAccess && xChannelAccess && isChannelReleased("snapchat", snapchatAccess) && isChannelReleased("dailymotion"))) return value;
  const visible = (key: unknown) => isMetaPilotChannelVisible(key, enabled, premiumSocialAccess, xChannelAccess, snapchatAccess);
  if (Array.isArray(value)) {
    const clean = value.filter(item => visible(item) && !inaccessibleItem(item, enabled, premiumSocialAccess, xChannelAccess, snapchatAccess))
      .map(item => filterMetaPilotPayload(item, enabled, premiumSocialAccess, xChannelAccess, snapchatAccess));
    return clean.length === value.length && clean.every((item, index) => Object.is(value[index], item)) ? value : clean as T;
  }
  const entries = Object.entries(value as Record<string, unknown>);
  const clean = entries
    .filter(([key, item]) => {
      if (key === "x" && typeof item === "number") return true; // preserve media coordinates
      const field = /^(snapchat|bluesky|dailymotion|x|twitter)(?:[A-Z_])/.exec(key);
      return visible(field?.[1] ?? key);
    })
    .map(([key, item]) => [key, filterMetaPilotPayload(item, enabled, premiumSocialAccess, xChannelAccess, snapchatAccess)] as const);
  return clean.length === entries.length && clean.every(([, item], index) => Object.is(entries[index][1], item))
    ? value : Object.fromEntries(clean) as T;
}
