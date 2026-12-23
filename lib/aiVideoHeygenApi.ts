import "server-only";
import type { AiMediaPublicCharacterVoice } from "./aiMediaCharacterAiVoice.ts";
import { setTimeout as delay } from "node:timers/promises";
import { AI_MEDIA_MAX_PROVIDER_VIDEO_DURATION_SECONDS } from "./aiMediaPendingVideo.ts";

const ORIGIN = "https://api.heygen.com";
const ID = /^[a-zA-Z0-9_-]{1,180}$/;
const MAX_JSON_BYTES = 1024 * 1024;
export type HeygenAsset = { type: "asset_id"; asset_id: string };
/** Cinematic Avatar uses /v3/videos; it is distinct from /v3/models/videos. */
export type HeygenCinematicAvatarRequest = {
  type: "cinematic_avatar";
  model: "heygen_video_1";
  prompt: string;
  avatar_id: string[];
  references?: HeygenAsset[];
  aspect_ratio: "16:9" | "9:16";
  resolution: "720p";
  duration: number;
  enhance_prompt?: boolean;
  title?: string;
};
export type HeygenCinematicVideoRequest = {
  model: "heygen-video-1"; prompt: string; duration: number;
  resolution: "480p" | "768p" | "1080p" | "2k";
  aspect_ratio: "21:9" | "16:9" | "4:3" | "1:1" | "3:4" | "9:16";
  prompt_enhancement: "quality" | "turbo" | "disabled" | "ultraquality";
} & ({ mode: "text_to_video"; reference_images?: never } |
  { mode: "reference_to_video"; reference_images: HeygenAsset[] });
export type HeygenStudioScene =
  // Studio avatar inputs accept the same engine object as standalone avatars:
  // https://developers.heygen.com/docs/studio-videos#choosing-an-engine
  | { type: "avatar_video"; input: { type: "avatar"; avatar_id: string; engine?: { type: "avatar_iv" }; motion_prompt?: string; expressiveness?: "low"; background?: { type: "image"; source: HeygenAsset }; remove_background?: boolean } & ({ script: string; voice_id: string; audio_asset_id?: never } | { audio_asset_id: string; script?: never; voice_id?: never }) }
  | { type: "image"; source: HeygenAsset; script?: string; voice_id?: string; duration?: number };
export type HeygenVideoState = { id: string; status: "pending" | "processing" | "completed" | "failed"; videoUrl?: string; durationSeconds?: number; width?: number; height?: number; failureCode?: string };

export type HeygenVoiceDiagnosticOperation = "get_voice" | "patch_avatar" | "get_avatar";
export class HeygenApiError extends Error {
  readonly operation?: HeygenVoiceDiagnosticOperation;
  readonly reason?: "avatar_voice_not_found";
  constructor(readonly statusCode: number, readonly upstreamCode: string, readonly uncertain = false, diagnostic?: { operation: string; parameter?: string; reason?: string }) {
    super(`ai_video_heygen_${upstreamCode}:${statusCode}`, diagnostic ? { cause: new Error(["ai_video_heygen_request_" + diagnostic.operation, diagnostic.parameter, diagnostic.reason].filter(Boolean).join(":")) } : undefined);
    this.name = "HeygenApiError";
    // Persist only a fixed operation name, never a request path or raw cause.
    if (diagnostic?.operation === "get_voice" || diagnostic?.operation === "patch_avatar" || diagnostic?.operation === "get_avatar") this.operation = diagnostic.operation;
    if (diagnostic?.operation === "patch_avatar" && diagnostic.reason === "avatar_voice_not_found") this.reason = diagnostic.reason;
  }
}

// HeyGen's December 2026 notice changes the default on Jan 1 and rejects
// Avatar IV from Jan 31. Avatar 6 has different pricing and motion controls.
// A historical quote is not approval for that change. Accepted IDs stay readable.
export function assertHeygenLegacyAvatarAvailable() {
  if (Date.now() >= Date.UTC(2027, 0, 31)) throw new HeygenApiError(410, "avatar_iv_retired");
}

