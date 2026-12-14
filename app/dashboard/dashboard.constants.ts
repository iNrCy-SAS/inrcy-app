import siteWebBubbleIcon from "../../public/icons/site-web.jpg";
import facebookBubbleIcon from "../../public/icons/facebook.png";
import googleBusinessBubbleIcon from "../../public/icons/google.jpg";
import inrSearchBubbleIcon from "../../public/icons/inr-search-bubble-128.png";
import instagramBubbleIcon from "../../public/icons/instagram.jpg";
import linkedinBubbleIcon from "../../public/icons/linkedin.png";
import xBubbleIcon from "../../public/icons/x.svg";
import mailsBubbleIcon from "../../public/icons/mails-inrcy-dashboard-v2.png";
import tiktokBubbleIcon from "../../public/icons/tiktok.png";
import youtubeBubbleIcon from "../../public/icons/youtube-shorts.png";
import pinterestBubbleIcon from "../../public/icons/pinterest-logo-128.png";
import inrAgentBubbleIcon from "../../public/icons/inr-agent.png";
import inrBadgeBubbleIcon from "../../public/icons/inrbadge-dashboard.png";

import type { Module, GoogleSource } from "./dashboard.types";

export const MODULE_ICONS: Record<string, { src: string; alt: string }> = {
  site_web: { src: siteWebBubbleIcon.src, alt: "Site Web" },
  facebook: { src: facebookBubbleIcon.src, alt: "Facebook" },
  gmb: { src: googleBusinessBubbleIcon.src, alt: "Google Business" },
  inr_directory: { src: "/icons/inr-annuaire-logo-256.png", alt: "iNr’Annuaire" },
  inr_search: { src: inrSearchBubbleIcon.src, alt: "iNr'Search" },
  instagram: { src: instagramBubbleIcon.src, alt: "Instagram" },
  snapchat: { src: "/icons/snapchat.svg", alt: "Snapchat" },
  bluesky: { src: "/icons/bluesky.svg", alt: "Bluesky" },
  dailymotion: { src: "/icons/dailymotion.svg", alt: "Dailymotion" },
  threads: { src: "/icons/threads.svg", alt: "Threads" },
  linkedin: { src: linkedinBubbleIcon.src, alt: "LinkedIn" },
  x: { src: xBubbleIcon.src, alt: "X" },
  mails: { src: mailsBubbleIcon.src, alt: "Mails iNrCy" },
  tiktok: { src: tiktokBubbleIcon.src, alt: "TikTok" },
  youtube_shorts: { src: youtubeBubbleIcon.src, alt: "YouTube" },
  pinterest: { src: pinterestBubbleIcon.src, alt: "Pinterest" },
  inr_agent: { src: inrAgentBubbleIcon.src, alt: "iNr'Agent" },
  inrbadge: { src: inrBadgeBubbleIcon.src, alt: "iNr'Badge" },
};

export const DASHBOARD_BUBBLE_ICON_PRELOADS = Object.values(MODULE_ICONS).map((icon) => icon.src);

export const premiumSocialModules: Module[] = [
  {
    key: "snapchat",
    name: "Snapchat",
    description: "Publiez des Stories et des vidéos Spotlight",
    status: "available",
    accent: "orange",
    actions: [
      { key: "view", label: "Voir le profil", variant: "view", href: "#" },
      { key: "connect", label: "Configurer", variant: "connect" },
    ],
  },
  {
    key: "bluesky",
    name: "Bluesky",
    description: "Partagez vos actualités et vos idées",
    status: "available",
    accent: "cyan",
    actions: [
      { key: "view", label: "Voir le profil", variant: "view", href: "#" },
      { key: "connect", label: "Configurer", variant: "connect" },
    ],
  },
  {
    key: "dailymotion",
    name: "Dailymotion",
    description: "Diffusez vos vidéos sur votre chaîne",
    status: "available",
    accent: "cyan",
    actions: [
      { key: "view", label: "Voir le profil", variant: "view", href: "#" },
      { key: "connect", label: "Configurer", variant: "connect" },
    ],
  },
];

