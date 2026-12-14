import { createCipheriv, randomBytes } from "node:crypto";
import { asNumber, asRecord, asString, type AnyRecord } from "../tsSafe.ts";
import { validatePremiumSocialPost } from "../premiumSocialPolicy.ts";
import { isChannelReleased } from "../socialChannelRelease.ts";
import type { PremiumSocialPublishInput, PremiumSocialStats } from "../premiumSocialTypes.ts";

export const SNAP_CALLBACK = "/api/integrations/snapchat/callback";
export const PROFILE_SCOPE = "snapchat-profile-api";
const MARKETING_SCOPE = "snapchat-marketing-api";
const BUSINESS = "https://businessapi.snapchat.com";
const ADS = "https://adsapi.snapchat.com";
const TOKEN_URL = "https://accounts.snapchat.com/login/oauth2/access_token";
export const isSnapUuid = (v: unknown): v is string =>
  typeof v === "string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v);
const isAsset = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_-]{1,300}$/.test(v);

export class SnapError extends Error {
  readonly code: string;
  readonly status: number;
  readonly retryable?: boolean;
  constructor(code: string, status = 400) {
    super(code);
    this.code = code;
    this.status = status;
    if (status >= 400 && status < 500 && status !== 429) this.retryable = false;
    this.name = "SnapError";
  }
}

export function assertSnapchatReleased(snapchatAccess = false) {
  if (!isChannelReleased("snapchat", snapchatAccess)) throw new SnapError("bubble_access_disabled", 403);
}

export function snapConfig(env = process.env) {
  const clientId = env.SNAPCHAT_CLIENT_ID?.trim();
  const clientSecret = env.SNAPCHAT_CLIENT_SECRET?.trim();
  const redirectUri = env.SNAPCHAT_REDIRECT_URI?.trim();
  if (!clientId || !clientSecret || !redirectUri ||
      Buffer.from(env.INRCY_CREDENTIALS_SECRET || "", "base64").length !== 32) return null;
  let callback: URL;
  try { callback = new URL(redirectUri); } catch { return null; }
  if (callback.protocol !== "https:" || callback.origin + SNAP_CALLBACK !== redirectUri) return null;
  const scopes = [PROFILE_SCOPE];
  // Cross-organisation discovery needs a separate explicit permission.
  if (env.SNAPCHAT_ORGANIZATION_DISCOVERY === "true") scopes.push(MARKETING_SCOPE);
  return { clientId, clientSecret, redirectUri, origin: callback.origin, scopes };
}

export type SnapConfig = NonNullable<ReturnType<typeof snapConfig>>;
export type SnapTokens = { access: string; refresh: string; expiresAt: string; scopes: string[] };
export type SnapProfile = { id: string; label: string; url: string | null; username: string | null };

export function authorizationUrl(config: SnapConfig, state: string) {
  const url = new URL("https://accounts.snapchat.com/login/oauth2/authorize");
  url.search = new URLSearchParams({
    response_type: "code", client_id: config.clientId, redirect_uri: config.redirectUri,
    scope: config.scopes.join(" "), state,
  }).toString();
  return url;
}

// Snap documents these validation codes as rejecting the request before posting.
// Other errors may be ambiguous (notably MEDIA_POSTING_ALREADY_IN_PROGRESS).
const rejectedPostErrors = new Map([
  ["VALIDATION_ERROR_INVALID_LINK", "snapchat_invalid_link"],
  ["VALIDATION_ERROR_INVALID_SPOTLIGHT_LINK", "snapchat_invalid_link"],
  ["VALIDATION_ERROR_LINK_NOT_ACCEPTED", "snapchat_invalid_link"],
  ["VALIDATION_ERROR_INVALID_CAPTION", "snapchat_story_caption_invalid"],
  ["VALIDATION_ERROR_CAPTION_UNSUPPORTED_CHARACTERS", "snapchat_story_caption_invalid"],
  ["VALIDATION_ERROR_CAPTIONS_NOT_ALLOWED", "snapchat_permission_required"],
  ["VALIDATION_ERROR_OVERLAY_REQUIRES_VERTICAL_VIDEO", "snapchat_vertical_video_required"],
  ["MEDIA_EXPIRED", "snapchat_media_expired"],
]);

