import { isEpidemicSoundtrackId } from "./mediaSoundtrackSelection.ts";

export type EpidemicCredit = { id: string; attribution: string };

export function epidemicCredit(id: unknown, attribution: unknown): EpidemicCredit | null {
  if (!isEpidemicSoundtrackId(id)) return null;
  return { id, attribution: typeof attribution === "string" ? attribution.replace(/[\r\n]+/g, " ").trim() : "" };
}

/** Match only server-generated videos and their optimized copies. A direct
 * upload's metadata must never be treated as a music licence. */
export function studioMusicCredit(row: {
  media_type: unknown; source: unknown; soundtrack?: unknown; media_metadata?: Record<string, unknown> | null;
}) {
  if (row.media_type !== "video" || (row.source !== "ai_media_generation" && row.source !== "mediatheque_optimization")) return null;
  const music = (row.soundtrack ?? row.media_metadata?.soundtrack) as { id?: unknown; attribution?: unknown } | null;
  return epidemicCredit(music?.id, music?.attribution);
}
