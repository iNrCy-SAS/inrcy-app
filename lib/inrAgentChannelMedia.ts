type Row = Record<string, unknown>;
type Mode = "images" | "none" | "video";
const record = (value: unknown): Row => value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};

/** A channel's explicit removal must not silently restore the first asset in the post. */
export function inrAgentChannelMediaSelection(args: {
  payload: Row;
  hasImages: boolean;
  hasVideo: boolean;
  ghostThreads: boolean;
}) {
  const nested = record(args.payload.publishPayload);
  const map = (field: string) => ({ ...record(nested[field]), ...record(args.payload[field]) });
  const modes = map("mediaModeByChannel");
  const images = map("imagesByChannel");
  const videos = map("videoByChannel");
  return (channel: string) => {
    const hasImages = Object.hasOwn(images, channel)
      ? Array.isArray(images[channel]) && images[channel].length > 0
      : args.hasImages;
    const hasVideo = Object.hasOwn(videos, channel)
      ? Object.keys(record(videos[channel])).length > 0
      : args.hasVideo;
    const explicit = modes[channel];
    const mode: Mode = channel === "threads" && args.ghostThreads ? "none"
      : explicit === "images" || explicit === "video" || explicit === "none" ? explicit
      : videos[channel] && hasVideo ? "video"
      : images[channel] && hasImages ? "images"
      : hasVideo ? "video" : hasImages ? "images" : "none";
    return { mode, video: mode === "video" && hasVideo, images: mode === "images" && hasImages };
  };
}

/** Run the same preparation and account-scoped probe separately for each source.
 * A strict workspace is authoritative. Only apply channel overrides when the
 * publication has no workspace, and never merge by filename or untrusted id.
 */
export function groupPublicationVideoSources<C extends string>(args: {
  channels: C[];
  body: Row;
  useChannelSources: boolean;
}) {
  const overrides = args.useChannelSources ? record(args.body.videoByChannel) : {};
  const groups = new Map<string, { channels: C[]; body: Row }>();
  for (const channel of args.channels) {
    const video = Object.hasOwn(overrides, channel) ? overrides[channel] : args.body.video;
    const key = JSON.stringify(video ?? null);
    const group = groups.get(key) || { channels: [] as C[], body: { ...args.body, video } };
    group.channels.push(channel);
    groups.set(key, group);
  }
  return [...groups.values()];
}
