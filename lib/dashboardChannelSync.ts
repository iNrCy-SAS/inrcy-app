export const DASHBOARD_OAUTH_CHANNELS = [
  "gmb",
  "facebook",
  "instagram",
  "threads",
  "bluesky",
  "dailymotion",
  "snapchat",
  "linkedin",
  "tiktok",
  "youtube_shorts",
  "pinterest",
  "x",
] as const;

export const DASHBOARD_BOOT_CHANNELS = [
  ...DASHBOARD_OAUTH_CHANNELS,
  "inr_search",
] as const;

export type DashboardOAuthChannel = (typeof DASHBOARD_OAUTH_CHANNELS)[number];
export type CanonicalConnectionStatus = "connected" | "disconnected" | "needs_update";
export type CanonicalBubbleStatus = "connected" | "available" | "reconnect";

export type CanonicalChannelConnection = {
  connected: boolean;
  connectionStatus?: CanonicalConnectionStatus | null;
  requiresUpdate?: boolean;
  expired?: boolean;
};

export type OfficialDashboardChannelState = Record<string, unknown>;

export type DashboardStaticSitePresence = { accountId: string; url: string };
/** Display only. It never becomes a manual URL, OAuth binding or saved setting. */
export function readDashboardStaticSitePresence(value: unknown, accountId: string | null | undefined): DashboardStaticSitePresence | null {
  if (!accountId || !value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (row.accountId !== accountId || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(accountId) || typeof row.url !== "string") return null;
  try { const url = new URL(row.url);
    if (url.protocol !== "https:" || url.username || url.password || url.port || url.search || url.hash || url.pathname !== "/" || url.href !== row.url) return null;
    return { accountId, url: row.url };
  } catch { return null; }
}


/** A separate display projection, deliberately absent from the editable/cache state. */
export function projectDashboardStaticSitePresence(payload: unknown, accountId: string | null | undefined): DashboardStaticSitePresence | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const site = (payload as Record<string, unknown>).site_web;
  if (!site || typeof site !== "object" || Array.isArray(site)) return null;
  const row = site as Record<string, unknown>;
  return row.connected === true && row.urlSource === "ovh_static" ? readDashboardStaticSitePresence(row, accountId) : null;
}

type LinkedinPublicUrlInput = {
  connected: boolean;
  organizationId?: string | null;
  organizationUrl?: string | null;
  profileUrl?: string | null;
  legacyUrl?: string | null;
};

/**
 * Resolves only the public destination used by dashboard links. The canonical
 * connection booleans remain untouched: an organization URL wins solely when
 * that organization is both selected and backed by a live LinkedIn channel.
 */
export function resolveLinkedinPublicUrl({
  connected,
  organizationId,
  organizationUrl,
  profileUrl,
  legacyUrl,
}: LinkedinPublicUrlInput) {
  const cleanOrganizationId = String(organizationId || "").trim();
  const cleanOrganizationUrl = String(organizationUrl || "").trim();
  const cleanProfileUrl = String(profileUrl || "").trim();
  const cleanLegacyUrl = String(legacyUrl || "").trim();

  if (connected && cleanOrganizationId && cleanOrganizationUrl) {
    return cleanOrganizationUrl;
  }

  return cleanProfileUrl || cleanLegacyUrl;
}

function asDashboardStateRecord(value: unknown): OfficialDashboardChannelState | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as OfficialDashboardChannelState
    : null;
}

/**
 * Restores one account-scoped dashboard snapshot without allowing an older
 * browser cache to overwrite the server-confirmed connection state.
 */
export function mergeDashboardHydrationState(
  cachedState: unknown,
  officialState: unknown,
): OfficialDashboardChannelState | null {
  const cached = asDashboardStateRecord(cachedState);
  const official = asDashboardStateRecord(officialState);
  if (!cached && !official) return null;
  return { ...(cached ?? {}), ...(official ?? {}) };
}

