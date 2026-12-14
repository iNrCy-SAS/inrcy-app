import type { PremiumSocialPublishInput, PremiumSocialStats } from "../premiumSocialTypes.ts";
import { validatePremiumSocialPost } from "../premiumSocialPolicy.ts";
import { asNumber, asRecord, asString, type AnyRecord } from "../tsSafe.ts";

const API = "https://api.dailymotion.com";
const CALLBACK = "/api/integrations/dailymotion/callback";
const SCOPE = "manage_videos";
export const isDailymotionId = (v: unknown): v is string =>
  typeof v === "string" && /^[A-Za-z0-9]{1,64}$/.test(v);

export class DailymotionError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, status = 400) {
    super(code);
    this.name = "DailymotionError";
    this.code = code;
    this.status = status;
  }
}

// Delegated authorization is currently supported by the public legacy API.
// A client_credentials application would target the operator's own channel.
export function dailymotionConfig(env = process.env) {
  const clientId = env.DAILYMOTION_CLIENT_ID?.trim();
  const clientSecret = env.DAILYMOTION_CLIENT_SECRET?.trim();
  const redirectUri = env.DAILYMOTION_REDIRECT_URI?.trim();
  if (!clientId || !clientSecret || !redirectUri ||
      Buffer.from(env.INRCY_CREDENTIALS_SECRET || "", "base64").length !== 32) return null;
  let callback: URL;
  try { callback = new URL(redirectUri); } catch { return null; }
  const dev = env.NODE_ENV === "development" && callback.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(callback.hostname);
  if ((!dev && callback.protocol !== "https:") || callback.origin + CALLBACK !== redirectUri) return null;
  return { clientId, clientSecret, redirectUri, origin: callback.origin };
}

type Config = NonNullable<ReturnType<typeof dailymotionConfig>>;
export type DailymotionTokens = { access: string; refresh: string; expiresAt: string; scope: string };
export type Profile = { id: string; username: string | null; label: string };
export type RequestApi = (path: string, body?: URLSearchParams, method?: "DELETE") => Promise<AnyRecord>;

export function authorizationUrl(config: Config, state: string) {
  const url = new URL("/oauth/authorize", API);
  url.search = new URLSearchParams({ response_type: "code", client_id: config.clientId,
    redirect_uri: config.redirectUri, scope: SCOPE, state }).toString();
  return url;
}

async function request(url: URL, init: RequestInit): Promise<AnyRecord> {
  const timeout = init.body instanceof FormData ? 90_000 : 25_000;
  let response: Response;
  try {
    response = await fetch(url, { ...init, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(timeout) });
  } catch {
    throw new DailymotionError("dailymotion_unavailable", 503);
  }
  const raw: unknown = await response.json().catch(() => null);
  const data = asRecord(raw);
  if (response.status === 401 || data.error === "invalid_grant")
    throw new DailymotionError("dailymotion_reconnect", 401);
  if (response.status === 403 || data.error === "invalid_scope")
    throw new DailymotionError("dailymotion_permission_required", 403);
  if (response.status === 429) throw new DailymotionError("dailymotion_rate_limited", 429);
  if (!response.ok || data.error || raw === false) {
    if (response.status >= 500) throw new DailymotionError("dailymotion_unavailable", 503);
    throw new DailymotionError("dailymotion_request_failed", response.ok ? 502 : response.status);
  }
  return data;
}

export async function exchangeToken(config: Config, grant: { code: string } | { refresh: string; scope: string }): Promise<DailymotionTokens> {
  const body = new URLSearchParams({ client_id: config.clientId, client_secret: config.clientSecret });
  if ("code" in grant) {
    body.set("grant_type", "authorization_code");
    body.set("code", grant.code);
    body.set("redirect_uri", config.redirectUri);
  } else {
    body.set("grant_type", "refresh_token");
    body.set("refresh_token", grant.refresh);
  }
  const data = await request(new URL("/oauth/token", API), { method: "POST", body });
  const access = asString(data.access_token);
  const refresh = asString(data.refresh_token) || ("refresh" in grant ? grant.refresh : null);
  const seconds = asNumber(data.expires_in);
  const scope = asString(data.scope) ?? ("scope" in grant ? grant.scope : SCOPE);
  if (!scope.split(/[\s,]+/).includes(SCOPE)) throw new DailymotionError("dailymotion_permission_required", 403);
  if (!access || !refresh || !seconds || !Number.isSafeInteger(seconds) || seconds <= 0 || seconds > 31_536_000 ||
      (data.token_type && String(data.token_type).toLowerCase() !== "bearer"))
    throw new DailymotionError("dailymotion_token_failed", 502);
  return { access, refresh, scope, expiresAt: new Date(Date.now() + seconds * 1000).toISOString() };
}

