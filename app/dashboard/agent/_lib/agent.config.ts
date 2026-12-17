import { DASHBOARD_CACHE_KEYS } from "@/lib/dashboardCacheKeys";
import type { CSSProperties } from "react";
import {
  INR_MEDIA_IMAGE_MAX_BYTES,
  INR_MEDIA_VIDEO_SOURCE_MAX_BYTES,
} from "@/lib/mediaRules";
import type { DisplayKey as BoosterDisplayKey } from "../../booster/publier/publishModal.shared";
import {
  INR_AGENT_STUDIO_MEDIA_PREFERENCE_DEFAULT,
  type InrAgentChannel,
  type InrAgentTheme,
} from "@/lib/inrAgentSettings";
import type { InrAgentActionStatus } from "@/lib/inrAgentActions";
import type {
  Automation,
  AutomationConfig,
  AutomationKey,
  AutomationSettingsOptions,
  ChannelKey,
} from "./agent.types";

export const AGENT_MEDIA_MAX_IMAGE_BYTES = INR_MEDIA_IMAGE_MAX_BYTES;

export const AGENT_MEDIA_MAX_VIDEO_BYTES = INR_MEDIA_VIDEO_SOURCE_MAX_BYTES;

export const ROBOT_SRC = "/agent/inr-agent-robot-cutout.webp";

export const channelOptions: Record<ChannelKey, { name: string; src: string }> = {
  siteWeb: { name: "Site Web", src: "/icons/site-web.jpg" },
  gmb: { name: "Google Business", src: "/icons/google.jpg" },
  inrSearch: { name: "iNr'Search", src: "/icons/inr-search-bubble-128.png" },
  facebook: { name: "Facebook", src: "/icons/facebook.png" },
  instagram: { name: "Instagram", src: "/icons/instagram.jpg" },
  threads: { name: "Threads", src: "/icons/threads.svg" },
  snapchat: { name: "Snapchat", src: "/icons/snapchat.svg" },
  bluesky: { name: "Bluesky", src: "/icons/bluesky.svg" },
  dailymotion: { name: "Dailymotion", src: "/icons/dailymotion.svg" },
  linkedin: { name: "LinkedIn", src: "/icons/linkedin.png" },
  tiktok: { name: "TikTok", src: "/icons/tiktok.png" },
  youtube: { name: "YouTube", src: "/icons/youtube-shorts.png" },
  pinterest: { name: "Pinterest", src: "/icons/pinterest-logo-128.png" },
  mails: { name: "Mails", src: "/icons/mails-inrcy-dashboard-v2.png" },
  x: { name: "X", src: "/icons/x.svg" },
};

export const statsRubriqueOptions: Record<
  string,
  { name: string; src: string; channelKey?: ChannelKey }
> = {
  "Vue globale": { name: "Vue globale", src: "/icons/stats-global.svg" },
  iNrBadge: { name: "iNrBadge", src: "/icons/inrbadge-dashboard.png" },
  Mails: {
    name: "Mails",
    src: "/icons/mails-inrcy-dashboard-v2.png",
    channelKey: "mails",
  },

  "Site Web": {
    name: "Site Web",
    src: "/icons/site-web.jpg",
    channelKey: "siteWeb",
  },
  "Google Business": {
    name: "Google Business",
    src: "/icons/google.jpg",
    channelKey: "gmb",
  },
  "iNr'Search": {
    name: "iNr'Search",
    src: "/icons/inr-search-bubble-128.png",
    channelKey: "inrSearch",
  },
  Facebook: {
    name: "Facebook",
    src: "/icons/facebook.png",
    channelKey: "facebook",
  },
  Instagram: {
    name: "Instagram",
    src: "/icons/instagram.jpg",
    channelKey: "instagram",
  },
  Threads: { name: "Threads", src: "/icons/threads.svg", channelKey: "threads" },
  Snapchat: { name: "Snapchat", src: "/icons/snapchat.svg", channelKey: "snapchat" },
  Bluesky: { name: "Bluesky", src: "/icons/bluesky.svg", channelKey: "bluesky" },
  Dailymotion: { name: "Dailymotion", src: "/icons/dailymotion.svg", channelKey: "dailymotion" },
  LinkedIn: {
    name: "LinkedIn",
    src: "/icons/linkedin.png",
    channelKey: "linkedin",
  },
  TikTok: { name: "TikTok", src: "/icons/tiktok.png", channelKey: "tiktok" },
  YouTube: {
    name: "YouTube",
    src: "/icons/youtube-shorts.png",
    channelKey: "youtube",
  },
  Pinterest: { name: "Pinterest", src: "/icons/pinterest-logo-128.png", channelKey: "pinterest" },
};

