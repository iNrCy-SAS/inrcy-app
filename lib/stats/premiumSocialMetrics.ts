import { isChannelReleased } from "../socialChannelRelease.ts";
import type { PremiumSocialChannel, PremiumSocialStats } from "../premiumSocialTypes.ts";

type Post = { externalId: string; createdAtMs: number };
type StatsReader = (accountId: string, externalId: string) => Promise<PremiumSocialStats>;
type Budget = {
  until: number;
  paused: boolean;
  reads: Map<string, Promise<PremiumSocialStats>>;
};
const counters = ["views", "likes", "replies", "shares", "clicks", "quotes"] as const;
const maxPosts = 8;
const cache = new Map<string, Budget>();

// One shared in-flight read per account, network and publication, even for
// overlapping 7 and 30 day refreshes. The overview also has its normal DB cache.
function budgetFor(key: string) {
  const prior = cache.get(key);
  if (prior && prior.until > Date.now()) return prior;
  if (cache.size >= 256) cache.delete(cache.keys().next().value!);
  const next: Budget = { until: Date.now() + 15 * 60_000, paused: false, reads: new Map() };
  cache.set(key, next);
  return next;
}

function measurable(channel: PremiumSocialChannel, profile: string, externalId: string) {
  if (channel === "dailymotion") {
    const match = /^dailymotion:([A-Za-z0-9]{1,64}):[A-Za-z0-9]{1,64}$/.exec(externalId);
    return match?.[1] === profile;
  }
  const prefix = channel === "bluesky"
    ? "at://" + profile + "/app.bsky.feed.post/"
    : "snapchat:" + profile + ":spotlight:";
  if (!externalId.startsWith(prefix)) return false;
  const id = externalId.slice(prefix.length);
  return channel === "bluesky" ? /^[a-zA-Z0-9._~:-]{1,512}$/.test(id) : /^[a-zA-Z0-9_-]{1,300}$/.test(id);
}

export async function collectPremiumSocialMetrics(args: {
  accountId: string;
  channel: PremiumSocialChannel;
  profile: string;
  connected: boolean;
  premiumSocialAccess: boolean;
  snapchatAccess?: boolean;
  posts: readonly Post[];
  start: Date;
  end: Date;
  read: StatsReader;
}) {
  const { channel, accountId, profile, connected, premiumSocialAccess, posts, start, end, read } = args;
  if (!isChannelReleased(channel, args.snapchatAccess) || !connected || (channel !== "bluesky" && !premiumSocialAccess) || !profile || !accountId) return null;
  const budget = budgetFor(JSON.stringify([channel, accountId, profile]));
  const totals: PremiumSocialStats & { total_interactions?: number } = {};
  const selected = new Set(posts.filter(post => post.createdAtMs >= start.getTime() && post.createdAtMs < end.getTime())
    .map(post => post.externalId));
  let postsMeasured = 0;
  let candidates = 0;
  const deadline = Date.now() + 4500;
  for (const id of selected) {
    // Story receipts do not identify a Snap. Never count a profile total per receipt.
    if (!measurable(channel, profile, id)) continue;
    if (++candidates > maxPosts) break;
    let pending = budget.reads.get(id);
    if (!pending) {
      if (budget.paused || budget.reads.size >= maxPosts || Date.now() >= deadline) continue;
      pending = Promise.resolve().then(() => read(accountId, id)).catch(() => {
        // Avoid retrying every remaining post on quota or authorization failures.
        budget.paused = true;
        return {};
      });
      budget.reads.set(id, pending);
    }
    const values = await pending;
    let measured = false;
    for (const key of counters) {
      const value = values[key];
      if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) continue;
      measured = true;
      totals[key] = (totals[key] ?? 0) + value;
      if (key !== "views" && key !== "clicks") totals.total_interactions = (totals.total_interactions ?? 0) + value;
    }
    if (measured) postsMeasured++;
  }

  // Lifetime counters of posts published during the selected period, not a
  // daily time series, an account audience or historical reward evidence.
  return { scope: "post_lifetime", totals, postsMeasured, postsPublished: selected.size, partial: postsMeasured < selected.size };
}
