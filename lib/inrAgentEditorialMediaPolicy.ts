import { normalizeInrAgentPublicationMediaTypes } from "./inrAgentSettings.ts";
import { inrAgentPublicationImageCount, inrAgentWeightedPublicationChoice, isInrAgentVideoChoice, type InrAgentPublicationMediaChoice, type InrAgentPublicationMediaMix } from "./inrAgentPublicationMediaMix.ts";

export const INR_AGENT_EDITORIAL_VIDEO_RATIO = 0.1;
export const INR_AGENT_EDITORIAL_MIN_SLOTS_FOR_VIDEO = 8;

export type InrAgentPublicationMedia = {
  mediaKind: "image" | "video";
  imageCount: 0 | 1 | 3 | 5;
  mediaChoice?: InrAgentPublicationMediaChoice;
  videoDurationSeconds?: 8;
};

/** Only an explicit saved opt-in changes the historical ten-publication mix. */
export function normalizeInrAgentPublicationMediaRotation(value: unknown): "alternating" | null {
  return value === "alternating" ? value : null;
}

/** A one-based publication ordinal, independent of the visible planning window. */
export function inrAgentPublicationMediaAt(
  sequence: number,
  mediaTypes: unknown,
  rotation?: unknown,
  mix?: InrAgentPublicationMediaMix,
): InrAgentPublicationMedia {
  if (mix) {
    const mediaChoice = inrAgentWeightedPublicationChoice(sequence, mix);
    if (isInrAgentVideoChoice(mediaChoice)) return {
      mediaChoice, mediaKind: "video", imageCount: 0,
      ...(mediaChoice === "video8s" ? { videoDurationSeconds: 8 as const } : {}),
    };
    return { mediaChoice, mediaKind: "image", imageCount: inrAgentPublicationImageCount(mediaChoice) };
  }
  const ordinal = Number.isFinite(sequence) ? Math.max(1, Math.floor(sequence)) : 1;
  const position = (ordinal - 1) % 10;
  const selected = normalizeInrAgentPublicationMediaTypes(mediaTypes);
  if (normalizeInrAgentPublicationMediaRotation(rotation)) {
    const cycle: InrAgentPublicationMedia[] = [{ mediaKind: "image", imageCount: 1 }];
    if (selected.video) cycle.push({ mediaKind: "video", imageCount: 0, videoDurationSeconds: 8 });
    if (selected.carousel) cycle.push({ mediaKind: "image", imageCount: 3 });
    return cycle[(ordinal - 1) % cycle.length];
  }
  if (selected.video && position === 9) {
    return { mediaKind: "video", imageCount: 0, videoDurationSeconds: 8 };
  }
  return {
    mediaKind: "image",
    imageCount: selected.carousel && (position === 3 || position === 7) ? 3 : 1,
  };
}

/**
 * Legacy mix retained for historical callers. New plans and instant preparation
 * use inrAgentPublicationMediaAt and the professional's explicit opt-in choices.
 */
export function inrAgentEditorialVideoCount(totalSlotsRaw: number): number {
  const totalSlots = Math.max(0, Math.floor(Number(totalSlotsRaw) || 0));
  if (totalSlots < INR_AGENT_EDITORIAL_MIN_SLOTS_FOR_VIDEO) return 0;
  return Math.max(1, Math.round(totalSlots * INR_AGENT_EDITORIAL_VIDEO_RATIO));
}

/**
 * Keeps one-shot publications on the same cumulative media mix as the
 * editorial calendar. The decision is quota-balanced rather than random:
 * an account that already received too many videos is forced back to images
 * until the configured ratio is restored, and two consecutive videos cannot
 * be produced while the history is healthy.
 */
export function inrAgentNextInstantMediaKind(args: {
  preparedPublications: number;
  videoPublications: number;
}): "image" | "video" {
  const preparedPublications = Math.max(
    0,
    Math.floor(Number(args.preparedPublications) || 0)
  );
  const videoPublications = Math.min(
    preparedPublications,
    Math.max(0, Math.floor(Number(args.videoPublications) || 0))
  );
  const targetAfterNextPublication = inrAgentEditorialVideoCount(
    preparedPublications + 1
  );

  return videoPublications < targetAfterNextPublication ? "video" : "image";
}