export const channelOrder: ChannelKey[] = [
  "siteWeb",
  "gmb",
  "inrSearch",
  "facebook",
  "instagram",
  "threads",
  "snapchat",
  "bluesky",
  "dailymotion",
  "linkedin",
  "tiktok",
  "youtube",
  "pinterest",
  "mails",
  "x",
];

export const channelOrderRank = Object.fromEntries(
  channelOrder.map((channel, index) => [channel, index]),
) as Record<ChannelKey, number>;

export const apiChannelToUi: Record<string, ChannelKey> = {
  site_web: "siteWeb",
  siteWeb: "siteWeb",
  inr_search: "inrSearch",
  inrSearch: "inrSearch",
  gmb: "gmb",
  google_business: "gmb",
  facebook: "facebook",
  instagram: "instagram",
  threads: "threads",
  snapchat: "snapchat",
  bluesky: "bluesky",
  dailymotion: "dailymotion",
  linkedin: "linkedin",
  x: "x",
  twitter: "x",
  twitter_x: "x",
  x_twitter: "x",
  tiktok: "tiktok",
  youtube: "youtube",
  pinterest: "pinterest",
  youtube_shorts: "youtube",
  mails: "mails",
  mail: "mails",
};

export const channelPayloadKeys: Record<ChannelKey, string[]> = {
  siteWeb: ["site_web", "siteWeb"],
  inrSearch: ["inr_search", "inrSearch"],
  gmb: ["gmb", "google_business"],
  facebook: ["facebook"],
  instagram: ["instagram"],
  threads: ["threads"],
  snapchat: ["snapchat"],
  bluesky: ["bluesky"],
  dailymotion: ["dailymotion"],
  linkedin: ["linkedin"],
  x: ["x", "twitter", "twitter_x", "x_twitter"],
  tiktok: ["tiktok"],
  youtube: ["youtube_shorts", "youtube"],
  pinterest: ["pinterest"],
  mails: ["mails", "mail"],
};

export const agentChannelToBoosterDisplay: Partial<
  Record<ChannelKey, BoosterDisplayKey>
> = {
  siteWeb: "site_web",
  inrSearch: "inr_search",
  gmb: "gmb",
  facebook: "facebook",
  instagram: "instagram",
  threads: "threads",
  snapchat: "snapchat",
  bluesky: "bluesky",
  dailymotion: "dailymotion",
  linkedin: "linkedin",
  x: "x",
  tiktok: "tiktok",
  youtube: "youtube_shorts",
  pinterest: "pinterest",
};

export const pendingActionStatuses = new Set<InrAgentActionStatus>([
  "prepared",
  "pending_validation",
  "pending",
]);

export const weekDays = [
  "Lundi",
  "Mardi",
  "Mercredi",
  "Jeudi",
  "Vendredi",
  "Samedi",
  "Dimanche",
];

export const hourOptions = [
  "00:00",
  "00:30",
  "01:00",
  "01:30",
  "02:00",
  "02:30",
  "03:00",
  "03:30",
  "04:00",
  "04:30",
  "05:00",
  "05:30",
  "06:00",
  "06:30",
  "07:00",
  "07:30",
  "08:00",
  "08:30",
  "09:00",
  "09:30",
  "10:00",
  "10:30",
  "11:00",
  "11:30",
  "12:00",
  "12:30",
  "13:00",
  "13:30",
  "14:00",
  "14:30",
  "15:00",
  "15:30",
  "16:00",
  "16:30",
  "17:00",
  "17:30",
  "18:00",
  "18:30",
  "19:00",
  "19:30",
  "20:00",
  "20:30",
  "21:00",
  "21:30",
  "22:00",
  "22:30",
  "23:00",
  "23:30",
];

