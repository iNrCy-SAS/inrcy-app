import "server-only";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { getBoosterImageDecision } from "@/lib/boosterImageDecision";
import { bindInrAgentMediaFormatVariants, type InrAgentMediaFormatVariants } from "@/lib/inrAgentMediaFormats";
import type { ImageBankAsset } from "@/lib/inrAgentPublicationPreparationTypes";
import { INR_MEDIA_IMAGE_MAX_BYTES } from "@/lib/mediaRules";
import { buildStorageContentUrl } from "@/lib/storageContentUrl";
import { canAccountUseStorageReference } from "@/lib/storageDeliveryPolicy";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { toExactStorageArrayBuffer } from "@/lib/supabaseStorageBinary";

type Bindings = ReturnType<typeof bindInrAgentMediaFormatVariants<ImageBankAsset>>;
type PreviewImage = ImageBankAsset & { sourceMediaId?: string; sourceStoragePath?: string; sourceBucket?: string };
const privateBucket = "inrcy-pro-media";

/** Only for a newly selected, single stock/imported photo before manual review.
 * The approved bytes, including any margins, become the actual channel image.
 * Never invoked by scheduling, dispatch, retry or a manual media replacement. */
export async function prepareInstagramImagePreview(accountId: string, source: ImageBankAsset, bindings: Bindings | null) {
  const owned = source.librarySource === "pro_media_library" && source.source === "pro_media_library" && source.bucket === privateBucket;
  const stock = source.librarySource === "inrcy_image_bank" && source.bucket === "inrcy-image-bank";
  if ((!owned && !stock) || !source.id || source.mediaType !== "image" ||
      !canAccountUseStorageReference(source.bucket, source.storagePath, accountId)) return bindings;
  // An existing channel choice or a distinct native Story always wins.
  if (bindings && (bindings.mediaFormatVariants.kind !== "image" ||
      [bindings.imagesByChannel.instagram, bindings.imagesByPlacement.instagram?.classic,
       bindings.imagesByPlacement.instagram?.story, bindings.imagesByPlacement.instagram?.reel]
        .some(items => items?.length !== 1 || items[0] !== source))) return bindings;

  try {
    const downloaded = await supabaseAdmin.storage.from(source.bucket).download(source.storagePath);
    if (downloaded.error || !downloaded.data?.size || downloaded.data.size > INR_MEDIA_IMAGE_MAX_BYTES) return bindings;
    const bytes = Buffer.from(await downloaded.data.arrayBuffer());
    const image = sharp(bytes, { failOn: "error" });
    const meta = await image.metadata();
    if (!meta.width || !meta.height || (meta.pages ?? 1) !== 1) return bindings;
    const rotated = (meta.orientation ?? 1) >= 5;
    const width = rotated ? meta.height : meta.width, height = rotated ? meta.width : meta.height;
    const sourceHash = createHash("sha256").update(JSON.stringify([source.bucket, source.id, source.storagePath])).update(bytes).digest("hex");
    const directory = `users/${accountId}/agent-instagram/${sourceHash}`;
    const store = supabaseAdmin.storage.from(privateBucket);
    const existing = await store.list(directory);
    if (existing.error) return bindings;

    async function prepare(placement: "classic" | "story"): Promise<PreviewImage> {
      const decision = getBoosterImageDecision({ channel: "instagram", publicationPlacement: placement, meta: { width, height } });
      if (decision.mode === "original" && meta.format === "jpeg") return { ...source, width, height, mimeType: "image/jpeg" };
      // Instagram also needs JPEG. Show any required conversion now, even
      // when the original dimensions can be retained without a canvas.
      const target = decision.mode === "original" ? { width, height } : { width: 1080, height: placement === "story" ? 1920 : 1350 };
      const rendered = image.clone().rotate();
      if (decision.mode !== "original") rendered.resize({ ...target, fit: "contain", background: "#0d1320" });
      const output = await rendered.flatten({ background: "#0d1320" }).jpeg({ quality: 92, progressive: false }).toBuffer();
      const digest = createHash("sha256").update(output).digest("hex");
      const name = `${placement}-${digest}.jpg`;
      const path = `${directory}/${name}`;
      const url = buildStorageContentUrl(privateBucket, path);
      if (!url) throw new Error("instagram_preview_unavailable");
      // Reuse only a byte-identical result of this source. Never overwrite an
      // object that could already be displayed or linked to a scheduled post.
      if (!existing.data?.some(item => item.name === name)) {
        const saved = await store.upload(path, toExactStorageArrayBuffer(output), { contentType: "image/jpeg", upsert: false });
        if (saved.error) throw saved.error;
      } else {
        const prior = await store.download(path);
        if (prior.error || prior.data.size !== output.length || !output.equals(Buffer.from(await prior.data.arrayBuffer()))) {
          throw new Error("instagram_preview_mismatch");
        }
      }
      // A variant is not the library UUID: refreshing that UUID would show
      // the original instead of the exact approved canvas.
      return {
        ...source, id: `instagram-${digest}`, source: "inr_agent_instagram_preview", librarySource: undefined,
        bucket: privateBucket, storagePath: path, url, mimeType: "image/jpeg", size: output.length, ...target,
        sourceMediaId: source.id, sourceStoragePath: source.storagePath, sourceBucket: source.bucket,
      };
    }

    const portrait = await prepare("classic");
    const story = await prepare("story");
    const variants: InrAgentMediaFormatVariants<ImageBankAsset> = {
      version: 1, kind: "image", defaultFormat: "portrait", byFormat: { portrait: [portrait], story: [story] },
    };
    const instagram = bindInrAgentMediaFormatVariants({ variants, channels: ["instagram"] });
    return {
      ...bindings,
      mediaFormatVariantsByChannel: { instagram: variants },
      imagesByChannel: { ...bindings?.imagesByChannel, ...instagram.imagesByChannel },
      imagesByPlacement: { ...bindings?.imagesByPlacement, ...instagram.imagesByPlacement },
    };
  } catch {
    // Keep the original and the existing strict per-placement preflight.
    // A local preview failure must never trigger generation or a replacement.
    return bindings;
  }
}