export function api(access: string): RequestApi {
  return async (path, body, method) => {
    const url = new URL(path, API);
    if (!access || url.origin !== API || url.username || url.password || !path.startsWith("/") || path.includes("\\"))
      throw new DailymotionError("dailymotion_invalid_path");
    const headers = { Authorization: "Bearer " + access };
    return request(url, { method: method || (body ? "POST" : "GET"), headers, body });
  };
}

export function profileUrl(username: unknown): string | null {
  return typeof username === "string" && /^[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,149}$/.test(username)
    ? "https://www.dailymotion.com/" + username : null;
}

export async function connectedProfile(send: RequestApi): Promise<Profile> {
  const row = await send("/me?fields=id,username,screenname,status");
  if (!isDailymotionId(row.id) || (row.status && row.status !== "active"))
    throw new DailymotionError("dailymotion_profile_unavailable", 409);
  const username = profileUrl(row.username) ? asString(row.username) : null;
  return { id: row.id, username, label: asString(row.screenname)?.trim() || username || row.id };
}

function checkedUploadUrl(value: unknown, file: boolean) {
  let url: URL;
  try { url = new URL(String(value)); } catch { throw new DailymotionError("dailymotion_invalid_upload", 502); }
  if (url.protocol !== "https:" || url.port || url.username || url.password || url.hash ||
      !/^upload(?:-[a-z0-9-]+)?\.dailymotion\.com$/.test(url.hostname) ||
      !(file ? /^\/files\/[^/]+$/.test(url.pathname) : url.pathname === "/upload"))
    throw new DailymotionError("dailymotion_invalid_upload", 502);
  return url;
}

export async function uploadVideo(send: RequestApi, file: Blob): Promise<string> {
  const endpoint = checkedUploadUrl((await send("/file/upload")).upload_url, false);
  // Only the upload ticket belongs on this host. Never forward our OAuth token
  // or the original media URL (which can carry private signed parameters).
  const body = new FormData();
  body.set("file", file, "video.mp4");
  const result = await request(endpoint, { method: "POST", body });
  return checkedUploadUrl(result.url, true).href;
}

export function videoMetadata(input: PremiumSocialPublishInput) {
  const error = validatePremiumSocialPost("dailymotion", input);
  if (error) throw new DailymotionError(error);
  const title = input.title!.trim();
  const description = input.text.trim();
  const language = input.language?.trim().toLowerCase().split(/[-_]/)[0];
  return { title, ...(description ? { description } : {}), published: "true", private: "false",
    is_created_for_kids: String(input.dailymotionForKids), channel: input.dailymotionForKids ? "kids" : "lifestyle",
    ...(language && /^[a-z]{2,3}$/.test(language) ? { language } : {}) };
}

export function parseReference(profile: string, reference: string) {
  const match = /^dailymotion:([A-Za-z0-9]{1,64}):([A-Za-z0-9]{1,64})$/.exec(reference);
  if (!match || match[1] !== profile) throw new DailymotionError("dailymotion_invalid_reference", 403);
  return match[2];
}

export function verifyOwner(video: AnyRecord, profile: string, id: string) {
  const owner = asRecord(video.owner).id ?? video.owner ?? video["owner.id"];
  if (!isDailymotionId(id) || video.id !== id || !isDailymotionId(profile) || owner !== profile)
    throw new DailymotionError("dailymotion_owner_mismatch", 403);
}

export function videoStatus(video: AnyRecord): "published" | "processing" | "failed" {
  if (video.status === "encoding_error" || video.status === "deleted") return "failed";
  if (video.status === "published" || video.status === "ready") {
    if (video.private === true || video.published === false) return "failed";
    if (video.published === true && video.private === false) return "published";
  }
  return "processing";
}

export function videoStats(video: AnyRecord): PremiumSocialStats {
  // Dailymotion deprecated video.views_total. The separate Reporting API
  // requires the profile owner's private key. Never substitute profile totals.
  const likes = asNumber(video.likes_total);
  return likes !== null && Number.isSafeInteger(likes) && likes >= 0 ? { likes } : {};
}
