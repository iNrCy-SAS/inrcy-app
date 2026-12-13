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
  tr: "Bizi takip edin",
  zh: "关注我们的线上账号",
};

// Inline glyphs keep these external links recognizable on the standalone static site.
// The accessible name is the adjacent network name, including when icons are hidden.
const marks: Record<SiteNetwork, string> = {
  instagram: '<rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4.3"/><circle cx="17.5" cy="6.8" r="1" fill="currentColor" stroke="none"/>',
  facebook: '<path fill="currentColor" stroke="none" d="M14 22v-9h3l.5-3.5H14V7.4c0-1 .4-1.6 1.7-1.6h2V2.6c-.7-.1-1.6-.2-2.8-.2-3 0-5.1 1.8-5.1 5.2v1.9H7V13h2.8v9z"/>',
  linkedin: '<circle cx="4.5" cy="5" r="1.6" fill="currentColor"/><path d="M4.5 9v11M9.8 9v11m0-7c.8-5.2 8.6-5.8 8.6 1v6" stroke-width="3.1"/>',
  youtube_shorts: '<rect x="2" y="5" width="20" height="14" rx="4"/><path fill="currentColor" stroke="none" d="m10 8.5 6 3.5-6 3.5z"/>',
  pinterest: '<path d="M8.2 21.2 11 10.1m-1 5.4c-2.3-2.7-.5-7.7 2-7.7 2.4 0 1.7 2.5.8 5-1.2 3.5 3.7 4.4 5.2.1 2.5-7.2-5.9-10.9-10.7-6.3-2 2-2.2 5.4-.7 7.3"/>',
  tiktok: '<path d="M14 3v12a4.5 4.5 0 1 1-4-4.5m4-7.5c.6 3.2 2.7 5.2 6 5.5" stroke-width="2.8"/>',
  threads: '<path d="M19.3 7.7C18 4.2 15.1 2.9 11.6 3 6.1 3.1 4 7.3 4 12.1c0 5.8 3.2 9 8.3 8.9 8.6-.1 10.4-10.4 2.4-11.4-4.8-.6-7.7 2.8-5.7 5.4 2.3 2.7 7.5.7 7-4.2-.3-3.2-3.4-4.6-5.8-2.7"/>',
  x: '<path d="m3.3 3.5 13.4 17h4L7.3 3.5zM20 3.5l-6.5 7.4m-3 3.5-6 6.1"/>',
  gmb: '<path d="M19 10c0 5.3-7 11-7 11s-7-5.7-7-11a7 7 0 0 1 14 0Z"/><circle cx="12" cy="10" r="2.5"/>',
};

export function renderSiteSocialLinks(
  links: unknown,
  language: SiteGeneratedProject["language"],
  escape: (text: string) => string,
): string {
  const profiles = siteSocialLinks(links);
  if (!profiles.length) return "";

  const title = headings[language];
  const navStyle = "grid-column:1/-1;min-width:0;width:100%;margin-block:.65rem;padding-block:1rem;border-block-start:1px solid currentColor";
  const listStyle = "display:flex;flex-wrap:wrap;gap:.4rem 1rem;margin:.5rem 0 0;padding:0;list-style:none";
  const linkStyle = "display:inline-flex;align-items:center;gap:.45em;min-height:44px;color:inherit;text-decoration:underline;text-underline-offset:.22em";
  const items = profiles.map(({ channel, url }) =>
    `<li><a href="${escape(url)}" target="_blank" rel="noopener noreferrer" style="${linkStyle}">`
    + `<svg aria-hidden="true" focusable="false" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="flex:none">${marks[channel]}</svg>`
    + `<span>${networks[channel]}</span></a></li>`
  ).join("");
  return `<nav class="inrcy-social" id="inrcy-social" aria-label="${title}" style="${navStyle}"><strong>${title}</strong>`
    + `<ul style="${listStyle}">${items}</ul></nav>`;
}
