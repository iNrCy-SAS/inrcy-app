import { requiresPremiumSocialAccess } from "@/lib/premiumSocialTypes";
import { buildInstagramDeleteTokenCandidates, deleteInstagramMediaWithFallback, type InstagramDeleteResult } from "./instagramPublicationDeletion";
import { canRemoveInstagramDraftLocally, hasInstagramPublishedMedia, INSTAGRAM_DELETE_UNSUPPORTED_MESSAGE } from "@/lib/inrsend/instagramCapabilities";
import { loadThreadsPublicationPreferences } from "@/lib/threadsPublicationPreferencesServer";
import { parseThreadsPublicationSettings, getThreadsPublicationModeFailure } from "@/lib/threadsPublicationPreferences";
import { isMetaChannelPilotEnabledForAccount, isMetaChannelPilotEnabledForActorAndAccount, metaChannelPilotDeniedResponse } from "@/lib/metaChannelRolloutServer";
import { resolveInstagramAuthMode } from "@/lib/instagramAuthMode";
import { ensureMetaDirectAccessToken } from "@/lib/metaDirectTokens";
import { threadsPublish, threadsDeletePost, buildThreadsMediaSourceIdentity, THREADS_EDIT_UNSUPPORTED_MESSAGE } from "@/lib/threadsPublish";
import { acquireExecutionIdempotencyLock, failExecutionIdempotencyLock, completeExecutionIdempotencyLock, completeExecutionIdempotencyLockOrThrow } from "@/lib/executionIdempotency";
import { publicationEditSourceVersion, normalizePublicationEditHashtag as normalizeHashtag } from "./publicationEditVersion";
import { guardPublishedPublicationEdit, PublicationEditSourceChangedError } from "./publicationEditGuard";
import { buildPinterestPublicationText } from "@/lib/pinterestTextRules";
import { PinterestTextValidationError } from "@/lib/pinterestTextLimits";
import { InstagramCaptionValidationError } from "@/lib/instagramCaptionLimits";
import { normalizeSiteWebChannelMap, normalizeSiteWebPublicationPayload } from "@/lib/siteWebChannel";
import { canonicalSiteWebChannel } from "@/lib/siteWebChannel";
import { primarySiteWebArticle, siteWebArticleIdsFromPayload, siteWebImageMediaPatch } from "@/lib/siteWebPublications";
import { loadSiteWebPublicationArticles, updateSiteWebPublicationArticles, deleteSiteWebPublicationArticles } from "@/lib/inrsend/siteWebArticleActions";
import { getTranslations } from "next-intl/server";
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/requireUser";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { toExactStorageArrayBuffer } from "@/lib/supabaseStorageBinary";
import { tryDecryptToken, encryptToken } from "@/lib/oauthCrypto";
import { facebookPublishToPage, facebookPublishVideoToPage } from "@/lib/facebookPublish";
import { FacebookPageQuotaError, facebookPageQuota, facebookQuotaRejection, facebookQuotaResponse } from "@/lib/facebookPageQuota";
import { instagramPublishImagesBestEffortWithTokenFallback, instagramPublishVideoWithTokenFallback, isInstagramAuthorizationErrorResult } from "@/lib/instagramPublish";
import { linkedinPublishImage, linkedinPublishMultiImage, linkedinPublishText, linkedinPublishVideo, linkedinResharePost } from "@/lib/linkedinPublish";
import {
  getGmbToken,
  gmbCreateLocalPost,
  gmbDeleteLocalPost,
  gmbPatchLocalPost,
} from "@/lib/googleBusiness";
import { isGoogleBusinessPostOutcomeUnknown } from "@/lib/googleBusinessPostTransport";
import { GmbPublicationVerificationError, getGmbPublicationStateBlock } from "@/lib/googleBusinessPublicationGate";
import {
  describeGoogleBusinessMediaProbeFailures,
  filterGoogleBusinessMediaUrls,
  isGoogleBusinessMediaProviderError,
  toGoogleBusinessMediaProbeDiagnostics,
} from "@/lib/googleBusinessMediaProbe";
import { optimizeForGoogleBusiness, optimizeForInstagram, optimizeForSiteCard, optimizeForSocialFeed } from "@/lib/imageOptimizer";
import { randomUUID } from "crypto";
import { jsonUserFacingError } from "@/lib/apiUserFacingErrors";
import {
  buildBoosterGmbSummary,
  buildBoosterInstagramCaption,
  getBoosterInstagramCaptionState,
  buildBoosterMessage,
  buildBoosterThreadsPostText,
  buildBoosterNativeDestinationMessage,
  buildCtaTextForChannel,
  getBoosterCtaDestinationUrlForChannel,
  getBoosterGmbCallToAction,
} from "@/lib/boosterCta";
import {
  getPreferredWebsiteUrlForChannel,
} from "@/lib/boosterCtaPreferences";
import { log } from "@/lib/observability/logger";
import { captureApiException } from "@/lib/observability/sentry";
import { deleteFacebookPost } from "@/lib/facebookPostActions";
import { getLinkedInAccessToken } from "@/lib/linkedinOAuth";
import { getPinterestAccessToken } from "@/lib/pinterestOAuth";
import {
  createPinterestImagePin,
  createPinterestVideoPin,
  deletePinterestPin,
  isPinterestPinEditRestrictedError,
  updatePinterestPin,
} from "@/lib/pinterestPublish";
import { buildVideoSettingsByChannel, normalizeChannelVideoSettings } from "@/lib/boosterVideoSettings";
import { INSTAGRAM_RECONNECT_USER_MESSAGE, isInstagramAuthorizationLikeMessage } from "@/lib/userFacingErrors";
import { getPublishChannelUserMessage, logPublishChannelFailure, markPublishChannelReconnectRequired } from "@/lib/channelPublishDiagnostics";
import { ensureSystemManagedInrSearch, notifyInrSearchIndexing, revalidateInrSearchPublicRoutes } from "@/lib/inrSearchProvisioning";
import { getInrSearchPublicStatus } from "@/lib/inrSearchPublic";
import { limitBoosterChannelContent } from "@/lib/boosterChannelRules";
import { buildMetaGraphUrl } from "@/lib/metaGraphApi";
import { getChannelConnectionStates } from "@/lib/channelConnectionState";
import {
  isOfficialPublicationChannelConnected,
  publicationChannelRequiresReconnect,
} from "@/lib/publicationChannelAvailability";
import { getAppBubbleAccessMapForUser } from "@/lib/appBubbleAccessServer";
import { isBubbleEnabled, type AppBubbleKey } from "@/lib/bubbleAccess";
import { isChannelReleased } from "@/lib/socialChannelRelease";
import { getXAccessToken } from "@/lib/xOAuth";
import { deleteXPost } from "@/lib/xPublish";
import { validateXUrlFreeText } from "@/lib/xChannel";
import { getInstagramPartialImagesWarning } from "@/lib/instagramPartialImagesWarning";
import { getImagePublicationWarning, WEBSITE_RECEIPT_SUBJECT } from "@/lib/multiImagePublicationWarning";
import {
  applyImageInteractionCtaFallback,
  getPrimaryImageInteractionLink,
} from "@/lib/boosterImageInteractionCta";
import { normalizeImageOverlay } from "@/lib/imageOverlay";
import { buildSiteImageInteractionMetadata } from "@/lib/imageInteractions";
import { refreshInrSendPublicationVideoUrl } from "@/lib/inrsend/publicationVideoStorage";
import { reconcileInrSendVideoAttachment } from "@/lib/inrsend/publicationVideoAttachmentPolicy";
import { prepareInrSendGoogleBusinessVideo } from "@/lib/inrsend/googleBusinessVideoPreparation";
import {
  createPublicationImageUseGuard,
  removeCreatedPublicationImagePathsBestEffort,
} from "@/lib/inrsend/publicationImageStorageCleanup";
const LINKEDIN_VERSION = "202603";
const TIKTOK_INRSEND_EXTERNAL_ACTION_MESSAGE =
  "TikTok ne permet pas la modification ou la suppression réelle depuis iNrCy. Ouvrez TikTok pour gérer cette publication.";
const X_INRSEND_EDIT_UNSUPPORTED_MESSAGE =
  "X ne permet pas de modifier une publication déjà envoyée. Supprimez-la puis republiez-la depuis Booster si nécessaire.";
const GMB_WITHOUT_CTA_WARNING_MESSAGE =
  "Google Business a publié le média sans bouton CTA.";

export type ChannelKey = "site_web" | "inr_search" | "gmb" | "facebook" | "instagram" | "threads" | "bluesky" | "snapchat" | "dailymotion" | "linkedin" | "x" | "tiktok" | "pinterest";
type JsonRecord = Record<string, unknown>;

const CHANNEL_BUBBLE_KEYS: Record<ChannelKey, AppBubbleKey> = {
  site_web: "site_web",
  inr_search: "inr_search",
  gmb: "gmb",
  facebook: "facebook",
  instagram: "instagram",
  threads: "threads",
  bluesky: "bluesky",
  snapchat: "snapchat",
  dailymotion: "dailymotion",
  linkedin: "linkedin",
  x: "x",
  tiktok: "tiktok",
  pinterest: "pinterest",
};

const CHANNEL_LABELS: Record<ChannelKey, string> = {
  site_web: "Site web",
  inr_search: "iNr'Search",
  gmb: "Google Business",
  facebook: "Facebook",
  instagram: "Instagram",
  threads: "Threads",
  bluesky: "Bluesky",
  snapchat: "Snapchat",
  dailymotion: "Dailymotion",
  linkedin: "LinkedIn",
  x: "X",
  tiktok: "TikTok",
  pinterest: "Pinterest",
};

type AppEventRow = {
  id: string | number;
  payload?: unknown;
  created_at?: string;
};

type PostPayload = {
  title: string;
  content: string;
  cta: string;
  ctaMode?: string;
  ctaUrl?: string;
  ctaPhone?: string;
  ctaAction?: string;
  hashtags: string[];
  images?: string[];
  attachments?: unknown[];
  publishableUrls?: string[];
  instagramPublishableUrls?: string[];
  socialFeedPublishableUrls?: string[];
  siteCardPublishableUrls?: string[];
  gmbPublishableUrls?: string[];
};

type ImagePayload = {
  name: string;
  type: string;
  dataUrl: string;
  originalUrl?: string | null;
  originalPublicUrl?: string | null;
  originalName?: string | null;
  originalType?: string | null;
  imageKey?: string | null;
  transform?: unknown;
  imageMeta?: unknown;
};

type EditableImageAttachment = {
  name: string;
  type?: string | null;
  url: string;
  renderedUrl: string;
  publicUrl: string;
  originalUrl?: string | null;
  originalPublicUrl?: string | null;
  originalName?: string | null;
  originalType?: string | null;
  imageKey?: string | null;
  transform?: unknown;
  imageMeta?: unknown;
};

type ImageSet = {
  images: string[];
  instagramPublishableUrls: string[];
  socialFeedPublishableUrls: string[];
  siteCardPublishableUrls: string[];
  gmbPublishableUrls: string[];
  editableAttachments?: EditableImageAttachment[];
  expectedImageCount?: number;
  preparationErrors?: Array<{ index: number; reason: string }>;
  /** Newly uploaded by the current edit; never includes retained media. */
  createdStoragePaths?: string[];
};

type PublicationMediaType = "images" | "video";

type PersistedVideoAttachment = {
  mediaId?: string | null;
  name: string;
  type: string;
  size: number;
  duration: number | null;
  url: string;
  publicUrl: string;
  bucket: string | null;
  storagePath: string | null;
  thumbnailUrl: string | null;
  thumbnailStoragePath?: string | null;
  thumbnailBucket?: string | null;
  sourceMetadata?: unknown;
  sourceVideo?: unknown;
  transformedVariants?: unknown[];
  videoSettings?: unknown;
};

function asRecord(v: unknown): JsonRecord {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as JsonRecord) : {};
}

type PinterestTextIssue = ReturnType<typeof buildPinterestPublicationText>["issues"][number];
function pinterestTextIssueResponse(issue: PinterestTextIssue) {
  return NextResponse.json({ ok: false, error: issue.message, user_message: issue.message, code: issue.code, error_code: issue.code, field: issue.field, length: issue.length, limit: issue.limit, excess: issue.excess }, { status: 400 });
}

type InstagramCaptionIssue = NonNullable<ReturnType<typeof getBoosterInstagramCaptionState>["issue"]>;
function instagramCaptionIssueResponse(issue: InstagramCaptionIssue) {
  return NextResponse.json({ ok: false, error: issue.message, user_message: issue.message, code: issue.code, error_code: issue.code, field: issue.field, length: issue.length, limit: issue.limit, excess: issue.excess }, { status: 400 });
}

function buildPublicationEditPost(currentPost: PostPayload, body: JsonRecord): PostPayload {
  return {
    title: String(body.title ?? currentPost.title ?? "").trim(),
    content: String(body.content ?? currentPost.content ?? "").trim(),
    cta: String(body.cta ?? currentPost.cta ?? "").trim(),
    ctaMode: String(body.ctaMode ?? currentPost.ctaMode ?? "").trim(),
    ctaUrl: String(body.ctaUrl ?? currentPost.ctaUrl ?? "").trim(),
    ctaPhone: String(body.ctaPhone ?? currentPost.ctaPhone ?? "").trim(),
    ctaAction: String(body.ctaAction ?? currentPost.ctaAction ?? "").trim(),
    hashtags: Array.isArray(body.hashtags)
      ? body.hashtags.map((tag: unknown) => normalizeHashtag(String(tag || ""))).filter(Boolean).slice(0, 20)
      : currentPost.hashtags,
  };
}

class PublicationCtaContextUnavailableError extends Error {
  constructor() { super("Les coordonnées utilisées dans la publication n’ont pas pu être vérifiées. Réessayez dans quelques instants ; aucune modification n’a été lancée."); }
}

async function loadPublicationCtaContext(userId: string, channel: ChannelKey, requireVerified = false) {
  const [profileRes, proCfgRes] = await Promise.all([
    supabaseAdmin.from("profiles").select("phone").eq("user_id", userId).maybeSingle(),
    supabaseAdmin.from("pro_tools_configs").select("settings").eq("user_id", userId).maybeSingle(),
  ]);
  if (requireVerified && (profileRes.error || proCfgRes.error)) throw new PublicationCtaContextUnavailableError();
  const phone = String(asRecord(profileRes.data).phone ?? "").trim();
  const proSettings = asRecord(asRecord(proCfgRes.data).settings);
  const siteWebUrl = String(asRecord(proSettings.site_web).url || "").trim();
  const defaults = { preferredWebsiteUrl: siteWebUrl, siteWebUrl };
  return { websiteUrl: getPreferredWebsiteUrlForChannel(channel, defaults), phone, siteWebUrl, proSettings };
}
type PublicationCtaContext = Readonly<Awaited<ReturnType<typeof loadPublicationCtaContext>>>;

/** Mirrors the native retained-then-new image order without uploading assets. */
export async function validatePinterestPublicationEdit(userId: string, body: JsonRecord, state: NonNullable<Awaited<ReturnType<typeof readInrSendPublicationEditState>>>, context?: PublicationCtaContext) {
  let post = buildPublicationEditPost(state.post, body);
  if (normalizePublicationMediaType(body.mediaType || getEventPublicationMediaType(state.eventPayload, state.publication, "pinterest")) === "images") {
    const retained = Array.isArray(body.retainedImages) ? body.retainedImages.map(value => String(value || "").trim()).filter(Boolean) : state.images.images;
    const indexes = [...new Set(retained.map(url => state.images.images.indexOf(url)).filter(index => index >= 0))];
    const newImages = Array.isArray(body.newImages) ? body.newImages.map(asRecord).filter(image => String(image.dataUrl || "").trim()) : [];
    const selected = [...indexes.map(index => state.images.editableAttachments[index]).filter(Boolean), ...newImages].slice(0, 5);
    post = applyImageInteractionCtaFallback("pinterest", post, getPrimaryImageInteractionLink(selected));
  }
  const text = buildPinterestPublicationText(post, context ?? await loadPublicationCtaContext(userId, "pinterest", true));
  return text.issues[0] ? pinterestTextIssueResponse(text.issues[0]) : null;
}

/** Read-only caption validation shares the native retained-then-new image order. */
export async function validateInstagramPublicationEdit(userId: string, body: JsonRecord, state: NonNullable<Awaited<ReturnType<typeof readInrSendPublicationEditState>>>, context?: PublicationCtaContext) {
  let post = buildPublicationEditPost(state.post, body);
  if (normalizePublicationMediaType(body.mediaType || getEventPublicationMediaType(state.eventPayload, state.publication, "instagram")) === "images") {
    const retained = Array.isArray(body.retainedImages) ? body.retainedImages.map(value => String(value || "").trim()).filter(Boolean) : state.images.images;
    const indexes = [...new Set(retained.map(url => state.images.images.indexOf(url)).filter(index => index >= 0))];
    const newImages = Array.isArray(body.newImages) ? body.newImages.map(asRecord).filter(image => String(image.dataUrl || "").trim()) : [];
    const selected = [...indexes.map(index => state.images.editableAttachments[index]).filter(Boolean), ...newImages].slice(0, 5);
    post = applyImageInteractionCtaFallback("instagram", post, getPrimaryImageInteractionLink(selected));
  }
  const text = getBoosterInstagramCaptionState(post, context ?? await loadPublicationCtaContext(userId, "instagram", true));
  return text.issue ? instagramCaptionIssueResponse(text.issue) : null;
}

function isFacebookStoryOnlyPublication(eventPayload: JsonRecord) {
  const settings = asRecord(eventPayload.facebookPublicationSettings);
  const placement = String(settings.placement || settings.mode || "")
    .trim()
    .toLowerCase();
  if (placement === "story" || placement === "stories") return true;
  const placements = Array.isArray(settings.placements)
    ? settings.placements
        .map((value) => String(value || "").trim().toLowerCase())
        .filter(Boolean)
    : [];
  return (
    placements.length > 0 &&
    placements.every((value) => value === "story" || value === "stories")
  );
}