const OFFICIAL_DASHBOARD_BOOLEAN_FIELDS = [
  "gmbConnected",
  "facebookPageConnected",
  "instagramConnected",
  "linkedinConnected",
  "tiktokConnected",
  "tiktokRequiresUpdate",
  "youtubeShortsConnected",
  "youtubeShortsRequiresUpdate",
  "pinterestConnected",
  "pinterestRequiresUpdate",
  "xConnected",
  "xRequiresUpdate",
  "inrSearchConnected",
  "inrSearchDirectoryEnabled",
  "mailAccountsRequireUpdate",
] as const;

const OFFICIAL_DASHBOARD_STATUS_FIELDS = [
  "gmbConnectionStatus",
  "facebookConnectionStatus",
  "instagramConnectionStatus",
  "linkedinConnectionStatus",
  "xConnectionStatus",
] as const;

/**
 * A dashboard cache is allowed to preserve the visual state only when it
 * contains a complete projection for every official channel. This prevents a
 * partial/old cache from inventing false disconnections during boot.
 */
export function hasCompleteOfficialDashboardChannelState(value: unknown): value is OfficialDashboardChannelState {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const state = value as Record<string, unknown>;
  if (!OFFICIAL_DASHBOARD_BOOLEAN_FIELDS.every((field) => typeof state[field] === "boolean")) return false;
  if (!OFFICIAL_DASHBOARD_STATUS_FIELDS.every((field) => (
    state[field] === "connected" || state[field] === "disconnected" || state[field] === "needs_update"
  ))) return false;

  const mailCount = Number(state.mailAccountsConnectedCount);
  return Number.isFinite(mailCount) && mailCount >= 0 && mailCount <= 4;
}

function canonicalStatus(node: Record<string, any>): CanonicalConnectionStatus {
  const value = node?.connection_status;
  if (value === "connected" || value === "disconnected" || value === "needs_update") return value;
  return node?.connected ? "connected" : "disconnected";
}

function sanitizeConnectedMailCount(value: unknown) {
  const count = Number(value);
  return Number.isFinite(count) ? Math.max(0, Math.min(4, Math.round(count))) : 0;
}

/**
 * Validates and normalizes the one server payload used by Dashboard bubbles.
 * A partial/malformed response is rejected instead of turning missing channels
 * into false disconnections.
 */
