export const OAUTH_PUBLICATION_CHANNELS = [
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

export type OAuthPublicationChannel =
  (typeof OAUTH_PUBLICATION_CHANNELS)[number];

const OAUTH_CHANNEL_SET = new Set<string>(OAUTH_PUBLICATION_CHANNELS);

const CHANNEL_ALIASES: Record<OAuthPublicationChannel, string[]> = {
  gmb: ["google business", "business profile", "mybusiness", "gmb"],
  facebook: ["facebook", "meta graph", "page access"],
  instagram: ["instagram", "ig user", "ig_user"],
  threads: ["threads", "graph.threads.com", "graph.threads.net"],
  dailymotion: ["dailymotion", "dailymotion.com"],
  bluesky: ["bluesky", "bsky.app", "bsky.social"],
  snapchat: ["snapchat", "snapchat.com"],
  linkedin: ["linkedin", "restli", "urn li"],
  tiktok: ["tiktok"],
  youtube_shorts: ["youtube", "youtube shorts"],
  pinterest: ["pinterest"],
  x: ["x", "twitter", "api.x.com", "api.twitter.com"],
};

const STRONG_APPLICATION_SESSION_RE =
  /(?:\bauth[_\s-]*session[_\s-]*missing\b|\bmissing[_\s-]*auth[_\s-]*session\b|\bjwt\s+(?:has\s+)?expired\b|\binvalid\s+jwt\b|\bsupabase\b.{0,80}\b(?:auth|session)\b|\b(?:browser|application|inrcy)\s+session\b.{0,80}\b(?:missing|expired|invalid)\b)/i;
const GENERIC_APPLICATION_SESSION_RE =
  /^(?:non\s+authentifiee?|not\s+authenticated|authentication\s+required|unauthenticated)[.!\s]*$/i;
const APPLICATION_SESSION_USER_MESSAGE_RE =
  /(?:\bvotre\s+session\s+a\s+expire\b|\byour\s+session\s+(?:has\s+)?expired\b)/i;

const PROVIDER_TOKEN_FAILURE_RE =
  /(?:\binvalid[_\s-]*grant\b|\binvalid[_\s-]*token\b|\baccess[_\s-]*token[_\s-]*(?:invalid|expired|revoked|unavailable)\b|\b(?:invalid|expired|revoked|missing)\s+(?:oauth\s+)?access\s+token\b|\baccess\s+token\b.{0,80}\b(?:invalid|expired|revoked|missing)\b|\btoken\s+(?:has\s+been\s+|is\s+)?(?:expired|revoked|invalid)\b|\brefresh\s+token\b.{0,80}\b(?:expired|revoked|invalid|missing)\b|\b(?:expired|revoked|invalid)\b.{0,40}\brefresh\s+token\b|\bmissing[_\s-]*(?:or[_\s-]*expired[_\s-]*)?(?:access[_\s-]*)?token\b|\baccess[_\s-]*token[_\s-]*unavailable\b|\btoken[_\s-]*expired\b|\bscope[_\s-]*not[_\s-]*authori[sz]ed\b|\binsufficient\s+authentication\s+scopes?\b|\binvalid\s+authentication\s+credentials?\b|\boauth\b.{0,80}\b(?:invalid|expired|revoked)\b|\b(?:code|error)[\s"':=]*(?:190)\b|\(#?190\))/i;
const PROVIDER_PERMISSION_FAILURE_RE =
  /(?:\bnot\s+authori[sz]ed\b|\bunauthori[sz]ed\b|\bauthori[sz]ation\s+(?:failed|denied|required)\b|\baccess\s+denied\b|\binsufficient\s+(?:permission|scope)s?\b|\bpermission\s+denied\b|\bcaller\s+does\s+not\s+have\s+permission\b)/i;
const PROVIDER_SESSION_FAILURE_RE =
  /(?:\bsession\s+(?:(?:has|had)\s+(?:been\s+)?|is\s+)?(?:expired|invalidated|revoked)\b|\berror\s+validating\s+access\s+token\b|\bauthentication[_\s-]*failed\b|\bcould\s+not\s+authenticate\b)/i;
const PROVIDER_REAUTHORIZATION_RE =
  /(?:\binsufficient\s+permissions?\b|\bscope\s+permission\s+missed\b|\bmeta\s+direct\s+reconnect\s+required\b|\binvalid\s+credentials?\b|\bconnexion\b.{0,60}\b(?:expiree?|invalide|plus\s+valide)\b|\bautorisation\b.{0,60}\b(?:expiree?|revoquee?)\b)/i;
const PROVIDER_OPERATIONAL_FAILURE_RE =
  /(?:\bquota\s*(?:exceeded)?\b|\brate\s*limit|\btoo\s+many\s+requests\b|\busage\s+capped\b|\bapplication\s+request\s+limit\b|\bclient\s+forbidden\b|\binvalid\s+client\b|\bunauthorized\s+client\b)/i;
const STATUS_401_RE =
  /(?:\bhttp\s*401\b|\bstatus[\s"':=]*401\b|\bcode[\s"':=]*401\b|\b401\s+(?:unauthori[sz]ed|authentication|required)\b)/i;
const NON_AUTHENTICATION_RESOURCE_RE =
  /(?:\bimage\s+url\b|\bmedia\s+(?:url|probe|fetch|download)\b|\bsigned\s+url\b|\bstorage\s+(?:url|download)\b|\bsource\s+url\b.{0,40}\b(?:unreachable|forbidden|private)\b)/i;
const EXPLICIT_RECONNECT_ACTION_RE =
  /(?:\b(?:a|à)\s+reconnecter\b|\breconnexion\s+requise\b|\bneeds?\s+to\s+be\s+reconnected\b|\breconnect\s+required\b)/i;
const LOCAL_OAUTH_CONFIGURATION_RE =
  /(?:\boauth[_\s-]*configuration[_\s-]*invalid\b|\b(?:missing\s+)?inrcy[_\s-]*credentials[_\s-]*secret\b|\bconfiguration\b.{0,80}\b(?:google|linkedin|pinterest|oauth)\b.{0,80}\b(?:incomplet|manquant)|\binvalid[_\s-]*client\b|\bunauthorized[_\s-]*client\b)/i;

function stripDiacritics(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

export function stringifyReconnectError(input: unknown): string {
  if (input == null) return "";
  if (typeof input === "string") return input;
  if (input instanceof Error) {
    const record = input as Error & Record<string, unknown>;
    // Keep typed provider codes/statuses: a safe, translated Error.message can
    // intentionally omit the original OAuth message (notably Meta direct login).
    const details: Record<string, unknown> = {};
    for (const key of ["code", "status", "statusCode", "httpStatus"] as const) {
      if (typeof record[key] === "string" || typeof record[key] === "number") details[key] = record[key];
    }
    if (record.diagnostics && typeof record.diagnostics === "object") {
      const diagnostic = record.diagnostics as Record<string, unknown>;
      for (const key of ["metaCode", "metaSubcode", "httpStatus"]) {
        if (typeof diagnostic[key] === "number") details[key] = diagnostic[key];
      }
    }
    return Object.keys(details).length > 0
      ? `${record.message} ${JSON.stringify(details)}`
      : record.message;
  }
  try {
    return JSON.stringify(input);
  } catch {
    return String(input || "");
  }
}

function normalize(value: unknown) {
  return stripDiacritics(String(value || ""))
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .replace(/[_:./\\-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function hasChannelProviderContext(
  channel: OAuthPublicationChannel,
  normalizedRaw: string,
) {
  return CHANNEL_ALIASES[channel].some((alias) =>
    alias === "x" ? /\bx\b/.test(normalizedRaw) : normalizedRaw.includes(normalize(alias)),
  );
}

export function isApplicationSessionAuthenticationError(input: unknown) {
  const raw = normalize(stringifyReconnectError(input));
  if (!raw) return false;
  return (
    STRONG_APPLICATION_SESSION_RE.test(raw) ||
    GENERIC_APPLICATION_SESSION_RE.test(raw)
  );
}

export function isApplicationSessionUserMessage(input: unknown) {
  return APPLICATION_SESSION_USER_MESSAGE_RE.test(normalize(input));
}

export function isProviderAuthenticationFailure(params: {
  channel: OAuthPublicationChannel;
  error: unknown;
  stage?: string | null;
}) {
  const raw = stringifyReconnectError(params.error);
  const normalizedRaw = normalize(raw);
  if (!normalizedRaw) return false;
  if (LOCAL_OAUTH_CONFIGURATION_RE.test(normalizedRaw)) return false;
  if (isApplicationSessionAuthenticationError(raw)) return false;
  if (PROVIDER_OPERATIONAL_FAILURE_RE.test(normalizedRaw)) return false;
  if (NON_AUTHENTICATION_RESOURCE_RE.test(normalizedRaw)) return false;

  // Meta also uses OAuthException for rate limits and content failures. Only
  // its documented authentication/permission codes require a new connection.
  if (["facebook", "instagram", "threads"].includes(params.channel)) {
    if (/\b(?:meta\s*code|code)[\s"':=]*(?:4|17|32|613)\b/.test(normalizedRaw)) return false;
    if (/\b(?:meta\s*code|code)[\s"':=]*(?:10|102|190|200)\b/.test(normalizedRaw)) return true;
  }

  if (PROVIDER_TOKEN_FAILURE_RE.test(normalizedRaw)) return true;

  const providerContext = hasChannelProviderContext(
    params.channel,
    normalizedRaw,
  );
  const stage = normalize(params.stage);
  const providerStage = [
    "token",
    "precheck",
    "publish",
    "initialize",
    "finalize",
    "upload",
    "poll",
  ].includes(stage) || stage.includes("provider metrics");
  if (
    (PROVIDER_SESSION_FAILURE_RE.test(normalizedRaw) || PROVIDER_REAUTHORIZATION_RE.test(normalizedRaw)) &&
    (providerContext || providerStage)
  ) {
    return true;
  }
  if (isExplicitReconnectMessageForChannel(params.channel, normalizedRaw)) return true;
  if (
    PROVIDER_PERMISSION_FAILURE_RE.test(normalizedRaw) &&
    (
      providerContext ||
      providerStage ||
      /\b(?:token|oauth|scope|credential)s?\b/i.test(normalizedRaw)
    )
  ) {
    return true;
  }

  if (!STATUS_401_RE.test(normalizedRaw)) return false;
  if (NON_AUTHENTICATION_RESOURCE_RE.test(normalizedRaw)) return false;

  return providerContext || providerStage;
}

function isExplicitReconnectMessageForChannel(
  channel: OAuthPublicationChannel,
  userMessage: unknown,
) {
  const normalizedMessage = normalize(userMessage);
  if (!EXPLICIT_RECONNECT_ACTION_RE.test(normalizedMessage)) return false;
  return hasChannelProviderContext(channel, normalizedMessage);
}

export function isProviderReconnectRequired(params: {
  channel: string;
  error: unknown;
  userMessage?: string | null;
  stage?: string | null;
}) {
  if (!OAUTH_CHANNEL_SET.has(params.channel)) return false;
  const channel = params.channel as OAuthPublicationChannel;
  const raw = stringifyReconnectError(params.error).trim();

  // An infrastructure/configuration failure cannot invalidate the user's
  // provider authorization, even when a caller adds a reconnect message.
  if (LOCAL_OAUTH_CONFIGURATION_RE.test(normalize(raw))) return false;
  if (isApplicationSessionAuthenticationError(raw)) return false;
  if (
    !raw &&
    isApplicationSessionUserMessage(params.userMessage)
  ) {
    return false;
  }
  if (
    isProviderAuthenticationFailure({
      channel,
      error: params.error,
      stage: params.stage,
    })
  ) {
    return true;
  }

  // The persisted marker is driven by the raw provider signal. The public
  // message is accepted only when no raw error exists, so a broad or imperfect
  // translation can never poison an otherwise healthy OAuth connection.
  return (
    !raw &&
    isExplicitReconnectMessageForChannel(channel, params.userMessage)
  );
}
