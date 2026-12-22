import "server-only";

import { createHash } from "node:crypto";
import { isEpidemicSoundtrackId, type MediaSoundtrackOption } from "@/lib/mediaSoundtrackSelection";

export const EPIDEMIC_LICENSE = "scale-2026-12-02";
export const EPIDEMIC_LICENSE_URL = "https://www.epidemicsound.com/policy/scale-api-end-user-license/";
const PAGE_SIZE = 20;
type Mode = "trial" | "scale";

export function epidemicMode(): Mode | null {
  const mode = process.env.EPIDEMIC_SOUND_MODE;
  if (mode === "trial" && process.env.VERCEL_ENV === "production") return null;
  return (mode === "trial" || mode === "scale") && process.env.EPIDEMIC_SOUND_API_KEY?.trim() ? mode : null;
}

function configuredAccounts() {
  const accounts = (process.env.EPIDEMIC_SOUND_ACCOUNTS || "").split(",").map(s => s.trim()).filter(Boolean);
  if (process.env.VERCEL_ENV === "preview" && accounts.includes("*")) return [];
  return accounts;
}

/** A Preview can share the production database. An empty list means no work.
 * Production still owns cleanup and pending reports for former subscribers. */
export function epidemicPreviewAccounts() {
  return process.env.VERCEL_ENV === "preview" ? configuredAccounts() : null;
}

export function epidemicModeFor(accountId: string): Mode | null {
  const mode = epidemicMode();
  const accounts = configuredAccounts();
  if (!accountId || (!accounts.includes(accountId) && !(mode === "scale" && accounts.includes("*")))) return null;
  return mode;
}

export class EpidemicError extends Error {
  constructor(public readonly status: number, public readonly code: string) { super(code); }
}

export function providerTrackId(id: string) {
  if (!isEpidemicSoundtrackId(id)) throw new EpidemicError(400, "epidemic_invalid_track");
  return Buffer.from(id.slice(3), "hex").toString("ascii");
}

export function epidemicId(raw: unknown) {
  if (typeof raw !== "string" || !/^[a-zA-Z0-9_-]{1,38}$/.test(raw)) return null;
  return "es-" + Buffer.from(raw, "ascii").toString("hex");
}

export function validateEpidemicUrl(input: unknown) {
  if (typeof input !== "string" || input.length > 8192) throw new EpidemicError(502, "epidemic_media_unavailable");
  const url = new URL(input);
  if (url.protocol !== "https:" || url.port || url.username || url.password ||
      !(url.hostname.endsWith(".epidemicsound.com") || url.hostname.endsWith(".epidemicsite.com"))) {
    throw new EpidemicError(502, "epidemic_media_unavailable");
  }
  return url.href;
}

async function request(accountId: string, endpoint: string, usage?: object): Promise<unknown> {
  const key = process.env.EPIDEMIC_SOUND_API_KEY?.trim();
  const allowed = usage ? process.env.VERCEL_ENV !== "preview" || epidemicModeFor(accountId) === "scale" : epidemicModeFor(accountId);
  if (!key || !accountId || !allowed) throw new EpidemicError(403, "epidemic_access_required");
  const response = await fetch("https://api.epidemicsound.com/v0/" + endpoint, {
    method: usage ? "POST" : "GET",
    headers: {
      Authorization: "Bearer " + key,
      "x-partner-user-id": createHash("sha256").update("inrcy-music:" + accountId).digest("hex"),
      Accept: "application/json",
      ...(usage ? { "Content-Type": "application/json" } : {}),
    },
    body: usage ? JSON.stringify(usage) : undefined,
    redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status === 402) throw new EpidemicError(402, "epidemic_quota");
    if (response.status === 429) throw new EpidemicError(429, "epidemic_rate_limit");
    throw new EpidemicError(502, "epidemic_request_failed");
  }
  if (usage) { await response.body?.cancel(); return; }
  return response.json();
}

const obj = (v: unknown): Record<string, unknown> => v && typeof v === "object" ? v as Record<string, unknown> : {};
function names(v: unknown) {
  return (Array.isArray(v) ? v : []).map(x => typeof x === "string" ? x : obj(x).name)
    .filter((name): name is string => typeof name === "string" && !!name.trim()).map(name => name.trim());
}

function parseTrack(value: unknown) {
  const t = obj(value);
  const id = epidemicId(t.id);
  const artists = [...names(t.mainArtists), ...names(t.featuredArtists)].join(", ");
  if (!id || !artists || typeof t.title !== "string" || !t.title.trim() || t.isExplicit === true) return null;
  const title = t.title.trim();
  const moods = names(t.moods);
  const option: MediaSoundtrackOption = {
    id, label: title.slice(0, 120),
    description: [artists, names(t.genres)[0], moods[0], typeof t.bpm === "number" && t.bpm > 0 ? t.bpm + " BPM" : ""].filter(Boolean).join(" · ").slice(0, 300),
    durationSeconds: 24, audioPreview: "/api/booster/soundtracks/" + id + "/preview?v=24",
    ...(typeof t.length === "number" && t.length >= 0.1 && t.length <= 86400 ? { sourceSeconds: t.length } : {}),
  };
  return { option, title, artists, moods, previewOnly: t.isPreviewOnly === true,
    ...(typeof t.waveformUrl === "string" ? { waveformUrl: t.waveformUrl } : {}) };
}
export type EpidemicTrack = NonNullable<ReturnType<typeof parseTrack>>;