export const settingsOptions: Record<AutomationKey, AutomationSettingsOptions> = {
  publish: {
    frequency: [
      { value: "daily", label: "Publier tous les jours" },
      { value: "weekly", label: "1 fois par semaine" },
      { value: "twice_weekly", label: "2 fois par semaine" },
      { value: "three_times_weekly", label: "3 fois par semaine" },
      { value: "five_times_weekly", label: "5 fois par semaine" },
      { value: "monthly", label: "1 fois par mois" },
      { value: "biweekly", label: "2 fois par mois" },
      { value: "three_times_monthly", label: "3 fois par mois" },
    ],
    validation: [
      { value: "admin_automatic_publish", label: "Publier sans validation préalable" },
      {
        value: "notify_before_validation",
        label: "Notification avant validation",
      },
    ],
  },
  grow: {
    frequency: [
      { value: "weekly", label: "1 fois par semaine" },
      { value: "twice_weekly", label: "2 fois par semaine" },
      { value: "three_times_weekly", label: "3 fois par semaine" },
      { value: "monthly", label: "1 fois par mois" },
      { value: "biweekly", label: "2 fois par mois" },
      { value: "three_times_monthly", label: "3 fois par mois" },
      { value: "one_off", label: "Campagne ponctuelle" },
    ],
    validation: [
      {
        value: "validation_required",
        label: "Validation obligatoire avant envoi",
      },
      { value: "draft_only", label: "Préparer en brouillon" },
      {
        value: "notify_before_validation",
        label: "Notification avant validation",
      },
    ],
  },
  loyalty: {
    frequency: [
      { value: "weekly", label: "1 fois par semaine" },
      { value: "twice_weekly", label: "2 fois par semaine" },
      { value: "three_times_weekly", label: "3 fois par semaine" },
      { value: "monthly", label: "1 fois par mois" },
      { value: "biweekly", label: "2 fois par mois" },
      { value: "three_times_monthly", label: "3 fois par mois" },
      { value: "quarterly", label: "Chaque trimestre" },
    ],
    validation: [
      {
        value: "validation_required",
        label: "Validation obligatoire avant envoi",
      },
      { value: "draft_only", label: "Préparer en brouillon" },
      {
        value: "notify_before_validation",
        label: "Notification avant validation",
      },
    ],
  },
  stats: {
    frequency: [
      { value: "weekly", label: "Chaque semaine" },
      { value: "twice_weekly", label: "2 fois par semaine" },
      { value: "three_times_weekly", label: "3 fois par semaine" },
      { value: "monthly", label: "Chaque mois" },
      { value: "biweekly", label: "Tous les 15 jours" },
      { value: "three_times_monthly", label: "3 fois par mois" },
      { value: "quarterly", label: "Chaque trimestre" },
    ],
    validation: [
      { value: "automatic_report", label: "Bilan automatique sans validation" },
    ],
  },
};

export const automations: Automation[] = [
  {
    key: "publish",
    title: "Publier",
    shortTitle: "Publier",
    iconLabel: "Visibilité",
    settingsTitle: "Réglages — Publier",
    availableThemes: [
      "Conseils",
      "Réalisations",
      "Offres",
      "Actualités",
      "Coulisses",
      "Avis clients",
      "Services",
      "Questions fréquentes",
      "Recrutement",
    ],
    availableChannels: [

      "siteWeb",
      "gmb",
      "inrSearch",
      "facebook",
      "instagram",
      "threads",
      "snapchat",
      "bluesky",
      "dailymotion",
      "linkedin",
      "tiktok",
      "youtube",
      "pinterest",
      "x",
    ],
  },
  {
    key: "grow",
    title: "Propulser",
    shortTitle: "Propulser",
    iconLabel: "Acquisition",
    settingsTitle: "Réglages — Propulser",
    availableThemes: ["Valoriser", "Récolter", "Offrir"],
    availableChannels: ["mails"],
  },
  {
    key: "loyalty",
    title: "Fidéliser",
    shortTitle: "Fidéliser",
    iconLabel: "Relation",
    settingsTitle: "Réglages — Fidéliser",
    availableThemes: ["Informer", "Enquêter", "Suivre"],
    availableChannels: ["mails"],
  },
  {
    key: "stats",
    title: "Statistiques",
    shortTitle: "Stats",
    iconLabel: "Pilotage",
    settingsTitle: "Réglages — Statistiques",
    availableThemes: [
      "Vue globale",
      "iNrBadge",
      "Mails",

      "Site Web",
      "Google Business",
      "Facebook",
      "Instagram",
      "Threads",
      "Snapchat",
      "Bluesky",
      "Dailymotion",
      "LinkedIn",
      "TikTok",
      "YouTube",
      "Pinterest",
    ],
    availableChannels: [],
  },
];

