import "server-only";

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import sharp from "sharp";

import { MEDIA_SOUNDTRACK_NONE } from "@/lib/mediaSoundtrackSelection";
import { loadAiMediaSoundtrack, type LoadedAiMediaSoundtrack } from "@/lib/aiMediaGenerationSoundtracks";
import {
  probeVideoSource,
  resolveVideoNormalizationFfmpegPath,
} from "@/lib/mediaVideoNormalizer";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { toExactStorageArrayBuffer } from "@/lib/supabaseStorageBinary";
import { getMetaImageMotionDuration, META_IMAGE_SOUNDTRACK_ASSET_SECONDS } from "@/lib/metaImageMotionTiming";
import type { PersistedVideoAttachment } from "@/app/api/booster/publish-now/publishNow.foundations";

const execFileAsync = promisify(execFile);
const OUTPUT_WIDTH = 1_080;
const OUTPUT_HEIGHT = 1_920;
const OUTPUT_FPS = 30;
const TRANSITION_SECONDS = 0.35;
const MAX_SOURCE_IMAGE_BYTES = 25 * 1024 * 1024;
const PIPELINE_VERSION = "instagram-image-motion-v4-media-timing";

type InstagramImageMotionPlacement = "reel" | "story";
export type MetaVerticalFit = "contain" | "cover";
/** The old cache key is read-only and reserved for a verified pending dispatch. */
export type MetaVerticalFrame = MetaVerticalFit | "resume-existing";
type StoryAudioPosition = { index: number; count: number };

function safeSegment(value: string, fallback: string) {
  const cleaned = String(value || "")
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 96);
  return cleaned || fallback;
}

function publicBoosterUrl(storagePath: string) {
  return (
    supabaseAdmin.storage.from("booster").getPublicUrl(storagePath).data
      .publicUrl || ""
  );
}

function buildAttachment(args: {
  storagePath: string;
  size: number;
  placement: InstagramImageMotionPlacement;
  soundtrackId: string;
  soundtrackStartMs?: number;
  soundtrackAttribution?: string;
  sourceCount: number;
  durationSeconds: number;
  soundtrackAssetDurationSeconds: number;
}): PersistedVideoAttachment {
  const publicUrl = publicBoosterUrl(args.storagePath);
  if (!publicUrl) throw new Error("instagram_image_motion_public_url_missing");
  return {
    name:
      args.placement === "story"
        ? "Story iNrCy.mp4"
        : "Reel iNrCy.mp4",
    type: "video/mp4",
    size: args.size,
    duration: args.durationSeconds,
    url: publicUrl,
    publicUrl,
    storagePath: args.storagePath,
    bucket: "booster",
    thumbnailUrl: null,
    thumbnailStoragePath: null,
    thumbnailBucket: null,
    sourceMetadata: {
      width: OUTPUT_WIDTH,
      height: OUTPUT_HEIGHT,
      duration: args.durationSeconds,
      orientation: "vertical",
      videoCodec: "h264",
      audioCodec: "aac",
      frameRate: OUTPUT_FPS,
      hasAudio: true,
      containerFormats: ["mov", "mp4", "m4a", "3gp", "3g2", "mj2"],
      pixelFormat: "yuv420p",
      compatibilityProof: "server_ffmpeg",
      source: PIPELINE_VERSION,
      sourceImageCount: args.sourceCount,
      soundtrackId: args.soundtrackId,
      ...(args.soundtrackStartMs ? { soundtrackStartMs: args.soundtrackStartMs } : {}),
      ...(args.soundtrackAttribution ? { soundtrackAttribution: args.soundtrackAttribution } : {}),
      soundtrackAssetDurationSeconds: args.soundtrackAssetDurationSeconds,
    },
  };
}

async function readCachedAttachment(args: {
  storagePath: string;
  placement: InstagramImageMotionPlacement;
  soundtrackId: string;
  soundtrackStartMs?: number;
  soundtrackAttribution?: string;
  sourceCount: number;
  durationSeconds: number;
  soundtrackAssetDurationSeconds: number;
}) {
  const cached = await supabaseAdmin.storage
    .from("booster")
    .download(args.storagePath);
  if (cached.error || !cached.data || cached.data.size < 1_000) return null;
  return buildAttachment({ ...args, size: cached.data.size });
}

