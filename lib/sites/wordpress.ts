import "server-only";
import { createPublicHttpsJsonSession, requestPublicHttpsJson, SitesRemoteHttpError, validatePublicHttpsUrl, type SitesRemoteJsonResponse } from "@/lib/sites/remoteHttp";

export type WordPressCredentials = { siteUrl: string; username: string; applicationPassword: string; requireCompanion?:true };
export type WordPressApiStyle = "pretty" | "query";
export type WordPressConnectorOptions = { signal?: AbortSignal; page?: number; perPage?: number; onboarding?:boolean };
export type WordPressReadOptions = { signal?: AbortSignal; interactiveRead?: boolean; knownApiStyle?: WordPressApiStyle };
export type WordPressCapabilities = {
  readPages: boolean | null; readPosts: boolean | null; readMedia: boolean | null;
  editPages: boolean | null; editPosts: boolean | null; uploadMedia: boolean | null;
  publishPages: boolean | null; publishPosts: boolean | null; manageOptions: boolean | null;
};
export type WordPressContentSummary = { id: number; title: string; slug: string; status: string; url: string | null; modifiedAt: string | null };
export type WordPressMediaSummary = WordPressContentSummary & { mimeType: string; mediaType: string; sourceUrl: string | null; altText: string };
export type WordPressInventoryCollection<T> = {
  access: "available" | "forbidden" | "unavailable";
  items: T[];
  page: number; perPage: number; total: number | null; totalPages: number | null;
  nextPage: number | null; limited: boolean;
  errorCode?: WordPressConnectorErrorCode;
};
export type WordPressInventory = {
  pages: WordPressInventoryCollection<WordPressContentSummary>;
  posts: WordPressInventoryCollection<WordPressContentSummary>;
  media: WordPressInventoryCollection<WordPressMediaSummary>;
};
export type WordPressConnectionInspection = {
  provider: "wordpress";
  siteUrl: string; siteName: string; apiStyle: WordPressApiStyle;
  connectedAs: { id: number; name: string; roles: string[] };
  authentication: "application-password";
  checkedAt: string;
  capabilities: WordPressCapabilities;
  detectedIntegrations: ("elementor" | "yoast" | "rank-math")[];
  inventory: WordPressInventory;
};
export type WordPressConnectorErrorCode =
  | "WP_INVALID_SITE_URL" | "WP_INVALID_CREDENTIALS" | "WP_REST_UNAVAILABLE"
  | "WP_AUTH_FAILED" | "WP_APP_PASSWORD_UNVERIFIED" | "WP_PERMISSION_DENIED"
  | "WP_INVALID_RESPONSE" | "WP_NETWORK_UNAVAILABLE" | "WP_DNS_UNAVAILABLE"
  | "WP_TIMEOUT" | "WP_ABORTED" | "WP_UNSAFE_URL" | "WP_TLS_FAILED"
  | "WP_REDIRECT_REQUIRED" | "WP_RESPONSE_TOO_LARGE" | "WP_INVALID_PAGINATION";

export class WordPressConnectorError extends Error {
  constructor(readonly code: WordPressConnectorErrorCode) {
    super(code);
    this.name = "WordPressConnectorError";
  }
}

type Row = Record<string, unknown>;
type Session = { base: URL; authorization: string; secrets: string[]; signal: AbortSignal; interactiveRead?: boolean; readJson: ReturnType<typeof createPublicHttpsJsonSession>["requestJson"] };
const row = (value: unknown): Row => value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};
const PAGE_SIZE = 10;
const MAX_PAGE = 100;
const INSPECTION_TIMEOUT_MS = 30_000;

/** Use only the origin/path supplied by the owner; never adopt a URL announced
 * in a remote index, Link header or response body for authenticated requests. */
