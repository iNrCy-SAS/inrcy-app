import "server-only";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { asRecord } from "@/lib/tsSafe";
import { isMetaChannelPilotEnabledForAccount } from "@/lib/metaChannelRolloutServer";
import { siteSocialLinks, type SiteNetwork, type SiteSocialLink } from "./siteSocialLinks";

type PublicFields = Record<string, unknown>;

const providers: Record<SiteNetwork, string> = {
  facebook: "facebook",
  instagram: "instagram",
  linkedin: "linkedin",
  youtube_shorts: "youtube",
  pinterest: "pinterest",
  threads: "threads",
  tiktok: "tiktok",
  x: "x",
  gmb: "google",
};

const publicSettings = [
  "facebook:settings->facebook->>url",
  "instagram:settings->instagram->>url",
  "threads:settings->threads->>url",
  "linkedin:settings->linkedin->>url",
  "org:settings->linkedin->>orgUrl",
  "orgId:settings->linkedin->>orgId",
  "profile:settings->linkedin->>profileUrl",
  "youtube_shorts:settings->youtube_shorts->>channelUrl",
  "pinterest:settings->pinterest->>publicProfileUrl",
  "x:settings->x->>profileUrl",
  "oldX:settings->x->>url",
  "tiktok:settings->tiktok->>profileUrl",
  "gmb:settings->gmb->>url",
].join(",");

const publicIntegration = `
  provider, product, source, status, resource_id,
  profile:meta->>profile_url,
  oldProfile:meta->>profile,
  org:meta->>org_url,
  orgId:meta->>org_id,
  page:meta->>page_url,
  channel:meta->>channel_url,
  maps:meta->>url,
  username:meta->>username
`;

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function profileCandidates(channel: SiteNetwork, settings: PublicFields, row?: PublicFields): unknown[] {
  const username = text(row?.username).replace(/^@/u, "");
  const handle = /^[\w.-]{1,80}$/u.test(username) ? username : "";
  const id = text(row?.resource_id);

  switch (channel) {
    case "linkedin":
      if (row?.orgId || settings.orgId) return [row?.org, settings.org, settings.linkedin];
      return [row?.profile, row?.oldProfile, settings.profile, settings.linkedin];
    case "facebook":
      return [row?.page, settings.facebook, /^\d+$/u.test(id) && `https://www.facebook.com/${id}`];
    case "instagram":
      return [settings.instagram, row?.profile, handle && `https://www.instagram.com/${handle}`];
    case "threads":
      return [settings.threads, row?.profile, handle && `https://www.threads.com/@${handle}`];
    case "tiktok":
      return [row?.profile, settings.tiktok, handle && `https://www.tiktok.com/@${handle}`];
    case "x":
      return [row?.profile, settings.x, settings.oldX, handle && `https://x.com/${handle}`];
    case "youtube_shorts":
      return [
        row?.channel,
        settings.youtube_shorts,
        /^UC[\w-]{22}$/u.test(id) && `https://www.youtube.com/channel/${id}`,
      ];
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
): SiteSocialLink[] {
  const links: { channel: SiteNetwork; url: unknown }[] = [];
  for (const channel of Object.keys(providers) as SiteNetwork[]) {
    const row = newestFirst.find(integration =>
      integration.provider === providers[channel] && integration.source === channel && integration.product === channel
    );
    if (row && !["connected", "account_connected"].includes(text(row.status))) continue;
    if (channel === "threads" && (!metaPilot || row?.status !== "connected")) continue;

    for (const url of profileCandidates(channel, settings, row)) {
      if (url) links.push({ channel, url });
    }
  }
  return siteSocialLinks(links);
}

export async function readSiteSocialChannels(accountId: string, signal: AbortSignal): Promise<SiteSocialLink[]> {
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
      .in("product", Object.keys(providers))
      .order("updated_at", { ascending: false, nullsFirst: false })
      .order("created_at", { ascending: false })
      .abortSignal(signal),
    isMetaChannelPilotEnabledForAccount(supabaseAdmin, accountId),
  ]);
  if (config.error || integrations.error) throw new Error("SITE_PUBLIC_CHANNELS_UNAVAILABLE");
  return resolveSiteSocialChannels(asRecord(config.data), integrations.data ?? [], metaPilot);
}
