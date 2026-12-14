import {
  sanitizeBoosterSiteText,
  stripSiteTextFormatting,
  stripSiteTextFormattingPreserveLayout,
} from "@/lib/boosterFormatting";
import {
  buildUniqueBoosterHashtagLine,
  dedupeBoosterHashtagsInText,
  getBoosterPhoneDisplayValue,
  normalizeBoosterInstagramPostHashtags,
  sanitizeBoosterPostForStructuredCta as sanitizeStructuredCtaPost,
  sanitizeGoogleBusinessPublicationText,
} from "@/lib/boosterPublicationSafety";
import { getBoosterLinkCtaChoice, type BoosterLinkCtaAction } from "@/lib/boosterCtaActions";
import { dialCtaPhone, parseCtaPhoneNumbers } from "./ctaPhoneNumbers.ts";
import { getInstagramCaptionIssue, INSTAGRAM_CAPTION_MAX_LENGTH, InstagramCaptionValidationError } from "./instagramCaptionLimits.ts";
export {
  buildBoosterWhatsAppUrl,
  getBoosterWhatsAppPhoneFromUrl,
  isBoosterWhatsAppUrl,
  normalizeBoosterWhatsAppPhone,
} from "@/lib/boosterWhatsappCta";

export type BoosterChannelKey = "site_web" | "inr_search" | "gmb" | "facebook" | "instagram" | "threads" | "bluesky" | "snapchat" | "dailymotion" | "linkedin" | "x" | "tiktok" | "youtube_shorts" | "pinterest";
export type BoosterCtaMode = "none" | "website" | "call" | "message" | "custom";

export type BoosterPostLike = {
  title?: string | null;
  content?: string | null;
  cta?: string | null;
  hashtags?: string[] | null;
  ctaMode?: string | null;
  ctaUrl?: string | null;
  ctaPhone?: string | null;
  ctaAction?: string | null;
};

export type BoosterCtaContext = {
  websiteUrl?: string | null;
  phone?: string | null;
};

export type BoosterGmbCallToAction =
  | { actionType: "LEARN_MORE" | BoosterLinkCtaAction; url: string }
  | { actionType: "CALL" }
  | null;

const VALID_MODES: BoosterCtaMode[] = ["none", "website", "call", "message", "custom"];

export const BOOSTER_CTA_MODES_BY_CHANNEL: Record<
  BoosterChannelKey,
  readonly BoosterCtaMode[]
> = {
  site_web: ["none", "website", "call", "custom"],
  // Les actualités iNr'Search n'exposent pas encore de CTA par publication.
  inr_search: ["none"],
  // Google Business propose de vrais boutons URL ou Appeler, mais aucun bouton MP.
  gmb: ["none", "website", "call", "custom"],
  // Hors Google Business, Appeler + numéro est une invitation textuelle,
  // jamais un bouton natif créé par l'API du réseau.
  facebook: ["none", "website", "call", "message", "custom"],
  // Caption URLs remain textual on Instagram/TikTok; no native button is promised.
  instagram: ["none", "website", "call", "message", "custom"],
  threads: ["none", "website", "call", "message", "custom"],
  bluesky: ["none", "website", "call", "message", "custom"],
  snapchat: ["none", "website"],
  dailymotion: ["none", "website", "call", "custom"],
  linkedin: ["none", "website", "call", "message", "custom"],
  // X supports clickable URLs in the post, counted with twitter-text/t.co.
  x: ["none", "website", "call", "message", "custom"],
  tiktok: ["none", "website", "call", "message", "custom"],
  // Les liens sont placés dans la description YouTube.
  youtube_shorts: ["none", "website", "call", "custom"],
  // Pinterest expose un lien de destination natif sur l'épingle.
  pinterest: ["none", "website", "call", "custom"],
};

export function getSupportedBoosterCtaModesForChannel(
  channel: BoosterChannelKey,
) {
  return BOOSTER_CTA_MODES_BY_CHANNEL[channel];
}

export function isBoosterCtaModeSupportedForChannel(
  channel: BoosterChannelKey,
  mode: BoosterCtaMode,
) {
  return BOOSTER_CTA_MODES_BY_CHANNEL[channel].includes(mode);
}

