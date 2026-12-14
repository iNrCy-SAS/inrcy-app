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
  bluesky: "Bluesky", dailymotion: "Dailymotion",
  snapchat: "Snapchat",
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
  dailymotion: '<path fill="currentColor" stroke="none" d="M21.823 7.327a11.928 11.928 0 0 0-2.606-3.814 12.126 12.126 0 0 0-3.866-2.57A12.246 12.246 0 0 0 10.617 0H1.831a.602.602 0 0 0-.609.603v3.764c0 .162.064.312.179.426l4.164 4.123a.612.612 0 0 0 .439.177h4.56c.806 0 1.56.313 2.125.88.557.559.856 1.296.843 2.075-.029 1.571-1.343 2.849-2.931 2.849h-6.74a.613.613 0 0 0-.432.176.619.619 0 0 0-.178.427v3.764c0 .162.063.312.178.427l4.139 4.099a.647.647 0 0 0 .476.21h2.572a12.276 12.276 0 0 0 4.733-.945 12.145 12.145 0 0 0 3.866-2.571 11.959 11.959 0 0 0 2.607-3.813c.633-1.479.956-3.051.956-4.67 0-1.619-.321-3.19-.956-4.669l.001-.005ZM2.441 4.118V1.982l2.945 2.755.001 2.297-2.946-2.916Zm4.975 17.813-2.945-2.917v-2.137l2.945 2.755v2.299Zm-2.004-5.832h5.19c2.248 0 4.107-1.807 4.147-4.03a4.027 4.027 0 0 0-1.192-2.937 4.203 4.203 0 0 0-2.996-1.239H6.606V5.216h3.996c1.831 0 3.553.706 4.849 1.986a6.724 6.724 0 0 1-.152 9.736 6.875 6.875 0 0 1-4.697 1.84H8.275L5.412 16.1v-.001Zm15.289.1a10.753 10.753 0 0 1-2.345 3.431 10.91 10.91 0 0 1-3.48 2.314 11.018 11.018 0 0 1-4.26.847H8.633v-2.814h1.916c2.145 0 4.161-.802 5.675-2.254a7.88 7.88 0 0 0 2.451-5.728c0-2.177-.87-4.21-2.451-5.728-1.514-1.454-3.528-2.254-5.675-2.254h-4.16L3.383 1.202h7.234c1.479 0 2.911.285 4.259.847a10.957 10.957 0 0 1 3.48 2.313 10.769 10.769 0 0 1 2.345 3.432c.571 1.33.86 2.743.86 4.202 0 1.46-.289 2.873-.86 4.203Z"/>',
  bluesky: '<path fill="currentColor" stroke="none" d="M12 10.8c-1.087-2.114-4.046-6.053-6.798-7.995C2.566.944 1.561 1.266.902 1.565.139 1.908 0 3.08 0 3.768c0 .69.378 5.65.624 6.479.815 2.736 3.713 3.66 6.383 3.364.136-.02.275-.039.415-.056-.138.022-.276.04-.415.056-3.912.58-7.387 2.005-2.83 7.078 5.013 5.19 6.87-1.113 7.823-4.308.953 3.195 2.05 9.271 7.733 4.308 4.267-4.308 1.172-6.498-2.74-7.078a8.741 8.741 0 0 1-.415-.056c.14.017.279.036.415.056 2.67.297 5.568-.628 6.383-3.364.246-.828.624-5.79.624-6.478 0-.69-.139-1.861-.902-2.206-.659-.298-1.664-.62-4.3 1.24C16.046 4.748 13.087 8.687 12 10.8Z"/>',
  snapchat: '<path fill="currentColor" stroke="none" d="M12.206.793c.99 0 4.347.276 5.93 3.821.529 1.193.403 3.219.299 4.847l-.003.06c-.012.18-.022.345-.03.51.075.045.203.09.401.09.3-.016.659-.12 1.033-.301.165-.088.344-.104.464-.104.182 0 .359.029.509.09.45.149.734.479.734.838.015.449-.39.839-1.213 1.168-.089.029-.209.075-.344.119-.45.135-1.139.36-1.333.81-.09.224-.061.524.12.868l.015.015c.06.136 1.526 3.475 4.791 4.014.255.044.435.27.42.509 0 .075-.015.149-.045.225-.24.569-1.273.988-3.146 1.271-.059.091-.12.375-.164.57-.029.179-.074.36-.134.553-.076.271-.27.405-.555.405h-.03c-.135 0-.313-.031-.538-.074-.36-.075-.765-.135-1.273-.135-.3 0-.599.015-.913.074-.6.104-1.123.464-1.723.884-.853.599-1.826 1.288-3.294 1.288-.06 0-.119-.015-.18-.015h-.149c-1.468 0-2.427-.675-3.279-1.288-.599-.42-1.107-.779-1.707-.884-.314-.045-.629-.074-.928-.074-.54 0-.958.089-1.272.149-.211.043-.391.074-.54.074-.374 0-.523-.224-.583-.42-.061-.192-.09-.389-.135-.567-.046-.181-.105-.494-.166-.57-1.918-.222-2.95-.642-3.189-1.226-.031-.063-.052-.15-.055-.225-.015-.243.165-.465.42-.509 3.264-.54 4.73-3.879 4.791-4.02l.016-.029c.18-.345.224-.645.119-.869-.195-.434-.884-.658-1.332-.809-.121-.029-.24-.074-.346-.119-1.107-.435-1.257-.93-1.197-1.273.09-.479.674-.793 1.168-.793.146 0 .27.029.383.074.42.194.789.3 1.104.3.234 0 .384-.06.465-.105l-.046-.569c-.098-1.626-.225-3.651.307-4.837C7.392 1.077 10.739.807 11.727.807l.419-.015h.06z"/>',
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
