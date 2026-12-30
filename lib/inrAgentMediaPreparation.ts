import "server-only";
import { prepareBoosterImagesByChannelOnServer, type BoosterServerImagePayload, type BoosterServerImagePreparationResult } from "@/lib/boosterImageServerPreparation";
import type { BoosterImageChannel } from "@/lib/boosterImageDecision";
import { readInrAgentPublicationSelection } from "@/lib/inrAgentPublicationPlacement";

type RecordValue = Record<string, unknown>;
const record = (value: unknown): RecordValue => value && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : {};

type ImageFailure = NonNullable<BoosterServerImagePreparationResult["failuresByChannel"][BoosterImageChannel]>;
type PreparedImages = BoosterServerImagePreparationResult & {
  imagesByPlacement: Record<string, Record<string, BoosterServerImagePayload[]>>;
  failuresByTarget: Record<string, ImageFailure>;
  dispatchFailuresByChannel: BoosterServerImagePreparationResult["failuresByChannel"];
};

/** Prepare the selected files separately; alternate formats are never a carousel. */
export async function prepareInrAgentPublicationImages(args: {
  accountId: string;
  channels: BoosterImageChannel[];
  payload: unknown;
  readImages: (channel: string, override?: unknown[]) => Promise<BoosterServerImagePayload[]>;
}): Promise<PreparedImages> {
  const root = record(args.payload);
  const rawByPlacement = record(root.imagesByPlacement || record(root.publishPayload).imagesByPlacement);
  const output: PreparedImages = {
    imagesByChannel: {}, imageSettingsByChannel: {}, imagesByPlacement: {}, warnings: [],
    failuresByChannel: {}, failuresByTarget: {}, dispatchFailuresByChannel: {},
  };
  await Promise.all(args.channels.map(async channel => {
    const selection = channel === "facebook" || channel === "instagram" ? readInrAgentPublicationSelection(root, channel) : null;
    const primary = selection?.primaryPlacement || "classic";
    const placements = selection?.placements ?? [primary];
    for (const placement of placements) {
      const explicit = record(rawByPlacement[channel])[placement];
      let failure: ImageFailure | undefined;
      let images: BoosterServerImagePayload[] = [];
      if (placement !== primary && (!Array.isArray(explicit) || !explicit.length)) {
        failure = { code: "agent_image_format_requires_generation", retryable: false, imageKeys: [],
          error: "La version Story 9:16 n’est pas prête. Réactivez le format Story pour créer sa version verticale sans couper l’image classique." };
      } else {
        try {
          const result = await prepareBoosterImagesByChannelOnServer({
            accountId: args.accountId, channels: [channel],
            images: await args.readImages(channel, Array.isArray(explicit) ? explicit : undefined),
            automaticFit: "contain", preserveSourceComposition: true, placementsByChannel: { [channel]: placement },
          });
          output.warnings.push(...result.warnings);
          failure = result.failuresByChannel[channel];
          images = result.imagesByChannel[channel] || [];
          if (!failure && !images.length) throw new Error("empty_prepared_images");
          if (!failure && (placement === primary || !output.imagesByChannel[channel])) {
            // The common validator needs an available source. Each target still
            // gets only its explicitly prepared files, including an empty list.
            output.imagesByChannel[channel] = images;
            Object.assign(output.imageSettingsByChannel, result.imageSettingsByChannel);
          }
        } catch {
          failure = { code: "workspace_image_preparation_failed", retryable: true, imageKeys: [],
            error: "Les images de ce format n’ont pas pu être préparées. Les autres formats restent disponibles." };
        }
      }
      if (selection) (output.imagesByPlacement[channel] ??= {})[placement] = failure ? [] : images;
      if (!failure) continue;
      // Full-plan approval must still reject any missing format, but the
      // dispatcher must never turn a missing Story into a failed feed post.
      if (output.failuresByChannel[channel]?.retryable !== false) output.failuresByChannel[channel] = failure;
      if (placements.length > 1) output.failuresByTarget[`${channel}:${placement}`] = failure;
      else output.dispatchFailuresByChannel[channel] = failure;
    }
  }));
  return output;
}
