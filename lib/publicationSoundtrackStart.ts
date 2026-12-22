import type { MediaSoundtrackByChannel, MediaSoundtrackChannel } from "./mediaSoundtrackSelection.ts";

export type SoundtrackStartMsByChannel = Partial<Record<MediaSoundtrackChannel, number>>;

export function validSoundtrackStartMs(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 86_400_000;
}

/** Untrusted drafts cannot apply a previous track's offset to Auto or silence. */
export function readSoundtrackStartMs(id: unknown, value: unknown): number {
  return typeof id === "string" && id && id !== "none" && validSoundtrackStartMs(value) ? value : 0;
}

export function normalizeSoundtrackStarts(value: unknown): SoundtrackStartMsByChannel {
  if (value === undefined) return {};
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("booster_soundtrack_invalid");
  const starts: SoundtrackStartMsByChannel = {};
  for (const [channel, start] of Object.entries(value)) {
    if ((channel !== "facebook" && channel !== "instagram") || !validSoundtrackStartMs(start)) throw new Error("booster_soundtrack_invalid");
    starts[channel] = start;
  }
  return starts;
}

/** Filter before Auto is resolved to a concrete track. Omitted offsets keep legacy signatures stable. */
export function selectedSoundtrackStarts(value: unknown, ids: MediaSoundtrackByChannel, legacyId?: string | null): SoundtrackStartMsByChannel {
  const raw = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const starts: SoundtrackStartMsByChannel = {};
  for (const channel of ["facebook", "instagram"] as const) {
    const start = readSoundtrackStartMs(Object.hasOwn(ids, channel) ? ids[channel] : legacyId, raw[channel]);
    if (start) starts[channel] = start;
  }
  return starts;
}