async function downloadSourceImage(storagePath: string) {
  const result = await supabaseAdmin.storage
    .from("booster")
    .download(storagePath);
  if (result.error || !result.data) {
    throw new Error(
      result.error?.message || "instagram_image_motion_source_unavailable",
    );
  }
  if (
    result.data.size < 32 ||
    result.data.size > MAX_SOURCE_IMAGE_BYTES ||
    !String(result.data.type || "").toLowerCase().startsWith("image/")
  ) {
    throw new Error("instagram_image_motion_source_invalid");
  }
  return Buffer.from(await result.data.arrayBuffer());
}

async function composeVerticalFrame(source: Buffer, preserveComposition = false, verticalFit: MetaVerticalFit = "contain") {
  const metadata = await sharp(source, { failOn: "error" }).metadata();
  if (!metadata.width || !metadata.height) {
    throw new Error("instagram_image_motion_dimensions_missing");
  }
  const rotated = Number(metadata.orientation || 1) >= 5 && Number(metadata.orientation || 1) <= 8;
  const width = rotated ? metadata.height : metadata.width;
  const height = rotated ? metadata.width : metadata.height;
  const nativeFrame = Math.abs(width * OUTPUT_HEIGHT - height * OUTPUT_WIDTH) <= 1;
  if (preserveComposition && !nativeFrame) throw new Error("instagram_image_motion_native_frame_mismatch");
  // A native vertical composition already fills the frame. Only an explicit
  // user choice can crop a different aspect ratio.
  if (nativeFrame || verticalFit === "cover") {
    return sharp(source, { failOn: "error" }).rotate()
      .resize(OUTPUT_WIDTH, OUTPUT_HEIGHT, { fit: "cover", position: "centre" })
      .jpeg({ quality: 91, chromaSubsampling: "4:2:0" }).toBuffer();
  }

  const background = await sharp(source, { failOn: "error" })
    .rotate()
    .resize(OUTPUT_WIDTH, OUTPUT_HEIGHT, { fit: "cover" })
    .blur(28)
    .modulate({ brightness: 0.58, saturation: 0.82 })
    .jpeg({ quality: 88, chromaSubsampling: "4:2:0" })
    .toBuffer();
  const foreground = await sharp(source, { failOn: "error" })
    .rotate()
    .resize(OUTPUT_WIDTH, OUTPUT_HEIGHT, {
      fit: "inside",
      withoutEnlargement: false,
    })
    .jpeg({ quality: 92, chromaSubsampling: "4:2:0" })
    .toBuffer();

  return sharp(background)
    .composite([{ input: foreground, gravity: "center" }])
    .jpeg({ quality: 91, chromaSubsampling: "4:2:0" })
    .toBuffer();
}

function buildMotionFilter(imageCount: number, outputDurationSeconds: number, position?: StoryAudioPosition, startMs = 0) {
  const clipDuration =
    (outputDurationSeconds + TRANSITION_SECONDS * (imageCount - 1)) /
    imageCount;
  const filters: string[] = [];

  for (let index = 0; index < imageCount; index += 1) {
    // The JPEG is the final composition. Keep all four edges through the
    // whole clip, including transitions between photos with different ratios.
    const framing = `scale=${OUTPUT_WIDTH}:${OUTPUT_HEIGHT},fps=${OUTPUT_FPS}`;
    filters.push(
      `[${index}:v]${framing},trim=duration=${clipDuration.toFixed(4)},setpts=PTS-STARTPTS,setsar=1,format=yuv420p,fps=${OUTPUT_FPS},settb=1/${OUTPUT_FPS}[v${index}]`,
    );
  }

  let videoLabel = "[v0]";
  for (let index = 1; index < imageCount; index += 1) {
    const nextLabel = `[vx${index}]`;
    const offset = index * (clipDuration - TRANSITION_SECONDS);
    filters.push(
      // FFmpeg 7's setpts clears frame_rate to 1/0. Always restore CFR AFTER
      // timestamp edits, both on inputs and between consecutive transitions.
      `${videoLabel}[v${index}]xfade=transition=fade:duration=${TRANSITION_SECONDS}:offset=${offset.toFixed(4)},setpts=PTS-STARTPTS,fps=${OUTPUT_FPS},settb=1/${OUTPUT_FPS}${nextLabel}`,
    );
    videoLabel = nextLabel;
  }
  filters.push(
    `${videoLabel}trim=duration=${outputDurationSeconds},setpts=PTS-STARTPTS,fps=${OUTPUT_FPS},settb=1/${OUTPUT_FPS},fade=t=in:st=0:d=0.22,fade=t=out:st=${(outputDurationSeconds - 0.45).toFixed(4)}:d=0.45[vout]`,
  );
  // Keep the phrase continuous across consecutive Stories. The short fades
  // suppress boundary clicks without restarting the song at each photo.
  const startSeconds = startMs / 1000 + (position?.index ?? 0) * outputDurationSeconds;
  const trimStart = startSeconds ? `start=${startSeconds}:` : "";
  const fadeIn = position?.index ? 0.03 : 0.3;
  const fadeOut = position && position.index < position.count - 1 ? 0.03 : 0.8;
  filters.push(
    `[${imageCount}:a]aresample=48000,aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,atrim=${trimStart}duration=${outputDurationSeconds},asetpts=PTS-STARTPTS,afade=t=in:st=0:d=${fadeIn},afade=t=out:st=${(outputDurationSeconds - fadeOut).toFixed(4)}:d=${fadeOut},volume=0.22[aout]`,
  );
  return { filter: filters.join(";"), clipDuration };
}

