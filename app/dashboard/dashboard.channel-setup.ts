import { isChannelReleased } from "../../lib/socialChannelRelease.ts";
export const DASHBOARD_CHANNEL_SETUP = [
  // Les 14 canaux totalisent 100 %, classés par contribution décroissante.
  // Mails et les trois outils iNr représentent chacun 4 %.
  { key: "gmb", weight: 12, createHref: "https://business.google.com/create" },
  { key: "site_web", weight: 12, createHref: null },
  { key: "facebook", weight: 10, createHref: "https://www.facebook.com/pages/create" },
  { key: "instagram", weight: 10, createHref: "https://www.instagram.com/accounts/emailsignup/" },
  { key: "linkedin", weight: 10, createHref: "https://www.linkedin.com/company/setup/new/" },
  { key: "tiktok", weight: 6, createHref: "https://www.tiktok.com/signup" },
  { key: "youtube_shorts", weight: 6, createHref: "https://www.youtube.com/channel_switcher" },
  { key: "pinterest", weight: 6, createHref: "https://www.pinterest.com/business/create/" },
  { key: "x", weight: 6, createHref: "https://x.com/i/flow/signup" },
  { key: "threads", weight: 6, createHref: "https://www.threads.com" },
  { key: "mails", weight: 4, createHref: null },
  { key: "inr_search", weight: 4, createHref: null },
  { key: "inr_directory", weight: 4, createHref: null },
  { key: "inrbadge", weight: 4, createHref: null },
] as const;

export const PREMIUM_SOCIAL_CHANNELS = [
  { key: "snapchat", weight: 4, createHref: "https://accounts.snapchat.com/accounts/signup" },
  { key: "dailymotion", weight: 4, createHref: "https://www.dailymotion.com/" },
  { key: "bluesky", weight: 2, createHref: "https://bsky.app/" },
] as const;
const ALL_CHANNELS = [...DASHBOARD_CHANNEL_SETUP, ...PREMIUM_SOCIAL_CHANNELS] as const;

export function getDashboardChannelSetup(metaPilotEnabled = false, premiumSocialAccess = false, xChannelAccess = true, snapchatAccess = false) {
  const available = DASHBOARD_CHANNEL_SETUP.filter(({ key }) => (key !== "threads" || metaPilotEnabled) && (key !== "x" || xChannelAccess));
  const social = premiumSocialAccess ? PREMIUM_SOCIAL_CHANNELS.filter(({ key }) => isChannelReleased(key, snapchatAccess)) : [];
  // Les nouveaux canaux actifs prennent leurs points sur les cinq premiers.
  // Les points de X verrouillé reviennent à Google et au site. Threads conserve son poids réservé.
  const socialWeight = social.reduce((sum, channel) => sum + channel.weight, 0);
  const groupDiscount = socialWeight >= 6 ? 2 : 0;
  const xWeight = xChannelAccess ? 0 : DASHBOARD_CHANNEL_FORCE_BY_KEY.x;
  const leadDiscount = (socialWeight - 3 * groupDiscount - xWeight) / 2;
  return [
    ...available.map(channel => ({
      ...channel,
      weight: channel.weight === 12 ? 12 - leadDiscount : channel.weight === 10 ? 10 - groupDiscount : channel.weight,
    })),
    ...social,
  ];
}

export function getDashboardChannelPowerSetup(metaPilotEnabled = false, premiumSocialAccess = false, xChannelAccess = true, snapchatAccess = false) {
  return getDashboardChannelSetup(metaPilotEnabled, premiumSocialAccess, xChannelAccess, snapchatAccess).filter(channel => channel.weight > 0);
}

export type DashboardSetupChannelKey = (typeof ALL_CHANNELS)[number]["key"];

export const DASHBOARD_CHANNEL_POWER_SETUP = DASHBOARD_CHANNEL_SETUP.filter(
  (channel) => channel.weight > 0 && channel.key !== "threads",
);

export const DASHBOARD_CHANNEL_FORCE_BY_KEY: Readonly<Record<DashboardSetupChannelKey, number>> =
  Object.freeze(Object.fromEntries(
    ALL_CHANNELS.map((channel) => [channel.key, channel.weight]),
  ) as Record<DashboardSetupChannelKey, number>);

export const DASHBOARD_CHANNEL_CREATE_HREF_BY_KEY: Readonly<Record<DashboardSetupChannelKey, string | null>> =
  Object.freeze(Object.fromEntries(
    ALL_CHANNELS.map((channel) => [channel.key, channel.createHref]),
  ) as Record<DashboardSetupChannelKey, string | null>);