export function buildOfficialDashboardChannelState(payload: unknown, xChannelAccess = true, snapchatAccess = false): OfficialDashboardChannelState | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const states = payload as Record<string, any>;
  const hasEveryBootChannel = DASHBOARD_BOOT_CHANNELS.every((channel) => (
    (channel === "threads" || channel === "bluesky" || channel === "snapchat" || channel === "dailymotion" || states[channel] && typeof states[channel] === "object") && !Array.isArray(states[channel])
  ));
  if (!hasEveryBootChannel || !states.mails || typeof states.mails !== "object") return null;

  const gmb = states.gmb;
  const facebook = states.facebook;
  const instagram = states.instagram;
  const threads = states.threads || {};
  const bluesky = states.bluesky || {};
  const dailymotion = states.dailymotion || {};
  const snapchat = snapchatAccess && states.snapchat?.premiumSocialAccess ? states.snapchat : {};
  const linkedin = states.linkedin;
  const tiktok = states.tiktok;
  const youtube = states.youtube_shorts;
  const pinterest = states.pinterest;
  const x = xChannelAccess ? states.x : {};
  const inrSearch = states.inr_search;
  const tiktokRequiresUpdate = Boolean(tiktok.requiresUpdate || canonicalStatus(tiktok) === "needs_update");
  const youtubeRequiresUpdate = Boolean(youtube.requiresUpdate || canonicalStatus(youtube) === "needs_update");
  const pinterestRequiresUpdate = Boolean(pinterest.requiresUpdate || canonicalStatus(pinterest) === "needs_update");
  const xRequiresUpdate = Boolean(x.requiresUpdate || canonicalStatus(x) === "needs_update");
  const linkedinOrganizationId = String(linkedin.organization_id || "");

  return {
    gmbConnected: Boolean(gmb.connected),
    gmbAccountConnected: Boolean(gmb.accountConnected),
    gmbConfigured: Boolean(gmb.configured),
    gmbConnectionStatus: canonicalStatus(gmb),
    gmbVerificationStatus: ["verified", "pending", "required", "restricted"].includes(String(gmb.verification_status)) ? gmb.verification_status : "unknown",
    gmbAccountEmail: String(gmb.email || ""),
    gmbLocationName: String(gmb.resource_id || ""),
    gmbLocationLabel: String(gmb.resource_label || ""),
    gmbUrl: String(gmb.url || ""),
    facebookAccountConnected: Boolean(facebook.accountConnected),
    facebookPageConnected: Boolean(facebook.pageConnected),
    facebookConnectionStatus: canonicalStatus(facebook),
    facebookAccountEmail: String(facebook.user_email || ""),
    fbSelectedPageId: String(facebook.resource_id || ""),
    fbSelectedPageName: String(facebook.resource_label || ""),
    facebookUrl: String(facebook.page_url || ""),
    instagramAccountConnected: Boolean(instagram.accountConnected),
    instagramConnected: Boolean(instagram.connected),
    instagramConnectionStatus: canonicalStatus(instagram),
    instagramUsername: String(instagram.username || ""),
    instagramUrl: String(instagram.profile_url || ""),
    instagramAuthMode: instagram.authMode === "instagram_login" ? "instagram_login" : "facebook_login",
    threadsAccountConnected: Boolean(threads.pilotEnabled && threads.accountConnected),
    threadsConnected: Boolean(threads.pilotEnabled && threads.connected && !threads.requiresUpdate),
    threadsRequiresUpdate: Boolean(threads.pilotEnabled && threads.requiresUpdate),
    threadsConnectionStatus: canonicalStatus(threads),
    threadsUsername: String(threads.pilotEnabled ? threads.username || "" : ""),
    threadsUrl: String(threads.pilotEnabled ? threads.profile_url || "" : ""),
    blueskyAccountConnected: Boolean(bluesky.premiumSocialAccess && bluesky.accountConnected),
    dailymotionAccountConnected: Boolean(dailymotion.premiumSocialAccess && dailymotion.accountConnected),
    blueskyConnected: Boolean(bluesky.premiumSocialAccess && bluesky.connected && !bluesky.requiresUpdate),
    dailymotionConnected: Boolean(dailymotion.premiumSocialAccess && dailymotion.connected && !dailymotion.requiresUpdate),
    blueskyRequiresUpdate: Boolean(bluesky.premiumSocialAccess && bluesky.requiresUpdate),
    dailymotionRequiresUpdate: Boolean(dailymotion.premiumSocialAccess && dailymotion.requiresUpdate),
    blueskyConnectionStatus: canonicalStatus(bluesky),
    dailymotionConnectionStatus: canonicalStatus(dailymotion),
    blueskyUsername: String(bluesky.premiumSocialAccess ? bluesky.username || "" : ""),
    dailymotionUsername: String(dailymotion.premiumSocialAccess ? dailymotion.username || "" : ""),
    blueskyUrl: String(bluesky.premiumSocialAccess ? bluesky.profile_url || "" : ""),
    dailymotionUrl: String(dailymotion.premiumSocialAccess ? dailymotion.profile_url || "" : ""),
    snapchatAccountConnected: Boolean(snapchat.premiumSocialAccess && snapchat.accountConnected),
    snapchatConnected: Boolean(snapchat.premiumSocialAccess && snapchat.connected && !snapchat.requiresUpdate),
    snapchatRequiresUpdate: Boolean(snapchat.premiumSocialAccess && snapchat.requiresUpdate),
    snapchatConnectionStatus: canonicalStatus(snapchat),
    snapchatUsername: String(snapchat.premiumSocialAccess ? snapchat.username || "" : ""),
    snapchatUrl: String(snapchat.premiumSocialAccess ? snapchat.profile_url || "" : ""),
    linkedinAccountConnected: Boolean(linkedin.accountConnected),
    linkedinConnected: Boolean(linkedin.connected),
    linkedinConnectionStatus: canonicalStatus(linkedin),
    linkedinDisplayName: String(linkedin.display_name || ""),
    linkedinSelectedOrganizationId: linkedinOrganizationId,
    linkedinSelectedOrganizationName: String(linkedin.organization_name || ""),
    linkedinProfileUrl: String(linkedin.profile_url || ""),
    linkedinOrganizationUrl: String(linkedin.organization_url || ""),
    linkedinUrl: String(
      linkedinOrganizationId
        ? linkedin.organization_url || linkedin.profile_url || ""
        : linkedin.profile_url || "",
    ),
    tiktokConnected: Boolean(tiktok.connected && !tiktokRequiresUpdate),
    tiktokRequiresUpdate,
    tiktokUsername: String(tiktok.username || ""),
    tiktokProfileUrl: String(tiktok.profile_url || ""),
    youtubeShortsConnected: Boolean(youtube.connected && !youtubeRequiresUpdate),
    youtubeShortsRequiresUpdate: youtubeRequiresUpdate,
    youtubeShortsUrl: String(youtube.channel_url || ""),
    pinterestConnected: Boolean(pinterest.connected && !pinterestRequiresUpdate),
    pinterestRequiresUpdate,
    pinterestUrl: String(pinterest.profile_url || ""),
    xConnected: Boolean(x.connected && !xRequiresUpdate),
    xRequiresUpdate,
    xConnectionStatus: canonicalStatus(x),
    xUsername: String(x.username || ""),
    xDisplayName: String(x.display_name || ""),
    xProfileUrl: String(x.profile_url || ""),
    inrSearchConnected: Boolean(inrSearch.connected),
    inrSearchUrl: String(inrSearch.profile_url || ""),
    inrSearchDirectoryEnabled: Boolean(inrSearch.directory_enabled),
    ...(states.native_channels ? { nativeChannels: states.native_channels, inrBadgeProfileReady: Boolean(states.native_channels.inrbadge?.published) } : {}),
    mailAccountsConnectedCount: sanitizeConnectedMailCount(states.mails.connectedCount),
    mailAccountsRequireUpdate: Boolean(states.mails.requiresUpdate),
  };
}

