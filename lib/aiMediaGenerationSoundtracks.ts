import "server-only";

import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { isEpidemicSoundtrackId } from "@/lib/mediaSoundtrackSelection";

import {
  selectAiMediaSoundtrack,
  findAiMediaSoundtrack,
  getAiMediaSoundtrackAssetRelativePath,
  type AiMediaSoundtrackDefinition,
  type AiMediaSoundtrackDuration,
  type AiMediaSoundtrackSelectionOptions,
} from "@/lib/aiMediaSoundtrackCatalog";

export type LoadedAiMediaSoundtrack = AiMediaSoundtrackDefinition & {
  fileName: string;
  absolutePath: string;
  sha256: string;
  sizeBytes: number;
  durationSeconds: AiMediaSoundtrackDuration;
  startMs?: number;
  attribution?: string;
  /** Only the owner of the load releases a temporary provider file. */
  cleanup?: () => Promise<void>;
};

export type AiMediaSoundtrackLoadOptions =
  AiMediaSoundtrackSelectionOptions & {
    durationSeconds?: AiMediaSoundtrackDuration;
    startMs?: number;
    /** Explicit catalogue choice or persisted track for deterministic recovery. */
    soundtrackId?: string;
    accountId?: string;
    actorAuthUserId?: string;
    projectId?: string;
    expectedSha256?: string;
  };

/** Auto always picks an original. Only an explicit, entitled selection can use a provider file. */
export async function loadAiMediaSoundtrack(
  prompt: string,
  options: AiMediaSoundtrackLoadOptions = {},
): Promise<LoadedAiMediaSoundtrack> {
  const startMs = options.startMs ?? 0;
  if (!Number.isSafeInteger(startMs) || startMs < 0 || startMs > 86_400_000 ||
      (startMs && !options.soundtrackId) || (startMs >= 24_000 && !isEpidemicSoundtrackId(options.soundtrackId))) {
    throw new Error("ai_soundtrack_start_invalid");
  }
  const requestedDuration = startMs && !isEpidemicSoundtrackId(options.soundtrackId) ? 24 : options.durationSeconds ?? 24;
  const durationSeconds = requestedDuration <= 8 ? 8 : requestedDuration <= 16 ? 16 : 24;
  if (options.soundtrackId && isEpidemicSoundtrackId(options.soundtrackId)) {
    if (!options.accountId || !options.projectId) throw new Error("ai_soundtrack_project_required");
    const { resolveEpidemicAudio } = await import("@/lib/epidemicAudio");
    const track = await resolveEpidemicAudio({
      id: options.soundtrackId, userId: options.accountId, projectId: options.projectId, durationSeconds,
      ...(startMs ? { startMs } : {}),
      ...(options.actorAuthUserId ? { actorAuthUserId: options.actorAuthUserId } : {}),
      ...(options.expectedSha256 ? { expectedSha256: options.expectedSha256 } : {}),
    });
    if (track.id !== options.soundtrackId || track.license !== "epidemic-sound-scale" || !track.attribution?.trim()
      || (options.expectedSha256 && track.sha256 !== options.expectedSha256)) {
      await track.cleanup?.().catch(() => undefined);
      throw new Error("ai_soundtrack_project_mismatch");
    }
    return startMs ? { ...track, startMs } : track;
  }
  const definition = options.soundtrackId ? findAiMediaSoundtrack(options.soundtrackId) : selectAiMediaSoundtrack(prompt, options);
  if (!definition) throw new Error("ai_soundtrack_id_invalid");
  const fileName = getAiMediaSoundtrackAssetRelativePath(definition.id, durationSeconds);
  const absolutePath = path.join(
    process.cwd(),
    "assets",
    "media-generation",
    "soundtracks",
    fileName,
  );
  const buffer = await readFile(absolutePath);
  if (buffer.byteLength < 44) throw new Error("ai_soundtrack_asset_invalid");
  return {
    ...definition,
    ...(startMs ? { startMs } : {}),
    fileName,
    absolutePath,
    sha256: createHash("sha256").update(buffer).digest("hex"),
    sizeBytes: buffer.byteLength,
    durationSeconds,
  };
}