export const robotStepsByAutomation: Record<AutomationKey, [string, string, string]> =
  {
    publish: [
      "J’analyse votre activité",
      "Je prépare une publication",
      "Vous validez avant publication",
    ],
    grow: [
      "J’identifie une opportunité",
      "Je prépare une campagne Propulser",
      "Vous validez avant envoi",
    ],
    loyalty: [
      "J’analyse vos contacts",
      "Je prépare une campagne Fidéliser",
      "Vous validez avant envoi",
    ],
    stats: [
      "J’analyse vos statistiques",
      "Je prépare le bilan PDF",
      "Je vous envoie le rapport",
    ],
  };

export const defaultConfigs: Record<AutomationKey, AutomationConfig> = {
  publish: {
    enabled: false,
    publicationsPerDay: 1,
    frequency: "1 fois par semaine",
    day: "Lundi",
    time: "09:00",
    scheduleSlots: [
      { day: "Lundi", time: "09:00" },
      { day: "Jeudi", time: "09:00" },
    ],
    monthDays: [10],
    channels: [

      "siteWeb",
      "gmb",
      "inrSearch",
      "facebook",
      "instagram",
      "threads",
      "linkedin",
      "tiktok",
      "youtube",
      "pinterest",
      "x",
    ],
    themes: [
      "Conseils",
      "Réalisations",
      "Offres",
      "Actualités",
      "Coulisses",
      "Avis clients",
      "Services",
      "Questions fréquentes",
      "Recrutement",
    ],
    validation: "Notification avant validation",
    source: "Contenus déjà publiés + canaux Booster / Publier connectés",
    signatureAutomatic: true,
    preferredMediaSource: "media_library",
    publicationMediaTypes: { singleImage: true, video: false, carousel: false },
    studioMediaPreferencePercent: INR_AGENT_STUDIO_MEDIA_PREFERENCE_DEFAULT,
    planningHorizonDays: 15,
    publicationIdeas: [],
  },
  grow: {
    enabled: false,
    frequency: "2 fois par mois",
    day: "Mercredi",
    time: "10:00",
    scheduleSlots: [
      { day: "Mercredi", time: "10:00" },
      { day: "Samedi", time: "10:00" },
    ],
    monthDays: [10, 20],
    channels: ["mails"],
    themes: ["Valoriser", "Récolter", "Offrir"],
    validation: "Validation obligatoire avant envoi",
    source: "Publications déjà faites + rubriques Propulser",
    signatureAutomatic: true,
    preferredMediaSource: "media_library",
    publicationMediaTypes: { singleImage: true, video: false, carousel: false },
    studioMediaPreferencePercent: INR_AGENT_STUDIO_MEDIA_PREFERENCE_DEFAULT,
    planningHorizonDays: 15,
    publicationIdeas: [],
  },
  loyalty: {
    enabled: false,
    frequency: "1 fois par mois",
    day: "Vendredi",
    time: "09:30",
    scheduleSlots: [
      { day: "Vendredi", time: "09:30" },
      { day: "Lundi", time: "09:30" },
    ],
    monthDays: [10],
    channels: ["mails"],
    themes: ["Informer", "Enquêter", "Suivre"],
    validation: "Validation obligatoire avant envoi",
    source: "Publications déjà faites + rubriques Fidéliser",
    signatureAutomatic: true,
    preferredMediaSource: "media_library",
    publicationMediaTypes: { singleImage: true, video: false, carousel: false },
    studioMediaPreferencePercent: INR_AGENT_STUDIO_MEDIA_PREFERENCE_DEFAULT,
    planningHorizonDays: 15,
    publicationIdeas: [],
  },
  stats: {
    enabled: false,
    frequency: "Chaque semaine",
    day: "Lundi",
    time: "08:30",
    scheduleSlots: [
      { day: "Lundi", time: "08:30" },
      { day: "Jeudi", time: "08:30" },
    ],
    monthDays: [10],
    channels: [],
    themes: [
      "Vue globale",
      "Google Business",
      "Facebook",
      "Instagram",
      "Threads",
      "LinkedIn",
      "Pinterest",
    ],
    validation: "Bilan automatique",
    source: "Rubriques iNr’Stats connectées",
    signatureAutomatic: true,
    preferredMediaSource: "media_library",
    publicationMediaTypes: { singleImage: true, video: false, carousel: false },
    studioMediaPreferencePercent: INR_AGENT_STUDIO_MEDIA_PREFERENCE_DEFAULT,
    planningHorizonDays: 15,
    publicationIdeas: [],
  },
};

