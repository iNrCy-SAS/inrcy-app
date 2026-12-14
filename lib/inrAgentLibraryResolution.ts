import "server-only";
import type { ImageBankAsset } from "./inrAgentPublicationPreparationTypes.ts";
import type { BoosterVideoChannelKey } from "./boosterVideoSettings.ts";
import { validateVideoDurationForChannel, YOUTUBE_LONG_UPLOAD_THRESHOLD_SECONDS } from "./videoPublicationPolicy.ts";
import { filterInrAgentLibraryVideoChannels, type InrAgentVideoChannelExclusion } from "./inrAgentLibraryVideo.ts";
import { InrAgentMediaUnderstandingError, isPermanentlyUnreadableInrAgentMedia } from "./inrAgentMediaUnderstandingError.ts";
import { prepareInrAgentExistingPublicationImages } from "@/lib/inrAgentPublicationMediaAnalysis";
import { loadRecentMediaUsage, pickImportedLibraryAsset, selectInrAgentLibraryFallbacks, inrAgentLibraryMediaSelection } from "@/lib/inrAgentPublicationMediaSelection";

type LibraryChoice = "librarySingle" | "libraryVideo";
export type LibraryResolution = {
  choice: LibraryChoice | "singleImage" | "video8s";
  fallback?: "image" | "video" | "ai";
  selection?: ReturnType<typeof inrAgentLibraryMediaSelection>;
  previewFrame?: import("@/lib/boosterPublishGeneration").BoosterAiImage;
  preparedImages?: Awaited<ReturnType<typeof prepareInrAgentExistingPublicationImages>>;
  exclusions: InrAgentVideoChannelExclusion[];
};