export async function epidemicTrack(accountId: string, id: string) {
  const raw = await request(accountId, "tracks/metadata?trackId=" + providerTrackId(id));
  const track = Array.isArray(raw) ? raw.map(parseTrack).find(t => t?.option.id === id) : null;
  if (!track || (track.previewOnly && epidemicModeFor(accountId) !== "trial")) throw new EpidemicError(404, "epidemic_track_unavailable");
  return track;
}

type MusicTag = { id: string; name: string };
const validTag = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}$/;
function readTags(tags: unknown) {
  const unique = new Map<string, MusicTag>();
  for (const entry of Array.isArray(tags) ? tags : []) {
    const { id, name } = obj(entry);
    if (typeof id === "string" && validTag.test(id) && typeof name === "string" && name.trim()) {
      unique.set(id, { id, name: name.trim().slice(0, 100) });
    }
  }
  return [...unique.values()];
}
// This is the provider's shared taxonomy only. Never cache searches, users or signed URLs.
let taxonomy: { until: number; tags: { genres: MusicTag[]; moods: MusicTag[] } } | undefined;
async function catalogueTags(accountId: string) {
  if (taxonomy && taxonomy.until > Date.now()) return taxonomy.tags;
  const parameters = obj(await request(accountId, "tracks/parameters"));
  const tags = { genres: readTags(parameters.genres), moods: readTags(parameters.moods) };
  if (tags.genres.length && tags.moods.length) taxonomy = { until: Date.now() + 3_600_000, tags };
  return tags;
}

type MusicFilters = { genre?: string; mood?: string; tempo?: string; vocals?: string; includeGenres?: boolean };
export async function searchEpidemic(accountId: string, q: string, offset: number, filters: MusicFilters = {}) {
  const { genre, mood, tempo, vocals, includeGenres } = filters;
  if ((genre && !validTag.test(genre)) || (mood && !validTag.test(mood)) ||
      (tempo && !["slow", "medium", "fast"].includes(tempo)) || (vocals && !["NONE", "LEAD", "PRESENCE"].includes(vocals)) ||
      q.length > 100 || !Number.isSafeInteger(offset) || offset < 0 || offset > 100_000) throw new EpidemicError(400, "epidemic_invalid_search");
  const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(offset) });
  if (tempo === "slow") params.set("bpmMax", "89");
  if (tempo === "medium") { params.set("bpmMin", "90"); params.set("bpmMax", "119"); }
  if (tempo === "fast") params.set("bpmMin", "120");
  if (mood) params.set("mood", mood);
  if (vocals) params.set("vocalType", vocals);
  // Some regional collections have a public page but no filter ID in the API.
  const topic = genre === "middle-east" ? "Middle Eastern" : genre === "world-fusion" ? "World Fusion" : "";
  const term = topic ? [topic, q].filter(Boolean).join(" ") : q;
  if (genre && !topic) params.set("genre", genre);
  if (term) params.set("term", term);
  else params.set("sort", "Popularity");
  const [results, tags] = await Promise.all([
    request(accountId, "tracks/search?" + params),
    includeGenres ? catalogueTags(accountId).catch(() => undefined) : undefined,
  ]);
  const data = obj(results);
  if (!Array.isArray(data.tracks)) throw new EpidemicError(502, "epidemic_request_failed");
  const trial = epidemicModeFor(accountId) === "trial";
  const soundtracks = data.tracks.slice(0, PAGE_SIZE).flatMap(value => {
    const track = parseTrack(value);
    return track && (trial || !track.previewOnly) ? [track.option] : [];
  });
  const next = obj(data.links).next;
  return { soundtracks, nextOffset: typeof next === "string" && next && data.tracks.length ? offset + PAGE_SIZE : null, ...tags };
}

/** Only return amplitude samples. A missing waveform must never require the MP3. */
export async function epidemicPeaks(accountId: string, id: string): Promise<number[]> {
  const { waveformUrl } = await epidemicTrack(accountId, id);
  if (!waveformUrl) return [];
  const response = await fetch(validateEpidemicUrl(waveformUrl), {
    redirect: "error", credentials: "omit", signal: AbortSignal.timeout(4_000),
  });
  if (!response.ok || !response.body) return [];
  const reader = response.body.getReader();
  let raw = "";
  const decoder = new TextDecoder();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    raw += decoder.decode(value, { stream: true });
    if (raw.length > 200_000) { await reader.cancel(); return []; }
  }
  const { data } = obj(JSON.parse(raw + decoder.decode()));
  if (!Array.isArray(data) || data.length < 2 || !data.every(v => Number.isInteger(v) && v >= -128 && v <= 127)) return [];
  const width = Math.min(200, Math.floor(data.length / 2));
  const peaks = Array<number>(width).fill(0);
  for (let i = 0; i < data.length; i++) {
    const bin = Math.floor(i * width / data.length);
    peaks[bin] = Math.max(peaks[bin], Math.abs(data[i]));
  }
  return peaks;
}

export async function epidemicStream(accountId: string, id: string) {
  await epidemicTrack(accountId, id);
  const data = obj(await request(accountId, "tracks/" + providerTrackId(id) + "/stream"));
  return validateEpidemicUrl(data.url);
}

export async function downloadEpidemicTrack(accountId: string, id: string) {
  if (epidemicModeFor(accountId) !== "scale") throw new EpidemicError(403, "epidemic_access_required");
  const data = obj(await request(accountId, "tracks/" + providerTrackId(id) + "/download?format=mp3&quality=normal"));
  return validateEpidemicUrl(data.url);
}

export async function reportEpidemicUsage(accountId: string, platform: string, ids: string[]) {
  await request(accountId, "usage", { eventType: "EXPORTED", platform, trackIds: ids.map(providerTrackId) });
}
