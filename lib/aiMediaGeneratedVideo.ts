import "server-only";
import { AI_MEDIA_MAX_PROVIDER_VIDEO_DURATION_SECONDS } from "./aiMediaPendingVideo.ts";

import { execFile } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import type { LoadedAiMediaSoundtrack } from "@/lib/aiMediaGenerationSoundtracks";
import type { AiMediaVideoDuration } from "@/lib/aiMediaGenerationContracts";
import type { GeneratedAiNarrationAudio } from "@/lib/aiMediaNarrationAudio";
import type { NormalizedAiVideo } from "@/lib/aiMediaNormalizer";
import {
  agreeAiMediaFrameCrops,
  detectAiMediaUniformBorderCrop,
  scaleAiMediaFrameCrop,
  type AiMediaFrameCrop,
} from "./aiMediaFullFrame.ts";
import {
  probeVideoSource,
  resolveVideoNormalizationFfmpegPath,
} from "@/lib/mediaVideoNormalizer";
import { buildAiMediaNativeDialogueSubtitlesAss, buildAiMediaNarrationSubtitlesAss, estimateAiMediaNarrationSubtitleStartSeconds } from "./aiMediaNarrationSubtitles.ts";

const execFileAsync = promisify(execFile);
const MAX_GOOGLE_BUSINESS_VIDEO_BYTES = 74 * 1024 * 1024;
const NARRATION_END_GUARD_SECONDS = 1;
const NARRATION_TIMING_MARGIN_SECONDS = 0.2;
const NARRATION_DECODE_TOLERANCE_SECONDS = 0.16;
const NARRATION_MAX_TEMPO = 1.08;
const NARRATION_SILENCE_THRESHOLD_DB = -52;

export type AiMediaNativeAudioMode = "ambience" | "dialogue" | "mute";

export type PreparedAiMediaNarrationAudio = {
  audio: GeneratedAiNarrationAudio;
  durationSeconds: number;
  tempo: number;
  silenceCompacted: boolean;
};

export class AiMediaNarrationTooLongError extends Error {
  readonly durationSeconds: number;
  readonly targetVoiceSeconds: number;
  readonly requiredTempo: number;

  constructor(args: {
    durationSeconds: number;
    targetVoiceSeconds: number;
    requiredTempo: number;
  }) {
    super(
      `ai_narration_too_long_for_natural_pace:audio=${args.durationSeconds.toFixed(
        3
      )}:voice_window=${args.targetVoiceSeconds.toFixed(
        3
      )}:required_tempo=${args.requiredTempo.toFixed(3)}`
    );
    this.name = "AiMediaNarrationTooLongError";
    this.durationSeconds = args.durationSeconds;
    this.targetVoiceSeconds = args.targetVoiceSeconds;
    this.requiredTempo = args.requiredTempo;
  }
}

function compactError(error: unknown) {
  const source = error as { stderr?: unknown; message?: unknown } | null;
  return String(source?.stderr || source?.message || error || "ffmpeg_failed")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 2_000);
}

/** A stable provider matte is removed before scaling and before local overlays. */
async function detectClipMatte(args: {
  ffmpegPath: string;
  inputPath: string;
  sourceWidth: number;
  sourceHeight: number;
  sourceStartSeconds: number;
  durationSeconds: number;
  signal?: AbortSignal;
}): Promise<AiMediaFrameCrop | null> {
  const scale = Math.min(1, 256 / Math.max(args.sourceWidth, args.sourceHeight));
  const width = Math.max(32, Math.round(args.sourceWidth * scale / 2) * 2);
  const height = Math.max(32, Math.round(args.sourceHeight * scale / 2) * 2);
  const frameBytes = width * height * 3;
  try {
    const { stdout } = await execFileAsync(args.ffmpegPath, [
      "-hide_banner", "-loglevel", "error", "-nostdin",
      "-ss", String(args.sourceStartSeconds), "-i", args.inputPath,
      "-t", String(args.durationSeconds), "-map", "0:v:0", "-an",
      "-vf", `fps=${3 / args.durationSeconds},scale=${width}:${height}:flags=fast_bilinear,setsar=1`,
      "-frames:v", "3", "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1",
    ], { encoding: "buffer", timeout: 12_000, maxBuffer: frameBytes * 4, windowsHide: true, signal: args.signal });
    if (stdout.length < frameBytes * 3) return null;
    const agreed = agreeAiMediaFrameCrops(Array.from({ length: 3 }, (_, index) => detectAiMediaUniformBorderCrop({
      data: stdout.subarray(index * frameBytes, (index + 1) * frameBytes), width, height, channels: 3,
    })));
    if (!agreed) return null;
    const crop = scaleAiMediaFrameCrop(agreed, { width, height }, { width: args.sourceWidth, height: args.sourceHeight });
    const left = Math.ceil(crop.left / 2) * 2;
    const top = Math.ceil(crop.top / 2) * 2;
    return {
      left, top,
      width: Math.floor((crop.left + crop.width) / 2) * 2 - left,
      height: Math.floor((crop.top + crop.height) / 2) * 2 - top,
    };
  } catch {
    args.signal?.throwIfAborted();
    // A heuristic scan cannot invalidate a paid, otherwise decodable clip.
    // The compositor still fills the output canvas without adding padding.
    return null;
  }
}