// A retry of a billable generation must keep the original request even if
// new uploads arrived in the meantime. Only storage IDs are reused for imports.
export async function resolveInrAgentLibraryMedia(args: {
  userId: string;
  choice: LibraryChoice;
  channels: BoosterVideoChannelKey[];
  snapshot?: Record<string, unknown>;
}): Promise<LibraryResolution> {
  const { userId, choice, channels, snapshot } = args;
  const replay = snapshot?.mediaChoice;
  if (replay === "video8s" || replay === "singleImage") return { choice: replay, fallback: "ai", exclusions: [] };
  const saved = Array.isArray(snapshot?.existingAssets) ? snapshot.existingAssets[0] : undefined;
  const recentMediaUsage = await loadRecentMediaUsage(userId);
  const allowImage = channels.some(channel => channel !== "youtube_shorts" && channel !== "dailymotion");
  let temporaryVideoFailure = false;
  const owner = { userId, recentMediaUsage };
  if (choice === "libraryVideo" && (replay !== "librarySingle" || !allowImage)) {
    const [{ probeStoredBoosterVideoForPublication }, { loadInrAgentLibraryVideoCapabilities }, { readInrAgentLibraryVideoFrame }] = await Promise.all([
      import("@/lib/boosterVideoVariantServer"), import("@/lib/inrAgentLibraryVideoCapabilities"),
      import("@/lib/inrAgentVideoPreparation"),
    ]);
    const first = await pickImportedLibraryAsset({ ...owner, kind: "video", reuseLibraryAsset: saved });
    let capabilities: Awaited<ReturnType<typeof loadInrAgentLibraryVideoCapabilities>> = {};
    const started = Date.now();
    async function check(asset: ImageBankAsset, alternate: boolean): Promise<LibraryResolution | null> {
      // Duration stored by the upload client is a sorting hint, never a proof.
      const probe = await probeStoredBoosterVideoForPublication({
        accountId: userId, bucket: asset.bucket, storagePath: asset.storagePath,
      }).catch(async (error: unknown) => {
        if (error instanceof Error && error.message === "video_fallback_probe_incomplete") return null;
        if (error instanceof Error && error.message === "video_fallback_signed_url_unavailable") {
          const { probeStorageObject } = await import("@/lib/safeStorageSignedUrl");
          if (await probeStorageObject(asset.bucket, asset.storagePath) === "missing") return null;
        }
        temporaryVideoFailure = true;
        return null;
      });
      if (!probe || !probe.duration || probe.duration <= 0 || !Number.isFinite(probe.duration)) return null;
      const duration = probe.duration;
      const toCheck = channels.filter(channel =>
        (channel === "tiktok" && capabilities.tiktokAccountLimitVerified === undefined) ||
        (channel === "youtube_shorts" && duration > YOUTUBE_LONG_UPLOAD_THRESHOLD_SECONDS && !capabilities.youtubeLongUploadsStatus));
      if (toCheck.length) capabilities = {
        ...capabilities, ...await loadInrAgentLibraryVideoCapabilities(userId, toCheck, probe.duration),
      };
      const selection = filterInrAgentLibraryVideoChannels(channels, {
        name: asset.storagePath.split("/").pop(), type: asset.mimeType, storagePath: asset.storagePath,
        durationSeconds: probe.duration, sizeBytes: probe.sizeBytes, width: probe.width, height: probe.height,
        videoCodec: probe.videoCodec, audioCodec: probe.audioCodec, frameRate: probe.frameRate,
        hasAudio: probe.hasAudio, containerFormats: probe.containerFormats, pixelFormat: probe.pixelFormat,
        ...capabilities,
      });
      if (!selection.channels.length) return null;
      const previewFrame = await readInrAgentLibraryVideoFrame(probe.publicUrl).catch(() => {
        temporaryVideoFailure = true;
        return null;
      });
      if (!previewFrame) return null;
      const verified = { ...asset, duration: probe.duration, size: probe.sizeBytes, width: probe.width, height: probe.height };
      return {
        choice: "libraryVideo", selection: inrAgentLibraryMediaSelection(verified, recentMediaUsage),
        previewFrame, exclusions: selection.exclusions,
        fallback: alternate || snapshot?.libraryFallback === "video" || choice !== "libraryVideo" ? "video" : undefined,
      };
    }
    const primary = first && await check(first, false);
    if (primary) return primary;
    if (first || saved) {
      const remaining = await selectInrAgentLibraryFallbacks({ ...owner, kind: "video", exclude: first ? [first] : [] });
      const score = (asset: ImageBankAsset) => !asset.duration ? 0.5 : channels.filter(channel =>
        validateVideoDurationForChannel({ channel, durationSeconds: asset.duration, ...capabilities }).ok).length;
      // Preserve the library rotation for equally suitable clips. Leave time
      // for image fallback and the writer if many originals cannot be read.
      const ranked = remaining.map(asset => ({ asset, score: score(asset) })).sort((a,b) => b.score - a.score);
      for (const [index, { asset }] of ranked.entries()) {
        if (index && Date.now() - started > 60_000) break;
        const next = await check(asset, true);
        if (next) return next;
      }
    }
  }

  if (allowImage) {
    const photoSearchStartedAt = Date.now();
    const photo = await pickImportedLibraryAsset({ ...owner, kind: "image", reuseLibraryAsset: replay === "librarySingle" ? saved : undefined });
    if (photo) {
      const readPhoto = async (item: ImageBankAsset): Promise<LibraryResolution | null> => {
        try {
          const preparedImages = await prepareInrAgentExistingPublicationImages([item], async () => null);
          if (!preparedImages.imagesForAI.get(item)?.length) return null;
          return { choice: "librarySingle", selection: inrAgentLibraryMediaSelection(item, recentMediaUsage),
            preparedImages, exclusions: [], fallback: choice === "libraryVideo" ? "image" : undefined };
        } catch (error) {
          if (!isPermanentlyUnreadableInrAgentMedia(error)) throw error;
          return null;
        }
      };
      const original = await readPhoto(photo);
      if (original) return original;
      const alternatives = await selectInrAgentLibraryFallbacks({ ...owner, kind: "image", exclude: [photo] });
      for (const candidate of alternatives) {
        if (Date.now() - photoSearchStartedAt > 60_000) break;
        const replacement = await readPhoto(candidate);
        if (replacement) return replacement;
      }
    }
  }
  // A transient outage is not proof that the library is empty. Retry before billing.
  if (temporaryVideoFailure) throw new InrAgentMediaUnderstandingError("storage");
  // Delegate credit checks, consent, formats and idempotency to the normal IA path.
  return { choice: allowImage ? "singleImage" : "video8s", fallback: "ai", exclusions: [] };
}
