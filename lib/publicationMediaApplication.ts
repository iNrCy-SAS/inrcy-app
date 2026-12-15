import { getPublicationMaxImageCountForChannel } from "./mediaRules.ts";

export type PublicationMediaSkipCode = "image_limit" | "video_required" | "media_type_conflict" | "media_slot_missing" | "premium_required";
export type PublicationMediaApplication<C extends string = string> = {
  appliedChannels: C[];
  unchangedChannels: C[];
  skippedChannels: { channel: C; code: PublicationMediaSkipCode }[];
};
type Media = Record<string, unknown>;
const text = (value: unknown) => typeof value === "string" ? value.trim() : "";

/** Durable identity wins over short-lived preview signatures. Never compare a missing key. */
export function isSamePublicationMedia(left: Media | null | undefined, right: Media | null | undefined): boolean {
  if (!left || !right) return false;
  const path = (media: Media) => text(media.storagePath || media.storage_path || media.path);
  const bucket = (media: Media) => text(media.bucket || media.bucketName || media.bucket_name);
  if (path(left) && path(right)) return path(left) === path(right)
    && (!bucket(left) || !bucket(right) || bucket(left) === bucket(right));
  const id = (media: Media) => text(media.id || media.mediaId || media.media_id);
  if (id(left) && id(right)) return id(left) === id(right);
  const url = (media: Media) => text(media.url || media.publicUrl || media.public_url || media.downloadUrl);
  return Boolean(url(left) && url(left) === url(right));
}

type ChannelMedia = { images: Media[]; mode: string; video?: Media | null; requiresVideo?: boolean };

// A transformed preview may have its own path. Match the underlying clip.
function originalClip(media?: Media | null) {
  const original = media?.originalVideo;
  return original && typeof original === "object" && !Array.isArray(original) ? original as Media : media;
}

export function isSamePublicationClip(left?: Media | null, right?: Media | null) {
  return isSamePublicationMedia(originalClip(left), originalClip(right));
}

/** Leave unrelated legacy records (including their original metadata) unmodified. */
export function withoutPublicationMedia(items: unknown[], target: Media) {
  return items.filter(value => {
    const item = typeof value === "string" ? { url: value } : value as Media | null;
    return !isSamePublicationMedia(item, target);
  });
}

export function publicationGalleryRemovalPatch(payload: Media, target?: Media | null) {
  const patch: Media = {};
  if (!target) return patch;
  for (const key of ["images", "mediaAssets", "image_assets"]) {
    const gallery = payload[key];
    if (Array.isArray(gallery)) patch[key] = withoutPublicationMedia(gallery, target);
  }
  return patch;
}

/** Only the stored source can identify copies. The request is a stale-preview guard. */
export function publicationRemovalSource<C extends string>(
  channel: C, current: ChannelMedia, index: number, target?: Media | null,
) {
  const video = current.mode === "video";
  const source = video ? originalClip(current.video) : current.images[index];
  const matches = Number.isSafeInteger(index) && index >= 0 && current.mode !== "none"
    && (!video || index === 0) && isSamePublicationMedia(source, video ? originalClip(target) : target);
  return { channel, video, media: matches ? source : null };
}

const sameImageEdits = (left: Media | undefined, right: Media | null) =>
  JSON.stringify([left?.imageMeta ?? null, left?.image_interactions ?? left?.imageInteractions ?? null])
    === JSON.stringify([right?.imageMeta ?? null, right?.image_interactions ?? right?.imageInteractions ?? null]);

/** One non-mutating plan for immediate and scheduled edits. No entitlement is inferred here. */
export function planPublicationMediaApplication<C extends string>(args: {
  channels: readonly C[];
  media: Media | null;
  mediaKind: "image" | "video" | "none";
  operation: "append" | "replace" | "remove";
  index?: number;
  readChannel: (channel: C) => ChannelMedia;
  removalSource?: ReturnType<typeof publicationRemovalSource<C>>;
  blockedChannels?: ReadonlyMap<C, PublicationMediaSkipCode>;
}): PublicationMediaApplication<C> {
  const result: PublicationMediaApplication<C> = { appliedChannels: [], unchangedChannels: [], skippedChannels: [] };
  const removal = args.removalSource;
  if (args.operation === "remove" && (removal || args.channels.length > 1)) {
    const channel = removal?.channel ?? args.channels[0];
    const denied = args.blockedChannels?.get(channel);
    if (!removal?.media || !args.channels.includes(channel) || denied) {
      result.skippedChannels.push({ channel, code: denied ?? "media_slot_missing" });
      return result;
    }
  }
  const index = Number.isFinite(args.index) ? Math.max(0, Math.floor(args.index!)) : 0;
  for (const channel of new Set(args.channels)) {
    let code = args.blockedChannels?.get(channel);
    const current = args.readChannel(channel);
    const images = current.mode === "video" || current.mode === "none" ? [] : current.images;
    const limit = getPublicationMaxImageCountForChannel(channel);
    let unchanged = false;
    if (!code && args.mediaKind === "none" && args.operation !== "remove") code = "media_type_conflict";
    if (!code && args.mediaKind === "image") {
      if (!limit || current.requiresVideo) code = "video_required";
      else if (args.operation === "append") {
        if (images.some(image => isSamePublicationMedia(image, args.media))) unchanged = true;
        else if (current.mode === "video") code = "media_type_conflict";
        else if (images.length >= limit) code = "image_limit";
      } else if (index >= images.length && (images.length > 0 || index > 0)) code = "media_slot_missing";
      else unchanged = isSamePublicationMedia(images[index], args.media) && sameImageEdits(images[index], args.media);
    } else if (!code && args.mediaKind === "video") {
      unchanged = current.mode === "video" && isSamePublicationMedia(current.video, args.media)
        && JSON.stringify(current.video) === JSON.stringify(args.media);
    } else if (!code && args.operation === "remove") {
      if (removal) {
        unchanged = removal.video
          ? current.mode !== "video" || !isSamePublicationClip(current.video, removal.media)
          : !images.some(image => isSamePublicationMedia(image, removal.media));
      } else if (current.mode === "images" && index >= images.length) code = "media_slot_missing";
      else unchanged = !images.length && current.mode !== "video";
    }
    if (code) result.skippedChannels.push({ channel, code });
    else if (unchanged) result.unchangedChannels.push(channel);
    else result.appliedChannels.push(channel);
  }
  return result;
}