export function normalizeWordPressSiteUrl(input: unknown): string {
  if (typeof input !== "string") throw new WordPressConnectorError("WP_INVALID_SITE_URL");
  let url: URL;
  try { url = validatePublicHttpsUrl(input.trim()); }
  catch { throw new WordPressConnectorError("WP_INVALID_SITE_URL"); }
  if (url.search || /%0[0ad]/iu.test(url.pathname)) throw new WordPressConnectorError("WP_INVALID_SITE_URL");
  url.pathname = `${url.pathname.replace(/\/+$/u, "")}/`;
  return url.href;
}

function normalizedCredentials(input: WordPressCredentials) {
  const siteUrl = normalizeWordPressSiteUrl(input?.siteUrl);
  if (typeof input?.username !== "string" || typeof input?.applicationPassword !== "string") throw new WordPressConnectorError("WP_INVALID_CREDENTIALS");
  const username = input.username.trim();
  const password = input.applicationPassword.replace(/\s/gu, "");
  if (!username || username.length > 250 || /[:\p{C}]/u.test(username)
    || input.applicationPassword.length > 128 || !/^[a-zA-Z0-9]{24}$/u.test(password)) throw new WordPressConnectorError("WP_INVALID_CREDENTIALS");
  const encoded = Buffer.from(`${username}:${password}`, "utf8").toString("base64");
  const authorization = `Basic ${encoded}`;
  if ([password, input.applicationPassword].some(secret => secret && siteUrl.includes(secret))) throw new WordPressConnectorError("WP_INVALID_SITE_URL");
  return { siteUrl, username, authorization, secrets: [...new Set([input.applicationPassword, password, encoded, authorization])].filter(Boolean) };
}

function publicText(value: unknown, limit: number, session: Session): string {
  if (typeof value !== "string") return "";
  let text = value;
  for (const secret of session.secrets) text = text.replaceAll(secret, "[redacted]");
  return text.replace(/<[^>]*>/gu, "").replace(/[\p{C}]/gu, " ").trim().slice(0, limit);
}

