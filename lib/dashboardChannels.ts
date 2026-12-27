export const DASHBOARD_CHANNEL_KEYS = [
  'site_web',
  'gmb',
  'facebook',
  'instagram',
  'threads',
  'bluesky',
  'dailymotion',
  'snapchat',
  'linkedin',
  'tiktok',
  'youtube_shorts',
  'pinterest',
  'x',
] as const;

export type DashboardChannelKey = (typeof DASHBOARD_CHANNEL_KEYS)[number];

export function isDashboardChannelKey(value: unknown): value is DashboardChannelKey {
  return typeof value === 'string' && DASHBOARD_CHANNEL_KEYS.includes(value as DashboardChannelKey);
}