/** Native photo Stories use one full-height JPEG per selected photo, in order.
 * Prepare every frame before the first remote publication; retries reuse the
 * same immutable account/publication-scoped derivatives. No AI call is made. */
export async function prepareMetaImageStoryPhotos(args: {
  accountId: string;
  publicationId: string;
  imageStoragePaths: readonly string[];
  preserveComposition?: boolean;
  verticalFit?: MetaVerticalFrame;
  signal?: AbortSignal;
}): Promise<Array<{ url: string; storagePath: string; sourceIdentity: string }>> {
  if (!args.imageStoragePaths.length || args.imageStoragePaths.length > 5 || args.imageStoragePaths.some(value => !String(value || "").trim())) throw new Error("meta_story_source_invalid");
  const urls: Array<{ url: string; storagePath: string; sourceIdentity: string }> = [];
  for (const sourcePath of args.imageStoragePaths) {
    args.signal?.throwIfAborted();
    const signature = createHash("sha256").update(JSON.stringify({
      version: "meta-photo-story-v1", accountId: args.accountId, publicationId: args.publicationId, sourcePath,
      preserveComposition: args.preserveComposition === true,
      ...(!args.preserveComposition && args.verticalFit !== "resume-existing" ? { framing: "full-frame-v2", verticalFit: args.verticalFit || "contain" } : {}),
    })).digest("hex").slice(0, 24);
    const storagePath = `${safeSegment(args.accountId, "account")}/meta-story-photos/${safeSegment(args.publicationId, "publication")}-${signature}.jpg`;
    const cached = await supabaseAdmin.storage.from("booster").download(storagePath);
    let frame: Buffer;
    if (cached.error || !cached.data || cached.data.size < 1_000 || cached.data.type !== "image/jpeg") {
      if (args.verticalFit === "resume-existing") throw new Error("meta_story_original_frame_missing");
      const source = await downloadSourceImage(sourcePath);
      frame = await composeVerticalFrame(source, args.preserveComposition, args.verticalFit);
      args.signal?.throwIfAborted();
      const saved = await supabaseAdmin.storage.from("booster").upload(storagePath, toExactStorageArrayBuffer(frame), { contentType: "image/jpeg", cacheControl: "31536000", upsert: false });
      if (saved.error) {
        const wonRace = await supabaseAdmin.storage.from("booster").download(storagePath);
        if (wonRace.error || !wonRace.data || wonRace.data.size < 1_000 || wonRace.data.type !== "image/jpeg") throw new Error(saved.error.message);
        frame = Buffer.from(await wonRace.data.arrayBuffer());
      }
    } else frame = Buffer.from(await cached.data.arrayBuffer());
    const publicUrl = publicBoosterUrl(storagePath);
    if (!publicUrl) throw new Error("meta_story_public_url_missing");
    urls.push({ url: publicUrl, storagePath, sourceIdentity: `jpeg-sha256:${createHash("sha256").update(frame).digest("hex")}` });
  }
  return urls;
}

/**
 * Convertit les images choisies pour Instagram en une vraie vidéo verticale.
 * Le chemin Storage est déterministe : une reprise réutilise le MP4 déjà
 * préparé au lieu de refaire FFmpeg ou de créer un second média.
 */