function parseMediaDurationSeconds(stderr: string) {
  const match = stderr.match(
    /Duration:\s*(\d{1,2}):(\d{2}):(\d{2}(?:\.\d+)?)/i
  );
  if (!match) return 0;
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
}

async function probeAudioDurationSeconds(args: {
  ffmpegPath: string;
  inputPath: string;
  soundtrack?: boolean;
  signal?: AbortSignal;
}) {
  let stderr = "";
  try {
    const result = await execFileAsync(
      args.ffmpegPath,
      [
        "-hide_banner",
        "-nostdin",
        "-i",
        args.inputPath,
        "-map",
        "0:a:0",
        "-t",
        "0.05",
        "-f",
        "null",
        "-",
      ],
      {
        timeout: 30_000,
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
        signal: args.signal,
      }
    );
    stderr = String(result.stderr || "");
  } catch (error) {
    stderr = String((error as { stderr?: unknown })?.stderr || "");
  }
  const durationSeconds = parseMediaDurationSeconds(stderr);
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    throw new Error(args.soundtrack ? "ai_soundtrack_duration_unavailable" : "ai_narration_duration_unavailable");
  }
  return durationSeconds;
}

/** Local caption-only analysis. No audio filters, words or provider calls change. */
async function probeNarrationSubtitleStartSeconds(args: {
  ffmpegPath: string; inputPath: string; durationSeconds: number; signal?: AbortSignal;
}) {
  args.signal?.throwIfAborted();
  try {
    const { stdout } = await execFileAsync(args.ffmpegPath, [
      "-hide_banner", "-loglevel", "error", "-nostdin", "-i", args.inputPath,
      "-t", String(Math.min(3, args.durationSeconds)), "-map", "0:a:0", "-vn",
      "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", "-f", "s16le", "pipe:1",
    ], { encoding: "buffer", timeout: 2_000, maxBuffer: 128 * 1024, windowsHide: true, signal: args.signal });
    args.signal?.throwIfAborted();
    return estimateAiMediaNarrationSubtitleStartSeconds(stdout);
  } catch {
    args.signal?.throwIfAborted();
    // A missing/ambiguous measurement leaves the existing timeline intact.
    return 0;
  }
}

function narrationTempoFilters(args: {
  narrationDurationSeconds: number;
  targetVoiceSeconds: number;
}) {
  // La durée annoncée par un conteneur compressé peut être légèrement plus
  // courte que les échantillons effectivement décodés. Cette petite tolérance
  // fait finir la voix avant la zone de sécurité sans ajouter de seconde passe
  // FFmpeg ni ralentir la génération.
  const tempo =
    (args.narrationDurationSeconds + NARRATION_DECODE_TOLERANCE_SECONDS) /
    args.targetVoiceSeconds;
  if (!Number.isFinite(tempo) || tempo <= 1) return [];
  // Une très légère correction (8 % maximum) absorbe uniquement les écarts
  // de décodage/ponctuation du TTS. Au-delà, accélérer rendrait la voix
  // artificielle : le serveur livrera la vidéo sans cette piste plutôt que de
  // faire parler le professionnel à toute vitesse ou de couper une phrase.
  if (tempo > NARRATION_MAX_TEMPO) {
    throw new Error("ai_narration_too_long_for_natural_pace");
  }
  return [`atempo=${tempo.toFixed(6)}`];
}