export function heygenIdentifier(value: unknown): string {
  if (typeof value !== "string" || !ID.test(value)) throw new HeygenApiError(0, "response_invalid");
  return value;
}
function code(value: unknown) {
  return typeof value === "string" && /^[a-z][a-z0-9_]{0,79}$/i.test(value) ? value.toLowerCase() : "request_failed";
}
export function isHeygenMediaUrl(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 8192) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.port &&
      ["heygen.ai", "heygen.com", "heygenusercontent.com"].some(domain => url.hostname === domain || url.hostname.endsWith(`.${domain}`));
  } catch { return false; }
}
export function assertHeygenCinematicAvatarRequest(value: unknown): asserts value is HeygenCinematicAvatarRequest {
  const input = value as HeygenCinematicAvatarRequest;
  const references = input?.references ?? [];
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      Object.keys(input).some(key => !["type", "model", "prompt", "avatar_id", "references", "aspect_ratio", "resolution", "duration", "enhance_prompt", "title"].includes(key)) ||
      input.type !== "cinematic_avatar" || input.model !== "heygen_video_1" ||
      typeof input.prompt !== "string" || !input.prompt.trim() || Array.from(input.prompt).length > 10_000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(input.prompt) ||
      !Array.isArray(input.avatar_id) || input.avatar_id.length < 1 || input.avatar_id.length > 3 || new Set(input.avatar_id).size !== input.avatar_id.length ||
      input.avatar_id.some(id => typeof id !== "string" || !ID.test(id)) ||
      !Array.isArray(references) || input.avatar_id.length + references.length > 9 || input.avatar_id.length * 2 + references.length > 12 ||
      references.some(asset => !asset || Object.keys(asset).some(key => !["type", "asset_id"].includes(key)) || asset.type !== "asset_id" || typeof asset.asset_id !== "string" || !ID.test(asset.asset_id)) ||
      new Set(references.map(asset => asset.asset_id)).size !== references.length ||
      !["16:9", "9:16"].includes(input.aspect_ratio) || input.resolution !== "720p" ||
      !Number.isInteger(input.duration) || input.duration < 5 || input.duration > 15 ||
      (input.enhance_prompt !== undefined && typeof input.enhance_prompt !== "boolean") ||
      (input.title !== undefined && (typeof input.title !== "string" || !input.title.trim() || input.title.length > 255))) {
    throw new HeygenApiError(0, "cinematic_avatar_input_invalid");
  }
}
function assertHeygenCinematicRequest(input: HeygenCinematicVideoRequest): void {
  const allowed = ["model", "mode", "prompt", "duration", "resolution", "aspect_ratio", "prompt_enhancement", "reference_images"];
  if (Object.keys(input).some(key => !allowed.includes(key)) || input.model !== "heygen-video-1" ||
      !["text_to_video", "reference_to_video"].includes(input.mode) ||
      typeof input.prompt !== "string" || !input.prompt.trim() || Array.from(input.prompt).length > 16_000 ||
      !Number.isInteger(input.duration) || input.duration < 5 || input.duration > 30 ||
      !["480p", "768p", "1080p", "2k"].includes(input.resolution) ||
      !["21:9", "16:9", "4:3", "1:1", "3:4", "9:16"].includes(input.aspect_ratio) ||
      !["quality", "turbo", "disabled", "ultraquality"].includes(input.prompt_enhancement) ||
      input.duration > 15 && !["quality", "turbo"].includes(input.prompt_enhancement) ||
      ["1080p", "2k"].includes(input.resolution) && !["16:9", "9:16"].includes(input.aspect_ratio)) {
    throw new HeygenApiError(0, "cinematic_input_invalid");
  }
  if (input.mode === "text_to_video") {
    if (input.reference_images !== undefined) throw new HeygenApiError(0, "cinematic_input_invalid");
  } else if (!Array.isArray(input.reference_images) || input.reference_images.length < 1 || input.reference_images.length > 9 ||
      input.reference_images.some(asset => !asset || asset.type !== "asset_id" ||
        typeof asset.asset_id !== "string" || !ID.test(asset.asset_id) ||
        Object.keys(asset).some(key => !["type", "asset_id"].includes(key)))) {
    throw new HeygenApiError(0, "cinematic_input_invalid");
  }
}

