import "server-only";
import { normalizeBoosterPublicationChannels } from "@/lib/boosterPublicationPolicy";
import type { BoosterServerImagePayload } from "@/lib/boosterImageServerPreparation";
import { prepareInrAgentPublicationImages } from "@/lib/inrAgentMediaPreparation";
import { readInrAgentPublicationSelection } from "@/lib/inrAgentPublicationPlacement";
import { canAccountUseStorageReference, normalizeStorageDeliveryPath } from "@/lib/storageDeliveryPolicy";
import { buildAbsoluteStorageContentUrl } from "@/lib/storageContentUrl";
import { asRecord } from "@/lib/tsSafe";

type Row = Record<string, unknown>;

/** Re-read only exact stored objects. Never trust a saved URL, geometry,
 * originalStoragePath, inline bytes, or another channel's fallback gallery. */
function checkedImages(accountId: string, value: unknown): BoosterServerImagePayload[] {
  if (!Array.isArray(value) || !value.length || value.length > 5) throw new Error("invalid_gallery");
  return value.map((item, index) => {
    const source = asRecord(item);
    const bucket = String(source.bucket || "");
    const storagePath = String(source.storagePath || source.storage_path || "");
    if (!["inrcy-pro-media", "inrcy-image-bank", "booster"].includes(bucket) ||
        normalizeStorageDeliveryPath(storagePath) !== storagePath ||
        !canAccountUseStorageReference(bucket, storagePath, accountId) ||
        !/\.(jpe?g|png|webp)$/i.test(storagePath)) throw new Error("unavailable_image_reference");
    const type = /\.png$/i.test(storagePath) ? "image/png" : /\.webp$/i.test(storagePath) ? "image/webp" : "image/jpeg";
    return { bucket, storagePath, type, name: storagePath.split("/").pop()!,
      imageKey: String(source.imageKey || source.id || `image-${index + 1}`), publicationReady: true };
  });
}

function deliverable(images: BoosterServerImagePayload[]) {
  return images.map(image => {
    const url = image.publicUrl || (image.bucket && image.storagePath && buildAbsoluteStorageContentUrl(image.bucket, image.storagePath));
    if (!url || !image.publicationReady) throw new Error("missing_delivery_reference");
    return { ...image, publicUrl: url, renderedUrl: url };
  });
}

// Some older single-photo plans have no channel map. Require the exact same
// object in the approved draft, the dispatch copy and the failed image key.
// Never infer a selection from the first item of a carousel or a sibling post.
function sharedSingleImage(accountId: string, retained: Row, body: Row, failure: Row) {
  if (!Array.isArray(failure.imageKeys) || failure.imageKeys.length !== 1 ||
      !Array.isArray(retained.images) || retained.images.length !== 1 ||
      !Array.isArray(body.images) || body.images.length !== 1) return [];
  const [approved] = checkedImages(accountId, retained.images);
  const [stored] = checkedImages(accountId, body.images);
  const key = failure.imageKeys[0];
  if (typeof key !== "string" || !key || approved.imageKey !== key || stored.imageKey !== key ||
      approved.bucket !== stored.bucket || approved.storagePath !== stored.storagePath) return [];
  return [stored];
}

/** Old schedules could persist transient image errors for weeks. Repair the
 * in-memory dispatch only. The saved plan, copy and idempotency key stay intact. */
export async function recoverScheduledAgentImages(accountId: string, payload: unknown, body: Row) {
  const saved = asRecord(payload);
  if (body.source !== "inr_agent" || body.mediaWorkspaceId || saved.mediaWorkspaceId || body.mediaPipelineCutoverV1) return body;
  const retained = asRecord(saved.retainedPublicationPayload);
  const nested = asRecord(retained.publishPayload);
  const gallery = { ...asRecord(nested.imagesByChannel), ...asRecord(retained.imagesByChannel) };
  const placements = asRecord(retained.imagesByPlacement || nested.imagesByPlacement);
  const failures = { ...asRecord(body.clientPreflightFailuresByChannel) };
  const targets = { ...asRecord(body.clientPreflightFailuresByTarget) };
  const byChannel = { ...asRecord(body.imagesByChannel) };
  const byPlacement = { ...asRecord(body.imagesByPlacement) };
  const settings = { ...asRecord(body.imageSettingsByChannel) };
  let changed = false;
  for (const channel of normalizeBoosterPublicationChannels(body.channels).channels) {
    const failure = asRecord(failures[channel]);
    if (!failure.code || asRecord(body.mediaModeByChannel)[channel] !== "images") continue;
    const selection = channel === "instagram" || channel === "facebook"
      ? readInrAgentPublicationSelection(body, channel) : null;
    const primary = selection?.primaryPlacement || "classic";
    const prepared = asRecord(byPlacement[channel]);
    // Older combined plans used one format error for a valid primary and a
    // missing Story. Keep the refusal on that Story only with explicit proof.
    if (failure.code === "agent_image_format_requires_generation" && selection?.includeStory &&
        Array.isArray(prepared[primary]) && prepared[primary].length &&
        (!Array.isArray(prepared.story) || !prepared.story.length) &&
        Array.isArray(byChannel[channel]) && JSON.stringify(prepared[primary]) === JSON.stringify(byChannel[channel])) {
      targets[`${channel}:story`] ??= failure;
      delete failures[channel];
      changed = true;
      continue;
    }
    if (failure.code !== "workspace_image_preparation_failed" || failure.retryable !== true) continue;
    try {
      const selected = asRecord(placements[channel]);
      const images = Object.hasOwn(selected, primary) ? checkedImages(accountId, selected[primary])
        : Object.hasOwn(gallery, channel) ? checkedImages(accountId, gallery[channel])
        : sharedSingleImage(accountId, retained, body, failure);
      if (!images.length) continue;
      const keys = new Set(images.map(image => image.imageKey));
      if (keys.size !== images.length || (Array.isArray(failure.imageKeys) && failure.imageKeys.some(key => !keys.has(key)))) continue;
      const result = await prepareInrAgentPublicationImages({
        accountId, channels: [channel], payload: { ...body, imagesByPlacement: placements },
        readImages: async (_, override) => override ? checkedImages(accountId, override) : images,
      });
      if (result.failuresByChannel[channel]) continue;
      const ready = deliverable(result.imagesByChannel[channel] || []);
      if (ready.length !== images.length) continue;
      if (selection) byPlacement[channel] = Object.fromEntries(Object.entries(result.imagesByPlacement[channel])
        .map(([placement, files]) => [placement, deliverable(files)]));
      byChannel[channel] = ready;
      settings[channel] = result.imageSettingsByChannel[channel];
      delete failures[channel];
      changed = true;
    } catch {
      // Keep the original refusal for this network and allow unaffected jobs.
      continue;
    }
  }
  return changed ? { ...body, imagesByChannel: byChannel, imagesByPlacement: byPlacement,
    imageSettingsByChannel: settings, clientPreflightFailuresByChannel: failures, clientPreflightFailuresByTarget: targets } : body;
}