async function request(url: URL, init: RequestInit, tokenRequest = false, snapchatAccess = false): Promise<AnyRecord> {
  assertSnapchatReleased(snapchatAccess);
  const timeout = init.body instanceof FormData ? 60_000 : 25_000;
  let response: Response;
  try {
    response = await fetch(url, { ...init, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(timeout) });
  } catch {
    throw new SnapError("snapchat_unavailable", 503);
  }
  const body = asRecord(await response.json().catch(() => null));
  if (response.status === 401 || body.error === "invalid_grant") throw new SnapError("snapchat_reconnect", 401);
  if (response.status === 403 || body.error_code === "AUTHORIZATION_PERMISSION_DENIED")
    throw new SnapError("snapchat_permission_required", 403);
  if (response.status === 429) throw new SnapError("snapchat_rate_limited", 429);
  if (!tokenRequest && response.status < 500 && init.method === "POST" && body.request_status === "ERROR") {
    const rejection = rejectedPostErrors.get(asString(body.error_code) || "");
    if (rejection) throw new SnapError(rejection, 422);
  }
  // PARTIAL is safe only when reading a list whose successful entries are checked individually.
  const partialList = init.method === "GET" && body.request_status === "PARTIAL" &&
    (Array.isArray(body.public_profiles) || Array.isArray(body.assets) || Array.isArray(body.spotlights));
  if (!response.ok || (!tokenRequest && body.request_status !== "SUCCESS" && !partialList)) {
    if (response.status >= 500) throw new SnapError("snapchat_unavailable", 503);
    throw new SnapError(tokenRequest ? "snapchat_token_failed" : "snapchat_request_failed", 502);
  }
  return body;
}

export async function exchangeToken(config: SnapConfig, grant: { code: string } | { refresh: string; scopes: string[] }, snapchatAccess = false): Promise<SnapTokens> {
  const form = new URLSearchParams({ client_id: config.clientId, client_secret: config.clientSecret });
  if ("code" in grant) {
    form.set("grant_type", "authorization_code");
    form.set("code", grant.code);
    form.set("redirect_uri", config.redirectUri);
  } else {
    form.set("grant_type", "refresh_token");
    form.set("refresh_token", grant.refresh);
  }
  const row = await request(new URL(TOKEN_URL), { method: "POST", body: form }, true, snapchatAccess);
  const access = asString(row.access_token);
  const refresh = asString(row.refresh_token) || ("refresh" in grant ? grant.refresh : null);
  const seconds = asNumber(row.expires_in);
  const scopes = asString(row.scope)?.split(/[\s,]+/).filter(Boolean)
    ?? ("scopes" in grant ? grant.scopes : config.scopes);
  if (!scopes.includes(PROFILE_SCOPE)) throw new SnapError("snapchat_permission_required", 403);
  if (!access || !refresh || !seconds || seconds <= 0 || !Number.isSafeInteger(seconds) || seconds > 31_536_000)
    throw new SnapError("snapchat_token_failed", 502);
  return { access, refresh, expiresAt: new Date(Date.now() + seconds * 1000).toISOString(), scopes };
}

export type SnapRequest = (path: string, body?: AnyRecord | FormData, method?: "DELETE") => Promise<AnyRecord>;
export function api(access: string, snapchatAccess = false): SnapRequest {
  return async (path, body, method) => {
    const origin = path === "/v1/me/organizations" ? ADS : BUSINESS;
    const url = new URL(path, origin);
    if (!access || url.origin !== origin || !path.startsWith("/") || path.includes("\\") || url.username || url.password)
      throw new SnapError("snapchat_invalid_path");
    const headers = new Headers({ Authorization: "Bearer " + access });
    const data = body instanceof FormData ? body : body && JSON.stringify(body);
    if (typeof data === "string") headers.set("Content-Type", "application/json");
    return request(url, { method: method || (data ? "POST" : "GET"), headers, body: data }, false, snapchatAccess);
  };
}

function publicProfile(value: unknown): SnapProfile | undefined {
  const row = asRecord(value);
  if (!isSnapUuid(row.id)) return;
  const username = asString(row.snap_user_name)?.trim() || null;
  const handle = username && /^[a-zA-Z0-9._-]{1,64}$/.test(username) ? username : null;
  return { id: row.id, username: handle, label: asString(row.display_name)?.trim() || handle || row.id,
    url: handle ? "https://www.snapchat.com/add/" + handle : null };
}

