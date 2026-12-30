import {
  getBoosterImageDisplayPlan,
  getBoosterImageRenderDimensions,
  getBoosterImageSafetyBackgroundMode,
  getBoosterImageSequenceTargetRatio,
} from "../../../../lib/boosterImageDecision.ts";
import type { PreviewImage, RenderPreset } from "../../_components/channel-image-adapter/types";
import type { ChannelImageEditorState, ImageMeta } from "./publishModal.shared";

const vertical = { width: 1080, height: 1920 };

/** Project each placement from the selected source. Only a deliberate user
 * composition (overlay, zoom, etc.) is treated as an already rendered frame. */
export function metaImagePreviews(
  channel: "facebook" | "instagram",
  editor: ChannelImageEditorState,
  urls: Record<string, string>,
  metadata: Record<string, ImageMeta>,
  preset: RenderPreset,
) {
  const keys = editor.imageKeys;
  const custom = new Set(keys.filter(key => editor.customizedImageKeys?.includes(key) || editor.transforms[key]?.overlay));
  const sequenceRatio = getBoosterImageSequenceTargetRatio({
    channel, metas: keys.map(key => metadata[key]),
    firstImageCustomizedTargetRatio: custom.has(keys[0]) ? preset.width / preset.height : null,
  });
  const images: PreviewImage[] = keys.map(key => {
    const meta = metadata[key];
    const plan = getBoosterImageDisplayPlan({
      channel, meta, customized: custom.has(key), requiredTargetRatio: sequenceRatio,
    });
    const ratio = plan.previewRatio ?? sequenceRatio;
    return {
      previewUrl: urls[key], imageMeta: meta,
      preset: plan.preserveSourceComposition && meta?.height && meta.width ? meta
        : getBoosterImageRenderDimensions({ baseWidth: preset.width, baseHeight: preset.height, targetRatio: ratio }),
      transform: custom.has(key) ? editor.transforms[key]
        : { fit: plan.automaticFit, backgroundMode: getBoosterImageSafetyBackgroundMode(channel) },
    };
  });
  const needsFit = (meta?: RenderPreset) => Boolean(meta?.width && meta.height && Math.abs(meta.width * 16 - meta.height * 9) > 9);
  const adjustable = !custom.size && keys.some(key => needsFit(metadata[key]));
  const verticalFit = adjustable && editor.verticalFit === "cover" ? "cover" : "contain";
  const verticalImages: PreviewImage[] = images.map((image, index) => {
    const composedSource = custom.has(keys[index]) ? image : undefined;
    const fit = composedSource ? "contain" : verticalFit;
    return {
      previewUrl: image.previewUrl, imageMeta: image.imageMeta, preset: vertical, composedSource,
      verticalBackdrop: fit === "contain" && needsFit(composedSource?.preset ?? image.imageMeta),
      transform: { fit },
    };
  });
  return { images, image: images[0] ?? null, verticalImages, verticalFit: adjustable ? verticalFit : undefined } as const;
}
