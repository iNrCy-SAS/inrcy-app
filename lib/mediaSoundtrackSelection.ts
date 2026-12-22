export type MediaSoundtrackMetadata = { id: string; label: string; description: string; durationSeconds: number };
export type MediaSoundtrackOption = MediaSoundtrackMetadata & { audioPreview: string; sourceSeconds?: number };
export type MediaSoundtrackChannel = "facebook" | "instagram";
export type MediaSoundtrackByChannel = Partial<Record<MediaSoundtrackChannel, string | null>>;

/** Explicitly skip added music. A null selection still means Auto. */
export const MEDIA_SOUNDTRACK_NONE = "none";

// Keep case-sensitive provider identifiers reversible within the existing lowercase draft format.
export function isEpidemicSoundtrackId(value: unknown): value is `es-${string}` {
  if (typeof value !== "string" || !/^es-(?:[0-9a-f]{2}){1,38}$/.test(value)) return false;
  for (let i = 3; i < value.length; i += 2) {
    if (!/[a-zA-Z0-9_-]/.test(String.fromCharCode(parseInt(value.slice(i, i + 2), 16)))) return false;
  }
  return true;
}

/** The server still validates catalogue membership before creating a video. */
export function normalizeMediaSoundtrackId(value: unknown): string | null {
  return typeof value === "string" && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) && value.length <= 80 &&
    (!value.startsWith("es-") || isEpidemicSoundtrackId(value)) ? value : null;
}

/** Only an explicit null opts into Auto for Meta Stories and Reels. */
export function readPublicationSoundtrackId(value: unknown): string | null {
  return value === null ? null : normalizeMediaSoundtrackId(value) ?? MEDIA_SOUNDTRACK_NONE;
}

/** Restore independent channel choices, migrating the former shared draft value. */
export function normalizeMediaSoundtrackByChannel(value: unknown, legacyValue?: unknown): MediaSoundtrackByChannel {
  const saved = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const selection: MediaSoundtrackByChannel = {};
  for (const channel of ["facebook", "instagram"] as const) {
    selection[channel] = readPublicationSoundtrackId(Object.hasOwn(saved, channel) ? saved[channel] : legacyValue);
  }
  return selection;
}

function parseSoundtracks<T extends MediaSoundtrackMetadata>(value: unknown, read: (track: MediaSoundtrackMetadata, audioPreview: unknown) => T | null): T[] {
  if (!value || typeof value !== "object" || !("ok" in value) || value.ok !== true || !("soundtracks" in value) || !Array.isArray(value.soundtracks) || value.soundtracks.length > 100) return [];
  const tracks: T[] = [], seen = new Set<string>();
  for (const candidate of value.soundtracks) {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) continue;
    const item = candidate as Record<string, unknown>, id = normalizeMediaSoundtrackId(item.id);
    if (!id || id === MEDIA_SOUNDTRACK_NONE || seen.has(id) || typeof item.label !== "string" || !item.label.trim() || item.label.length > 120 || typeof item.description !== "string" || item.description.length > 300 ||
      item.durationSeconds !== 24) continue;
    const track = read({ id, label: item.label.trim(), description: item.description.trim(), durationSeconds: 24 }, item.audioPreview);
    if (!track) continue;
    if ("audioPreview" in track && isEpidemicSoundtrackId(id) && typeof item.sourceSeconds === "number" &&
        item.sourceSeconds >= 0.1 && item.sourceSeconds <= 86400) Object.assign(track, { sourceSeconds: item.sourceSeconds });
    seen.add(id);
    tracks.push(track);
  }
  return tracks;
}

/** Browsing never grants a preview, even if an old response still contains a URL. */
export function parseEpidemicSoundtrackMetadata(value: unknown): MediaSoundtrackMetadata[] {
  return parseSoundtracks(value, track => isEpidemicSoundtrackId(track.id) ? track : null);
}

/** Play only same-origin catalogue previews; never a URL from a saved draft. */
export function parseMediaSoundtrackOptions(value: unknown): MediaSoundtrackOption[] {
  return parseSoundtracks(value, (track, audioPreview) => audioPreview === `/api/booster/soundtracks/${track.id}/preview?v=24`
    ? { ...track, audioPreview } : null);
}
