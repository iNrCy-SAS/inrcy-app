import type { ImagePayload } from "@/app/api/booster/publish-now/publishNow.foundations";
import type { MetaVerticalFit } from "@/lib/instagramImageMotionVideo";
import type { MetaPublicationPlacement } from "@/lib/metaPublicationTargets";
import { canAccountUseStorageReference, normalizeStorageDeliveryPath } from "./storageDeliveryPolicy.ts";

type Channel = "facebook" | "instagram";

/** Reels and Stories share the same sources, never the automatic feed canvas. */
export function planBoosterVerticalImages(
  source: string,
  placements: Record<Channel, readonly MetaPublicationPlacement[]>,
) {
  const verticalOnly: Channel[] = [];
  const separateStory: Channel[] = [];
  if (!source.startsWith("inr_agent")) {
    for (const channel of ["facebook", "instagram"] as const) {
      if (!placements[channel].some(placement => placement !== "classic")) continue;
      if (placements[channel].includes("classic")) separateStory.push(channel);
      else verticalOnly.push(channel);
    }
  }
  return { verticalOnly, separateStory };
}

function isCustomized(image: ImagePayload, settings: Record<string, unknown>) {
  const transform = image.transform as { overlay?: unknown } | undefined;
  return image.isCustomized || image.imageDecisionMode === "customized" || Boolean(transform?.overlay) ||
    (Array.isArray(settings.customizedImageKeys) && settings.customizedImageKeys.includes(image.imageKey));
}

export function boosterVerticalFit(
  settings: Record<string, unknown>,
  images: readonly ImagePayload[],
): MetaVerticalFit {
  return settings.verticalFit === "cover" && !images.some(image => isCustomized(image, settings)) ? "cover" : "contain";
}

/** Older clients upload a feed derivative beside the original. Only use
 * account-owned public Booster paths. Never follow a caller-supplied URL,
 * private bucket or an unapproved substitute for a manual composition. */
export function legacyBoosterVerticalImages(
  accountId: string,
  images: ImagePayload[],
  settings: Record<string, unknown>,
  publicUrl: (path: string) => string,
): ImagePayload[] {
  return images.map(image => {
    const path = normalizeStorageDeliveryPath(image.originalStoragePath || "");
    if (!path || image.storagePath === path || isCustomized(image, settings) ||
      !canAccountUseStorageReference("booster", path, accountId)) return image;
    const url = publicUrl(path);
    if (!url) return image;
    return {
      ...image, storagePath: path, bucket: "booster", publicUrl: url, renderedUrl: url,
      name: image.originalName || image.name, type: image.originalType || image.type,
      imageDecisionMode: "original", imageDecisionLabel: "Originale", publicationReady: true,
    };
  });
}