export async function discoverProfiles(request: SnapRequest, scopes: string[]): Promise<SnapProfile[]> {
  const profiles = new Map<string, SnapProfile>();
  const orgs = new Set<string>();
  const own = await request("/v1/public_profiles/my_profile").catch(error => {
    if (scopes.includes(MARKETING_SCOPE) && error instanceof SnapError && [403, 502].includes(error.status)) return {};
    throw error;
  });
  const ownRow = asRecord(asRecord(own).public_profile);
  const current = publicProfile(ownRow);
  if (current) profiles.set(current.id, current);
  if (isSnapUuid(ownRow.organization_id)) orgs.add(ownRow.organization_id);
  if (scopes.includes(MARKETING_SCOPE)) {
    const orgData = await request("/v1/me/organizations");
    for (const item of Array.isArray(orgData.organizations) ? orgData.organizations : []) {
      const org = asRecord(asRecord(item).organization);
      if (isSnapUuid(org.id)) orgs.add(org.id);
    }
  }
  for (const org of orgs) {
    const path = "/v1/organizations/" + org + "/public_profiles";
    let cursor = "";
    const seen = new Set<string>();
    do {
      const row = await request(path + "?limit=100" + (cursor ? "&cursor=" + encodeURIComponent(cursor) : "")).catch(error => {
        if (error instanceof SnapError && error.status === 403) return {} as AnyRecord;
        throw error;
      });
      for (const item of Array.isArray(row.public_profiles) ? row.public_profiles : []) {
        const wrapper = asRecord(item);
        if (wrapper.sub_request_status !== "SUCCESS") continue;
        const profile = publicProfile(wrapper.public_profile);
        if (profile) profiles.set(profile.id, profile);
      }
      const paging = asRecord(row.paging);
      cursor = asString(paging.next_page_id) || "";
      if (!cursor && typeof paging.next_link === "string") {
        try { cursor = new URL(paging.next_link, BUSINESS).searchParams.get("cursor") || ""; }
        catch { throw new SnapError("snapchat_invalid_pagination", 502); }
      }
      if (cursor && (seen.has(cursor) || seen.size >= 50)) throw new SnapError("snapchat_invalid_pagination", 502);
      seen.add(cursor);
    } while (cursor);
  }
  if (!profiles.size) throw new SnapError("snapchat_public_profile_required", 403);
  return [...profiles.values()];
}

const LOCALES: Record<string, string> = {
  fr: "fr_FR", en: "en_GB", de: "de_DE", it: "it_IT", es: "es_ES", nl: "nl_NL",
  pt: "pt_PT", th: "th_TH", zh: "zh_CN", tr: "tr_TR",
};

export function describeSnap(input: PremiumSocialPublishInput) {
  const format = input.format ?? "story";
  const video = input.mediaKind === "video";
  if (!["story", "spotlight"].includes(format) || !Array.isArray(input.mediaUrls) || (!video && input.mediaKind !== "image"))
    throw new SnapError("snapchat_single_media_required");
  const invalid = validatePremiumSocialPost("snapchat", input);
  if (invalid) throw new SnapError(invalid);
  const text = (input.text || "").trim();
  const link = input.link?.trim();
  if (link) {
    let checked: URL;
    try { checked = new URL(link); } catch { throw new SnapError("snapchat_invalid_link"); }
    if (!["https:", "http:"].includes(checked.protocol) || checked.username || checked.password)
      throw new SnapError("snapchat_invalid_link");
  }
  const extras: AnyRecord = link ? { link } : {};
  if (format === "spotlight") {
    const language = input.language?.toLowerCase().split(/[-_]/)[0] || "fr";
    extras.locale = Object.hasOwn(LOCALES, language) ? LOCALES[language] : LOCALES.fr;
    if (text) extras.description = text;
  } else if (text) {
    extras.captions = [{ text: text.normalize("NFC") }];
  }
  return { format, video, extras, overlay: Boolean(link || extras.captions) };
}

function uploadPath(value: unknown, profile: string, media: string) {
  const suffix = "/v1/public_profiles/" + profile + "/media/" + media + "/multipart-upload";
  if (typeof value !== "string" || !value.endsWith(suffix) || !/^(?:\/[a-z0-9-]+)?$/i.test(value.slice(0, -suffix.length)))
    throw new SnapError("snapchat_upload_path_invalid", 502);
  return value;
}

