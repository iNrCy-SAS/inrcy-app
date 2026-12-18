import "server-only";
import { isChannelReleased } from "@/lib/socialChannelRelease";
import { getChannelConnectionStates } from "@/lib/channelConnectionState";
import { normalizeChannelPublicUrl } from "@/lib/channelPublicUrl";
import { supabaseAdmin } from "@/lib/supabaseAdmin";

type Network = "snapchat" | "bluesky" | "dailymotion";

/** Only validated public URLs leave the account. This must run outside the five-minute
 * page cache so a revoked grant or expired subscription hides the link immediately. */
export async function activeSocialProfiles(userId: string): Promise<Partial<Record<Network, string>>> {
  const links: Partial<Record<Network, string>> = {};
  if (!userId) return links;
  try {
    const channels = await getChannelConnectionStates(supabaseAdmin, userId);
    const snapchatAccess = channels.snapchat?.connected && await import("@/lib/premiumSocialAccess")
      .then(mod => mod.hasSnapchatAccess(userId)).catch(() => false);
    for (const channel of ["snapchat", "bluesky", "dailymotion"] as const) {
      if (!isChannelReleased(channel, snapchatAccess)) continue;
      const state = channels[channel];
      if (!state?.connected || (channel !== "bluesky" && !state.premiumSocialAccess)) continue;
      const link = normalizeChannelPublicUrl(channel, state.profile_url);
      if (link.ok) links[channel] = link.url;
    }
  } catch {
    return {};
  }
  return links;
}

/** Never record a submitted tracking destination as an authenticated profile. */
export async function confirmedProfileClick(userId: string, channel: Network, target: unknown): Promise<string | null> {
  // activeSocialProfiles rechecks the owner and live provider release.
  const parsed = normalizeChannelPublicUrl(channel, target);
  if (!parsed.ok) return null;
  const profiles = await activeSocialProfiles(userId);
  return profiles[channel] === parsed.url ? parsed.url : null;
}
