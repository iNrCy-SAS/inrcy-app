import { normalizeChannelPublicUrl } from "../channelPublicUrl";
import type { SiteGeneratedProject } from "./generationContracts";

const networks = {
  instagram: "Instagram",
  facebook: "Facebook",
  linkedin: "LinkedIn",
  youtube_shorts: "YouTube",
  pinterest: "Pinterest",
  tiktok: "TikTok",
  threads: "Threads",
  x: "X",
  gmb: "Google Maps",
} as const;

export type SiteNetwork = keyof typeof networks;
export type SiteSocialLink = { channel: SiteNetwork; url: string };

const mapQueryKeys = ["api", "query", "query_place_id", "cid", "q", "place_id", "destination", "destination_place_id"];

function publicQueryKeys(channel: SiteNetwork, url: URL): readonly string[] {
  if (channel === "gmb") return mapQueryKeys;
  if (channel === "facebook" && url.pathname === "/profile.php") return ["id"];
  return [];
}

/** Project text and model output never supply these public destinations. */
export function siteSocialLinks(value: unknown): SiteSocialLink[] {
  if (!Array.isArray(value)) return [];
  const found = new Map<SiteNetwork, string>();
  for (const entry of value) {
    if (!entry || !Object.hasOwn(networks, entry.channel) || typeof entry.url !== "string" || entry.url.length > 2048) {
      continue;
    }
    const channel = entry.channel as SiteNetwork;
    const normalized = normalizeChannelPublicUrl(channel, entry.url);
    if (!normalized.ok || found.has(channel)) continue;

    const url = new URL(normalized.url);
    url.protocol = "https:";
    const allowed = publicQueryKeys(channel, url);
    for (const key of [...url.searchParams.keys()]) {
      if (!allowed.includes(key)) url.searchParams.delete(key);
    }
    if (normalizeChannelPublicUrl(channel, url.href).ok) found.set(channel, url.href);
  }

  const links: SiteSocialLink[] = [];
  for (const channel of Object.keys(networks) as SiteNetwork[]) {
    const url = found.get(channel);
    if (url !== undefined) links.push({ channel, url });
  }
  return links;
}

const headings = {
  fr: "Retrouvez-nous en ligne",
  en: "Find us online",
  de: "Unsere Profile",
  es: "Encuéntranos en línea",
  it: "Seguici online",
  nl: "Vind ons online",
  pt: "Encontre-nos online",
  th: "ติดตามเราทางออนไลน์",
  zh: "关注我们的线上账号",
};

export function renderSiteSocialLinks(
  links: unknown,
  language: SiteGeneratedProject["language"],
  escape: (text: string) => string,
): string {
  const profiles = siteSocialLinks(links);
  if (!profiles.length) return "";

  const title = headings[language];
  const listStyle = "display:flex;flex-wrap:wrap;gap:.45rem 1rem;margin:.5rem 0 0;padding:0;list-style:none";
  const linkStyle = "display:inline-flex;align-items:center;gap:.3em;padding:.35em 0;color:inherit;text-decoration:underline;text-underline-offset:.2em";
  const items = profiles.map(({ channel, url }) =>
    `<li><a href="${escape(url)}" target="_blank" rel="noopener noreferrer" style="${linkStyle}">`
    + `${networks[channel]}<span aria-hidden="true">↗</span></a></li>`
  ).join("");
  return `<nav class="inrcy-social" aria-label="${title}"><strong>${title}</strong>`
    + `<ul style="${listStyle}">${items}</ul></nav>`;
}
