import { normalizeChannelPublicUrl } from "./channelPublicUrl.ts";
import { hasPremiumDashboardAccess, type DashboardEdition } from "./dashboardEdition.ts";

export const BADGE_LINK_GROUPS = {
  popular: ["whatsapp", "telegram", "calendar", "shop", "globe", "link", "video", "message", "map", "star"],
  web: ["app", "apple", "android", "download", "qrcode", "portfolio", "blog", "document", "gallery", "news"],
  wallet: ["wallet", "card", "paypal", "gift", "ticket", "store", "delivery", "reservation", "menu", "reviews"],
  social: ["network", "discord", "messenger", "signal", "linktree", "music", "podcast", "play", "live", "headphones"],
} as const;
export const INR_BADGE_LINK_ICONS = Object.values(BADGE_LINK_GROUPS).flat();
export type InrBadgeLinkIcon = typeof INR_BADGE_LINK_ICONS[number];
export type InrBadgeLink = { label: string; url: string; icon: InrBadgeLinkIcon; enabled: boolean };
export const MAX_BADGE_LINKS = 10;
export const MAX_BADGE_LINK_LABEL = 40;
export const MAX_BADGE_LINK_URL = 2048;

export function inrBadgeLinkIconSrc(icon: InrBadgeLinkIcon) {
  return "/icons/badge-links/" + icon + ".svg";
}

// Public shortcuts only. Never fetch the user's URL or use it to load an icon.
function linkDestination(input: string, icon: InrBadgeLinkIcon) {
  let raw = input.trim();
  if (icon === "whatsapp" && /^\+[1-9][\d ().-]+$/.test(raw)) {
    const number = raw.replace(/\D/g, "");
    if (number.length < 7 || number.length > 15) return null;
    raw = "https://wa.me/" + number;
  }
  if (!raw || raw.length > MAX_BADGE_LINK_URL || /[\s\\\p{Cc}\p{Bidi_Control}]/u.test(raw) || raw.startsWith("/")) return null;
  const url = /^https:\/\//i.test(raw) ? raw : "https://" + raw;
  if (!normalizeChannelPublicUrl("site_web", url).ok || !/^https:\/\/[^/?#@]+(?:[/?#]|$)/i.test(url)) return null;
  // Retain meaningful fragments, trailing slashes and the original query order.
  const parsed = new URL(url);
  if (parsed.href.length > MAX_BADGE_LINK_URL || parsed.port) return null;
  const host = parsed.hostname;
  if (icon === "paypal" && !["paypal.com", "paypal.me"].some(domain => host === domain || host.endsWith("." + domain))) return null;
  if (icon === "whatsapp" && host !== "wa.me" && host !== "whatsapp.com" && !host.endsWith(".whatsapp.com")) return null;
  if (icon === "telegram" && !["t.me", "telegram.me", "telegram.org", "web.telegram.org"].includes(host)) return null;
  return parsed.href;
}

export function parseInrBadgeLinks(value: unknown): InrBadgeLink[] | null {
  if (!Array.isArray(value) || value.length > MAX_BADGE_LINKS) return null;
  const links: InrBadgeLink[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item) || Object.keys(item).length !== 4) return null;
    const { label, url, icon, enabled } = item;
    if (typeof label !== "string" || !label.trim() || label.trim().length > MAX_BADGE_LINK_LABEL ||
        /[\p{Cc}\p{Bidi_Control}]/u.test(label) || typeof url !== "string" ||
        !INR_BADGE_LINK_ICONS.includes(icon) || typeof enabled !== "boolean") return null;
    const destination = linkDestination(url, icon);
    if (!destination || links.some(link => link.url === destination)) return null;
    links.push({ label: label.trim(), url: destination, icon, enabled });
  }
  return links;
}

export function visibleInrBadgeLinks(value: unknown, edition: DashboardEdition): InrBadgeLink[] {
  return hasPremiumDashboardAccess(edition) ? (parseInrBadgeLinks(value) ?? []).filter(link => link.enabled) : [];
}