function narrationTiming(durationSeconds: number) {
  const maximumVoiceSeconds = Math.max(
    0.5,
    durationSeconds - NARRATION_END_GUARD_SECONDS
  );
  return {
    maximumVoiceSeconds,
    targetVoiceSeconds: Math.max(
      0.4,
      maximumVoiceSeconds - NARRATION_TIMING_MARGIN_SECONDS
    ),
  };
}

function requiredNarrationTempo(args: {
  narrationDurationSeconds: number;
  targetVoiceSeconds: number;
}) {
  return (
    (args.narrationDurationSeconds + NARRATION_DECODE_TOLERANCE_SECONDS) /
    args.targetVoiceSeconds
  );
}

/**
 * Valide la durée réelle du TTS avant tout appel vidéo payant. Lorsque la
 * diction est correcte mais que le fournisseur a ajouté de longues plages de
 * silence, celles-ci sont resserrées localement. Aucun mot n'est tronqué et le
 * débit vocal ne dépasse jamais la correction imperceptible admise au rendu.
 */
export async function prepareAiMediaNarrationAudioForVideo(args: {
  audio: GeneratedAiNarrationAudio;
  durationSeconds: AiMediaVideoDuration;
  signal?: AbortSignal;
}): Promise<PreparedAiMediaNarrationAudio> {
  args.signal?.throwIfAborted();
  const temporaryDirectory = await mkdtemp(
    path.join(tmpdir(), "inrcy-ai-narration-preflight-")
  );
  const inputPath = path.join(
    temporaryDirectory,
    `narration-source.${args.audio.extension}`
  );
  const compactedPath = path.join(temporaryDirectory, "narration-compacted.wav");
  try {
    const ffmpegPath = await resolveVideoNormalizationFfmpegPath();
    await writeFile(inputPath, args.audio.buffer);
    const timing = narrationTiming(args.durationSeconds);
    const originalDurationSeconds = await probeAudioDurationSeconds({
      ffmpegPath,
      inputPath,
      signal: args.signal,
    });
    const originalTempo = requiredNarrationTempo({
      narrationDurationSeconds: originalDurationSeconds,
      targetVoiceSeconds: timing.targetVoiceSeconds,
    });
    if (originalTempo <= NARRATION_MAX_TEMPO) {
      return {
        audio: args.audio,
        durationSeconds: originalDurationSeconds,
        tempo: Math.max(1, originalTempo),
        silenceCompacted: false,
      };
    }
    let shortestDurationSeconds = originalDurationSeconds;
    let shortestRequiredTempo = originalTempo;

    // `stop_periods=-1` traite chaque silence interne supérieur à 180 ms et
    // en conserve 100 ms : les respirations restent audibles, les mots et les
    // phonèmes ne sont jamais accélérés, découpés ou réordonnés.
    try {
      await execFileAsync(
        ffmpegPath,
        [
          "-hide_banner",
          "-nostdin",
          "-y",
          "-i",
          inputPath,
          "-map",
          "0:a:0",
          "-af",
          [
            "silenceremove=start_periods=1",
            "start_duration=0.08",
            `start_threshold=${NARRATION_SILENCE_THRESHOLD_DB}dB`,
            "start_silence=0.04",
            "stop_periods=-1",
            "stop_duration=0.18",
            `stop_threshold=${NARRATION_SILENCE_THRESHOLD_DB}dB`,
            "stop_silence=0.10",
          ].join(":"),
          "-ar",
          "48000",
          "-ac",
          "2",
          "-c:a",
          "pcm_s16le",
          compactedPath,
        ],
        {
          timeout: 45_000,
          maxBuffer: 4 * 1024 * 1024,
          windowsHide: true,
          signal: args.signal,
        }
      );
      const compactedDurationSeconds = await probeAudioDurationSeconds({
        ffmpegPath,
        inputPath: compactedPath,
        signal: args.signal,
      });
      const compactedTempo = requiredNarrationTempo({
        narrationDurationSeconds: compactedDurationSeconds,
        targetVoiceSeconds: timing.targetVoiceSeconds,
      });
      if (compactedDurationSeconds < shortestDurationSeconds) {
        shortestDurationSeconds = compactedDurationSeconds;
        shortestRequiredTempo = compactedTempo;
      }
      if (
        compactedDurationSeconds > 0 &&
        compactedDurationSeconds < originalDurationSeconds - 0.05 &&
        compactedTempo <= NARRATION_MAX_TEMPO
      ) {
        return {
          audio: {
            ...args.audio,
            buffer: await readFile(compactedPath),
            mimeType: "audio/wav",
            extension: "wav",
          },
          durationSeconds: compactedDurationSeconds,
          tempo: Math.max(1, compactedTempo),
          silenceCompacted: true,
        };
      }
    } catch (error) {
      args.signal?.throwIfAborted();
      // Une optimisation locale de silence est facultative. La durée source
      // reste autoritaire et provoque ci-dessous une réécriture éditoriale.
      void error;
    }

    throw new AiMediaNarrationTooLongError({
      durationSeconds: shortestDurationSeconds,
      targetVoiceSeconds: timing.targetVoiceSeconds,
      requiredTempo: shortestRequiredTempo,
    });
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true }).catch(
      () => undefined
    );
  }
}

