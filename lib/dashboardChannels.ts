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

export const DASHBOARD_CHANNEL_LABELS: Record<DashboardChannelKey, string> = {
  site_web: 'Site Web',
  gmb: 'Google Business Profile',
  facebook: 'Facebook',
  instagram: 'Instagram',
  threads: 'Threads',
  bluesky: 'Bluesky',
  dailymotion: 'Dailymotion',
  snapchat: 'Snapchat',
  linkedin: 'LinkedIn',
  tiktok: 'TikTok',
  youtube_shorts: 'YouTube',
  pinterest: 'Pinterest',
  x: 'X',
};

export function isDashboardChannelKey(value: unknown): value is DashboardChannelKey {
  return typeof value === 'string' && DASHBOARD_CHANNEL_KEYS.includes(value as DashboardChannelKey);
}