export const channelToApi: Record<ChannelKey, InrAgentChannel> = {
  siteWeb: "site_web",
  gmb: "gmb",
  inrSearch: "inr_search",
  facebook: "facebook",
  instagram: "instagram",
  threads: "threads",
  snapchat: "snapchat",
  bluesky: "bluesky",
  dailymotion: "dailymotion",
  linkedin: "linkedin",
  x: "x",
  tiktok: "tiktok",
  youtube: "youtube",
  pinterest: "pinterest",
  mails: "mails",
};

export const apiToChannel = Object.fromEntries(
  Object.entries(channelToApi).map(([uiKey, apiKey]) => [apiKey, uiKey]),
) as Record<InrAgentChannel, ChannelKey>;

export const agentPublishChannelToBoosterChannel: Record<string, string> = {
  siteWeb: "site_web",
  site_web: "site_web",
  inrSearch: "inr_search",
  inr_search: "inr_search",
  gmb: "gmb",
  google_business: "gmb",
  facebook: "facebook",
  instagram: "instagram",
  threads: "threads",
  snapchat: "snapchat",
  bluesky: "bluesky",
  dailymotion: "dailymotion",
  linkedin: "linkedin",
  x: "x",
  twitter: "x",
  twitter_x: "x",
  x_twitter: "x",
  tiktok: "tiktok",
  youtube: "youtube_shorts",
  youtube_shorts: "youtube_shorts",
  pinterest: "pinterest",
};

export const DASHBOARD_CHANNEL_STATE_CACHE_KEY = DASHBOARD_CACHE_KEYS.channelState;

export const INR_AGENT_VIEW_CACHE_KEY = "inrcy_agent_view_cache_v1";

export const INR_AGENT_VIEW_CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export const themeToApi: Record<string, InrAgentTheme> = {
  Conseils: "conseils",
  Réalisations: "realisations",
  Offres: "offres",
  Actualités: "actualites",
  Coulisses: "coulisses",
  "Avis clients": "temoignages",
  Services: "services",
  "Questions fréquentes": "faq",
  Recrutement: "recrutement",
  Valoriser: "valoriser",
  Récolter: "recolter",
  Offrir: "offrir",
  Informer: "informer",
  Enquêter: "enqueter",
  Suivre: "suivre",
  "Vue globale": "vue_globale",
  iNrBadge: "inrbadge",
  Mails: "mails",

  "Site Web": "site_web",
  "iNr'Search": "inr_search",
  "Google Business": "gmb",
  Facebook: "facebook",
  Instagram: "instagram",
  Threads: "threads",
  Snapchat: "snapchat",
  Bluesky: "bluesky",
  Dailymotion: "dailymotion",
  LinkedIn: "linkedin",
  TikTok: "tiktok",
  YouTube: "youtube",
  Pinterest: "pinterest",
};

export const apiToTheme = Object.fromEntries(
  Object.entries(themeToApi).map(([label, apiKey]) => [apiKey, label]),
) as Record<InrAgentTheme, string>;

export const dayToApi: Record<string, number> = {
  Lundi: 1,
  Mardi: 2,
  Mercredi: 3,
  Jeudi: 4,
  Vendredi: 5,
  Samedi: 6,
  Dimanche: 0,
};

export const apiToDay: Record<number, string> = {
  0: "Dimanche",
  1: "Lundi",
  2: "Mardi",
  3: "Mercredi",
  4: "Jeudi",
  5: "Vendredi",
  6: "Samedi",
};

export const AGENT_RICH_TEXT_EDITOR_STYLE: CSSProperties = {
  width: "100%",
  maxHeight: "min(340px, 42vh)",
  overflowY: "auto",
};
