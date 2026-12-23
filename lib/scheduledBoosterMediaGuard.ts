import "server-only";

import { scheduledPublicationChannels } from "./inrAgentScheduledPublication.ts";
import { isLegacyMediaTransportCutoverEnabled } from "./mediaPipelineLegacyCutoverPolicy.ts";
import { supabaseAdmin } from "@/lib/supabaseAdmin";

type Row = Record<string, unknown>;
const record = (value: unknown): Row =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};
const present = (value: unknown) => typeof value === "string" && Boolean(value.trim());
const mediaUrl = (value: unknown) => typeof value === "string" && /^(?:https?:\/\/|\/api\/)\S+/i.test(value.trim());

// Keep the same per-channel/global image fallback as Booster publish-now.
// Neither a preview blob nor settings alone survive a scheduled dispatch.
function hasImageFallback(images: unknown) {
  return Array.isArray(images) && images.some(value => {
    const image = record(value);
    return present(image.storagePath) ||
      [image.publicUrl, image.renderedUrl, image.originalPublicUrl, image.originalUrl, image.url, image.dataUrl]
        .some(url => mediaUrl(url) || (typeof url === "string" && /^data:image\/[\w.+-]+;base64,\S/i.test(url)));
  });
}

/**
 * Check the private copy, never the editable workspace. A pending derivative
 * is fine: the publication worker can build it from the uploaded original.
 */
export async function missingScheduledBoosterMedia(args: {
  accountId: string; workspaceId: string; scheduledActionId: string; payload: unknown; channels: string[];
}): Promise<"image" | "video" | null> {
  const publish = record(record(args.payload).publishPayload);
  const modes = record(publish.mediaModeByChannel);
  const images = record(publish.imagesByChannel);
  const video = record(publish.video);
  const videoFallback = !(publish.mediaPipelineCutoverV1 === true && isLegacyMediaTransportCutoverEnabled()) &&
    (present(video.storagePath) || present(video.storage_path) || present(video.path) || mediaUrl(video.publicUrl) || mediaUrl(video.url));
  const required = new Set<"image" | "video">();
  const channels = scheduledPublicationChannels({ id: args.scheduledActionId, channels: args.channels, payload: args.payload });
  for (const channel of channels) {
    const mode = modes[channel] || publish.mediaType;
    if (mode === "video" && !videoFallback) required.add("video");
    if ((mode === "images" || mode === "image") && !hasImageFallback(images[channel]) && !hasImageFallback(publish.images)) {
      required.add("image");
    }
  }
  if (!required.size) return null;

  const links = await supabaseAdmin.from("publication_workspace_media")
    .select("media_id,pro_media_library!inner(id,user_id,media_type,upload_status,storage_path)")
    .eq("workspace_id", args.workspaceId)
    .eq("pro_media_library.user_id", args.accountId);
  if (links.error) throw links.error;
  for (const link of links.data || []) {
    const joined = link.pro_media_library;
    const source = record(Array.isArray(joined) ? joined[0] : joined);
    if (source.user_id !== args.accountId || !present(link.media_id) || source.id !== link.media_id ||
      source.upload_status !== "uploaded" || !present(source.storage_path)) continue;
    if (source.media_type === "image" || source.media_type === "video") required.delete(source.media_type);
  }
  return required.values().next().value ?? null;
}