// Snap requires encryption of the entire file before splitting into 32 MiB ADD parts.
// https://developers.snap.com/marketing-api/Public-Profile-API/ProfileAssetManagement
export async function uploadMedia(request: SnapRequest, profile: string, file: Buffer, video: boolean) {
  if (!isSnapUuid(profile) || !file.length) throw new SnapError("snapchat_invalid_media");
  const key = randomBytes(32);
  const iv = randomBytes(16);
  const cipher = createCipheriv("aes-256-cbc", key, iv);
  const created = await request("/v1/public_profiles/" + profile + "/media", {
    type: video ? "VIDEO" : "IMAGE", name: video ? "inrcy.mp4" : "inrcy.jpg",
    key: key.toString("base64"), iv: iv.toString("base64"),
  });
  if (!isSnapUuid(created.media_id)) throw new SnapError("snapchat_upload_failed", 502);
  const add = uploadPath(created.add_path, profile, created.media_id);
  const finalize = uploadPath(created.finalize_path, profile, created.media_id);
  const chunkSize = 32 * 1024 * 1024;
  let part = 0;
  for (let offset = 0; offset < file.length; offset += chunkSize) {
    const encrypted = cipher.update(file.subarray(offset, offset + chunkSize));
    const data = new FormData();
    data.set("action", "ADD");
    data.set("part_number", String(++part));
    data.set("file", new Blob([new Uint8Array(encrypted)]), "inrcy.enc");
    // Aligned full chunks are already the maximum size. Padding can require one extra part.
    if (offset + chunkSize >= file.length) {
      const padding = cipher.final();
      if (encrypted.length + padding.length <= chunkSize) {
        data.set("file", new Blob([new Uint8Array(encrypted), new Uint8Array(padding)]), "inrcy.enc");
      } else {
        await request(add, data);
        data.set("part_number", String(++part));
        data.set("file", new Blob([new Uint8Array(padding)]), "inrcy.enc");
      }
    }
    await request(add, data);
  }
  const done = new FormData();
  done.set("action", "FINALIZE");
  await request(finalize, done);
  return created.media_id;
}

export function publicationReference(profileId: string, format: "story" | "spotlight", data: AnyRecord) {
  // Story POST returns only request_id. It is not a Story asset ID.
  const key = format === "spotlight" ? "spotlight" : "receipt";
  const id = key === "spotlight" ? data.spotlight_id : data.request_id;
  if (!isSnapUuid(profileId) || !isAsset(id)) throw new SnapError("snapchat_publication_unconfirmed", 502);
  return ["snapchat", profileId, key, id].join(":");
}

export function parseReference(profileId: string, externalId: string) {
  const [provider, owner, kind, id, ...extra] = externalId.split(":");
  if (provider !== "snapchat" || !isSnapUuid(owner) || owner !== profileId ||
      (kind !== "spotlight" && kind !== "receipt") || !isAsset(id) || extra.length)
    throw new SnapError("snapchat_invalid_reference");
  return { kind, id };
}

export function spotlightStatus(data: AnyRecord, profile: string, id: string): "published" | "failed" | "processing" {
  for (const item of Array.isArray(data.spotlights) ? data.spotlights : []) {
    const wrapper = asRecord(item);
    const spotlight = asRecord(wrapper.spotlight);
    if (wrapper.sub_request_status !== "SUCCESS" || spotlight.profile_id !== profile || spotlight.id !== id) continue;
    if (spotlight.status === "LIVE") return "published";
    if (spotlight.status === "REJECTED") return "failed";
  }
  // A submitted post may not be visible in the read API yet.
  return "processing";
}

export function spotlightStats(data: AnyRecord, id: string): PremiumSocialStats {
  const totals: PremiumSocialStats = {};
  const mapping = { SPOTLIGHT_VIEWS: "views", SPOTLIGHT_FAVORITES: "likes", SPOTLIGHT_SHARES: "shares" } as const;
  const items = (value: unknown) => Array.isArray(value) ? value.map(asRecord) : [];
  for (const asset of items(data.assets)) {
    if (asset.sub_request_status !== "SUCCESS" || asset.asset_type !== "SPOTLIGHT" || asset.asset_id !== id) continue;
    for (const series of items(asset.timeseries)) {
      for (const field of items(series.fields)) {
        const descriptor = asRecord(field.field);
        const name = asString(descriptor.field_name ?? descriptor.fieldName);
        if (!name || !Object.hasOwn(mapping, name)) continue;
        const key = mapping[name as keyof typeof mapping];
        for (const stat of items(field.stats)) {
          const value = asNumber(stat.value);
          if (value !== null && value >= 0) totals[key] = (totals[key] ?? 0) + value;
        }
      }
    }
  }
  return totals;
}
