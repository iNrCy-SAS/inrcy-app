import { isChannelReleased } from "../socialChannelRelease.ts";
import "server-only";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { asRecord } from "@/lib/tsSafe";
import { hasPremiumSocialAccess } from "@/lib/premiumSocialAccess";
import { isMetaChannelPilotEnabledForAccount } from "@/lib/metaChannelRolloutServer";
import { normalizeChannelPublicUrl } from "@/lib/channelPublicUrl";
import { siteSocialLinks, type SiteNetwork, type SiteSocialLink } from "./siteSocialLinks";

type PublicFields = Record<string, unknown>;

const providers: Record<SiteNetwork, string> = {
  facebook: "facebook",
  instagram: "instagram",
  linkedin: "linkedin",
  youtube_shorts: "youtube",
  pinterest: "pinterest",
  threads: "threads",
  bluesky: "bluesky", dailymotion: "dailymotion",
  snapchat: "snapchat",
  tiktok: "tiktok",
  x: "x",
  gmb: "google",
};

const publicSettings = [
  "facebook:settings->facebook->>url",
  "instagram:settings->instagram->>url",
  "instagramHandle:settings->instagram->>username",
  "threads:settings->threads->>url",
  "threadsHandle:settings->threads->>username",
  "linkedin:settings->linkedin->>url",
  "org:settings->linkedin->>orgUrl",
  "orgId:settings->linkedin->>orgId",
  "profile:settings->linkedin->>profileUrl",
  "youtube_shorts:settings->youtube_shorts->>channelUrl",
  "youtubeUrl:settings->youtube_shorts->>url",
  "youtubeHandle:settings->youtube_shorts->>channelHandle",
  "youtubeLegacyHandle:settings->youtube_shorts->>handle",
  "youtubeId:settings->youtube_shorts->>channelId",
  "pinterest:settings->pinterest->>publicProfileUrl",
  "x:settings->x->>profileUrl",
  "oldX:settings->x->>url",
  "xHandle:settings->x->>username",
  "tiktok:settings->tiktok->>profileUrl",
  "tiktokHandle:settings->tiktok->>username",
  "gmb:settings->gmb->>url",
].join(",");

const publicIntegration = `
  provider, product, source, status, resource_id, resource_label,
  profile:meta->>profile_url,
  oldProfile:meta->>profile,
  org:meta->>org_url,
  orgId:meta->>org_id,
  page:meta->>page_url,
  channel:meta->>channel_url,
  channelHandle:meta->>channel_handle,
  channelId:meta->>channel_id,
  maps:meta->>url,
  reconnect:meta->>needs_reconnect,
  username:meta->>username
`;

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function publicHandle(...sources: unknown[]): string {
  for (const source of sources) {
    const handle = text(source).replace(/^@+/u, "");
    if (/^[\w.-]{1,80}$/u.test(handle)) return handle;
  }
  return "";
}

function profileCandidates(channel: SiteNetwork, settings: PublicFields, row?: PublicFields): unknown[] {
  const id = text(row?.resource_id);

  switch (channel) {
    case "linkedin":
      if (row?.orgId || settings.orgId) {
        return [row?.org, settings.org, settings.linkedin].filter(url => normalizeChannelPublicUrl("linkedin",url,"organization").ok);
      }
      return [row?.profile, row?.oldProfile, settings.profile, settings.linkedin];
    case "facebook":
      return [row?.page, settings.facebook, /^\d+$/u.test(id) && `https://www.facebook.com/${id}`];
    case "instagram": {
      const handle = publicHandle(row?.username, row?.resource_label, settings.instagramHandle);
      return [settings.instagram, row?.profile, handle && `https://www.instagram.com/${handle}`];
    }
    case "threads": {
      const handle = publicHandle(row?.username, row?.resource_label, settings.threadsHandle);
      return [settings.threads, row?.profile, handle && `https://www.threads.com/@${handle}`];
    }
    // Only the authorised profile may supply these destinations. Labels and
    // old settings can belong to a profile the owner has since disconnected.
    case "bluesky":
      return [/^did:(?:plc:[a-z2-7]{24}|web:[a-z0-9.-]+)$/u.test(id) && `https://bsky.app/profile/${id}`];
    case "dailymotion": {
      const name = text(row?.username);
      return [/^[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,149}$/.test(name) && "https://www.dailymotion.com/" + name];
    }
    case "snapchat": {
      const username = text(row?.username);
      return [/^[a-zA-Z0-9._-]{1,64}$/u.test(username) && `https://www.snapchat.com/add/${username}`];
    }
    case "tiktok": {
      const handle = publicHandle(row?.username, row?.resource_label, settings.tiktokHandle);
      return [row?.profile, settings.tiktok, handle && `https://www.tiktok.com/@${handle}`];
    }
    case "x": {
      const handle = publicHandle(row?.resource_label, row?.username, settings.xHandle);
      return [row?.profile, settings.x, settings.oldX, handle && `https://x.com/${handle}`];
    }
    case "youtube_shorts": {
      const channelId = [row?.channelId, id, settings.youtubeId].map(text).find(value => /^UC[\w-]{22}$/u.test(value));
      const handle = publicHandle(row?.channelHandle, settings.youtubeHandle, settings.youtubeLegacyHandle);
      return [
        row?.channel,
        settings.youtube_shorts,
        settings.youtubeUrl,
        handle && `https://www.youtube.com/@${handle}`,
        channelId && `https://www.youtube.com/channel/${channelId}`,
      ];
    }
    case "pinterest":
      return [settings.pinterest];
    case "gmb":
      return [row?.maps, settings.gmb];
  }
}