function buildFilter(args: {
  clipDurations: readonly number[];
  clipSourceStarts: readonly number[];
  clipCrops: readonly (AiMediaFrameCrop | null)[];
  width: number;
  height: number;
  durationSeconds: number;
  hasNativeAudio: boolean;
  clipHasNativeAudio?: boolean[];
  soundtrackInputIndex: number | null;
  soundtrackStartMs: number;
  narrationInputIndex: number | null;
  narrationDurationSeconds: number | null;
  nativeAudioMode: AiMediaNativeAudioMode;
  preserveComposition?: boolean;
  withNarrationSubtitles?: boolean;
}) {
  const filters: string[] = [];
  // Un ancien rendu carré pouvait encore recevoir une source 9:16. On garde
  // donc un ancrage haut pour protéger les visages lors du recadrage. Les
  // nouvelles générations carrées demandent désormais une source 16:9.
  const verticalCropY =
    args.width === args.height
      ? "0"
      : args.height > args.width
      ? "(in_h-out_h)*0.16"
      : "(in_h-out_h)/2";
  for (let index = 0; index < args.clipDurations.length; index += 1) {
    const clipSeconds = args.clipDurations[index];
    const sourceStartSeconds = Math.max(0, args.clipSourceStarts[index] || 0);
    const overlayIndex = args.clipDurations.length + index;
    const crop = args.clipCrops[index];
    const removeMatte = crop ? `crop=${crop.width}:${crop.height}:${crop.left}:${crop.top},` : "";
    // Le plan remplit toujours sa zone. `decrease + pad` conservait certes le
    // plan entier, mais gravait de larges piliers noirs autour des sources
    // verticales. La composition du prompt protège déjà le sujet dans la zone
    // sûre ; le crop est donc préférable à une vidéo visuellement réduite.
    const framing = args.preserveComposition
      ? `scale=${args.width}:${args.height}:force_original_aspect_ratio=decrease,pad=${args.width}:${args.height}:(ow-iw)/2:(oh-ih)/2`
      : `scale=${args.width}:${args.height}:force_original_aspect_ratio=increase:force_divisible_by=2,crop=${args.width}:${args.height}:(in_w-out_w)/2:${verticalCropY}`;
    filters.push(
      `[${index}:v]trim=start=${sourceStartSeconds}:duration=${clipSeconds},setpts=PTS-STARTPTS,${removeMatte}${framing},fps=30,setsar=1,format=yuv420p[base${index}]`,
      `[base${index}][${overlayIndex}:v]overlay=0:0:shortest=1,tpad=stop_mode=clone:stop_duration=${clipSeconds},trim=duration=${clipSeconds},setpts=PTS-STARTPTS[v${index}]`
    );
    if (args.hasNativeAudio) {
      filters.push(args.clipHasNativeAudio?.[index] === false
        ? `anullsrc=r=48000:cl=stereo,atrim=duration=${clipSeconds},asetpts=PTS-STARTPTS[a${index}]`
        :
        `[${index}:a]atrim=start=${sourceStartSeconds}:duration=${clipSeconds},asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,apad=pad_dur=${clipSeconds},atrim=duration=${clipSeconds}[a${index}]`
      );
    }
  }

  filters.push(
    `${Array.from(
      { length: args.clipDurations.length },
      (_, index) => `[v${index}]`
    ).join("")}concat=n=${args.clipDurations.length}:v=1:a=0,trim=duration=${
      args.durationSeconds
    },setpts=PTS-STARTPTS[${args.withNarrationSubtitles ? "uncaptioned" : "video"}]`
  );
  if (args.withNarrationSubtitles) {
    // The process runs in its private temp directory: no user text or Windows
    // drive/colon is interpolated into FFmpeg's filter language.
    filters.push("[uncaptioned]subtitles=filename=captions.ass:fontsdir=fonts[video]");
  }

  if (args.hasNativeAudio) {
    const nativeVolume =
      args.nativeAudioMode === "dialogue"
        ? "1.0"
        : args.narrationInputIndex === null
        ? "0.42"
        : "0.14";
    filters.push(
      `${Array.from(
        { length: args.clipDurations.length },
        (_, index) => `[a${index}]`
      ).join("")}concat=n=${args.clipDurations.length}:v=0:a=1,atrim=duration=${
        args.durationSeconds
      },asetpts=PTS-STARTPTS,volume=${nativeVolume}[native]`
    );
  }
  if (args.soundtrackInputIndex !== null) {
    // Trim decoded samples on the looping input. Input -ss can seek to the
    // same point on every loop and introduce non-monotone timestamps.
    const musicStart = args.soundtrackStartMs
      ? `atrim=start_sample=${args.soundtrackStartMs * 48},asetpts=N/SR/TB,`
      : "";
    // Native avatar speech can outlast the requested duration. Repeat only
    // the selected 30 s excerpt, keeping the complete original dialogue.
    const repeatPassage = args.durationSeconds > 30
      ? "atrim=duration=30,aloop=loop=-1:size=1440000,asetpts=N/SR/TB,"
      : "";
    const fadeOutStart = Math.max(0, args.durationSeconds - 1.1);
    const soundtrackVolume =
      args.nativeAudioMode === "dialogue"
        ? "0.035"
        : args.narrationInputIndex === null
        ? "0.16"
        : "0.08";
    filters.push(
      `[${args.soundtrackInputIndex}:a]aresample=48000,aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,${musicStart}${repeatPassage}atrim=duration=${args.durationSeconds},asetpts=PTS-STARTPTS,afade=t=in:st=0:d=0.4,afade=t=out:st=${fadeOutStart}:d=1.1,volume=${soundtrackVolume}[music]`
    );
  }
  if (args.narrationInputIndex !== null) {
    if (args.narrationDurationSeconds === null) {
      throw new Error("ai_narration_duration_unavailable");
    }
    const { targetVoiceSeconds } = narrationTiming(args.durationSeconds);
    const tempoFilters = narrationTempoFilters({
      narrationDurationSeconds: args.narrationDurationSeconds,
      targetVoiceSeconds,
    });
    const voiceFilters = [
      "aresample=48000",
      "aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo",
      "asetpts=PTS-STARTPTS",
      "afade=t=in:st=0:d=0.08",
      ...tempoFilters,
      // Ne jamais couper la voix à 7/15/23 s. Seule une correction de tempo
      // imperceptible est admise ; le trim restant intervient à la durée
      // totale, après au moins une seconde de silence de sécurité.
      `apad=pad_dur=${args.durationSeconds}`,
      `atrim=duration=${args.durationSeconds}`,
      "volume=1.0",
    ];
    filters.push(
      `[${args.narrationInputIndex}:a]${voiceFilters.join(",")}[voice]`
    );
  }

  const audioTracks = [
    args.hasNativeAudio ? "[native]" : "",
    args.soundtrackInputIndex !== null ? "[music]" : "",
    args.narrationInputIndex !== null ? "[voice]" : "",
  ].filter(Boolean);
  if (audioTracks.length > 1) {
    filters.push(
      `${audioTracks.join("")}amix=inputs=${
        audioTracks.length
      }:duration=longest:dropout_transition=0:normalize=0,atrim=duration=${
        args.durationSeconds
      }[audio]`
    );
  } else if (audioTracks.length === 1) {
    filters.push(`${audioTracks[0]}anull[audio]`);
  }

  return filters.join(";");
}