function normalizePublicHttpUrl(value: unknown): string {
  const raw = String(value || "").trim();
  if (!/^https?:\/\//i.test(raw)) return "";
  try {
    return new URL(raw).toString();
  } catch {
    return "";
  }
}

function dataUrlToBuffer(dataUrl: string) {
  const match = /^data:(.+?);base64,(.+)$/.exec(dataUrl || "");
  if (!match) return null;
  const mime = match[1];
  const b64 = match[2];
  return { mime, buffer: Buffer.from(b64, "base64") };
}

async function canGoogleFetchImageUrl(url: string): Promise<boolean> {
  const target = String(url || "").trim();
  if (!target) return false;

  for (const method of ["HEAD", "GET"] as const) {
    try {
      const response = await fetch(target, {
        method,
        redirect: "follow",
        cache: "no-store",
      });
      if (!response.ok) continue;
      const contentType = String(response.headers.get("content-type") || "").toLowerCase();
      if (contentType.startsWith("image/")) return true;
      if (method === "GET") return false;
    } catch {
      // Ignore and try the next strategy.
    }
  }

  return false;
}

function errorMessage(error: unknown, fallback = ""): string {
  if (error instanceof Error) return error.message || fallback;
  if (typeof error === "string") return error || fallback;
  const record = asRecord(error);
  return String(record.message || record.error || record.error_description || fallback || "");
}

async function cleanupCreatedPublicationImagePaths(params: {
  paths: readonly unknown[];
  stage: "image_preparation" | "before_external_use";
  channel?: ChannelKey;
}) {
  const cleanup = await removeCreatedPublicationImagePathsBestEffort({
    client: supabaseAdmin,
    paths: params.paths,
    bucket: "booster",
  });
  if (cleanup.error) {
    log.warn("inrsend_image_storage_cleanup_failed", {
      channel: params.channel,
      stage: params.stage,
      path_count: cleanup.attemptedPaths.length,
      error: cleanup.error,
    });
  }
}

async function getGoogleBusinessPublishableUrl(path: string): Promise<string | null> {
  const publicUrl = String(supabaseAdmin.storage.from("booster").getPublicUrl(path)?.data?.publicUrl || "").trim();
  if (publicUrl && await canGoogleFetchImageUrl(publicUrl)) return publicUrl;
  return null;
}

async function uploadPublicationImages(
  userId: string,
  newImages: ImagePayload[],
  channel: ChannelKey,
): Promise<ImageSet> {
  const uploadedUrls: string[] = [];
  const instagramPublishableUrls: string[] = [];
  const socialFeedPublishableUrls: string[] = [];
  const siteCardPublishableUrls: string[] = [];
  const gmbPublishableUrls: string[] = [];
  const editableAttachments: EditableImageAttachment[] = [];
  const createdStoragePaths: string[] = [];

  try {
    for (const img of newImages.slice(0, 5)) {
      const parsed = dataUrlToBuffer(img.dataUrl);
      if (!parsed) throw new Error(`Image invalide : ${img?.name || "image"}.`);

      const ext = (img.name || "image").split(".").pop() || "jpg";
      const originalPath = `${userId}/${randomUUID()}.${ext}`;
      const originalUpload = await supabaseAdmin.storage.from("booster").upload(originalPath, toExactStorageArrayBuffer(parsed.buffer), {
        contentType: parsed.mime || img.type || "application/octet-stream",
        upsert: false,
      });
      if (originalUpload.error) throw originalUpload.error;
      createdStoragePaths.push(originalPath);

      const originalPublic = supabaseAdmin.storage.from("booster").getPublicUrl(originalPath);
      const originalUrl = String(originalPublic?.data?.publicUrl || "").trim();
      if (!originalUrl) throw new Error(`URL publique introuvable pour ${img?.name || "image"}.`);
      uploadedUrls.push(originalUrl);
      const sourceOriginalUrl = String(img.originalPublicUrl || img.originalUrl || originalUrl || "").trim();
      editableAttachments.push({
        name: String(img.originalName || img.name || "image.jpg").trim() || "image.jpg",
        type: String(img.originalType || img.type || parsed.mime || "image/jpeg").trim() || "image/jpeg",
        url: originalUrl,
        renderedUrl: originalUrl,
        publicUrl: originalUrl,
        originalUrl: sourceOriginalUrl || originalUrl,
        originalPublicUrl: sourceOriginalUrl || originalUrl,
        imageKey: String(img.imageKey || "").trim() || null,
        transform: img.transform || null,
        imageMeta: img.imageMeta || null,
      });

      const instagramOptimized = await optimizeForInstagram(parsed.buffer);
      const instagramPath = `${userId}/instagram/${randomUUID()}.${instagramOptimized.extension}`;
      const instagramUpload = await supabaseAdmin.storage.from("booster").upload(instagramPath, toExactStorageArrayBuffer(instagramOptimized.buffer), {
        contentType: instagramOptimized.mime,
        upsert: false,
      });
      if (instagramUpload.error) throw instagramUpload.error;
      createdStoragePaths.push(instagramPath);
      const instagramUrl = String(
        supabaseAdmin.storage.from("booster").getPublicUrl(instagramPath)?.data
          ?.publicUrl || "",
      ).trim();
      if (!instagramUrl) throw new Error(`URL Instagram introuvable pour ${img?.name || "image"}.`);
      instagramPublishableUrls.push(instagramUrl);

      const socialOptimized = await optimizeForSocialFeed(parsed.buffer, {
        nativeFirst: true,
      });
      const socialPath = `${userId}/social-feed/${randomUUID()}.${socialOptimized.extension}`;
      const socialUpload = await supabaseAdmin.storage.from("booster").upload(socialPath, toExactStorageArrayBuffer(socialOptimized.buffer), {
        contentType: socialOptimized.mime,
        upsert: false,
      });
      if (socialUpload.error) throw socialUpload.error;
      createdStoragePaths.push(socialPath);
      const socialUrl = String(
        supabaseAdmin.storage.from("booster").getPublicUrl(socialPath)?.data
          ?.publicUrl || "",
      ).trim();
      if (!socialUrl) throw new Error(`URL social introuvable pour ${img?.name || "image"}.`);
      socialFeedPublishableUrls.push(socialUrl);

      const siteOptimized = await optimizeForSiteCard(parsed.buffer);
      const sitePath = `${userId}/site-card/${randomUUID()}.${siteOptimized.extension}`;
      const siteUpload = await supabaseAdmin.storage.from("booster").upload(sitePath, toExactStorageArrayBuffer(siteOptimized.buffer), {
        contentType: siteOptimized.mime,
        upsert: false,
      });
      if (siteUpload.error) throw siteUpload.error;
      createdStoragePaths.push(sitePath);
      const siteUrl = String(
        supabaseAdmin.storage.from("booster").getPublicUrl(sitePath)?.data
          ?.publicUrl || "",
      ).trim();
      if (!siteUrl) throw new Error(`URL site introuvable pour ${img?.name || "image"}.`);
      siteCardPublishableUrls.push(siteUrl);

      const gmbOptimized = await optimizeForGoogleBusiness(parsed.buffer);
      const gmbPath = `${userId}/gmb/${randomUUID()}.${gmbOptimized.extension}`;
      const gmbUpload = await supabaseAdmin.storage.from("booster").upload(gmbPath, toExactStorageArrayBuffer(gmbOptimized.buffer), {
        contentType: gmbOptimized.mime,
        upsert: false,
      });
      if (gmbUpload.error) throw gmbUpload.error;
      createdStoragePaths.push(gmbPath);
      const gmbUrl = await getGoogleBusinessPublishableUrl(gmbPath);
      if (!gmbUrl) throw new Error(`URL Google Business introuvable pour ${img?.name || "image"}.`);
      gmbPublishableUrls.push(gmbUrl);
    }

    return {
      images: uploadedUrls,
      instagramPublishableUrls,
      socialFeedPublishableUrls,
      siteCardPublishableUrls,
      gmbPublishableUrls,
      editableAttachments,
      createdStoragePaths,
    };
  } catch (error) {
    await cleanupCreatedPublicationImagePaths({
      paths: createdStoragePaths,
      stage: "image_preparation",
      channel,
    });
    throw error;
  }
}

async function uploadInstagramPublicationImagesBestEffort(
  userId: string,
  newImages: ImagePayload[],
): Promise<ImageSet> {
  const images: string[] = [];
  const instagramPublishableUrls: string[] = [];
  const editableAttachments: EditableImageAttachment[] = [];
  const preparationErrors: Array<{ index: number; reason: string }> = [];
  const createdStoragePaths: string[] = [];
  const requestedImages = newImages.slice(0, 5);

  for (const [index, img] of requestedImages.entries()) {
    const createdForImage: string[] = [];
    try {
      const parsed = dataUrlToBuffer(img.dataUrl);
      if (!parsed) throw new Error(`Image invalide : ${img?.name || "image"}.`);

      const ext = (img.name || "image").split(".").pop() || "jpg";
      const originalPath = `${userId}/${randomUUID()}.${ext}`;
      const originalUpload = await supabaseAdmin.storage
        .from("booster")
        .upload(
          originalPath,
          toExactStorageArrayBuffer(parsed.buffer),
          {
            contentType:
              parsed.mime || img.type || "application/octet-stream",
            upsert: false,
          },
        );
      if (originalUpload.error) throw originalUpload.error;
      createdForImage.push(originalPath);

      const originalUrl = String(
        supabaseAdmin.storage.from("booster").getPublicUrl(originalPath)?.data
          ?.publicUrl || "",
      ).trim();
      if (!originalUrl) {
        throw new Error(`URL publique introuvable pour ${img?.name || "image"}.`);
      }

      const optimized = await optimizeForInstagram(parsed.buffer);
      const instagramPath = `${userId}/instagram/${randomUUID()}.${optimized.extension}`;
      const instagramUpload = await supabaseAdmin.storage
        .from("booster")
        .upload(
          instagramPath,
          toExactStorageArrayBuffer(optimized.buffer),
          { contentType: optimized.mime, upsert: false },
        );
      if (instagramUpload.error) throw instagramUpload.error;
      createdForImage.push(instagramPath);

      const instagramUrl = String(
        supabaseAdmin.storage.from("booster").getPublicUrl(instagramPath)?.data
          ?.publicUrl || "",
      ).trim();
      if (!instagramUrl) {
        throw new Error(`URL Instagram introuvable pour ${img?.name || "image"}.`);
      }

      const sourceOriginalUrl = String(
        img.originalPublicUrl || img.originalUrl || originalUrl || "",
      ).trim();
      images.push(originalUrl);
      instagramPublishableUrls.push(instagramUrl);
      editableAttachments.push({
        name:
          String(img.originalName || img.name || "image.jpg").trim() ||
          "image.jpg",
        type:
          String(
            img.originalType || img.type || parsed.mime || "image/jpeg",
          ).trim() || "image/jpeg",
        url: originalUrl,
        renderedUrl: originalUrl,
        publicUrl: originalUrl,
        originalUrl: sourceOriginalUrl || originalUrl,
        originalPublicUrl: sourceOriginalUrl || originalUrl,
        imageKey: String(img.imageKey || "").trim() || null,
        transform: img.transform || null,
        imageMeta: img.imageMeta || null,
      });
      createdStoragePaths.push(...createdForImage);
    } catch (error) {
      await cleanupCreatedPublicationImagePaths({
        paths: createdForImage,
        stage: "image_preparation",
        channel: "instagram",
      });
      preparationErrors.push({
        index: index + 1,
        reason: errorMessage(error, "préparation Instagram impossible"),
      });
    }
  }

  return {
    images,
    instagramPublishableUrls,
    socialFeedPublishableUrls: [],
    siteCardPublishableUrls: [],
    gmbPublishableUrls: [],
    editableAttachments,
    expectedImageCount: requestedImages.length,
    preparationErrors,
    createdStoragePaths,
  };
}

async function rebuildGoogleBusinessImagesFromSources(
  userId: string,
  sourceUrls: string[],
): Promise<{
  urls: string[];
  errors: Array<{ index: number; reason: string }>;
}> {
  const urls: string[] = [];
  const errors: Array<{ index: number; reason: string }> = [];

  for (const [index, rawUrl] of sourceUrls.slice(0, 5).entries()) {
    const sourceUrl = normalizePublicHttpUrl(rawUrl);
    if (!sourceUrl) {
      errors.push({ index: index + 1, reason: "URL source publique invalide." });
      continue;
    }
    try {
      const source = await fetch(sourceUrl, {
        method: "GET",
        redirect: "follow",
        cache: "no-store",
      });
      if (!source.ok) {
        throw new Error(`image source inaccessible (HTTP ${source.status})`);
      }
      const optimized = await optimizeForGoogleBusiness(
        Buffer.from(await source.arrayBuffer()),
      );
      const path = `${userId}/gmb/${randomUUID()}.${optimized.extension}`;
      const upload = await supabaseAdmin.storage
        .from("booster")
        .upload(path, toExactStorageArrayBuffer(optimized.buffer), {
          contentType: optimized.mime,
          upsert: false,
        });
      if (upload.error) throw upload.error;
      const publishableUrl = await getGoogleBusinessPublishableUrl(path);
      if (!publishableUrl) {
        throw new Error("variante Google Business non accessible publiquement");
      }
      urls.push(publishableUrl);
    } catch (error) {
      errors.push({
        index: index + 1,
        reason: errorMessage(error, "reconversion Google Business impossible"),
      });
    }
  }

  return { urls, errors };
}

function filterUrlsByIndexes(values: unknown, indexes: number[]): string[] {
  const items = Array.isArray(values) ? values.map((value) => String(value || "").trim()) : [];
  return indexes.map((index) => items[index]).filter(Boolean);
}

function emptyImageSet(): ImageSet {
  return { images: [], instagramPublishableUrls: [], socialFeedPublishableUrls: [], siteCardPublishableUrls: [], gmbPublishableUrls: [], editableAttachments: [] };
}

function getInstagramImageSelection(imageSet: ImageSet): {
  urls: string[];
  expectedCount: number;
} {
  const originals = imageSet.images.filter(Boolean).slice(0, 10);
  const prepared = imageSet.instagramPublishableUrls.filter(Boolean).slice(0, 10);
  const urls = prepared.length ? prepared : originals;
  return {
    urls,
    expectedCount: Math.max(
      Number(imageSet.expectedImageCount || 0),
      originals.length,
      urls.length,
    ),
  };
}

function getExpectedImageCount(imageSet: ImageSet, limit = 5) {
  const preservedCount = Number(imageSet.expectedImageCount || 0);
  return Math.min(
    Math.max(
      0,
      Number.isFinite(preservedCount) ? preservedCount : 0,
      imageSet.images.filter(Boolean).length,
    ),
    limit,
  );
}

function getRenderedImageUrl(value: unknown): string {
  const record = asRecord(value);
  if (Object.keys(record).length) {
    return String(record.renderedUrl || record.rendered_url || record.url || record.publicUrl || record.public_url || "").trim();
  }
  return String(value || "").trim();
}

function getChannelImageSet(eventPayload: JsonRecord, publication: JsonRecord, channel: ChannelKey): ImageSet {
  const postByChannel = normalizeSiteWebChannelMap(eventPayload.postByChannel);
  const fallbackChannelPost = channel === "inr_search" ? postByChannel.site_web : null;
  const raw = asRecord(postByChannel[channel] ?? fallbackChannelPost);
  const publicationImages = Array.isArray(publication.images)
    ? publication.images.map((value) => String(value || "").trim()).filter(Boolean)
    : [];

  const images = Array.isArray(raw.images)
    ? raw.images.map((value) => String(value || "").trim()).filter(Boolean)
    : Array.isArray(raw.attachments)
      ? raw.attachments.map(getRenderedImageUrl).filter(Boolean)
      : publicationImages;

  const inheritedIndexes = images.map((url) => publicationImages.indexOf(url)).filter((index) => index >= 0);

  return {
    images,
    instagramPublishableUrls: Array.isArray(raw.instagramPublishableUrls)
      ? raw.instagramPublishableUrls.map((value) => String(value || "").trim()).filter(Boolean)
      : filterUrlsByIndexes(eventPayload.instagramPublishableUrls, inheritedIndexes),
    socialFeedPublishableUrls: Array.isArray(raw.socialFeedPublishableUrls)
      ? raw.socialFeedPublishableUrls.map((value) => String(value || "").trim()).filter(Boolean)
      : filterUrlsByIndexes(eventPayload.socialFeedPublishableUrls, inheritedIndexes),
    siteCardPublishableUrls: Array.isArray(raw.siteCardPublishableUrls)
      ? raw.siteCardPublishableUrls.map((value) => String(value || "").trim()).filter(Boolean)
      : filterUrlsByIndexes(eventPayload.siteCardPublishableUrls, inheritedIndexes),
    gmbPublishableUrls: Array.isArray(raw.gmbPublishableUrls)
      ? raw.gmbPublishableUrls.map((value) => String(value || "").trim()).filter(Boolean)
      : filterUrlsByIndexes(eventPayload.gmbPublishableUrls, inheritedIndexes),
    expectedImageCount: Math.max(
      0,
      Number.isFinite(
        Number(raw.expectedImageCount || raw.expected_image_count || 0),
      )
        ? Number(raw.expectedImageCount || raw.expected_image_count || 0)
        : 0,
      images.length,
    ),
    preparationErrors: Array.isArray(raw.preparationErrors)
      ? raw.preparationErrors
          .map((entry) => asRecord(entry))
          .map((entry, index) => ({
            index: Number(entry.index ?? index),
            reason: String(entry.reason || entry.error || "").trim(),
          }))
          .filter((entry) => entry.reason)
      : [],
  };
}

function getChannelEditableAttachments(eventPayload: JsonRecord, publication: JsonRecord, channel: ChannelKey): EditableImageAttachment[] {
  const postByChannel = normalizeSiteWebChannelMap(eventPayload.postByChannel);
  const fallbackChannelPost = channel === "inr_search" ? postByChannel.site_web : null;
  const raw = asRecord(postByChannel[channel] ?? fallbackChannelPost);
  const imageSet = getChannelImageSet(eventPayload, publication, channel);
  const rawAttachments = Array.isArray(raw.attachments) ? raw.attachments : [];
  return imageSet.images.map((url, index) => {
    const rawAttachment = rawAttachments[index];
    const record = asRecord(rawAttachment);
    const renderedUrl = String(record.renderedUrl || record.rendered_url || record.url || record.publicUrl || record.public_url || url || "").trim();
    const originalUrl = String(record.originalUrl || record.original_url || record.originalPublicUrl || record.original_public_url || renderedUrl || "").trim();
    return {
      name: String(record.originalName || record.original_name || record.name || `image-${index + 1}.jpg`).trim() || `image-${index + 1}.jpg`,
      type: String(record.originalType || record.original_type || record.type || "image/jpeg").trim() || "image/jpeg",
      url: renderedUrl || url,
      renderedUrl: renderedUrl || url,
      publicUrl: String(record.publicUrl || record.public_url || renderedUrl || url || "").trim() || renderedUrl || url,
      originalUrl: originalUrl || null,
      originalPublicUrl: originalUrl || null,
      originalName: String(record.originalName || record.original_name || record.name || "").trim() || null,
      originalType: String(record.originalType || record.original_type || record.type || "").trim() || null,
      imageKey: String(record.imageKey || record.image_key || "").trim() || null,
      transform: record.transform || null,
      imageMeta: record.imageMeta || record.image_meta || null,
    };
  });
}

async function updatePublicationImages(params: {
  userId: string;
  publication: JsonRecord;
  eventPayload: JsonRecord;
  channel: ChannelKey;
  retainedImages?: string[];
  newImages?: ImagePayload[];
}): Promise<ImageSet> {
  const { userId, publication, eventPayload, channel, retainedImages = [], newImages = [] } = params;
  const currentImageSet = getChannelImageSet(eventPayload, publication, channel);
  const currentImages = currentImageSet.images;
  const sanitizedRetained = retainedImages.map((value) => String(value || "").trim()).filter(Boolean);
  const retainedIndexes = sanitizedRetained
    .map((url) => currentImages.indexOf(url))
    .filter((index, position, arr) => index >= 0 && arr.indexOf(index) === position);

  const currentAttachments = getChannelEditableAttachments(eventPayload, publication, channel);
  const baseImageSet: ImageSet = {
    images: retainedIndexes.map((index) => currentImages[index]).filter(Boolean),
    instagramPublishableUrls: filterUrlsByIndexes(currentImageSet.instagramPublishableUrls, retainedIndexes),
    socialFeedPublishableUrls: filterUrlsByIndexes(currentImageSet.socialFeedPublishableUrls, retainedIndexes),
    siteCardPublishableUrls: filterUrlsByIndexes(currentImageSet.siteCardPublishableUrls, retainedIndexes),
    gmbPublishableUrls: filterUrlsByIndexes(currentImageSet.gmbPublishableUrls, retainedIndexes),
    editableAttachments: retainedIndexes.map((index) => currentAttachments[index]).filter(Boolean),
  };

  const uploadedSet = newImages.length
    ? channel === "instagram"
      ? await uploadInstagramPublicationImagesBestEffort(userId, newImages)
      : await uploadPublicationImages(userId, newImages, channel)
    : emptyImageSet();
  return {
    images: [...baseImageSet.images, ...uploadedSet.images].slice(0, 5),
    instagramPublishableUrls: [...baseImageSet.instagramPublishableUrls, ...uploadedSet.instagramPublishableUrls].slice(0, 10),
    socialFeedPublishableUrls: [...baseImageSet.socialFeedPublishableUrls, ...uploadedSet.socialFeedPublishableUrls].slice(0, 20),
    siteCardPublishableUrls: [...baseImageSet.siteCardPublishableUrls, ...uploadedSet.siteCardPublishableUrls].slice(0, 20),
    gmbPublishableUrls: [...baseImageSet.gmbPublishableUrls, ...uploadedSet.gmbPublishableUrls].slice(0, 20),
    editableAttachments: [...(baseImageSet.editableAttachments || []), ...(uploadedSet.editableAttachments || [])].slice(0, 5),
    expectedImageCount: Math.min(
      retainedIndexes.length + newImages.slice(0, 5).length,
      5,
    ),
    preparationErrors: uploadedSet.preparationErrors || [],
    createdStoragePaths: uploadedSet.createdStoragePaths || [],
  };
}

function cloneRecord<T extends JsonRecord>(input: T): T {
  return JSON.parse(JSON.stringify(input || {})) as T;
}

function isDeletedResult(result: JsonRecord | null | undefined): boolean {
  if (!result) return false;
  return result.deleted === true || String(result.status || "").toLowerCase() === "deleted";
}

function normalizePublicationMediaType(value: unknown): PublicationMediaType {
  return String(value || "").toLowerCase() === "video" ? "video" : "images";
}

function looksLikeVideoRecord(input: unknown): boolean {
  const record = asRecord(input);
  const type = String(record.type || record.mime || record.mimeType || record.video_mime || "").toLowerCase();
  const url = String(record.url || record.publicUrl || record.public_url || record.videoUrl || record.video_url || record.href || "").toLowerCase().split("?")[0];
  const name = String(record.name || record.filename || record.fileName || record.video_name || "").toLowerCase().split("?")[0];
  return type.startsWith("video/") || /\.(mp4|mov|webm|ogg|m4v)$/.test(url) || /\.(mp4|mov|webm|ogg|m4v)$/.test(name);
}

function normalizeVideoAttachment(input: unknown): PersistedVideoAttachment | null {
  const record = asRecord(input);
  if (!Object.keys(record).length) return null;

  const nested = asRecord(record.video);
  const src = Object.keys(nested).length ? { ...record, ...nested } as JsonRecord : record;
  const url = String(src.publicUrl || src.public_url || src.url || src.videoUrl || src.video_url || src.href || "").trim();
  const bucket = String(
    src.bucket ||
      src.bucketName ||
      src.bucket_name ||
      src.storageBucket ||
      src.storage_bucket ||
      src.videoBucket ||
      src.video_bucket ||
      "",
  ).trim();
  const storagePath = String(src.storagePath || src.storage_path || src.video_path || src.path || "").trim();
  if (!url && !storagePath) return null;

  const type = String(src.type || src.mime || src.mimeType || src.video_mime || "video/mp4").trim() || "video/mp4";
  if (!looksLikeVideoRecord({ ...src, type, url })) return null;

  const durationRaw = Number(src.duration ?? src.video_duration_seconds ?? src.durationSeconds ?? 0);
  const sizeRaw = Number(src.size ?? src.video_size ?? src.bytes ?? 0);
  const publicUrl = url || (storagePath && /^https?:\/\//i.test(storagePath) ? storagePath : "");

  return {
    mediaId: String(src.mediaId || src.media_id || "").trim() || null,
    name: String(src.name || src.filename || src.fileName || src.video_name || "video-inrcy.mp4").trim() || "video-inrcy.mp4",
    type,
    size: Number.isFinite(sizeRaw) && sizeRaw > 0 ? sizeRaw : 0,
    duration: Number.isFinite(durationRaw) && durationRaw > 0 ? durationRaw : null,
    url: publicUrl,
    publicUrl,
    bucket: bucket || null,
    storagePath: storagePath || null,
    thumbnailUrl: String(src.thumbnailUrl || src.thumbnail_url || src.video_thumbnail_url || "").trim() || null,
    thumbnailStoragePath: String(src.thumbnailStoragePath || src.thumbnail_storage_path || "").trim() || null,
    thumbnailBucket:
      String(
        src.thumbnailBucket ||
          src.thumbnail_bucket ||
          src.video_thumbnail_bucket ||
          "",
      ).trim() || null,
    sourceMetadata: src.sourceMetadata || src.source_metadata || null,
    sourceVideo: src.sourceVideo || src.source_video || null,
    transformedVariants: Array.isArray(src.transformedVariants || src.transformed_variants) ? (src.transformedVariants || src.transformed_variants) as unknown[] : [],
    videoSettings: src.videoSettings || src.video_settings || null,
  };
}

function firstVideoAttachment(...candidates: unknown[]): PersistedVideoAttachment | null {
  for (const candidate of candidates) {
    if (!candidate) continue;
    if (Array.isArray(candidate)) {
      for (const item of candidate) {
        const normalized = normalizeVideoAttachment(item);
        if (normalized) return normalized;
      }
      continue;
    }
    const normalized = normalizeVideoAttachment(candidate);
    if (normalized) return normalized;
  }
  return null;
}

function getPublicationVideo(eventPayload: JsonRecord, publication: JsonRecord, channel?: ChannelKey): PersistedVideoAttachment | null {
  const postByChannel = normalizeSiteWebChannelMap(eventPayload.postByChannel);
  const channelPost = channel ? asRecord(postByChannel[channel]) : {};
  const post = asRecord(eventPayload.post);
  const publicationMetadata = asRecord(publication.media_metadata);
  const eventMetadata = asRecord(eventPayload.media_metadata);

  return firstVideoAttachment(
    channelPost.video,
    channelPost.attachments,
    channelPost.media,
    eventPayload.video,
    eventPayload.videoDraft,
    post.video,
    post.attachments,
    eventMetadata.video,
    publicationMetadata.video,
    {
      name: "video-inrcy.mp4",
      type: publication.video_mime,
      size: publication.video_size,
      duration: publication.video_duration_seconds,
      publicUrl: publication.video_url,
      url: publication.video_url,
      storagePath: publication.video_path,
      thumbnailUrl: publication.video_thumbnail_url,
    }
  );
}

function getEventPublicationMediaType(eventPayload: JsonRecord, publication: JsonRecord, channel?: ChannelKey): PublicationMediaType {
  const postByChannel = normalizeSiteWebChannelMap(eventPayload.postByChannel);
  const channelPost = channel ? asRecord(postByChannel[channel]) : {};
  return normalizePublicationMediaType(channelPost.mediaType || eventPayload.mediaType || eventPayload.media_type || publication.media_type || (getPublicationVideo(eventPayload, publication, channel) ? "video" : "images"));
}

function getChannelPost(eventPayload: JsonRecord, publication: JsonRecord, channel: ChannelKey): PostPayload {
  const postByChannel = normalizeSiteWebChannelMap(eventPayload.postByChannel);
  const fallbackChannelPost = channel === "inr_search" ? postByChannel.site_web : null;
  const raw = asRecord(postByChannel[channel] ?? fallbackChannelPost ?? eventPayload.post);
  const eventPost = asRecord(eventPayload.post);
  const publicationTags = Array.isArray(publication.hashtags) ? publication.hashtags : [];
  const eventPostTags = Array.isArray(eventPost.hashtags) ? eventPost.hashtags : [];
  const rawTags = Array.isArray(raw.hashtags) ? raw.hashtags : eventPostTags.length ? eventPostTags : publicationTags;

  return {
    title: String(raw.title ?? publication.title ?? "").trim(),
    content: limitBoosterChannelContent(
      channel,
      String(raw.content ?? raw.text ?? raw.message ?? publication.content ?? "").trim(),
    ),
    cta: String(raw.cta ?? publication.cta ?? "").trim(),
    ctaMode: String(raw.ctaMode ?? "").trim(),
    ctaUrl: String(raw.ctaUrl ?? "").trim(),
    ctaPhone: String(raw.ctaPhone ?? "").trim(),
    ctaAction: String(raw.ctaAction ?? "").trim(),
    hashtags: rawTags.map((tag: unknown) => normalizeHashtag(String(tag || ""))).filter(Boolean).slice(0, 20),
  };
}

async function getLatestIntegrationRow(userId: string, provider: string, source: string, product: string, columns: string) {
  const { data, error } = await supabaseAdmin
    .from("integrations")
    .select(columns)
    .eq("user_id", userId)
    .eq("provider", provider)
    .eq("source", source)
    .eq("product", product)
    .order("updated_at", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(1);

  if (error) throw error;
  return Array.isArray(data) ? data[0] ?? null : null;
}

async function loadPublicationContext(userId: string, publicationId: string, channel?: ChannelKey) {
  const { data: publication, error: publicationError } = await supabaseAdmin
    .from("publications")
    .select("id,user_id,title,content,cta,hashtags,images,idea,created_at,media_type,video_url,video_path,video_mime,video_size,video_duration_seconds,video_thumbnail_url,media_metadata")
    .eq("id", publicationId)
    .eq("user_id", userId)
    .maybeSingle();

  if (publicationError) throw publicationError;
  if (!publication) return null;

  const { data: events, error: eventsError } = await supabaseAdmin
    .from("app_events")
    .select("id,payload,created_at")
    .eq("user_id", userId)
    .eq("module", "booster")
    .eq("type", "publish")
    .contains("payload", { publication_id: publicationId })
    .order("created_at", { ascending: false })
    .limit(200);

  if (eventsError) throw eventsError;

  const event = ((events || []) as AppEventRow[]).find((row) => String(asRecord(row.payload).publication_id || "") === publicationId) ?? null;
  const rawEventPayload = asRecord(event?.payload);
  const eventPayload = normalizeSiteWebPublicationPayload(rawEventPayload);
  const siteArticles = channel === "site_web"
    ? await loadSiteWebPublicationArticles(supabaseAdmin, userId, publicationId, rawEventPayload)
    : [];
  if (channel === "site_web") {
    const { data: siteConfig, error: siteConfigError } = await supabaseAdmin.from("pro_tools_configs")
      .select("settings").eq("user_id", userId).maybeSingle();
    if (siteConfigError) throw siteConfigError;
    const primaryUrl = String(asRecord(asRecord(asRecord(siteConfig).settings).site_web).url || "");
    const primaryArticle = primarySiteWebArticle(siteArticles, primaryUrl);
    const rawResults = asRecord(rawEventPayload.results);
    const primaryEntry = Object.entries(rawResults).find(([key, result]) =>
      canonicalSiteWebChannel(key) === "site_web" &&
      (asRecord(result).external_id === primaryArticle?.id ||
        (Array.isArray(asRecord(result).external_ids) && (asRecord(result).external_ids as unknown[]).includes(primaryArticle?.id))));
    if (primaryEntry) {
      for (const [field, value] of Object.entries(rawEventPayload)) {
        if (field.endsWith("ByChannel") && Object.hasOwn(asRecord(value), primaryEntry[0])) {
          eventPayload[field] = { ...asRecord(eventPayload[field]), site_web: asRecord(value)[primaryEntry[0]] };
        }
      }
    }
    eventPayload.results = {
      ...asRecord(eventPayload.results),
      site_web: {
        ...asRecord(asRecord(eventPayload.results).site_web),
        ...(primaryEntry ? asRecord(primaryEntry[1]) : {}),
        ...(primaryArticle ? { external_id: primaryArticle.id, external_url: primaryArticle.external_url } : {}),
        external_ids: Array.from(new Set([...siteWebArticleIdsFromPayload(rawEventPayload), ...siteArticles.map((article) => String(article.id))])),
      },
    };
  }

  const { data: delivery, error: deliveryError } = await supabaseAdmin
    .from("publication_deliveries")
    .select("id,status,error,channel")
    .eq("user_id", userId)
    .eq("publication_id", publicationId);

  if (deliveryError) throw deliveryError;

  return {
    publication: asRecord(publication),
    event,
    eventPayload,
    siteArticleIds: siteArticles.map((article) => String(article.id)),
    deliveries: Array.isArray(delivery) ? delivery : [],
  };
}

/** Authenticated callers must verify active account/actor around this read. */
export async function readInrSendPublicationEditState(userId: string, publicationId: string, channel: ChannelKey) {
  const current = await loadPublicationContext(userId, publicationId, channel);
  if (!current?.event || current.publication.user_id !== userId || asRecord(current.event.payload).publication_id !== publicationId) return null;
  return { ...current, sourceVersion: await publicationEditSourceVersion(userId, publicationId, channel, current.event.payload),
    post: getChannelPost(current.eventPayload, current.publication, channel), images: { ...getChannelImageSet(current.eventPayload, current.publication, channel), editableAttachments: getChannelEditableAttachments(current.eventPayload, current.publication, channel) }, video: getEventPublicationMediaType(current.eventPayload, current.publication, channel) === "video" ? getPublicationVideo(current.eventPayload, current.publication, channel) : null };
}

async function updateFacebookPost(externalId: string, pageAccessToken: string, message: string) {
  if (!externalId) throw new Error("Publication Facebook introuvable.");
  const body = new URLSearchParams({ access_token: pageAccessToken, message });
  const res = await fetch(buildMetaGraphUrl(encodeURIComponent(externalId)), {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
    cache: "no-store",
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json?.success === false || json?.error) {
    const refusal = facebookQuotaRejection(res, json);
    if (refusal) throw new FacebookPageQuotaError(refusal.retryAfterSeconds);
    // Replacement is only an option for a confirmed unsupported update.
    // A timeout or server error may have applied the edit already.
    if (res.status === 400 && Number(json?.error?.code) === 100) return false;
    throw new Error(json?.error?.message || `Modification Facebook impossible (${res.status})`);
  }
  return true;
}

function areImageListsEqual(left: string[], right: string[]) {
  if (left.length !== right.length) return false;
  return left.every((value, index) => String(value || "").trim() === String(right[index] || "").trim());
}

async function deleteLinkedInPost(externalId: string, accessToken: string) {
  if (!externalId) return;
  const res = await fetch(`https://api.linkedin.com/rest/posts/${encodeURIComponent(externalId)}`, {
    method: "DELETE",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "X-Restli-Protocol-Version": "2.0.0",
      "X-RestLi-Method": "DELETE",
      "Linkedin-Version": LINKEDIN_VERSION,
    },
    cache: "no-store",
  });
  if (!res.ok && res.status !== 404) {
    const raw = await res.text().catch(() => "");
    throw new Error(raw || `Suppression LinkedIn impossible (${res.status})`);
  }
}

async function syncDeliveryRow(params: {
  userId: string;
  publicationId: string;
  channel: ChannelKey;
  status: string;
  error?: string | null;
}) {
  const { userId, publicationId, channel, status, error } = params;
  const { error: upError } = await supabaseAdmin
    .from("publication_deliveries")
    .update({ status, error: error || null })
    .eq("user_id", userId)
    .eq("publication_id", publicationId)
    .eq("channel", channel);

  if (upError) throw upError;
}

async function persistEventPayload(
  userId: string,
  publicationId: string,
  nextPayload: JsonRecord,
  onPayloadMayReferenceAssets?: () => void,
  expectedEvent?: { id: string; payload: unknown },
) {
  if (expectedEvent) {
    onPayloadMayReferenceAssets?.();
    // RPC parameters travel in the body: media metadata can exceed URL limits.
    const saved = await supabaseAdmin.rpc("inrsend_compare_and_swap_event_payload", {
      p_user_id: userId,
      p_event_id: expectedEvent.id,
      p_publication_id: publicationId,
      p_expected_payload: expectedEvent.payload,
      p_next_payload: nextPayload,
    });
    if (saved.error || saved.data !== true) throw new PublicationEditSourceChangedError();
    return;
  }
  const { data: events, error } = await supabaseAdmin
    .from("app_events")
    .select("id,payload")
    .eq("user_id", userId)
    .eq("module", "booster")
    .eq("type", "publish")
    .order("created_at", { ascending: false })
    .limit(200);

  if (error) throw error;
  const ids = ((events || []) as AppEventRow[])
    .filter((row) => String(asRecord(row.payload).publication_id || "") === publicationId)
    .map((row) => String(row.id));

  if (!ids.length) return;
  // The UPDATE can commit even if its response is lost. Mark immediately
  // before dispatch, after every read-only lookup has succeeded.
  onPayloadMayReferenceAssets?.();
  const { error: upError } = await supabaseAdmin.from("app_events").update({ payload: nextPayload }).in("id", ids).eq("user_id", userId);
  if (upError) throw upError;
}

async function logInstagramAction(params: {
  userId: string;
  publicationId?: string | null;
  action: "verify_delete" | "delete" | "replace";
  externalId?: string | null;
  result: JsonRecord;
}) {
  try {
    await supabaseAdmin.from("instagram_action_logs").insert({
      id: randomUUID(),
      user_id: params.userId,
      publication_id: params.publicationId || null,
      action: params.action,
      external_id: params.externalId || null,
      payload: params.result,
    });
  } catch (error) {
    log.warn("instagram_action_log_insert_failed", {
      route: "inrsend_instagram_actions",
      action: params.action,
      publication_id: params.publicationId || null,
      external_id: params.externalId || null,
      error: error instanceof Error ? error.message : String(error || ""),
    });
  }
}

async function replaceChannelDelivery(params: {
  userId: string;
  actorAuthUserId: string;
  snapchatAccess: boolean;
  publicationId?: string | null;
  channel: ChannelKey;
  previousExternalId?: string | null;
  publication: JsonRecord;
  eventPayload: JsonRecord;
  nextPost: PostPayload;
  mediaType?: PublicationMediaType;
  video?: PersistedVideoAttachment | null;
  imageSet?: ImageSet | null;
  onAssetsMayBeInUse?: () => void;
  ctaContext?: PublicationCtaContext;
}) {
  const { userId, publicationId, channel, previousExternalId, publication, eventPayload, nextPost, imageSet } = params;
  const markAssetsMayBeInUse = () => params.onAssetsMayBeInUse?.();
  if (channel === "threads" || channel === "instagram") {
    const row = await getLatestIntegrationRow(userId, channel, channel, channel, "id,user_id,provider,source,product,status,resource_id,access_token_enc,resource_label,meta,expires_at");
    const direct = channel === "threads" || resolveInstagramAuthMode(asRecord(row).meta) === "instagram_login";
    if (direct) {
      if (!(await isMetaChannelPilotEnabledForAccount(supabaseAdmin, userId))) throw new Error("Ce canal est réservé aux comptes ADMIN.");
      await ensureMetaDirectAccessToken(supabaseAdmin, asRecord(row));
    }
  }

  const { actorAuthUserId, snapchatAccess } = params;
  const [publicationStates, bubbleAccess] = await Promise.all([
    getChannelConnectionStates(supabaseAdmin, userId, undefined, { actorAuthUserId }),
    getAppBubbleAccessMapForUser(supabaseAdmin, userId, snapchatAccess),
  ]);
  const channelLabel = CHANNEL_LABELS[channel];
  if (!isBubbleEnabled(bubbleAccess, CHANNEL_BUBBLE_KEYS[channel], snapchatAccess)) {
    throw new Error(`${channelLabel} est désactivé dans Bubble Access.`);
  }

  const officialState = channel === "site_web"
      ? publicationStates.site_web
      : channel === "inr_search"
        ? publicationStates.inr_search
        : publicationStates[channel];
  if (channel === "gmb") {
    const businessValidationBlock = getGmbPublicationStateBlock(officialState);
    if (businessValidationBlock) throw businessValidationBlock;
  }
  const officiallyConnected = channel === "site_web"
    ? officialState.connected === true
    : isOfficialPublicationChannelConnected(officialState);
  if (!officiallyConnected) {
    const reconnectRequired = "connection_status" in officialState
      && publicationChannelRequiresReconnect(officialState);
    throw new Error(
      reconnectRequired
        ? `${channelLabel} à reconnecter. Rendez-vous dans Canaux.`
        : `${channelLabel} à connecter. Rendez-vous dans Canaux.`,
    );
  }

  const mediaType = params.mediaType || getEventPublicationMediaType(eventPayload, publication, channel);
  const video = params.video || getPublicationVideo(eventPayload, publication, channel);
  const isVideoPublication = mediaType === "video";
  const videoUrl = String(video?.publicUrl || video?.url || "").trim();
  if (isVideoPublication && (!video || !videoUrl)) {
    throw new Error(
      "La vidéo prévue pour ce canal est introuvable ou inaccessible. Le texte n’a pas été publié à sa place.",
    );
  }
  const resolvedImageSet = imageSet ?? getChannelImageSet(eventPayload, publication, channel);
  const images = resolvedImageSet.images;
  const socialFeedImageUrls = resolvedImageSet.socialFeedPublishableUrls.length ? resolvedImageSet.socialFeedPublishableUrls : images;
  const instagramImageSelection = channel === "instagram" && !isVideoPublication
    ? getInstagramImageSelection(resolvedImageSet)
    : {
        urls: resolvedImageSet.instagramPublishableUrls.length
          ? resolvedImageSet.instagramPublishableUrls
          : images,
        expectedCount: images.filter(Boolean).slice(0, 10).length,
      };
  const instagramImageUrls = instagramImageSelection.urls;
  const siteCardImageUrls = resolvedImageSet.siteCardPublishableUrls.length ? resolvedImageSet.siteCardPublishableUrls : socialFeedImageUrls;
  // A partial derivative list can start at image 2 if image 1 failed to
  // prepare. Only trust a complete ordered list, otherwise repair source 1.
  const gmbImageUrls = (
    resolvedImageSet.gmbPublishableUrls.length &&
    (!images.length || resolvedImageSet.gmbPublishableUrls.length === images.length)
      ? resolvedImageSet.gmbPublishableUrls
      : images
  ).slice(0, 1).filter(Boolean);

  const { websiteUrl, phone, siteWebUrl, proSettings } = params.ctaContext ?? await loadPublicationCtaContext(userId, channel);

  const canonMessage = buildBoosterMessage(channel, nextPost, { websiteUrl, phone });

  if (channel === "inr_search") {
    const provisioned = await ensureSystemManagedInrSearch(supabaseAdmin, userId);
    const slug = String(provisioned.inrSearch?.publishedSlug || provisioned.inrSearch?.slug || "").trim();
    const publicStatus = await getInrSearchPublicStatus(slug);
    if (!publicStatus.published) {
      throw new Error("La page iNr’Search n’est pas disponible. Vérifiez Bubble Access et les informations du profil.");
    }
    revalidateInrSearchPublicRoutes(slug);
    await notifyInrSearchIndexing(slug);
    return {
      externalId: previousExternalId || publicationId || randomUUID(),
      status: "delivered",
      error: null,
      externalUrl: publicStatus.publicUrl,
    };
  }

  if (channel === "site_web") {
    const siteImages = isVideoPublication
      ? []
      : siteCardImageUrls.length
        ? siteCardImageUrls
        : images;
    const expectedSiteImages = isVideoPublication
      ? 0
      : getExpectedImageCount(resolvedImageSet);
    const siteImageWarning = getImagePublicationWarning({
      channelLabel: WEBSITE_RECEIPT_SUBJECT,
      expectedCount: expectedSiteImages,
      publishedCount: siteImages.length,
    });
    const siteAttachments = (resolvedImageSet.editableAttachments || []).slice(
      0,
      siteImages.length,
    );
    const siteImageKeys = siteAttachments.map((attachment) => attachment.imageKey);
    const siteImageInteractions = buildSiteImageInteractionMetadata(
      siteAttachments,
      siteImageKeys,
      siteImages.length,
    );
    const siteImageOverlays = Array.from(
      { length: siteImages.length },
      (_, index) => {
        const attachment = siteAttachments[index];
        const overlay = normalizeImageOverlay(
          asRecord(attachment?.transform).overlay,
        );
        return overlay
          ? { imageKey: String(attachment?.imageKey || "").trim() || null, overlay }
          : null;
      },
    );
    const imageMediaMetadata: JsonRecord = {
      ...asRecord(publication.media_metadata),
      publication_id: publicationId,
    };
    delete imageMediaMetadata.imageInteractions;
    delete imageMediaMetadata.image_interactions;
    delete imageMediaMetadata.imageOverlays;
    delete imageMediaMetadata.image_overlays;
    if (siteImageInteractions.some(Boolean)) {
      imageMediaMetadata.imageInteractions = siteImageInteractions;
    }
    if (siteImageOverlays.some(Boolean)) {
      // Keep index holes so a retained legacy overlay cannot move to a
      // different image after an iNrSend edit.
      imageMediaMetadata.imageOverlays = siteImageOverlays;
    }
    // The database write may commit even if its response is lost. From this
    // exact point, the new image URLs must be treated as referenced.
    markAssetsMayBeInUse();
    const updatedArticles = await updateSiteWebPublicationArticles(supabaseAdmin, {
      userId, publicationId: String(publicationId || ""),
      patch: {
        title: nextPost.title,
        content: nextPost.content,
        cta: buildCtaTextForChannel(channel, nextPost, { websiteUrl, phone }),
        hashtags: nextPost.hashtags,
        images: siteImages,
        ...(isVideoPublication && video
          ? {
              media_type: "video",
              video_url: video.publicUrl,
              video_path: video.storagePath,
              video_mime: video.type,
              video_size: video.size,
              video_duration_seconds: video.duration,
              video_thumbnail_url: video.thumbnailUrl,
              media_metadata: { video, publication_id: publicationId },
            }
          : siteWebImageMediaPatch(String(publicationId || ""), imageMediaMetadata)),
      },
    });
    const updatedPrimaryArticle = primarySiteWebArticle(updatedArticles as JsonRecord[], siteWebUrl);
    return {
      externalId: String(updatedPrimaryArticle?.id || "") || null,
      externalIds: updatedArticles.map((article) => String(article.id)),
      status: "delivered",
      error: null,
      warning: siteImageWarning?.code || null,
      warningMessage: siteImageWarning?.message || null,
      imageCount: siteImages.length,
      expectedImageCount: expectedSiteImages,
    };
  }

  if (channel === "bluesky" || channel === "snapchat" || channel === "dailymotion") {
    if (previousExternalId) throw new Error("Une publication déjà envoyée ne peut pas être modifiée sur ce canal.");
    const original = asRecord(asRecord(eventPayload.results)[channel]);
    if (original.ok !== false || original.code === "provider_status_unknown" || original.outcome_unknown === true || original.pending === true)
      throw new Error("Vérifiez la publication sur le canal avant toute nouvelle tentative.");
    const format = (eventPayload.snapchatMode || original.snapchat_mode) === "spotlight" ? "spotlight" : "story";
    const mediaUrls = isVideoPublication ? [videoUrl] : socialFeedImageUrls;
    if (!isVideoPublication && images.length > mediaUrls.length) throw new Error("Certaines images sont indisponibles.");
    const input: import("@/lib/premiumSocialTypes").PremiumSocialPublishInput = {
      language: await (await import("@/lib/premiumSocialAccess")).premiumPublicationLanguage(userId, eventPayload.socialLanguage).catch(() => undefined),
      accountId: userId, text: channel === "snapchat" ? String(nextPost.content || "").trim() : buildBoosterMessage(channel, nextPost, { websiteUrl, phone }),
      mediaKind: isVideoPublication ? "video" : mediaUrls.length ? "image" : "none",
      mediaUrls, idempotencyKey: [publicationId, channel].join(":"),
      ...(channel === "dailymotion" ? { title: String(nextPost.title || "").trim(), dailymotionForKids: typeof eventPayload.dailymotionForKids === "boolean" ? eventPayload.dailymotionForKids : undefined } : {}),
      ...(channel === "snapchat" ? { format, link: nextPost.ctaMode === "website" ? nextPost.ctaUrl || websiteUrl || undefined : undefined } : {}),
    };
    const failure = (await import("@/lib/premiumSocialPolicy")).validatePremiumSocialPost(channel, input);
    if (failure) throw new Error("Vérifiez les limites de texte et de médias du canal.");
    markAssetsMayBeInUse();
    const result = channel === "dailymotion"
      ? await (await import("@/lib/dailymotion")).publishDailymotion(input)
      : channel === "bluesky"
      ? await (await import("@/lib/bluesky")).publishBluesky(input)
      : await (await import("@/lib/snapchat")).publishSnapchat(input);
    if (!result.externalId) throw Object.assign(new Error("Envoi non confirmé par la plateforme."), { code: channel + "_publication_unconfirmed" });
    if ((channel === "dailymotion" || channel === "snapchat" && format === "spotlight") && result.status === "processing") return {
      externalId: result.externalId, status: "processing", pending: true, error: null,
      socialMeta: { external_url: result.url || null, status: "processing", pending: true, retryable: false, code: null,
        ...(channel === "snapchat" ? { snapchat_mode: format } : {}) },
    };
    if (result.status === "processing") throw new Error("Envoi non confirmé par la plateforme.");
    return { externalId: result.externalId, status: "delivered", error: null,
      socialMeta: { external_url: result.url || null, ...(channel === "snapchat" ? { snapchat_mode: format } : {}) } };
  }

  if (channel === "threads") {
    if (previousExternalId) throw new Error(THREADS_EDIT_UNSUPPORTED_MESSAGE);
    if (!(await isMetaChannelPilotEnabledForAccount(supabaseAdmin, userId))) throw new Error("Threads est réservé aux comptes ADMIN.");
    const channelResult = asRecord(asRecord(eventPayload.results).threads);
    const savedMode = channelResult.threads_publication_mode ?? asRecord(channelResult.threads_checkpoint).publicationMode;
    const settings = parseThreadsPublicationSettings(eventPayload.threadsPublicationSettings ?? (savedMode ? { mode: savedMode } : undefined));
    const preferences = await loadThreadsPublicationPreferences(supabaseAdmin, userId);
    const modeFailure = getThreadsPublicationModeFailure({ mode: settings.mode, preferences });
    if (modeFailure) throw Object.assign(new Error(modeFailure.error), { code: modeFailure.code });
    const row = await getLatestIntegrationRow(userId, "threads", "threads", "threads", "id,user_id,provider,source,product,status,resource_id,access_token_enc,resource_label,meta,expires_at");
    const integration = asRecord(row);
    const accessToken = await ensureMetaDirectAccessToken(supabaseAdmin, integration);
    markAssetsMayBeInUse();
    const response = await threadsPublish({
      userId: String(integration.resource_id || ""), accessToken, publicationMode: settings.mode,
      text: buildBoosterThreadsPostText(nextPost, { websiteUrl, phone }),
      media: settings.mode === "ghost" ? [] : isVideoPublication ? [{ type: "VIDEO", url: videoUrl, sourceIdentity: buildThreadsMediaSourceIdentity({ bucket: video?.bucket, storagePath: video?.storagePath }) }] : socialFeedImageUrls.filter(Boolean).map((url) => ({ type: "IMAGE", url })),
      checkpoint: asRecord(asRecord(eventPayload.results).threads).threads_checkpoint,
      onCheckpoint: async (checkpoint) => {
        eventPayload.results = { ...asRecord(eventPayload.results), threads: { ...asRecord(asRecord(eventPayload.results).threads), threads_checkpoint: checkpoint, threads_publication_mode: settings.mode, is_ghost_post: settings.mode === "ghost" } };
        await persistEventPayload(userId, String(publicationId || ""), eventPayload);
      },
    });
    if (!response.ok) {
      if (response.retryable && response.checkpoint) return { externalId: null, status: "processing", error: null, pending: true, threadsMeta: { threads_checkpoint: response.checkpoint, threads_publication_mode: settings.mode, is_ghost_post: settings.mode === "ghost", pending: true, code: response.code } };
      throw new Error(response.error);
    }
    return { externalId: response.postId, status: "delivered", error: null, threadsMeta: { threads_checkpoint: response.checkpoint, threads_media_type: response.mediaType, threads_publication_mode: response.publicationMode, is_ghost_post: response.publicationMode === "ghost" } };
  }

  const [fbRow, gmbRow, igRow, liRow] = await Promise.all([
    getLatestIntegrationRow(userId, "facebook", "facebook", "facebook", "status,resource_id,access_token_enc,meta,expires_at"),
    getLatestIntegrationRow(userId, "google", "gmb", "gmb", "status,resource_id,meta,expires_at"),
    getLatestIntegrationRow(userId, "instagram", "instagram", "instagram", "id,user_id,provider,source,product,status,resource_id,access_token_enc,resource_label,meta,expires_at"),
    getLatestIntegrationRow(userId, "linkedin", "linkedin", "linkedin", "status,resource_id,access_token_enc,meta,expires_at"),
  ]);

  if (channel === "facebook") {
    const fb = asRecord(fbRow);
    const pageId = String(fb.resource_id ?? "");
    const pageToken = tryDecryptToken(String(fb.access_token_enc ?? "")) || "";
    if (!pageId || !pageToken) {
      const facebookUserError = "Facebook à connecter. Rendez-vous dans Canaux.";
      logPublishChannelFailure({
        route: "inrsend_publication_channel_action",
        channel: "facebook",
        userId,
        publicationId: publicationId || null,
        stage: "precheck",
        error: "not_connected",
        userMessage: facebookUserError,
      });
      throw new Error(facebookUserError);
    }

    const refuseQuota = async (seconds: number): Promise<never> => {
      await facebookPageQuota(userId, pageId).remember(seconds);
      throw new FacebookPageQuotaError(seconds);
    };
    if (isVideoPublication && videoUrl) {
      markAssetsMayBeInUse();
      const resp = await facebookPublishVideoToPage({
        pageId,
        pageAccessToken: pageToken,
        description: canonMessage,
        videoUrl,
        title: nextPost.title || undefined,
      });
      if (!resp.ok) {
        if (resp.code === "facebook_page_rate_limited" && resp.retryAfterSeconds) return refuseQuota(resp.retryAfterSeconds);
        const facebookUserError = getPublishChannelUserMessage("facebook", resp.error);
        logPublishChannelFailure({
          route: "inrsend_publication_channel_action",
          channel: "facebook",
          userId,
          publicationId: publicationId || null,
          stage: "publish_video",
          error: resp.error,
          userMessage: facebookUserError,
          diagnostics: resp,
        });
        throw new Error(facebookUserError);
      }
      if (previousExternalId && previousExternalId !== resp.postId) {
        await deleteFacebookPost(previousExternalId, pageToken, pageId).catch((error) => {
          console.warn("[inrsend] previous Facebook post cleanup failed", {
            previousExternalId,
            message: error instanceof Error ? error.message : String(error || ""),
          });
        });
      }
      return {
        externalId: resp.postId,
        status: "delivered",
        error: null,
        warning: null,
        warningMessage: null,
      };
    }

    const currentImageSet = getChannelImageSet(eventPayload, publication, channel);
    const facebookImagesChanged = !areImageListsEqual(currentImageSet.images, resolvedImageSet.images);

    if (previousExternalId && !facebookImagesChanged) {
      try {
        if (await updateFacebookPost(previousExternalId, pageToken, canonMessage)) {
          return { externalId: previousExternalId, status: "delivered", error: null };
        }
      } catch (error) {
        if (error instanceof FacebookPageQuotaError) return refuseQuota(error.retryAfterSeconds);
        throw error;
      }
    }

    markAssetsMayBeInUse();
    const resp = await facebookPublishToPage({ pageId, pageAccessToken: pageToken, message: canonMessage, imageUrls: socialFeedImageUrls });
    if (!resp.ok) {
      if (resp.code === "facebook_page_rate_limited" && resp.retryAfterSeconds) return refuseQuota(resp.retryAfterSeconds);
      const facebookUserError = getPublishChannelUserMessage("facebook", resp.error);
      logPublishChannelFailure({
        route: "inrsend_publication_channel_action",
        channel: "facebook",
        userId,
        publicationId: publicationId || null,
        stage: "publish",
        error: resp.error,
        userMessage: facebookUserError,
        diagnostics: resp,
      });
      throw new Error(facebookUserError);
    }
    if (previousExternalId && previousExternalId !== resp.postId) {
      await deleteFacebookPost(previousExternalId, pageToken, pageId).catch((error) => {
        console.warn("[inrsend] previous Facebook post cleanup failed", {
          previousExternalId,
          message: error instanceof Error ? error.message : String(error || ""),
        });
      });
    }
    const expectedFacebookImageCount = getExpectedImageCount(resolvedImageSet);
    const facebookWarning = getImagePublicationWarning({
      channelLabel: "Facebook",
      expectedCount: Math.max(
        expectedFacebookImageCount,
        socialFeedImageUrls.length,
      ),
      publishedCount: Number(resp.uploadedImages || 0),
    });
    return {
      externalId: resp.postId,
      status: "delivered",
      error: null,
      warning: facebookWarning?.code || null,
      warningMessage: facebookWarning?.message || null,
      imageCount: Number(resp.uploadedImages || 0),
      expectedImageCount: Math.max(
        expectedFacebookImageCount,
        socialFeedImageUrls.length,
      ),
    };
  }

  if (channel === "instagram") {
    // Validate the complete caption before deleting any previous Instagram post.
    const caption = buildBoosterInstagramCaption(nextPost, { websiteUrl, phone });
    const ig = asRecord(igRow);
    const igUserId = String(ig.resource_id ?? "");
    const igAuthMode = resolveInstagramAuthMode(ig.meta);
    const igToken = igAuthMode === "instagram_login" ? await ensureMetaDirectAccessToken(supabaseAdmin, ig) : tryDecryptToken(String(ig.access_token_enc ?? "")) || "";
    if (igAuthMode === "instagram_login") ig.access_token_enc = encryptToken(igToken);
    if (!igUserId || !igToken) {
      const instagramUserError = "Instagram à connecter. Rendez-vous dans Canaux.";
      logPublishChannelFailure({
        route: "inrsend_publication_channel_action",
        channel: "instagram",
        userId,
        publicationId: publicationId || null,
        stage: "precheck",
        error: "not_connected",
        userMessage: instagramUserError,
      });
      throw new Error(instagramUserError);
    }
    let previousDeleteResult: InstagramDeleteResult | null = null;
    if (isVideoPublication && videoUrl) {
      if (previousExternalId) {
        previousDeleteResult = await deleteInstagramMediaWithFallback(previousExternalId, { igRow, fbRow, channelResult: asRecord(asRecord(eventPayload.results).instagram), allowLocalFallback: true });
        await logInstagramAction({
          userId,
          publicationId: publicationId || null,
          action: "replace",
          externalId: previousExternalId,
          result: previousDeleteResult as unknown as JsonRecord,
        });
      }
      const instagramTokenCandidates = buildInstagramDeleteTokenCandidates([
        { sourceLabel: "instagram", row: igRow },
        { sourceLabel: "facebook", row: fbRow },
      ]).map((candidate) => ({ source: candidate.source, accessToken: candidate.token }));
      markAssetsMayBeInUse();
      const resp = await instagramPublishVideoWithTokenFallback({
        authMode: igAuthMode,
        igUserId,
        accessToken: igToken,
        tokenCandidates: instagramTokenCandidates,
        caption,
        videoUrl,
      });
      if (!resp.ok) {
        const instagramUserError = (isInstagramAuthorizationErrorResult(resp) || isInstagramAuthorizationLikeMessage(`instagram ${resp.error}`))
          ? INSTAGRAM_RECONNECT_USER_MESSAGE
          : getPublishChannelUserMessage("instagram", resp.error, "La publication Instagram a échoué.");
        logPublishChannelFailure({
          route: "inrsend_publication_channel_action",
          channel: "instagram",
          userId,
          publicationId: publicationId || null,
          stage: "publish_video",
          error: resp.error,
          userMessage: instagramUserError,
          diagnostics: resp,
        });
        throw new Error(instagramUserError);
      }
      return {
        externalId: resp.mediaId,
        status: "delivered",
        error: previousDeleteResult && !previousDeleteResult.ok
          ? "Nouvelle version publiée. Instagram n’a pas confirmé la suppression automatique de l’ancien post."
          : null,
        instagramMeta: {
          instagram_media_type: resp.mediaType,
          instagram_parent_media_id: resp.parentMediaId || resp.mediaId,
          instagram_child_media_ids: resp.childMediaIds || resp.childContainerIds || [],
          instagram_delete_previous_result: previousDeleteResult || null,
        },
      };
    }

    const instagramImages = instagramImageUrls.filter(Boolean).slice(0, 10);
    if (!instagramImages.length) throw new Error("Instagram nécessite au moins 1 image.");
    if (previousExternalId) {
      previousDeleteResult = await deleteInstagramMediaWithFallback(previousExternalId, { igRow, fbRow, channelResult: asRecord(asRecord(eventPayload.results).instagram), allowLocalFallback: true });
      await logInstagramAction({
        userId,
        publicationId: publicationId || null,
        action: "replace",
        externalId: previousExternalId,
        result: previousDeleteResult as unknown as JsonRecord,
      });
    }
    const instagramTokenCandidates = buildInstagramDeleteTokenCandidates([
      { sourceLabel: "instagram", row: igRow },
      { sourceLabel: "facebook", row: fbRow },
    ]).map((candidate) => ({ source: candidate.source, accessToken: candidate.token }));
    markAssetsMayBeInUse();
    const resp = await instagramPublishImagesBestEffortWithTokenFallback({
      authMode: igAuthMode,
      igUserId,
      accessToken: igToken,
      tokenCandidates: instagramTokenCandidates,
      caption,
      imageUrls: instagramImages,
    });
    if (!resp.ok) {
      const instagramUserError = (isInstagramAuthorizationErrorResult(resp) || isInstagramAuthorizationLikeMessage(`instagram ${resp.error}`))
        ? INSTAGRAM_RECONNECT_USER_MESSAGE
        : getPublishChannelUserMessage("instagram", resp.error, "La publication Instagram a échoué.");
      logPublishChannelFailure({
        route: "inrsend_publication_channel_action",
        channel: "instagram",
        userId,
        publicationId: publicationId || null,
        stage: "publish",
        error: resp.error,
        userMessage: instagramUserError,
        diagnostics: resp,
      });
      throw new Error(instagramUserError);
    }
    const instagramWarning = getInstagramPartialImagesWarning({
      expectedCount: instagramImageSelection.expectedCount,
      publishedCount: resp.publishedImageCount,
    });
    return {
      externalId: resp.mediaId,
      status: "delivered",
      error: previousDeleteResult && !previousDeleteResult.ok
        ? "Nouvelle version publiée. Instagram n’a pas confirmé la suppression automatique de l’ancien post."
        : null,
      warning: instagramWarning?.code || null,
      warningMessage: instagramWarning?.message || null,
      instagramMeta: {
        instagram_media_type: resp.mediaType,
        instagram_parent_media_id: resp.parentMediaId || resp.mediaId,
        instagram_child_media_ids: resp.childMediaIds || resp.childContainerIds || [],
        instagram_expected_image_count:
          instagramWarning?.expectedCount || instagramImageSelection.expectedCount,
        instagram_published_image_count: resp.publishedImageCount,
        instagram_carousel_fallback_used: resp.carouselFallbackUsed,
        instagram_delete_previous_result: previousDeleteResult || null,
      },
    };
  }

  if (channel === "linkedin") {
    const li = asRecord(liRow);
    const auth = await getLinkedInAccessToken({ userId });
    const accessToken = auth.accessToken || "";
    const liMeta = asRecord(li.meta);
    const linkedinSettings = asRecord(proSettings.linkedin);
    const shouldShareLinkedInPageToProfile =
      linkedinSettings.shareToPersonalProfile === true ||
      linkedinSettings.shareToPersonalProfile === "true" ||
      linkedinSettings.autoShareToPersonalProfile === true ||
      linkedinSettings.autoShareToPersonalProfile === "true";
    const rawAuthorUrn = auth.authorUrn || String(li.resource_id ?? "");
    const memberAuthorUrn = rawAuthorUrn.startsWith("urn:li:person:") ? rawAuthorUrn : "";
    const selectedOrgId = String(liMeta.org_id || "").trim();
    const organizationAuthorUrn = auth.orgUrn || String(liMeta.org_urn || "") || (selectedOrgId ? `urn:li:organization:${selectedOrgId}` : "");
    const authorUrn = organizationAuthorUrn || memberAuthorUrn;
    if (!accessToken || !authorUrn) {
      const linkedInRawError = auth.error || "not_connected";
      const linkedInUserError = getPublishChannelUserMessage("linkedin", linkedInRawError, "LinkedIn à connecter. Rendez-vous dans Canaux.");
      logPublishChannelFailure({
        route: "inrsend_publication_channel_action",
        channel: "linkedin",
        userId,
        publicationId: publicationId || null,
        stage: "precheck",
        error: linkedInRawError,
        userMessage: linkedInUserError,
        diagnostics: { refreshTokenPresent: auth.refreshTokenPresent, refreshed: auth.refreshed, canReconnectSilently: auth.canReconnectSilently },
      });
      throw new Error(linkedInUserError);
    }
    const linkedInImages = socialFeedImageUrls.filter(Boolean).slice(0, 20);
    const linkedInLandingPageUrl =
      getBoosterCtaDestinationUrlForChannel("linkedin", nextPost, {
        websiteUrl,
        phone,
      }) || undefined;
    const linkedInMediaMessage = buildBoosterNativeDestinationMessage(
      "linkedin",
      nextPost,
      { websiteUrl, phone },
    );
    const expectedLinkedInImageCount = isVideoPublication
      ? 0
      : getExpectedImageCount(resolvedImageSet, 20);
    let linkedInWarning: { code: string; message: string } | null = null;
    let resp: Awaited<ReturnType<typeof linkedinPublishText>>;
    if (isVideoPublication && videoUrl) {
      markAssetsMayBeInUse();
      resp = await linkedinPublishVideo({
        accessToken,
        authorUrn,
        text: linkedInMediaMessage,
        videoUrl,
        title: nextPost.title || undefined,
        landingPageUrl: linkedInLandingPageUrl,
      });
    } else if (linkedInImages.length > 1) {
      markAssetsMayBeInUse();
      resp = await linkedinPublishMultiImage({
        accessToken,
        authorUrn,
        text: linkedInMediaMessage,
        imageUrls: linkedInImages,
        title: nextPost.title || undefined,
        landingPageUrl: linkedInLandingPageUrl,
      });
    } else if (linkedInImages[0]) {
      markAssetsMayBeInUse();
      resp = await linkedinPublishImage({
        accessToken,
        authorUrn,
        text: linkedInMediaMessage,
        imageUrl: linkedInImages[0],
        title: nextPost.title || undefined,
        landingPageUrl: linkedInLandingPageUrl,
      });
    } else {
      resp = await linkedinPublishText({ accessToken, authorUrn, text: canonMessage });
    }

    if (
      !resp.ok &&
      !isVideoPublication &&
      linkedInImages.length > 0 &&
      resp.safeTextFallback === true
    ) {
      const mediaResp = resp;
      const fallbackResp = await linkedinPublishText({ accessToken, authorUrn, text: canonMessage });
      if (fallbackResp.ok) {
        resp = {
          ...fallbackResp,
          requestedImageCount:
            mediaResp.requestedImageCount || linkedInImages.length,
          publishedImageCount: 0,
          failedImageCount:
            mediaResp.failedImageCount || linkedInImages.length,
          diagnostics: {
            mediaPublishError: mediaResp.error,
            mediaPublishDiagnostics: mediaResp.diagnostics,
            fallback: "text_only",
          },
        };
      }
    }
    if (!resp.ok) {
      const linkedInUserError = getPublishChannelUserMessage("linkedin", resp.error);
      logPublishChannelFailure({
        route: "inrsend_publication_channel_action",
        channel: "linkedin",
        userId,
        publicationId: publicationId || null,
        stage: "publish",
        error: resp.error,
        userMessage: linkedInUserError,
        diagnostics: resp,
      });
      throw new Error(linkedInUserError);
    }
    if (!isVideoPublication) {
      linkedInWarning = getImagePublicationWarning({
        channelLabel: "LinkedIn",
        expectedCount: Math.max(
          expectedLinkedInImageCount,
          linkedInImages.length,
        ),
        publishedCount: Number(
          resp.publishedImageCount ?? linkedInImages.length,
        ),
      });
    }
    if (previousExternalId && previousExternalId !== resp.postUrn) {
      await deleteLinkedInPost(previousExternalId, accessToken).catch((error) => {
        console.warn("[inrsend] previous LinkedIn post cleanup failed", {
          previousExternalId,
          message: error instanceof Error ? error.message : String(error || ""),
        });
      });
    }
    let linkedInPersonalShareUrn: string | null = null;
    const canSharePagePostToProfile = Boolean(
      shouldShareLinkedInPageToProfile &&
        organizationAuthorUrn &&
        memberAuthorUrn &&
        resp.postUrn,
    );

    if (canSharePagePostToProfile) {
      const shareResp = await linkedinResharePost({
        accessToken,
        authorUrn: memberAuthorUrn,
        parentPostUrn: String(resp.postUrn),
      });
      if (shareResp.ok) {
        linkedInPersonalShareUrn = shareResp.postUrn || null;
      } else {
        logPublishChannelFailure({
          route: "inrsend_publication_channel_action",
          channel: "linkedin",
          userId,
          publicationId: publicationId || null,
          stage: "share_to_profile",
          error: shareResp.error,
          userMessage: "Publié sur la page LinkedIn. Le partage sur le profil personnel a échoué.",
          diagnostics: shareResp,
        });
      }
    }

    return {
      externalId: resp.postUrn || null,
      status: "delivered",
      error: null,
      warning: linkedInWarning?.code || null,
      warningMessage: linkedInWarning?.message || null,
      imageCount: isVideoPublication
        ? 0
        : Number(resp.publishedImageCount ?? linkedInImages.length),
      expectedImageCount: isVideoPublication
        ? 0
        : Math.max(expectedLinkedInImageCount, linkedInImages.length),
      linkedinPersonalShareId: linkedInPersonalShareUrn,
    };
  }

  if (channel === "gmb") {
    const gmb = asRecord(gmbRow);
    const gmbState = publicationStates.gmb;
    const accountName = String(gmbState.account_name || "").trim();
    const locationName = String(gmbState.resource_id || "").trim();
    if (!isOfficialPublicationChannelConnected(gmbState) || !accountName || !locationName) {
      const gmbUserError = "Google Business à connecter. Rendez-vous dans Canaux.";
      logPublishChannelFailure({
        route: "inrsend_publication_channel_action",
        channel: "gmb",
        userId,
        publicationId: publicationId || null,
        stage: "precheck",
        error: "not_connected",
        userMessage: gmbUserError,
        diagnostics: {
          official_connected: gmbState.connected,
          connection_status: gmbState.connection_status,
          requires_update: gmbState.requiresUpdate,
          raw_status: String(gmb.status || "") || null,
          has_location: Boolean(locationName),
          has_account: Boolean(accountName),
        },
      });
      throw new Error(gmbUserError);
    }
    const token = await getGmbToken({
      supabase: supabaseAdmin,
      userId,
      purpose: "publication",
      accountName,
      locationName,
    });
    if (!token?.accessToken) {
      const gmbUserError = getPublishChannelUserMessage("gmb", "token expired");
      logPublishChannelFailure({
        route: "inrsend_publication_channel_action",
        channel: "gmb",
        userId,
        publicationId: publicationId || null,
        stage: "token",
        error: "missing_or_expired_token",
        userMessage: gmbUserError,
      });
      throw new Error(gmbUserError);
    }
    try {
      let gmbWarning: { code: string; message: string } | null = null;
      let gmbMediaRepaired = false;
      let patchFallbackReason: string | null = null;
      const gmbSummary = buildBoosterGmbSummary(nextPost, { websiteUrl, phone });
      const gmbCallToAction = getBoosterGmbCallToAction(nextPost, { websiteUrl, phone });
      const currentImageSet = getChannelImageSet(eventPayload, publication, channel);
      const currentMediaType = getEventPublicationMediaType(eventPayload, publication, channel);
      const currentVideo = getPublicationVideo(eventPayload, publication, channel);
      const currentVideoUrl = String(currentVideo?.publicUrl || currentVideo?.url || "").trim();
      const previousGmbResult = asRecord(asRecord(eventPayload.results).gmb);
      const previousWarningText = String(
        previousGmbResult.warning || previousGmbResult.warning_message || "",
      ).toLowerCase();
      const previousPostMissedMedia =
        previousWarningText.includes("without_image") ||
        previousWarningText.includes("without_media") ||
        previousWarningText.includes("sans image");
      const mediaChanged = currentMediaType !== mediaType || (
        isVideoPublication
          ? currentVideoUrl !== videoUrl
          : !areImageListsEqual(currentImageSet.images.slice(0, 1), resolvedImageSet.images.slice(0, 1))
      );
      const mustRestorePreviousMedia =
        previousPostMissedMedia &&
        Boolean(isVideoPublication ? videoUrl : resolvedImageSet.images.length);

      // Text and CTA are officially editable in place on Google Business.
      // This avoids deleting a valid post just to change its wording.
      if (previousExternalId && !mediaChanged && !mustRestorePreviousMedia) {
        try {
          const patched = await gmbPatchLocalPost({
            accessToken: token.accessToken,
            localPostName: previousExternalId,
            summary: gmbSummary,
            languageCode: "fr-FR",
            callToAction: gmbCallToAction || null,
          });
          return {
            externalId: String(asRecord(patched).name || previousExternalId),
            status: "delivered",
            error: null,
            warning: null,
            warningMessage: null,
            updatedInPlace: true,
          };
        } catch (patchError: unknown) {
          if (isGoogleBusinessPostOutcomeUnknown(patchError)) throw patchError;
          patchFallbackReason = errorMessage(
            patchError,
            "mise à jour Google Business indisponible",
          );
          // A confirmed PATCH rejection can safely fall back to replacement.
          // The old post remains live until the replacement is fully created.
        }
      }

      const rawGmbVideoUrls = isVideoPublication && videoUrl ? [videoUrl] : [];
      let checkedImages = !isVideoPublication && gmbImageUrls.length
        ? await filterGoogleBusinessMediaUrls({ urls: gmbImageUrls, kind: "image" })
        : { acceptedUrls: [] as string[], rejected: [], probes: [] };
      const checkedVideos = isVideoPublication && rawGmbVideoUrls.length
        ? await filterGoogleBusinessMediaUrls({ urls: rawGmbVideoUrls, kind: "video" })
        : { acceptedUrls: [] as string[], rejected: [], probes: [] };
      let safeGmbImageUrls = checkedImages.acceptedUrls.slice(0, 1);
      const gmbVideoUrls = checkedVideos.acceptedUrls.slice(0, 1);
      const gmbRepairErrors: Array<{ index: number; reason: string }> = [];

      const rebuildGmbImages = async () => {
        const rebuilt = await rebuildGoogleBusinessImagesFromSources(
          userId,
          resolvedImageSet.images.slice(0, 1),
        );
        gmbRepairErrors.push(...rebuilt.errors);
        checkedImages = rebuilt.urls.length
          ? await filterGoogleBusinessMediaUrls({
              urls: rebuilt.urls,
              kind: "image",
            })
          : { acceptedUrls: [] as string[], rejected: [], probes: [] };
        return checkedImages.acceptedUrls.slice(0, 1);
      };

      if (
        !isVideoPublication &&
        resolvedImageSet.images.length > 0 &&
        !safeGmbImageUrls.length
      ) {
        const rebuiltUrls = await rebuildGmbImages();
        if (rebuiltUrls.length >= safeGmbImageUrls.length) {
          safeGmbImageUrls = rebuiltUrls;
          resolvedImageSet.gmbPublishableUrls = rebuiltUrls;
          gmbMediaRepaired = rebuiltUrls.length > 0;
        }
      }

      if (
        !isVideoPublication &&
        resolvedImageSet.images.length > 0 &&
        !safeGmbImageUrls.length
      ) {
        const probeReason = describeGoogleBusinessMediaProbeFailures(
          checkedImages.probes,
        );
        const repairReason = gmbRepairErrors
          .map((entry) => `Média ${entry.index} : ${entry.reason}`)
          .join(" ");
        throw new Error(
          [
            "Google Business n’a reçu aucune image. iNrCy a reconverti les médias, mais aucune variante conforme et publiquement accessible n’a pu être préparée.",
            probeReason,
            repairReason,
          ].filter(Boolean).join(" ").slice(0, 1800),
        );
      }
      if (isVideoPublication && !gmbVideoUrls.length) {
        throw new Error(
          "La vidéo Google Business n’est plus accessible ou conforme. La publication texte n’a pas été envoyée à la place.",
        );
      }
      let resp: unknown = null;
      const publishGmb = (options?: { imageUrls?: string[]; withoutCta?: boolean }) => {
        markAssetsMayBeInUse();
        return gmbCreateLocalPost({
          accessToken: token.accessToken,
          accountName,
          locationName,
          summary: gmbSummary,
          imageUrls: !isVideoPublication && (options?.imageUrls || safeGmbImageUrls).length
            ? options?.imageUrls || safeGmbImageUrls
            : undefined,
          videoUrls: isVideoPublication && gmbVideoUrls.length ? gmbVideoUrls : undefined,
          languageCode: "fr-FR",
          callToAction: !options?.withoutCta && gmbCallToAction ? gmbCallToAction : undefined,
        });
      };

      try {
        resp = await publishGmb();
      } catch (gmbFirstError: unknown) {
        if (isGoogleBusinessPostOutcomeUnknown(gmbFirstError)) {
          throw gmbFirstError;
        }
        let lastGmbError: unknown = gmbFirstError;

        if (
          !isVideoPublication &&
          safeGmbImageUrls.length > 0 &&
          isGoogleBusinessMediaProviderError(gmbFirstError)
        ) {
          const rebuiltUrls = await rebuildGmbImages();
          if (rebuiltUrls.length) {
            safeGmbImageUrls = rebuiltUrls;
            resolvedImageSet.gmbPublishableUrls = rebuiltUrls;
            try {
              resp = await publishGmb({ imageUrls: rebuiltUrls });
              gmbMediaRepaired = true;
              lastGmbError = null;
            } catch (repairPublishError: unknown) {
              if (isGoogleBusinessPostOutcomeUnknown(repairPublishError)) {
                throw repairPublishError;
              }
              lastGmbError = repairPublishError;
            }
          }
        }

        // CTA may be removed as a last resort, never the supplied media.
        if (
          lastGmbError &&
          gmbCallToAction &&
          !isGoogleBusinessMediaProviderError(lastGmbError)
        ) {
          try {
            resp = await publishGmb({ withoutCta: true });
            gmbWarning = {
              code: "published_without_cta",
              message: GMB_WITHOUT_CTA_WARNING_MESSAGE,
            };
            lastGmbError = null;
          } catch (ctaError: unknown) {
            if (isGoogleBusinessPostOutcomeUnknown(ctaError)) throw ctaError;
            lastGmbError = ctaError;
          }
        }

        if (lastGmbError) {
          if (!isVideoPublication && isGoogleBusinessMediaProviderError(lastGmbError)) {
            const providerReason = errorMessage(
              lastGmbError,
              "refus du média",
            ).slice(0, 800);
            throw new Error(
              `Google Business a refusé l’image même après sa reconversion automatique. Motif Google : ${providerReason}`,
            );
          }
          throw lastGmbError;
        }
      }

      const nextExternalId = String(asRecord(resp).name ?? "") || null;
      if (!nextExternalId) {
        throw new Error(
          "Google Business n’a pas renvoyé l’identifiant de la publication créée.",
        );
      }

      // Safe replacement order: create and validate the new post first, then
      // remove the old one. A failed replacement can no longer destroy it.
      if (previousExternalId && previousExternalId !== nextExternalId) {
        try {
          await gmbDeleteLocalPost({
            localPostName: previousExternalId,
            accessToken: token.accessToken,
          });
        } catch (deletePreviousError) {
          const cleanupMessage =
            "La nouvelle publication Google Business est en ligne, mais l’ancienne n’a pas pu être supprimée automatiquement. Supprimez-la depuis Google Business pour éviter un doublon.";
          gmbWarning = {
            code: "gmb_previous_post_cleanup_failed",
            message: cleanupMessage,
          };
          logPublishChannelFailure({
            route: "inrsend_publication_channel_action",
            channel: "gmb",
            userId,
            publicationId: publicationId || null,
            stage: "delete_previous_after_replacement",
            error: deletePreviousError,
            userMessage: cleanupMessage,
            diagnostics: { previousExternalId, nextExternalId },
          });
        }
      }

      return {
        externalId: nextExternalId,
        status: "delivered",
        error: null,
        warning: gmbWarning?.code || null,
        warningMessage: gmbWarning?.message || null,
        mediaRepaired: gmbMediaRepaired,
        patchFallbackReason,
        mediaDiagnostics: {
          probes: toGoogleBusinessMediaProbeDiagnostics(checkedImages.probes),
          preparation_errors: gmbRepairErrors,
        },
      };
    } catch (gmbError: unknown) {
      const gmbUserError = getPublishChannelUserMessage("gmb", gmbError);
      logPublishChannelFailure({
        route: "inrsend_publication_channel_action",
        channel: "gmb",
        userId,
        publicationId: publicationId || null,
        stage: "publish",
        error: gmbError,
        userMessage: gmbUserError,
      });
      throw new Error(gmbUserError);
    }
  }

  if (channel === "tiktok") {
    throw new Error(TIKTOK_INRSEND_EXTERNAL_ACTION_MESSAGE);
  }

  if (channel === "x") {
    // Le PATCH est bloqué avant d'entrer ici. Ce garde maintient également un
    // contrat de retour strict si la fonction est appelée depuis un autre chemin.
    throw new Error(X_INRSEND_EDIT_UNSUPPORTED_MESSAGE);
  }

  if (channel === "pinterest") {
    const pinterestText = buildPinterestPublicationText(nextPost, { websiteUrl, phone });
    if (pinterestText.issues[0]) throw new PinterestTextValidationError(pinterestText.issues[0]);
    const { title: pinterestTitle, description } = pinterestText;
    const accessToken = await getPinterestAccessToken(userId);
    if (!accessToken) throw new Error("Pinterest à reconnecter. Rendez-vous dans Canaux.");
    if (!previousExternalId) throw new Error("Épingle Pinterest introuvable dans l’historique iNr’Send.");

    const channelResult = asRecord(asRecord(eventPayload.results).pinterest);
    const boardId = String(channelResult.board_id || "").trim();
    if (!boardId) throw new Error("Tableau Pinterest introuvable. Configurez Pinterest puis réessayez.");

    const link =
      getBoosterCtaDestinationUrlForChannel("pinterest", nextPost, {
        websiteUrl,
        phone,
      }) || null;

    if (isVideoPublication && videoUrl && video) {
      markAssetsMayBeInUse();
      const created = await createPinterestVideoPin({
        accessToken,
        userId,
        boardId,
        title: pinterestTitle || "Publication iNrCy",
        description,
        videoUrl,
        videoStoragePath: video.storagePath,
        videoMediaId: video.mediaId,
        videoBucket: video.bucket,
        videoSourceStoragePath:
          String(asRecord(video.sourceVideo).storagePath || "").trim() || null,
        videoSourceBucket:
          String(asRecord(video.sourceVideo).bucket || "").trim() || null,
        videoContentType: video.type,
        videoFileName: video.name,
        coverImageUrl: video.thumbnailUrl,
        coverStoragePath: video.thumbnailStoragePath,
        coverBucket: video.thumbnailBucket,
        link,
      });
      if (!created.id) {
        throw new Error(
          "Pinterest n'a pas renvoyé l’identifiant de la nouvelle épingle vidéo.",
        );
      }

      try {
        await deletePinterestPin(accessToken, previousExternalId);
      } catch (deleteOldError) {
        try {
          await deletePinterestPin(accessToken, created.id);
        } catch {
          // Rollback best effort : on conserve l’erreur originale, plus utile au pro.
        }
        throw deleteOldError;
      }

      return {
        externalId: created.id,
        status: "delivered",
        error: null,
        pinterestMeta: {
          board_id: boardId,
          external_url: created.url || null,
          media_type: "video",
          media_id: created.media_id || null,
          media_status: created.media_status || null,
          cover_image_url: created.cover_image_url || null,
        },
      };
    }

    const pinterestImageUrls = socialFeedImageUrls.filter(Boolean).slice(0, 5);
    const expectedPinterestImageCount = getExpectedImageCount(
      resolvedImageSet,
      5,
    );
    if (!pinterestImageUrls.length) throw new Error("Pinterest nécessite au moins 1 image.");
    const currentImageSet = getChannelImageSet(eventPayload, publication, channel);
    const currentPinterestImageUrls = (
      currentImageSet.socialFeedPublishableUrls.length
        ? currentImageSet.socialFeedPublishableUrls
        : currentImageSet.images
    ).filter(Boolean).slice(0, 5);
    const imageChanged = !areImageListsEqual(currentPinterestImageUrls, pinterestImageUrls);

    const replacePinterestPin = async (params: {
      imageUrls: string[];
      warning?: string | null;
      warningMessage?: string | null;
    }) => {
      markAssetsMayBeInUse();
      const created = await createPinterestImagePin({
        accessToken,
        userId,
        boardId,
        title: pinterestTitle || "Publication iNrCy",
        description,
        imageUrls: params.imageUrls,
        link,
      });
      if (!created.id) {
        throw new Error(
          "Pinterest n'a pas renvoyé l’identifiant de la nouvelle épingle.",
        );
      }

      const publishedImageCount = Number(
        created.prepared_image_count ??
          created.prepared_image_urls?.length ??
          params.imageUrls.length,
      );
      const partialImageWarning = getImagePublicationWarning({
        channelLabel: "Pinterest",
        expectedCount: Math.max(
          expectedPinterestImageCount,
          params.imageUrls.length,
          Number(created.requested_image_count || 0),
        ),
        publishedCount: publishedImageCount,
      });

      try {
        await deletePinterestPin(accessToken, previousExternalId);
      } catch (deleteOldError) {
        try {
          await deletePinterestPin(accessToken, created.id);
        } catch {
          // Rollback best effort : on conserve l’erreur originale, plus utile au pro.
        }
        throw deleteOldError;
      }

      return {
        externalId: created.id,
        status: "delivered",
        error: null,
        warning: partialImageWarning?.code || params.warning || null,
        warningMessage:
          [partialImageWarning?.message, params.warningMessage]
            .filter(Boolean)
            .join(" ") || null,
        pinterestMeta: {
          board_id: boardId,
          external_url: created.url || null,
          media_type: "image",
          image_count: publishedImageCount,
          expected_image_count: Math.max(
            expectedPinterestImageCount,
            params.imageUrls.length,
            Number(created.requested_image_count || 0),
          ),
          media_failures: created.rejected_images || [],
          images_harmonized: Boolean(created.images_harmonized),
          image_preparation_message: created.images_harmonized
            ? "Les images Pinterest ont été harmonisées automatiquement pour conserver un format identique."
            : null,
          target_width: created.target_width || null,
          target_height: created.target_height || null,
        },
      };
    };

    if (!imageChanged) {
      try {
        const updated = await updatePinterestPin({
          accessToken,
          pinId: previousExternalId,
          boardId,
          title: pinterestTitle || "Publication iNrCy",
          description,
          link,
        });
        const retainedImageCount =
          currentPinterestImageUrls.length || pinterestImageUrls.length;
        const retainedImageWarning = getImagePublicationWarning({
          channelLabel: "Pinterest",
          expectedCount: Math.max(
            expectedPinterestImageCount,
            retainedImageCount,
          ),
          publishedCount: retainedImageCount,
        });
        return {
          externalId: updated.id || previousExternalId,
          status: "delivered",
          error: null,
          warning: retainedImageWarning?.code || null,
          warningMessage: retainedImageWarning?.message || null,
          pinterestMeta: {
            board_id: boardId,
            external_url: updated.url || null,
            media_type: "image",
            image_count: retainedImageCount,
            expected_image_count: Math.max(
              expectedPinterestImageCount,
              retainedImageCount,
            ),
          },
        };
      } catch (updateError) {
        const canFallbackReplace = isPinterestPinEditRestrictedError(updateError);
        if (!canFallbackReplace) throw updateError;

        const stableExistingImageUrls = currentPinterestImageUrls.length
          ? currentPinterestImageUrls
          : pinterestImageUrls;
        return replacePinterestPin({
          imageUrls: stableExistingImageUrls,
          warning: "pinterest_pin_replaced",
          warningMessage:
            "Pinterest a remplacé l’épingle pour appliquer la modification. Son identifiant et ses statistiques repartent de zéro.",
        });
      }
    }

    return replacePinterestPin({ imageUrls: pinterestImageUrls });
  }

  throw new Error("Canal non supporté.");
}

async function removeChannelDelivery(params: {
  userId: string;
  publicationId?: string | null;
  channel: ChannelKey;
  previousExternalId?: string | null;
  eventPayload?: JsonRecord | null;
  deliveries?: unknown;
}) {
  const { userId, publicationId, channel, previousExternalId } = params;

  if (channel === "instagram") {
    const result = asRecord(asRecord(asRecord(params.eventPayload).results).instagram);
    if (previousExternalId || !canRemoveInstagramDraftLocally(result, params.deliveries)) throw new Error(INSTAGRAM_DELETE_UNSUPPORTED_MESSAGE);
    return;
  }

  if (channel === "tiktok") {
    throw new Error(TIKTOK_INRSEND_EXTERNAL_ACTION_MESSAGE);
  }

  if (channel === "inr_search") {
    const provisioned = await ensureSystemManagedInrSearch(supabaseAdmin, userId);
    const slug = String(provisioned.inrSearch?.publishedSlug || provisioned.inrSearch?.slug || "").trim();
    revalidateInrSearchPublicRoutes(slug);
    await notifyInrSearchIndexing(slug);
    return;
  }

  if (channel === "pinterest") {
    const accessToken = await getPinterestAccessToken(userId);
    if (!accessToken) throw new Error("Pinterest à reconnecter. Rendez-vous dans Canaux.");
    if (!previousExternalId) throw new Error("Épingle Pinterest introuvable dans l’historique iNr’Send.");
    await deletePinterestPin(accessToken, previousExternalId);
    return;
  }

  if (channel === "x") {
    const auth = await getXAccessToken({ userId });
    if (!auth.accessToken) {
      throw new Error(auth.error || "Votre compte X doit être reconnecté dans Canaux.");
    }
    if (!previousExternalId) {
      throw new Error("Publication X introuvable dans l’historique iNr’Send.");
    }
    await deleteXPost({ accessToken: auth.accessToken, postId: previousExternalId });
    return;
  }

  if (channel === "site_web") {
    const deletedArticles = await deleteSiteWebPublicationArticles(supabaseAdmin, {
      userId, publicationId: String(publicationId || ""),
    });
    return { externalIds: deletedArticles.map((article) => String(article.id)) };
  }

  if (channel === "bluesky" || channel === "snapchat" || channel === "dailymotion") {
    if (!previousExternalId) throw new Error("Identifiant de publication non confirmé. Suppression interrompue.");
    if (channel === "snapchat") await (await import("@/lib/snapchat")).deleteSnapchatPost(userId, previousExternalId);
    else if (channel === "dailymotion") await (await import("@/lib/dailymotion")).deleteDailymotionPost(userId, previousExternalId);
    else await (await import("@/lib/bluesky")).deleteBlueskyPost(userId, previousExternalId);
    return;
  }
  if (channel === "threads") {
    if (!(await isMetaChannelPilotEnabledForAccount(supabaseAdmin, userId))) throw new Error("Threads est réservé aux comptes ADMIN.");
    const channelResult = asRecord(asRecord(asRecord(params.eventPayload).results).threads);
    if (!previousExternalId) {
      if (asRecord(channelResult.threads_checkpoint).state === "publish_unknown") throw new Error("Vérifiez le résultat de la publication Threads avant sa suppression.");
      return;
    }
    const row = await getLatestIntegrationRow(userId, "threads", "threads", "threads", "id,user_id,provider,source,product,status,resource_id,access_token_enc,resource_label,meta,expires_at");
    await threadsDeletePost({ postId: previousExternalId, accessToken: await ensureMetaDirectAccessToken(supabaseAdmin, asRecord(row)) });
    return;
  }

  const [fbRow] = await Promise.all([
    getLatestIntegrationRow(userId, "facebook", "facebook", "facebook", "status,resource_id,access_token_enc,meta"),
    getLatestIntegrationRow(userId, "google", "gmb", "gmb", "status,resource_id,meta"),
    getLatestIntegrationRow(userId, "instagram", "instagram", "instagram", "id,user_id,provider,source,product,status,resource_id,access_token_enc,resource_label,meta,expires_at"),
    getLatestIntegrationRow(userId, "linkedin", "linkedin", "linkedin", "status,resource_id,access_token_enc"),
  ]);

  if (channel === "facebook") {
    const token = tryDecryptToken(String(asRecord(fbRow).access_token_enc ?? "")) || "";
    if (!token) throw new Error("Votre compte Facebook n’est pas encore correctement relié.");
    if (previousExternalId) await deleteFacebookPost(previousExternalId, token, String(asRecord(fbRow).resource_id || ""));
    return;
  }

  if (channel === "linkedin") {
    const auth = await getLinkedInAccessToken({ userId });
    const token = auth.accessToken || "";
    if (!token) throw new Error(auth.error || "Votre compte LinkedIn n’est pas encore correctement relié.");
    if (previousExternalId) await deleteLinkedInPost(previousExternalId, token);
    return;
  }

  if (channel === "gmb") {
    const token = await getGmbToken({
      supabase: supabaseAdmin,
      userId,
    });
    if (!token?.accessToken) throw new Error("La connexion Google a expiré. Merci de reconnecter votre compte.");
    if (previousExternalId) {
      await gmbDeleteLocalPost({
        localPostName: previousExternalId,
        accessToken: token.accessToken,
      });
    }
  }
}

function buildUpdatedPayload(params: {
  eventPayload: JsonRecord;
  publication: JsonRecord;
  channel: ChannelKey;
  nextPost: PostPayload;
  externalId: string | null;
  mediaType?: PublicationMediaType;
  video?: PersistedVideoAttachment | null;
  imageSet?: ImageSet | null;
  instagramMeta?: JsonRecord | null;
  tiktokMeta?: JsonRecord | null;
  pinterestMeta?: JsonRecord | null;
  warning?: string | null;
  warningMessage?: string | null;
  resultMeta?: JsonRecord | null;
  videoSettings?: JsonRecord | null;
}) {
  const { eventPayload, publication, channel, nextPost, externalId, imageSet, instagramMeta, tiktokMeta, pinterestMeta } = params;
  const mediaType = params.mediaType || getEventPublicationMediaType(eventPayload, publication, channel);
  const video = params.video || getPublicationVideo(eventPayload, publication, channel);
  const isVideoPublication = mediaType === "video";
  const results = cloneRecord(asRecord(eventPayload.results));
  const hasOtherChannels = [...(Array.isArray(eventPayload.channels) ? eventPayload.channels : []), ...Object.keys(results)].some(value => canonicalSiteWebChannel(String(value)) !== channel);
  const channelResult = asRecord(results[channel]);
  results[channel] = {
    ...channelResult,
    ok: true,
    status: "delivered",
    deleted: false,
    error: null,
    external_id: externalId,
    warning: params.warning || false,
    warning_message: params.warning ? params.warningMessage || null : null,
    ...(params.resultMeta || {}),
    ...(channel === "instagram" && instagramMeta ? instagramMeta : {}),
    ...(channel === "tiktok" && tiktokMeta ? tiktokMeta : {}),
    ...(channel === "pinterest" && pinterestMeta ? pinterestMeta : {}),
    updated_at: new Date().toISOString(),
  };

  const currentPostByChannel = normalizeSiteWebChannelMap(eventPayload.postByChannel);
  const currentChannelPost = asRecord(currentPostByChannel[channel]);
  const rootVideoSettings = buildVideoSettingsByChannel({
    channels: [channel],
    videoSettingsByChannel: eventPayload.videoSettingsByChannel,
    videoFormatByChannel: eventPayload.videoFormatByChannel,
    videoAdaptationModeByChannel: eventPayload.videoAdaptationModeByChannel,
  });
  const requestedVideoSettings = asRecord(params.videoSettings);
  const channelVideoSettings = normalizeChannelVideoSettings(
    channel,
    Object.keys(requestedVideoSettings).length ? requestedVideoSettings : (currentChannelPost.videoSettings || rootVideoSettings[channel]),
    currentChannelPost.videoFormat,
    currentChannelPost.videoAdaptationMode,
  );
  const nextChannelPost: JsonRecord = {
    ...currentChannelPost,
    ...nextPost,
    videoSettings: channelVideoSettings,
    videoFormat: channelVideoSettings.format,
    videoAdaptationMode: channelVideoSettings.adaptationMode,
  };

  const existingChannelVideo = asRecord(currentChannelPost.video);
  const existingRootVideo = asRecord(eventPayload.video);
  const originalVideoForWork = isVideoPublication && video
    ? normalizeVideoAttachment(
        asRecord(video).sourceVideo ||
        asRecord(video).source_video ||
        currentChannelPost.sourceVideo ||
        currentChannelPost.source_video ||
        existingChannelVideo.sourceVideo ||
        existingChannelVideo.source_video ||
        eventPayload.sourceVideo ||
        eventPayload.source_video ||
        existingRootVideo.sourceVideo ||
        existingRootVideo.source_video ||
        video,
      )
    : null;

  if (isVideoPublication && video) {
    nextChannelPost.mediaType = "video";
    nextChannelPost.images = [];
    nextChannelPost.video = video;
    nextChannelPost.sourceVideo = originalVideoForWork || video;
    nextChannelPost.attachments = [video];
    nextChannelPost.publishableUrls = [];
    nextChannelPost.instagramPublishableUrls = [];
    nextChannelPost.socialFeedPublishableUrls = [];
    nextChannelPost.siteCardPublishableUrls = [];
    nextChannelPost.gmbPublishableUrls = [];
  } else if (imageSet) {
    nextChannelPost.mediaType = "images";
    nextChannelPost.images = imageSet.images;
    nextChannelPost.attachments = imageSet.editableAttachments?.length ? imageSet.editableAttachments : imageSet.images;
    nextChannelPost.publishableUrls = imageSet.images;
    nextChannelPost.instagramPublishableUrls = imageSet.instagramPublishableUrls;
    nextChannelPost.socialFeedPublishableUrls = imageSet.socialFeedPublishableUrls;
    nextChannelPost.siteCardPublishableUrls = imageSet.siteCardPublishableUrls;
    nextChannelPost.gmbPublishableUrls = imageSet.gmbPublishableUrls;
  }

  const nextPayload: JsonRecord = {
    ...eventPayload,
    channels: Array.from(new Set([...(Array.isArray(eventPayload.channels) ? eventPayload.channels : []), channel])),
    videoSettingsByChannel: {
      ...asRecord(eventPayload.videoSettingsByChannel),
      [channel]: channelVideoSettings,
    },
    videoFormatByChannel: {
      ...asRecord(eventPayload.videoFormatByChannel),
      [channel]: channelVideoSettings.format,
    },
    videoAdaptationModeByChannel: {
      ...asRecord(eventPayload.videoAdaptationModeByChannel),
      [channel]: channelVideoSettings.adaptationMode,
    },
    postByChannel: {
      ...currentPostByChannel,
      [channel]: nextChannelPost,
    },
    post: channel === "site_web" || channel === "inr_search" ? asRecord(eventPayload.post) : eventPayload.post,
    results,
    mediaType: hasOtherChannels ? (eventPayload.mediaType || eventPayload.media_type || "images") : isVideoPublication ? "video" : "images",
    ...(isVideoPublication && video && !hasOtherChannels ? { video, sourceVideo: originalVideoForWork || asRecord(video).sourceVideo || asRecord(video).source_video || null } : {}),
  };

  if (!asRecord(nextPayload.post).title && !asRecord(nextPayload.post).content) {
    nextPayload.post = getChannelPost(eventPayload, publication, channel);
  }

  return nextPayload;
}

function buildDeletedPayload(params: {
  eventPayload: JsonRecord;
  channel: ChannelKey;
  previousExternalId: string | null;
}) {
  const { eventPayload, channel, previousExternalId } = params;
  const results = cloneRecord(asRecord(eventPayload.results));
  const channelResult = asRecord(results[channel]);
  results[channel] = {
    ...channelResult,
    ok: false,
    status: "deleted",
    deleted: true,
    error: null,
    deleted_at: new Date().toISOString(),
    external_id: previousExternalId || channelResult.external_id || null,
    ...(channel === "instagram" ? { local_deleted_only: true, remote_deleted: false, delete_scope: "local_draft" } : {}),
  };

  return {
    ...eventPayload,
    channels: Array.from(new Set([...(Array.isArray(eventPayload.channels) ? eventPayload.channels : []), channel])),
    results,
  } as JsonRecord;
}

function isCancelledResult(result: JsonRecord) {
  const status = String(result.tiktok_status || result.status || "").toUpperCase();
  return result.cancelled === true || status === "CANCELLED" || status === "CANCELED";
}

function isPendingTiktokResult(result: JsonRecord) {
  if (isCancelledResult(result)) return false;

  const diagnostics = asRecord(result.diagnostics);
  const statusDiagnostics = asRecord(diagnostics.status);
  const status = String(
    result.tiktok_status ||
      result.status ||
      statusDiagnostics.status ||
      "",
  ).toUpperCase();
  const publishId = String(
    result.external_id ||
      result.publish_id ||
      diagnostics.publish_id ||
      "",
  ).trim();
  const complete = ["PUBLISH_COMPLETE", "DONE", "SUCCESS"].includes(status);
  const failed =
    ["FAILED", "PUBLISH_FAILED", "ERROR"].includes(status) ||
    (result.ok === false && status !== "STATUS_FETCH_ERROR");

  return !complete && !failed && Boolean(publishId || result.warning || status);
}

function buildCancelledPayload(params: {
  eventPayload: JsonRecord;
  channel: ChannelKey;
  previousExternalId: string | null;
}) {
  const { eventPayload, channel, previousExternalId } = params;
  const results = cloneRecord(asRecord(eventPayload.results));
  const channelResult = asRecord(results[channel]);
  const diagnostics = asRecord(channelResult.diagnostics);
  const cancelledAt = new Date().toISOString();
  const message =
    "Publication annulée dans iNr’Send. Le suivi automatique est arrêté. Une tentative déjà acceptée par TikTok ne peut pas être interrompue à distance.";

  results[channel] = {
    ...channelResult,
    status: "cancelled",
    cancelled: true,
    cancelled_at: cancelledAt,
    error: null,
    warning: false,
    warning_message: null,
    external_id: previousExternalId || channelResult.external_id || null,
    ...(channel === "tiktok"
      ? {
          tiktok_status: "CANCELLED",
          tiktok_status_label: "Annulé",
          tiktok_status_message: message,
          tiktok_cancelled_at: cancelledAt,
          tiktok_status_fetch_failed: false,
          tiktok_stalled: false,
          diagnostics: {
            ...diagnostics,
            cancelled: true,
            cancelled_at: cancelledAt,
          },
        }
      : {}),
  };

  return {
    ...eventPayload,
    channels: Array.from(new Set([...(Array.isArray(eventPayload.channels) ? eventPayload.channels : []), channel])),
    results,
  } as JsonRecord;
}

export function createPublicationChannelHandlers(channel: ChannelKey) {
  async function checkChannelAccess(accountId: string, actorAuthUserId: string) {
    if (!requiresPremiumSocialAccess(channel)) return { snapchatAccess: false };
    const { hasSnapchatAccess, hasPremiumSocialAccess } = await import("@/lib/premiumSocialAccess");
    const snapchatAccess = channel === "snapchat" && Boolean(actorAuthUserId) && await hasSnapchatAccess(accountId, actorAuthUserId);
    if (!isChannelReleased(channel, snapchatAccess)) return { snapchatAccess, denied: NextResponse.json({ ok: false, code: "bubble_access_disabled" }, { status: 403 }) };
    const allowed = channel === "snapchat" ? snapchatAccess : await hasPremiumSocialAccess(accountId, [channel], actorAuthUserId);
    if (!allowed) return { snapchatAccess, denied: NextResponse.json({ ok: false, code: "premium_social_required" }, { status: 403 }) };
    return { snapchatAccess };
  }

  async function PATCH(req: Request, context: { params: Promise<{ publicationId: string }> }) {
    // These channels reject edits before any delivery side effect.
    if (channel === "x" || channel === "tiktok") return PATCH_NATIVE(req, context);
    try {
      const auth = await requireUser(); if (auth.errorResponse) return auth.errorResponse;
      const { denied } = await checkChannelAccess(auth.activeUserId, auth.authUserId);
      if (denied) return denied;
      const { publicationId } = await context.params, body = asRecord(await req.json().catch(() => null));
      const currentScope = async () => { const current = await requireUser(); return !req.signal.aborted && !current.errorResponse && current.activeUserId === auth.activeUserId && current.authUserId === auth.authUserId; };
      let validatedState: Awaited<ReturnType<typeof readInrSendPublicationEditState>> = null;
      let validatedCtaContext: PublicationCtaContext | undefined;
      return await guardPublishedPublicationEdit({ body, currentScope,
        facebookPageQuota: channel === "facebook",
        readVersion: async () => { const state = await readInrSendPublicationEditState(auth.activeUserId, publicationId, channel); if (!state) throw new Error("publication_missing"); validatedState = state; return state.sourceVersion; },
        validate: channel === "facebook" ? async () => {
          // Reject a known cooldown before consuming the edit's durable receipt.
          const row = await getLatestIntegrationRow(auth.activeUserId, "facebook", "facebook", "facebook", "resource_id");
          const pageId = String(asRecord(row).resource_id ?? "");
          const cooldown = pageId ? await facebookPageQuota(auth.activeUserId, pageId).remaining() : 0;
          return cooldown > 0 ? facebookQuotaResponse(cooldown) : null;
        } : channel === "pinterest" || channel === "instagram" ? async () => {
          if (!validatedState) throw new Error("publication_missing");
          // Freeze only this native request's owned CTA context. Provider work
          // must use the exact defaults whose complete caption was accepted.
          validatedCtaContext = Object.freeze(await loadPublicationCtaContext(auth.activeUserId, channel, true));
          return channel === "instagram"
            ? validateInstagramPublicationEdit(auth.activeUserId, body, validatedState, validatedCtaContext)
            : validatePinterestPublicationEdit(auth.activeUserId, body, validatedState, validatedCtaContext);
        } : undefined,
        acquire: (version, fingerprint) => acquireExecutionIdempotencyLock({ supabase: supabaseAdmin, userId: auth.activeUserId, scope: "inrsend_publication_edit", idempotencyKey: `${publicationId}:${channel}:${version}`, metadata: { publicationId, channel, sourceVersion: validatedState?.sourceVersion ?? version, requestFingerprint: fingerprint }, ttlMs: 5 * 60_000 }),
        seal: (lockId, result) => completeExecutionIdempotencyLockOrThrow({ supabase: supabaseAdmin, lockId, result }),
        mutate: () => PATCH_NATIVE(req, context, body, validatedCtaContext),
      });
    } catch (error) {
      if (error instanceof PublicationCtaContextUnavailableError) return NextResponse.json({ ok: false, code: "publication_caption_context_unavailable", error: error.message, retryable: true }, { status: 503 });
      return NextResponse.json({ ok: false, code: "publication_edit_guard_unavailable", error: "La publication n’a pas pu être vérifiée avant modification. Vérifiez son état avant toute nouvelle tentative." }, { status: 409 });
    }
  }
  async function PATCH_NATIVE(req: Request, context: { params: Promise<{ publicationId: string }> }, parsedBody?: JsonRecord, validatedCtaContext?: PublicationCtaContext) {
    const attemptStartedAt = new Date().toISOString();
    let providerAccountId: string | null = null;
    let unpersistedCreatedStoragePaths: string[] = [];
    const imageUseGuard = createPublicationImageUseGuard();
    let threadsRetryLockId: string | null = null;
    try {
      const { activeUserId, authUserId, errorResponse } = await requireUser();
      if (errorResponse) return errorResponse;
      providerAccountId = activeUserId;
      const { snapchatAccess, denied } = await checkChannelAccess(activeUserId, authUserId);
      if (denied) return denied;
      const directIntegration = channel === "instagram" ? await getLatestIntegrationRow(activeUserId, "instagram", "instagram", "instagram", "meta") : null;
      if ((channel === "threads" || resolveInstagramAuthMode(asRecord(directIntegration).meta) === "instagram_login") && !(await isMetaChannelPilotEnabledForActorAndAccount(supabaseAdmin, activeUserId))) return metaChannelPilotDeniedResponse();

      const params = await context.params;
      const publicationId = String(params.publicationId || "").trim();
      if (!publicationId) return jsonUserFacingError("Paramètres invalides.", { status: 400, code: "invalid_input" });

      if (channel === "tiktok") {
        return jsonUserFacingError(TIKTOK_INRSEND_EXTERNAL_ACTION_MESSAGE, { status: 409, code: "tiktok_external_action_required" });
      }
      const body = parsedBody ?? (await req.json().catch(() => null)) as JsonRecord | null;
      if (!body) return jsonUserFacingError("Bad payload", { status: 400, code: "invalid_payload" });
      if (channel === "x") {
        const hashtags = Array.isArray(body.hashtags)
          ? body.hashtags.map((value) => String(value || "")).join(" ")
          : String(body.hashtags || "");
        const xUrlValidation = validateXUrlFreeText(
          [body.title, body.content, body.cta, body.ctaUrl, hashtags]
            .map((value) => String(value || ""))
            .join("\n"),
        );
        if (!xUrlValidation.valid) {
          return jsonUserFacingError(xUrlValidation.error, {
            status: 400,
            code: xUrlValidation.code,
          });
        }
        return jsonUserFacingError(X_INRSEND_EDIT_UNSUPPORTED_MESSAGE, {
          status: 409,
          code: "x_edit_unsupported",
        });
      }

      const ctx = await loadPublicationContext(activeUserId, publicationId, channel);
      if (!ctx) return jsonUserFacingError("Publication introuvable.", { status: 404, code: "publication_not_found" });
      if (await publicationEditSourceVersion(activeUserId, publicationId, channel, ctx.event?.payload) !== body.expectedState) throw new PublicationEditSourceChangedError();

      const results = asRecord(ctx.eventPayload.results);
      const channelResult = asRecord(results[channel]);
      if ((channel === "bluesky" || channel === "snapchat" || channel === "dailymotion") && (channelResult.external_id || channelResult.ok !== false || channelResult.code === "provider_status_unknown" || channelResult.outcome_unknown === true || channelResult.pending === true)) return jsonUserFacingError("Vérifiez la publication sur le canal avant toute modification.", {status:409,code:"social_edit_unsupported"});
      if (channel === "threads") {
        if (isDeletedResult(channelResult)) return jsonUserFacingError("Ce canal est déjà supprimé.", { status: 409, code: "channel_already_deleted" });
        if (channelResult.external_id || asRecord(channelResult.threads_checkpoint).postId || channelResult.ok === true && !channelResult.pending) return jsonUserFacingError(THREADS_EDIT_UNSUPPORTED_MESSAGE, { status: 409, code: "threads_edit_unsupported" });
        const retryLock = await acquireExecutionIdempotencyLock({ supabase: supabaseAdmin, userId: activeUserId, scope: "inrsend_threads_retry", idempotencyKey: publicationId, ttlMs: 5 * 60_000 });
        if (retryLock.state === "running") return NextResponse.json({ ok: false, pending: true, code: "threads_retry_running" }, { status: 425, headers: { "Retry-After": "60" } });
        if (retryLock.state === "completed") return NextResponse.json(retryLock.lock.result || { ok: true });
        if (retryLock.state !== "acquired" || !retryLock.lock?.id) return jsonUserFacingError("La reprise Threads est temporairement indisponible.", { status: 503, code: "threads_retry_lock_unavailable" });
        threadsRetryLockId = retryLock.lock.id;
      }
      if (isDeletedResult(channelResult) && !(channel === "site_web" && ctx.siteArticleIds.length)) {
        return jsonUserFacingError("Ce canal est déjà supprimé.", { status: 409, code: "channel_already_deleted" });
      }

      const currentPost = getChannelPost(ctx.eventPayload, ctx.publication, channel);
      const nextPost = buildPublicationEditPost(currentPost, body);

      const mediaType = normalizePublicationMediaType(body.mediaType || getEventPublicationMediaType(ctx.eventPayload, ctx.publication, channel));
      if (channel === "dailymotion") {
        if (typeof body.dailymotionForKids !== "boolean") return jsonUserFacingError("Confirmez l’audience de cette vidéo.", { status: 400, code: "dailymotion_audience_required" });
        if (mediaType !== "video") return jsonUserFacingError("Dailymotion nécessite une vidéo.", { status: 400, code: "dailymotion_video_required" });
        ctx.eventPayload = { ...ctx.eventPayload, dailymotionForKids: body.dailymotionForKids };
      }
      const requestedVideoSettings = asRecord(body.videoSettings);
      const incomingVideo = normalizeVideoAttachment(body.video || body.newVideo || body.retainedVideo);
      const persistedVideo = getPublicationVideo(
        ctx.eventPayload,
        ctx.publication,
        channel,
      );
      let video = mediaType === "video"
        ? reconcileInrSendVideoAttachment(incomingVideo, persistedVideo)
        : null;
      let historyVideo: PersistedVideoAttachment | null = null;
      if (video) {
        const refreshedVideo = await refreshInrSendPublicationVideoUrl({
          accountId: activeUserId,
          bucket: video.bucket,
          storagePath: video.storagePath,
          currentUrl: video.publicUrl || video.url,
        });
        video = {
          ...video,
          url: refreshedVideo.url,
          publicUrl: refreshedVideo.url,
          bucket: refreshedVideo.bucket || video.bucket,
          storagePath: refreshedVideo.storagePath || video.storagePath,
        };
        if (channel === "gmb") {
          video = await prepareInrSendGoogleBusinessVideo({
            accountId: activeUserId,
            video,
            videoSettings: requestedVideoSettings,
          });
        }
        // Providers fetch a short-lived URL. Keep the authenticated library
        // address in the account history only for the exact authorized file.
        // A newly rendered channel variant has a different identity.
        if (video && refreshedVideo.historyUrl && video.storagePath === refreshedVideo.storagePath &&
            video.bucket === refreshedVideo.bucket && video.publicUrl === refreshedVideo.url) {
          historyVideo = { ...video, mediaId: refreshedVideo.libraryMediaId,
            url: refreshedVideo.historyUrl, publicUrl: refreshedVideo.historyUrl };
        }
      }

      const retainedImages = mediaType === "images"
        ? Array.isArray(body.retainedImages)
          ? body.retainedImages.map((value: unknown) => String(value || "").trim()).filter(Boolean)
          : getChannelImageSet(ctx.eventPayload, ctx.publication, channel).images
        : [];
      const newImages = mediaType === "images" && Array.isArray(body.newImages)
        ? body.newImages
            .map((value: unknown) => asRecord(value))
            .map((value) => ({
              name: String(value.name ?? "image").trim() || "image",
              type: String(value.type ?? "image/jpeg").trim() || "image/jpeg",
              dataUrl: String(value.dataUrl ?? "").trim(),
              originalUrl: String(value.originalUrl ?? value.originalPublicUrl ?? "").trim() || null,
              originalPublicUrl: String(value.originalPublicUrl ?? value.originalUrl ?? "").trim() || null,
              originalName: String(value.originalName ?? value.name ?? "").trim() || null,
              originalType: String(value.originalType ?? value.type ?? "").trim() || null,
              imageKey: String(value.imageKey ?? "").trim() || null,
              transform: value.transform || null,
              imageMeta: value.imageMeta || null,
            }))
            .filter((value) => value.dataUrl)
        : [];
      if (retainedImages.length + newImages.length > 5) {
        return jsonUserFacingError("Maximum 5 images par publication.", { status: 400, code: "too_many_images" });
      }
      if (
        mediaType === "video" &&
        !video?.publicUrl &&
        !video?.storagePath
      ) {
        return jsonUserFacingError(
          "Vidéo introuvable. Merci de relancer la publication depuis Booster.",
          { status: 400, code: "video_missing" },
        );
      }

      const imageSet = mediaType === "images"
        ? await updatePublicationImages({
            userId: activeUserId,
            publication: ctx.publication,
            eventPayload: ctx.eventPayload,
            channel,
            retainedImages,
            newImages,
          })
        : null;
      const imageInteractionLink =
        mediaType === "images"
          ? getPrimaryImageInteractionLink(imageSet?.editableAttachments || [])
          : null;
      const facebookStoryLinkUnsupported = Boolean(
        channel === "facebook" &&
          isFacebookStoryOnlyPublication(ctx.eventPayload) &&
          imageInteractionLink,
      );
      const interactionAwarePost = applyImageInteractionCtaFallback(
        channel,
        nextPost,
        facebookStoryLinkUnsupported ? null : imageInteractionLink,
      );
      unpersistedCreatedStoragePaths = imageSet?.createdStoragePaths || [];

      const freshAuth = await requireUser(), freshState = await readInrSendPublicationEditState(activeUserId, publicationId, channel);
      if (freshAuth.errorResponse || freshAuth.activeUserId !== activeUserId || freshAuth.authUserId !== authUserId || freshState?.sourceVersion !== body.expectedState) throw new PublicationEditSourceChangedError();
      const previousExternalId = String(channelResult.external_id ?? (channel === "threads" ? asRecord(channelResult.threads_checkpoint).postId : null) ?? "").trim() || null;
      const replaceResult = await replaceChannelDelivery({
        userId: activeUserId,
        actorAuthUserId: authUserId,
        snapchatAccess,
        publicationId,
        channel,
        previousExternalId,
        publication: ctx.publication,
        eventPayload: ctx.eventPayload,
        nextPost: interactionAwarePost,
        mediaType,
        video,
        imageSet,
        onAssetsMayBeInUse: imageUseGuard.markAssetsMayBeInUse,
        ctaContext: validatedCtaContext,
      });

      const replaceWarning = String(
        (replaceResult as JsonRecord).warning || "",
      ).trim();
      const replaceWarningMessage = String(
        (replaceResult as JsonRecord).warningMessage ||
          replaceResult.error ||
          "",
      ).trim();
      const facebookStoryLinkWarningMessage = facebookStoryLinkUnsupported
        ? "Le texte du lien reste visible, mais l’API Facebook ne permet pas d’ajouter un sticker Lien cliquable à une Story. Ajoutez ce sticker dans Facebook après publication."
        : "";
      const nextPayload = buildUpdatedPayload({
        eventPayload: ctx.eventPayload,
        publication: ctx.publication,
        channel,
        nextPost: interactionAwarePost,
        externalId: replaceResult.externalId,
        mediaType,
        video: historyVideo ?? video,
        imageSet,
        instagramMeta: asRecord((replaceResult as JsonRecord).instagramMeta),
        tiktokMeta: asRecord((replaceResult as JsonRecord).tiktokMeta),
        pinterestMeta: asRecord((replaceResult as JsonRecord).pinterestMeta),
        warning:
          (facebookStoryLinkUnsupported
            ? "facebook_story_link_sticker_required"
            : replaceWarning) || null,
        warningMessage:
          [replaceWarningMessage, facebookStoryLinkWarningMessage]
            .filter(Boolean)
            .join(" ") || null,
        resultMeta: {
          ...(channel === "threads" ? asRecord((replaceResult as JsonRecord).threadsMeta) : {}),
          ...(channel === "snapchat" || channel === "bluesky" || channel === "dailymotion" ? asRecord((replaceResult as JsonRecord).socialMeta) : {}),
          ...(channel === "site_web" ? { external_ids: Array.from(new Set([
            ...siteWebArticleIdsFromPayload(ctx.eventPayload),
            ...(Array.isArray(asRecord(replaceResult).externalIds) ? asRecord(replaceResult).externalIds as unknown[] : []),
          ])) } : {}),
          ...((replaceResult as JsonRecord).mediaRepaired
            ? { media_repaired: true }
            : {}),
          ...(Object.keys(asRecord((replaceResult as JsonRecord).mediaDiagnostics)).length
            ? {
                media_diagnostics: asRecord(
                  (replaceResult as JsonRecord).mediaDiagnostics,
                ),
              }
            : {}),
          ...((replaceResult as JsonRecord).updatedInPlace
            ? { updated_in_place: true }
            : {}),
          ...(String((replaceResult as JsonRecord).patchFallbackReason || "").trim()
            ? {
                patch_fallback_reason: String(
                  (replaceResult as JsonRecord).patchFallbackReason,
                ).slice(0, 800),
              }
            : {}),
        },
        videoSettings: requestedVideoSettings,
      });

      if (channel === "threads" && (replaceResult as JsonRecord).pending) {
        nextPayload.results = { ...asRecord(nextPayload.results), threads: { ...asRecord(asRecord(nextPayload.results).threads), status: "processing", pending: true } };
      }
      await persistEventPayload(
        activeUserId,
        publicationId,
        nextPayload,
        imageUseGuard.markAssetsMayBeInUse,
        ctx.event ? { id: String(ctx.event.id), payload: ctx.event.payload } : undefined,
      );
      await syncDeliveryRow({ userId: activeUserId, publicationId, channel, status: replaceResult.status, error: replaceResult.error });
      if (channel === "inr_search") {
        const provisioned = await ensureSystemManagedInrSearch(supabaseAdmin, activeUserId);
        const slug = String(provisioned.inrSearch?.publishedSlug || provisioned.inrSearch?.slug || "");
        revalidateInrSearchPublicRoutes(slug);
        await notifyInrSearchIndexing(slug);
      }

      const actionResponse = { ok: true, publication_id: publicationId, channel, external_id: replaceResult.externalId, payload: nextPayload, ...((replaceResult as JsonRecord).pending ? { pending: true, queued: true } : {}) };
      if (threadsRetryLockId) {
        if ((replaceResult as JsonRecord).pending) await failExecutionIdempotencyLock({ supabase: supabaseAdmin, lockId: threadsRetryLockId, error: "threads_processing", result: actionResponse });
        else await completeExecutionIdempotencyLock({ supabase: supabaseAdmin, lockId: threadsRetryLockId, result: actionResponse });
        threadsRetryLockId = null;
      }
      return NextResponse.json(actionResponse, { status: (replaceResult as JsonRecord).pending ? 202 : 200 });
    } catch (e: unknown) {
      if (threadsRetryLockId) await failExecutionIdempotencyLock({ supabase: supabaseAdmin, lockId: threadsRetryLockId, error: "threads_retry_failed" }).catch(() => undefined);
      if (imageUseGuard.canCleanupUnusedAssets()) {
        await cleanupCreatedPublicationImagePaths({
          paths: unpersistedCreatedStoragePaths,
          stage: "before_external_use",
          channel,
        });
      }
      if (channel === "dailymotion" && asRecord(e).code === "dailymotion_publication_unconfirmed") {
        return NextResponse.json({ ok: false, code: "provider_status_unknown", retryable: false, error: "Vérifiez la vidéo sur Dailymotion avant de réessayer." }, { status: 409 });
      }
      if (channel === "snapchat" && asRecord(e).code === "snapchat_publication_unconfirmed") {
        return NextResponse.json({ ok: false, code: "provider_status_unknown", retryable: false, error: "Vérifiez la publication sur Snapchat avant de réessayer." }, { status: 409 });
      }
      if (channel === "gmb" && e instanceof GmbPublicationVerificationError) return jsonUserFacingError(e.message, { status: 409, code: e.code });
      if (e instanceof PublicationEditSourceChangedError) return jsonUserFacingError(e.message, { status: 409, code: "publication_edit_source_changed" });
      if (e instanceof PinterestTextValidationError) return pinterestTextIssueResponse(e.issue);
      if (e instanceof InstagramCaptionValidationError) return instagramCaptionIssueResponse(e.issue);
      if (channel === "facebook" && e instanceof FacebookPageQuotaError) {
        logPublishChannelFailure({
          route: "inrsend_publication_channel_update", channel, userId: providerAccountId, stage: "publish",
          error: "facebook_page_rate_limited", userMessage: e.message,
          diagnostics: { provider_code: 80001, retryAfterSeconds: e.retryAfterSeconds, retryable: false },
        });
        return facebookQuotaResponse(e.retryAfterSeconds);
      }
      captureApiException(req, e, {
        area: "booster",
        operation: `PATCH /api/inrsend/publications/:publicationId/${channel}`,
        statusCode: 500,
        provider: channel,
      });
      const userMessage = getPublishChannelUserMessage(channel, e, "La modification de la publication a échoué.");
      if (providerAccountId) await markPublishChannelReconnectRequired({ channel, userId: providerAccountId, error: e, userMessage, stage: "publish", attemptStartedAt });
      logPublishChannelFailure({
        route: "inrsend_publication_channel_update",
        channel,
        stage: "exception",
        error: e,
        userMessage,
      });
      return jsonUserFacingError(userMessage, { status: 500, fallback: userMessage, code: "publication_update_failed" });
    }
  }

  async function DELETE(req: Request, context: { params: Promise<{ publicationId: string }> }) {
    const attemptStartedAt = new Date().toISOString();
    let providerAccountId: string | null = null;
  const i18nT = await getTranslations("mails");
    try {
      const { activeUserId, authUserId, errorResponse } = await requireUser();
      if (errorResponse) return errorResponse;
      providerAccountId = activeUserId;
      const { denied } = await checkChannelAccess(activeUserId, authUserId);
      if (denied) return denied;
      const directIntegration = channel === "instagram" ? await getLatestIntegrationRow(activeUserId, "instagram", "instagram", "instagram", "meta") : null;
      if ((channel === "threads" || resolveInstagramAuthMode(asRecord(directIntegration).meta) === "instagram_login") && !(await isMetaChannelPilotEnabledForActorAndAccount(supabaseAdmin, activeUserId))) return metaChannelPilotDeniedResponse();

      const params = await context.params;
      const publicationId = String(params.publicationId || "").trim();
      if (!publicationId) return jsonUserFacingError("Paramètres invalides.", { status: 400, code: "invalid_input" });

      const body = (await req.json().catch(() => ({}))) as JsonRecord;

      if (channel === "tiktok") {
        if (String(body.action || "").trim() !== "cancel_pending") {
          return jsonUserFacingError(TIKTOK_INRSEND_EXTERNAL_ACTION_MESSAGE, { status: 409, code: "tiktok_external_action_required" });
        }

        const ctx = await loadPublicationContext(activeUserId, publicationId, channel);
        if (!ctx) return jsonUserFacingError("Publication introuvable.", { status: 404, code: "publication_not_found" });

        const results = asRecord(ctx.eventPayload.results);
        const channelResult = asRecord(results[channel]);
        const previousExternalId = String(body.externalId ?? channelResult.external_id ?? "").trim() || null;

        if (isCancelledResult(channelResult)) {
          const payload = buildCancelledPayload({ eventPayload: ctx.eventPayload, channel, previousExternalId });
          return NextResponse.json({
            ok: true,
            cancelled: true,
            remote_cancellation_supported: false,
            message: i18nT("cette_publication_est_deja_annulee_dans_993af240"),
            payload,
          });
        }

        if (!isPendingTiktokResult(channelResult)) {
          return jsonUserFacingError(
            "Seule une publication TikTok encore en attente peut être annulée depuis iNr’Send.",
            { status: 409, code: "tiktok_not_pending" },
          );
        }

        const nextPayload = buildCancelledPayload({ eventPayload: ctx.eventPayload, channel, previousExternalId });
        await syncDeliveryRow({ userId: activeUserId, publicationId, channel, status: "deleted", error: null });
        await persistEventPayload(activeUserId, publicationId, nextPayload);

        return NextResponse.json({
          ok: true,
          cancelled: true,
          remote_cancellation_supported: false,
          message: i18nT("publication_annulee_dans_inr_send_le_696e61b0"),
          payload: nextPayload,
        });
      }
      const ctx = await loadPublicationContext(activeUserId, publicationId, channel);
      if (!ctx) return jsonUserFacingError("Publication introuvable.", { status: 404, code: "publication_not_found" });

      const results = asRecord(ctx.eventPayload.results);
      const channelResult = asRecord(results[channel]);
      const previousExternalId = String((channel === "bluesky" || channel === "snapchat" || channel === "dailymotion" || channel === "site_web" || channel === "threads" || channel === "instagram") ? channelResult.external_id ?? (channel === "threads" ? asRecord(channelResult.threads_checkpoint).postId : null) ?? "" : body.externalId ?? channelResult.external_id ?? "").trim() || null;

      // Instagram has no remote delete operation. Block published, ambiguous and
      // legacy false-deleted results before idempotent success, tokens or writes.
      if (channel === "instagram" && (hasInstagramPublishedMedia(channelResult, ctx.deliveries) || !canRemoveInstagramDraftLocally(channelResult, ctx.deliveries))) {
        return jsonUserFacingError(INSTAGRAM_DELETE_UNSUPPORTED_MESSAGE, { status: 409, code: "instagram_delete_unsupported" });
      }

      if (isDeletedResult(channelResult) && !(channel === "site_web" && ctx.siteArticleIds.length)) {
        const payload = buildDeletedPayload({ eventPayload: ctx.eventPayload, channel, previousExternalId });
        return NextResponse.json({ ok: true, deleted: true, removed_publication: false,
          ...(channel === "instagram" ? { local_deleted_only: true, remote_deleted: false } : {}), payload });
      }

      if (channel === "snapchat" && (channelResult.ok !== true || channelResult.pending === true || channelResult.status === "processing" || channelResult.snapchat_mode !== "spotlight" ||
          !/^snapchat:[^:]+:spotlight:[^:]+$/.test(previousExternalId || ""))) {
        return jsonUserFacingError("Seuls les Spotlight confirmés peuvent être supprimés depuis iNrCy.", { status: 409, code: "snapchat_delete_unsupported" });
      }
      if (channel === "dailymotion" && (channelResult.ok !== true || channelResult.pending === true || channelResult.status === "processing" ||
          !/^dailymotion:[A-Za-z0-9]{1,64}:[A-Za-z0-9]{1,64}$/.test(previousExternalId || ""))) {
        return jsonUserFacingError("Aucune vidéo Dailymotion confirmée à supprimer.", { status: 409, code: "dailymotion_delete_unavailable" });
      }
      if (channel === "bluesky" && (!previousExternalId || channelResult.ok !== true)) {
        return jsonUserFacingError("Aucune publication Bluesky confirmée à supprimer.", { status: 409, code: "bluesky_delete_unavailable" });
      }
      if (channel === "x" && !previousExternalId) {
        return jsonUserFacingError("Publication X introuvable dans l’historique iNr’Send.", {
          status: 404, code: "publication_external_id_missing",
        });
      }

      const deleteResult = await removeChannelDelivery({ userId: activeUserId, publicationId, channel, previousExternalId, eventPayload: ctx.eventPayload, deliveries: ctx.deliveries });

      const nextPayload = buildDeletedPayload({ eventPayload: ctx.eventPayload, channel, previousExternalId });
      if (channel === "site_web") {
        const deletedIds = asRecord(deleteResult).externalIds;
        const result = asRecord(asRecord(nextPayload.results).site_web);
        result.external_ids = Array.from(new Set([
          ...(Array.isArray(result.external_ids) ? result.external_ids : []),
          ...(Array.isArray(deletedIds) ? deletedIds : []),
        ]));
      }
      await persistEventPayload(activeUserId, publicationId, nextPayload);
      await syncDeliveryRow({ userId: activeUserId, publicationId, channel, status: "deleted", error: null });
      if (channel === "inr_search") {
        const provisioned = await ensureSystemManagedInrSearch(supabaseAdmin, activeUserId);
        const slug = String(provisioned.inrSearch?.publishedSlug || provisioned.inrSearch?.slug || "");
        revalidateInrSearchPublicRoutes(slug);
        await notifyInrSearchIndexing(slug);
      }

      return NextResponse.json({ ok: true, deleted: true, removed_publication: false,
        ...(channel === "instagram" ? { local_deleted_only: true, remote_deleted: false } : {}), payload: nextPayload });
    } catch (e: unknown) {
      captureApiException(req, e, {
        area: "booster",
        operation: `DELETE /api/inrsend/publications/:publicationId/${channel}`,
        statusCode: 500,
        provider: channel,
      });
      const userMessage = getPublishChannelUserMessage(channel, e, "La suppression de la publication a échoué.");
      if (providerAccountId) await markPublishChannelReconnectRequired({ channel, userId: providerAccountId, error: e, userMessage, stage: "publish", attemptStartedAt });
      logPublishChannelFailure({
        route: "inrsend_publication_channel_delete",
        channel,
        stage: "exception",
        error: e,
        userMessage,
      });
      return jsonUserFacingError(userMessage, { status: 500, fallback: userMessage, code: "publication_delete_failed" });
    }
  }

  return { PATCH, DELETE };
}