export async function createInstagramImageMotionVideo(args: {
  accountId: string;
  publicationId: string;
  imageStoragePaths: readonly string[];
  placement: InstagramImageMotionPlacement;
  soundtrackPrompt: string;
  soundtrackId?: string | null;
  soundtrackStartMs?: number;
  /** Server-only compatibility override for existing eight-second Story checkpoints. */
  durationSeconds?: number;
  /** One loaded track may be shared by every Story in a series. */
  loadedSoundtrack?: LoadedAiMediaSoundtrack;
  /** Server-side only. Stable across sequence retries. */
  storyAudioPosition?: StoryAudioPosition;
  /** Agent supplies a native 9:16 image: no inset, background or zoom crop. */
  preserveComposition?: boolean;
  verticalFit?: MetaVerticalFrame;
  signal?: AbortSignal;
}): Promise<PersistedVideoAttachment> {
  args.signal?.throwIfAborted();
  const imageStoragePaths = Array.from(
    new Set(
      args.imageStoragePaths
        .map((value) => String(value || "").trim())
        .filter(Boolean),
    ),
  ).slice(0, 5);
  if (!imageStoragePaths.length) {
    throw new Error("instagram_image_motion_source_missing");
  }
  const defaultDurationSeconds = getMetaImageMotionDuration(imageStoragePaths.length, args.placement);
  const durationSeconds = args.durationSeconds ?? defaultDurationSeconds;
  if (durationSeconds !== defaultDurationSeconds && !(args.placement === "story" && durationSeconds === 8)) throw new Error("meta_image_motion_timing_invalid");

  const soundtrack = args.soundtrackId === MEDIA_SOUNDTRACK_NONE ? null : args.loadedSoundtrack || await loadAiMediaSoundtrack(args.soundtrackPrompt, {
    // Une publication garde la même piste lors d'une reprise idempotente,
    // tandis que deux Reels/Stories au brief identique varient réellement.
    selectionKey: `${args.accountId}:${args.publicationId}:${args.placement}`,
    durationSeconds: META_IMAGE_SOUNDTRACK_ASSET_SECONDS,
    soundtrackId: args.soundtrackId || undefined,
    ...(args.soundtrackStartMs ? { startMs: args.soundtrackStartMs } : {}),
    accountId: args.accountId,
    projectId: args.publicationId && `booster:${args.publicationId}`,
  });
  try {
    return await renderImageMotion(args, imageStoragePaths, durationSeconds, soundtrack);
  } finally {
    // A series owns its shared audio until its last clip, including cache hits.
    if (!args.loadedSoundtrack) await soundtrack?.cleanup?.().catch(() => undefined);
  }
}