// Explicit public links can be set in Canaux before OAuth. For a known disconnected
// integration its stale mirror cannot bring a removed destination back onto a site.
export function resolveSiteSocialChannels(
  settings: PublicFields,
  newestFirst: PublicFields[],
  metaPilot: boolean,
  premiumSocialAccess = false,
  snapchatAccess = false,
): SiteSocialLink[] {
  const links: { channel: SiteNetwork; url: unknown }[] = [];
  for (const channel of Object.keys(providers) as SiteNetwork[]) {
    if (!isChannelReleased(channel, snapchatAccess)) continue;
    const row = newestFirst.find(integration =>
      integration.provider === providers[channel] && integration.source === channel && integration.product === channel
    );
    if (row && !["connected", "account_connected"].includes(text(row.status))) continue;
    if ((channel === "bluesky" || channel === "snapchat" || channel === "dailymotion") &&
      ((channel !== "bluesky" && !premiumSocialAccess) || row?.status !== "connected" || String(row.reconnect) === "true")) continue;
    if (channel === "threads" && (!metaPilot || row?.status !== "connected")) continue;

    for (const url of profileCandidates(channel, settings, row)) {
      if (url) links.push({ channel, url });
    }
  }
  return siteSocialLinks(links);
}

export async function readSiteSocialChannels(accountId: string, signal: AbortSignal): Promise<SiteSocialLink[]> {
  const premiumSocialAccess = await hasPremiumSocialAccess(accountId);
  const snapchatAccess = premiumSocialAccess && await hasPremiumSocialAccess(accountId, ["snapchat"]);
  const products = Object.keys(providers).filter(key => isChannelReleased(key, snapchatAccess)).filter(key => premiumSocialAccess || (key !== "snapchat" && key !== "dailymotion"));
  const [config, integrations, metaPilot] = await Promise.all([
    supabaseAdmin
      .from("pro_tools_configs")
      .select(publicSettings)
      .eq("user_id", accountId)
      .abortSignal(signal)
      .maybeSingle(),
    supabaseAdmin
      .from("integrations")
      .select(publicIntegration)
      .eq("user_id", accountId)
      .in("product", products)
      .order("updated_at", { ascending: false, nullsFirst: false })
      .order("created_at", { ascending: false })
      .abortSignal(signal),
    isMetaChannelPilotEnabledForAccount(supabaseAdmin, accountId),
  ]);
  if (config.error || integrations.error) throw new Error("SITE_PUBLIC_CHANNELS_UNAVAILABLE");
  return resolveSiteSocialChannels(asRecord(config.data), integrations.data ?? [], metaPilot, premiumSocialAccess, snapchatAccess);
}

/** Compare against the actual immutable footer, including releases predating social links. */
export function siteFooterChannelsChanged(files: readonly { path: string; content: string }[] | null, current: SiteSocialLink[]): boolean {
  const home = files?.find(file => file.path === "index.html")?.content;
  if (!home) return false;
  const footer = home.match(/<footer\b[^>]*>([\s\S]*?)<\/footer>/u)?.[1];
  if (!footer) return false;
  const nav = footer.match(/<nav class="inrcy-social"[^>]*>([\s\S]*?)<\/nav>/u)?.[1] ?? "";
  const published = Array.from(nav.matchAll(/<a href="([^"]+)"/gu), match => match[1].replace(/&amp;/gu,"&").replace(/&#39;/gu,"'"));
  return published.length !== current.length || published.some((url, i) => url !== current[i].url);
}