/**
 * One projection shared by dashboard semantics, iNrStats semantics and
 * Booster availability. Metric snapshots are deliberately not an input.
 */
export function projectCanonicalChannelConnection(connection: CanonicalChannelConnection) {
  const requiresUpdate = Boolean(
    connection.requiresUpdate ||
      connection.expired ||
      connection.connectionStatus === "needs_update",
  );
  const connected = Boolean(connection.connected && !requiresUpdate);
  const connectionStatus: CanonicalConnectionStatus = requiresUpdate
    ? "needs_update"
    : connected
      ? "connected"
      : "disconnected";

  return {
    bubbleStatus: (requiresUpdate ? "reconnect" : connected ? "connected" : "available") as CanonicalBubbleStatus,
    boosterConnected: connected,
    statsConnected: connected,
    connectionStatus,
  };
}

/**
 * Last-started request wins. A response captured before a connection change,
 * disconnection or active-account switch cannot overwrite the newer state.
 */
export function createLatestChannelResponseGate<Key extends string>() {
  const generations = new Map<Key, number>();
  let scopeGeneration = 0;

  return {
    begin(key: Key) {
      const generation = (generations.get(key) ?? 0) + 1;
      generations.set(key, generation);
      return { generation, scopeGeneration } as const;
    },
    capture(key: Key) {
      return { generation: generations.get(key) ?? 0, scopeGeneration } as const;
    },
    isCurrent(key: Key, token: { generation: number; scopeGeneration: number }) {
      return token.scopeGeneration === scopeGeneration && token.generation === (generations.get(key) ?? 0);
    },
    changeScope() {
      scopeGeneration += 1;
      generations.clear();
    },
  };
}