async function renderImageMotion(
  args: Parameters<typeof createInstagramImageMotionVideo>[0],
  imageStoragePaths: string[],
  durationSeconds: number,
  soundtrack: LoadedAiMediaSoundtrack | null,
): Promise<PersistedVideoAttachment> {
  const startMs = soundtrack?.startMs ?? 0;
  const position = args.placement === "story" ? args.storyAudioPosition : undefined;
  if (position && (!Number.isInteger(position.count) || position.count < 1 || position.count > 5 ||
    !Number.isInteger(position.index) || position.index < 0 || position.index >= position.count)) throw new Error("meta_story_audio_position_invalid");
  const signature = createHash("sha256")
    .update(
      JSON.stringify({
        version: args.preserveComposition ? `${PIPELINE_VERSION}-native-v1` : PIPELINE_VERSION,
        ...(!args.preserveComposition && args.verticalFit !== "resume-existing" ? { framing: "full-frame-v2", verticalFit: args.verticalFit || "contain" } : {}),
        accountId: args.accountId,
        publicationId: args.publicationId,
        placement: args.placement,
        imageStoragePaths,
        soundtrackSha256: soundtrack?.sha256 ?? null,
        ...(startMs ? { soundtrackStartMs: startMs } : {}),
        ...(soundtrack?.attribution ? { soundtrackAttribution: soundtrack.attribution } : {}),
        ...(position ? { storyAudioPosition: position } : {}),
        durationSeconds,
      }),
    )
    .digest("hex")
    .slice(0, 24);
  const storagePath = `${safeSegment(args.accountId, "account")}/instagram-motion/${safeSegment(args.publicationId, "publication")}-${signature}.mp4`;
  const attachmentArgs = {
    storagePath,
    placement: args.placement,
    soundtrackId: soundtrack?.id ?? MEDIA_SOUNDTRACK_NONE,
    ...(startMs ? { soundtrackStartMs: startMs } : {}),
    ...(soundtrack?.attribution ? { soundtrackAttribution: soundtrack.attribution } : {}),
    sourceCount: imageStoragePaths.length,
    durationSeconds,
    soundtrackAssetDurationSeconds: soundtrack ? soundtrack.durationSeconds || META_IMAGE_SOUNDTRACK_ASSET_SECONDS : 0,
  } as const;

  const cached = await readCachedAttachment(attachmentArgs);
  if (cached) return cached;
  const verticalFit = args.verticalFit;
  if (verticalFit === "resume-existing") throw new Error("instagram_original_motion_missing");

  const temporaryDirectory = await mkdtemp(
    path.join(tmpdir(), "inrcy-instagram-motion-"),
  );
  try {
    const sources = await Promise.all(imageStoragePaths.map(downloadSourceImage));
    args.signal?.throwIfAborted();
    const frameBuffers = await Promise.all(sources.map((source) => composeVerticalFrame(source, args.preserveComposition, verticalFit)));
    const framePaths = await Promise.all(
      frameBuffers.map(async (buffer, index) => {
        const framePath = path.join(temporaryDirectory, `frame-${index}.jpg`);
        await writeFile(framePath, buffer);
        return framePath;
      }),
    );
    const outputPath = path.join(temporaryDirectory, "instagram-motion.mp4");
    const ffmpegPath = await resolveVideoNormalizationFfmpegPath();
    const { filter, clipDuration } = buildMotionFilter(framePaths.length, durationSeconds, position, startMs);
    const command = ["-hide_banner", "-nostdin", "-y"];
    for (const framePath of framePaths) {
      command.push(
        "-loop",
        "1",
        "-framerate",
        String(OUTPUT_FPS),
        "-t",
        String(clipDuration + 0.5),
        "-i",
        framePath,
      );
    }
    // Keep the existing Meta H.264/AAC contract, including on silent clips.
    // The audio filter trims this synthetic stereo source to the video length.
    if (soundtrack) command.push("-stream_loop", "-1", "-i", soundtrack.absolutePath);
    else command.push("-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo");
    command.push(
      "-filter_complex",
      filter,
      "-map",
      "[vout]",
      "-map",
      "[aout]",
      "-t",
      String(durationSeconds),
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "22",
      "-maxrate",
      "3M",
      "-bufsize",
      "6M",
      "-profile:v",
      "high",
      "-level",
      "4.1",
      "-pix_fmt",
      "yuv420p",
      "-r",
      String(OUTPUT_FPS),
      "-c:a",
      "aac",
      "-b:a",
      "128k",
      "-ar",
      "48000",
      "-ac",
      "2",
      "-movflags",
      "+faststart",
      "-map_metadata",
      "-1",
      ...(soundtrack?.attribution ? ["-metadata", `comment=${soundtrack.attribution}`] : []),
      outputPath,
    );

    await execFileAsync(ffmpegPath, command, {
      timeout: 150_000,
      maxBuffer: 8 * 1024 * 1024,
      windowsHide: true,
      signal: args.signal,
    });
    const [buffer, outputStats, probe] = await Promise.all([
      readFile(outputPath),
      stat(outputPath),
      probeVideoSource({
        ffmpegPath,
        inputPath: outputPath,
        timeoutMs: 45_000,
      }),
    ]);
    if (
      !buffer.byteLength ||
      outputStats.size < 1_000 ||
      probe.orientedWidth !== OUTPUT_WIDTH ||
      probe.orientedHeight !== OUTPUT_HEIGHT ||
      Math.abs(probe.durationSeconds - durationSeconds) > 0.35 ||
      !probe.hasAudio ||
      !["h264", "avc1"].includes(String(probe.videoCodec).toLowerCase())
    ) {
      throw new Error("instagram_image_motion_output_invalid");
    }

    const uploaded = await supabaseAdmin.storage
      .from("booster")
      .upload(storagePath, toExactStorageArrayBuffer(buffer), {
        contentType: "video/mp4",
        cacheControl: "31536000",
        upsert: false,
      });
    if (uploaded.error) {
      const wonRace = await readCachedAttachment(attachmentArgs);
      if (wonRace) return wonRace;
      throw new Error(uploaded.error.message);
    }
    return buildAttachment({ ...attachmentArgs, size: outputStats.size });
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true }).catch(
      () => undefined,
    );
  }
}