async function bounded(response: Response, maximum: number): Promise<Buffer> {
  if (!response.body || Number(response.headers.get("content-length")) > maximum) {
    await response.body?.cancel(); throw new HeygenApiError(0, "response_size_invalid");
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = []; let bytes = 0;
  try {
    for (;;) {
      const part = await reader.read(); if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > maximum) throw new HeygenApiError(0, "response_size_invalid");
      chunks.push(part.value);
    }
  } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
  return Buffer.concat(chunks, bytes);
}

/** V3 only: legacy HeyGen video endpoints were retired in October 2026. */
export function createHeygenApiClient(options: { apiKey: string; fetch?: typeof fetch; sleep?: typeof delay }) {
  const token = options.apiKey.trim();
  if (!token || /\s/.test(token)) throw new HeygenApiError(401, "credentials_missing");
  const send = options.fetch ?? fetch;
  const sleep = options.sleep ?? delay;
  async function request<T>(path: string, input: { method?: "GET" | "POST" | "PATCH" | "DELETE"; json?: unknown; form?: FormData; idempotencyKey?: string; signal?: AbortSignal } = {}): Promise<T> {
    if (!path.startsWith("/v3/") || path.includes("..") || path.includes("#")) throw new HeygenApiError(0, "path_invalid");
    const method = input.method ?? "GET";
    const route = path.split("?", 1)[0];
    const operation = method.toLowerCase() + "_" + (route === "/v3/models/audio/voices" ? "voices" : route === "/v3/avatars" ? "avatars" : route === "/v3/assets" ? "assets" : route === "/v3/videos" ? "videos" : route === "/v3/models/videos" ? "cinematic_videos" : route.startsWith("/v3/models/videos/") ? "cinematic_video" : route === "/v3/usage/errors" ? "usage_errors" : route.startsWith("/v3/models/audio/voices/") ? "voice" : route.startsWith("/v3/videos/") ? "video" : route.startsWith("/v3/avatars/") ? "avatar" : "resource");
    const signal = AbortSignal.any([...(input.signal ? [input.signal] : []), AbortSignal.timeout(30_000)]);
    let response: Response;
    try {
      response = await send(ORIGIN + path, {
        method, signal, redirect: "error", cache: "no-store",
        headers: { "X-Api-Key": token, ...(input.json ? { "Content-Type": "application/json" } : {}),
          ...(input.idempotencyKey ? { "Idempotency-Key": input.idempotencyKey } : {}) },
        ...(input.json ? { body: JSON.stringify(input.json) } : input.form ? { body: input.form } : {}),
      });
    } catch { throw new HeygenApiError(0, "transport_failed", method === "POST"); }
    let body: { data?: T; error?: { code?: unknown; param?: unknown; message?: unknown } };
    if (response.status === 204 && method === "DELETE") return undefined as T;
    try { body = JSON.parse((await bounded(response, MAX_JSON_BYTES)).toString("utf8")); }
    catch { throw new HeygenApiError(response.status, "response_invalid", method === "POST"); }
    if (!response.ok) {
      const publicCode = ({ 401: "credentials_rejected", 403: "permission_denied", 402: "insufficient_balance", 429: "rate_limited" } as Record<number,string>)[response.status];
      const parameter = typeof body.error?.param === "string" && /^[a-z_][a-z0-9_.\[\]-]{0,159}$/i.test(body.error.param) ? body.error.param : undefined;
      const message = typeof body.error?.message === "string" ? body.error.message.slice(0,2000) : "";
      const requestedVoice = (input.json as { default_voice_id?: unknown } | undefined)?.default_voice_id;
      const avatarVoiceNotFound = response.status === 400 && method === "PATCH" && /^\/v3\/avatars\/[a-zA-Z0-9_-]{1,180}$/.test(route) &&
        code(body.error?.code) === "invalid_parameter" && typeof requestedVoice === "string" && ID.test(requestedVoice) &&
        message === `Invalid default_voice_id: '${requestedVoice}'. Voice not found.`;
      const reason = avatarVoiceNotFound ? "avatar_voice_not_found" : /voice|clon/i.test(message) && /quota|limit|maximum/i.test(message) ? "voice_clone_limit" : /avatar/i.test(message) && /quota|limit|maximum/i.test(message) ? "avatar_limit" : /motion/i.test(message) && /support|invalid/i.test(message) ? "motion_unsupported" : undefined;
      throw new HeygenApiError(response.status, publicCode || code(body.error?.code), method === "POST" && response.status >= 500, { operation, parameter, reason });
    }
    if (body.data === undefined) throw new HeygenApiError(response.status, "response_invalid", method === "POST");
    return body.data;
  }
  return {
    async errorMetrics(startTime: number, endTime: number, signal?: AbortSignal) {
      if (!Number.isSafeInteger(startTime) || !Number.isSafeInteger(endTime) || startTime < 0 || endTime <= startTime || endTime - startTime > 3600) throw new HeygenApiError(0, "diagnostic_window_invalid");
      const rows = await request<Array<{ endpoint?: unknown; total?: unknown; failed?: unknown; failed_4xx?: unknown; failed_5xx?: unknown }>>(`/v3/usage/errors?start_time=${startTime}&end_time=${endTime}&group_by=endpoint`, { signal });
      if (!Array.isArray(rows)) throw new HeygenApiError(0, "diagnostic_response_invalid");
      return rows.slice(0,100).flatMap(row => typeof row.endpoint === "string" && /^(?:[A-Z]{3,6} )?\/v3\/[a-z0-9_/{}/-]{1,120}$/i.test(row.endpoint) && [row.total,row.failed,row.failed_4xx,row.failed_5xx].every(n => typeof n === "number" && Number.isSafeInteger(n) && n >= 0)
        ? [{ endpoint: row.endpoint, total: row.total as number, failed: row.failed as number, failed4xx: row.failed_4xx as number, failed5xx: row.failed_5xx as number }] : []);
    },
    async uploadImage(buffer: Buffer, signal?: AbortSignal): Promise<HeygenAsset> {
      if (!buffer.length || buffer.length > 4 * 1024 * 1024) throw new HeygenApiError(0, "image_size_invalid");
      const form = new FormData(); form.append("file", new Blob([new Uint8Array(buffer)], { type: "image/png" }), "person.png");
      const result = await request<{ asset_id: unknown }>("/v3/assets", { method: "POST", form, signal });
      return { type: "asset_id", asset_id: heygenIdentifier(result.asset_id) };
    },
    async uploadAudio(buffer: Buffer, signal?: AbortSignal): Promise<HeygenAsset> {
      if (buffer.length < 44 || buffer.length > 20 * 1024 * 1024 || buffer.subarray(0,4).toString("ascii") !== "RIFF" || buffer.subarray(8,12).toString("ascii") !== "WAVE") {
        throw new HeygenApiError(0,"audio_input_invalid");
      }
      const form = new FormData();
      form.append("file",new Blob([new Uint8Array(buffer)],{type:"audio/wav"}),"silence.wav");
      const result = await request<{asset_id:unknown}>("/v3/assets",{method:"POST",form,signal});
      return {type:"asset_id",asset_id:heygenIdentifier(result.asset_id)};
    },
    async createPhotoAvatar(asset: HeygenAsset, name: string, idempotencyKey: string, signal?: AbortSignal) {
      const result = await request<{ avatar_item?: { id?: unknown }; avatar_group?: { id?: unknown } }>("/v3/avatars", {
        method: "POST", json: { type: "photo", name: name.slice(0,64), file: asset }, idempotencyKey, signal,
      });
      return { id: heygenIdentifier(result.avatar_item?.id), groupId: heygenIdentifier(result.avatar_group?.id) };
    },
    async getAvatarLookName(lookId: string, signal?: AbortSignal): Promise<string> {
      const id = heygenIdentifier(lookId);
      const look = await request<{ id?: unknown; name?: unknown }>(`/v3/avatars/looks/${id}`, { signal });
      if (look.id !== id || typeof look.name !== "string" || !look.name.trim() || look.name.length > 120 || /[\u0000-\u001f]/u.test(look.name)) {
        throw new HeygenApiError(0, "avatar_name_response_invalid");
      }
      return look.name;
    },
    async nameAvatarLook(lookId: string, name: string, idempotencyKey: string, signal?: AbortSignal): Promise<void> {
      const id = heygenIdentifier(lookId);
      if (!name.trim() || name.length > 64 || /[\u0000-\u001f]/u.test(name)) throw new HeygenApiError(0, "avatar_name_invalid");
      await request(`/v3/avatars/looks/${id}`, { method: "PATCH", json: { name }, idempotencyKey, signal });
      const look = await request<{ id?: unknown; name?: unknown }>(`/v3/avatars/looks/${id}`, { signal });
      if (look.id !== id || look.name !== name) throw new HeygenApiError(0, "avatar_name_response_invalid");
    },
    async bindAvatarVoice(groupId: string, voiceId: string, idempotencyKey: string, signal?: AbortSignal): Promise<void> {
      const id = heygenIdentifier(groupId), voice = heygenIdentifier(voiceId);
      await request(`/v3/avatars/${id}`, { method: "PATCH", json: { default_voice_id: voice }, idempotencyKey, signal });
      const group = await request<{ id?: unknown; default_voice_id?: unknown }>(`/v3/avatars/${id}`, { signal });
      if (group.id !== id || group.default_voice_id !== voice) throw new HeygenApiError(0, "avatar_voice_binding_unconfirmed");
    },
    async waitForAvatar(lookId: string, signal?: AbortSignal) {
      const id = heygenIdentifier(lookId);
      for (let attempt = 0; attempt < 120; attempt++) {
        signal?.throwIfAborted();
        const look = await request<{ id?: unknown; status?: unknown }>(`/v3/avatars/looks/${id}`, { signal });
        if (look.id !== id) throw new HeygenApiError(0, "avatar_response_invalid");
        if (look.status === "completed") return;
        if (look.status === "failed") throw new HeygenApiError(422, "avatar_preparation_failed");
        if (look.status !== "processing") throw new HeygenApiError(0, "avatar_response_invalid");
        await sleep(1_000, undefined, { signal });
      }
      throw new HeygenApiError(0, "avatar_preparation_timeout");
    },
    async getVoiceStatus(voiceId: string, signal?: AbortSignal): Promise<"ACTIVE" | "PENDING" | "FAILED"> {
      const voice = await request<{ status?: unknown }>(`/v3/models/audio/voices/${heygenIdentifier(voiceId)}`, { signal });
      if (!["ACTIVE", "PENDING", "FAILED"].includes(String(voice.status))) throw new HeygenApiError(0, "voice_response_invalid");
      return voice.status as "ACTIVE" | "PENDING" | "FAILED";
    },
    async createVoice(url: string, name: string, language: string, idempotencyKey: string, signal?: AbortSignal, onCreated?: (id: string) => void, waitForActivation = true) {
      const result = await request<{ voice_id?: unknown }>("/v3/models/audio/voices", { method: "POST", idempotencyKey, signal,
        json: { mode: "instant", name: name.slice(0,64), language, audio: [{ type: "url", url }], similarity: "max" } });
      const id = heygenIdentifier(result.voice_id);
      onCreated?.(id);
      if (!waitForActivation) return id;
      for (let attempt = 0; attempt < 45; attempt++) {
        signal?.throwIfAborted();
        const voice = await request<{ status?: string; failure_reason?: unknown }>(`/v3/models/audio/voices/${id}`, { signal });
        if (voice.status === "ACTIVE") return id;
        if (voice.status === "FAILED") throw new HeygenApiError(422, "voice_clone_failed");
        await sleep(1000, undefined, { signal });
      }
      throw new HeygenApiError(0, "voice_pending", true);
    },
    async publicVoices(language: string, signal?: AbortSignal, gender?: "female" | "male"): Promise<AiMediaPublicCharacterVoice[]> {
      const result = await request<Array<{ voice_id?: unknown; name?: unknown; language?: unknown; gender?: unknown; tags?: unknown; description?: unknown; status?: unknown }>>(
        `/v3/models/audio/voices?type=public&language=${encodeURIComponent(language)}&limit=50${gender ? `&gender=${gender}` : ""}`, { signal });
      if (!Array.isArray(result)) throw new HeygenApiError(0, "voice_response_invalid");
      const clean = (value: unknown, maximum: number) => typeof value === "string" ? value.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, maximum) : "";
      const voices = result.flatMap(item => {
        if (typeof item.voice_id !== "string" || !ID.test(item.voice_id) || (item.status && item.status !== "ACTIVE")) return [];
        const voiceGender = clean(item.gender, 12).toLowerCase();
        return [{ id: item.voice_id, name: clean(item.name, 120), language: clean(item.language, 24),
          ...(voiceGender === "female" || voiceGender === "male" ? { gender: voiceGender } : {}),
          tags: Array.isArray(item.tags) ? item.tags.slice(0, 30).flatMap(tag => typeof tag === "string" ? [clean(tag, 64)] : []) : [],
          ...(typeof item.description === "string" ? { description: clean(item.description, 1000) } : {}),
        }] satisfies AiMediaPublicCharacterVoice[];
      });
      if (!voices.length) throw new HeygenApiError(0, "voice_unavailable");
      return voices;
    },
    async publicAvatar(signal?: AbortSignal) {
      const result = await request<Array<{ id?: unknown; default_voice_id?: unknown; supported_api_engines?: string[] }>>("/v3/avatars/looks?ownership=public&limit=20", { signal });
      if (!Array.isArray(result)) throw new HeygenApiError(0, "avatar_response_invalid");
      const avatar = result.find(item => typeof item.id === "string" && ID.test(item.id) &&
        (!item.supported_api_engines?.length || item.supported_api_engines.includes("avatar_iv")));
      if (!avatar) throw new HeygenApiError(0, "avatar_unavailable");
      return heygenIdentifier(avatar.id);
    },
    async submitVideo(input: { title: string; aspect_ratio: string; resolution: string; scenes: HeygenStudioScene[] }, idempotencyKey: string, signal?: AbortSignal) {
      // Older Studio preparations can omit the engine. Pin the original one
      // on the wire without modifying the saved scenes, voices or asset IDs.
      const looks = new Set<string>();
      const scenes = input.scenes.map(scene => {
        if (scene.type !== "avatar_video") return scene;
        assertHeygenLegacyAvatarAvailable();
        if (scene.input.engine !== undefined && scene.input.engine?.type !== "avatar_iv") {
          throw new HeygenApiError(422, "avatar_engine_invalid");
        }
        looks.add(heygenIdentifier(scene.input.avatar_id));
        return { ...scene, input: { ...scene.input, engine: { type: "avatar_iv" as const } } };
      });
      for (const id of looks) {
        const look = await request<{ id?: unknown; supported_api_engines?: unknown }>(`/v3/avatars/looks/${id}`, { signal });
        if (look.id !== id || !Array.isArray(look.supported_api_engines) || !look.supported_api_engines.includes("avatar_iv")) {
          throw new HeygenApiError(422, "avatar_engine_unsupported");
        }
      }
      if (looks.size) assertHeygenLegacyAvatarAvailable();
      const result = await request<{ video_id?: unknown }>("/v3/videos", { method: "POST", idempotencyKey, signal, json: { type: "studio", ...input, scenes } });
      try { return heygenIdentifier(result.video_id); }
      catch { throw new HeygenApiError(200, "submission_unconfirmed", true); }
    },
    async submitCinematicAvatarVideo(input: HeygenCinematicAvatarRequest, idempotencyKey: string, signal?: AbortSignal) {
      assertHeygenCinematicAvatarRequest(input);
      const result = await request<{ video_id?: unknown }>("/v3/videos", { method: "POST", idempotencyKey, signal, json: input });
      try { return heygenIdentifier(result.video_id); }
      catch { throw new HeygenApiError(200, "submission_unconfirmed", true); }
    },
    async submitCinematicVideo(input: HeygenCinematicVideoRequest, idempotencyKey: string, signal?: AbortSignal) {
      assertHeygenCinematicRequest(input);
      const result = await request<{ video_id?: unknown }>("/v3/models/videos", {
        method: "POST", idempotencyKey, signal, json: input,
      });
      try { return heygenIdentifier(result.video_id); }
      catch { throw new HeygenApiError(202, "submission_unconfirmed", true); }
    },
    async getCinematicVideo(videoId: string, signal?: AbortSignal): Promise<HeygenVideoState> {
      const id = heygenIdentifier(videoId);
      const result = await request<{ video_id?: unknown; model?: unknown; status?: unknown; video_url?: unknown;
        duration?: unknown; width?: unknown; height?: unknown; failure_code?: unknown }>(`/v3/models/videos/${id}`, { signal });
      if (result.video_id !== id || result.model !== "heygen-video-1" ||
          !["pending", "processing", "completed", "failed", "cancelled"].includes(String(result.status))) {
        throw new HeygenApiError(0, "video_response_invalid");
      }
      if (result.status === "completed" && (!isHeygenMediaUrl(result.video_url) ||
          typeof result.duration !== "number" || !Number.isFinite(result.duration) || result.duration <= 0 ||
          result.duration > AI_MEDIA_MAX_PROVIDER_VIDEO_DURATION_SECONDS)) throw new HeygenApiError(0, "video_output_invalid");
      const dimension = (value: unknown) => typeof value === "number" && Number.isInteger(value) && value > 0 && value <= 16_384;
      return { id, status: result.status === "cancelled" ? "failed" : result.status as HeygenVideoState["status"],
        ...(isHeygenMediaUrl(result.video_url) ? { videoUrl: result.video_url } : {}),
        ...(typeof result.duration === "number" ? { durationSeconds: result.duration } : {}),
        ...(dimension(result.width) && dimension(result.height) ? { width: result.width as number, height: result.height as number } : {}),
        ...(result.status === "failed" || result.status === "cancelled" ? { failureCode: code(result.failure_code || (result.status === "cancelled" ? "generation_cancelled" : "generation_failed")) } : {}),
      };
    },
    async getVideo(videoId: string, signal?: AbortSignal): Promise<HeygenVideoState> {
      const id = heygenIdentifier(videoId);
      const result = await request<{ id?: unknown; status?: unknown; video_url?: unknown; duration?: unknown; failure_code?: unknown }>(`/v3/videos/${id}`, { signal });
      if (result.id !== id || !["waiting", "pending", "processing", "completed", "failed"].includes(String(result.status))) throw new HeygenApiError(0, "video_response_invalid");
      if (result.status === "completed" && (!isHeygenMediaUrl(result.video_url) || typeof result.duration !== "number" || !Number.isFinite(result.duration) || result.duration <= 0 || result.duration > AI_MEDIA_MAX_PROVIDER_VIDEO_DURATION_SECONDS)) throw new HeygenApiError(0, "video_output_invalid");
      return { id, status: result.status === "waiting" ? "pending" : result.status as HeygenVideoState["status"],
        ...(isHeygenMediaUrl(result.video_url) ? { videoUrl: result.video_url } : {}),
        ...(typeof result.duration === "number" ? { durationSeconds: result.duration } : {}),
        ...(result.status === "failed" ? { failureCode: code(result.failure_code) } : {}) };
    },
    async downloadVideo(url: string, signal?: AbortSignal): Promise<Buffer> {
      if (!isHeygenMediaUrl(url)) throw new HeygenApiError(0, "video_url_invalid");
      // The API key must never be forwarded to a CDN or a redirect target.
      const response = await send(url, { signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(60_000)]), redirect: "error" });
      if (!response.ok) throw new HeygenApiError(response.status, "download_failed");
      const buffer = await bounded(response, 128 * 1024 * 1024);
      if (buffer.length < 12 || buffer.subarray(4,8).toString("ascii") !== "ftyp") throw new HeygenApiError(0, "video_output_invalid");
      return buffer;
    },
    async deleteVoice(voiceId: string, signal?: AbortSignal) {
      await request(`/v3/models/audio/voices/${heygenIdentifier(voiceId)}`, { method: "DELETE", signal });
    },
    async deleteAvatarGroup(groupId: string, signal?: AbortSignal) {
      await request(`/v3/avatars/${heygenIdentifier(groupId)}`, { method: "DELETE", signal });
    },
    async deleteAsset(assetId: string, signal?: AbortSignal) {
      await request(`/v3/assets/${heygenIdentifier(assetId)}`, { method: "DELETE", signal });
    },
  };
}