export const fluxModules: Module[] = [
  { key: "inr_directory", name: "iNr’Annuaire", description: "Votre entreprise visible sur inrcy.com", status: "available", accent: "purple", actions: [
    { key: "view", label: "Voir l’annuaire", variant: "view", href: "https://inrcy.com/annuaire/" },
    { key: "connect", label: "Configurer", variant: "connect", onClick: () => {} },
  ] },
  {
    key: "inrbadge",
    name: "iNr'Badge",
    description: "Mon entreprise en QR Code 🪪",
    status: "available",
    accent: "purple",
    actions: [
      { key: "view", label: "Voir mon badge", variant: "view", href: "#" },
      {
        key: "connect",
        label: "Configurer",
        variant: "connect",
        onClick: () => {},
      },
    ],
  },
  {
    key: "site_web",
    name: "Site Web",
    description: "Convertit vos visiteurs 💡",
    status: "available",
    accent: "pink",
    actions: [
      { key: "view", label: "Voir le site", variant: "view", href: "#" },
      {
        key: "ga4",
        label: "Connecter Google Analytics",
        variant: "connect",
        onClick: () => {},
      },
      {
        key: "gsc",
        label: "Connecter Search Console",
        variant: "connect",
        onClick: () => {},
      },
    ],
  },
  {
    key: "gmb",
    name: "Google Business",
    description: "Augmente les appels 📞",
    status: "available",
    accent: "orange",
    actions: [
      { key: "view", label: "Voir la page", variant: "view", href: "#" },
      {
        key: "connect",
        label: "Configurer",
        variant: "connect",
        onClick: () => {},
      },
    ],
  },
  {
    key: "inr_search",
    name: "iNr'Search",
    description: "Votre visibilité sur les moteurs IA 🤖",
    status: "available",
    accent: "cyan",
    actions: [
      { key: "view", label: "Voir ma page", variant: "view", href: "#" },
      {
        key: "connect",
        label: "Configurer",
        variant: "connect",
        onClick: () => {},
      },
    ],
  },
  {
    key: "facebook",
    name: "Facebook",
    description: "Crée de la demande 📈",
    status: "available",
    accent: "cyan",
    actions: [
      { key: "view", label: "Voir le compte", variant: "view", href: "#" },
      {
        key: "connect",
        label: "Connecter Facebook",
        variant: "connect",
        onClick: () => {},
      },
    ],
  },
  {
    key: "instagram",
    name: "Instagram",
    description: "Développe votre marque 📸",
    status: "available",
    accent: "pink",
    actions: [
      { key: "view", label: "Voir le compte", variant: "view", href: "#" },
      {
        key: "connect",
        label: "Connecter Instagram",
        variant: "connect",
        onClick: () => {},
      },
    ],
  },
  {
    key: "threads",
    name: "Threads",
    description: "Échangez avec votre communauté 💬",
    status: "available",
    accent: "cyan",
    actions: [
      { key: "view", label: "Voir le profil", variant: "view", href: "#" },
      { key: "connect", label: "Configurer", variant: "connect", onClick: () => {} },
    ],
  },
  {
    key: "linkedin",
    name: "LinkedIn",
    description: "Crédibilise votre expertise 💼",
    status: "available",
    accent: "cyan",
    actions: [
      { key: "view", label: "Voir le compte", variant: "view", href: "#" },
      {
        key: "connect",
        label: "Connecter LinkedIn",
        variant: "connect",
        onClick: () => {},
      },
    ],
  },
  {
    key: "tiktok",
    name: "TikTok",
    description: "Développe votre audience 🎬",
    status: "available",
    accent: "pink",
    actions: [
      { key: "view", label: "Voir le compte", variant: "view", href: "#" },
      {
        key: "connect",
        label: "Configurer",
        variant: "connect",
        onClick: () => {},
      },
    ],
  },
  {
    key: "youtube_shorts",
    name: "YouTube",
    description: "Diffuse en vidéo ▶️",
    status: "available",
    accent: "pink",
    actions: [
      {
        key: "view",
        label: "Voir la chaîne",
        variant: "view",
        href: "#",
      },
      {
        key: "connect",
        label: "Configurer",
        variant: "connect",
        onClick: () => {},
      },
    ],
  },
  {
    key: "pinterest",
    name: "Pinterest",
    description: "Inspire vos clients 📌",
    status: "available",
    accent: "pink",
    actions: [
      { key: "view", label: "Voir le compte", variant: "view", href: "#" },
      {
        key: "connect",
        label: "Configurer",
        variant: "connect",
        onClick: () => {},
      },
    ],
  },
  {
    key: "x",
    name: "X",
    description: "Publiez au rythme de l’actualité 📡",
    status: "available",
    accent: "cyan",
    actions: [
      { key: "view", label: "Voir le profil", variant: "view", href: "#" },
      {
        key: "connect",
        label: "Configurer",
        variant: "connect",
        onClick: () => {},
      },
    ],
  },
  {
    key: "mails",
    name: "Mails",
    description: "Diffuse à votre réseau ✉️",
    status: "available",
    accent: "cyan",
    actions: [
      {
        key: "view",
        label: "Ouvrir iNr\'Send",
        variant: "view",
        href: "/dashboard/mails",
      },
      {
        key: "connect",
        label: "Configurer",
        variant: "connect",
        onClick: () => {},
      },
    ],
  },

];

export const DRAWER_TITLES = {
  contact: "Nous contacter",
  compte: "Compte iNrCytizen",
  preferences: "Préférences générales",
  inrbadge: "Réglages iNr'Badge",
  abonnement: "Mon abonnement",
  factures: "Factures d’abonnement",
  legal: "Informations légales",
  rgpd: "Mes données (RGPD)",
  mails: "Réglages Mails",
  agenda: "Réglages iNr’Calendar",

  site_web: "Configuration — Site Web",
  instagram: "Configuration — Instagram",
  snapchat: "Configuration — Snapchat",
  bluesky: "Configuration — Bluesky",
  dailymotion: "Configuration — Dailymotion",
  threads: "Configuration — Threads",
  linkedin: "Configuration — LinkedIn",
  x: "Configuration — X",
  gmb: "Configuration — Google Business",
  inr_directory: "Configuration — iNr’Annuaire",
  inr_search: "Configuration — iNr'Search",
  facebook: "Configuration — Facebook",
  tiktok: "Configuration — TikTok",
  youtube_shorts: "Configuration — YouTube",
  pinterest: "Configuration — Pinterest",
  inertie: "Mon inertie",
  boutique: "Boutique",
  parrainage: "Parrainer avec iNrCy",
  notifications: "Notifications",
  documents: "Réglages par défaut",
} as const satisfies Record<string, string>;

export const DRAWER_PANELS = new Set(Object.keys(DRAWER_TITLES));
export const GOOGLE_SOURCES: readonly GoogleSource[] = [
  "site_web",
] as const;
