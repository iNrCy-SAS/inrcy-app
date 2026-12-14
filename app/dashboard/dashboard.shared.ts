import type { DashboardChannelKey } from "@/lib/dashboardChannels";
import type { InrstatsChannelBlock } from "@/lib/inrstats/channelBlocks";

export function normalizeExternalHref(input: string | null | undefined) {
  const value = (input || "").trim();
  if (!value) return null;
  return value.startsWith("http") ? value : `https://${value}`;
}

export function getBubbleViewHrefFromBlock(
  channel: DashboardChannelKey,
  block: InrstatsChannelBlock | null | undefined,
) {
  if (!block) return null;
  const raw = block.connection.resourceUrl;
  if (!raw) return null;
  if (
    channel === "gmb" ||
    channel === "facebook" ||
    channel === "instagram" ||
    channel === "threads" || channel === "snapchat" || channel === "bluesky" || channel === "dailymotion" ||
    channel === "linkedin" ||
    channel === "x" ||
    channel === "tiktok" ||
    channel === "youtube_shorts" ||
    channel === "site_web"
  ) {
    return normalizeExternalHref(raw);
  }
  return null;
}

export function areJsonValuesEqual(a: unknown, b: unknown) {
  try {
    return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  } catch {
    return a === b;
  }
}

export function getChannelsFromSettingsDiff(previousSettings: unknown, nextSettings: unknown): DashboardChannelKey[] {
  const previous =
    previousSettings && typeof previousSettings === "object"
      ? (previousSettings as Record<string, unknown>)
      : {};
  const next =
    nextSettings && typeof nextSettings === "object"
      ? (nextSettings as Record<string, unknown>)
      : {};
  const impacted: DashboardChannelKey[] = [];

  const map: Array<[DashboardChannelKey, string]> = [
    ["site_web", "site_web"],
    ["gmb", "gmb"],
    ["facebook", "facebook"],
    ["instagram", "instagram"],
    ["threads", "threads"],
    ["snapchat", "snapchat"],
    ["bluesky", "bluesky"],
    ["dailymotion", "dailymotion"],
    ["linkedin", "linkedin"],
    ["x", "x"],
    ["tiktok", "tiktok"],
    ["youtube_shorts", "youtube_shorts"],
  ];

  for (const [channel, key] of map) {
    if (!areJsonValuesEqual(previous[key], next[key])) {
      impacted.push(channel);
    }
  }

  return Array.from(new Set(impacted));
}

export function inferChannelsFromRealtimePayload(payload: any): DashboardChannelKey[] {
  const table = typeof payload?.table === "string" ? payload.table : "";

  if (table === "pro_tools_configs") {
    return getChannelsFromSettingsDiff(payload?.old?.settings, payload?.new?.settings);
  }

  if (table !== "integrations") {
    return [];
  }

  const rows = [payload?.new, payload?.old];
  const impacted = new Set<DashboardChannelKey>();

  for (const row of rows) {
    const source = typeof row?.source === "string" ? row.source : "";
    const provider = typeof row?.provider === "string" ? row.provider : "";

    if (source === "twitter") {
      impacted.add("x");
      continue;
    }

    if (
      source === "site_web" ||
      source === "gmb" ||
      source === "facebook" ||
      source === "instagram" ||
      source === "threads" || source === "snapchat" || source === "bluesky" || source === "dailymotion" ||
      source === "linkedin" ||
      source === "x" ||
      source === "tiktok" ||
      source === "youtube_shorts" ||
      source === "pinterest"
    ) {
      impacted.add(source);
      continue;
    }

    if (provider === "snapchat" || provider === "bluesky" || provider === "dailymotion") impacted.add(provider);
    if (provider === "threads") impacted.add("threads");
    if (provider === "facebook") impacted.add("facebook");
    if (provider === "linkedin") impacted.add("linkedin");
    if (provider === "x" || provider === "twitter") impacted.add("x");
    if (provider === "tiktok") impacted.add("tiktok");
    if (provider === "youtube_shorts" || provider === "youtube") impacted.add("youtube_shorts");
    if (provider === "pinterest") impacted.add("pinterest");
    if (provider === "google" && source === "gmb") impacted.add("gmb");
  }

  return Array.from(impacted);
}

export function inferChannelsFromSearchParams(
  linked: string | null,
  targetPanel: string | null,
): DashboardChannelKey[] {
  if (linked === "twitter") return ["x"];
  if (linked === "gmb" || linked === "facebook" || linked === "instagram" || linked === "instagram_direct" || linked === "threads" || linked === "snapchat" || linked === "bluesky" || linked === "dailymotion" || linked === "linkedin" || linked === "x" || linked === "tiktok" || linked === "youtube_shorts" || linked === "pinterest") {
    return [linked === "instagram_direct" ? "instagram" : linked];
  }

  if ((linked === "ga4" || linked === "gsc") && (targetPanel === "site_web")) {
    return [targetPanel];
  }

  if (
    targetPanel === "site_web" ||
    targetPanel === "gmb" ||
    targetPanel === "facebook" ||
    targetPanel === "instagram" ||
    targetPanel === "threads" || targetPanel === "snapchat" || targetPanel === "bluesky" || targetPanel === "dailymotion" ||
    targetPanel === "linkedin" ||
    targetPanel === "x" ||
    targetPanel === "tiktok" ||
    targetPanel === "youtube_shorts" ||
    targetPanel === "pinterest"
  ) {
    return [targetPanel];
  }

  if (targetPanel === "twitter") return ["x"];

  return [];
}