/**
 * Assemble uniquement de vrais clips IA animés. Les images de la Médiathèque
 * ne servent jamais de faux plans vidéo. Les calques PNG garantissent ensuite
 * le logo et les textes exacts sans demander au modèle de les redessiner.
 */
export async function composeOriginalAiVideo(args: {
  clips: Array<{
    buffer: Buffer;
    durationSeconds: number;
    sourceStartSeconds?: number;
  }>;
  overlays: Buffer[];
  width: number;
  height: number;
  durationSeconds: AiMediaVideoDuration;
  soundtrack?: LoadedAiMediaSoundtrack | null;
  narration?: GeneratedAiNarrationAudio | null;
  /** Undefined source follows measured narration; native uses the sent dialogue and actual render duration. */
  subtitles?: { script: string; source?: "native" } | null;
  /** Préserve les dialogues/lip-sync natifs à leur niveau de parole. */
  nativeAudioMode?: AiMediaNativeAudioMode;
  /** Avatar speech has a measured fractional duration, independent of the requested creative budget. */
  durationFromAudio?: boolean;
  /** Agent clips must already match their destination; no picture may be cut. */
  preserveComposition?: boolean;
  signal?: AbortSignal;
}): Promise<NormalizedAiVideo> {
  args.signal?.throwIfAborted();
  const requestedNativeAudioMode = args.nativeAudioMode || "ambience";
  if (requestedNativeAudioMode === "dialogue" && args.narration) {
    throw new Error("ai_original_video_dialogue_narration_conflict");
  }
  const nativeSubtitles = args.subtitles?.source === "native";
  if (args.subtitles?.source !== undefined && !nativeSubtitles) throw new Error("ai_media_narration_subtitles_invalid");
  if (nativeSubtitles && (requestedNativeAudioMode !== "dialogue" || args.narration)) throw new Error("ai_media_native_subtitles_audio_conflict");
  if (args.subtitles && !args.narration && !nativeSubtitles) throw new Error("ai_media_narration_subtitles_audio_missing");
  const clipDurationTotal = args.clips.reduce(
    (total, clip) => total + clip.durationSeconds,
    0
  );
  const validDuration = (seconds: number) => Number.isFinite(seconds) &&
    (args.durationFromAudio === true
      ? seconds > 0 && seconds <= AI_MEDIA_MAX_PROVIDER_VIDEO_DURATION_SECONDS
      : Number.isInteger(seconds) && seconds >= 4 && seconds <= 30);
  if (
    !validDuration(args.durationSeconds) ||
    args.clips.some((clip) => !validDuration(clip.durationSeconds)) ||
    args.overlays.length !== args.clips.length ||
    Math.abs(clipDurationTotal - args.durationSeconds) > 0.000001 ||
    args.clips.length < 1 ||
    args.clips.length > 2
  ) {
    throw new Error("ai_original_video_clip_count_invalid");
  }

  const temporaryDirectory = await mkdtemp(
    path.join(tmpdir(), "inrcy-ai-video-")
  );
  const outputPath = path.join(temporaryDirectory, "inrcy-original-video.mp4");
  try {
    args.signal?.throwIfAborted();
    // Une extension Omni cumulative est exposée sous forme de tranches
    // logiques qui partagent le même Buffer final. Ne pas recopier ce MP4 de
    // une scène continue plusieurs fois sur le disque éphémère de la fonction serveur.
    const clipFileByBuffer = new Map<Buffer, Promise<string>>();
    const clipPaths = await Promise.all(
      args.clips.map((clip, index) => {
        const existing = clipFileByBuffer.get(clip.buffer);
        if (existing) return existing;
        const clipPath = path.join(
          temporaryDirectory,
          `clip-${String(index).padStart(2, "0")}.mp4`
        );
        const written = writeFile(clipPath, clip.buffer).then(() => clipPath);
        clipFileByBuffer.set(clip.buffer, written);
        return written;
      })
    );
    const overlayPaths = await Promise.all(
      args.overlays.map(async (buffer, index) => {
        const overlayPath = path.join(
          temporaryDirectory,
          `overlay-${String(index).padStart(2, "0")}.png`
        );
        await writeFile(overlayPath, buffer);
        return overlayPath;
      })
    );
    const ffmpegPath = await resolveVideoNormalizationFfmpegPath();
    const probes = await Promise.all(
      clipPaths.map((inputPath) =>
        probeVideoSource({ ffmpegPath, inputPath, timeoutMs: 60_000, signal: args.signal })
      )
    );
    args.signal?.throwIfAborted();
    if (
      probes.some(
        (probe, index) =>
          probe.durationSeconds <
            (args.clips[index].sourceStartSeconds || 0) +
              args.clips[index].durationSeconds -
              0.35 ||
          probe.orientedWidth < 320 ||
          probe.orientedHeight < 320
      )
    ) {
      throw new Error("ai_original_video_clip_contract_failed");
    }
    const clipCrops = await Promise.all(clipPaths.map((inputPath, index) => detectClipMatte({
      ffmpegPath, inputPath, sourceWidth: probes[index].orientedWidth, sourceHeight: probes[index].orientedHeight,
      sourceStartSeconds: args.clips[index].sourceStartSeconds || 0,
      durationSeconds: args.clips[index].durationSeconds, signal: args.signal,
    })));
    args.signal?.throwIfAborted();
    // Une piste Veo dite « ambiance » peut malgré le prompt contenir une voix
    // résiduelle. Dès qu'une voix off iNrCy existe, couper toute la piste
    // native garantit qu'aucune seconde voix ne puisse se superposer.
    const nativeAudioMode = args.narration
      ? "mute"
      : requestedNativeAudioMode;
    // Preserve every existing native track; an absent track is a quality
    // warning, not an unreadable video. Never synthesize replacement speech.
    const sourceHasNativeAudio = probes.some((probe) => probe.hasAudio);
    const hasNativeAudio = nativeAudioMode !== "mute" && sourceHasNativeAudio;

    const command = ["-hide_banner", "-nostdin", "-y"];
    for (const clipPath of clipPaths) command.push("-i", clipPath);
    for (const overlayPath of overlayPaths) {
      command.push("-loop", "1", "-framerate", "30", "-i", overlayPath);
    }
    const soundtrackInputIndex = args.soundtrack
      ? clipPaths.length + overlayPaths.length
      : null;
    let soundtrackStartMs = args.soundtrack?.startMs ?? 0;
    if (!Number.isInteger(soundtrackStartMs) || soundtrackStartMs < 0 || soundtrackStartMs > 86_400_000) {
      throw new Error("ai_soundtrack_start_invalid");
    }
    if (args.soundtrack) {
      // Only a full provider track can start beyond the local 24 s asset.
      // Never decode hours of repeats for a supplied out-of-range position.
      if (soundtrackStartMs >= 24_000) {
        const seconds = await probeAudioDurationSeconds({
          ffmpegPath, inputPath: args.soundtrack.absolutePath, soundtrack: true, signal: args.signal,
        });
        soundtrackStartMs %= Math.max(1, Math.round(seconds * 1000));
      }
      command.push("-stream_loop", "-1", "-i", args.soundtrack.absolutePath);
    }
    const narrationInputIndex = args.narration
      ? clipPaths.length + overlayPaths.length + (args.soundtrack ? 1 : 0)
      : null;
    let narrationDurationSeconds: number | null = null;
    let narrationPath: string | null = null;
    if (args.narration) {
      narrationPath = path.join(
        temporaryDirectory,
        `narration.${args.narration.extension}`
      );
      await writeFile(narrationPath, args.narration.buffer);
      narrationDurationSeconds = await probeAudioDurationSeconds({
        ffmpegPath,
        inputPath: narrationPath,
        signal: args.signal,
      });
      command.push("-i", narrationPath);
    }
    let captions: string | undefined;
    if (args.subtitles && nativeSubtitles) {
      captions = buildAiMediaNativeDialogueSubtitlesAss({ script: args.subtitles.script,
        durationSeconds: args.durationSeconds, width: args.width, height: args.height });
    } else if (args.subtitles && narrationDurationSeconds !== null && narrationPath !== null) {
      const { targetVoiceSeconds } = narrationTiming(args.durationSeconds);
      const tempo = Math.max(1, requiredNarrationTempo({ narrationDurationSeconds, targetVoiceSeconds }));
      const startOffsetSeconds = await probeNarrationSubtitleStartSeconds({
        ffmpegPath, inputPath: narrationPath, durationSeconds: narrationDurationSeconds, signal: args.signal,
      });
      captions = buildAiMediaNarrationSubtitlesAss({ script: args.subtitles.script,
        startOffsetSeconds: startOffsetSeconds / tempo,
        durationSeconds: narrationDurationSeconds / tempo, width: args.width, height: args.height });
    }
    if (captions !== undefined) {
      await mkdir(path.join(temporaryDirectory, "fonts"));
      await copyFile(path.join(process.cwd(), "node_modules", "next", "dist", "compiled", "@vercel", "og", "Geist-Regular.ttf"), path.join(temporaryDirectory, "fonts", "Geist-Regular.ttf"));
      await writeFile(path.join(temporaryDirectory, "captions.ass"), captions, "utf8");
    }

    command.push(
      "-filter_complex",
      buildFilter({
        clipDurations: args.clips.map((clip) => clip.durationSeconds),
        clipSourceStarts: args.clips.map(
          (clip) => clip.sourceStartSeconds || 0
        ),
        clipCrops,
        width: args.width,
        height: args.height,
        durationSeconds: args.durationSeconds,
        hasNativeAudio,
        clipHasNativeAudio: probes.map(probe => probe.hasAudio),
        soundtrackInputIndex,
        soundtrackStartMs,
        narrationInputIndex,
        narrationDurationSeconds,
        nativeAudioMode,
        preserveComposition: args.preserveComposition,
        withNarrationSubtitles: Boolean(args.subtitles),
      }),
      "-map",
      "[video]"
    );
    const hasOutputAudio =
      hasNativeAudio ||
      soundtrackInputIndex !== null ||
      narrationInputIndex !== null;
    if (hasOutputAudio) command.push("-map", "[audio]");
    // At 8 Mbit/s a 30 s film stays well below the publication limit, even
    // with the VBV buffer and AAC. Preserve the existing budget for long
    // avatars and for sources merely enlarged to the Studio canvas.
    const nativeFullHd = args.durationSeconds <= 30 &&
      Math.min(args.width, args.height) >= 1080 &&
      probes.every((probe) => probe.orientedWidth >= args.width && probe.orientedHeight >= args.height);
    command.push(
      "-t",
      String(args.durationSeconds),
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      nativeFullHd ? "20" : "22",
      "-maxrate",
      nativeFullHd ? "8M" : "4.5M",
      "-bufsize",
      nativeFullHd ? "16M" : "9M",
      "-profile:v",
      "high",
      "-level",
      "4.1",
      "-pix_fmt",
      "yuv420p",
      "-r",
      "30"
    );
    if (hasOutputAudio) {
      command.push("-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-ac", "2");
    } else {
      command.push("-an");
    }
    command.push(
      "-movflags",
      "+faststart",
      "-map_metadata",
      "-1",
      "-metadata:s:v:0",
      "rotate=0",
      ...(args.soundtrack?.attribution ? ["-metadata", `comment=${args.soundtrack.attribution}`] : []),
      outputPath
    );

    try {
      await execFileAsync(ffmpegPath, command, {
        cwd: temporaryDirectory,
        timeout: 300_000,
        maxBuffer: 12 * 1024 * 1024,
        windowsHide: true,
        signal: args.signal,
      });
    } catch (error) {
      throw new Error(`ai_original_video_render_failed:${compactError(error)}`);
    }

    const [metadata, outputStats] = await Promise.all([
      probeVideoSource({
        ffmpegPath,
        inputPath: outputPath,
        timeoutMs: 60_000,
        signal: args.signal,
      }),
      stat(outputPath),
    ]);
    args.signal?.throwIfAborted();
    const mp4Container = metadata.containerFormats.some((format) =>
      ["mp4", "mov"].includes(String(format || "").toLowerCase())
    );
    const h264Video = ["h264", "avc1"].includes(
      String(metadata.videoCodec || "").toLowerCase()
    );
    const yuv420Video = String(metadata.pixelFormat || "")
      .toLowerCase()
      .startsWith("yuv420");
    const stableFrameRate =
      metadata.frameRate >= 29 && metadata.frameRate <= 31;
    const compatibleAudio = hasOutputAudio
      ? metadata.hasAudio &&
        ["aac", "mp4a"].includes(
          String(metadata.audioCodec || "").toLowerCase()
        )
      : !metadata.hasAudio;
    if (
      metadata.orientedWidth !== args.width ||
      metadata.orientedHeight !== args.height ||
      Math.abs(metadata.durationSeconds - args.durationSeconds) > 0.35 ||
      !mp4Container ||
      !h264Video ||
      !yuv420Video ||
      !stableFrameRate ||
      !compatibleAudio ||
      outputStats.size <= 0 ||
      outputStats.size > MAX_GOOGLE_BUSINESS_VIDEO_BYTES
    ) {
      throw new Error("ai_original_video_output_contract_failed");
    }

    return {
      kind: "video",
      buffer: await readFile(outputPath),
      mimeType: "video/mp4",
      extension: "mp4",
      width: args.width,
      height: args.height,
      durationSeconds: args.durationSeconds,
    };
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true }).catch(
      () => undefined
    );
  }
}