function collapseWhitespace(input: string) {
  return String(input || "")
    .replace(/\r/g, "")
    .replace(/[\t\f\v]+/g, " ")
    .replace(/ +/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function ensureUrl(input: string) {
  const raw = String(input || "").trim();
  if (!raw) return "";
  const candidate = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  try {
    const url = new URL(candidate);
    return (url.protocol === "https:" || url.protocol === "http:") &&
      !url.username && !url.password && !/\s/u.test(raw) &&
      (url.hostname.includes(".") || url.hostname === "localhost") ? url.toString() : "";
  } catch {
    return "";
  }
}

export function inferLegacyCtaMode(text: string): BoosterCtaMode {
  const value = collapseWhitespace(text).toLowerCase();
  if (!value) return "none";
  if (/(^|\b)(message|mp|dm|priv[ée]|mensaje|nachricht|bericht|messaggio)/.test(value)) return "message";
  if (/(^|\b)(appel|appelez|t[ée]l|t[ée]l[ée]phone|joindre|call|llamar|chiama|anrufen|bellen|ligar)/.test(value)) return "call";
  if (/(https?:\/\/|www\.|site|website|sitio|sito|webseite|orçamento|orcamento|offerte|quote|presupuesto|preventivo|angebot|en savoir plus|learn more|m[aá]s informaci[oó]n|scopri|mehr erfahren|meer informatie|saiba mais|d[ée]couvrir|voir|ver |devis)/.test(value)) return "website";
  return "custom";
}

export function isBoosterCtaLabelCompatibleWithMode(
  mode: BoosterCtaMode,
  label: unknown,
) {
  if (mode === "custom") return true;
  const inferredMode = inferLegacyCtaMode(String(label || ""));
  return (
    inferredMode === "none" ||
    inferredMode === "custom" ||
    inferredMode === mode
  );
}

export function getCtaMode(post: Partial<BoosterPostLike> | null | undefined): BoosterCtaMode {
  const raw = String(post?.ctaMode || "").trim() as BoosterCtaMode;
  if (VALID_MODES.includes(raw)) return raw;
  return inferLegacyCtaMode(String(post?.cta || ""));
}

export function getCtaLabel(post: Partial<BoosterPostLike> | null | undefined, mode = getCtaMode(post)) {
  const value = collapseWhitespace(String(post?.cta || ""));
  if (value) return value.slice(0, 180);
  switch (mode) {
    case "website":
      return "Voir le site";
    case "call":
      return "Appeler";
    case "message":
      return "Message privé";
    default:
      return "";
  }
}

export function getCtaWebsiteUrl(post: Partial<BoosterPostLike> | null | undefined, context?: BoosterCtaContext) {
  return ensureUrl(String(post?.ctaUrl || "")) ||
    (getBoosterLinkCtaChoice(post?.ctaAction) ? "" : ensureUrl(String(context?.websiteUrl || "")));
}

export function getCtaPhone(post: Partial<BoosterPostLike> | null | undefined, context?: BoosterCtaContext) {
  const requested = parseCtaPhoneNumbers(post?.ctaPhone);
  return (requested.length ? requested : parseCtaPhoneNumbers(context?.phone))
    .map(dialCtaPhone).join(" / ");
}

function getFallbackCtaModeForChannel(
  channel: BoosterChannelKey,
  post: Partial<BoosterPostLike> | null | undefined,
  context?: BoosterCtaContext,
): BoosterCtaMode {
  if (
    isBoosterCtaModeSupportedForChannel(channel, "website") &&
    getCtaWebsiteUrl(post, context)
  ) {
    return "website";
  }
  if (
    isBoosterCtaModeSupportedForChannel(channel, "call") &&
    getCtaPhone(post, context)
  ) {
    return "call";
  }
  if (isBoosterCtaModeSupportedForChannel(channel, "message")) {
    return "message";
  }
  return "none";
}

function hasUsableCtaForMode(
  mode: BoosterCtaMode,
  post: Partial<BoosterPostLike> | null | undefined,
  context?: BoosterCtaContext,
) {
  if (mode === "none" || mode === "message") return true;
  if (mode === "website") return Boolean(getCtaWebsiteUrl(post, context));
  if (mode === "call") return Boolean(getCtaPhone(post, context));
  // Un lien personnalisé doit rester explicite : ne jamais lui substituer
  // silencieusement le site connecté.
  return Boolean(ensureUrl(String(post?.ctaUrl || "")));
}

/**
 * Dernier garde-fou commun à toutes les voies de publication.
 * Un CTA incompatible ou incomplet est converti vers la meilleure action
 * réellement utilisable sur le canal, puis désactivé si aucune n'existe.
 */
export function normalizeBoosterPostCtaForChannel<T extends BoosterPostLike>(
  channel: BoosterChannelKey,
  post: T,
  context?: BoosterCtaContext,
): T;
export function normalizeBoosterPostCtaForChannel(
  channel: BoosterChannelKey,
  post: Partial<BoosterPostLike> | null | undefined,
  context?: BoosterCtaContext,
): BoosterPostLike;
export function normalizeBoosterPostCtaForChannel(
  channel: BoosterChannelKey,
  post: Partial<BoosterPostLike> | null | undefined,
  context?: BoosterCtaContext,
): BoosterPostLike {
  const source = { ...(post || {}) };
  const requestedMode = getCtaMode(source);
  if (requestedMode === "website" && getBoosterLinkCtaChoice(source.ctaAction) && !ensureUrl(String(source.ctaUrl || ""))) {
    return { ...source, ctaMode: "none", cta: "", ctaUrl: "", ctaPhone: "", ctaAction: "" };
  }
  const resolvedMode =
    requestedMode === "none"
      ? "none"
      : isBoosterCtaModeSupportedForChannel(channel, requestedMode) &&
          hasUsableCtaForMode(requestedMode, source, context)
        ? requestedMode
        : getFallbackCtaModeForChannel(channel, source, context);

  if (resolvedMode === "none") {
    return { ...source, ctaMode: "none", cta: "", ctaUrl: "", ctaPhone: "", ctaAction: "" };
  }
  if (resolvedMode === "website") {
    return {
      ...source,
      ctaMode: "website",
      ctaAction: getBoosterLinkCtaChoice(source.ctaAction) ? source.ctaAction : "",
      cta:
        requestedMode === "website" &&
        collapseWhitespace(String(source.cta || "")) &&
        isBoosterCtaLabelCompatibleWithMode("website", source.cta)
          ? source.cta
          : "Voir le site",
      ctaUrl: getCtaWebsiteUrl(source, context),
      ctaPhone: "",
    };
  }
  if (resolvedMode === "call") {
    return {
      ...source,
      ctaMode: "call",
      ctaAction: "",
      cta:
        requestedMode === "call" &&
        collapseWhitespace(String(source.cta || "")) &&
        isBoosterCtaLabelCompatibleWithMode("call", source.cta)
          ? source.cta
          : "Appeler",
      ctaUrl: "",
      ctaPhone: getCtaPhone(source, context),
    };
  }
  if (resolvedMode === "message") {
    return {
      ...source,
      ctaMode: "message",
      ctaAction: "",
      cta:
        requestedMode === "message" &&
        collapseWhitespace(String(source.cta || "")) &&
        isBoosterCtaLabelCompatibleWithMode("message", source.cta)
          ? source.cta
          : "Envoyer un message",
      ctaUrl: "",
      ctaPhone: "",
    };
  }
  return { ...source, ctaMode: "custom", ctaPhone: "", ctaAction: "" };
}

export function getBoosterCtaDestinationUrlForChannel(
  channel: BoosterChannelKey,
  post: Partial<BoosterPostLike> | null | undefined,
  context?: BoosterCtaContext,
) {
  const normalized = normalizeBoosterPostCtaForChannel(channel, post, context);
  const mode = getCtaMode(normalized);
  if (mode === "website") return getCtaWebsiteUrl(normalized, context);
  if (mode === "custom") return ensureUrl(String(normalized.ctaUrl || ""));
  return "";
}

function joinCtaLabelAndValue(label: string, value: string, fallbackLabel: string) {
  const cleanLabel = collapseWhitespace(label || fallbackLabel);
  if (!cleanLabel) return value;
  if (/[:!?]$/u.test(cleanLabel)) return `${cleanLabel} ${value}`;
  return `${cleanLabel} : ${value}`;
}

export function sanitizeBoosterPostForStructuredCta<
  T extends Partial<BoosterPostLike> | null | undefined,
>(
  post: T,
  context?: BoosterCtaContext,
): T extends null | undefined ? BoosterPostLike : T {
  return sanitizeStructuredCtaPost(
    post,
    getCtaMode(post),
    context,
  ) as T extends null | undefined ? BoosterPostLike : T;
}

export function buildCtaTextForChannel(channel: BoosterChannelKey, post: Partial<BoosterPostLike> | null | undefined, context?: BoosterCtaContext) {
  const channelPost = normalizeBoosterPostCtaForChannel(channel, post, context);
  const mode = getCtaMode(channelPost);
  const sanitizedPost = sanitizeStructuredCtaPost(channelPost, mode, context);
  const label = getCtaLabel(sanitizedPost, mode);
  const websiteUrl = getCtaWebsiteUrl(sanitizedPost, context);
  const phone = getBoosterPhoneDisplayValue(sanitizedPost, context);

  if (channel === "gmb") {
    return mode === "custom" ? label : "";
  }

  switch (mode) {
    case "none":
      return "";
    case "website":
      if (!websiteUrl) return "";
      return joinCtaLabelAndValue(label, websiteUrl, "En savoir plus");
    case "call":
      return phone ? joinCtaLabelAndValue(label, phone, "Appelez-nous") : "";
    case "message":
      return label || (channel === "instagram" || channel === "tiktok" || channel === "youtube_shorts" ? "Écrivez-nous en commentaire ou message privé." : "Envoyez-nous un message privé.");
    case "custom": {
      const customUrl = ensureUrl(String(sanitizedPost?.ctaUrl || ""));
      if (customUrl) return joinCtaLabelAndValue(label, customUrl, "En savoir plus");
      return "";
    }
    default:
      return "";
  }
}

function cleanNativeDestinationLabel(value: string) {
  const label = collapseWhitespace(value)
    .replace(/[\s:;|\-\u2013\u2014]+$/u, "")
    .trim();
  return /^(?:https?:\/\/|www\.)/i.test(label) ? "" : label;
}

/**
 * CTA text for providers that already receive the destination as structured
 * metadata (for example LinkedIn contentLandingPage or a Pinterest Pin link).
 * The human label remains useful in the copy, but the URL must not be printed
 * a second time in the caption/description.
 */
export function buildCtaTextForNativeDestination(
  channel: BoosterChannelKey,
  post: Partial<BoosterPostLike> | null | undefined,
  context?: BoosterCtaContext,
) {
  const destinationUrl = getBoosterCtaDestinationUrlForChannel(
    channel,
    post,
    context,
  );
  if (!destinationUrl) return buildCtaTextForChannel(channel, post, context);

  const normalizedPost = normalizeBoosterPostCtaForChannel(
    channel,
    post,
    context,
  );
  const mode = getCtaMode(normalizedPost);
  const sanitizedPost = sanitizeStructuredCtaPost(
    normalizedPost,
    mode,
    context,
  );
  return cleanNativeDestinationLabel(getCtaLabel(sanitizedPost, mode));
}

function buildPrimaryBoosterText(channel: BoosterChannelKey, post: Partial<BoosterPostLike> | null | undefined) {
  const isSiteChannel = channel === "site_web" || channel === "inr_search";
  const title = collapseWhitespace(
    isSiteChannel
      ? sanitizeBoosterSiteText(post?.title || "")
      : stripSiteTextFormatting(post?.title || ""),
  );
  const content = isSiteChannel
    ? sanitizeBoosterSiteText(post?.content || "")
    : stripSiteTextFormattingPreserveLayout(post?.content || "");

  // The professional's edited paragraph layout is the source of truth for
  // social-channel bodies. Do not collapse repeated blank lines here.
  return dedupeBoosterHashtagsInText(
    channel === "dailymotion" ? content.trim() : [title, content].filter(Boolean).join("\n\n").trim(),
  );
}

export function buildBoosterMessage(channel: BoosterChannelKey, post: Partial<BoosterPostLike> | null | undefined, context?: BoosterCtaContext) {
  const sanitizedPost = sanitizeBoosterPostForStructuredCta(post, context);
  const parts = [
    buildPrimaryBoosterText(channel, sanitizedPost),
    buildCtaTextForChannel(channel, sanitizedPost, context),
  ].filter(Boolean);
  if (channel === "snapchat") return String(post?.content || "").trim();
  if (channel === "dailymotion") {
    const tagLine = buildBoosterHashtagLine(post, parts.join("\n\n"), 8);
    if (tagLine) parts.push(tagLine);
  }
  if (channel === "bluesky") {
    const tagLine = buildBoosterHashtagLine(post, parts.join("\n\n"), 3);
    if (tagLine) parts.push(tagLine);
  }
  return parts.join("\n\n").trim();
}

/**
 * Provider copy paired with a native destination field. Text-only fallbacks
 * must keep using buildBoosterMessage so the URL remains reachable there.
 */
export function buildBoosterNativeDestinationMessage(
  channel: BoosterChannelKey,
  post: Partial<BoosterPostLike> | null | undefined,
  context?: BoosterCtaContext,
) {
  const sanitizedPost = sanitizeBoosterPostForStructuredCta(post, context);
  const parts = [
    buildPrimaryBoosterText(channel, sanitizedPost),
    buildCtaTextForNativeDestination(channel, sanitizedPost, context),
  ].filter(Boolean);
  return parts.join("\n\n").trim();
}

export function buildBoosterHashtagLine(
  post: Partial<BoosterPostLike> | null | undefined,
  baseText: string,
  maxTags = 8,
) {
  return buildUniqueBoosterHashtagLine(baseText, post?.hashtags, maxTags);
}

/** Full Instagram caption used by the counter and the publisher. Selected
 * hashtags are never discarded merely to hide an over-limit caption. */
export function getBoosterInstagramCaptionState(post: Partial<BoosterPostLike> | null | undefined, context?: BoosterCtaContext) {
  const normalizedPost = normalizeBoosterInstagramPostHashtags(post || {}, 8);
  const base = buildBoosterMessage("instagram", normalizedPost, context);
  const tagLine = buildBoosterHashtagLine(normalizedPost, base, 8);
  const caption = [base, tagLine].filter(Boolean).join("\n\n").trim();
  const issue = getInstagramCaptionIssue(caption);
  return { caption, text: caption, length: caption.length, count: caption.length,
    max: INSTAGRAM_CAPTION_MAX_LENGTH, limit: INSTAGRAM_CAPTION_MAX_LENGTH,
    excess: issue?.excess ?? 0, issue };
}

export function buildBoosterInstagramCaption(post: Partial<BoosterPostLike> | null | undefined, context?: BoosterCtaContext) {
  const state = getBoosterInstagramCaptionState(post, context);
  if (state.issue) throw new InstagramCaptionValidationError(state.issue);
  return state.caption;
}

/** Texte exact envoyé à X, CTA et hashtags inclus. */
export function buildBoosterXPostText(post: Partial<BoosterPostLike> | null | undefined, context?: BoosterCtaContext) {
  const base = buildBoosterMessage("x", post, context);
  const tagLine = buildBoosterHashtagLine(post, base, 2);
  return [base, tagLine].filter(Boolean).join("\n\n").trim();
}

export function buildBoosterGmbSummary(post: Partial<BoosterPostLike> | null | undefined, context?: BoosterCtaContext) {
  const channelPost = normalizeBoosterPostCtaForChannel("gmb", post, context);
  const sanitizedPost = sanitizeBoosterPostForStructuredCta(channelPost, context);
  const parts = [
    collapseWhitespace(stripSiteTextFormatting(sanitizedPost?.title || "")),
    stripSiteTextFormattingPreserveLayout(sanitizedPost?.content || ""),
    getCtaMode(sanitizedPost) === "custom" ? getCtaLabel(sanitizedPost, "custom") : "",
  ].filter(Boolean);
  return sanitizeGoogleBusinessPublicationText(parts.join("\n\n"))
    .trim()
    .slice(0, 1498);
}

export function getBoosterGmbCallToAction(post: Partial<BoosterPostLike> | null | undefined, context?: BoosterCtaContext): BoosterGmbCallToAction {
  const channelPost = normalizeBoosterPostCtaForChannel("gmb", post, context);
  const mode = getCtaMode(channelPost);
  if (mode === "website") {
    const url = getCtaWebsiteUrl(channelPost, context);
    if (!url) return null;
    const actionType = getBoosterLinkCtaChoice(channelPost.ctaAction)
      ? channelPost.ctaAction as BoosterLinkCtaAction : "LEARN_MORE";
    return { actionType, url };
  }
  if (mode === "call") {
    if (!getCtaPhone(channelPost, context)) return null;
    // Google Business déduit le numéro de la fiche et refuse une URL sur CALL.
    return { actionType: "CALL" };
  }
  if (mode === "custom") {
    const url = ensureUrl(String(channelPost.ctaUrl || ""));
    if (!url) return null;
    return { actionType: "LEARN_MORE", url };
  }
  return null;
}

/** Caption sent to Threads, including title and CTA. */
export function buildBoosterThreadsPostText(post: Partial<BoosterPostLike> | null | undefined, context?: BoosterCtaContext) {
  const text = buildBoosterMessage("threads", post, context);
  if ([...text].length > 500) throw new Error("Le texte Threads, titre et CTA compris, dépasse 500 caractères.");
  return text;
}