function publicUrl(value: unknown, session: Session): string | null {
  if (typeof value !== "string" || value.length > 2048 || session.secrets.some(secret => value.includes(secret))
    || /[\\\u0000-\u0020\u007f]/u.test(value)) return null;
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

function apiUrl(session: Session, style: WordPressApiStyle, path: string, params: Record<string, string> = {}) {
  const url = style === "pretty" ? new URL(`wp-json/${path}`, session.base) : new URL(session.base);
  if (style === "query") url.searchParams.set("rest_route", `/${path}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url.href;
}

type TransportOperation = "discovery" | "identity" | "introspection" | "collection" | "document" | "other-read";
function transportOperation(path: string): TransportOperation {
  if (!path) return "discovery";
  if (path === "wp/v2/users/me") return "identity";
  if (path === "wp/v2/users/me/application-passwords/introspect") return "introspection";
  if (/^wp\/v2\/(?:pages|posts|media)$/u.test(path)) return "collection";
  if (/^wp\/v2\/(?:pages|posts|media)\/[1-9]\d*$/u.test(path)) return "document";
  return "other-read";
}
function connectorError(error: unknown, operation?: TransportOperation): WordPressConnectorError {
  if (error instanceof WordPressConnectorError) return error;
  if (error instanceof SitesRemoteHttpError) {
    const remoteCode = error.code;
    const codes: Record<SitesRemoteHttpError["code"], WordPressConnectorErrorCode> = {
      REMOTE_URL_INVALID: "WP_INVALID_SITE_URL", REMOTE_HOST_BLOCKED: "WP_UNSAFE_URL",
      REMOTE_DNS_UNAVAILABLE: "WP_DNS_UNAVAILABLE", REMOTE_TIMEOUT: "WP_TIMEOUT", REMOTE_ABORTED: "WP_ABORTED",
      REMOTE_NETWORK_UNAVAILABLE: "WP_NETWORK_UNAVAILABLE", REMOTE_TLS_FAILED: "WP_TLS_FAILED",
      REMOTE_REDIRECT_REFUSED: "WP_REDIRECT_REQUIRED", REMOTE_RESPONSE_TOO_LARGE: "WP_RESPONSE_TOO_LARGE",
      REMOTE_RESPONSE_INVALID: "WP_INVALID_RESPONSE",
    };
    if (operation && typeof remoteCode === "string" && Object.hasOwn(codes, remoteCode)) {
      try {
        const diagnostic = error.diagnostic;
        const observedPhase = diagnostic?.phase;
        const phase = typeof observedPhase === "string" && ["dns", "queue", "connect", "tls", "headers", "body"].includes(observedPhase) ? observedPhase : "unknown";
        const duration = diagnostic?.durationMs;
        // Only closed operation/phase/code values and a bounded number. Never
        // log the path, target, request, provider Error or credentials.
        console.warn(JSON.stringify({ event: "wordpress_transport_failure", operation, phase,
          duration_ms: typeof duration === "number" && Number.isFinite(duration) ? Math.min(60_000, Math.max(0, Math.round(duration))) : null,
          code: remoteCode }));
      } catch { /* Diagnostics cannot replace the original connector failure. */ }
    }
    return new WordPressConnectorError(codes[remoteCode]);
  }
  return new WordPressConnectorError("WP_NETWORK_UNAVAILABLE");
}

async function get(session: Session, style: WordPressApiStyle, path: string, params?: Record<string, string>): Promise<SitesRemoteJsonResponse> {
  try {
    return await session.readJson(apiUrl(session, style, path, params), {
      signal: session.signal, authorization: session.authorization,
      // Slow WordPress installations may take over 8s to return identity headers.
      // The caller's abort signal still bounds the whole foreground read.
      timeoutMs: session.interactiveRead ? 15_000 : 8_000,
    });
  } catch (error) { throw connectorError(error, transportOperation(path)); }
}

function httpFailure(status: number): WordPressConnectorError {
  return new WordPressConnectorError(status === 401 ? "WP_AUTH_FAILED" : status === 403 ? "WP_PERMISSION_DENIED"
    : status === 404 ? "WP_REST_UNAVAILABLE" : status >= 429 ? "WP_NETWORK_UNAVAILABLE" : "WP_INVALID_RESPONSE");
}

async function discover(session: Session): Promise<{ style: WordPressApiStyle; index: Row }> {
  for (const style of ["pretty", "query"] as const) {
    try {
      const response = await get(session, style, "", { _fields: "name,namespaces" });
      if (response.status < 200 || response.status >= 300) {
        if (style === "pretty" && response.status === 404) continue;
        throw httpFailure(response.status);
      }
      const index = row(response.data);
      if (!Array.isArray(index.namespaces) || !index.namespaces.includes("wp/v2")) {
        if (style === "pretty") continue;
        throw new WordPressConnectorError("WP_REST_UNAVAILABLE");
      }
      return { style, index };
    } catch (error) {
      const safe = connectorError(error);
      if (style === "pretty" && ["WP_INVALID_RESPONSE", "WP_REST_UNAVAILABLE"].includes(safe.code)) continue;
      throw safe;
    }
  }
  throw new WordPressConnectorError("WP_REST_UNAVAILABLE");
}

function contentSummary(input: unknown, session: Session): WordPressContentSummary {
  const value = row(input);
  if (!Number.isSafeInteger(value.id) || Number(value.id) <= 0) throw new WordPressConnectorError("WP_INVALID_RESPONSE");
  const rawDate = typeof value.modified_gmt === "string" ? value.modified_gmt : "";
  const timestamp = rawDate ? Date.parse(/(?:Z|[+-]\d\d:\d\d)$/u.test(rawDate) ? rawDate : `${rawDate}Z`) : NaN;
  return {
    id: Number(value.id), title: publicText(row(value.title).rendered, 300, session),
    slug: publicText(value.slug, 200, session), status: publicText(value.status, 32, session),
    url: publicUrl(value.link, session), modifiedAt: Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null,
  };
}

function mediaSummary(input: unknown, session: Session): WordPressMediaSummary {
  const value = row(input);
  return { ...contentSummary(value, session), mimeType: publicText(value.mime_type, 100, session),
    mediaType: publicText(value.media_type, 30, session), sourceUrl: publicUrl(value.source_url, session), altText: publicText(value.alt_text, 500, session) };
}

function emptyCollection<T>(page: number, perPage: number, error?: WordPressConnectorError): WordPressInventoryCollection<T> {
  return { access: error?.code === "WP_PERMISSION_DENIED" ? "forbidden" : "unavailable", items: [], page, perPage,
    total: null, totalPages: null, nextPage: null, limited: false, ...(error ? { errorCode: error.code } : {}) };
}

async function readCollection<T>(session: Session, style: WordPressApiStyle, kind: "pages" | "posts" | "media", page: number, perPage: number, parse: (value: unknown, session: Session) => T): Promise<WordPressInventoryCollection<T>> {
  try {
    const fields = "id,title.rendered,slug,status,link,modified_gmt" + (kind === "media" ? ",mime_type,media_type,source_url,alt_text" : "");
    const response = await get(session, style, `wp/v2/${kind}`, { context: "edit", page: String(page), per_page: String(perPage),
      _fields: fields, ...(kind === "media" ? {} : { status: "publish,draft,pending,private,future" }) });
    if (response.status < 200 || response.status >= 300) throw httpFailure(response.status);
    if (!Array.isArray(response.data)) throw new WordPressConnectorError("WP_INVALID_RESPONSE");
    const values = response.data;
    const rawTotal = response.headers.has("x-wp-total") ? Number(response.headers.get("x-wp-total")) : null;
    const rawTotalPages = response.headers.has("x-wp-totalpages") ? Number(response.headers.get("x-wp-totalpages")) : null;
    const total = rawTotal !== null && Number.isSafeInteger(rawTotal) && rawTotal >= 0
      && (values.length === 0 || rawTotal >= (page - 1) * perPage + values.length) ? rawTotal : null;
    const totalPages = rawTotalPages !== null && Number.isSafeInteger(rawTotalPages) && rawTotalPages >= 0
      && (values.length === 0 || rawTotalPages >= page) ? rawTotalPages : null;
    const hasMore = totalPages !== null ? page < totalPages : values.length >= perPage;
    return { access: "available", items: values.slice(0, perPage).map(value => parse(value, session)), page, perPage, total, totalPages,
      nextPage: hasMore && page < MAX_PAGE ? page + 1 : null, limited: hasMore || values.length > perPage };
  } catch (error) {
    const safe = connectorError(error);
    if (session.signal.aborted || ["WP_AUTH_FAILED", "WP_ABORTED", "WP_TIMEOUT", "WP_UNSAFE_URL", "WP_REDIRECT_REQUIRED", "WP_TLS_FAILED"].includes(safe.code)) throw safe;
    return emptyCollection(page, perPage, safe);
  }
}

/** Authenticate the exact owner-supplied site, prove Application Password use,
 * then read one bounded page per collection. No create/update/publish/delete
 * request is implemented by this connector. Caller owns auth and persistence. */
async function authenticate(session: Session, style: WordPressApiStyle): Promise<Row> {
  // Both independent reads must pass before exposing any capability or content.
  // The reusable transport has one socket, so Promise.all alone queues the
  // second GET. For foreground reads only, use the same DNS-pinned, single-use
  // transport as connection inspection, with the same origin and deadline.
  const proof = session.interactiveRead ? { ...session, readJson: requestPublicHttpsJson } : session;
  const [identityResponse, introspection] = await Promise.all([
    get(session, style, "wp/v2/users/me", { context: "edit", _fields: "id,name,roles,capabilities,inrcy_site_companion" }),
    get(proof, style, "wp/v2/users/me/application-passwords/introspect", { _fields: "uuid" }),
  ]);
  if (identityResponse.status < 200 || identityResponse.status >= 300) throw httpFailure(identityResponse.status);
  const identity = row(identityResponse.data);
  if (!Number.isSafeInteger(identity.id) || Number(identity.id) <= 0) throw new WordPressConnectorError("WP_INVALID_RESPONSE");
  if (introspection.status === 401) throw new WordPressConnectorError("WP_AUTH_FAILED");
  if (introspection.status < 200 || introspection.status >= 300
    || typeof row(introspection.data).uuid !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(String(row(introspection.data).uuid))) {
    throw new WordPressConnectorError("WP_APP_PASSWORD_UNVERIFIED");
  }
  return identity;
}

// Only the two relative REST layouts recorded by connection inspection are
// usable here. Neither a URL nor an authentication result comes from the UI.
async function authenticateSession(session: Session, knownApiStyle?: WordPressApiStyle) {
  if (session.interactiveRead && (knownApiStyle === "pretty" || knownApiStyle === "query")) {
    try {
      return { style:knownApiStyle, identity:await authenticate(session,knownApiStyle) };
    } catch (error) {
      // Changing permalink settings may remove the old route or return HTML.
      // A refused credential, missing proof or network error is always final.
      if (!(error instanceof WordPressConnectorError) ||
        (error.code !== "WP_REST_UNAVAILABLE" && error.code !== "WP_INVALID_RESPONSE")) throw error;
      session.signal.throwIfAborted();
      const { style } = await discover(session);
      if (style === knownApiStyle) throw error;
      return { style, identity:await authenticate(session,style) };
    }
  }
  const { style } = await discover(session);
  return { style, identity:await authenticate(session,style) };
}

// This private field comes from the authenticated user's REST response.
// Neither the saved connection snapshot nor a browser flag proves activation.
export function supportsWordPressCompanion(version:unknown):boolean {
  return typeof version==="string" && /^1\.(?:[2-9]|[1-9]\d)\.\d{1,3}$/u.test(version);
}
function editorReady(identity:Row) {
  return row(identity.capabilities).edit_pages===true && supportsWordPressCompanion(identity.inrcy_site_companion);
}

/** Server-only callback scope. Authorization and passwords are never exposed. */
export type WordPressRestSession = {
  companionReady?:boolean;
  companionWidgetUpdate?:boolean;
  siteUrl: string;
  apiStyle: WordPressApiStyle;
  capabilities: { editPages: boolean | null; editPosts: boolean | null; publishPages: boolean | null; publishPosts: boolean | null; deletePages: boolean | null; deletePosts: boolean | null; unfilteredHtml: boolean | null };
  get(path: string, params?: Record<string, string>): Promise<SitesRemoteJsonResponse>;
  post(path: string, json: Record<string, unknown>, params?: Record<string, string>): Promise<SitesRemoteJsonResponse>;
  /** Native reversible trash only. No caller-supplied force option. */
  trash(path: string): Promise<SitesRemoteJsonResponse>;
  redact(value: string): string;
  containsSecret(value: string): boolean;
};

/** Re-authenticate the actual application password for every content operation.
 * One total deadline includes identity, reads, write and verification. No retry. */
export async function withWordPressRestSession<T>(credentials: WordPressCredentials, options: WordPressReadOptions, operation: (session: WordPressRestSession) => Promise<T>): Promise<T> {
  const normalized = normalizedCredentials(credentials);
  const transport = createPublicHttpsJsonSession();
  const deadline = new AbortController();
  let expired = false;
  const timer = setTimeout(() => { expired = true; deadline.abort(); }, 45_000);
  const signal = options.signal ? AbortSignal.any([deadline.signal, options.signal]) : deadline.signal;
  const internal: Session = { base: new URL(normalized.siteUrl), authorization: normalized.authorization, secrets: normalized.secrets,
    signal, interactiveRead: options.interactiveRead === true, readJson: transport.requestJson };
  try {
    signal.throwIfAborted();
    const { style, identity } = await authenticateSession(internal, options.knownApiStyle);
    const companionReady=editorReady(identity);
    if(credentials.requireCompanion && !companionReady)throw new WordPressConnectorError("WP_PERMISSION_DENIED");
    const source = identity.capabilities && typeof identity.capabilities === "object" && !Array.isArray(identity.capabilities) ? row(identity.capabilities) : null;
    const capability = (key: string): boolean | null => source === null ? null : typeof source[key] === "boolean" ? source[key] as boolean : Object.hasOwn(source, key) ? null : false;
    const validatePath = (path: string) => {
      if (!/^[a-z0-9_/-]+$/iu.test(path) || path.startsWith("/") || path.split("/").some(part => !part || part === "." || part === "..")) throw new WordPressConnectorError("WP_INVALID_RESPONSE");
    };
    const session: WordPressRestSession = {
      siteUrl: normalized.siteUrl, apiStyle: style, companionReady,
      companionWidgetUpdate: companionReady && String(identity.inrcy_site_companion).startsWith("1.2."),
      capabilities: { editPages: capability("edit_pages"), editPosts: capability("edit_posts"), publishPages: capability("publish_pages"), publishPosts: capability("publish_posts"), deletePages: capability("delete_pages"), deletePosts: capability("delete_posts"), unfilteredHtml: capability("unfiltered_html") },
      get: (path, params) => { validatePath(path); return get(internal, style, path, params); },
      post: async (path, json, params) => {
        validatePath(path);
        try { return await requestPublicHttpsJson(apiUrl(internal, style, path, params), { method: "POST", json, signal, authorization: internal.authorization, timeoutMs: 8_000 }); }
        catch (error) { throw connectorError(error); }
      },
      trash: async path => {
        if (!/^wp\/v2\/(?:pages|posts)\/[1-9]\d{0,14}$/u.test(path)) throw new WordPressConnectorError("WP_INVALID_RESPONSE");
        try { return await requestPublicHttpsJson(apiUrl(internal, style, path, { force: "false" }), { method: "DELETE", signal, authorization: internal.authorization, timeoutMs: 8_000 }); }
        catch (error) { throw connectorError(error); }
      },
      redact: value => { let safe = value; for (const secret of internal.secrets) safe = safe.replaceAll(secret, "[redacted]"); return safe; },
      containsSecret: value => internal.secrets.some(secret => value.includes(secret)),
    };
    return await operation(session);
  } catch (error) {
    // Companion modules use fixed content error codes; preserve those without
    // retaining any provider Error/cause or request information.
    if (error instanceof Error && error.name === "WordPressContentError") throw error;
    if (expired) throw new WordPressConnectorError("WP_TIMEOUT");
    if (signal.aborted) throw new WordPressConnectorError("WP_ABORTED");
    throw connectorError(error);
  } finally { clearTimeout(timer); deadline.abort(); transport.close(); }
}

/** Local history and saved proposals don't otherwise open a live content session. */
export async function verifyWordPressCompanion(credentials: WordPressCredentials, signal: AbortSignal) {
  await withWordPressRestSession({ ...credentials, requireCompanion: true }, { signal }, async () => undefined);
}

export async function inspectWordPressConnection(credentials: WordPressCredentials, options: WordPressConnectorOptions = {}): Promise<WordPressConnectionInspection> {
  const normalized = normalizedCredentials(credentials);
  const page = options.page ?? 1;
  const perPage = options.perPage ?? PAGE_SIZE;
  if (!Number.isInteger(page) || page < 1 || page > MAX_PAGE || !Number.isInteger(perPage) || perPage < 1 || perPage > PAGE_SIZE) throw new WordPressConnectorError("WP_INVALID_PAGINATION");
  const deadline = new AbortController();
  let expired = false;
  const timer = setTimeout(() => { expired = true; deadline.abort(); }, INSPECTION_TIMEOUT_MS);
  const signal = options.signal ? AbortSignal.any([deadline.signal, options.signal]) : deadline.signal;
  const session: Session = { base: new URL(normalized.siteUrl), authorization: normalized.authorization, secrets: normalized.secrets, signal, readJson: requestPublicHttpsJson };
  try {
    signal.throwIfAborted();
    const { style, index } = await discover(session);
    const identity = await authenticate(session, style);
    const deferInventory = options.onboarding && !editorReady(identity);
    const [pages, posts, media] = deferInventory ? [
      emptyCollection<WordPressContentSummary>(page,perPage),
      emptyCollection<WordPressContentSummary>(page,perPage),
      emptyCollection<WordPressMediaSummary>(page,perPage),
    ] as const : await Promise.all([
      readCollection(session, style, "pages", page, perPage, contentSummary),
      readCollection(session, style, "posts", page, perPage, contentSummary),
      readCollection(session, style, "media", page, perPage, mediaSummary),
    ]);
    signal.throwIfAborted();
    const capabilitySource = identity.capabilities && typeof identity.capabilities === "object" && !Array.isArray(identity.capabilities) ? row(identity.capabilities) : null;
    const capability = (key: string) => capabilitySource === null ? null : typeof capabilitySource[key] === "boolean" ? capabilitySource[key] as boolean : Object.hasOwn(capabilitySource, key) ? null : false;
    const access = (collection: WordPressInventoryCollection<unknown>) => collection.access === "available" ? true : collection.access === "forbidden" ? false : null;
    const namespaces = (index.namespaces as unknown[]).filter((value): value is string => typeof value === "string");
    const detectedIntegrations: WordPressConnectionInspection["detectedIntegrations"] = [];
    if (namespaces.some(value => value.startsWith("elementor/"))) detectedIntegrations.push("elementor");
    if (namespaces.some(value => value.startsWith("yoast/"))) detectedIntegrations.push("yoast");
    if (namespaces.some(value => /^(?:rankmath|rank-math)\//u.test(value))) detectedIntegrations.push("rank-math");
    return {
      provider: "wordpress", siteUrl: normalized.siteUrl, siteName: publicText(index.name, 200, session) || session.base.hostname,
      apiStyle: style, connectedAs: { id: Number(identity.id), name: publicText(identity.name, 120, session) || publicText(normalized.username, 120, session),
        roles: Array.isArray(identity.roles) ? identity.roles.filter((value): value is string => typeof value === "string" && /^[a-z0-9_-]{1,64}$/u.test(value) && !session.secrets.some(secret => value.toLowerCase().includes(secret.toLowerCase()))).slice(0, 10) : [] },
      authentication: "application-password", checkedAt: new Date().toISOString(),
      capabilities: { readPages: access(pages), readPosts: access(posts), readMedia: access(media),
        editPages: capability("edit_pages"), editPosts: capability("edit_posts"), uploadMedia: capability("upload_files"),
        publishPages: capability("publish_pages"), publishPosts: capability("publish_posts"), manageOptions: capability("manage_options") },
      detectedIntegrations, inventory: { pages, posts, media },
    };
  } catch (error) {
    if (expired) throw new WordPressConnectorError("WP_TIMEOUT");
    if (signal.aborted) throw new WordPressConnectorError("WP_ABORTED");
    throw connectorError(error);
  } finally { clearTimeout(timer); deadline.abort(); }
}

export async function readWordPressInventory(credentials: WordPressCredentials, options: WordPressConnectorOptions = {}): Promise<WordPressInventory> {
  return (await inspectWordPressConnection(credentials, options)).inventory;
}
