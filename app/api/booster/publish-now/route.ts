import { requiresPremiumSocialAccess } from "@/lib/premiumSocialTypes";
import { reportPublishedMusic, resolveReelCredit, withReelCredit } from "@/lib/epidemicExports";
import type { EpidemicCredit } from "@/lib/epidemicCredit";
import { groupPublicationVideoSources } from "@/lib/inrAgentChannelMedia";
import { isMetaChannelPilotEnabledForAccount, isMetaChannelPilotEnabledForActorAndAccount, metaChannelPilotDeniedResponse } from "@/lib/metaChannelRolloutServer";
import { resolveInstagramAuthMode } from "@/lib/instagramAuthMode";
import { ensureMetaDirectAccessToken } from "@/lib/metaDirectTokens";
import { threadsPublish, buildThreadsMediaSourceIdentity } from "@/lib/threadsPublish";
import { parseThreadsPublicationSettings, hasSelectedThreadsPublicationMedia, type ThreadsPublicationSettings } from "@/lib/threadsPublicationPreferences";
import { getThreadsPublicationPreflightFailure } from "@/lib/threadsPublicationPreferencesServer";
import { getMetaPreparedVideoFailure } from "@/lib/metaPlacementPreparedVideo";
import { classifyMetaPublicationRestriction, normalizeMetaPublicationRestrictionResult } from "@/lib/metaGraphErrorClassification";
import { facebookPageQuota, facebookQuotaFailure } from "@/lib/facebookPageQuota";
import { getPublicationTargetPredecessor, runPublicationJobsInChannelOrder } from "@/lib/boosterPublicationSequence";
import { NextResponse, after } from "next/server";
import { inrAgentImagesForPlacement } from "@/lib/inrAgentMediaFormats";
import { requireUser } from "@/lib/requireUser";
import { buildPinterestPublicationText } from "@/lib/pinterestTextRules";
import {
  buildInternalCronHeaders,
  getAppOriginFromRequest,
  getCronSecret,
  getCronUserIdFromRequest,
  isAuthorizedCronRequest,
} from "@/lib/cronAuth";
import { enforceRateLimit } from "@/lib/rateLimit";
import { shouldUseRangeGetForStorageDeliveryUrl } from "@/lib/storageUrlSanitization";
import { encryptToken, tryDecryptToken } from "@/lib/oauthCrypto";
import { randomUUID } from "crypto";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getActiveSubscriptionAccountIds } from "@/lib/accountSubscriptionAccess";
import {
  facebookPublishToPage,
  facebookPublishVideoToPage,
  facebookPublishVerticalVideoToPage,
} from "@/lib/facebookPublish";
import {
  instagramPublishImagesBestEffortWithTokenFallback,
  isInstagramAuthorizationErrorResult,
  isInstagramRateLimitErrorResult,
} from "@/lib/instagramPublish";
import {
  buildInstagramVideoRequestFingerprint,
  buildInstagramVideoSourceIdentity,
  instagramCreateVideoCheckpointWithTokenFallback,
  instagramPollVideoCheckpointWithTokenFallback,
  instagramPublishVideoCheckpointWithTokenFallback,
  parseInstagramVideoPublishCheckpoint,
  type InstagramVideoPhaseResult,
} from "@/lib/instagramVideoPublishPhases";
import { createInstagramImageMotionVideo, prepareMetaImageStoryPhotos, type MetaVerticalFrame } from "@/lib/instagramImageMotionVideo";
import { createFacebookImageMotionVideo } from "@/lib/facebookImageMotionVideo";
import { hasPriorMetaStoryDispatch, publishPersistedMetaStorySequence } from "@/lib/metaStorySequenceStorage";
import { assertBoosterSoundtrackAccess, normalizeBoosterSoundtrackId, normalizeBoosterSoundtrackByChannel, resolveBoosterSoundtrackByChannel, type BoosterSoundtrackByChannel } from "@/lib/boosterSoundtracks";
import { findAiMediaSoundtrack, selectAiMediaSoundtrack } from "@/lib/aiMediaSoundtrackCatalog";
import { normalizeSoundtrackStarts, selectedSoundtrackStarts, type SoundtrackStartMsByChannel } from "@/lib/publicationSoundtrackStart";
import {
  linkedinPublishImage,
  linkedinPublishMultiImage,
  linkedinPublishText,
  linkedinPublishVideo,
  linkedinResharePost,
} from "@/lib/linkedinPublish";
import { getGmbToken, gmbCreateLocalPost } from "@/lib/googleBusiness";
import { getGmbPublicationStateBlock } from "@/lib/googleBusinessPublicationGate";
import { isGoogleBusinessPostOutcomeUnknown } from "@/lib/googleBusinessPostTransport";
import { buildDeterministicPublicationChildId } from "@/lib/deterministicPublicationId";
import { findSimilarUpcomingScheduledPublication } from "@/lib/scheduledPublicationDedupe";
import {
  acquireExecutionIdempotencyLock,
  buildCompletedExecutionResponse,
  buildRunningExecutionResponse,
  cleanExecutionIdempotencyKey,
  completeExecutionIdempotencyLock,
  failExecutionIdempotencyLock,
} from "@/lib/executionIdempotency";
import { jsonUserFacingError } from "@/lib/apiUserFacingErrors";
import { getFrenchPublicationErrorMessage } from "@/lib/publicationErrorFrench";
import { captureApiException } from "@/lib/observability/sentry";
import { withApi } from "@/lib/observability/withApi";
import { invalidateBoosterGenerationContext } from "@/lib/boosterGenerationContext";
import { getAppBubbleAccessMapForUser } from "@/lib/appBubbleAccessServer";
import { isBubbleEnabled, type AppBubbleKey } from "@/lib/bubbleAccess";
import { isChannelReleased } from "@/lib/socialChannelRelease";
import {
  GOOGLE_BUSINESS_RECONNECT_USER_MESSAGE,
  INSTAGRAM_RECONNECT_USER_MESSAGE,
  getSimpleFrenchErrorMessage,
  isInstagramAuthorizationLikeMessage,
} from "@/lib/userFacingErrors";
import {
  getPublishChannelUserMessage,
  logPublishChannelFailure,
  markPublishChannelReconnectRequired,
} from "@/lib/channelPublishDiagnostics";
import { normalizeSiteWebPublicationPayload } from "@/lib/siteWebChannel";
import { siteWebImageMediaPatch } from "@/lib/siteWebPublications";
import {
  buildBoosterGmbSummary,
  buildBoosterHashtagLine,
  getBoosterInstagramCaptionState,
  buildBoosterMessage,
  buildBoosterThreadsPostText,
  buildBoosterNativeDestinationMessage,
  buildCtaTextForChannel,
  getBoosterCtaDestinationUrlForChannel,
  getBoosterGmbCallToAction,
  getCtaMode,
  sanitizeBoosterPostForStructuredCta,
} from "@/lib/boosterCta";
import {
  applyImageInteractionCtaFallback,
  getPrimaryImageInteractionLink,
} from "@/lib/boosterImageInteractionCta";
import {
  getPreferredWebsiteUrlForChannel,
  type BoosterCtaDefaults,
} from "@/lib/boosterCtaPreferences";
import { getInstagramPartialImagesWarning } from "@/lib/instagramPartialImagesWarning";
import { getImagePublicationWarning, WEBSITE_RECEIPT_SUBJECT } from "@/lib/multiImagePublicationWarning";
import { getLinkedInAccessToken } from "@/lib/linkedinOAuth";
import { getXAccessToken } from "@/lib/xOAuth";
import { validateXUrlFreeText } from "@/lib/xChannel";
import {
  XPublishError,
  createXPost,
  uploadXImage,
  uploadXVideoFromUrl,
} from "@/lib/xPublish";
import { normalizeTiktokSettings } from "@/lib/tiktokSettings";
import { isTiktokIntegrationActive } from "@/lib/tiktokRouteStorage";
import { buildTiktokMediaProxyUrl } from "@/lib/tiktokMediaUrl";
import { prewarmTiktokPhoto } from "@/lib/tiktokPhotoPrewarm";
import { getOrganicTiktokAccessToken } from "@/lib/tiktokTokenRefresh";
import { IntegrationTokenRefreshLockError } from "@/lib/integrationTokenRefreshLock";
import {
  tiktokDirectPostPhotos,
  type TiktokPublicationSettings,
} from "@/lib/tiktokPublish";
import { probeTikTokRangeSource } from "@/lib/tiktokRangeUpload";
import { createTikTokStorageRangeSource, publishStoredTiktokVideo } from "@/lib/tiktokVideoDelivery";
import {
  fetchYoutubeMineChannel,
  isYoutubeShortsIntegrationActive,
  refreshYoutubeShortsAccessToken,
} from "@/lib/youtubeShortsOAuth";
import {
  createYoutubeResumableUploadCheckpoint,
  parseYoutubeResumableUploadCheckpoint,
  resumeYoutubeResumableUploadCheckpoint,
  uploadYoutubeShort,
  type YoutubeResumableUploadPhaseResult,
  type YoutubeShortsUploadInput,
  type YoutubeShortsUploadResult,
} from "@/lib/youtubeShortsPublish";
import {
  getPinterestAccessToken,
  getPinterestApiBaseUrl,
} from "@/lib/pinterestOAuth";
import {
  createPinterestImagePin,
  createPinterestVideoPin,
  resolvePinterestVideoCoverImageUrl,
  withPinterestVideoProtocolAsset,
} from "@/lib/pinterestPublish";
import {
  advancePinterestVideoProtocol,
  type PinterestVideoDurableProtocolArgs,
} from "@/lib/pinterestVideoProtocol";
import {
  buildVideoSettingsByChannel,
  getAutomaticVideoSettingsForPublication,
} from "@/lib/boosterVideoSettings";
import {
  buildVideoTransformSignature,
  getVideoPublicationProfileForChannel,
} from "@/lib/boosterVideoTransforms";
import { ensureSystemManagedInrSearch, notifyInrSearchIndexing, revalidateInrSearchPublicRoutes } from "@/lib/inrSearchProvisioning";
import { buildInrSearchPublicUrl, getInrSearchPublicStatus } from "@/lib/inrSearchPublic";
import { normalizeImageOverlay } from "@/lib/imageOverlay";
import { buildSiteImageInteractionMetadata, getMediaImageInteractions, normalizeImageInteractions } from "@/lib/imageInteractions";
import {
  MediaWorkspaceConsumptionError,
  resolveWorkspacePublicationConsumption,
  syncPublicationWorkspaceContext,
  type WorkspacePublicationConsumption,
} from "@/lib/mediaWorkspaceConsumption";
import { prepareWorkspaceMediaForPublication } from "@/lib/mediaWorkspacePublicationPreparation";
import { isLegacyMediaTransportCutoverEnabled } from "@/lib/mediaPipelineLegacyCutoverPolicy";
import { prepareBoosterImagesByChannelOnServer } from "@/lib/boosterImageServerPreparation";
import { boosterVerticalFit, legacyBoosterVerticalImages, planBoosterVerticalImages } from "@/lib/boosterVerticalImageSources";
import {
  prepareBoosterVideoVariantsOnServer,
  probeStoredBoosterVideoForPublication,
} from "@/lib/boosterVideoVariantServer";
import { canPublishVideoSourceDirectly } from "@/lib/mediaVideoSourceCompatibility";
import { applyServerVideoFallbackAttestation } from "@/lib/boosterVideoFallbackAttestation";
import {
  getWorkspaceVideoDurationFailure,
  getWorkspaceVideoDurationReviewChannels,
} from "@/lib/boosterWorkspaceVideoDuration";
import {
  normalizeAsyncPreparationAttempt,
  resolveChannelDispatchMediaType,
  shouldPrepareMixedMediaBeforeDispatch,
} from "@/lib/boosterMixedMediaPreparationPolicy";
import {
  YOUTUBE_LONG_UPLOAD_THRESHOLD_SECONDS,
  getYoutubePublicationTypeForDuration,
  getVideoPublicationPolicy,
  normalizeYoutubeLongUploadsStatus,
  validateVideoDurationForChannel,
  validateVideoPublicationForChannel,
} from "@/lib/videoPublicationPolicy";
import {
  getGoogleBusinessVideoPreparationDecision,
} from "@/lib/googleBusinessMediaPolicy";
import {
  describeGoogleBusinessMediaProbeFailures,
  filterGoogleBusinessMediaUrls,
  toGoogleBusinessMediaProbeDiagnostics,
} from "@/lib/googleBusinessMediaProbe";
import {
  acquireAsyncPublicationPreparationLease,
  BOOSTER_ASYNC_CHANNEL_EVENT_TYPE,
  BOOSTER_ASYNC_CHANNEL_LOCK_TTL_MS,
  BOOSTER_ASYNC_CHANNEL_SCOPE,
  completeAsyncPublicationPreparationLease,
  failAsyncPublicationPreparationLease,
  finalizeAsyncPublicationIfReady,
  isAsyncPublicationMarkedSubscriptionInactive,
  isAsyncPublicationTargetReady,
  materializePreparingAsyncChannelEvent,
  terminateAsyncPublicationForInactiveSubscription,
  updateAsyncChannelEvent,
  updateAsyncPublicationJobEvent,
} from "@/lib/boosterAsyncPublication";
import { claimRefreshGuardedChannel } from "@/lib/boosterRefreshLockRetry";
import {
  enqueueBoosterPublication,
  normalizeClientPreflightFailuresByChannel,
  normalizeClientPreflightFailuresByTarget,
} from "@/lib/boosterPublicationIngress";
import {
  buildBoosterPreparationDispatchReference,
  resolveBoosterPreparationDispatchReference,
} from "@/lib/boosterPreparationDispatch";
import { normalizeBoosterPublicationChannels } from "@/lib/boosterPublicationPolicy";
import { guardInrAgentAdminBoosterPublication } from "@/lib/inrAgentAdminPublishWorkerServer";
import {
  buildBoosterPublicationDispatchPlan,
  hasInvalidBoosterPublicationJson,
} from "@/lib/boosterPublicationDispatchPlan";
import {
  getChannelConnectionStates,
  type ChannelStates,
} from "@/lib/channelConnectionState";
import {
  isOfficialPublicationChannelConnected,
  publicationChannelRequiresReconnect,
} from "@/lib/publicationChannelAvailability";
import {
  isFacebookPublicationPlacementEnabled,
  normalizeFacebookPublicationPreferences,
} from "@/lib/facebookPublicationPreferences";
import {
  isInstagramPublicationPlacementEnabled,
  normalizeInstagramPublicationPreferences,
} from "@/lib/instagramPublicationPreferences";
import {
  getMetaTargetSettings,
  buildBoosterPublicationTargets,
  normalizeBoosterPublicationTargets,
  normalizeMetaPublicationSelection,
  stripMetaStoryOnlyPostContent,
} from "@/lib/metaPublicationTargets";

import {
  EMPTY_IMAGE_FORMATS,
  IMMEDIATE_PUBLISH_DUPLICATE_LOOKAHEAD_MINUTES,
  PUBLISH_IDEMPOTENCY_SCOPE,
  PUBLISH_IDEMPOTENCY_TTL_MS,
  asRecord,
  buildAsyncPreparedImagePayloads,
  buildEditableImageAttachments,
  buildOriginalImageAttachments,
  buildImmediateDuplicateMessage,
  buildPublishIdempotencyKey,
  buildPublishIdempotencyMetadata,
  buildQueuedPublicationSummary,
  buildResultsSummary,
  getRequiredImageFormatsForChannel,
  hasFinalImageGeometryDecision,
  isExpired,
  mergeImageFormats,
  normalizeChannelMediaMode,
  normalizeHashtag,
  normalizePublicationMediaType,
  normalizePublicHttpUrl,
  normalizeInstagramPublicationSettings,
  normalizeFacebookPublicationSettings,
  normalizeTiktokPublicationSettings,
  slugify,
  type ChannelKey,
  type ChannelMediaMode,
  type ImagePayload,
  type ImageSet,
  type ImagesByChannel,
  type JsonRecord,
  type PersistedVideoAttachment,
  type PostByChannel,
  type PostPayload,
} from "./publishNow.foundations";

import {
  buildInstagramPublishTokenCandidates,
  getLatestIntegrationRow,
  isGoogleBusinessImageError,
  normalizeVideoPayload,
  uploadImageSet,
} from "./publishNow.server-preparation";

import {
  createPublishNowImageContext,
  createPublishNowPostResolver,
  createPublishNowVideoContext,
} from "./publishNow.channel-context";

import { createPublishNowContinuations } from "./publishNow.continuations";

export const runtime = "nodejs";
export const maxDuration = 180;

const PUBLICATION_BUBBLE_KEYS: Record<ChannelKey, AppBubbleKey> = {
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
  youtube_shorts: "youtube_shorts",
  pinterest: "pinterest",
};

const PUBLICATION_CHANNEL_LABELS: Record<ChannelKey, string> = {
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
  youtube_shorts: "YouTube",
  pinterest: "Pinterest",
};

function getPublicationChannelState(
  states: ChannelStates,
  channel: ChannelKey,
) {
  switch (channel) {
    case "site_web": return states.site_web;
    case "inr_search": return states.inr_search;
    case "gmb": return states.gmb;
    case "facebook": return states.facebook;
    case "instagram": return states.instagram;
    case "threads": return states.threads;
    case "bluesky": return states.bluesky;
    case "snapchat": return states.snapchat;
    case "dailymotion": return states.dailymotion;
    case "linkedin": return states.linkedin;
    case "x": return states.x;
    case "tiktok": return states.tiktok;
    case "youtube_shorts": return states.youtube_shorts;
    case "pinterest": return states.pinterest;
    default: {
      const unsupportedChannel: never = channel;
      throw new Error(`Canal de publication inconnu: ${unsupportedChannel}`);
    }
  }
}

/** Read only: reject manual caption overflow before durable ingress or media work. */
async function validateBoosterInstagramPublication(userId: string, body: JsonRecord, placements: readonly string[], onValidatedContext?: (context: Readonly<{ websiteUrl: string; phone: string }>) => void): Promise<Response | null> {
  // Stories carry no caption. A combined Reel/Story selection still validates
  // the caption that will actually be sent with the Reel.
  if (placements.length && placements.every(placement => placement === "story")) return null;
  try {
    const [profileRes, configRes] = await Promise.all([
      supabaseAdmin.from("profiles").select("phone").eq("user_id", userId).maybeSingle(),
      supabaseAdmin.from("pro_tools_configs").select("settings").eq("user_id", userId).maybeSingle(),
    ]);
    if (profileRes.error || configRes.error) throw new Error("instagram_caption_context_unavailable");
    const phone = String(asRecord(profileRes.data).phone || "").trim();
    const siteWebUrl = String(asRecord(asRecord(asRecord(configRes.data).settings).site_web).url || "").trim();
    const defaults: BoosterCtaDefaults = { preferredWebsiteUrl: siteWebUrl, preferredWebsiteLabel: siteWebUrl ? "Site web connecté" : "", siteWebUrl, phone, preferredCta: "site" };
    const context = { websiteUrl: getPreferredWebsiteUrlForChannel("instagram", defaults), phone };
    const resolver = createPublishNowPostResolver({ post: asRecord(body.post) as PostPayload, postByChannel: asRecord(body.postByChannel) as PostByChannel });
    let post = resolver("instagram");
    const mode = normalizePublicationMediaType(asRecord(body.mediaModeByChannel).instagram || body.mediaType);
    if (mode === "images") {
      const rawChannelImages = asRecord(body.imagesByChannel).instagram;
      let images: unknown[] = Array.isArray(rawChannelImages) ? rawChannelImages : Array.isArray(body.images) ? body.images : [];
      const workspaceId = String(body.mediaWorkspaceId || "").trim();
      const strictMediaCutover = body.mediaPipelineCutoverV1 === true && isLegacyMediaTransportCutoverEnabled();
      if (workspaceId && (strictMediaCutover || !Array.isArray(rawChannelImages))) {
        // The media preparation path copies these same owned source metadata.
        // No download, signed media URL, conversion or status mutation is needed
        // to account for a link that will become part of the caption.
        const workspace = await supabaseAdmin.from("publication_workspaces").select("id").eq("id", workspaceId).eq("account_id", userId).maybeSingle();
        if (workspace.error || !workspace.data) throw new Error("instagram_caption_workspace_unavailable");
        const selected = await supabaseAdmin.from("publication_workspace_media")
          .select("position,media_settings,media_id,pro_media_library!inner(user_id,media_type,media_metadata)")
          .eq("workspace_id", workspaceId).eq("pro_media_library.user_id", userId).order("position", { ascending: true });
        if (selected.error) throw new Error("instagram_caption_images_unavailable");
        const workspaceImages = (selected.data || []).map((value: unknown) => asRecord(value)).filter(item => {
          const media = asRecord(Array.isArray(item.pro_media_library) ? item.pro_media_library[0] : item.pro_media_library);
          return media.user_id === userId && media.media_type === "image";
        }).slice(0, 5).map(item => {
          const media = asRecord(Array.isArray(item.pro_media_library) ? item.pro_media_library[0] : item.pro_media_library);
          const metadata = asRecord(media.media_metadata), settings = asRecord(item.media_settings);
          const directSource = asRecord(settings.source_metadata);
          const source = Object.keys(directSource).length ? directSource : asRecord(metadata.source_metadata || asRecord(metadata.media_settings).source_metadata);
          const interactions = normalizeImageInteractions(source.interactions)
            || normalizeImageInteractions(asRecord(source.source_metadata).interactions)
            || getMediaImageInteractions({ media_metadata: metadata });
          return { imageMeta: { ...(interactions ? { interactions } : {}) } };
        });
        if (workspaceImages.length) images = workspaceImages;
      }
      post = applyImageInteractionCtaFallback("instagram", post, getPrimaryImageInteractionLink(images));
    }
    const caption = getBoosterInstagramCaptionState(post, context);
    if (!caption.issue) {
      onValidatedContext?.(Object.freeze({ ...context }));
      return null;
    }
    const issue = caption.issue;
    return NextResponse.json({ ok: false, code: issue.code, error_code: issue.code, error: issue.message, user_message: issue.message, field: issue.field, length: issue.length, limit: issue.limit, excess: issue.excess, retryable: false }, { status: 400 });
  } catch {
    return NextResponse.json({ ok: false, code: "instagram_caption_validation_unavailable", retryable: true, error: "La légende Instagram n’a pas pu être vérifiée. Réessayez dans quelques instants ; aucune publication n’a été lancée." }, { status: 503 });
  }
}

async function getInstagramPlacementPreflightFailure(args: {
  userId: string;
  placement: "reel" | "story";
}): Promise<JsonRecord | null> {
  const { data, error } = await supabaseAdmin
    .from("pro_tools_configs")
    .select("settings")
    .eq("user_id", args.userId)
    .maybeSingle();

  if (error) {
    return {
      ok: false,
      code: "instagram_publication_preferences_unavailable",
      retryable: true,
      source: "server_preflight",
      placement: args.placement,
      error:
        "Les formats de publication Instagram ne peuvent pas être vérifiés pour le moment.",
    };
  }

  const rootSettings = asRecord(data?.settings);
  const instagramSettings = asRecord(rootSettings.instagram);
  const preferences = normalizeInstagramPublicationPreferences(
    instagramSettings.publicationPreferences,
  );
  if (
    isInstagramPublicationPlacementEnabled(args.placement, preferences)
  ) {
    return null;
  }

  return {
    ok: false,
    code: "instagram_publication_mode_disabled",
    retryable: false,
    source: "server_preflight",
    placement: args.placement,
    error:
      args.placement === "story"
        ? "Le format Story Instagram est désactivé dans les réglages du compte."
        : "Le format Reel Instagram est désactivé dans les réglages du compte.",
  };
}

async function getFacebookPlacementPreflightFailure(args: {
  userId: string;
  placement: "reel" | "story";
}): Promise<JsonRecord | null> {
  const { data, error } = await supabaseAdmin
    .from("pro_tools_configs")
    .select("settings")
    .eq("user_id", args.userId)
    .maybeSingle();
  if (error) {
    return {
      ok: false,
      code: "facebook_publication_preferences_unavailable",
      retryable: true,
      source: "server_preflight",
      placement: args.placement,
      error:
        "Les formats de publication Facebook ne peuvent pas être vérifiés pour le moment.",
    };
  }
  const rootSettings = asRecord(data?.settings);
  const facebookSettings = asRecord(rootSettings.facebook);
  const preferences = normalizeFacebookPublicationPreferences(
    facebookSettings.publicationPreferences,
  );
  if (isFacebookPublicationPlacementEnabled(args.placement, preferences)) {
    return null;
  }
  return {
    ok: false,
    code: "facebook_publication_mode_disabled",
    retryable: false,
    source: "server_preflight",
    placement: args.placement,
    error:
      args.placement === "story"
        ? "Le format Story Facebook est désactivé dans les réglages du compte."
        : "Le format Reel Facebook est désactivé dans les réglages du compte.",
  };
}

async function publishNowHandler(req: Request) {
  const storyWorkerDeadlineAt = Date.now() + 160_000;
  const publicationAttemptStartedAt = new Date().toISOString();
  let lifecycleWorkspaceId = "";
  let lifecycleUserId = "";
  let publishIdempotencyLockId: string | null = null;
  let shouldFailPublishIdempotencyLockOnError = false;
  let asyncFailureContext: {
    userId: string;
    publicationId: string;
    channel: ChannelKey;
    channelEventId: string;
    channelLockId: string | null;
    targetKey: string;
    targetCount: number;
  } | null = null;
  let asyncPreparationFailureContext: {
    userId: string;
    publicationId: string;
    preparationLockId: string | null;
  } | null = null;
  try {
    const cronUserId = isAuthorizedCronRequest(req)
      ? getCronUserIdFromRequest(req)
      : "";
    let userId = cronUserId;
    let actorAuthUserId: string | undefined;

    if (!userId) {
      const { errorResponse, activeUserId, authUserId } = await requireUser();
      if (errorResponse) return errorResponse;
      userId = activeUserId;
      actorAuthUserId = authUserId;

      const rl = await enforceRateLimit({
        name: "booster_publish",
        identifier: userId,
        limit: 20,
        window: "1 m",
        failClosed: false,
        fallbackLimit: 5,
      });
      if (rl) return rl;
    }

    let body = await req.json().catch(() => null);
    if (!body)
      return NextResponse.json(
        { error: "Données invalides." },
        { status: 400 },
      );

    const asyncPublicationId = cleanExecutionIdempotencyKey(
      body._asyncPublicationId,
    );
    const internalAsyncRequested = body._asyncChannelDispatch === true;
    const internalAsyncPreparationRequested =
      body._asyncPreparationDispatch === true;
    const asyncWorkerPublicationId =
      internalAsyncRequested || internalAsyncPreparationRequested
        ? asyncPublicationId
        : "";
    // Scheduled and async workers have no browser session, so the proxy's
    // expired-trial gate cannot protect the final network dispatch. Mark an
    // existing async job terminal before returning: it must not resume later.
    if (cronUserId) {
      try {
        const alreadyStopped = asyncWorkerPublicationId &&
          await isAsyncPublicationMarkedSubscriptionInactive({
            userId,
            publicationId: asyncWorkerPublicationId,
          });
        if (alreadyStopped) {
          return NextResponse.json(
            { ok: false, code: "subscription_inactive", retryable: false, error: "Publication interrompue : période d’essai expirée ou abonnement inactif." },
            { status: 403 },
          );
        }
        const activeAccountIds = await getActiveSubscriptionAccountIds([userId]);
        if (!activeAccountIds.has(userId)) {
          if (asyncWorkerPublicationId) {
            await terminateAsyncPublicationForInactiveSubscription({
              userId,
              publicationId: asyncWorkerPublicationId,
            });
          }
          return NextResponse.json(
            { ok: false, code: "subscription_inactive", retryable: false, error: "Publication interrompue : période d’essai expirée ou abonnement inactif." },
            { status: 403 },
          );
        }
      } catch {
        return NextResponse.json(
          { ok: false, code: "subscription_check_unavailable", retryable: true, error: "Vérification de l’abonnement indisponible." },
          { status: 503 },
        );
      }
    }

    const internalAsyncDispatch =
      internalAsyncRequested && Boolean(cronUserId) && isAuthorizedCronRequest(req);
    const internalAsyncPreparationDispatch =
      internalAsyncPreparationRequested &&
      Boolean(cronUserId) &&
      isAuthorizedCronRequest(req);
    const internalAsyncWorkerDispatch =
      internalAsyncDispatch || internalAsyncPreparationDispatch;
    if (
      (internalAsyncRequested && !internalAsyncDispatch) ||
      (internalAsyncPreparationRequested && !internalAsyncPreparationDispatch)
    ) {
      return NextResponse.json(
        { ok: false, code: "async_dispatch_unauthorized", error: "Dispatch interne non autorisé." },
        { status: 401 },
      );
    }
    const asyncChannelEventId = cleanExecutionIdempotencyKey(
      body._asyncChannelEventId,
    );

    if (internalAsyncPreparationDispatch && !asyncPublicationId) {
      return NextResponse.json(
        {
          ok: false,
          code: "async_preparation_invalid",
          error: "Le job interne de préparation est invalide.",
        },
        { status: 400 },
      );
    }
    if (internalAsyncPreparationDispatch) {
      const resolvedPreparation =
        await resolveBoosterPreparationDispatchReference({
          userId,
          publicationId: asyncPublicationId,
          body: asRecord(body),
        });
      if (!resolvedPreparation.ok) {
        return NextResponse.json(
          {
            ok: false,
            code: resolvedPreparation.code,
            retryable: resolvedPreparation.status >= 500,
            error: resolvedPreparation.error,
          },
          { status: resolvedPreparation.status },
        );
      }
      body = resolvedPreparation.body;
    }

    const agentAuthorization = await guardInrAgentAdminBoosterPublication({ supabase: supabaseAdmin,
      accountId: userId, actorAuthUserId, isCron: Boolean(cronUserId), body,
      asyncPublicationId: internalAsyncWorkerDispatch ? asyncPublicationId : undefined });
    if (!agentAuthorization.allowed) {
      return NextResponse.json({ ok: false, code: agentAuthorization.code, retryable: agentAuthorization.status >= 500,
        error: agentAuthorization.error }, { status: agentAuthorization.status });
    }

    // Preparation workers load their durable body above; validate that actual
    // payload rather than the small dispatch-reference envelope.
    let requestedSoundtrackId: string | null;
    let requestedSoundtrackByChannel: BoosterSoundtrackByChannel;
    let soundtrackStartMsByChannel: SoundtrackStartMsByChannel;
    try {
      requestedSoundtrackId = normalizeBoosterSoundtrackId(body.soundtrackId);
      requestedSoundtrackByChannel = normalizeBoosterSoundtrackByChannel(body.soundtrackByChannel);
      soundtrackStartMsByChannel = selectedSoundtrackStarts(normalizeSoundtrackStarts(body.soundtrackStartMsByChannel), requestedSoundtrackByChannel, requestedSoundtrackId);
      body.soundtrackStartMsByChannel = soundtrackStartMsByChannel;
    }
    catch {
      return NextResponse.json({ ok: false, code: "booster_soundtrack_invalid", retryable: false, error: "Choisissez une musique iNrCy disponible, « Auto » ou « Aucune »." }, { status: 400 });
    }
    body = normalizeSiteWebPublicationPayload(body);
    const normalizedChannels = normalizeBoosterPublicationChannels(
      body.channels,
    );
    const post = (body.post || {}) as PostPayload;
    const postByChannel = ((body.postByChannel || {}) as PostByChannel) || {};
    const idea = String(body.idea || "").trim();
    const selected = normalizedChannels.channels;
    const isolateScheduledChannelFailures =
      selected.length > 1 && Boolean(asRecord(body.origin).scheduledActionId);
    const clientPreflightFailuresByChannel = normalizeClientPreflightFailuresByChannel(
      body.clientPreflightFailuresByChannel, selected,
    );
    const clientPreflightFailuresByTarget = normalizeClientPreflightFailuresByTarget(
      body.clientPreflightFailuresByTarget, selected,
    );
    const mediaWorkspaceId = String(body.mediaWorkspaceId || "").trim();
    const strictMediaCutover =
      body.mediaPipelineCutoverV1 === true &&
      isLegacyMediaTransportCutoverEnabled();
    const requestedOriginSource = String(
      body.source || body.origin?.source || "",
    )
      .trim()
      .toLowerCase();
    // Keep these placeholders in preparation from the start. Never reopen an
    // existing failed target or skip any of the server access checks below.
    const videoDurationReviewChannels =
      !cronUserId && requestedOriginSource === "booster_manual" && !body.origin?.scheduledActionId
        ? getWorkspaceVideoDurationReviewChannels({
            channels: selected,
            failures: clientPreflightFailuresByChannel,
            mediaModes: asRecord(body.mediaModeByChannel),
            strictMediaCutover,
            workspaceId: mediaWorkspaceId,
          })
        : [];
    for (const channel of videoDurationReviewChannels) {
      delete clientPreflightFailuresByChannel[channel];
    }
    // Re-evaluate the real payload on each dispatch, including retries and
    // scheduled jobs. A forbidden target must not cancel the allowed ones.
    if (selected.includes("x") && !await (await import("@/lib/xChannelAccess")).hasXChannelAccess(userId, actorAuthUserId)) {
      const denied = { ok: false, source: "server_preflight", code: "x_premium_required", error: "L’accès à X nécessite le pack Premium pour les nouveaux abonnés.", retryable: false };
      if (selected.length === 1 && !internalAsyncWorkerDispatch) return NextResponse.json(denied, { status: 403 });
      clientPreflightFailuresByChannel.x = denied;
    }
    const snapchatMode = body.snapchatMode === "spotlight" ? "spotlight" : "story";
    const snapchatAccess = selected.includes("snapchat") &&
      await (await import("@/lib/premiumSocialAccess")).hasSnapchatAccess(userId, actorAuthUserId);
    if (selected.includes("snapchat") && !snapchatAccess) {
      const denied = { ok: false, source: "server_preflight", code: "bubble_access_disabled", error: "Snapchat est à venir.", retryable: false };
      if (selected.length === 1 && !internalAsyncWorkerDispatch) return NextResponse.json(denied, { status: 403 });
      clientPreflightFailuresByChannel.snapchat = denied;
    }
    if (snapchatAccess && body.snapchatMode != null && !["story", "spotlight"].includes(String(body.snapchatMode))) {
      return NextResponse.json({ ok: false, code: "snapchat_invalid_mode", retryable: false }, { status: 400 });
    }
    const socialSelected = selected.filter(ch => ch === "bluesky" || (ch === "snapchat" && snapchatAccess) || (ch === "dailymotion" && isChannelReleased(ch)));
    const premiumSelected = socialSelected.filter(requiresPremiumSocialAccess);
    if (premiumSelected.length && !await (await import("@/lib/premiumSocialAccess")).hasPremiumSocialAccess(userId, premiumSelected, actorAuthUserId)) {
      const denied = { ok: false, source: "server_preflight", code: "premium_social_required", error: "Un abonnement Premium actif est requis pour ce canal.", retryable: false };
      if (premiumSelected.length === selected.length && !internalAsyncWorkerDispatch) return NextResponse.json(denied, { status: 403 });
      for (const channel of premiumSelected) clientPreflightFailuresByChannel[channel] = denied;
    }
    if (selected.includes("dailymotion") && !isChannelReleased("dailymotion")) {
      const denied = { ok: false, source: "server_preflight", code: "bubble_access_disabled", error: "Ce canal est indisponible.", retryable: false };
      if (selected.length === 1 && !internalAsyncWorkerDispatch) return NextResponse.json(denied, { status: 403 });
      clientPreflightFailuresByChannel.dailymotion = denied;
    }
    const dailymotionForKids = typeof body.dailymotionForKids === "boolean" ? body.dailymotionForKids : undefined;
    if (selected.includes("dailymotion") && !clientPreflightFailuresByChannel.dailymotion) {
      const target = asRecord(postByChannel.dailymotion ?? (selected.length === 1 ? post : {}));
      const title = String(target.title ?? "").trim();
      const issue = dailymotionForKids === undefined
        ? { code: "dailymotion_audience_required", error: "Indiquez si la vidéo Dailymotion est destinée aux enfants." }
        : !title || Array.from(title).length > 255
          ? { code: "dailymotion_title_invalid", error: "Le titre Dailymotion doit contenir entre 1 et 255 caractères." }
          : (asRecord(body.mediaModeByChannel).dailymotion || body.mediaType) !== "video"
            ? { code: "dailymotion_video_required", error: "Dailymotion nécessite une vidéo." } : null;
      if (issue) {
        const failure = { ok: false, source: "server_preflight", ...issue, retryable: false };
        if (selected.length === 1 && !internalAsyncWorkerDispatch) return NextResponse.json(failure, { status: 400 });
        clientPreflightFailuresByChannel.dailymotion = failure;
      }
    }
    const socialLanguage = socialSelected.some(channel => !clientPreflightFailuresByChannel[channel])
      ? await (await import("@/lib/premiumSocialAccess")).premiumPublicationLanguage(userId,
          internalAsyncWorkerDispatch ? body.socialLanguage : undefined).catch(() => undefined)
      : undefined;
    let threadsPublicationSettings: ThreadsPublicationSettings | null = null;
    let threadsSettingsFailure: JsonRecord | null = null;
    if (selected.includes("threads")) {
      try {
        threadsPublicationSettings = parseThreadsPublicationSettings(body.threadsPublicationSettings);
        // Freeze the format before durable ingress. Old payloads remain Classic.
        body.threadsPublicationSettings = threadsPublicationSettings;
      } catch (error) {
        const failure = {
          ok: false,
          code: "threads_invalid_publication_mode",
          retryable: false,
          error: error instanceof Error ? error.message : "Le format Threads demandé est invalide.",
        };
        if (!isolateScheduledChannelFailures) return NextResponse.json(failure, { status: 400 });
        threadsSettingsFailure = failure;
      }
    }
    const metaPilotCanPublish = () => cronUserId
      ? isMetaChannelPilotEnabledForAccount(supabaseAdmin, userId)
      : isMetaChannelPilotEnabledForActorAndAccount(supabaseAdmin, userId);
    const shouldPreflightThreads = selected.includes("threads") && !threadsSettingsFailure &&
      (!isolateScheduledChannelFailures || !clientPreflightFailuresByChannel.threads);
    const shouldPreflightInstagram = selected.includes("instagram") &&
      (!isolateScheduledChannelFailures || !clientPreflightFailuresByChannel.instagram);
    let instagramLookupUnavailable = false;
    const loadDirectIntegration = async (channel: "threads" | "instagram") => {
      try {
        return await getLatestIntegrationRow(userId, channel, channel, channel,
          "id,user_id,provider,source,product,status,resource_id,access_token_enc,resource_label,meta,expires_at");
      } catch (error) {
        if (!isolateScheduledChannelFailures) throw error;
        if (channel === "instagram") instagramLookupUnavailable = true;
        return null;
      }
    };
    // Refresh direct tokens before connection-state checks can reject expiry.
    const [directThreads, directInstagram] = await Promise.all([
      shouldPreflightThreads ? loadDirectIntegration("threads") : null,
      shouldPreflightInstagram ? loadDirectIntegration("instagram") : null,
    ]);
    const instagramRequiresPilot = resolveInstagramAuthMode(asRecord(directInstagram).meta) === "instagram_login";
    // A channel worker runs as the account. Require actor approval before
    // deferring an integration whose Instagram auth mode could not be read.
    const unknownManualInstagramAuthMode = instagramLookupUnavailable && !cronUserId;
    if ((shouldPreflightThreads || instagramRequiresPilot || unknownManualInstagramAuthMode) && !(await metaPilotCanPublish())) {
      const denied = metaChannelPilotDeniedResponse();
      if (!isolateScheduledChannelFailures) return denied;
      const failure = asRecord(await denied.json());
      if (shouldPreflightThreads) clientPreflightFailuresByChannel.threads = failure;
      if (instagramRequiresPilot) clientPreflightFailuresByChannel.instagram = failure;
      else if (unknownManualInstagramAuthMode) clientPreflightFailuresByChannel.instagram = {
        ok: false,
        code: "instagram_connection_state_unavailable",
        error: "La connexion Instagram n’a pas pu être vérifiée. Réessayez dans quelques instants.",
        retryable: false,
      };
    }
    const threadsPreflightFailure = threadsSettingsFailure ?? (threadsPublicationSettings &&
      (!isolateScheduledChannelFailures || !clientPreflightFailuresByChannel.threads)
      ? await getThreadsPublicationPreflightFailure({ supabase: supabaseAdmin, accountId: userId,
          mode: threadsPublicationSettings.mode, hasMedia: hasSelectedThreadsPublicationMedia(body) })
      : null);
    const directIntegrations = [
      !threadsPreflightFailure && (!isolateScheduledChannelFailures || !clientPreflightFailuresByChannel.threads) ? directThreads : null,
      instagramRequiresPilot && (!isolateScheduledChannelFailures || !clientPreflightFailuresByChannel.instagram) ? directInstagram : null,
    ];
    for (const row of directIntegrations) {
      const integration = asRecord(row);
      if (integration.status !== "connected") continue;
      try {
        await ensureMetaDirectAccessToken(supabaseAdmin, integration);
      } catch (error) {
        if (!isolateScheduledChannelFailures) throw error;
        // The one-channel worker repeats this check before any publication.
      }
    }

    if (normalizedChannels.invalidChannels.length > 0) {
      return NextResponse.json(
        {
          ok: false,
          code: "unsupported_channel",
          retryable: false,
          error: "Un ou plusieurs canaux de publication ne sont pas pris en charge.",
          invalidChannels: normalizedChannels.invalidChannels,
        },
        { status: 400 },
      );
    }
    if (
      internalAsyncDispatch &&
      (selected.length !== 1 || !asyncPublicationId || !asyncChannelEventId)
    ) {
      return NextResponse.json(
        {
          ok: false,
          code: "async_dispatch_invalid",
          error: "Le dispatch interne doit cibler exactement un canal existant.",
        },
        { status: 400 },
      );
    }
    if (!selected.length) {
      return NextResponse.json(
        {
          ok: false,
          code: "channels_required",
          retryable: false,
          error: "Sélectionnez au moins 1 canal.",
        },
        { status: 400 },
      );
    }
    const storyResumeByChannel = asRecord(body.storySequenceResumeByChannel);
    if (body.storySequenceResumeByChannel !== undefined && (!body.storySequenceResumeByChannel || typeof body.storySequenceResumeByChannel !== "object" || Array.isArray(body.storySequenceResumeByChannel) || Object.entries(storyResumeByChannel).some(([channel, ref]) => !["facebook", "instagram"].includes(channel) || !selected.includes(channel as ChannelKey) || typeof ref !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(ref)))) {
      return NextResponse.json({ ok: false, code: "meta_story_resume_invalid", retryable: false, error: "La référence de reprise des Stories est invalide." }, { status: 400 });
    }
    const storyResumeMediaModes = asRecord(body.mediaModeByChannel);
    for (const channel of Object.keys(storyResumeByChannel)) {
      const resumedMode = Object.hasOwn(storyResumeMediaModes, channel)
        ? storyResumeMediaModes[channel]
        : normalizePublicationMediaType(body.mediaType);
      if (resumedMode !== "images") return NextResponse.json({ ok: false, code: "meta_story_resume_media_mismatch", retryable: false, error: "Reprenez cette séquence avec ses photos initiales et dans le même ordre. Aucune nouvelle Story n’a été publiée." }, { status: 400 });
    }
    if (Object.keys(storyResumeByChannel).length) body.mediaModeByChannel = {
      ...storyResumeMediaModes,
      ...Object.fromEntries(Object.keys(storyResumeByChannel).map(channel => [channel, "images"])),
    };
    // Legacy Story repairs remain Story-only. An explicit retry may also
    // contain a failed primary; retain that independently requested format.
    const explicitRetryTargets = Array.isArray(body.publicationTargets) ? body.publicationTargets.map(asRecord) : [];
    for (const channel of Object.keys(storyResumeByChannel)) {
      const retriesPrimary = explicitRetryTargets.some((target: JsonRecord) =>
        target.channel === channel && (target.placement === "classic" || target.placement === "reel"));
      if (!retriesPrimary) body[`${channel}PublicationSettings`] = { placement: "story" };
    }
    if (body.publicationTargets !== undefined && !internalAsyncWorkerDispatch) {
      const allowedTargets = buildBoosterPublicationTargets({ channels: selected,
        facebookPublicationSettings: body.facebookPublicationSettings,
        instagramPublicationSettings: body.instagramPublicationSettings });
      const requestedTargets = Array.isArray(body.publicationTargets) ? body.publicationTargets.map(asRecord)
        .map((target: JsonRecord) => ({ ...target, placement: target.placement ??
          allowedTargets.find(candidate => candidate.channel === target.channel)?.placement ?? null })) : [];
      const targetAllowed = (target: JsonRecord) => allowedTargets.some(candidate =>
        candidate.channel === target.channel && candidate.placement === (target.placement ?? null));
      if (!requestedTargets.length || requestedTargets.some((target: JsonRecord) => !targetAllowed(target)) ||
        selected.some(channel => !requestedTargets.some((target: JsonRecord) => target.channel === channel))) {
        return NextResponse.json({ ok: false, code: "publication_targets_invalid", retryable: false,
          error: "Choisissez uniquement les formats de publication à envoyer." }, { status: 400 });
      }
      // A targeted retry cannot recreate a format that already succeeded.
      for (const channel of ["facebook", "instagram"] as const) {
        if (!selected.includes(channel)) continue;
        body[`${channel}PublicationSettings`] = { placements: requestedTargets
          .filter((target: JsonRecord) => target.channel === channel).map((target: JsonRecord) => target.placement) };
      }
    }
    const requestedInstagramPublicationSelection =
      normalizeMetaPublicationSelection(body.instagramPublicationSettings);
    const requestedFacebookPublicationSelection =
      normalizeMetaPublicationSelection(body.facebookPublicationSettings);
    const requestedInstagramPlacements = selected.includes("instagram")
      ? requestedInstagramPublicationSelection.placements
      : [];
    const requestedFacebookPlacements = selected.includes("facebook")
      ? requestedFacebookPublicationSelection.placements
      : [];
    const requestedInstagramPublicationSettings = selected.includes(
      "instagram",
    )
      ? normalizeInstagramPublicationSettings(
          getMetaTargetSettings(requestedInstagramPlacements[0] || "classic"),
        )
      : null;
    const requestedFacebookPublicationSettings = selected.includes("facebook")
      ? normalizeFacebookPublicationSettings(
          getMetaTargetSettings(requestedFacebookPlacements[0] || "classic"),
        )
      : null;
    let validatedInstagramCtaContext: Readonly<{ websiteUrl: string; phone: string }> | undefined;
    if (shouldPreflightInstagram &&
      (!isolateScheduledChannelFailures || !clientPreflightFailuresByChannel.instagram)) {
      const invalidCaption = await validateBoosterInstagramPublication(userId, asRecord(body), requestedInstagramPlacements, context => { validatedInstagramCtaContext = context; });
      if (invalidCaption) {
        if (!isolateScheduledChannelFailures || ![400, 503].includes(invalidCaption.status)) return invalidCaption;
        if (invalidCaption.status === 400) {
          const failure = asRecord(await invalidCaption.json());
          for (const placement of requestedInstagramPlacements) {
            if (placement !== "story") clientPreflightFailuresByTarget[`instagram:${placement}`] = failure;
          }
        }
      }
    }
    // Older clients sent this Story-only incompatibility as a channel failure.
    if (clientPreflightFailuresByChannel.facebook?.code === "facebook_vertical_duration_invalid") {
      const placement = requestedFacebookPlacements.includes("story") ? "story" : "reel";
      clientPreflightFailuresByTarget[`facebook:${placement}`] = clientPreflightFailuresByChannel.facebook;
      delete clientPreflightFailuresByChannel.facebook;
    }
    if (threadsPreflightFailure &&
      (!isolateScheduledChannelFailures || threadsPreflightFailure.retryable !== true)) clientPreflightFailuresByChannel.threads = {
      ok: false, source: "server_preflight", threads_publication_mode: threadsPublicationSettings?.mode,
      ...threadsPreflightFailure,
    };
    if (!clientPreflightFailuresByChannel.instagram) {
      for (const placement of requestedInstagramPlacements) {
        if (placement === "classic" ||
          (isolateScheduledChannelFailures && clientPreflightFailuresByTarget[`instagram:${placement}`])) continue;
        const instagramPreflightFailure =
          await getInstagramPlacementPreflightFailure({ userId, placement });
        if (instagramPreflightFailure &&
          (!isolateScheduledChannelFailures || instagramPreflightFailure.retryable !== true)) {
          clientPreflightFailuresByTarget[`instagram:${placement}`] = instagramPreflightFailure;
        }
      }
    }
    if (!clientPreflightFailuresByChannel.facebook) {
      for (const placement of requestedFacebookPlacements) {
        if (placement === "classic") continue;
        const facebookPreflightFailure =
          await getFacebookPlacementPreflightFailure({ userId, placement });
        if (facebookPreflightFailure) {
          clientPreflightFailuresByTarget[`facebook:${placement}`] = facebookPreflightFailure;
        }
      }
    }
    // Validate only outputs that mix audio. A failed licence check must not
    // block a classic post, unrelated channels or an existing video's audio.
    const musicAccess = new Map<string, Promise<void>>();
    for (const channel of ["facebook", "instagram"] as const) {
      const placements = channel === "facebook" ? requestedFacebookPlacements : requestedInstagramPlacements;
      const id = Object.hasOwn(requestedSoundtrackByChannel, channel) ? requestedSoundtrackByChannel[channel] : requestedSoundtrackId;
      const mediaMode = asRecord(body.mediaModeByChannel)[channel] || body.mediaType;
      if (!id || mediaMode === "video" || clientPreflightFailuresByChannel[channel] || !placements.some(p => p !== "classic")) continue;
      try {
        if (!musicAccess.has(id)) musicAccess.set(id, assertBoosterSoundtrackAccess(userId, actorAuthUserId, id));
        await musicAccess.get(id);
      } catch {
        const denied = { ok: false, code: "booster_soundtrack_invalid", source: "server_preflight", retryable: false,
          error: "Cette musique n’est pas disponible pour cet établissement. Vérifiez la licence ou choisissez un autre titre." };
        if (selected.length === 1 && !placements.includes("classic") && !internalAsyncWorkerDispatch) return NextResponse.json(denied, { status: 400 });
        for (const placement of placements) if (placement !== "classic") clientPreflightFailuresByTarget[`${channel}:${placement}`] = denied;
      }
    }
    const dispatchableSelected = selected.filter(
      (channel) => !clientPreflightFailuresByChannel[channel],
    );
    body.clientPreflightFailuresByChannel = clientPreflightFailuresByChannel;
    body.clientPreflightFailuresByTarget = clientPreflightFailuresByTarget;
    lifecycleWorkspaceId = mediaWorkspaceId;
    lifecycleUserId = userId;

    const workspacePurpose = internalAsyncWorkerDispatch
      ? body._asyncWorkspacePurpose === "schedule"
        ? "schedule"
        : "publish"
      : Boolean(cronUserId) ||
          requestedOriginSource === "booster_scheduled" ||
          Boolean(body.origin?.scheduledActionId)
        ? "schedule"
        : "publish";

    if (!internalAsyncWorkerDispatch) {
      const ingressWorkflowTool = String(body.workflowTool || "")
        .trim()
        .toLowerCase();
      const ingressWorkflowAction = String(body.workflowAction || "")
        .trim()
        .toLowerCase();
      const ingressTrackType = String(body.workflowTrackType || "")
        .trim()
        .toLowerCase();
      const ingressIsValorisation =
        ingressWorkflowTool === "propulser" &&
        (ingressWorkflowAction === "valoriser" ||
          ingressTrackType === "valorize");
      const ingressEventModule = ingressIsValorisation ? "propulser" : "booster";
      const ingressEventType = ingressIsValorisation ? "valorize" : "publish";
      // A 202 is emitted only after the full preparation request and one
      // placeholder per channel have been committed durably. Without the
      // internal secret there is no recoverable worker path, so fail closed.
      if (!getCronSecret()) {
        return NextResponse.json(
          {
            ok: false,
            code: "publication_worker_unavailable",
            retryable: true,
            error: "Le service de publication en arrière-plan est indisponible.",
          },
          { status: 503 },
        );
      }

      const ingressOrigin = asRecord(body.origin);
      const ingressIdempotencyKey = buildPublishIdempotencyKey({
        body,
        origin: ingressOrigin,
      });
      const ingress = await enqueueBoosterPublication({
        userId,
        body: asRecord(body),
        channels: selected,
        videoDurationReviewChannels,
        module: ingressEventModule,
        finalEventType: ingressEventType,
        workspacePurpose,
        idempotencyScope: PUBLISH_IDEMPOTENCY_SCOPE,
        idempotencyKey: ingressIdempotencyKey,
        idempotencyTtlMs: PUBLISH_IDEMPOTENCY_TTL_MS,
        idempotencyMetadata: buildPublishIdempotencyMetadata({
          origin: ingressOrigin,
          channels: selected,
          source: requestedOriginSource,
        }),
      });

      if (ingress.state === "completed") {
        return NextResponse.json(ingress.response);
      }
      if (ingress.state === "error") {
        return NextResponse.json(ingress.response, { status: ingress.status });
      }

      const appOrigin = getAppOriginFromRequest(req);
      const internalHeaders = buildInternalCronHeaders(userId);
      if (Object.keys(ingress.preparationRequest).length) {
        after(async () => {
          try {
            await fetch(`${appOrigin}/api/booster/publish-now`, {
              method: "POST",
              headers: internalHeaders,
              body: JSON.stringify(
                buildBoosterPreparationDispatchReference({
                  publicationId: ingress.publicationId,
                  attempt: 1,
                }),
              ),
              cache: "no-store",
            });
          } catch (dispatchError) {
            // The durable parent remains queued; the one-minute cron owns retry.
            console.warn("[booster-async] initial preparation dispatch failed", {
              publicationId: ingress.publicationId,
              message:
                dispatchError instanceof Error
                  ? dispatchError.message
                  : String(dispatchError || ""),
            });
          }
        });
      }

      return NextResponse.json(ingress.response, { status: 202 });
    }

    if (internalAsyncPreparationDispatch) {
      const preparationLease = await acquireAsyncPublicationPreparationLease({
        userId,
        publicationId: asyncPublicationId,
      });
      if (
        preparationLease.state === "running" ||
        preparationLease.state === "completed"
      ) {
        return NextResponse.json(
          {
            ok: true,
            done: false,
            queued: true,
            asyncDispatch: true,
            status: "preparing",
            publication_id: asyncPublicationId,
          },
          { status: 202 },
        );
      }
      if (preparationLease.state === "unavailable") {
        return NextResponse.json(
          {
            ok: false,
            code: "async_preparation_lease_unavailable",
            retryable: true,
            error: "La préparation ne peut pas être verrouillée de façon sûre.",
          },
          { status: 503 },
        );
      }
      asyncPreparationFailureContext = {
        userId,
        publicationId: asyncPublicationId,
        preparationLockId: preparationLease.lock?.id || null,
      };
      await updateAsyncPublicationJobEvent({
        userId,
        publicationId: asyncPublicationId,
        patch: {
          status: "preparing",
          stage: "media_preparation",
          preparationAttempt: Math.max(
            1,
            Number(body._asyncPreparationAttempt || 1),
          ),
          preparationStartedAt: new Date().toISOString(),
          lastPreparationError: null,
        },
      });
    }
    const requestedMediaType = normalizePublicationMediaType(body.mediaType);
    const rawRequestedModes = asRecord(body.mediaModeByChannel);
    const requestContainsMedia = dispatchableSelected.some((channel) => {
      const mode = String(
        rawRequestedModes[channel] || requestedMediaType,
      ).trim();
      return mode === "images" || mode === "video";
    });
    const requestedMediaChannels = dispatchableSelected.filter((channel) => {
      const mode = String(
        rawRequestedModes[channel] || requestedMediaType,
      ).trim();
      return mode === "images" || mode === "video";
    });
    const requestedImageChannels = dispatchableSelected.filter((channel) => {
      const mode = String(
        rawRequestedModes[channel] || requestedMediaType,
      ).trim();
      return mode === "images";
    });
    const requestedVideoChannels = dispatchableSelected.filter((channel) => {
      const mode = String(
        rawRequestedModes[channel] || requestedMediaType,
      ).trim();
      return mode === "video";
    });
    const prepareMixedMediaBeforeDispatch = shouldPrepareMixedMediaBeforeDispatch({
      internalAsyncPreparationDispatch,
      preparationAttempt: body._asyncPreparationAttempt,
      imageChannelCount: requestedImageChannels.length,
      videoChannelCount: requestedVideoChannels.length,
    });
    let workspaceConsumption: WorkspacePublicationConsumption | null = null;
    let workspaceFallbackCode = "";
    let workspacePreparationState: Awaited<
      ReturnType<typeof prepareWorkspaceMediaForPublication>
    > | null = null;
    const deferredPreparationChannels = new Set<ChannelKey>();
    const terminalWorkspaceMediaChannels = new Set<ChannelKey>();
    if (
      internalAsyncPreparationDispatch &&
      Number(body._asyncPreparationAttempt || 1) <= 1 &&
      requestedMediaChannels.length > 0 &&
      dispatchableSelected.some(
        (channel) => !requestedMediaChannels.includes(channel),
      )
    ) {
      // First materialize and dispatch channels that need no media. The next
      // preparation attempt owns normalization for the deferred media set, so
      // one long FFmpeg job never delays a text-only channel.
      requestedMediaChannels.forEach((channel) =>
        deferredPreparationChannels.add(channel),
      );
    }

    const hasActiveRequestedMedia = requestedMediaChannels.some(
      (channel) => !deferredPreparationChannels.has(channel),
    );
    const activeRequestedMediaChannels = requestedMediaChannels.filter(
      (channel) => !deferredPreparationChannels.has(channel),
    );
    const activeRequestedMediaTypes = Array.from(
      new Set(
        activeRequestedMediaChannels.map((channel) =>
          String(rawRequestedModes[channel] || requestedMediaType).trim() ===
          "video"
            ? ("video" as const)
            : ("image" as const),
        ),
      ),
    );
    let consumableRequestedMediaChannels = activeRequestedMediaChannels;
    let consumableRequestedMediaTypes = activeRequestedMediaTypes;
    if (mediaWorkspaceId && hasActiveRequestedMedia) {
      try {
        if (
          internalAsyncPreparationDispatch &&
          strictMediaCutover &&
          requestContainsMedia
        ) {
          workspacePreparationState = await prepareWorkspaceMediaForPublication({
            accountId: userId,
            workspaceId: mediaWorkspaceId,
            mediaTypes: activeRequestedMediaTypes,
            videoChannels: activeRequestedMediaChannels.filter(
              (channel) =>
                String(
                  rawRequestedModes[channel] || requestedMediaType,
                ).trim() === "video",
            ),
          });
          if (
            activeRequestedMediaChannels.includes("pinterest") &&
            workspacePreparationState.terminalVideoThumbnailMediaIds.length > 0
          ) {
            terminalWorkspaceMediaChannels.add("pinterest");
          } else if (
            activeRequestedMediaChannels.includes("pinterest") &&
            workspacePreparationState.pendingVideoThumbnailMediaIds.length > 0
          ) {
            deferredPreparationChannels.add("pinterest");
          }

          if (prepareMixedMediaBeforeDispatch) {
            if (workspacePreparationState.terminalImageMediaIds.length > 0) {
              requestedImageChannels.forEach((channel) =>
                terminalWorkspaceMediaChannels.add(channel),
              );
            }
            if (workspacePreparationState.terminalVideoMediaIds.length > 0) {
              requestedVideoChannels.forEach((channel) =>
                terminalWorkspaceMediaChannels.add(channel),
              );
            }

            const mixedMediaStillPending = Boolean(
              workspacePreparationState.pendingMediaIds.length > 0 ||
                workspacePreparationState.pendingVideoThumbnailMediaIds.length > 0,
            );
            if (mixedMediaStillPending) {
              // Une publication mixte reste groupée tant qu'un média doit
              // réellement être préparé. Ainsi l'UI ne publie plus les photos,
              // puis ne revient plus tard à une préparation vidéo avant YouTube.
              requestedMediaChannels.forEach((channel) => {
                if (!terminalWorkspaceMediaChannels.has(channel)) {
                  deferredPreparationChannels.add(channel);
                }
              });
            }
          }
        }

        consumableRequestedMediaChannels = activeRequestedMediaChannels.filter(
          (channel) =>
            !deferredPreparationChannels.has(channel) &&
            !terminalWorkspaceMediaChannels.has(channel),
        );
        consumableRequestedMediaTypes = Array.from(
          new Set(
            consumableRequestedMediaChannels.map((channel) =>
              String(rawRequestedModes[channel] || requestedMediaType).trim() ===
              "video"
                ? ("video" as const)
                : ("image" as const),
            ),
          ),
        );

        if (consumableRequestedMediaTypes.length > 0) {
          workspaceConsumption = await resolveWorkspacePublicationConsumption({
            accountId: userId,
            workspaceId: mediaWorkspaceId,
            purpose: workspacePurpose,
            mediaTypes: consumableRequestedMediaTypes,
          });
        }
      } catch (workspaceError) {
        workspaceFallbackCode =
          workspaceError instanceof MediaWorkspaceConsumptionError
            ? workspaceError.code
            : "workspace_read_failed";
        const logWorkspaceFallback = workspaceFallbackCode === "workspace_media_not_ready"
          ? console.info
          : console.warn;
        logWorkspaceFallback("[booster-publish] workspace media fallback", {
          workspaceId: mediaWorkspaceId,
          purpose: workspacePurpose,
          code: workspaceFallbackCode,
          message:
            workspaceError instanceof Error
              ? workspaceError.message
              : String(workspaceError || "Erreur inconnue"),
        });
        if (strictMediaCutover) {
          if (internalAsyncPreparationDispatch) {
            const mediaChannels = consumableRequestedMediaChannels;
            const terminalMediaFailure = Boolean(
              workspacePreparationState?.terminalMediaIds.length,
            );
            const durableMediaStillPending = Boolean(
              workspacePreparationState?.pendingMediaIds.length,
            );
            if (terminalMediaFailure) {
              mediaChannels.forEach((channel) =>
                terminalWorkspaceMediaChannels.add(channel),
              );
            } else if (
              mediaChannels.length > 0 &&
              (durableMediaStillPending ||
                dispatchableSelected.some(
                  (channel) => !mediaChannels.includes(channel),
                ))
            ) {
              // Let channels without media leave immediately. Media channels
              // remain in their durable `preparing` placeholders and are
              // retried by the preparation cron once normalization is ready.
              mediaChannels.forEach((channel) =>
                deferredPreparationChannels.add(channel),
              );
            } else {
              throw workspaceError instanceof Error
                ? workspaceError
                : new Error("workspace_read_failed");
            }
          } else {
            const status =
              workspaceError instanceof MediaWorkspaceConsumptionError
                ? workspaceError.status
                : 503;
            return NextResponse.json(
              {
                ok: false,
                code: workspaceFallbackCode,
                error:
                  workspaceError instanceof Error
                    ? workspaceError.message
                    : "Le workspace média n'est pas prêt. Réessayez dans quelques instants.",
              },
              { status },
            );
          }
        }
      }
    }

    if (strictMediaCutover && requestContainsMedia && !mediaWorkspaceId) {
      if (internalAsyncPreparationDispatch) {
        requestedMediaChannels.forEach((channel) => {
          deferredPreparationChannels.delete(channel);
          terminalWorkspaceMediaChannels.add(channel);
        });
      } else {
        return NextResponse.json(
          {
            ok: false,
            code: "media_workspace_required",
            error: "Le workspace média est requis pour publier avec le nouveau pipeline.",
          },
          { status: 409 },
        );
      }
    }

    const activePreparationSelected = dispatchableSelected.filter(
      (channel) =>
        !deferredPreparationChannels.has(channel) &&
        !terminalWorkspaceMediaChannels.has(channel),
    );
    const workspaceHasImages = Boolean(workspaceConsumption?.images.length);
    const workspaceHasVideo = Boolean(workspaceConsumption?.video);

    let mediaType = requestedMediaType;
    if (workspaceHasVideo && !workspaceHasImages) mediaType = "video";
    if (workspaceHasImages && !workspaceHasVideo) mediaType = "images";

    const rawModeByChannel = (body.mediaModeByChannel || {}) as Record<
      string,
      unknown
    >;
    const defaultMediaMode: ChannelMediaMode =
      mediaType === "video" ? "video" : "images";
    const mediaModeByChannel = Object.fromEntries(
      selected.map((channel) => [
        channel,
        normalizeChannelMediaMode(rawModeByChannel[channel], defaultMediaMode),
      ]),
    ) as Partial<Record<ChannelKey, ChannelMediaMode>>;
    const preflightFailuresByChannel: Partial<
      Record<ChannelKey, JsonRecord>
    > = { ...clientPreflightFailuresByChannel };
    const setPreflightFailure = (
      channel: ChannelKey,
      failure: {
        code: string;
        error: string;
        retryable?: boolean;
        [key: string]: unknown;
      },
    ) => {
      if (preflightFailuresByChannel[channel]) return;
      preflightFailuresByChannel[channel] = {
        ok: false,
        retryable: failure.retryable !== false,
        ...failure,
      };
    };
    const videoSettingsByChannel = buildVideoSettingsByChannel({
      channels: selected,
      videoSettingsByChannel: body.videoSettingsByChannel,
      videoFormatByChannel: body.videoFormatByChannel,
      videoAdaptationModeByChannel: body.videoAdaptationModeByChannel,
    });
    if (requestedFacebookPlacements.some((placement) => placement !== "classic")) {
      videoSettingsByChannel.facebook = {
        format: "9_16",
        adaptationMode: "safe_frame",
      };
    }
    const tiktokPublicationSettings = normalizeTiktokPublicationSettings(
      body.tiktokPublicationSettings,
    );
    const instagramPublicationSettings = requestedInstagramPublicationSettings;
    const facebookPublicationSettings = requestedFacebookPublicationSettings;
    const canonicalInstagramPublicationSettings = selected.includes("instagram")
      ? requestedInstagramPublicationSelection
      : null;
    const canonicalFacebookPublicationSettings = selected.includes("facebook")
      ? requestedFacebookPublicationSelection
      : null;
    const pinterestPublicationSettings = asRecord(
      body.pinterestPublicationSettings,
    );
    const requestedPinterestBoardId = String(
      pinterestPublicationSettings.boardId ||
        pinterestPublicationSettings.board_id ||
        "",
    ).trim();
    const requestedPinterestBoardName = String(
      pinterestPublicationSettings.boardName ||
        pinterestPublicationSettings.board_name ||
        "",
    ).trim();
    const hasAnyImageChannel = activePreparationSelected.some(
      (channel) => mediaModeByChannel[channel] === "images",
    );
    const hasAnyVideoChannel = activePreparationSelected.some(
      (channel) => mediaModeByChannel[channel] === "video",
    );
    const rawImagesByChannelPayload = asRecord(body.imagesByChannel);
    const rawBaseImagesPayload: unknown[] = Array.isArray(body.images)
      ? body.images
      : [];
    const hasUsableImagePayload = (value: unknown) => {
      const image = asRecord(value);
      return Boolean(
        image.storagePath ||
          image.publicUrl ||
          image.renderedUrl ||
          image.originalPublicUrl ||
          image.originalUrl ||
          image.url ||
          image.dataUrl,
      );
    };
    const hasImageFallbackForChannel = (channel: ChannelKey) => {
      const channelImages = rawImagesByChannelPayload[channel];
      return (
        (Array.isArray(channelImages) &&
          channelImages.some((image: unknown) => hasUsableImagePayload(image))) ||
        rawBaseImagesPayload.some((image: unknown) =>
          hasUsableImagePayload(image),
        )
      );
    };
    if (strictMediaCutover) {
      selected.forEach((channel) => {
        const expectedMode = mediaModeByChannel[channel];
        if (
          expectedMode !== "images" &&
          expectedMode !== "video"
        ) {
          return;
        }
        if (deferredPreparationChannels.has(channel)) return;
        if (terminalWorkspaceMediaChannels.has(channel)) {
          setPreflightFailure(channel, {
            code: "workspace_media_preparation_failed",
            error:
              expectedMode === "images"
                ? workspacePreparationState?.terminalImageError ||
                  "Une image n’a pas pu être préparée pour la publication. Vérifiez son aperçu dans Modifier Média (iNrStudio) ou réimportez le fichier original complet."
                : "Le média n’a pas pu être préparé pour la publication. Vérifiez le fichier source et son aperçu avant de réessayer.",
            retryable: false,
          });
          return;
        }
        if (expectedMode === "images" && workspaceHasImages) return;
        if (expectedMode === "video" && workspaceHasVideo) return;
        if (expectedMode === "images" && hasImageFallbackForChannel(channel)) {
          return;
        }
        setPreflightFailure(channel, {
          code: "workspace_media_mismatch",
          error:
            workspaceConsumption?.mediaType === "none"
              ? "Le média est encore absent du workspace. Réessayez dans quelques instants."
              : "Le type de média du workspace ne correspond plus à ce canal.",
        });
      });
    }

    let images = hasAnyImageChannel
      ? ((Array.isArray(body.images) ? body.images : []) as ImagePayload[])
      : [];
    if (
      hasAnyImageChannel &&
      workspaceHasImages &&
      workspaceConsumption &&
      workspaceConsumption.images.length
    ) {
      images = workspaceConsumption.images;
    }

    let imagesByChannel = hasAnyImageChannel
      ? (((body.imagesByChannel || {}) as ImagesByChannel) || {})
      : {};
    const expectedImageCountByChannel = Object.fromEntries(
      selected.map((channel) => {
        const channelImages = Array.isArray(imagesByChannel[channel])
          ? (imagesByChannel[channel] as ImagePayload[])
          : [];
        const preservedAsyncCount = internalAsyncDispatch
          ? Math.max(
              0,
              Math.floor(Number(body._asyncExpectedImageCount || 0)),
            )
          : 0;
        return [
          channel,
          preservedAsyncCount || channelImages.length || images.length,
        ];
      }),
    ) as Partial<Record<ChannelKey, number>>;
    let imageSettingsByChannel = hasAnyImageChannel
      ? ((body.imageSettingsByChannel || {}) as Record<string, unknown>)
      : {};
    const verticalPlan = planBoosterVerticalImages(requestedOriginSource, {
      instagram: requestedInstagramPlacements,
      facebook: requestedFacebookPlacements,
    });
    const separateStoryImages: ImagesByChannel = {};

    if (
      strictMediaCutover &&
      hasAnyImageChannel &&
      workspaceHasImages &&
      workspaceConsumption
    ) {
      const imageChannels = activePreparationSelected.filter(
        (channel) =>
          mediaModeByChannel[channel] === "images" &&
          !preflightFailuresByChannel[channel],
      );
      const preparedImagesByChannel: ImagesByChannel = {};
      const preparedImageSettingsByChannel: Record<string, unknown> = {
        ...imageSettingsByChannel,
      };
      let imagePreparation: Awaited<
        ReturnType<typeof prepareBoosterImagesByChannelOnServer>
      > | null = null;
      try {
        imagePreparation = await prepareBoosterImagesByChannelOnServer({
          accountId: userId,
          workspaceId: mediaWorkspaceId,
          channels: imageChannels,
          verticalSourceChannels: verticalPlan.verticalOnly,
          images: workspaceConsumption.images,
          settingsByChannel: imageSettingsByChannel as any,
        });
      } catch (preparationError) {
        // A shared cache/download failure must not decide the fate of every
        // selected network. Retry preparation independently so a problem on
        // one channel is reported on that channel only.
        console.warn("[booster-publish] batch image preparation failed; isolating channels", {
          publicationId: asyncPublicationId,
          message:
            preparationError instanceof Error
              ? preparationError.message
              : String(preparationError || ""),
        });
        const isolated = await Promise.all(
          imageChannels.map(async (channel) => {
            try {
              return {
                channel,
                result: await prepareBoosterImagesByChannelOnServer({
                  accountId: userId,
                  workspaceId: mediaWorkspaceId,
                  channels: [channel],
                  verticalSourceChannels: verticalPlan.verticalOnly,
                  images: workspaceConsumption.images,
                  settingsByChannel: imageSettingsByChannel as any,
                }),
              };
            } catch (error) {
              return { channel, error };
            }
          }),
        );
        imagePreparation = {
          imagesByChannel: {},
          imageSettingsByChannel: {},
          warnings: [],
          failuresByChannel: {},
        };
        for (const attempt of isolated) {
          if ("result" in attempt && attempt.result) {
            Object.assign(imagePreparation.imagesByChannel, attempt.result.imagesByChannel);
            Object.assign(
              imagePreparation.imageSettingsByChannel,
              attempt.result.imageSettingsByChannel,
            );
            Object.assign(
              imagePreparation.failuresByChannel,
              attempt.result.failuresByChannel,
            );
            imagePreparation.warnings.push(...attempt.result.warnings);
            continue;
          }
          imagePreparation.failuresByChannel[attempt.channel] = {
            code: "workspace_image_preparation_failed",
            error: "Les images du workspace n’ont pas pu être préparées pour ce canal.",
            imageKeys: [],
            retryable: true,
          };
        }
      }
      // The mixed Classic + Story request needs a second set, in the same
      // selected order, prepared from the workspace before the durable split.
      // A failure here belongs to the Story only. Deferred channels enter
      // this block on their own preparation attempt.
      const workspaceImages = workspaceConsumption.images;
      await Promise.all(verticalPlan.separateStory.map(async channel => {
        const key = `${channel}:story`;
        if (!imageChannels.includes(channel) || preflightFailuresByChannel[channel] || clientPreflightFailuresByTarget[key]) return;
        try {
          const vertical = await prepareBoosterImagesByChannelOnServer({
            accountId: userId, workspaceId: mediaWorkspaceId, channels: [channel],
            images: workspaceImages, settingsByChannel: imageSettingsByChannel,
            verticalSourceChannels: [channel],
          });
          const failure = vertical.failuresByChannel[channel];
          const prepared = vertical.imagesByChannel[channel];
          if (failure) {
            clientPreflightFailuresByTarget[key] = { ok: false, ...failure };
          } else if (prepared?.length && prepared.every(image => image.publicationReady && image.storagePath && image.publicUrl)) {
            separateStoryImages[channel] = prepared as ImagePayload[];
            preparedImageSettingsByChannel[channel] = vertical.imageSettingsByChannel[channel] || imageSettingsByChannel[channel];
          } else {
            throw new Error("meta_story_sources_unavailable");
          }
        } catch {
          clientPreflightFailuresByTarget[key] = {
            ok: false, code: "workspace_image_preparation_failed", retryable: true,
            error: "Les photos originales de la Story n’ont pas pu être préparées. Réessayez cette Story.",
          };
        }
      }));
      imageChannels.forEach((channel) => {
        if (!imagePreparation) return;
        const preparationFailure = imagePreparation.failuresByChannel[channel];
        const primary = imagePreparation.imagesByChannel[channel] as ImagePayload[] | undefined;
        if (preparationFailure || !primary?.length) {
          const failure = {
            code: preparationFailure?.code || "workspace_image_preparation_failed",
            error: preparationFailure?.error || "Les images du workspace n'ont pas pu être préparées pour ce canal.",
            imageKeys: preparationFailure?.imageKeys,
            retryable: preparationFailure?.retryable,
            warnings: imagePreparation.warnings.filter(
              (warning) => warning.channel === channel,
            ),
          };
          if (separateStoryImages[channel]?.length) {
            clientPreflightFailuresByTarget[`${channel}:classic`] = { ok: false, ...failure };
            preparedImagesByChannel[channel] = separateStoryImages[channel];
          } else {
            setPreflightFailure(channel, failure);
          }
          return;
        }
        preparedImagesByChannel[channel] = primary;
        preparedImageSettingsByChannel[channel] =
          imagePreparation.imageSettingsByChannel[channel] ||
          imageSettingsByChannel[channel];
      });
      imagesByChannel = preparedImagesByChannel;
      imageSettingsByChannel = preparedImageSettingsByChannel;
    }

    const sourceGroups = groupPublicationVideoSources({
      channels: activePreparationSelected.filter(channel => mediaModeByChannel[channel] === "video"),
      body,
      useChannelSources: !strictMediaCutover && !workspaceHasVideo && !mediaWorkspaceId && requestedOriginSource.startsWith("inr_agent"),
    });
    const videoContexts = new Map<ChannelKey, ReturnType<typeof createPublishNowVideoContext>>();
    const trustedVideoChannels = new Set<ChannelKey>();
    let primaryVideo: PersistedVideoAttachment | null = null;
    for (const { body, channels: activePreparationSelected } of sourceGroups) {
      // En cutover strict, seule la vidéo canonique résolue depuis le workspace
      // peut atteindre les fournisseurs. Le payload historique reste disponible
      // uniquement lorsque le flag de rollback désactive le cutover.
      const legacyVideoResult = hasAnyVideoChannel && !strictMediaCutover
        ? await normalizeVideoPayload(body.video)
        : {
            video: null as PersistedVideoAttachment | null,
            error: undefined as string | undefined,
          };
      let publicationVideo = legacyVideoResult.video;
      let videoPayloadError = legacyVideoResult.error;
      let fallbackVideoCompatibilityProbedByServer = false;

      if (
        hasAnyVideoChannel &&
        workspaceHasVideo &&
        workspaceConsumption &&
        workspaceConsumption.video
      ) {
        const workspaceVideoResult = await normalizeVideoPayload(
          workspaceConsumption.video,
        );
        if (workspaceVideoResult.video) {
          publicationVideo = {
            ...workspaceVideoResult.video,
            thumbnailUrl:
              workspaceVideoResult.video.thumbnailUrl ||
              (!strictMediaCutover
                ? legacyVideoResult.video?.thumbnailUrl
                : null) ||
              null,
            thumbnailStoragePath:
              workspaceVideoResult.video.thumbnailStoragePath ||
              (!strictMediaCutover
                ? legacyVideoResult.video?.thumbnailStoragePath
                : null) ||
              null,
            thumbnailBucket:
              workspaceVideoResult.video.thumbnailBucket ||
              (!strictMediaCutover
                ? legacyVideoResult.video?.thumbnailBucket
                : null) ||
              null,
            transformedVariants: strictMediaCutover
              ? []
              : legacyVideoResult.video?.transformedVariants || [],
          };
          videoPayloadError = undefined;
        } else if (!publicationVideo) {
          videoPayloadError = workspaceVideoResult.error;
        }
      }

      if (
        !strictMediaCutover &&
        internalAsyncPreparationDispatch &&
        hasAnyVideoChannel &&
        publicationVideo &&
        !workspaceHasVideo
      ) {
        try {
          const fallbackProbe = await probeStoredBoosterVideoForPublication({
            accountId: userId,
            bucket: publicationVideo.bucket,
            storagePath: publicationVideo.storagePath,
          });
          publicationVideo = applyServerVideoFallbackAttestation(
            publicationVideo,
            fallbackProbe,
          );
          fallbackVideoCompatibilityProbedByServer = true;
          videoPayloadError = undefined;
        } catch (fallbackProbeError) {
          console.warn("[booster-publish] durable fallback video probe failed", {
            publicationId: asyncPublicationId,
            storagePath: publicationVideo.storagePath,
            message:
              fallbackProbeError instanceof Error
                ? fallbackProbeError.message
                : String(fallbackProbeError || ""),
          });
          // Keep only video channels in the durable preparation phase. Images
          // and text already leave independently; the cron retries the bounded
          // Storage probe and eventually reports a per-channel failure.
          if (internalAsyncPreparationDispatch) {
            activePreparationSelected
              .filter((channel) => mediaModeByChannel[channel] === "video")
              .forEach((channel) => deferredPreparationChannels.add(channel));
          }
        }
      }

      if (
        publicationVideo &&
        activePreparationSelected.includes("youtube_shorts") &&
        mediaModeByChannel.youtube_shorts === "video"
      ) {
        videoSettingsByChannel.youtube_shorts =
          getAutomaticVideoSettingsForPublication({
            channel: "youtube_shorts",
            settings: videoSettingsByChannel.youtube_shorts,
            durationSeconds:
              workspaceHasVideo &&
              (publicationVideo.sourceMetadata?.compatibilityProof ===
                "server_ffmpeg" ||
                publicationVideo.sourceMetadata?.compatibilityProof ===
                  "canonical_derivative")
                ? publicationVideo.duration
                : null,
          });
      }

      // A legacy/client payload can describe a video for the UI, but only the
      // workspace resolver can attest the bytes probed by FFmpeg (or a canonical
      // derivative produced by our pipeline). Never let client codec/FPS,
      // dimensions or duration authorize _or block_ the final dispatch.
      const hasTrustedPublicationVideoCompatibilityProof = Boolean(
        (workspaceHasVideo ||
          fallbackVideoCompatibilityProbedByServer ||
          (internalAsyncDispatch &&
            body._asyncTrustedVideoCompatibilityProof === true)) &&
          (publicationVideo?.sourceMetadata?.compatibilityProof ===
            "server_ffmpeg" ||
            publicationVideo?.sourceMetadata?.compatibilityProof ===
              "canonical_derivative"),
      );
      const trustedPublicationVideoMetadata =
        hasTrustedPublicationVideoCompatibilityProof
          ? publicationVideo?.sourceMetadata || null
          : null;
      const trustedPublicationVideoDuration =
        hasTrustedPublicationVideoCompatibilityProof
          ? publicationVideo?.duration ?? null
          : null;

      if (internalAsyncPreparationDispatch && Array.isArray(body._asyncVideoDurationReviewChannels)) {
        for (const channel of activePreparationSelected) {
          if (!body._asyncVideoDurationReviewChannels.includes(channel) ||
              deferredPreparationChannels.has(channel)) continue;
          const failure = getWorkspaceVideoDurationFailure(
            channel,
            strictMediaCutover && workspaceHasVideo ? trustedPublicationVideoDuration : null,
          );
          if (failure) setPreflightFailure(channel, failure);
        }
      }

      // Agent generates native channel formats ahead of publication. Never turn
      // an old incompatible clip into a letterboxed/cropped Reel behind the pro.
      if (requestedOriginSource.startsWith("inr_agent") && trustedPublicationVideoMetadata) {
        const sourceRatio = Number(trustedPublicationVideoMetadata.width) / Number(trustedPublicationVideoMetadata.height);
        for (const channel of activePreparationSelected) {
          if (mediaModeByChannel[channel] !== "video") continue;
          const format = videoSettingsByChannel[channel]?.format;
          const targetRatio = format === "9_16" ? 9 / 16 : format === "16_9" ? 16 / 9 : format === "1_1" ? 1 : null;
          if (targetRatio && sourceRatio > 0 && Math.abs(sourceRatio - targetRatio) / targetRatio > 0.001) {
            setPreflightFailure(channel, { code: "agent_video_format_requires_generation", retryable: false,
              error: "Cette vidéo nécessite une version au format du canal. Régénérez ses médias dans iNr’Agent : aucun fond ni recadrage automatique ne sera ajouté." });
          }
        }
      }

      if (strictMediaCutover && hasAnyVideoChannel && publicationVideo) {
        const sourceWidth = Number(trustedPublicationVideoMetadata?.width || 0) || null;
        const sourceHeight = Number(trustedPublicationVideoMetadata?.height || 0) || null;
        const videoVariantRequest = activePreparationSelected
          .filter(
            (channel) =>
              mediaModeByChannel[channel] === "video" &&
              !deferredPreparationChannels.has(channel) &&
              !preflightFailuresByChannel[channel],
          )
          .flatMap((channel) => {
            let requiresTechnicalGoogleBusinessVariant = false;
            if (channel === "gmb") {
              const decision = getGoogleBusinessVideoPreparationDecision({
                name: publicationVideo?.name,
                type: publicationVideo?.type,
                storagePath: publicationVideo?.storagePath,
                sizeBytes: publicationVideo?.size,
                durationSeconds: trustedPublicationVideoDuration,
                width: sourceWidth,
                height: sourceHeight,
                videoCodec: trustedPublicationVideoMetadata?.videoCodec,
                audioCodec: trustedPublicationVideoMetadata?.audioCodec,
                frameRate: trustedPublicationVideoMetadata?.frameRate,
                hasAudio: trustedPublicationVideoMetadata?.hasAudio,
                containerFormats:
                  trustedPublicationVideoMetadata?.containerFormats,
                pixelFormat: trustedPublicationVideoMetadata?.pixelFormat,
              });
              if (decision.action === "block") {
                setPreflightFailure("gmb", {
                  code: decision.errorCode,
                  error: decision.errorMessage,
                  retryable: false,
                });
                return [];
              }
              requiresTechnicalGoogleBusinessVariant =
                decision.action === "prepare";
            }
            const settings = videoSettingsByChannel[channel];
            if (
              (settings?.format || "original") === "original" &&
              !requiresTechnicalGoogleBusinessVariant
            ) {
              const validation = validateVideoPublicationForChannel({
                channel,
                name: publicationVideo?.name || "video.mp4",
                type: publicationVideo?.type,
                storagePath: publicationVideo?.storagePath,
                sizeBytes: publicationVideo?.size,
                durationSeconds: trustedPublicationVideoDuration,
                width: sourceWidth,
                height: sourceHeight,
                videoCodec: trustedPublicationVideoMetadata?.videoCodec,
                audioCodec: trustedPublicationVideoMetadata?.audioCodec,
                frameRate: trustedPublicationVideoMetadata?.frameRate,
                hasAudio: trustedPublicationVideoMetadata?.hasAudio,
                containerFormats:
                  trustedPublicationVideoMetadata?.containerFormats,
                pixelFormat: trustedPublicationVideoMetadata?.pixelFormat,
                requireCodecProof: true,
              });
              if (!validation.ok) {
                setPreflightFailure(channel, {
                  code: validation.reason,
                  error: validation.message,
                  retryable: false,
                });
              }
              // Original signifie réellement original pour tous les canaux dont
              // la source est déjà publiable. Google Business constitue la seule
              // exception technique : une source trop petite ou à normaliser est
              // dérivée dans son profil isolé, sans modifier les autres canaux.
              return [];
            }
            return [{
              key: `${channel}-${settings?.format || "original"}-${settings?.adaptationMode || "safe_frame"}`,
              channel: channel as any,
              format: settings?.format,
              adaptationMode: settings?.adaptationMode,
              publicationProfile: getVideoPublicationProfileForChannel(channel as any),
            }];
          });
        const videoSource = publicationVideo;
        const preparePublicationVariants = async (generateMissing: boolean) =>
          await prepareBoosterVideoVariantsOnServer({
            accountId: userId,
            workspaceId: mediaWorkspaceId,
            mediaId: videoSource.mediaId || undefined,
            generateMissing,
            source: {
              bucket: videoSource.bucket || "booster",
              storagePath: videoSource.storagePath,
              publicUrl: videoSource.publicUrl,
              url: videoSource.url,
              name: videoSource.name,
              type: videoSource.type,
              size: videoSource.size,
              duration: videoSource.duration,
              sourceMetadata: videoSource.sourceMetadata,
            },
            trustedSourceCompatibilityProof:
              hasTrustedPublicationVideoCompatibilityProof,
            variants: videoVariantRequest,
          });

        const collectInvalidVideoChannels = (
          candidateResult: Awaited<ReturnType<typeof preparePublicationVariants>>,
        ) =>
          videoVariantRequest.flatMap((request) => {
            const signature = buildVideoTransformSignature(
              request.format || "original",
              request.adaptationMode || "safe_frame",
              request.publicationProfile,
            );
            const variant = candidateResult.variants.find(
              (candidate) => candidate.signature === signature,
            );
            if (!variant?.publicUrl || !variant?.storagePath) {
              return [{
                channel: request.channel,
                signature,
                reason: "video_variant_required",
                message: "La variante vidéo explicitement choisie doit être prête avant publication sur ce canal.",
              }];
            }
            const validation = validateVideoPublicationForChannel({
              channel: request.channel,
              name: variant.name || `video-${request.channel}.mp4`,
              type: variant.contentType,
              storagePath: variant.storagePath,
              sizeBytes: variant.size,
              durationSeconds: variant.duration ?? videoSource.duration,
              width: variant.width,
              height: variant.height,
            });
            if (validation.ok) return [];
            return [{
              channel: request.channel,
              signature,
              reason: validation.reason,
              message: validation.message,
            }];
          });

        // Only the durable preparation worker may run FFmpeg. Channel workers
        // receive the persisted derivatives and therefore never regenerate.
        // A failed derivative is converted below into one channel preflight
        // failure; it never prevents the other channel jobs from being queued.
        const variantResult = await preparePublicationVariants(
          internalAsyncPreparationDispatch,
        );
        const invalidVideoChannels = collectInvalidVideoChannels(
          variantResult,
        );

        publicationVideo = {
          ...videoSource,
          transformedVariants: variantResult.variants,
        };
        invalidVideoChannels.forEach((invalid) => {
          const reason = String(
            invalid.reason || "workspace_video_preparation_pending",
          );
          setPreflightFailure(invalid.channel as ChannelKey, {
            code: reason,
            error:
              invalid.message ||
              "La vidéo est encore en cours de préparation pour ce canal. Patientez quelques instants puis relancez la publication.",
            retryable: ![
              "video_duration_too_long",
              "video_duration_too_short",
              "video_duration_account_limit_unknown",
              "video_duration_long_upload_not_allowed",
            ].includes(reason),
            signature: invalid.signature,
            preparationErrors: variantResult.errors,
          });
        });
      }

      const videoContext = createPublishNowVideoContext({
        publicationVideo,
        videoSettingsByChannel,
        selected: activePreparationSelected,
        mediaModeByChannel,
      });

      if (!strictMediaCutover && hasAnyVideoChannel && publicationVideo) {
        const invalidLegacyVideoChannels = activePreparationSelected
          .filter(
            (channel) =>
              mediaModeByChannel[channel] === "video" &&
              !deferredPreparationChannels.has(channel) &&
              !preflightFailuresByChannel[channel],
          )
          .flatMap((channel) => {
            if (channel === "gmb") {
              const decision = getGoogleBusinessVideoPreparationDecision({
                name: publicationVideo?.name,
                type: publicationVideo?.type,
                storagePath: publicationVideo?.storagePath,
                sizeBytes: publicationVideo?.size,
                durationSeconds: trustedPublicationVideoDuration,
                width: trustedPublicationVideoMetadata?.width,
                height: trustedPublicationVideoMetadata?.height,
                videoCodec: trustedPublicationVideoMetadata?.videoCodec,
                audioCodec: trustedPublicationVideoMetadata?.audioCodec,
                frameRate: trustedPublicationVideoMetadata?.frameRate,
                hasAudio: trustedPublicationVideoMetadata?.hasAudio,
                containerFormats:
                  trustedPublicationVideoMetadata?.containerFormats,
                pixelFormat: trustedPublicationVideoMetadata?.pixelFormat,
              });
              if (decision.action === "block") {
                setPreflightFailure("gmb", {
                  code: decision.errorCode,
                  error: decision.errorMessage,
                  retryable: false,
                });
                return [];
              }
            }
            const settings = videoSettingsByChannel[channel];
            const usesOriginalSource =
              !settings || settings.format === "original";
            const profile = getVideoPublicationProfileForChannel(channel as any);
            const signature = settings
              ? buildVideoTransformSignature(
                  settings.format,
                  settings.adaptationMode,
                  profile,
                )
              : "";
            const variant = settings
              ? publicationVideo.transformedVariants?.find(
                  (candidate) => candidate.signature === signature,
                )
              : null;
            const variantValidation = variant?.publicUrl && variant?.storagePath
              ? validateVideoPublicationForChannel({
                  channel,
                  name: variant.name || `video-${channel}.mp4`,
                  type: variant.contentType,
                  storagePath: variant.storagePath,
                  sizeBytes: variant.size,
                  durationSeconds: variant.duration ?? publicationVideo.duration,
                  width: variant.width,
                  height: variant.height,
                })
              : null;
            if (variantValidation?.ok) return [];

            const policy = getVideoPublicationPolicy(channel);
            const sourceValidation = validateVideoPublicationForChannel({
              channel,
              name: publicationVideo.name,
              type: publicationVideo.type,
              storagePath: publicationVideo.storagePath,
              sizeBytes: publicationVideo.size,
              durationSeconds: trustedPublicationVideoDuration,
              width: trustedPublicationVideoMetadata?.width,
              height: trustedPublicationVideoMetadata?.height,
              videoCodec: trustedPublicationVideoMetadata?.videoCodec,
              audioCodec: trustedPublicationVideoMetadata?.audioCodec,
              frameRate: trustedPublicationVideoMetadata?.frameRate,
              hasAudio: trustedPublicationVideoMetadata?.hasAudio,
              containerFormats:
                trustedPublicationVideoMetadata?.containerFormats,
              pixelFormat: trustedPublicationVideoMetadata?.pixelFormat,
              requireCodecProof: true,
            });
            const sourceDirectlyPublishable =
              hasTrustedPublicationVideoCompatibilityProof &&
              canPublishVideoSourceDirectly({
                name: publicationVideo.name,
                type: publicationVideo.type,
                storagePath: publicationVideo.storagePath,
                sizeBytes: publicationVideo.size,
                maxBytes: policy.maxBytes,
                videoCodec: trustedPublicationVideoMetadata?.videoCodec,
                audioCodec: trustedPublicationVideoMetadata?.audioCodec,
                frameRate: trustedPublicationVideoMetadata?.frameRate,
                hasAudio: trustedPublicationVideoMetadata?.hasAudio,
                containerFormats:
                  trustedPublicationVideoMetadata?.containerFormats,
                pixelFormat: trustedPublicationVideoMetadata?.pixelFormat,
                requireCodecProof: true,
              }) && sourceValidation.ok;
            if (usesOriginalSource && sourceDirectlyPublishable) {
              return [];
            }

            const failedValidation =
              variantValidation && !variantValidation.ok
                ? variantValidation
                : sourceValidation;
            return [{
              channel,
              signature: signature || null,
              reason: failedValidation.ok
                ? "publishable_video_missing"
                : failedValidation.reason,
              message: failedValidation.ok
                ? "La variante vidéo demandée n’est pas encore prête."
                : failedValidation.message,
            }];
          });
        invalidLegacyVideoChannels.forEach((invalid) => {
          const reason = String(invalid.reason || "video_variant_required");
          setPreflightFailure(invalid.channel as ChannelKey, {
            code: reason,
            error:
              invalid.message ||
              "La vidéo doit être préparée en MP4 compatible avec les limites de ce canal avant publication.",
            retryable: ![
              "video_duration_too_long",
              "video_duration_too_short",
              "video_duration_account_limit_unknown",
              "video_duration_long_upload_not_allowed",
            ].includes(reason),
            signature: invalid.signature,
          });
        });
      }

      if (hasAnyVideoChannel && videoPayloadError) {
        activePreparationSelected
          .filter((channel) => mediaModeByChannel[channel] === "video")
          .forEach((channel) =>
            setPreflightFailure(channel, {
              code: "video_payload_invalid",
              error: videoPayloadError,
              retryable: false,
            }),
          );
      }
      if (hasAnyVideoChannel && !publicationVideo) {
        activePreparationSelected
          .filter((channel) => mediaModeByChannel[channel] === "video")
          .forEach((channel) =>
            setPreflightFailure(channel, {
              code: "video_required",
              error: "Ajoutez une vidéo avant de publier sur ce canal.",
              retryable: false,
            }),
          );
      }
      primaryVideo ??= publicationVideo;
      for (const channel of activePreparationSelected) {
        videoContexts.set(channel, videoContext);
        if (hasTrustedPublicationVideoCompatibilityProof) trustedVideoChannels.add(channel);
      }
    }
    const publicationVideo = primaryVideo;
    const getPublicationVideoForChannel = (channel: ChannelKey) => videoContexts.get(channel)?.getPublicationVideoForChannel(channel) ?? null;
    const buildPublicationVideoByChannel = () => Object.fromEntries([...videoContexts.keys()]
      .map(channel => [channel, getPublicationVideoForChannel(channel)])) as Partial<Record<ChannelKey, PersistedVideoAttachment>>;

    const workflowToolRaw = String(body.workflowTool || "")
      .trim()
      .toLowerCase();
    const workflowActionRaw = String(body.workflowAction || "")
      .trim()
      .toLowerCase();
    const workflowTrackTypeRaw = String(body.workflowTrackType || "")
      .trim()
      .toLowerCase();
    const isValorisation =
      workflowToolRaw === "propulser" &&
      (workflowActionRaw === "valoriser" ||
        workflowTrackTypeRaw === "valorize");
    const eventModule = isValorisation ? "propulser" : "booster";
    const eventType = isValorisation ? "valorize" : "publish";
    const workflowAction = isValorisation ? "valoriser" : "publier";
    const originSource = String(
      body.source || body.origin?.source || "",
    ).trim();
    const origin = (() => {
      if (originSource === "inr_agent") {
        return {
          source: "inr_agent",
          label:
            String(body.origin?.label || "iNr'Agent").trim() || "iNr'Agent",
          agentActionId:
            String(
              body.inrAgentActionId || body.origin?.agentActionId || "",
            ).trim() || null,
          scheduledActionId:
            String(body.origin?.scheduledActionId || "").trim() || null,
          automationKey:
            String(
              body.automationKey || body.origin?.automationKey || "publish",
            ).trim() || "publish",
          workflowTool: eventModule,
          workflowAction,
        };
      }
      if (originSource === "booster_scheduled") {
        return {
          source: "booster_scheduled",
          label:
            String(body.origin?.label || "Booster programmé").trim() ||
            "Booster programmé",
          scheduledActionId:
            String(body.origin?.scheduledActionId || "").trim() || null,
          automationKey:
            String(body.origin?.automationKey || "publish").trim() || "publish",
          workflowTool: eventModule,
          workflowAction,
        };
      }
      if (originSource === "booster_manual" || originSource === "manual") {
        return {
          source: originSource,
          label:
            String(
              body.origin?.label ||
                (originSource === "booster_manual" ? "Booster" : "Manuel"),
            ).trim() || "Booster",
          workflowTool: eventModule,
          workflowAction,
        };
      }
      return null;
    })();
    const originRecord = asRecord(origin);
    const scheduledActionId = String(
      body.origin?.scheduledActionId || originRecord.scheduledActionId || "",
    ).trim();
    const isScheduledExecution =
      internalAsyncWorkerDispatch
        ? workspacePurpose === "schedule"
        : Boolean(cronUserId) ||
          origin?.source === "booster_scheduled" ||
          Boolean(origin?.source === "inr_agent" && scheduledActionId);
    const shouldCheckImmediateDuplicate =
      !internalAsyncDispatch &&
      eventType === "publish" &&
      !isScheduledExecution &&
      body.skipScheduledDuplicateCheck !== true &&
      body.allowDuplicateImmediatePublish !== true;

    const syncMediaWorkspaceLifecycle = async (
      status: "publishing" | "published" | "failed",
      metadata: Record<string, unknown> = {},
    ) => {
      if (!mediaWorkspaceId) return;
      await syncPublicationWorkspaceContext({
        accountId: userId,
        workspaceId: mediaWorkspaceId,
        operation: "publish",
        idea,
        selectedChannels: selected,
        generatedContent: { postByChannel },
        status,
        metadata: {
          executionSource: origin?.source || originSource || "manual",
          scheduledExecution: isScheduledExecution,
          consumptionSource: strictMediaCutover ? "workspace_cutover_v1" : workspaceConsumption?.source || "legacy_fallback",
          consumptionPurpose: workspacePurpose,
          workspaceRevisionRead: workspaceConsumption?.workspaceRevision || null,
          workspaceFallbackCode: workspaceFallbackCode || null,
          ...metadata,
        },
      }).catch((workspaceSyncError) => {
        console.warn("[booster-publish] workspace lifecycle sync skipped", {
          workspaceId: mediaWorkspaceId,
          status,
          message:
            workspaceSyncError instanceof Error
              ? workspaceSyncError.message
              : String(workspaceSyncError || "Erreur inconnue"),
        });
      });
    };

    if (shouldCheckImmediateDuplicate) {
      const duplicate = await findSimilarUpcomingScheduledPublication({
        supabase: supabaseAdmin,
        userId,
        channels: selected,
        payload: {
          ...body,
          channels: selected,
          post,
          postByChannel,
        },
        lookaheadMinutes: IMMEDIATE_PUBLISH_DUPLICATE_LOOKAHEAD_MINUTES,
      });

      if (duplicate.duplicate) {
        const duplicateMessage = buildImmediateDuplicateMessage(duplicate);
        if (internalAsyncPreparationDispatch) {
          const persistedEventIds = asRecord(body._asyncChannelEventIds);
          const duplicateTargets = normalizeBoosterPublicationTargets({
            value: body._asyncPublicationTargets,
            channels: selected,
            instagramPublicationSettings:
              requestedInstagramPublicationSelection,
            facebookPublicationSettings: requestedFacebookPublicationSelection,
          });
          const duplicateFailure = {
            ok: false,
            code: "scheduled_publication_duplicate",
            retryable: false,
            error: duplicateMessage,
            duplicate,
          };
          await Promise.all(
            duplicateTargets.map((target) =>
              updateAsyncChannelEvent({
                userId,
                eventId: cleanExecutionIdempotencyKey(
                  persistedEventIds[target.key],
                ),
                patch: {
                  status: "failed",
                  channel: target.channel,
                  targetKey: target.key,
                  placement: target.placement,
                  result: duplicateFailure,
                  completedAt: new Date().toISOString(),
                },
              }),
            ),
          );
          await completeAsyncPublicationPreparationLease({
            lockId: asyncPreparationFailureContext?.preparationLockId || null,
            publicationId: asyncPublicationId,
          });
          asyncPreparationFailureContext = null;
          const finalization = await finalizeAsyncPublicationIfReady({
            userId,
            publicationId: asyncPublicationId,
          });
          return NextResponse.json({
            ...asRecord(finalization.payload),
            ok: false,
            queued: false,
            asyncDispatch: true,
            publication_id: asyncPublicationId,
          });
        }
        return NextResponse.json(
          {
            ok: false,
            error: duplicateMessage,
            user_message: duplicateMessage,
            code: "scheduled_publication_duplicate",
            duplicate,
          },
          { status: 409 },
        );
      }
    }

    const publishIdempotencyKey = internalAsyncWorkerDispatch
      ? cleanExecutionIdempotencyKey(body._asyncParentIdempotencyKey)
      : buildPublishIdempotencyKey({ body, origin });
    const publishIdempotency = internalAsyncWorkerDispatch
      ? { state: "acquired" as const, lock: null }
      : publishIdempotencyKey
        ? await acquireExecutionIdempotencyLock({
            supabase: supabaseAdmin,
            userId,
            scope: PUBLISH_IDEMPOTENCY_SCOPE,
            idempotencyKey: publishIdempotencyKey,
            ttlMs: PUBLISH_IDEMPOTENCY_TTL_MS,
            metadata: buildPublishIdempotencyMetadata({
              origin,
              channels: selected,
              source: origin?.source || originSource || "",
            }),
          })
        : { state: "acquired" as const, lock: null };

    if (publishIdempotency.state === "completed") {
      return NextResponse.json(
        buildCompletedExecutionResponse(publishIdempotency.lock),
      );
    }

    if (publishIdempotency.state === "running") {
      return NextResponse.json(
        buildRunningExecutionResponse(publishIdempotency.lock),
        {
          status: 425,
          headers: { "Retry-After": "60" },
        },
      );
    }

    publishIdempotencyLockId = internalAsyncWorkerDispatch
      ? cleanExecutionIdempotencyKey(body._asyncParentIdempotencyLockId) || null
      : publishIdempotency.lock?.id || null;
    shouldFailPublishIdempotencyLockOnError =
      !internalAsyncWorkerDispatch && Boolean(publishIdempotencyLockId);

    const hadAnyImageInput =
      hasAnyImageChannel &&
      (images.length > 0 ||
        workspaceHasImages ||
        Object.values(imagesByChannel).some(
          (value) => Array.isArray(value) && value.length > 0,
        ));

    const publicationId = internalAsyncWorkerDispatch
      ? asyncPublicationId
      : randomUUID();
    const automaticPublicationSoundtrackId = selectAiMediaSoundtrack(idea, { selectionKey: `${userId}:${publicationId}:publication-music` }).id;
    const publicationSoundtrackId = requestedSoundtrackId ?? automaticPublicationSoundtrackId;
    const publicationSoundtrackByChannel = resolveBoosterSoundtrackByChannel(requestedSoundtrackByChannel, requestedSoundtrackId, automaticPublicationSoundtrackId);
    // Auto also reaches the channel worker as a concrete track. Only a new
    // dispatch carrying the original manual selection can opt into continuity.
    function hasExplicitLocalStorySoundtrack(channel: "facebook" | "instagram") {
      const id = Object.hasOwn(requestedSoundtrackByChannel, channel) ? requestedSoundtrackByChannel[channel] : requestedSoundtrackId;
      return Boolean(findAiMediaSoundtrack(id)) && (!internalAsyncDispatch || body._asyncExplicitStorySoundtrackId === id);
    }
    let asyncChannelLockId: string | null = null;
    let guardedDispatch: Awaited<ReturnType<typeof claimRefreshGuardedChannel>> = null;

    if (internalAsyncDispatch) {
      const channel = selected[0];
      if (!(await isAsyncPublicationTargetReady({ userId, publicationId, eventId: asyncChannelEventId }))) {
        return NextResponse.json({ ok: true, done: false, queued: true, asyncDispatch: true,
          publication_id: publicationId, channel, code: "publication_target_waiting_for_primary",
          pollAfterMs: 3_000 }, { status: 202, headers: { "Retry-After": "3" } });
      }
      const threadsContinuationAttempt = Math.max(0, Math.floor(Number(body._threadsContinuationAttempt || 0)));
      const instagramVideoContinuationAttempt = Math.max(
        0,
        Math.floor(Number(body._instagramVideoContinuationAttempt || 0)),
      );
      const youtubeUploadContinuationAttempt = Math.max(
        0,
        Math.floor(Number(body._youtubeUploadContinuationAttempt || 0)),
      );
      const pinterestVideoContinuationAttempt = Math.max(
        0,
        Math.floor(Number(body._pinterestVideoContinuationAttempt || 0)),
      );
      const asyncTargetKey = cleanExecutionIdempotencyKey(
        body._asyncTargetKey,
      );
      const channelTargetIdempotencyKey = asyncTargetKey
        ? `${publicationId}:${asyncTargetKey}`
        : `${publicationId}:${channel}`;
      const channelIdempotencyKey =
        channel === "threads" && Object.keys(asRecord(body._threadsCheckpoint)).length > 0 && threadsContinuationAttempt > 0
          ? `${channelTargetIdempotencyKey}:threads:${threadsContinuationAttempt}`
          : channel === "instagram" &&
        Object.keys(asRecord(body._instagramVideoCheckpoint)).length > 0 &&
        instagramVideoContinuationAttempt > 0
          ? `${channelTargetIdempotencyKey}:video:${instagramVideoContinuationAttempt}`
          : channel === "youtube_shorts" &&
              Object.keys(asRecord(body._youtubeUploadCheckpoint)).length > 0 &&
              youtubeUploadContinuationAttempt > 0
            ? `${channelTargetIdempotencyKey}:video:${youtubeUploadContinuationAttempt}`
            : channel === "pinterest" &&
                body._pinterestVideoCheckpoint !== null &&
                body._pinterestVideoCheckpoint !== undefined &&
                pinterestVideoContinuationAttempt > 0
              ? `${channelTargetIdempotencyKey}:video:${pinterestVideoContinuationAttempt}`
              : channelTargetIdempotencyKey;
      const channelExecution = await acquireExecutionIdempotencyLock({
        supabase: supabaseAdmin,
        userId,
        scope: BOOSTER_ASYNC_CHANNEL_SCOPE,
        idempotencyKey: channelIdempotencyKey,
        ttlMs: BOOSTER_ASYNC_CHANNEL_LOCK_TTL_MS,
        metadata: {
          publicationId,
          channel,
          targetKey: asyncTargetKey || channel,
          channelEventId: asyncChannelEventId,
          asyncDispatch: true,
        },
      });

      if (channelExecution.state === "completed") {
        await finalizeAsyncPublicationIfReady({ userId, publicationId }).catch(
          () => undefined,
        );
        return NextResponse.json(
          buildCompletedExecutionResponse(channelExecution.lock),
        );
      }

      if (channelExecution.state === "running") {
        return NextResponse.json(
          {
            ...buildRunningExecutionResponse(channelExecution.lock),
            queued: true,
            asyncDispatch: true,
            publication_id: publicationId,
            channel,
          },
          { status: 425, headers: { "Retry-After": "60" } },
        );
      }

      // Le claim arrive avant tout upload/dérivé par canal. Le départ initial
      // compte déjà comme tentative 1 dans l'événement créé par le parent ; le
      // worker ne double donc plus le compteur du cron.
      asyncChannelLockId = channelExecution.lock?.id || null;
      if (channel === "x" || channel === "bluesky" || channel === "tiktok") {
        guardedDispatch = await claimRefreshGuardedChannel({
          userId, publicationId, channel, eventId: asyncChannelEventId,
          lock: channelExecution.lock, tiktokCheckpoint: body._tiktokUploadCheckpoint,
        });
        if (!guardedDispatch) {
          return NextResponse.json({ ok: false, code: "async_channel_claim_unavailable",
            publication_id: publicationId, channel }, { status: 409 });
        }
      }
      asyncFailureContext = {
        userId,
        publicationId,
        channel,
        channelEventId: asyncChannelEventId,
        channelLockId: asyncChannelLockId,
        targetKey: asyncTargetKey || channel,
        targetCount: Math.max(1, Number(body._asyncTargetCount || 1)),
      };
      if (!guardedDispatch) {
        await updateAsyncChannelEvent({
          userId,
          eventId: asyncChannelEventId,
          patch: {
            status: "processing",
            startedAt: new Date().toISOString(),
            channel,
          },
        });
        await supabaseAdmin
          .from("publication_deliveries")
          .update({ status: "processing", error: null })
          .eq("publication_id", publicationId)
          .eq("user_id", userId)
          .eq("channel", channel);
      }
    }
    const publicationVideoByChannel = buildPublicationVideoByChannel();

    const resolveChannelPost = createPublishNowPostResolver({
      post,
      postByChannel,
    });

    const getChannelPost = (channel: ChannelKey) => {
      const channelImages = Array.isArray(imagesByChannel?.[channel])
        ? (imagesByChannel[channel] as ImagePayload[])
        : images;
      // A video's CTA must never come from another channel's image pool.
      // An explicit empty image selection also stays empty.
      // Meta's Story endpoint has no link-sticker field: keep the raster link
      // metadata for the web, but never pretend it became a Facebook CTA.
      const isFacebookStory =
        channel === "facebook" &&
        facebookPublicationSettings?.placement === "story";
      const interactionLink =
        mediaModeByChannel[channel] === "images" && !isFacebookStory
        ? getPrimaryImageInteractionLink(channelImages)
        : null;
      return applyImageInteractionCtaFallback(
        channel,
        resolveChannelPost(channel),
        interactionLink,
      );
    };

    const getChannelPostForPlacement = (
      channel: ChannelKey,
      placement: string | null | undefined,
    ) => {
      if ((channel === "facebook" || channel === "instagram") && placement === "story") {
        return stripMetaStoryOnlyPostContent(resolveChannelPost(channel), { placement: "story" });
      }
      if (channel !== "facebook") return getChannelPost(channel);
      const channelImages = Array.isArray(imagesByChannel?.[channel])
        ? (imagesByChannel[channel] as ImagePayload[])
        : images;
      const interactionLink =
        mediaModeByChannel[channel] === "images" && placement !== "story"
          ? getPrimaryImageInteractionLink(channelImages)
          : null;
      return applyImageInteractionCtaFallback(
        channel,
        resolveChannelPost(channel),
        interactionLink,
      );
    };

    if (!internalAsyncDispatch) {
      await syncMediaWorkspaceLifecycle("publishing", {
        publicationId,
        attemptedChannels: selected,
      });
    }

    const selectedImageFormats = hasAnyImageChannel
      ? mergeImageFormats(
          ...activePreparationSelected
            .filter(
              (channel) =>
                mediaModeByChannel[channel] === "images" &&
                !preflightFailuresByChannel[channel],
            )
            .map((channel) => getRequiredImageFormatsForChannel(channel)),
        )
      : EMPTY_IMAGE_FORMATS;

    // 1) Upload images to Supabase Storage (bucket: booster) + collect diagnostics.
    // Only prepare the image derivatives required by the selected channels.
    const { imageSet: baseImageSet, uploadErrors } = await uploadImageSet(
      userId,
      strictMediaCutover ? [] : images,
      selectedImageFormats,
    );
    const uploadedUrls = baseImageSet.images;
    const publishableUrls = baseImageSet.publishableUrls;
    const instagramPublishableUrls = baseImageSet.instagramPublishableUrls;
    const socialFeedPublishableUrls = baseImageSet.socialFeedPublishableUrls;
    const siteCardPublishableUrls = baseImageSet.siteCardPublishableUrls;
    const gmbPublishableUrls = baseImageSet.gmbPublishableUrls;

    const originalSourceUrlByKey = new Map<string, string>();
    (baseImageSet.imageKeys || []).forEach((key, index) => {
      const normalizedKey = String(key || "").trim();
      const url = String(baseImageSet.images[index] || "").trim();
      if (normalizedKey && url) originalSourceUrlByKey.set(normalizedKey, url);
    });

    const channelImageSets: Partial<Record<ChannelKey, ImageSet>> = {};
    for (const channel of activePreparationSelected) {
      if (preflightFailuresByChannel[channel]) continue;
      const rawChannelImages = Array.isArray(imagesByChannel?.[channel])
        ? (imagesByChannel[channel] as ImagePayload[])
        : [];
      const channelImagesToUpload = rawChannelImages.slice(0, 5);
      if (!channelImagesToUpload.length) continue;
      const { imageSet, uploadErrors: channelErrors } = await uploadImageSet(
        userId,
        channelImagesToUpload,
        getRequiredImageFormatsForChannel(channel),
      );
      channelImageSets[channel] = {
        ...imageSet,
        editableAttachments: buildEditableImageAttachments(
          channelImagesToUpload,
          imageSet,
          originalSourceUrlByKey,
        ),
      };
      uploadErrors.push(
        ...channelErrors.map((entry) => ({
          ...entry,
          stage: `${channel}:${entry.stage}`,
        })),
      );
    }

    const invalidChannelData = new Set<ChannelKey>();
    const invalidBaseImageData =
      !internalAsyncDispatch && hasInvalidBoosterPublicationJson(baseImageSet);
    const invalidChannelDataFailure = {
      ok: false as const,
      code: "publication_channel_invalid_data",
      error: "Le contenu de ce canal contient un caractère invalide. Corrigez-le avant de le republier.",
      retryable: false,
    };
    // The shared publication and the parent event must only contain data
    // PostgreSQL can store. Keep the failed channel in the dispatch plan.
    if (!internalAsyncDispatch) {
      for (const channel of selected) {
        const hasVideo = mediaModeByChannel[channel] === "video";
        const channelData = {
          post: getChannelPost(channel),
          historyPost: postByChannel[channel],
          imageSet: channelImageSets[channel],
          imageSettings: imageSettingsByChannel[channel],
          video: hasVideo ? publicationVideo : null,
          channelVideo: publicationVideoByChannel[channel],
        };
        const usesInvalidSharedImages = mediaModeByChannel[channel] === "images" &&
          !channelImageSets[channel] && invalidBaseImageData;
        if (!usesInvalidSharedImages && !hasInvalidBoosterPublicationJson(channelData)) continue;
        invalidChannelData.add(channel);
        setPreflightFailure(channel, invalidChannelDataFailure);
      }
    }
    const persistableChannels = selected.filter((channel) => !invalidChannelData.has(channel));
    const persistableVideo = hasAnyVideoChannel &&
      persistableChannels.some((channel) => mediaModeByChannel[channel] === "video")
      ? publicationVideo
      : null;
    const persistableVideoByChannel = Object.fromEntries(
      Object.entries(publicationVideoByChannel)
        .filter(([channel]) => !invalidChannelData.has(channel as ChannelKey)),
    );
    const persistableImageSettingsByChannel = Object.fromEntries(
      persistableChannels.map((channel) => [channel, imageSettingsByChannel[channel]]),
    );
    const persistableUploadErrors = uploadErrors.filter((error) => !hasInvalidBoosterPublicationJson(error));

    const fallbackImageSet =
      activePreparationSelected
        .filter((channel) => !invalidChannelData.has(channel))
        .map((channel) => channelImageSets[channel])
        .find((value): value is ImageSet =>
          Boolean(
            value &&
            (value.images.length ||
              value.publishableUrls.length ||
              value.instagramPublishableUrls.length ||
              value.socialFeedPublishableUrls.length ||
              value.siteCardPublishableUrls.length ||
              value.gmbPublishableUrls.length),
          ),
        ) || null;

    const publicationImageSet = !invalidBaseImageData && baseImageSet.images.length
      ? baseImageSet
      : fallbackImageSet || baseImageSet;
    const persistableUploadedImageSet = invalidBaseImageData ? fallbackImageSet : baseImageSet;
    const originalPublicationImageAttachments =
      buildOriginalImageAttachments(publicationImageSet);
    const getOriginalImagesForChannel = (channel: ChannelKey) =>
      buildOriginalImageAttachments(
        channelImageSets[channel] || publicationImageSet,
      );

    // Hard fail only if images were provided somewhere but none could be uploaded/prepared.
    if (
      hadAnyImageInput &&
      !publicationImageSet.images.length &&
      !publicationImageSet.publishableUrls.length &&
      !publicationImageSet.instagramPublishableUrls.length &&
      !publicationImageSet.socialFeedPublishableUrls.length &&
      !publicationImageSet.siteCardPublishableUrls.length &&
      !publicationImageSet.gmbPublishableUrls.length
    ) {
      const imageFailureMessage =
        "Les images sélectionnées n'ont pas pu être envoyées. Merci de réessayer.";
      selected
        .filter((channel) => mediaModeByChannel[channel] === "images")
        .forEach((channel) =>
          setPreflightFailure(channel, {
            code: "image_upload_failed",
            error: imageFailureMessage,
            uploadErrors: persistableUploadErrors,
          }),
        );
    }
    const channelPreflightPlan = buildBoosterPublicationDispatchPlan(
      selected,
      preflightFailuresByChannel as Partial<
        Record<
          ChannelKey,
          { ok: false; code: string; error: string; [key: string]: unknown }
        >
      >,
    );
    const displayChannel = channelPreflightPlan.dispatchableChannels[0] || persistableChannels[0];
    const firstPost: PostPayload = displayChannel
      ? getChannelPost(displayChannel)
      : { title: "", content: "", cta: "", hashtags: [] };
    if (!internalAsyncDispatch) {
      // 2) Persist publication
      const inrSearchSelected =
        selected.includes("inr_search") && !preflightFailuresByChannel.inr_search;
      const inrSearchMediaMode = mediaModeByChannel.inr_search || "none";
      const inrSearchImageSet = inrSearchMediaMode === "images"
        ? channelImageSets.inr_search || publicationImageSet
        : null;
      const inrSearchImageAttachments =
        inrSearchSelected && inrSearchImageSet
          ? getOriginalImagesForChannel("inr_search")
          : [];
      const inrSearchPreparedVideo =
        inrSearchSelected && inrSearchMediaMode === "video"
          ? getPublicationVideoForChannel("inr_search")
          : null;
      const durableInrSearchVideo =
        inrSearchMediaMode === "video"
          ? publicationVideo ||
            inrSearchPreparedVideo?.sourceVideo ||
            inrSearchPreparedVideo ||
            null
          : null;
      const inrSearchSnapshot = inrSearchSelected
        ? {
            post: getChannelPost("inr_search"),
            mediaMode: inrSearchMediaMode,
            images: inrSearchImageAttachments
              .map((attachment) => String(asRecord(attachment).url || "").trim())
              .filter(Boolean),
            attachments: inrSearchImageAttachments,
            storagePaths: inrSearchImageSet?.storagePaths || [],
            publishableStoragePaths:
              inrSearchImageSet?.publishableStoragePaths || [],
            socialFeedStoragePaths:
              inrSearchImageSet?.socialFeedStoragePaths || [],
            publishableUrls: inrSearchImageSet?.publishableUrls || [],
            socialFeedPublishableUrls:
              inrSearchImageSet?.socialFeedPublishableUrls || [],
            siteCardPublishableUrls:
              inrSearchImageSet?.siteCardPublishableUrls || [],
            video: durableInrSearchVideo,
          }
        : null;
      const publicationInsert: JsonRecord = {
        id: publicationId,
        user_id: userId,
        title: firstPost.title,
        content: firstPost.content,
        cta: firstPost.cta,
        hashtags: firstPost.hashtags,
        images: hasAnyImageChannel ? persistableUploadedImageSet?.images || [] : [],
        idea,
      };

      if (inrSearchSnapshot) {
        publicationInsert.media_metadata = { inrSearch: inrSearchSnapshot };
      }

      // Champs ajoutés par ops/sql/2026-05-29_booster_video_publication_columns.sql.
      if (persistableVideo) {
        publicationInsert.media_type = "video";
        publicationInsert.video_url = persistableVideo.publicUrl;
        publicationInsert.video_path = persistableVideo.storagePath;
        publicationInsert.video_mime = persistableVideo.type;
        publicationInsert.video_size = persistableVideo.size;
        publicationInsert.video_duration_seconds = persistableVideo.duration;
        publicationInsert.video_thumbnail_url = persistableVideo.thumbnailUrl;
        publicationInsert.media_metadata = {
          ...asRecord(publicationInsert.media_metadata),
          video: persistableVideo,
          videoByChannel: persistableVideoByChannel,
        };
      }

      const { error: pubErr } = await supabaseAdmin
        .from("publications")
        .upsert(publicationInsert, { onConflict: "id" });

      if (pubErr) {
        throw new Error(`publication_insert_failed:${pubErr.message || "unknown"}`);
      }

      await invalidateBoosterGenerationContext(userId, "publications");

      // 3) Create deliveries
      const asyncDeliveryIds = asRecord(body._asyncDeliveryIds);
      const deliveries = channelPreflightPlan.entries.map((entry) => ({
        id:
          cleanExecutionIdempotencyKey(asyncDeliveryIds[entry.channel]) ||
          randomUUID(),
        publication_id: publicationId,
        user_id: userId,
        channel: entry.channel,
        status: entry.status,
        error: entry.result
          ? String(entry.result.error || "Échec du préflight média.")
          : null,
      }));

      const { error: deliveriesError } = await supabaseAdmin
        .from("publication_deliveries")
        // A later preparation pass must retain deliveries that have already advanced.
        .upsert(deliveries, { onConflict: "id", ignoreDuplicates: true });
      if (deliveriesError) {
        throw new Error(
          `publication_deliveries_insert_failed:${deliveriesError.message || "unknown"}`,
        );
      }

      const asyncSecret = getCronSecret();
      if (!asyncSecret) throw new Error("publication_worker_unavailable");
      if (asyncSecret) {
        const persistedPostByChannelForAsync = Object.fromEntries(
          persistableChannels.map((channel) => {
            const rawBaseValue = (postByChannel as Record<string, unknown>)[
              channel
            ] as Record<string, unknown> | undefined;
            const baseValue = {
              ...(rawBaseValue || {}),
              ...getChannelPost(channel),
            };
            const channelPersistedVideo =
              mediaModeByChannel[channel] === "video"
                ? getPublicationVideoForChannel(channel)
                : null;
            const originalVideo =
              publicationVideo ||
              channelPersistedVideo?.sourceVideo ||
              channelPersistedVideo;

            if (mediaModeByChannel[channel] === "video" && originalVideo) {
              return [
                channel,
                {
                  ...baseValue,
                  images: [],
                  attachments: [originalVideo],
                  video: originalVideo,
                  sourceVideo: originalVideo,
                  mediaMode: "video",
                  videoSettings: videoSettingsByChannel[channel] || null,
                  videoFormat: videoSettingsByChannel[channel]?.format || null,
                  videoAdaptationMode:
                    videoSettingsByChannel[channel]?.adaptationMode || null,
                },
              ];
            }

            if (mediaModeByChannel[channel] === "none") {
              return [
                channel,
                {
                  ...baseValue,
                  images: [],
                  attachments: [],
                  mediaMode: "none",
                  videoSettings: videoSettingsByChannel[channel] || null,
                },
              ];
            }

            const imageSet = channelImageSets[channel] || baseImageSet;
            const originalImages = getOriginalImagesForChannel(channel);
            return [
              channel,
              {
                ...baseValue,
                images: originalImages.map((attachment) => attachment.url),
                attachments: originalImages,
                publishableUrls: imageSet.publishableUrls,
                instagramPublishableUrls: imageSet.instagramPublishableUrls,
                socialFeedPublishableUrls: imageSet.socialFeedPublishableUrls,
                siteCardPublishableUrls: imageSet.siteCardPublishableUrls,
                gmbPublishableUrls: imageSet.gmbPublishableUrls,
                storagePaths: imageSet.storagePaths,
                publishableStoragePaths: imageSet.publishableStoragePaths,
                socialFeedStoragePaths: imageSet.socialFeedStoragePaths,
                mediaMode: "images",
                videoSettings: videoSettingsByChannel[channel] || null,
              },
            ];
          }),
        );

        const preparedImagesByChannel = Object.fromEntries(
          persistableChannels
            .filter((channel) => mediaModeByChannel[channel] === "images")
            .map((channel) => {
              const rawChannelImages = Array.isArray(imagesByChannel[channel])
                ? (imagesByChannel[channel] as ImagePayload[])
                : images;
              const imageSet = channelImageSets[channel] || baseImageSet;
              return [
                channel,
                buildAsyncPreparedImagePayloads(
                  channel,
                  rawChannelImages,
                  imageSet,
                ),
              ];
            }),
        ) as ImagesByChannel;

        const persistedChannelEventIds = asRecord(body._asyncChannelEventIds);
        const publicationTargets = normalizeBoosterPublicationTargets({
          value: body._asyncPublicationTargets,
          channels: selected,
          instagramPublicationSettings: canonicalInstagramPublicationSettings,
          facebookPublicationSettings: canonicalFacebookPublicationSettings,
        });
        const channelEventIds = Object.fromEntries(
          publicationTargets.map((target) => [
            target.key,
            cleanExecutionIdempotencyKey(
              persistedChannelEventIds[target.key],
            ) ||
              randomUUID(),
          ]),
        ) as Record<string, string>;
        const finalPayloadBase = {
          workflowTool: eventModule,
          workflowAction,
          ...(origin ? { origin, source: origin.source } : {}),
          mediaType,
          mediaModeByChannel,
          instagramPublicationSettings: canonicalInstagramPublicationSettings,
          facebookPublicationSettings: canonicalFacebookPublicationSettings,
          soundtrackId: publicationSoundtrackId,
          soundtrackByChannel: publicationSoundtrackByChannel,
          soundtrackStartMsByChannel,
          threadsPublicationSettings,
          ...(selected.includes("snapchat") ? { snapchatMode } : {}),
          ...(selected.includes("dailymotion") ? { dailymotionForKids } : {}),
          ...(socialLanguage ? { socialLanguage } : {}),
          videoSettingsByChannel,
          video: persistableVideo,
          videoByChannel: persistableVideoByChannel,
          attachments: persistableVideo
            ? [persistableVideo]
            : invalidBaseImageData && !fallbackImageSet ? [] : originalPublicationImageAttachments,
          idea,
          post: firstPost,
          postByChannel: persistedPostByChannelForAsync,
          imageSettingsByChannel: persistableImageSettingsByChannel,
          images: persistableUploadedImageSet?.images || [],
          publishableUrls: persistableUploadedImageSet?.publishableUrls || [],
          instagramPublishableUrls: persistableUploadedImageSet?.instagramPublishableUrls || [],
          socialFeedPublishableUrls: persistableUploadedImageSet?.socialFeedPublishableUrls || [],
          siteCardPublishableUrls: persistableUploadedImageSet?.siteCardPublishableUrls || [],
          gmbPublishableUrls: persistableUploadedImageSet?.gmbPublishableUrls || [],
          uploadErrors: persistableUploadErrors,
          publication_id: publicationId,
          mediaWorkspaceId: mediaWorkspaceId || null,
          mediaWorkspaceRevision: workspaceConsumption?.workspaceRevision || null,
          mediaWorkspaceConsumptionSource:
            strictMediaCutover
              ? "workspace_cutover_v1"
              : workspaceConsumption?.source || "legacy_fallback",
          idempotencyKey: publishIdempotencyKey || null,
          idempotencyLockId: publishIdempotencyLockId || null,
        };

        const parentPayload = {
          status: "dispatching",
          stage: "channel_dispatch",
          asyncVersion: 2,
          publication_id: publicationId,
          channels: selected,
          publicationTargets,
          channelEventIds,
          finalEventType: eventType,
          finalPayloadBase,
          mediaWorkspaceId: mediaWorkspaceId || null,
          parentIdempotencyLockId: publishIdempotencyLockId || null,
          parentIdempotencyKey: publishIdempotencyKey || null,
          preparationMaterializedAt: new Date().toISOString(),
        };

        const targetCountByChannel = Object.fromEntries(
          selected.map((channel) => [
            channel,
            publicationTargets.filter(
              (target) => target.channel === channel,
            ).length,
          ]),
        ) as Partial<Record<ChannelKey, number>>;

        const channelRows = publicationTargets.map((target) => {
          const channel = target.channel;
          const agentImages = inrAgentImagesForPlacement<ImagePayload>({ source: requestedOriginSource,
            imagesByPlacement: body.imagesByPlacement, channel, placement: target.placement,
            fallback: preparedImagesByChannel[channel] || [] });
          const verticalBooster = (channel === "instagram" || channel === "facebook") &&
            (target.placement === "reel" || target.placement === "story") && !requestedOriginSource.startsWith("inr_agent");
          const targetImages = !verticalBooster ? agentImages : strictMediaCutover
            ? separateStoryImages[channel] || agentImages
            : legacyBoosterVerticalImages(userId, agentImages, asRecord(imageSettingsByChannel[channel]),
                path => supabaseAdmin.storage.from("booster").getPublicUrl(path).data.publicUrl);
          let preflightFailure: JsonRecord | null = clientPreflightFailuresByTarget[`${channel}:${target.placement}`] || preflightFailuresByChannel[channel] || null;
          const preparationDeferred =
            deferredPreparationChannels.has(channel);
          const channelPost = getChannelPostForPlacement(
            channel,
            target.placement,
          );
          const channelPreparedVideo =
            mediaModeByChannel[channel] === "video"
              ? getPublicationVideoForChannel(channel)
              : null;
          preflightFailure ||= getMetaPreparedVideoFailure(channel, target.placement, channelPreparedVideo);
          const channelDispatchVideo = channelPreparedVideo
            ? {
                ...channelPreparedVideo,
                transformedVariants: channelPreparedVideo.transformedVariant
                  ? [channelPreparedVideo.transformedVariant]
                  : [],
                sourceVideo: null,
              }
            : null;
          const channelMediaMode = mediaModeByChannel[channel] || "none";
          const channelMediaType =
            resolveChannelDispatchMediaType(channelMediaMode);
          const targetInstagramPublicationSettings =
            channel === "instagram"
              ? getMetaTargetSettings(target.placement)
              : null;
          const targetFacebookPublicationSettings =
            channel === "facebook"
              ? getMetaTargetSettings(target.placement)
              : null;
          const dependsOnEventId = getPublicationTargetPredecessor(target, publicationTargets, channelEventIds);
          const channelDispatchRequest = {
            workflowTool: body.workflowTool,
            workflowAction: body.workflowAction,
            workflowTrackType: body.workflowTrackType,
            source: body.source,
            origin: body.origin,
            automationKey: body.automationKey,
            inrAgentActionId: body.inrAgentActionId,
            channels: [channel],
            idea,
            post: channelPost,
            postByChannel: { [channel]: channelPost },
            mediaPipelineCutoverV1: false,
            mediaType: channelMediaType,
            mediaModeByChannel: {
              [channel]: channelMediaMode,
            },
            videoSettingsByChannel: {
              [channel]: videoSettingsByChannel[channel],
            },
            videoFormatByChannel: {
              [channel]: videoSettingsByChannel[channel]?.format,
            },
            videoAdaptationModeByChannel: {
              [channel]: videoSettingsByChannel[channel]?.adaptationMode,
            },
            video: channelMediaMode === "video" ? channelDispatchVideo : null,
            images: [],
            imagesByChannel: {
              [channel]:
                channelMediaMode === "images"
                  ? targetImages
                  : [],
            },
            imageSettingsByChannel: {
              [channel]: verticalBooster ? {
                ...asRecord(imageSettingsByChannel[channel]),
                verticalFit: boosterVerticalFit(asRecord(imageSettingsByChannel[channel]), targetImages),
              } : targetImages !== preparedImagesByChannel[channel] ? {
                imageKeys: targetImages.map((image) => image.imageKey || image.mediaId),
                transforms: Object.fromEntries(targetImages.map((image) => [image.imageKey || image.mediaId || "", image.transform || {}])),
                customizedImageKeys: [], policy: "inr_agent_native_format_v1",
              } : imageSettingsByChannel[channel],
            },
            ...(channel === "tiktok"
              ? { tiktokPublicationSettings }
              : {}),
            ...(channel === "instagram" && targetInstagramPublicationSettings
              ? {
                  instagramPublicationSettings:
                    targetInstagramPublicationSettings,
                }
              : {}),
            ...(channel === "facebook" && targetFacebookPublicationSettings
              ? {
                  facebookPublicationSettings:
                    targetFacebookPublicationSettings,
                }
              : {}),
            ...(channel === "threads" ? { threadsPublicationSettings } : {}),
            ...(channel === "snapchat" ? { snapchatMode } : {}),
            ...(channel === "dailymotion" ? { dailymotionForKids } : {}),
            ...((channel === "snapchat" || channel === "bluesky" || channel === "dailymotion") && socialLanguage ? { socialLanguage } : {}),
            ...(target.placement === "story" && Object.hasOwn(storyResumeByChannel, channel) ? { storySequenceResumeByChannel: { [channel]: storyResumeByChannel[channel] } } : {}),
            ...(target.placement === "story" && channelMediaMode === "images" && (channel === "facebook" || channel === "instagram")
              && !soundtrackStartMsByChannel[channel] && hasExplicitLocalStorySoundtrack(channel)
              ? { _asyncExplicitStorySoundtrackId: publicationSoundtrackByChannel[channel] } : {}),
            ...(channel === "facebook" || channel === "instagram" ? {
              soundtrackId: publicationSoundtrackByChannel[channel],
              soundtrackByChannel: { [channel]: publicationSoundtrackByChannel[channel] },
              soundtrackStartMsByChannel: { [channel]: soundtrackStartMsByChannel[channel] ?? 0 },
            } : {}),
            ...(channel === "pinterest"
              ? { pinterestPublicationSettings }
              : {}),
            skipScheduledDuplicateCheck: true,
            _asyncChannelDispatch: true,
            _asyncPublicationId: publicationId,
            _asyncChannelEventId: channelEventIds[target.key],
            _asyncTargetKey: target.key,
            _asyncTargetPlacement: target.placement,
            _asyncTargetCount: targetCountByChannel[channel] || 1,
            _asyncExpectedImageCount:
              channelMediaMode === "images" ? targetImages.length : expectedImageCountByChannel[channel] || 0,
            _asyncParentEventId: publicationId,
            _asyncParentIdempotencyLockId: publishIdempotencyLockId || null,
            _asyncParentIdempotencyKey: publishIdempotencyKey || null,
            _asyncWorkspacePurpose: workspacePurpose,
            // Ce bit n'est honoré que par une requête cron authentifiée. Il
            // transporte jusqu'au worker canal la preuve FFmpeg de l'original
            // (ou d'un ancien dérivé), sans relire le workspace.
            _asyncTrustedVideoCompatibilityProof:
              channelMediaMode === "video" &&
              trustedVideoChannels.has(channel),
          };
          if (!preflightFailure && hasInvalidBoosterPublicationJson(channelDispatchRequest)) {
            preflightFailure = invalidChannelDataFailure;
          }
          return {
            id: channelEventIds[target.key],
            user_id: userId,
            module: eventModule,
            type: BOOSTER_ASYNC_CHANNEL_EVENT_TYPE,
            payload: preflightFailure
              ? {
                  status: "failed",
                  publication_id: publicationId,
                  parentEventId: publicationId,
                  channel,
                  targetKey: target.key,
                  ...(channel === "threads" ? { threadsPublicationMode: threadsPublicationSettings?.mode || "classic" } : {}),
                  placement: target.placement,
                  targetCount: targetCountByChannel[channel] || 1,
                  dependsOnEventId,
                  attempt: 0,
                  result: preflightFailure,
                  completedAt: new Date().toISOString(),
                  createdAt: new Date().toISOString(),
                }
              : preparationDeferred
                ? {
                    status: "preparing",
                    publication_id: publicationId,
                    parentEventId: publicationId,
                    channel,
                    targetKey: target.key,
                    ...(channel === "threads" ? { threadsPublicationMode: threadsPublicationSettings?.mode || "classic" } : {}),
                    placement: target.placement,
                    targetCount: targetCountByChannel[channel] || 1,
                    dependsOnEventId,
                    attempt: 0,
                    preparationPending: true,
                    createdAt: new Date().toISOString(),
                  }
              : {
                  status: "queued",
                  publication_id: publicationId,
                  parentEventId: publicationId,
                  channel,
                  targetKey: target.key,
                  ...(channel === "threads" ? { threadsPublicationMode: threadsPublicationSettings?.mode || "classic" } : {}),
                  placement: target.placement,
                  targetCount: targetCountByChannel[channel] || 1,
                  dependsOnEventId,
                  attempt: 1,
                  dispatchRequest: channelDispatchRequest,
                  createdAt: new Date().toISOString(),
                },
          };
        });

        const updatedParent = await updateAsyncPublicationJobEvent({
          userId,
          publicationId,
          patch: parentPayload,
        });
        if (!updatedParent) throw new Error("async_parent_job_missing");
        const durableChannelRows = await Promise.all(
          channelRows.map(async (row) => ({
            ...row,
            payload: await materializePreparingAsyncChannelEvent({
              userId,
              eventId: row.id,
              payload: asRecord(row.payload),
            }),
          })),
        );
        const deferredChannelRows = durableChannelRows.filter(
          (row) => asRecord(row.payload).status === "preparing" && asRecord(row.payload).preparationPending === true,
        );
        if (deferredChannelRows.length > 0) {
          await updateAsyncPublicationJobEvent({
            userId,
            publicationId,
            patch: {
              status: "queued",
              stage: "media_preparation",
              ...(workspacePreparationState?.pendingMediaIds.length
                ? {
                    preparationAttempt:
                      normalizeAsyncPreparationAttempt(
                        body._asyncPreparationAttempt,
                      ),
                  }
                : {}),
              lastPreparationError: "workspace_media_processing",
              lastPreparationDispatchAt: new Date().toISOString(),
            },
          });
          await failAsyncPublicationPreparationLease({
            lockId: asyncPreparationFailureContext?.preparationLockId || null,
            publicationId,
            error: "workspace_media_processing",
          });
        } else {
          await updateAsyncPublicationJobEvent({
            userId,
            publicationId,
            patch: {
              preparationRequest: null,
              preparationCompletedAt: new Date().toISOString(),
            },
          });
          await completeAsyncPublicationPreparationLease({
            lockId: asyncPreparationFailureContext?.preparationLockId || null,
            publicationId,
          });
        }
        asyncPreparationFailureContext = null;

        {
          const queuedChannelRows = durableChannelRows.filter(
            (row) => asRecord(row.payload).status === "queued",
          );
          if (!queuedChannelRows.length && !deferredChannelRows.length) {
            const finalization = await finalizeAsyncPublicationIfReady({
              userId,
              publicationId,
            });
            const finalPayload = asRecord(finalization.payload);
            return NextResponse.json({
              ...finalPayload,
              ok: asRecord(finalPayload.summary).allFailed === false,
              queued: false,
              asyncDispatch: true,
              publication_id: publicationId,
              results:
                finalPayload.results ||
                Object.fromEntries(
                  selected.map((channel) => [
                    channel,
                    preflightFailuresByChannel[channel],
                  ]),
                ),
              summary:
                finalPayload.summary ||
                buildResultsSummary(
                  preflightFailuresByChannel as Record<string, unknown>,
                  selected,
                ),
            });
          }
          const appOrigin = getAppOriginFromRequest(req);
          const internalHeaders = buildInternalCronHeaders(userId);
          after(async () => {
            await runPublicationJobsInChannelOrder(
              queuedChannelRows,
              row => String(asRecord(row.payload).channel),
              row => asRecord(row.payload).placement,
              async (row) => {
                const dispatchRequest = asRecord(row.payload).dispatchRequest;
                try {
                  await fetch(`${appOrigin}/api/booster/publish-now`, {
                    method: "POST",
                    headers: internalHeaders,
                    body: JSON.stringify(dispatchRequest),
                    cache: "no-store",
                  });
                } catch (dispatchError) {
                  console.warn("[booster-async] initial channel dispatch failed", {
                    publicationId,
                    channel: asRecord(row.payload).channel,
                    message:
                      dispatchError instanceof Error
                        ? dispatchError.message
                        : String(dispatchError || ""),
                  });
                }
              },
            );
          });

          const queuedEntries = durableChannelRows.map(row => {
            const payload = asRecord(row.payload);
            const channel = String(payload.channel) as ChannelKey;
            const placement = channel === "facebook" || channel === "instagram" ? String(payload.placement || "classic") : null;
            const failure = payload.status === "failed" ? asRecord(payload.result) : null;
            return { channel, targetKey: placement ? `${channel}:${placement}` : channel, placement,
              label: PUBLICATION_CHANNEL_LABELS[channel],
              ...(channel === "threads" ? { threads_publication_mode: threadsPublicationSettings?.mode || "classic" } : {}),
              ok: failure ? false : null, status: String(payload.status), technicalStatus: String(payload.status),
              code: failure?.code || null, retryable: failure?.retryable === true, error: failure?.error || null };
          });
          const queuedSummary = buildQueuedPublicationSummary(selected, publicationTargets,
            Object.fromEntries(queuedEntries.map(entry => [entry.targetKey, entry])));
          return NextResponse.json(
            {
              ok: true,
              queued: true,
              asyncDispatch: true,
              publication_id: publicationId,
              mediaType,
              mediaModeByChannel,
              videoSettingsByChannel,
              video: persistableVideo,
              videoByChannel: persistableVideoByChannel,
              images: persistableUploadedImageSet?.images || [],
              uploadErrors: persistableUploadErrors,
              results: Object.fromEntries(
                selected.map((channel) => [
                  channel,
                  preflightFailuresByChannel[channel] || {
                    ok: true,
                    queued: true,
                    status: deferredPreparationChannels.has(channel)
                      ? "preparing"
                      : "queued",
                  },
                ]),
              ),
              summary: queuedSummary,
              idempotencyKey: publishIdempotencyKey || null,
              mediaWorkspaceId: mediaWorkspaceId || null,
            },
            { status: 202 },
          );
        }

      }
    }

    // 4) Publish now
    const reelCredits: Partial<Record<ChannelKey, EpidemicCredit | null>> = {};
    const results: Record<string, unknown> = Object.fromEntries(
      selected.flatMap((channel) => {
        const failure = preflightFailuresByChannel[channel];
        return failure ? [[channel, failure] as const] : [];
      }),
    );

    const [fbRow, gmbRow, igRow, liRow, tiktokRow, youtubeRow, pinterestRow, threadsRow] =
      await Promise.all([
        selected.some((channel) =>
          ["facebook", "instagram"].includes(channel),
        )
          ? getLatestIntegrationRow(
              userId,
              "facebook",
              "facebook",
              "facebook",
              "status,resource_id,access_token_enc,expires_at",
            )
          : Promise.resolve(null),
        selected.includes("gmb")
          ? getLatestIntegrationRow(
              userId,
              "google",
              "gmb",
              "gmb",
              "status,resource_id,meta,expires_at",
            )
          : Promise.resolve(null),
        selected.includes("instagram")
          ? getLatestIntegrationRow(
              userId,
              "instagram",
              "instagram",
              "instagram",
              "id,user_id,provider,source,product,status,resource_id,access_token_enc,resource_label,meta,expires_at",
            )
          : Promise.resolve(null),
        selected.includes("linkedin")
          ? getLatestIntegrationRow(
              userId,
              "linkedin",
              "linkedin",
              "linkedin",
              "status,resource_id,access_token_enc,meta,expires_at",
            )
          : Promise.resolve(null),
        selected.includes("tiktok")
          ? getLatestIntegrationRow(
              userId,
              "tiktok",
              "tiktok",
              "tiktok",
              "status,resource_id,resource_label,display_name,access_token_enc,refresh_token_enc,scopes,meta,expires_at",
            )
          : Promise.resolve(null),
        selected.includes("youtube_shorts")
          ? getLatestIntegrationRow(
              userId,
              "youtube",
              "youtube_shorts",
              "youtube_shorts",
              "status,resource_id,resource_label,display_name,email_address,access_token_enc,refresh_token_enc,scopes,meta,expires_at",
            )
          : Promise.resolve(null),
        selected.includes("pinterest")
          ? getLatestIntegrationRow(
              userId,
              "pinterest",
              "pinterest",
              "pinterest",
              "status,resource_id,resource_label,display_name,access_token_enc,refresh_token_enc,scopes,meta,expires_at",
            )
          : Promise.resolve(null),
        selected.includes("threads") ? getLatestIntegrationRow(userId, "threads", "threads", "threads", "id,user_id,provider,source,product,status,resource_id,access_token_enc,resource_label,meta,expires_at") : Promise.resolve(null),
      ]);

    // Le garde-fou CTA final doit disposer des coordonnées réelles quel que soit
    // le canal afin de convertir une préférence incompatible sans faux bouton.
    const needsInternalPublishingContext = selected.some((channel) =>
      [
        "site_web",
        "facebook",
        "instagram",
        "threads",
        "bluesky",
        "snapchat",
        "dailymotion",
        "linkedin",
        "x",
        "tiktok",
        "youtube_shorts",
        "pinterest",
        "gmb",
      ].includes(channel),
    );
    const [profileRes, proCfgRes] = await Promise.all([
      needsInternalPublishingContext
        ? supabaseAdmin
            .from("profiles")
            .select("phone")
            .eq("user_id", userId)
            .maybeSingle()
        : Promise.resolve({ data: null }),
      needsInternalPublishingContext
        ? supabaseAdmin
            .from("pro_tools_configs")
            .select("settings")
            .eq("user_id", userId)
            .maybeSingle()
        : Promise.resolve({ data: null }),
    ]);
    const profile = asRecord(profileRes.data);
    const proCfg = asRecord(proCfgRes.data);
    const proSettings = asRecord(proCfg["settings"]);
    const proSiteWeb = asRecord(proSettings["site_web"]);
    const proPinterest = asRecord(proSettings["pinterest"]);
    const configuredPinterestDefaultBoardId = String(
      proPinterest["defaultBoardId"] || "",
    ).trim();

    const businessPhone = String(profile["phone"] ?? "").trim();
    const siteWebUrl = String(proSiteWeb["url"] ?? "").trim();
    const publicationCtaDefaults: BoosterCtaDefaults = {
      preferredWebsiteUrl: siteWebUrl,
      preferredWebsiteLabel: siteWebUrl ? "Site web connecté" : "",
      siteWebUrl,
      phone: businessPhone,
      preferredCta: "site",
    };
    const getPublicationWebsiteUrl = (channel: ChannelKey) =>
      getPreferredWebsiteUrlForChannel(channel, publicationCtaDefaults);

    const {
      externalImageUrls,
      socialFeedImageUrls,
      instagramImageUrls,
      gmbImageUrls,
      getChannelImageSet,
      getExpectedChannelImageCount,
      pickCompleteChannelImageUrls,
    } = createPublishNowImageContext({
      publicationImageSet,
      channelImageSets,
      baseImageSet,
      imagesByChannel,
      expectedImageCountByChannel,
    });

    const verticalFitForChannel = async (channel: "facebook" | "instagram", placement: "story" | "reel"): Promise<MetaVerticalFrame> => {
      const settings = asRecord(imageSettingsByChannel[channel]);
      if (internalAsyncDispatch && !requestedOriginSource.startsWith("inr_agent") && !Object.hasOwn(settings, "verticalFit")) {
        if (placement === "reel" && channel === "instagram" && parseInstagramVideoPublishCheckpoint(asRecord(body._instagramVideoCheckpoint))) return "resume-existing";
        if (placement === "story" && await hasPriorMetaStoryDispatch(userId, publicationId, channel)) return "resume-existing";
      }
      return boosterVerticalFit(settings, imagesByChannel[channel] || []);
    };

    async function publishImageStorySequence(channel: "facebook" | "instagram", remoteAccountId: string, accessToken: string, authMode?: "facebook_login" | "instagram_login", tokenCandidates?: readonly { source?: string; accessToken: string }[], verticalFit?: MetaVerticalFrame) {
      const imageSet = getChannelImageSet(channel);
      const sourcePaths = (channel === "facebook" && imageSet.socialFeedStoragePaths.length ? imageSet.socialFeedStoragePaths : imageSet.publishableStoragePaths.length ? imageSet.publishableStoragePaths : imageSet.storagePaths).map(value => String(value || "").trim()).filter(Boolean);
      const expected = getExpectedChannelImageCount(channel);
      if (!sourcePaths.length || sourcePaths.length > 5 || expected > 0 && sourcePaths.length !== expected) return { ok: false, code: "meta_story_incomplete_sources", retryable: true, error: "Toutes les photos choisies doivent être préparées avant de commencer la séquence de Stories.", image_count: 0, expected_image_count: expected };
      try {
        const photos = await prepareMetaImageStoryPhotos({ accountId: userId, publicationId, imageStoragePaths: sourcePaths, preserveComposition: requestedOriginSource.startsWith("inr_agent"), verticalFit });
        return await publishPersistedMetaStorySequence({ accountId: userId, publicationId, channel, remoteAccountId, accessToken, authMode, tokenCandidates, photos, soundtrackPrompt: idea, soundtrackId: publicationSoundtrackByChannel[channel], soundtrackStartMs: soundtrackStartMsByChannel[channel],
          explicitLocalSoundtrack: hasExplicitLocalStorySoundtrack(channel),
          resumeRef: storyResumeByChannel[channel], deadlineAt: storyWorkerDeadlineAt, signal: req.signal });
      } catch (error) {
        console.error("[Booster] photo Story sequence preparation failed", { userId, publicationId, channel, error: error instanceof Error ? error.message : String(error) });
        return { ok: false, code: "meta_story_photo_preparation_failed", retryable: true, error: "Les photos de la séquence de Stories n’ont pas pu être préparées. Aucune Story supplémentaire n’a été publiée par cette tentative.", ...(storyResumeByChannel[channel] ? { story_sequence_resume_ref: storyResumeByChannel[channel] } : {}) };
      }
    }

    async function setDelivery(channel: ChannelKey, patch: JsonRecord) {
      const nextStatus = String(patch.status ?? "").trim();
      const nextError = String(patch.error ?? patch.last_error ?? "").trim();
      const payload: JsonRecord = {};
      const waitsForSiblingTarget =
        internalAsyncDispatch && Number(body._asyncTargetCount || 1) > 1;
      if (
        waitsForSiblingTarget &&
        (nextStatus === "delivered" || nextStatus === "failed")
      ) {
        payload.status = "processing";
        payload.error = null;
      } else {
        if (nextStatus) payload.status = nextStatus;
        payload.error = nextError || null;
      }

      const { error } = await supabaseAdmin
        .from("publication_deliveries")
        .update(payload)
        .eq("publication_id", publicationId)
        .eq("user_id", userId)
        .eq("channel", channel);

      if (error) {
        console.error("[Booster] publication_deliveries update failed", {
          channel,
          payload,
          error: error.message,
        });
      }
    }

    function getTikTokStorageContentType(
      video: PersistedVideoAttachment,
    ) {
      const declared = String(video.type || "")
        .split(";", 1)[0]
        .trim()
        .toLowerCase();
      if (["video/mp4", "video/quicktime", "video/webm"].includes(declared)) {
        return declared;
      }
      const name = String(video.name || video.storagePath || "").toLowerCase();
      if (name.endsWith(".webm")) return "video/webm";
      if (name.endsWith(".mov")) return "video/quicktime";
      return "video/mp4";
    }

    async function loadFirstAvailableTikTokVideo(
      candidates: Array<{
        video: PersistedVideoAttachment | null | undefined;
        kind: "channel_variant" | "source_video" | "publication_source";
      }>,
    ) {
      const attempted: Array<{ path: string; bucket: string; kind: string }> = [];
      const seen = new Set<string>();

      for (const candidate of candidates) {
        const storagePath = String(candidate.video?.storagePath || "").trim();
        const bucket =
          String(candidate.video?.bucket || "booster").trim() || "booster";
        if (!storagePath) continue;
        const key = `${bucket}:${storagePath}`;
        if (seen.has(key)) continue;
        seen.add(key);
        attempted.push({ path: storagePath, bucket, kind: candidate.kind });

        const source = createTikTokStorageRangeSource({
          userId, bucket, storagePath, contentType: getTikTokStorageContentType(candidate.video!),
        });
        if (!source) continue;
        try {
          // Un seul octet suffit pour vérifier côté serveur la présence, la
          // longueur totale et le support strict de Range avant l'init TikTok.
          const probe = await probeTikTokRangeSource({ source });
          const video = { storagePath, bucket, type: probe.contentType, duration: candidate.video?.duration || null };
          return { video, probe, attempted };
        } catch {
          console.warn("[Booster] TikTok source unavailable", { bucket, kind: candidate.kind });
        }
      }

      return { video: null, probe: null, attempted };
    }


    const {
      persistTikTokUploadCheckpoint,
      persistInstagramVideoCheckpoint,
      queueInstagramVideoContinuation,
      queueInstagramRateLimitRetry,
      persistYoutubeUploadCheckpoint,
      queueYoutubeUploadContinuation,
      persistPinterestVideoCheckpoint,
      queuePinterestVideoContinuation,
    } = createPublishNowContinuations({
      userId, publicationId, internalAsyncDispatch, asyncChannelEventId, asyncChannelLockId,
      setDelivery,
      clearAsyncFailureContext: () => { asyncFailureContext = null; },
    });

    async function getTiktokAccessToken(rowLike: unknown) {
      return getOrganicTiktokAccessToken({ supabase: supabaseAdmin, userId, snapshot: asRecord(rowLike), skewSeconds: 120 });
    }

    async function getYoutubeShortsAccessToken(rowLike: unknown) {
      const row = asRecord(rowLike);
      let accessToken =
        tryDecryptToken(String(row.access_token_enc || "")) || "";
      const refreshToken =
        tryDecryptToken(String(row.refresh_token_enc || "")) || "";

      if (accessToken && !isExpired(row.expires_at, 120)) return accessToken;
      if (!refreshToken) return accessToken;

      const refreshed = await refreshYoutubeShortsAccessToken(refreshToken);
      const nextAccessToken = String(refreshed.access_token || "").trim();
      if (!nextAccessToken) return accessToken;
      const expiresIn = Number(refreshed.expires_in || 0);
      const expiresAt =
        Number.isFinite(expiresIn) && expiresIn > 0
          ? new Date(Date.now() + expiresIn * 1000).toISOString()
          : row.expires_at || null;
      const nextMeta = {
        ...asRecord(row.meta),
        youtube_token_refreshed_at: new Date().toISOString(),
      };

      await supabaseAdmin
        .from("integrations")
        .update({
          access_token_enc: encryptToken(nextAccessToken),
          expires_at: expiresAt,
          meta: nextMeta,
        })
        .eq("user_id", userId)
        .eq("provider", "youtube")
        .eq("source", "youtube_shorts")
        .eq("product", "youtube_shorts");
      accessToken = nextAccessToken;
      return accessToken;
    }

    for (const ch of selected) {
      // Final authority check, deliberately performed after every media
      // preparation step and immediately before this channel is dispatched.
      // This closes the race where a credential expires or an administrator
      // disables a channel while a long image/video preparation is running.
      let liveChannelStates: ChannelStates;
      let checkingRefreshGuard = false;
      let liveBubbleAccess: Awaited<ReturnType<typeof getAppBubbleAccessMapForUser>>;
      try {
        [liveChannelStates, liveBubbleAccess] = await Promise.all([
          getChannelConnectionStates(supabaseAdmin, userId, undefined, { actorAuthUserId }),
          getAppBubbleAccessMapForUser(supabaseAdmin as any, userId, snapchatAccess),
        ]);
      } catch (availabilityError) {
        const unavailableMessage = `${PUBLICATION_CHANNEL_LABELS[ch]} est temporairement indisponible : son état n'a pas pu être vérifié.`;
        logPublishChannelFailure({
          route: "booster_publish_now",
          channel: ch,
          userId,
          publicationId,
          stage: "availability_guard",
          error: availabilityError,
          userMessage: unavailableMessage,
        });
        await setDelivery(ch, { status: "failed", error: unavailableMessage });
        results[ch] = {
          ok: false,
          error: unavailableMessage,
          code: "channel_state_unavailable",
          retryable: true,
        };
        continue;
      }

      try {
        const liveChannelState = getPublicationChannelState(
          liveChannelStates,
          ch,
        );
        if (ch === "gmb") {
          const businessValidationBlock = getGmbPublicationStateBlock(liveChannelState);
          if (businessValidationBlock) throw businessValidationBlock;
        }
        if (!isOfficialPublicationChannelConnected(liveChannelState)) {
          const reconnectRequired =
            publicationChannelRequiresReconnect(liveChannelState);
          const label = PUBLICATION_CHANNEL_LABELS[ch];
          const connectionError = reconnectRequired
            ? `${label} à reconnecter. Rendez-vous dans Canaux.`
            : `${label} à connecter. Rendez-vous dans Canaux.`;
          logPublishChannelFailure({
            route: "booster_publish_now",
            channel: ch,
            userId,
            publicationId,
            stage: "connection_guard",
            error: reconnectRequired
              ? "channel_requires_reconnect"
              : "channel_not_connected",
            userMessage: connectionError,
            diagnostics: {
              connected: liveChannelState.connected,
              expired: liveChannelState.expired,
              requiresUpdate: liveChannelState.requiresUpdate,
              connectionStatus: liveChannelState.connection_status,
            },
          });
          await setDelivery(ch, {
            status: "failed",
            error: connectionError,
          });
          results[ch] = {
            ok: false,
            error: connectionError,
            code: reconnectRequired
              ? "channel_requires_reconnect"
              : "channel_not_connected",
            retryable: false,
          };
          continue;
        }

        const bubbleKey = PUBLICATION_BUBBLE_KEYS[ch];
        if (!isBubbleEnabled(liveBubbleAccess, bubbleKey, snapchatAccess)) {
          const disabledMessage = `${PUBLICATION_CHANNEL_LABELS[ch]} est désactivé dans Bubble Access.`;
          logPublishChannelFailure({
            route: "booster_publish_now",
            channel: ch,
            userId,
            publicationId,
            stage: "bubble_access_guard",
            error: "bubble_access_disabled",
            userMessage: disabledMessage,
            diagnostics: { bubble_key: bubbleKey, enabled: false },
          });
          await setDelivery(ch, { status: "failed", error: disabledMessage });
          results[ch] = {
            ok: false,
            error: disabledMessage,
            code: "bubble_access_disabled",
            retryable: false,
          };
          continue;
        }

        const preflightFailure = (ch === "facebook" || ch === "instagram"
          ? clientPreflightFailuresByTarget[`${ch}:${ch === "facebook" ? facebookPublicationSettings?.placement || "classic" : instagramPublicationSettings?.placement || "classic"}`]
          : null) || preflightFailuresByChannel[ch];
        if (preflightFailure) {
          await setDelivery(ch, {
            status: "failed",
            error: String(
              preflightFailure.error || "Le média n'est pas publiable sur ce canal.",
            ),
          });
          results[ch] = preflightFailure;
          continue;
        }
        if (ch === "inr_search") {
          const provisioned = await ensureSystemManagedInrSearch(supabaseAdmin as any, userId);
          const publicStatus = await getInrSearchPublicStatus(provisioned.inrSearch.slug);
          if (!publicStatus.published) {
            const unavailableMessage = "La page iNr'Search n'est pas encore publiable.";
            await setDelivery(ch, { status: "failed", error: unavailableMessage });
            results[ch] = { ok: false, error: unavailableMessage, code: publicStatus.reason };
            continue;
          }

          await setDelivery(ch, { status: "delivered", error: null });
          results[ch] = {
            ok: true,
            internal: true,
            status: "published",
            external_url: buildInrSearchPublicUrl(provisioned.inrSearch.slug),
          };
          continue;
        }

        const metaPlacement = ch === "facebook" ? facebookPublicationSettings?.placement
          : ch === "instagram" ? instagramPublicationSettings?.placement : null;
        const channelPost = getChannelPostForPlacement(ch, metaPlacement);
        const canonMessage = buildBoosterMessage(ch, channelPost, {
          websiteUrl: getPublicationWebsiteUrl(ch),
          phone: businessPhone,
        });
        const channelVideo =
          mediaModeByChannel[ch] === "video"
            ? getPublicationVideoForChannel(ch)
            : null;
        const metaVideoFailure = getMetaPreparedVideoFailure(ch, metaPlacement, channelVideo);
        if (metaVideoFailure) {
          await setDelivery(ch, { status: "failed", error: metaVideoFailure.error });
          results[ch] = metaVideoFailure;
          continue;
        }

        if (ch === "site_web") {
          // Store the website article for the installed customer connector or widget.
          const targetUrl = siteWebUrl;
          if (ch === "site_web" && !targetUrl) {
            await setDelivery(ch, {
              status: "failed",
              error: "Le site web n'est pas encore correctement configuré.",
            });
            results[ch] = {
              ok: false,
              error: "Le site web n'est pas encore correctement configuré.",
            };
            continue;
          }

          const legacySiteImageSet = getChannelImageSet(ch);
          const legacySiteImageUrls = legacySiteImageSet.images.length
            ? legacySiteImageSet.images
            : legacySiteImageSet.socialFeedPublishableUrls.length
              ? legacySiteImageSet.socialFeedPublishableUrls
              : legacySiteImageSet.siteCardPublishableUrls;
          const siteImageUrls =
            mediaModeByChannel[ch] === "images"
              ? pickCompleteChannelImageUrls({
                  channel: ch,
                  candidates: ["images", "publishableUrls"],
                  legacyFallback: legacySiteImageUrls,
                  limit: 5,
                  allowPartial: true,
                })
              : [];
          const expectedSiteImageCount =
            mediaModeByChannel[ch] === "images"
              ? getExpectedChannelImageCount(ch)
              : 0;
          const siteImageWarning = getImagePublicationWarning({
            channelLabel: WEBSITE_RECEIPT_SUBJECT,
            expectedCount: expectedSiteImageCount,
            publishedCount: siteImageUrls.length,
          });

          // Keep the optional Adapter link beside the exact image order used
          // by the site article. The image itself is already baked server-side
          // when text was requested; the URL remains metadata so the embed can
          // expose a real clickable anchor without leaking it into social
          // captions or raster pixels.
          const siteRawImages = Array.isArray(imagesByChannel?.[ch])
            ? (imagesByChannel[ch] as ImagePayload[])
            : images;
          const siteImageSet = channelImageSets[ch] || baseImageSet;
          const siteImageOverlays = siteImageUrls.map((_, index) => {
            const imageKey = String(
              siteImageSet.imageKeys?.[index] ||
                siteRawImages[index]?.imageKey ||
                "",
            ).trim();
            const rawImage = imageKey
              ? siteRawImages.find(
                  (candidate) => String(candidate?.imageKey || "").trim() === imageKey,
                )
              : siteRawImages[index];
            const overlay = normalizeImageOverlay(
              asRecord(rawImage?.transform).overlay,
            );
            return overlay
              ? { imageKey: imageKey || null, overlay }
              : null;
          });
          const siteMediaMetadata: JsonRecord = { publication_id: publicationId };
          const siteImageInteractions = buildSiteImageInteractionMetadata(
            siteRawImages,
            siteImageSet.imageKeys || [],
            siteImageUrls.length,
          );
          if (siteImageInteractions.some(Boolean)) {
            siteMediaMetadata.imageInteractions = siteImageInteractions;
          }
          if (siteImageOverlays.some(Boolean)) {
            siteMediaMetadata.imageOverlays = siteImageOverlays;
          }
          if (mediaModeByChannel[ch] === "video" && channelVideo) {
            siteMediaMetadata.video = channelVideo;
          }

          // A restarted channel worker reuses the same local resource instead
          // of creating a duplicate article after a lost response.
          const articleId = buildDeterministicPublicationChildId({
            publicationId,
            channel: ch,
            resource: "site_article",
          });
          const slug = slugify(channelPost.title) || "actu";
          const externalUrl = targetUrl
            ? `${targetUrl.replace(/\/+$/g, "")}/actu/${slug}-${articleId}`
            : null;

          // IMPORTANT: keep this insert compatible with your current `public.site_articles` table.
          // Your table currently contains at least: id, created_at, user_id, source, title, content.
          // (If you later add more columns, you can extend this insert.)
          const { error: artErr } = await supabaseAdmin
            .from("site_articles")
            .upsert({
              id: articleId,
              user_id: userId,
              source: ch,
              title: channelPost.title,
              content: channelPost.content,
              cta: buildCtaTextForChannel(ch, channelPost, {
                websiteUrl: getPublicationWebsiteUrl(ch),
                phone: businessPhone,
              }),
              hashtags: channelPost.hashtags,
              // For website embeds, keep the channel-specific prepared source.
              // Never borrow another channel's crop/ratio as a fallback.
              images: siteImageUrls,
              ...(mediaModeByChannel[ch] === "video" && channelVideo
                ? {
                    media_type: "video",
                    video_url: channelVideo.publicUrl,
                    video_path: channelVideo.storagePath,
                    video_mime: channelVideo.type,
                    video_size: channelVideo.size,
                    video_duration_seconds: channelVideo.duration,
                    video_thumbnail_url: channelVideo.thumbnailUrl,
                  }
                : siteWebImageMediaPatch(publicationId, siteMediaMetadata)),
              // Always write this field so a re-publish of the same
              // deterministic article clears a link that was removed in the
              // Adapter instead of retaining stale click metadata.
              media_metadata: Object.keys(siteMediaMetadata).length
                ? siteMediaMetadata
                : {},
              external_url: externalUrl, // ✅ si tu veux (optionnel)
              site_url: targetUrl || null, // ✅ si tu veux (optionnel)
            }, { onConflict: "id" });

          if (artErr) {
            const siteUserError = getPublishChannelUserMessage(
              ch,
              artErr,
              "Impossible de créer l'article pour le moment.",
            );
            logPublishChannelFailure({
              route: "booster_publish_now",
              channel: ch,
              userId,
              publicationId,
              stage: "site_article",
              error: artErr,
              userMessage: siteUserError,
            });
            await setDelivery(ch, { status: "failed", error: siteUserError });
            results[ch] = {
              ok: false,
              error: siteUserError,
              raw_error: artErr.message || String(artErr),
            };
            continue;
          }

          await setDelivery(ch, {
            status: "delivered",
            error: null,
          });
          results[ch] = {
            ok: true,
            external_id: articleId,
            external_url: externalUrl,
            image_count: siteImageUrls.length,
            expected_image_count: expectedSiteImageCount,
            ...(siteImageWarning
              ? {
                  warning: siteImageWarning.code,
                  warning_message: siteImageWarning.message,
                }
              : {}),
          };
          continue;
        }

        if (ch === "x") {
          // Garde strict mais local au canal : X est refusé avant toute requête
          // fournisseur, tandis que les autres canaux de la campagne continuent.
          // Les champs sources sont contrôlés en plus du rendu final afin que
          // les hashtags et toute future évolution du composeur restent sûrs.
          const xFinalCta = buildCtaTextForChannel("x", channelPost, {
            websiteUrl: getPublicationWebsiteUrl(ch),
            phone: businessPhone,
          });
          const xUrlValidation = validateXUrlFreeText([
            channelPost.title,
            channelPost.content,
            ...(Array.isArray(channelPost.hashtags)
              ? channelPost.hashtags
              : []),
            xFinalCta,
            canonMessage,
          ].filter(Boolean).join("\n"));
          if (!xUrlValidation.valid) {
            await setDelivery(ch, {
              status: "failed",
              error: xUrlValidation.error,
            });
            results[ch] = {
              ok: false,
              error: xUrlValidation.error,
              code: xUrlValidation.code,
              retryable: false,
            };
            continue;
          }

          checkingRefreshGuard = true;
          const xAuth = await getXAccessToken({ userId, throwOnRefreshLockError: true });
          checkingRefreshGuard = false;
          if (!xAuth.accessToken) {
            const xUserError =
              xAuth.error || "X à reconnecter. Rendez-vous dans Canaux.";
            await markPublishChannelReconnectRequired({
              channel: "x",
              userId,
              stage: "precheck",
              attemptStartedAt: publicationAttemptStartedAt,
              error: xAuth.error || "x_access_token_missing",
              userMessage: xUserError,
            });
            await setDelivery(ch, { status: "failed", error: xUserError });
            results[ch] = {
              ok: false,
              error: xUserError,
              code: "channel_requires_reconnect",
              retryable: false,
            };
            continue;
          }

          try {
            const xMediaIds: string[] = [];
            const xMediaFailures: Array<{
              index: number;
              stage: "download" | "compatibility" | "upload";
              error: string;
            }> = [];
            let xRequestedImageCount = 0;
            const xRawImages = (
              Array.isArray(imagesByChannel.x)
                ? imagesByChannel.x
                : images
            ).slice(0, 4);
            const xRegistryMediaIds = xRawImages
              .map((image) => String(image.mediaId || "").trim())
              .filter(Boolean);
            const xProvenance = [
              requestedOriginSource,
              String(body.origin?.source || ""),
              String(body.origin?.workflowAction || ""),
              ...xRawImages.map((image) =>
                JSON.stringify(asRecord(image.imageMeta)).slice(0, 2_000),
              ),
              JSON.stringify(asRecord(channelVideo?.sourceMetadata)).slice(
                0,
                2_000,
              ),
            ]
              .join(" ")
              .toLowerCase();
            let xMadeWithAi =
              body.madeWithAi === true ||
              body.made_with_ai === true ||
              /ai_media_generation|ai-generator|ai_generator|inr.?studio/.test(
                xProvenance,
              );
            if (!xMadeWithAi && xRegistryMediaIds.length) {
              const { data: xRegistryRows } = await supabaseAdmin
                .from("pro_media_library")
                .select("id,source")
                .eq("user_id", userId)
                .in("id", xRegistryMediaIds);
              xMadeWithAi = (Array.isArray(xRegistryRows)
                ? xRegistryRows
                : []
              ).some((row) =>
                ["ai_media_generation", "ai_media_generation_draft"].includes(
                  String(asRecord(row).source || ""),
                ),
              );
            }

            if (mediaModeByChannel[ch] === "images") {
              const expectedCount = getExpectedChannelImageCount(ch);
              const xImageUrls = pickCompleteChannelImageUrls({
                channel: ch,
                candidates: [
                  "socialFeedPublishableUrls",
                  "publishableUrls",
                  "images",
                ],
                legacyFallback: socialFeedImageUrls,
                limit: 4,
                allowPartial: true,
              });
              xRequestedImageCount = Math.max(
                expectedCount,
                xImageUrls.length,
              );

              const downloadedImages: Array<{
                bytes: Uint8Array;
                mimeType: string;
                index: number;
              }> = [];
              for (let index = 0; index < xImageUrls.length; index += 1) {
                try {
                  const response = await fetch(xImageUrls[index], {
                    cache: "no-store",
                  });
                  if (!response.ok) {
                    throw new Error(
                      `L'image ${index + 1} est temporairement indisponible.`,
                    );
                  }
                  const declaredType = String(
                    response.headers.get("content-type") ||
                      xRawImages[index]?.type ||
                      "image/jpeg",
                  )
                    .split(";", 1)[0]
                    .trim()
                    .toLowerCase();
                  const bytes = new Uint8Array(await response.arrayBuffer());
                  downloadedImages.push({
                    bytes,
                    mimeType: declaredType,
                    index,
                  });
                } catch (error) {
                  xMediaFailures.push({
                    index,
                    stage: "download",
                    error:
                      error instanceof Error
                        ? error.message
                        : `L'image ${index + 1} est temporairement indisponible.`,
                  });
                }
              }
              const gifCount = downloadedImages.filter(
                (image) => image.mimeType === "image/gif",
              ).length;
              let compatibleImages = downloadedImages;
              if (gifCount && downloadedImages.length > 1) {
                const staticImages = downloadedImages.filter(
                  (image) => image.mimeType !== "image/gif",
                );
                compatibleImages = staticImages.length
                  ? staticImages
                  : downloadedImages.slice(0, 1);
                const retainedIndexes = new Set(
                  compatibleImages.map((image) => image.index),
                );
                downloadedImages.forEach((image) => {
                  if (retainedIndexes.has(image.index)) return;
                  xMediaFailures.push({
                    index: image.index,
                    stage: "compatibility",
                    error:
                      "Sur X, un GIF animé doit être publié seul et ne peut pas accompagner des photos.",
                  });
                });
              }
              for (const image of compatibleImages) {
                try {
                  const uploaded = await uploadXImage({
                    accessToken: xAuth.accessToken,
                    bytes: image.bytes,
                    mimeType: image.mimeType,
                    animatedGif: image.mimeType === "image/gif",
                  });
                  xMediaIds.push(uploaded.mediaId);
                } catch (error) {
                  xMediaFailures.push({
                    index: image.index,
                    stage: "upload",
                    error:
                      error instanceof Error
                        ? error.message
                        : "X n’a pas pu transférer cette image.",
                  });
                }
              }
            } else if (mediaModeByChannel[ch] === "video") {
              if (!channelVideo) {
                throw new XPublishError("Ajoutez une vidéo pour publier sur X.", {
                  code: "video_required",
                  retryable: false,
                });
              }
              const uploaded = await uploadXVideoFromUrl({
                accessToken: xAuth.accessToken,
                sourceUrl: channelVideo.publicUrl,
                totalBytes: channelVideo.size,
                mimeType: channelVideo.type,
                durationSeconds: channelVideo.duration,
              });
              xMediaIds.push(uploaded.mediaId);
            }

            // Media preparation can outlive a subscription. Check immediately
            // before the billable call, even when the initial preflight passed.
            if (!await (await import("@/lib/xChannelAccess")).hasXChannelAccess(userId, actorAuthUserId)) {
              throw new XPublishError("L’accès à X nécessite le pack Premium pour les nouveaux abonnés.", {
                code: "x_premium_required", retryable: false,
              });
            }
            const response = await createXPost({
              accessToken: xAuth.accessToken,
              username: xAuth.username,
              text: canonMessage,
              mediaIds: xMediaIds,
              madeWithAi: xMadeWithAi,
            });
            const xImageWarning =
              mediaModeByChannel[ch] === "images"
                ? getImagePublicationWarning({
                    channelLabel: "X",
                    expectedCount: xRequestedImageCount,
                    publishedCount: xMediaIds.length,
                    constraintMessage:
                      xRequestedImageCount > 4
                        ? "X accepte au maximum 4 photos par publication."
                        : null,
                  })
                : null;
            await setDelivery(ch, { status: "delivered", error: null });
            results[ch] = {
              ok: true,
              external_id: response.postId,
              external_url: response.url,
              media_count: xMediaIds.length,
              expected_image_count: xRequestedImageCount,
              made_with_ai: xMadeWithAi && xMediaIds.length > 0,
              ...(xMediaFailures.length
                ? { media_failures: xMediaFailures }
                : {}),
              ...(xImageWarning
                ? {
                    warning: xImageWarning.code,
                    warning_message: xImageWarning.message,
                  }
                : {}),
            };
          } catch (error) {
            const xError =
              error instanceof XPublishError
                ? error
                : new XPublishError(
                    error instanceof Error
                      ? error.message
                      : "La publication X a échoué.",
                    { code: "x_publish_failed", retryable: true },
                  );
            const reconnectRequired = [
              "x_auth_invalid",
              "x_permission_denied",
            ].includes(xError.code);
            const xUserError = reconnectRequired
              ? "X à reconnecter. Rendez-vous dans Canaux."
              : xError.deliveryUnknown
                ? "X n'a pas confirmé le résultat. Vérifiez le compte avant toute nouvelle tentative."
                : getFrenchPublicationErrorMessage(
                    "x",
                    xError.message,
                    "La publication X n'a pas pu aboutir. Merci de réessayer.",
                  );
            logPublishChannelFailure({
              route: "booster_publish_now",
              channel: ch,
              userId,
              publicationId,
              stage: "publish",
              error: xError,
              userMessage: xUserError,
              diagnostics: {
                code: xError.code,
                status: xError.status,
                retryable: xError.retryable,
                deliveryUnknown: xError.deliveryUnknown,
              },
            });
            if (reconnectRequired) {
              await markPublishChannelReconnectRequired({
                channel: "x",
                userId,
                stage: "publish",
                attemptStartedAt: publicationAttemptStartedAt,
                error: xError,
                userMessage: xUserError,
              });
            }
            await setDelivery(ch, { status: "failed", error: xUserError });
            results[ch] = {
              ok: false,
              error: xUserError,
              raw_error: xError.message,
              code: xError.code,
              retryable: xError.retryable,
              ...(xError.deliveryUnknown
                ? { delivery_unknown: true }
                : {}),
            };
          }
          continue;
        }

        if (ch === "facebook") {
          if (facebookPublicationSettings?.placement === "story" && getCtaMode(channelPost) === "call") {
            const facebookUserError =
              "Le CTA « Appeler : numéro » ne peut pas être affiché dans une Story Facebook. Choisissez un autre format ou retirez ce CTA.";
            await setDelivery(ch, { status: "failed", error: facebookUserError });
            results[ch] = { ok: false, error: facebookUserError };
            continue;
          }
          const fb = asRecord(fbRow);
          const pageId = String(fb["resource_id"] ?? "");
          const pageTokenRaw = String(fb["access_token_enc"] ?? "");
          const pageToken = tryDecryptToken(pageTokenRaw) || "";
          const fbMeta = asRecord(fb["meta"]);
          const fbExpired =
            isExpired(fb["expires_at"]) &&
            !String(fbMeta["selected"] ?? "") &&
            !pageId;
          if (
            String(fb["status"] ?? "") !== "connected" ||
            !pageId ||
            !pageToken ||
            fbExpired
          ) {
            const facebookUserError = fbExpired
              ? getPublishChannelUserMessage("facebook", "token expired")
              : "Facebook à connecter. Rendez-vous dans Canaux.";
            logPublishChannelFailure({
              route: "booster_publish_now",
              channel: "facebook",
              userId,
              publicationId,
              stage: "precheck",
              error: fbExpired ? "token_expired" : "not_connected",
              userMessage: facebookUserError,
            });
            await markPublishChannelReconnectRequired({
              channel: "facebook",
              userId,
              stage: "precheck",
              attemptStartedAt: publicationAttemptStartedAt,
              error: fbExpired ? "token_expired" : "not_connected",
              userMessage: facebookUserError,
            });
            await setDelivery(ch, {
              status: "failed",
              error: facebookUserError,
            });
            results[ch] = { ok: false, error: facebookUserError };
            continue;
          }

          const expectedFacebookImageCount =
            mediaModeByChannel[ch] === "images"
              ? getExpectedChannelImageCount(ch)
              : 0;
          const facebookImageUrls = pickCompleteChannelImageUrls({
            channel: ch,
            candidates: [
              "socialFeedPublishableUrls",
              "publishableUrls",
              "images",
            ],
            legacyFallback: socialFeedImageUrls,
            limit: 5,
            allowPartial: true,
          });
          const facebookStoryInteractionLink =
            facebookPublicationSettings?.placement === "story" &&
            mediaModeByChannel[ch] === "images"
              ? getPrimaryImageInteractionLink(
                  Array.isArray(imagesByChannel?.[ch])
                    ? (imagesByChannel[ch] as ImagePayload[])
                    : images,
                )
              : null;
          const facebookStoryLinkWarning = facebookStoryInteractionLink
            ? {
                code: "facebook_story_link_sticker_required",
                message:
                  "Le texte du lien reste visible, mais l’API Facebook ne permet pas d’ajouter un sticker Lien cliquable à une Story. Ajoutez ce sticker dans Facebook après publication.",
              }
            : null;
          if (
            facebookPublicationSettings &&
            mediaModeByChannel[ch] === "none"
          ) {
            const facebookUserError =
              "Ajoutez une image ou une vidéo pour publier ce format Facebook.";
            await setDelivery(ch, { status: "failed", error: facebookUserError });
            results[ch] = { ok: false, error: facebookUserError };
            continue;
          }
          if (
            facebookPublicationSettings &&
            mediaModeByChannel[ch] === "video" &&
            channelVideo
          ) {
            const duration = Number(channelVideo.duration || 0);
            const maximumDuration =
              facebookPublicationSettings.placement === "story" ? 60 : 90;
            if (
              Number.isFinite(duration) &&
              duration > 0 &&
              (duration < 3 || duration > maximumDuration)
            ) {
              const facebookUserError =
                facebookPublicationSettings.placement === "story"
                  ? "Une Story Facebook doit durer entre 3 et 60 secondes."
                  : "Un Reel Facebook doit durer entre 3 et 90 secondes.";
              await setDelivery(ch, {
                status: "failed",
                error: facebookUserError,
              });
              results[ch] = { ok: false, error: facebookUserError };
              continue;
            }
          }
          let facebookWarning: { code: string; message: string } | null =
            facebookStoryLinkWarning;
          const pageQuota = facebookPageQuota(userId, pageId);
          const cooldown = await pageQuota.remaining();
          if (cooldown > 0) {
            const refusal = facebookQuotaFailure(cooldown);
            await setDelivery(ch, { status: "failed", error: refusal.error });
            results[ch] = facebookPublicationSettings?.placement === "story" && storyResumeByChannel.facebook
              ? { ...refusal, story_sequence_resume_ref: storyResumeByChannel.facebook }
              : refusal;
            continue;
          }
          if (facebookPublicationSettings?.placement === "story" && mediaModeByChannel[ch] === "images") {
            const sequence = await publishImageStorySequence("facebook", pageId, pageToken, undefined, undefined, await verticalFitForChannel("facebook", "story"));
            if (!sequence.ok && sequence.code === "facebook_page_rate_limited") {
              await pageQuota.remember("retryAfterSeconds" in sequence && typeof sequence.retryAfterSeconds === "number"
                ? sequence.retryAfterSeconds : undefined);
            }
            await setDelivery(ch, { status: sequence.ok ? "delivered" : "failed", error: sequence.ok ? null : sequence.error });
            results[ch] = { ...sequence, ...(sequence.ok && facebookStoryLinkWarning ? { warning: facebookStoryLinkWarning.code, warning_message: facebookStoryLinkWarning.message } : {}) };
            continue;
          }
          let facebookPublishVideo = channelVideo;
          if (
            facebookPublicationSettings &&
            mediaModeByChannel[ch] === "images"
          ) {
            const facebookImageSet = getChannelImageSet(ch);
            const facebookSourceStoragePaths = (
              facebookImageSet.socialFeedStoragePaths.length
                ? facebookImageSet.socialFeedStoragePaths
                : facebookImageSet.publishableStoragePaths.length
                  ? facebookImageSet.publishableStoragePaths
                  : facebookImageSet.storagePaths
            )
              .map((value) => String(value || "").trim())
              .filter(Boolean)
              .slice(0, 5);
            try {
              facebookPublishVideo = await createFacebookImageMotionVideo({
                accountId: userId,
                publicationId,
                imageStoragePaths: facebookSourceStoragePaths,
                placement: facebookPublicationSettings.placement,
                preserveComposition: requestedOriginSource.startsWith("inr_agent"),
                verticalFit: await verticalFitForChannel("facebook", "reel"),
                soundtrackId: publicationSoundtrackByChannel.facebook,
                soundtrackStartMs: soundtrackStartMsByChannel.facebook,
                soundtrackPrompt: [
                  idea,
                  channelPost.title,
                  channelPost.content,
                  channelPost.cta,
                ]
                  .map((value) => String(value || "").trim())
                  .filter(Boolean)
                  .join(" — "),
              });
            } catch (error) {
              const rawError =
                error instanceof Error ? error.message : String(error || "");
              const facebookUserError =
                "La mini-vidéo Facebook n’a pas pu être préparée. Réessayez sans changer vos médias.";
              console.error("[Booster] Facebook image motion failed", {
                userId,
                publicationId,
                placement: facebookPublicationSettings.placement,
                imageCount: facebookSourceStoragePaths.length,
                error: rawError,
              });
              await setDelivery(ch, { status: "failed", error: facebookUserError });
              results[ch] = {
                ok: false,
                error: facebookUserError,
                raw_error: rawError,
                code: "facebook_image_motion_preparation_failed",
                retryable: true,
              };
              continue;
            }
          }

          if (facebookPublicationSettings?.placement === "reel" && facebookPublishVideo) {
            reelCredits.facebook = await resolveReelCredit(userId, mediaModeByChannel[ch] === "images"
              ? { renderedMusic: facebookPublishVideo.sourceMetadata }
              : { studioMediaId: facebookPublishVideo.mediaId });
          }
          const resp = facebookPublicationSettings && facebookPublishVideo
            ? await facebookPublishVerticalVideoToPage({
                pageId,
                pageAccessToken: pageToken,
                videoUrl: facebookPublishVideo.publicUrl,
                placement: facebookPublicationSettings.placement,
                description:
                  facebookPublicationSettings.placement === "reel"
                    ? withReelCredit([
                        canonMessage,
                        buildBoosterHashtagLine(channelPost, canonMessage, 8),
                      ]
                        .filter(Boolean)
                        .join("\n\n"), reelCredits.facebook)
                    : undefined,
                title:
                  facebookPublicationSettings.placement === "reel"
                    ? channelPost.title || undefined
                    : undefined,
              })
            : mediaModeByChannel[ch] === "video" && channelVideo
              ? await facebookPublishVideoToPage({
                  pageId,
                  pageAccessToken: pageToken,
                  description: canonMessage,
                  title: channelPost.title || undefined,
                  videoUrl: channelVideo.publicUrl,
                })
              : await facebookPublishToPage({
                  pageId,
                  pageAccessToken: pageToken,
                  message: canonMessage,
                  imageUrls: facebookImageUrls,
                });

          if (!resp.ok) {
            if (resp.code === "facebook_page_rate_limited") {
              await pageQuota.remember(resp.retryAfterSeconds);
              logPublishChannelFailure({
                route: "booster_publish_now", channel: "facebook", userId, publicationId,
                stage: "publish", error: resp.code, userMessage: resp.error,
                diagnostics: { provider_code: 80001, retryAfterSeconds: resp.retryAfterSeconds, retryable: false },
              });
              await setDelivery(ch, { status: "failed", error: resp.error });
              results[ch] = resp;
              continue;
            }
            const facebookUserError = getPublishChannelUserMessage(
              "facebook",
              resp.error,
            );
            logPublishChannelFailure({
              route: "booster_publish_now",
              channel: "facebook",
              userId,
              publicationId,
              stage: "publish",
              error: resp.error,
              userMessage: facebookUserError,
              diagnostics: resp,
            });
            await markPublishChannelReconnectRequired({
              channel: "facebook",
              userId,
              stage: "publish",
              attemptStartedAt: publicationAttemptStartedAt,
              error: resp.error,
              userMessage: facebookUserError,
            });
            await setDelivery(ch, {
              status: "failed",
              error: facebookUserError,
            });
            results[ch] = {
              ok: false,
              error: facebookUserError,
              raw_error: resp.error,
              diagnostics: resp,
              ...(resp.requestMayHaveSucceeded
                ? { code: "provider_status_unknown", retryable: false }
                : {}),
            };
            continue;
          }

          if (
            mediaModeByChannel[ch] === "images" &&
            !facebookPublicationSettings
          ) {
            const facebookImageWarning = getImagePublicationWarning({
              channelLabel: "Facebook",
              expectedCount: Math.max(
                expectedFacebookImageCount,
                facebookImageUrls.length,
              ),
              publishedCount: Number(resp.uploadedImages || 0),
            });
            facebookWarning = facebookImageWarning
              ? facebookStoryLinkWarning
                ? {
                    code: facebookImageWarning.code,
                    message: `${facebookImageWarning.message} ${facebookStoryLinkWarning.message}`,
                  }
                : facebookImageWarning
              : facebookStoryLinkWarning;
          }

          await setDelivery(ch, {
            status: "delivered",
            error: null,
          });

          results[ch] = {
            ok: true,
            external_id: resp.postId,
            image_count: Number(resp.uploadedImages || 0),
            expected_image_count: Math.max(
              expectedFacebookImageCount,
              facebookImageUrls.length,
            ),
            diagnostics: resp,
            ...(facebookWarning
              ? {
                  warning: facebookWarning.code,
                  warning_message: facebookWarning.message,
                }
              : {}),
          };
          continue;
        }

        if (ch === "bluesky" || ch === "snapchat" || ch === "dailymotion") {
          const video = mediaModeByChannel[ch] === "video";
          const photos = mediaModeByChannel[ch] === "images";
          const mediaUrls = video
            ? [String(channelVideo?.publicUrl || channelVideo?.url || "")]
            : photos ? pickCompleteChannelImageUrls({ channel: ch,
                candidates: ["socialFeedPublishableUrls", "publishableUrls", "images"],
                legacyFallback: socialFeedImageUrls, limit: 20 }) : [];
          const input: import("@/lib/premiumSocialTypes").PremiumSocialPublishInput = {
            accountId: userId, language: socialLanguage, text: ch === "snapchat" ? String(channelPost.content || "").trim() : canonMessage,
            mediaKind: video ? "video" : photos ? "image" : "none", mediaUrls,
            idempotencyKey: [publicationId || publishIdempotencyKey, ch].join(":"),
            ...(ch === "snapchat" ? { format: snapchatMode } : {}),
            ...(ch === "dailymotion" ? { title: String(channelPost.title || "").trim(), dailymotionForKids } : {}),
            ...(ch === "snapchat" && channelPost.ctaMode === "website"
              ? { link: channelPost.ctaUrl || getPublicationWebsiteUrl(ch) || undefined } : {}),
          };
          const { validatePremiumSocialPost } = await import("@/lib/premiumSocialPolicy");
          const code = photos && getExpectedChannelImageCount(ch) > mediaUrls.length
            ? "invalid_media" : validatePremiumSocialPost(ch, input);
          if (code) {
            const error = ch === "dailymotion" ? "Vérifiez la vidéo, le titre, la description et le choix d’audience Dailymotion." : ch === "snapchat" ? "Vérifiez la légende et le média de votre Story ou Spotlight Snapchat." :
              "Vérifiez le texte et les médias Bluesky (300 caractères, 4 images ou 1 vidéo).";
            await setDelivery(ch, { status: "failed", error });
            results[ch] = { ok: false, error, code, retryable: false };
            continue;
          }
          // publishBluesky converts any ambiguous createRecord into
          // bluesky_publication_unconfirmed, never a refresh lock failure.
          checkingRefreshGuard = ch === "bluesky";
          const sent = ch === "dailymotion"
            ? await (await import("@/lib/dailymotion")).publishDailymotion(input)
            : ch === "snapchat"
            ? await (await import("@/lib/snapchat")).publishSnapchat(input)
            : await (await import("@/lib/bluesky")).publishBluesky(input);
          checkingRefreshGuard = false;
          if ((ch === "dailymotion" || ch === "snapchat" && snapchatMode === "spotlight") && sent.externalId && sent.status === "processing") {
            await setDelivery(ch, { status: "processing", error: null });
            results[ch] = { ok: true, pending: true, status: "processing", retryable: false,
              external_id: sent.externalId, external_url: sent.url || null,
              ...(ch === "snapchat" ? { snapchat_mode: snapchatMode } : {}) };
            continue;
          }
          if (!sent.externalId || sent.status === "processing") {
            const error = "La plateforme n’a pas encore confirmé la publication. Vérifiez le canal avant de réessayer.";
            await setDelivery(ch, { status: "failed", error });
            results[ch] = { ok: false, code: "provider_status_unknown", error, retryable: false, external_id: sent.externalId };
            continue;
          }
          await setDelivery(ch, { status: "delivered", error: null });
          results[ch] = { ok: true, external_id: sent.externalId, external_url: sent.url || null,
            ...(sent.externalIds ? { external_ids: sent.externalIds } : {}),
            ...(ch === "snapchat" ? { snapchat_mode: snapchatMode } : {}) };
          continue;
        }

        if (ch === "threads") {
          if (!(await metaPilotCanPublish())) {
            await setDelivery(ch, { status: "failed", error: "Threads est réservé aux comptes ADMIN." });
            results[ch] = { ok: false, code: "meta_channel_admin_pilot", retryable: false, error: "Threads est réservé aux comptes ADMIN." };
            continue;
          }
          if (!internalAsyncDispatch || !asyncChannelEventId) throw new Error("threads_async_worker_required");
          const integration = asRecord(threadsRow);
          const accessToken = await ensureMetaDirectAccessToken(supabaseAdmin, integration);
          const text = buildBoosterThreadsPostText(channelPost, { websiteUrl: getPublicationWebsiteUrl(ch), phone: businessPhone });
          const imageUrls = mediaModeByChannel[ch] === "images" ? pickCompleteChannelImageUrls({ channel: ch, candidates: ["socialFeedPublishableUrls", "publishableUrls", "images"], legacyFallback: socialFeedImageUrls, limit: 20 }) : [];
          if (mediaModeByChannel[ch] === "images" && (getExpectedChannelImageCount(ch) > 0 || getChannelImageSet(ch).images.length > 0) && !imageUrls.length) throw new Error("Les images prévues pour Threads sont introuvables. Le texte n’a pas été publié à leur place.");
          if (mediaModeByChannel[ch] === "video" && !channelVideo) throw new Error("La vidéo prévue pour Threads est introuvable. Le texte n’a pas été publié à sa place.");
          const checkpoint = asRecord(body._threadsCheckpoint);
          const result = await threadsPublish({
            userId: String(integration.resource_id || ""), accessToken, text,
            publicationMode: threadsPublicationSettings?.mode || "classic",
            media: mediaModeByChannel[ch] === "video" && channelVideo
              ? [{ type: "VIDEO", url: String(channelVideo.publicUrl || channelVideo.url || ""), sourceIdentity: buildThreadsMediaSourceIdentity({ bucket: channelVideo.bucket, storagePath: channelVideo.storagePath }) }]
              : imageUrls.map((url) => ({ type: "IMAGE", url })),
            ...(Object.keys(checkpoint).length ? { checkpoint } : {}),
            onCheckpoint: async (nextCheckpoint) => { await updateAsyncChannelEvent({ userId, eventId: asyncChannelEventId, patch: { threadsCheckpoint: nextCheckpoint } }); },
          });
          if (!result.ok && result.retryable && result.checkpoint) {
            const retryAfterMs = Math.max(60_000, Math.min(5 * 60_000, result.retryAfterMs || 60_000));
            await updateAsyncChannelEvent({ userId, eventId: asyncChannelEventId, patch: { status: "queued", threadsCheckpoint: result.checkpoint, threadsNextRunAt: new Date(Date.now() + retryAfterMs).toISOString() } });
            await setDelivery(ch, { status: "processing", error: null });
            await failExecutionIdempotencyLock({ supabase: supabaseAdmin, lockId: asyncChannelLockId, error: "threads_continuation", result: { ok: true, pending: true, code: result.code, channel: ch, publication_id: publicationId } });
            asyncFailureContext = null;
            return NextResponse.json({ ok: true, done: false, queued: true, asyncDispatch: true, publication_id: publicationId, channel: ch, pollAfterMs: retryAfterMs, results: { threads: { ok: true, pending: true, status: "processing", code: result.code, threads_publication_mode: threadsPublicationSettings?.mode || "classic" } } }, { status: 202, headers: { "Retry-After": String(Math.ceil(retryAfterMs / 1000)) } });
          }
          if (!result.ok) {
            if (result.authorizationError) await markPublishChannelReconnectRequired({ channel: "threads", userId, stage: "publish", error: result, userMessage: result.error, attemptStartedAt: publicationAttemptStartedAt });
            await setDelivery(ch, { status: "failed", error: result.error });
            results[ch] = { ...result, threads_publication_mode: threadsPublicationSettings?.mode || "classic", threads_checkpoint: result.checkpoint || null };
            continue;
          }
          await setDelivery(ch, { status: "delivered", error: null });
          results[ch] = { ok: true, external_id: result.postId, threads_media_type: result.mediaType, threads_publication_mode: result.publicationMode, is_ghost_post: result.publicationMode === "ghost", threads_container_id: result.checkpoint.containerId, threads_child_container_ids: result.checkpoint.childContainerIds, threads_checkpoint: result.checkpoint };
          continue;
        }

        if (ch === "instagram") {
          if (instagramPublicationSettings?.placement === "story" && getCtaMode(channelPost) === "call") {
            const instagramUserError =
              "Le CTA « Appeler : numéro » ne peut pas être affiché dans une Story Instagram. Choisissez un autre format ou retirez ce CTA.";
            await setDelivery(ch, { status: "failed", error: instagramUserError });
            results[ch] = { ok: false, error: instagramUserError };
            continue;
          }
          const ig = asRecord(igRow);
          const igUserId = String(ig["resource_id"] ?? "");
          const igTokenRaw = String(ig["access_token_enc"] ?? "");
          const igAuthMode = resolveInstagramAuthMode(asRecord(ig["meta"]));
          if (igAuthMode === "instagram_login" && !(await metaPilotCanPublish())) {
            await setDelivery(ch, { status: "failed", error: "Instagram direct est réservé aux comptes ADMIN." });
            results[ch] = { ok: false, code: "meta_channel_admin_pilot", retryable: false, error: "Instagram direct est réservé aux comptes ADMIN." };
            continue;
          }
          const igToken = igAuthMode === "instagram_login" ? await ensureMetaDirectAccessToken(supabaseAdmin, ig) : tryDecryptToken(igTokenRaw) || "";
          const igMeta = asRecord(ig["meta"]);
          const knownInstagramAccountType = String(igMeta.account_type || igMeta.accountType || "").toUpperCase();
          if (instagramPublicationSettings?.placement === "story" && igAuthMode === "facebook_login" && ["CREATOR", "MEDIA_CREATOR", "PERSONAL"].includes(knownInstagramAccountType)) {
            const error = "Les Stories via la connexion Facebook nécessitent un compte Instagram Business. Ce compte ne permet pas ce format via cette connexion.";
            await setDelivery(ch, { status: "failed", error });
            results[ch] = { ok: false, code: "instagram_story_business_required", retryable: false, error };
            continue;
          }
          const igExpired =
            igAuthMode === "facebook_login" && isExpired(ig["expires_at"]) &&
            !String(igMeta["page_id"] ?? "") &&
            !igUserId;
          if (
            String(ig["status"] ?? "") !== "connected" ||
            !igUserId ||
            !igToken ||
            igExpired
          ) {
            const instagramUserError = igExpired
              ? INSTAGRAM_RECONNECT_USER_MESSAGE
              : "Instagram à connecter. Rendez-vous dans Canaux.";
            logPublishChannelFailure({
              route: "booster_publish_now",
              channel: "instagram",
              userId,
              publicationId,
              stage: "precheck",
              error: igExpired ? "token_expired" : "not_connected",
              userMessage: instagramUserError,
            });
            await markPublishChannelReconnectRequired({
              channel: "instagram",
              userId,
              stage: "precheck",
              attemptStartedAt: publicationAttemptStartedAt,
              error: igExpired ? "token_expired" : "not_connected",
              userMessage: instagramUserError,
            });
            await setDelivery(ch, {
              status: "failed",
              error: instagramUserError,
            });
            results[ch] = { ok: false, error: instagramUserError };
            continue;
          }

          const instagramCaptionState = instagramPublicationSettings?.placement === "story"
            ? null
            : getBoosterInstagramCaptionState(channelPost, validatedInstagramCtaContext ?? { websiteUrl: getPublicationWebsiteUrl("instagram"), phone: businessPhone });
          if (instagramCaptionState?.issue) {
            const issue = instagramCaptionState.issue;
            await setDelivery(ch, { status: "failed", error: issue.message });
            results[ch] = { ok: false, code: issue.code, error: issue.message, user_message: issue.message, field: issue.field, length: issue.length, limit: issue.limit, excess: issue.excess, retryable: false };
            continue;
          }
          const instagramCaption = instagramCaptionState?.caption || "";
          const instagramTokenCandidates = buildInstagramPublishTokenCandidates(
            ig,
            fbRow,
          );
          if (instagramPublicationSettings?.placement === "story" && mediaModeByChannel[ch] === "images") {
            const sequence = await publishImageStorySequence("instagram", igUserId, igToken, igAuthMode, instagramTokenCandidates, await verticalFitForChannel("instagram", "story"));
            await setDelivery(ch, { status: sequence.ok ? "delivered" : "failed", error: sequence.ok ? null : sequence.error });
            results[ch] = { ...sequence, instagram_media_type: "STORIES" };
            continue;
          }
          let instagramPublishVideo = channelVideo;
          if (
            instagramPublicationSettings &&
            mediaModeByChannel[ch] === "images"
          ) {
            const instagramImageSet = getChannelImageSet(ch);
            const instagramSourceStoragePaths = (
              instagramImageSet.publishableStoragePaths.length
                ? instagramImageSet.publishableStoragePaths
                : instagramImageSet.storagePaths
            )
              .map((value) => String(value || "").trim())
              .filter(Boolean)
              .slice(0, 5);

            try {
              instagramPublishVideo = await createInstagramImageMotionVideo({
                accountId: userId,
                publicationId,
                imageStoragePaths: instagramSourceStoragePaths,
                placement: instagramPublicationSettings.placement,
                preserveComposition: requestedOriginSource.startsWith("inr_agent"),
                verticalFit: await verticalFitForChannel("instagram", "reel"),
                soundtrackId: publicationSoundtrackByChannel.instagram,
                soundtrackStartMs: soundtrackStartMsByChannel.instagram,
                soundtrackPrompt: [
                  idea,
                  channelPost.title,
                  channelPost.content,
                  channelPost.cta,
                ]
                  .map((value) => String(value || "").trim())
                  .filter(Boolean)
                  .join(" — "),
              });
            } catch (error) {
              const rawError =
                error instanceof Error ? error.message : String(error || "");
              const instagramUserError =
                "La mini-vidéo Instagram n’a pas pu être préparée. Réessayez sans changer vos médias.";
              console.error("[Booster] Instagram image motion failed", {
                userId,
                publicationId,
                placement: instagramPublicationSettings.placement,
                imageCount: instagramSourceStoragePaths.length,
                error: rawError,
              });
              await setDelivery(ch, {
                status: "failed",
                error: instagramUserError,
              });
              results[ch] = {
                ok: false,
                error: instagramUserError,
                raw_error: rawError,
                code: "instagram_image_motion_preparation_failed",
                retryable: true,
              };
              continue;
            }
          }

          if (
            instagramPublishVideo &&
            (mediaModeByChannel[ch] === "video" ||
              (instagramPublicationSettings &&
                mediaModeByChannel[ch] === "images"))
          ) {
            if (instagramPublicationSettings?.placement !== "story") {
              reelCredits.instagram = await resolveReelCredit(userId, mediaModeByChannel[ch] === "images"
                ? { renderedMusic: instagramPublishVideo.sourceMetadata }
                : { studioMediaId: instagramPublishVideo.mediaId });
            }
            const instagramCaptionWithMusic = withReelCredit(instagramCaption, reelCredits.instagram);
            const videoSourceIdentity = buildInstagramVideoSourceIdentity({
              bucket: instagramPublishVideo.bucket,
              storagePath: instagramPublishVideo.storagePath,
              videoUrl: instagramPublishVideo.publicUrl,
            });
            const expectedRequestFingerprint =
              buildInstagramVideoRequestFingerprint({
                authMode: igAuthMode,
                igUserId,
                videoUrl: instagramPublishVideo.publicUrl,
                videoSourceIdentity,
                caption: instagramCaptionWithMusic,
                mediaType: instagramPublicationSettings?.mediaType || "REELS",
                shareToFeed:
                  instagramPublicationSettings?.shareToFeed ?? true,
              });
            const compatibleRequestFingerprints = [
              buildInstagramVideoRequestFingerprint({
                authMode: igAuthMode,
                igUserId,
                videoUrl: instagramPublishVideo.publicUrl,
                caption: instagramCaptionWithMusic,
                mediaType: instagramPublicationSettings?.mediaType || "REELS",
                shareToFeed:
                  instagramPublicationSettings?.shareToFeed ?? true,
              }),
            ];
            const rawCheckpoint = internalAsyncDispatch
              ? asRecord(body._instagramVideoCheckpoint)
              : {};
            const persistedCheckpoint =
              parseInstagramVideoPublishCheckpoint(rawCheckpoint);
            // A container created before credit lookup was available already
            // has the validated original caption. Resume that exact request.
            if (persistedCheckpoint && instagramCaptionWithMusic !== instagramCaption) {
              compatibleRequestFingerprints.push(buildInstagramVideoRequestFingerprint({
                authMode: igAuthMode,
                igUserId,
                videoUrl: instagramPublishVideo.publicUrl,
                videoSourceIdentity,
                caption: instagramCaption,
                mediaType: instagramPublicationSettings?.mediaType || "REELS",
                shareToFeed: instagramPublicationSettings?.shareToFeed ?? true,
              }));
            }
            let videoPhaseResult: InstagramVideoPhaseResult;

            if (!internalAsyncDispatch || !asyncChannelEventId) {
              videoPhaseResult = {
                ok: false,
                phase: "create",
                outcome: "failed",
                error:
                  "La publication video Instagram exige le worker durable.",
                code: "instagram_video_async_worker_required",
                retryable: false,
                requestMayHaveSucceeded: false,
                authorizationError: false,
              };
            } else if (
              Object.keys(rawCheckpoint).length > 0 &&
              !persistedCheckpoint
            ) {
              // Never recreate when durable state says a previous create may
              // already have returned a provider container.
              videoPhaseResult = {
                ok: false,
                phase: "create",
                outcome: "ambiguous",
                error: "Le checkpoint video Instagram est incoherent.",
                code: "instagram_video_checkpoint_invalid",
                retryable: false,
                requestMayHaveSucceeded: true,
                authorizationError: false,
              };
            } else if (!persistedCheckpoint) {
              videoPhaseResult =
                await instagramCreateVideoCheckpointWithTokenFallback({
                  authMode: igAuthMode,
                  igUserId,
                  accessToken: igToken,
                  tokenCandidates: instagramTokenCandidates,
                  caption: instagramCaptionWithMusic,
                  videoUrl: instagramPublishVideo.publicUrl,
                  videoSourceIdentity,
                  mediaType:
                    instagramPublicationSettings?.mediaType || "REELS",
                  shareToFeed:
                    instagramPublicationSettings?.shareToFeed ?? true,
                });
            } else if (
              ["ready", "published", "publish_unknown"].includes(
                persistedCheckpoint.state,
              )
            ) {
              videoPhaseResult =
                await instagramPublishVideoCheckpointWithTokenFallback({
                  authMode: igAuthMode,
                  checkpoint: persistedCheckpoint,
                  igUserId,
                  accessToken: igToken,
                  tokenCandidates: instagramTokenCandidates,
                  expectedRequestFingerprint,
                  compatibleRequestFingerprints,
                });
            } else {
              videoPhaseResult =
                await instagramPollVideoCheckpointWithTokenFallback({
                  authMode: igAuthMode,
                  checkpoint: persistedCheckpoint,
                  accessToken: igToken,
                  tokenCandidates: instagramTokenCandidates,
                  expectedRequestFingerprint,
                  compatibleRequestFingerprints,
                });
            }

            // Commit the provider container before the first status request.
            if (
              videoPhaseResult.ok &&
              videoPhaseResult.outcome === "checkpoint"
            ) {
              await persistInstagramVideoCheckpoint(
                videoPhaseResult.checkpoint,
                { status: "processing", instagramVideoContinuation: true },
              );
              videoPhaseResult =
                await instagramPollVideoCheckpointWithTokenFallback({
                  authMode: igAuthMode,
                  checkpoint: videoPhaseResult.checkpoint,
                  accessToken: igToken,
                  tokenCandidates: instagramTokenCandidates,
                  expectedRequestFingerprint,
                  compatibleRequestFingerprints,
                });
            }

            // Commit FINISHED before the only media_publish request.
            if (
              videoPhaseResult.ok &&
              videoPhaseResult.outcome === "ready"
            ) {
              await persistInstagramVideoCheckpoint(
                videoPhaseResult.checkpoint,
                { status: "processing", instagramVideoContinuation: true },
              );
              videoPhaseResult =
                await instagramPublishVideoCheckpointWithTokenFallback({
                  authMode: igAuthMode,
                  checkpoint: videoPhaseResult.checkpoint,
                  igUserId,
                  accessToken: igToken,
                  tokenCandidates: instagramTokenCandidates,
                  expectedRequestFingerprint,
                  compatibleRequestFingerprints,
                });
            }

            const shouldContinue =
              (videoPhaseResult.ok &&
                ["checkpoint", "processing"].includes(
                  videoPhaseResult.outcome,
                )) ||
              (!videoPhaseResult.ok && videoPhaseResult.retryable);
            if (shouldContinue && videoPhaseResult.checkpoint) {
              return queueInstagramVideoContinuation({
                checkpoint: videoPhaseResult.checkpoint,
                phaseResult: videoPhaseResult,
              });
            }

            if (
              videoPhaseResult.ok &&
              videoPhaseResult.outcome === "published" &&
              videoPhaseResult.mediaId
            ) {
              await persistInstagramVideoCheckpoint(
                videoPhaseResult.checkpoint,
                {
                  status: "processing",
                  instagramVideoContinuation: false,
                  instagramVideoNextPollAt: null,
                },
              );
              await setDelivery(ch, { status: "delivered", error: null });
              results[ch] = {
                ok: true,
                external_id: videoPhaseResult.mediaId,
                instagram_media_type: videoPhaseResult.checkpoint.mediaType,
                instagram_parent_media_id: videoPhaseResult.mediaId,
                instagram_child_media_ids: [],
                diagnostics: videoPhaseResult,
              };
              continue;
            }

            // Terminal provider states are durable too. In particular, a
            // publish_unknown checkpoint must replace the previous `ready`
            // state before this worker closes as failed; otherwise a later
            // recovery could issue media_publish a second time.
            if (!videoPhaseResult.ok && videoPhaseResult.checkpoint) {
              await persistInstagramVideoCheckpoint(
                videoPhaseResult.checkpoint,
                {
                  instagramVideoContinuation: false,
                  instagramVideoNextPollAt: null,
                },
              );
            }

            const rawVideoError = videoPhaseResult.ok
              ? "Instagram n'a retourne aucun resultat video exploitable."
              : videoPhaseResult.error;
            const instagramUserError =
              (!videoPhaseResult.ok && videoPhaseResult.authorizationError) ||
              isInstagramAuthorizationLikeMessage(
                `instagram ${rawVideoError}`,
              )
                ? INSTAGRAM_RECONNECT_USER_MESSAGE
                : getSimpleFrenchErrorMessage(
                    `instagram ${rawVideoError}`,
                    rawVideoError || "La publication Instagram a echoue.",
                  );
            logPublishChannelFailure({
              route: "booster_publish_now",
              channel: "instagram",
              userId,
              publicationId,
              stage: videoPhaseResult.phase,
              error: rawVideoError,
              userMessage: instagramUserError,
              diagnostics: videoPhaseResult,
            });
            await markPublishChannelReconnectRequired({
              channel: "instagram",
              userId,
              stage: videoPhaseResult.phase,
              attemptStartedAt: publicationAttemptStartedAt,
              error: rawVideoError,
              userMessage: instagramUserError,
            });
            await setDelivery(ch, {
              status: "failed",
              error: instagramUserError,
            });
            results[ch] = {
              ok: false,
              error: instagramUserError,
              raw_error: rawVideoError,
              code: videoPhaseResult.ok
                ? "instagram_video_missing_result"
                : videoPhaseResult.code,
              requestMayHaveSucceeded:
                !videoPhaseResult.ok &&
                videoPhaseResult.requestMayHaveSucceeded,
              diagnostics: videoPhaseResult,
            };
            continue;
          }

          const instagramImages = pickCompleteChannelImageUrls({
            channel: ch,
            candidates: ["instagramPublishableUrls"],
            legacyFallback: instagramImageUrls,
            limit: 10,
            allowPartial: true,
          });
          if (!instagramImages.length) {
            await setDelivery(ch, {
              status: "failed",
              error: "Instagram nécessite au moins 1 image",
            });
            results[ch] = {
              ok: false,
              error: "Instagram a besoin d'au moins une image pour publier.",
            };
            continue;
          }
          const instagramSourceImageCount = Math.min(
            getChannelImageSet(ch).images.filter(Boolean).length,
            10,
          );
          const expectedInstagramImageCount = Math.max(
            getExpectedChannelImageCount(ch),
            instagramSourceImageCount,
            instagramImages.length,
          );
          const resp = await instagramPublishImagesBestEffortWithTokenFallback({
            authMode: igAuthMode,
            igUserId,
            accessToken: igToken,
            tokenCandidates: instagramTokenCandidates,
            caption: instagramCaption,
            imageUrls: instagramImages,
          });

          if (!resp.ok) {
            const instagramRateLimited = !classifyMetaPublicationRestriction(resp, "instagram") && (
              resp.code === "instagram_rate_limited" ||
              isInstagramRateLimitErrorResult(resp));
            if (instagramRateLimited) {
              const queuedRetry = await queueInstagramRateLimitRetry({
                error: resp.error,
                retryAfterMs: resp.retryAfterMs,
              });
              if (queuedRetry) return queuedRetry;
            }
            const instagramUserError =
              isInstagramAuthorizationErrorResult(resp) ||
              isInstagramAuthorizationLikeMessage(`instagram ${resp.error}`)
                ? INSTAGRAM_RECONNECT_USER_MESSAGE
                : getSimpleFrenchErrorMessage(
                    `instagram ${resp.error}`,
                    resp.error || "La publication Instagram a échoué.",
                  );
            logPublishChannelFailure({
              route: "booster_publish_now",
              channel: "instagram",
              userId,
              publicationId,
              stage: "publish",
              error: resp.error,
              userMessage: instagramUserError,
              diagnostics: resp,
            });
            await markPublishChannelReconnectRequired({
              channel: "instagram",
              userId,
              stage: "publish",
              attemptStartedAt: publicationAttemptStartedAt,
              error: resp.error,
              userMessage: instagramUserError,
            });
            await setDelivery(ch, {
              status: "failed",
              error: instagramUserError,
            });
            results[ch] = {
              ok: false,
              error: instagramUserError,
              raw_error: resp.error,
              ...(resp.code || instagramRateLimited
                ? {
                    code: resp.code || "instagram_rate_limited",
                    retryable:
                      typeof resp.retryable === "boolean"
                        ? resp.retryable
                        : instagramRateLimited,
                  }
                : {}),
              diagnostics: resp,
            };
            continue;
          }

          await setDelivery(ch, {
            status: "delivered",
            error: null,
          });

          const instagramWarning = getInstagramPartialImagesWarning({
            expectedCount: expectedInstagramImageCount,
            publishedCount: resp.publishedImageCount,
          });

          results[ch] = {
            ok: true,
            external_id: resp.mediaId,
            instagram_media_type: resp.mediaType,
            instagram_parent_media_id: resp.parentMediaId || resp.mediaId,
            instagram_child_media_ids:
              resp.childMediaIds || resp.childContainerIds || [],
            instagram_expected_image_count:
              instagramWarning?.expectedCount || expectedInstagramImageCount,
            instagram_published_image_count: resp.publishedImageCount,
            instagram_carousel_fallback_used: resp.carouselFallbackUsed,
            ...(instagramWarning
              ? {
                  warning: instagramWarning.code,
                  warning_kind: instagramWarning.kind,
                  warning_message: instagramWarning.message,
                }
              : {}),
            diagnostics: resp,
          };
          continue;
        }

        if (ch === "linkedin") {
          const li = asRecord(liRow);
          const auth = await getLinkedInAccessToken({ userId });
          const accessToken = auth.accessToken || "";
          const liMeta = asRecord(li["meta"]);
          const linkedinSettings = asRecord(proSettings["linkedin"]);
          const shouldShareLinkedInPageToProfile =
            linkedinSettings["shareToPersonalProfile"] === true ||
            linkedinSettings["shareToPersonalProfile"] === "true" ||
            linkedinSettings["autoShareToPersonalProfile"] === true ||
            linkedinSettings["autoShareToPersonalProfile"] === "true";
          const rawAuthorUrn =
            auth.authorUrn || String(li["resource_id"] ?? "");
          const authorUrn = rawAuthorUrn.startsWith("urn:li:person:")
            ? rawAuthorUrn
            : "";
          const selectedOrgId = String(liMeta["org_id"] || "").trim();
          const orgUrn =
            auth.orgUrn ||
            String(liMeta["org_urn"] || "") ||
            (selectedOrgId ? `urn:li:organization:${selectedOrgId}` : "");
          const useAuthor = orgUrn || authorUrn;
          if (
            String(li["status"] ?? "") !== "connected" ||
            !accessToken ||
            !useAuthor
          ) {
            const liRawError =
              auth.error && auth.refreshTokenPresent
                ? `token refresh failed: ${auth.error}`
                : auth.error && !auth.refreshTokenPresent
                  ? `token expired: ${auth.error}`
                  : "not_connected";
            const liError = getPublishChannelUserMessage(
              "linkedin",
              liRawError,
              "LinkedIn à connecter. Rendez-vous dans Canaux.",
            );
            logPublishChannelFailure({
              route: "booster_publish_now",
              channel: "linkedin",
              userId,
              publicationId,
              stage: "precheck",
              error: liRawError,
              userMessage: liError,
              diagnostics: {
                refreshTokenPresent: auth.refreshTokenPresent,
                refreshed: auth.refreshed,
                canReconnectSilently: auth.canReconnectSilently,
              },
            });
            await markPublishChannelReconnectRequired({
              channel: "linkedin",
              userId,
              stage: "precheck",
              attemptStartedAt: publicationAttemptStartedAt,
              error: liRawError,
              userMessage: liError,
            });
            await setDelivery(ch, { status: "failed", error: liError });
            results[ch] = {
              ok: false,
              error: liError,
              raw_error: auth.error || null,
            };
            continue;
          }
          const expectedLinkedInImageCount =
            mediaModeByChannel[ch] === "images"
              ? getExpectedChannelImageCount(ch)
              : 0;
          const linkedInImages = pickCompleteChannelImageUrls({
            channel: ch,
            candidates: [
              "socialFeedPublishableUrls",
              "publishableUrls",
              "images",
            ],
            legacyFallback: socialFeedImageUrls.length
              ? socialFeedImageUrls
              : externalImageUrls,
            limit: 20,
            allowPartial: true,
          });

          const isLinkedInVideo = Boolean(
            mediaModeByChannel[ch] === "video" && channelVideo,
          );
          const linkedInLandingPageUrl =
            getBoosterCtaDestinationUrlForChannel("linkedin", channelPost, {
              websiteUrl: getPublicationWebsiteUrl("linkedin"),
              phone: businessPhone,
            }) || undefined;
          const linkedInMediaMessage = buildBoosterNativeDestinationMessage(
            "linkedin",
            channelPost,
            {
              websiteUrl: getPublicationWebsiteUrl("linkedin"),
              phone: businessPhone,
            },
          );
          let linkedInWarning: { code: string; message: string } | null = null;
          let resp = isLinkedInVideo
            ? await linkedinPublishVideo({
                accessToken,
                authorUrn: useAuthor,
                text: linkedInMediaMessage,
                videoUrl: channelVideo!.publicUrl || channelVideo!.url || "",
                title: channelPost.title || undefined,
                landingPageUrl: linkedInLandingPageUrl,
              })
            : linkedInImages.length > 1
              ? await linkedinPublishMultiImage({
                  accessToken,
                  authorUrn: useAuthor,
                  text: linkedInMediaMessage,
                  imageUrls: linkedInImages,
                  title: channelPost.title || undefined,
                  landingPageUrl: linkedInLandingPageUrl,
                })
              : linkedInImages[0]
                ? await linkedinPublishImage({
                    accessToken,
                    authorUrn: useAuthor,
                    text: linkedInMediaMessage,
                    imageUrl: linkedInImages[0],
                    title: channelPost.title || undefined,
                    landingPageUrl: linkedInLandingPageUrl,
                  })
                : await linkedinPublishText({
                    accessToken,
                    authorUrn: useAuthor,
                    text: canonMessage,
                  });

          if (
            !resp.ok &&
            !isLinkedInVideo &&
            linkedInImages.length > 0 &&
            resp.safeTextFallback === true
          ) {
            const mediaResp = resp;
            const fallbackResp = await linkedinPublishText({
              accessToken,
              authorUrn: useAuthor,
              text: canonMessage,
            });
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
            const linkedInUserError = getPublishChannelUserMessage(
              "linkedin",
              resp.error,
            );
            logPublishChannelFailure({
              route: "booster_publish_now",
              channel: "linkedin",
              userId,
              publicationId,
              stage: "publish",
              error: resp.error,
              userMessage: linkedInUserError,
              diagnostics: resp,
            });
            await markPublishChannelReconnectRequired({
              channel: "linkedin",
              userId,
              stage: "publish",
              attemptStartedAt: publicationAttemptStartedAt,
              error: resp.error,
              userMessage: linkedInUserError,
            });
            await setDelivery(ch, {
              status: "failed",
              error: linkedInUserError,
            });
            results[ch] = {
              ok: false,
              error: linkedInUserError,
              raw_error: resp.error,
              diagnostics: resp,
              ...(resp.requestMayHaveSucceeded
                ? { code: "provider_status_unknown", retryable: false }
                : {}),
            };
            continue;
          }

          if (mediaModeByChannel[ch] === "images") {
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

          let linkedInDiagnostics: any = resp;
          let linkedInPersonalShareUrn: string | null = null;
          const canSharePagePostToProfile = Boolean(
            shouldShareLinkedInPageToProfile &&
            orgUrn &&
            authorUrn &&
            resp.postUrn,
          );

          if (canSharePagePostToProfile) {
            const shareResp = await linkedinResharePost({
              accessToken,
              authorUrn,
              parentPostUrn: String(resp.postUrn),
            });
            if (shareResp.ok) {
              linkedInPersonalShareUrn = shareResp.postUrn || null;
              linkedInDiagnostics = {
                ...resp,
                personalProfileShare: shareResp,
              };
            } else {
              linkedInDiagnostics = {
                ...resp,
                personalProfileShare: {
                  ok: false,
                  error: shareResp.error,
                  diagnostics: shareResp.diagnostics,
                },
              };
              logPublishChannelFailure({
                route: "booster_publish_now",
                channel: "linkedin",
                userId,
                publicationId,
                stage: "share_to_profile",
                error: shareResp.error,
                userMessage:
                  "Publié sur la page LinkedIn. Le partage sur le profil personnel a échoué.",
                diagnostics: shareResp,
              });
            }
          } else if (shouldShareLinkedInPageToProfile) {
            linkedInDiagnostics = {
              ...resp,
              personalProfileShare: {
                ok: false,
                skipped: true,
                reason: !orgUrn
                  ? "no_organization_post"
                  : !authorUrn
                    ? "no_personal_profile_author"
                    : "missing_parent_post_urn",
              },
            };
          }

          await setDelivery(ch, {
            status: "delivered",
            error: null,
          });

          results[ch] = {
            ok: true,
            external_id: resp.postUrn || null,
            image_count:
              mediaModeByChannel[ch] === "images"
                ? Number(resp.publishedImageCount ?? linkedInImages.length)
                : 0,
            expected_image_count:
              mediaModeByChannel[ch] === "images"
                ? Math.max(expectedLinkedInImageCount, linkedInImages.length)
                : 0,
            linkedin_personal_share_id: linkedInPersonalShareUrn,
            diagnostics: linkedInDiagnostics,
            ...(linkedInWarning
              ? {
                  warning: linkedInWarning.code,
                  warning_message: linkedInWarning.message,
                }
              : {}),
          };
          continue;
        }

        if (ch === "youtube_shorts") {
          const youtubeSettings = asRecord(proSettings["youtube_shorts"]);
          const youtubeActive = isYoutubeShortsIntegrationActive(youtubeRow);
          const youtubeAccessToken = youtubeActive
            ? await getYoutubeShortsAccessToken(youtubeRow)
            : "";
          const youtubeMeta = asRecord(asRecord(youtubeRow).meta);
          const channelUrl = String(
            youtubeMeta.channel_url ||
              youtubeSettings.channelUrl ||
              youtubeSettings.url ||
              "",
          ).trim();

          if (!youtubeActive || !youtubeAccessToken) {
            const youtubeUserError = youtubeActive
              ? "YouTube à reconnecter. Rendez-vous dans Canaux."
              : "YouTube à connecter. Rendez-vous dans Canaux.";
            await markPublishChannelReconnectRequired({
              channel: "youtube_shorts",
              userId,
              stage: "precheck",
              attemptStartedAt: publicationAttemptStartedAt,
              error: youtubeActive ? "access_token_unavailable" : "not_connected",
              userMessage: youtubeUserError,
            });
            await setDelivery(ch, {
              status: "failed",
              error: youtubeUserError,
            });
            results[ch] = { ok: false, error: youtubeUserError };
            continue;
          }

          if (mediaModeByChannel[ch] !== "video" || !channelVideo) {
            const youtubeUserError = "YouTube nécessite une vidéo.";
            await setDelivery(ch, {
              status: "failed",
              error: youtubeUserError,
            });
            results[ch] = { ok: false, error: youtubeUserError };
            continue;
          }

          const youtubeDefaults = asRecord(youtubeSettings.defaults);
          const visibilityRaw = String(
            youtubeDefaults.defaultVisibility || "public",
          );
          const privacyStatus = (
            ["public", "unlisted", "private"].includes(visibilityRaw)
              ? visibilityRaw
              : "public"
          ) as "public" | "unlisted" | "private";
          const madeForKids = Boolean(youtubeDefaults.madeForKids);
          const youtubeDuration = Number(channelVideo.duration || 0);
          let youtubeLongUploadsStatus = normalizeYoutubeLongUploadsStatus(
            youtubeMeta.long_uploads_status,
          );
          if (
            Number.isFinite(youtubeDuration) &&
            youtubeDuration > YOUTUBE_LONG_UPLOAD_THRESHOLD_SECONDS
          ) {
            try {
              const channelInfo = await fetchYoutubeMineChannel(
                youtubeAccessToken,
              );
              youtubeLongUploadsStatus = normalizeYoutubeLongUploadsStatus(
                channelInfo?.longUploadsStatus,
              );
            } catch {
              youtubeLongUploadsStatus = "unknown";
            }
          }
          const youtubeDurationValidation =
            validateVideoDurationForChannel({
              channel: "youtube_shorts",
              durationSeconds: youtubeDuration,
              youtubeLongUploadsStatus,
              enforceAccountCapabilities: true,
            });
          if (!youtubeDurationValidation.ok) {
            await setDelivery(ch, {
              status: "failed",
              error: youtubeDurationValidation.message,
            });
            results[ch] = {
              ok: false,
              code: youtubeDurationValidation.reason,
              retryable: false,
              error: youtubeDurationValidation.message,
            };
            continue;
          }
          const youtubePublicationType =
            getYoutubePublicationTypeForDuration(youtubeDuration);
          const youtubeFormat =
            videoSettingsByChannel.youtube_shorts?.format || "original";
          const hashtags = Array.isArray(channelPost.hashtags)
            ? channelPost.hashtags
            : [];
          const normalizedTags = hashtags
            .map((tag) => normalizeHashtag(String(tag)))
            .filter(Boolean)
            .slice(0, 8);
          const autoHashtags = youtubeDefaults.autoHashtags !== false;
          const youtubeTags = autoHashtags
            ? Array.from(new Set(["iNrCy", ...normalizedTags]))
            : normalizedTags;
          const tagLine = buildBoosterHashtagLine(
            { ...channelPost, hashtags: youtubeTags },
            canonMessage,
            8,
          );
          const description = [canonMessage, tagLine]
            .filter(Boolean)
            .join("\n\n");

          const youtubeUploadInput: YoutubeShortsUploadInput = {
            accessToken: youtubeAccessToken,
            videoUrl: channelVideo.publicUrl || channelVideo.url || "",
            title: channelPost.title || post.title || "Vidéo iNrCy",
            description,
            privacyStatus,
            madeForKids,
            mimeType: channelVideo.type,
            tags: youtubeTags,
            publicationType: youtubePublicationType,
          };
          let upload: YoutubeShortsUploadResult;

          if (internalAsyncDispatch && asyncChannelEventId) {
            const uploadBudgetEndsAt = Date.now() + 35_000;
            const hasRawYoutubeCheckpoint =
              body._youtubeUploadCheckpoint !== null &&
              body._youtubeUploadCheckpoint !== undefined;
            const rawYoutubeCheckpoint = asRecord(
              body._youtubeUploadCheckpoint,
            );
            const persistedYoutubeCheckpoint =
              parseYoutubeResumableUploadCheckpoint(rawYoutubeCheckpoint);
            let uploadPhase: YoutubeResumableUploadPhaseResult;

            if (
              hasRawYoutubeCheckpoint &&
              !persistedYoutubeCheckpoint
            ) {
              // A corrupt durable record may still represent an existing
              // provider session. Fail closed instead of creating a second
              // videos.insert operation.
              uploadPhase = {
                ok: false,
                phase: "upload",
                outcome: "ambiguous",
                error: "Le checkpoint d'upload YouTube est incohérent.",
                code: "youtube_upload_checkpoint_invalid",
                retryable: false,
                requestMayHaveSucceeded: true,
              };
            } else if (!persistedYoutubeCheckpoint) {
              uploadPhase =
                await createYoutubeResumableUploadCheckpoint(
                  youtubeUploadInput,
                );
            } else {
              uploadPhase =
                await resumeYoutubeResumableUploadCheckpoint({
                  ...youtubeUploadInput,
                  checkpoint: persistedYoutubeCheckpoint,
                });
            }

            // Persist Location before sending the first byte. A process restart
            // can query this exact session instead of issuing videos.insert
            // again.
            if (uploadPhase.ok && uploadPhase.outcome === "checkpoint") {
              await persistYoutubeUploadCheckpoint(uploadPhase.checkpoint, {
                status: "processing",
                youtubeUploadContinuation: true,
              });
              uploadPhase =
                await resumeYoutubeResumableUploadCheckpoint({
                  ...youtubeUploadInput,
                  checkpoint: uploadPhase.checkpoint,
                });
            }

            // Stream several bounded chunks while this worker has budget. Every
            // acknowledged offset is committed before the following PUT, so a
            // timeout loses at most one response and never resends blindly.
            let uploadedChunksThisRun = 0;
            while (
              uploadPhase.ok &&
              uploadPhase.outcome === "processing"
            ) {
              await persistYoutubeUploadCheckpoint(uploadPhase.checkpoint, {
                status: "processing",
                youtubeUploadContinuation: true,
              });
              uploadedChunksThisRun += 1;
              if (
                Date.now() >= uploadBudgetEndsAt ||
                uploadedChunksThisRun >= 24
              ) {
                break;
              }
              uploadPhase =
                await resumeYoutubeResumableUploadCheckpoint({
                  ...youtubeUploadInput,
                  checkpoint: uploadPhase.checkpoint,
                });
            }

            const shouldContinueYoutubeUpload =
              (uploadPhase.ok &&
                ["checkpoint", "processing"].includes(
                  uploadPhase.outcome,
                )) ||
              (!uploadPhase.ok && uploadPhase.retryable);
            if (shouldContinueYoutubeUpload && uploadPhase.checkpoint) {
              return queueYoutubeUploadContinuation({
                checkpoint: uploadPhase.checkpoint,
                phaseResult: uploadPhase,
              });
            }

            if (
              uploadPhase.ok &&
              uploadPhase.outcome === "published" &&
              uploadPhase.videoId
            ) {
              await persistYoutubeUploadCheckpoint(uploadPhase.checkpoint, {
                status: "processing",
                youtubeUploadContinuation: false,
                youtubeUploadNextRunAt: null,
              });
              upload = uploadPhase;
            } else {
              if (!uploadPhase.ok && uploadPhase.checkpoint) {
                await persistYoutubeUploadCheckpoint(
                  uploadPhase.checkpoint,
                  {
                    youtubeUploadContinuation: false,
                    youtubeUploadNextRunAt: null,
                  },
                );
              }
              upload = {
                ok: false,
                error: uploadPhase.ok
                  ? "YouTube n'a retourné aucun résultat exploitable."
                  : uploadPhase.error,
                status: uploadPhase.ok ? undefined : uploadPhase.status,
                reason: uploadPhase.ok ? null : uploadPhase.reason,
                raw: uploadPhase,
              };
            }
          } else {
            upload = await uploadYoutubeShort(youtubeUploadInput);
          }

          if (!upload.ok) {
            const youtubeUserError = getPublishChannelUserMessage(
              "youtube_shorts",
              upload.error || "youtube_upload_failed",
              "Publication YouTube impossible.",
            );
            logPublishChannelFailure({
              route: "booster_publish_now",
              channel: "youtube_shorts",
              userId,
              publicationId,
              stage: "publish",
              error: upload.error,
              userMessage: youtubeUserError,
              diagnostics: upload,
            });
            await markPublishChannelReconnectRequired({
              channel: "youtube_shorts",
              userId,
              stage: "publish",
              attemptStartedAt: publicationAttemptStartedAt,
              error: upload.error,
              userMessage: youtubeUserError,
            });
            await setDelivery(ch, {
              status: "failed",
              error: youtubeUserError,
            });
            results[ch] = {
              ok: false,
              error: youtubeUserError,
              diagnostics: upload,
            };
            continue;
          }

          const youtubeExternalUrl =
            youtubePublicationType === "short"
              ? upload.shortsUrl || upload.videoUrl || null
              : upload.videoUrl || upload.shortsUrl || null;

          await setDelivery(ch, {
            status: "delivered",
            external_id: upload.videoId || null,
            external_url: youtubeExternalUrl,
            error: null,
          });

          results[ch] = {
            ok: true,
            external_id: upload.videoId || null,
            external_url: youtubeExternalUrl,
            video_url: upload.videoUrl || null,
            shorts_url: upload.shortsUrl || null,
            channel_url: channelUrl || null,
            privacy_status: upload.privacyStatus || privacyStatus,
            processing_status: upload.processingStatus || null,
            upload_status: upload.uploadStatus || null,
            media_type: "video",
            youtube_publication_type: youtubePublicationType,
            youtube_format: youtubeFormat,
            youtube_duration_seconds:
              youtubeDuration || channelVideo.duration || null,
            diagnostics: upload,
          };
          continue;
        }

        if (ch === "tiktok") {
          const tiktokSettings = normalizeTiktokSettings(proSettings["tiktok"]);
          const activeTiktok = isTiktokIntegrationActive(tiktokRow);
          checkingRefreshGuard = true;
          const tiktokAccessToken = activeTiktok
            ? await getTiktokAccessToken(tiktokRow)
            : "";
          checkingRefreshGuard = false;

          if (!activeTiktok || !tiktokAccessToken) {
            const tiktokUserError = activeTiktok
              ? "TikTok à reconnecter. Rendez-vous dans Canaux."
              : "TikTok à connecter. Rendez-vous dans Canaux.";
            logPublishChannelFailure({
              route: "booster_publish_now",
              channel: "tiktok",
              userId,
              publicationId,
              stage: "precheck",
              error: activeTiktok ? "access_token_unavailable" : "not_connected",
              userMessage: tiktokUserError,
            });
            await markPublishChannelReconnectRequired({
              channel: "tiktok",
              userId,
              stage: "precheck",
              attemptStartedAt: publicationAttemptStartedAt,
              error: activeTiktok ? "access_token_unavailable" : "not_connected",
              userMessage: tiktokUserError,
            });
            await setDelivery(ch, { status: "failed", error: tiktokUserError });
            results[ch] = { ok: false, error: tiktokUserError };
            continue;
          }

          const tiktokMode = mediaModeByChannel[ch] || "none";
          const tiktokImageSet = getChannelImageSet(ch);
          const tiktokRawImages = Array.isArray(imagesByChannel?.tiktok)
            ? (imagesByChannel.tiktok as ImagePayload[])
            : [];
          const tiktokGeometryLocked =
            tiktokRawImages.length > 0 &&
            tiktokRawImages.every((image) =>
              hasFinalImageGeometryDecision(image),
            );
          const expectedTiktokImageCount = getExpectedChannelImageCount(ch);
          const explicitTiktokImageSet = channelImageSets[ch];
          const socialStoragePaths = (
            tiktokImageSet.socialFeedStoragePaths || []
          ).filter(Boolean);
          const sourceStoragePaths = (
            tiktokImageSet.publishableStoragePaths?.length
              ? tiktokImageSet.publishableStoragePaths
              : tiktokImageSet.storagePaths || []
          ).filter(Boolean);
          const hasCompleteTikTokPaths = (paths: string[]) =>
            expectedTiktokImageCount > 0
              ? paths.length >= expectedTiktokImageCount
              : paths.length > 0;
          const tiktokImageStoragePaths = explicitTiktokImageSet
            ? hasCompleteTikTokPaths(socialStoragePaths)
              ? socialStoragePaths.slice(0, expectedTiktokImageCount || 35)
              : hasCompleteTikTokPaths(sourceStoragePaths)
                ? sourceStoragePaths.slice(0, expectedTiktokImageCount || 35)
                : (socialStoragePaths.length >= sourceStoragePaths.length
                    ? socialStoragePaths
                    : sourceStoragePaths
                  ).slice(0, expectedTiktokImageCount || 35)
            : (socialStoragePaths.length
                ? socialStoragePaths
                : sourceStoragePaths
              ).slice(0, 35);
          const legacyTiktokFallbackImageUrls = (
            tiktokImageSet.publishableUrls.length
              ? tiktokImageSet.publishableUrls
              : tiktokImageSet.socialFeedPublishableUrls.length
                ? tiktokImageSet.socialFeedPublishableUrls
                : tiktokImageSet.images.length
                  ? tiktokImageSet.images
                  : externalImageUrls
          ).filter(Boolean);
          const tiktokFallbackImageUrls = pickCompleteChannelImageUrls({
            channel: ch,
            candidates: [
              "socialFeedPublishableUrls",
              "publishableUrls",
              "images",
            ],
            legacyFallback: legacyTiktokFallbackImageUrls,
            limit: 35,
            allowPartial: true,
          });
          const tiktokImageUrls = tiktokImageStoragePaths.length
            ? tiktokImageStoragePaths
                .map((path) =>
                  buildTiktokMediaProxyUrl(req.url, path, undefined, {
                    variant: tiktokGeometryLocked ? "photo_locked" : "photo",
                  }),
                )
                .filter(Boolean)
                .slice(0, 35)
            : tiktokFallbackImageUrls;
          let tiktokPublishedImageUrls = tiktokImageUrls;
          let tiktokImageWarning: {
            code: string;
            message: string;
          } | null = null;

          if (tiktokMode === "video" && !channelVideo) {
            const tiktokUserError =
              "TikTok nécessite une vidéo pour ce format.";
            await setDelivery(ch, { status: "failed", error: tiktokUserError });
            results[ch] = { ok: false, error: tiktokUserError };
            continue;
          }

          if (tiktokMode === "images" && !tiktokImageUrls.length) {
            const tiktokUserError =
              "TikTok nécessite au moins 1 photo ou 1 vidéo.";
            await setDelivery(ch, { status: "failed", error: tiktokUserError });
            results[ch] = { ok: false, error: tiktokUserError };
            continue;
          }

          if (tiktokMode !== "video" && tiktokMode !== "images") {
            const tiktokUserError =
              "TikTok nécessite une vidéo ou au moins 1 photo.";
            await setDelivery(ch, { status: "failed", error: tiktokUserError });
            results[ch] = { ok: false, error: tiktokUserError };
            continue;
          }

          const isVideo = tiktokMode === "video";

          if (
            !tiktokPublicationSettings?.privacyLevel ||
            !tiktokPublicationSettings.musicUsageConfirmed ||
            !["none", "self", "branded", "both"].includes(
              String(tiktokPublicationSettings.commercialContent || ""),
            )
          ) {
            const tiktokUserError =
              "Validez les paramètres TikTok avant publication.";
            await setDelivery(ch, { status: "failed", error: tiktokUserError });
            results[ch] = { ok: false, error: tiktokUserError };
            continue;
          }

          const tiktokHashtagLine = buildBoosterHashtagLine(
            channelPost,
            canonMessage,
            8,
          );
          if (canonMessage.length > 2200) {
            const tiktokUserError =
              "La légende TikTok, CTA compris, dépasse 2 200 caractères. Raccourcissez le contenu pour conserver le numéro choisi.";
            await setDelivery(ch, { status: "failed", error: tiktokUserError });
            results[ch] = { ok: false, error: tiktokUserError };
            continue;
          }
          const tiktokCaptionWithTags = [canonMessage, tiktokHashtagLine]
            .filter(Boolean)
            .join("\n\n");
          const tiktokTitle =
            (tiktokCaptionWithTags.length <= 2200
              ? tiktokCaptionWithTags
              : canonMessage) ||
            channelPost.content ||
            channelPost.title ||
            "Publication iNrCy";
          const tiktokVideoLoad = isVideo
            ? await loadFirstAvailableTikTokVideo([
                { video: channelVideo, kind: "channel_variant" },
                { video: channelVideo?.sourceVideo, kind: "source_video" },
                { video: publicationVideo, kind: "publication_source" },
              ])
            : { video: null, probe: null, attempted: [] };
          const tiktokVideoSource = tiktokVideoLoad.video && {
            ...tiktokVideoLoad.video,
            duration: tiktokVideoLoad.video.duration || channelVideo?.duration || null,
          };

          if (!isVideo) {
            const prewarmResults = await Promise.all(
              tiktokImageUrls.map((imageUrl) =>
                prewarmTiktokPhoto(imageUrl, {
                  rangeGet: shouldUseRangeGetForStorageDeliveryUrl(imageUrl),
                }),
              ),
            );
            tiktokPublishedImageUrls = tiktokImageUrls.filter(
              (_imageUrl, index) => prewarmResults[index]?.ok,
            );
            if (!tiktokPublishedImageUrls.length) {
              const tiktokUserError =
                "Aucune image TikTok n'a pu être préparée de façon stable. Réessayez avec des images JPEG ou WebP.";
              await setDelivery(ch, { status: "failed", error: tiktokUserError });
              results[ch] = {
                ok: false,
                error: tiktokUserError,
                diagnostics: {
                  provider: "tiktok",
                  stage: "photo_prewarm",
                  prewarmResults,
                },
              };
              continue;
            }
            tiktokImageWarning = getImagePublicationWarning({
              channelLabel: "TikTok",
              expectedCount: Math.max(
                expectedTiktokImageCount,
                tiktokImageUrls.length,
              ),
              publishedCount: tiktokPublishedImageUrls.length,
            });
          }

          const tiktokResult = isVideo
            ? await publishStoredTiktokVideo({
                userId, publicationId,
                accessToken: tiktokAccessToken,
                bucket: tiktokVideoSource?.bucket ?? "",
                storagePath: tiktokVideoSource?.storagePath ?? "",
                contentType: tiktokVideoSource?.type ?? "",
                verifiedSourceProbe: tiktokVideoLoad.probe,
                checkpoint: internalAsyncDispatch
                  ? body._tiktokUploadCheckpoint
                  : null,
                onCheckpoint: persistTikTokUploadCheckpoint,
                title: tiktokTitle,
                publicationSettings:
                  tiktokPublicationSettings as TiktokPublicationSettings,
                videoDurationSeconds: tiktokVideoSource?.duration ?? null,
              })
            : await tiktokDirectPostPhotos({
                accessToken: tiktokAccessToken,
                imageUrls: tiktokPublishedImageUrls,
                title: channelPost.title || "Publication iNrCy",
                description: tiktokTitle,
                publicationSettings:
                  tiktokPublicationSettings as TiktokPublicationSettings,
              });

          const uncertain = "uncertain" in tiktokResult && tiktokResult.uncertain === true;
          const tiktokDiagnostics = {
            provider: "tiktok", mode: "direct_post",
            transfer: "transfer" in tiktokResult ? tiktokResult.transfer : "PULL_FROM_URL",
            ...("fallbackReason" in tiktokResult && tiktokResult.fallbackReason
              ? { fallbackReason: tiktokResult.fallbackReason } : {}),
            publish_id: tiktokResult.publishId || null,
            mediaType: isVideo ? "video" : "photos",
            privacyLevel: tiktokResult.privacyLevel || null,
            mediaUrls: isVideo ? [] : tiktokImageUrls,
            ...(isVideo ? { videoSource: tiktokVideoSource, caption: tiktokTitle, uncertain } : {}),
            ...(isVideo && !tiktokVideoSource && !tiktokResult.publishId && !uncertain
              ? { code: "tiktok_video_source_required", attempted_storage_paths: tiktokVideoLoad.attempted } : {}),
            publicationSettings: tiktokPublicationSettings,
            status: tiktokResult.status || null,
            share_url: tiktokResult.shareUrl || null,
            raw: tiktokResult.raw,
          };

          if (!tiktokResult.ok) {
            const tiktokUserError =
              tiktokResult.error || "TikTok n'a pas accepté la publication.";
            logPublishChannelFailure({
              route: "booster_publish_now",
              channel: "tiktok",
              userId,
              publicationId,
              stage: "publish",
              error: tiktokResult.error || "tiktok_publish_failed",
              userMessage: tiktokUserError,
              diagnostics: tiktokResult,
            });
            await markPublishChannelReconnectRequired({
              channel: "tiktok",
              userId,
              stage: "publish",
              attemptStartedAt: publicationAttemptStartedAt,
              error: tiktokResult.error,
              userMessage: tiktokUserError,
            });
            await setDelivery(ch, { status: "failed", error: tiktokUserError });
            results[ch] = {
              ok: false,
              error: tiktokUserError,
              ...(isVideo ? {
                external_id: tiktokResult.publishId || null,
                tiktok_media_type: "video",
                tiktok_status: uncertain ? "SUBMISSION_UNKNOWN" : tiktokResult.status?.status || "FAILED",
                ...(uncertain ? {
                  code: "tiktok_submission_unknown", uncertain: true, retryable: false, requestMayHaveSucceeded: true,
                } : {}),
              } : {}),
              diagnostics: isVideo ? tiktokDiagnostics : tiktokResult,
            };
            continue;
          }

          await setDelivery(ch, {
            status: tiktokResult.status?.pending ? "processing" : "delivered",
            error: null,
          });

          const tiktokPendingMessage = tiktokResult.status?.statusFetchFailed
            ? `TikTok a accepté l'envoi, mais le statut n'est pas lisible pour le moment : ${tiktokResult.status.failReason || "vérification temporairement indisponible"}.`
            : tiktokResult.status?.pending
              ? "TikTok a accepté l'envoi. iNrSend vérifie automatiquement sa finalisation."
              : null;
          const tiktokWarningMessage = [
            tiktokImageWarning?.message,
            tiktokPendingMessage,
          ]
            .filter(Boolean)
            .join(" ") || null;

          const tiktokOpenUrl =
            String(
              tiktokResult.shareUrl || tiktokSettings.profileUrl || "",
            ).trim() || null;

          results[ch] = {
            ok: true,
            external_id: tiktokResult.publishId || null,
            external_url: tiktokOpenUrl,
            share_url: tiktokResult.shareUrl || null,
            tiktok_status: tiktokResult.status?.status || "PUBLISH_COMPLETE",
            tiktok_status_label: tiktokResult.status?.statusFetchFailed
              ? "Vérification impossible"
              : tiktokResult.status?.pending
                ? "En traitement"
                : "Publié",
            tiktok_status_message: tiktokPendingMessage,
            tiktok_status_checked_at: new Date().toISOString(),
            tiktok_submitted_at: new Date().toISOString(),
            tiktok_status_fetch_failed: Boolean(tiktokResult.status?.statusFetchFailed),
            tiktok_uploaded_bytes: tiktokResult.status?.uploadedBytes ?? null,
            tiktok_downloaded_bytes: tiktokResult.status?.downloadedBytes ?? null,
            tiktok_public_post_ids: tiktokResult.status?.publiclyAvailablePostIds || [],
            tiktok_media_type: isVideo ? "video" : "photos",
            warning:
              tiktokImageWarning?.code || Boolean(tiktokPendingMessage),
            warning_message: tiktokWarningMessage,
            media_type: isVideo ? "video" : "photos",
            media_count: isVideo ? 1 : tiktokPublishedImageUrls.length,
            expected_image_count: isVideo
              ? 0
              : Math.max(
                  expectedTiktokImageCount,
                  tiktokImageUrls.length,
                ),
            username: tiktokSettings.username,
            profile_url: tiktokSettings.profileUrl || null,
            diagnostics: tiktokDiagnostics,
          };
          continue;
        }

        if (ch === "pinterest") {
          const pinterestStatus = String(asRecord(pinterestRow).status || "");
          // Chaque publication Pinterest doit porter le tableau explicitement choisi pour cette action.
          const boardId = String(
            requestedPinterestBoardId ||
              configuredPinterestDefaultBoardId ||
              "",
          ).trim();
          const boardName = String(requestedPinterestBoardName || "").trim();
          const pinterestAccessToken =
            pinterestStatus === "connected" ||
            pinterestStatus === "account_connected"
              ? await getPinterestAccessToken(userId, req.url)
              : "";

          if (!pinterestAccessToken) {
            const pinterestWasConnected = pinterestStatus === "connected" || pinterestStatus === "account_connected";
            const pinterestUserError = pinterestWasConnected
              ? "Pinterest à reconnecter. Rendez-vous dans Canaux."
              : "Pinterest à connecter. Rendez-vous dans Canaux.";
            await markPublishChannelReconnectRequired({
              channel: "pinterest",
              userId,
              stage: "precheck",
              attemptStartedAt: publicationAttemptStartedAt,
              error: pinterestWasConnected ? "access_token_unavailable" : "not_connected",
              userMessage: pinterestUserError,
            });
            await setDelivery(ch, {
              status: "failed",
              error: pinterestUserError,
            });
            results[ch] = { ok: false, error: pinterestUserError };
            continue;
          }

          if (!boardId) {
            const pinterestUserError =
              "Choisissez un tableau Pinterest avant de publier.";
            await setDelivery(ch, {
              status: "failed",
              error: pinterestUserError,
            });
            results[ch] = { ok: false, error: pinterestUserError };
            continue;
          }

          const pinterestPost = sanitizeBoosterPostForStructuredCta(
            channelPost,
            {
              websiteUrl: getPublicationWebsiteUrl("pinterest"),
              phone: businessPhone,
            },
          );
          const pinterestText = buildPinterestPublicationText(
            { ...pinterestPost, title: pinterestPost.title || post.title || "Publication iNrCy" },
            { websiteUrl: getPublicationWebsiteUrl("pinterest"), phone: businessPhone },
            { includeTitle: false },
          );
          if (pinterestText.issues[0]) {
            const pinterestUserError = pinterestText.issues[0].message;
            await setDelivery(ch, { status: "failed", error: pinterestUserError });
            results[ch] = { ok: false, error: pinterestUserError, code: pinterestText.issues[0].code, retryable: false };
            continue;
          }
          const { title: pinterestTitle, description } = pinterestText;
          const pinterestLink =
            getBoosterCtaDestinationUrlForChannel(
              "pinterest",
              pinterestPost,
              {
                websiteUrl: getPublicationWebsiteUrl("pinterest"),
                phone: businessPhone,
              },
            ) || null;

          if (mediaModeByChannel[ch] === "video") {
            const pinterestVideoUrl = String(
              channelVideo?.publicUrl || channelVideo?.url || "",
            ).trim();
            if (
              !channelVideo ||
              (!pinterestVideoUrl &&
                !String(channelVideo.storagePath || "").trim())
            ) {
              const pinterestUserError =
                "Veuillez ajouter une vidéo valide pour publier sur Pinterest.";
              await setDelivery(ch, {
                status: "failed",
                error: pinterestUserError,
              });
              results[ch] = { ok: false, error: pinterestUserError };
              continue;
            }

            // The public/direct compatibility path remains synchronous. The
            // async worker uses the durable phase machine below so a Vercel
            // interruption never re-registers media or creates a second Pin.
            if (!internalAsyncDispatch || !asyncChannelEventId) {
              const pin = await createPinterestVideoPin({
                accessToken: pinterestAccessToken,
                userId,
                boardId,
                title: pinterestTitle,
                description,
                videoUrl: pinterestVideoUrl,
                videoStoragePath: channelVideo.storagePath,
                videoMediaId: channelVideo.mediaId,
                videoBucket: channelVideo.bucket,
                videoSourceStoragePath: channelVideo.sourceVideo?.storagePath,
                videoSourceBucket: channelVideo.sourceVideo?.bucket,
                videoContentType: channelVideo.type,
                videoFileName: channelVideo.name,
                coverImageUrl: channelVideo.thumbnailUrl,
                coverStoragePath: channelVideo.thumbnailStoragePath,
                coverBucket: channelVideo.thumbnailBucket,
                link: pinterestLink,
              });

              await setDelivery(ch, {
                status: "delivered",
                error: null,
              });
              results[ch] = {
                ok: true,
                external_id: pin.id || null,
                external_url: pin.url || null,
                board_id: boardId,
                board_name: boardName || null,
                media_type: "video",
                media_id: pin.media_id || null,
                media_status: pin.media_status || null,
                cover_image_url: pin.cover_image_url || null,
              };
              continue;
            }

            const pinterestVideoStoragePath = String(
              channelVideo.storagePath || "",
            ).trim();
            const pinterestVideoSize = Math.floor(
              Number(channelVideo.size || 0),
            );
            if (
              !pinterestVideoStoragePath ||
              !Number.isSafeInteger(pinterestVideoSize) ||
              pinterestVideoSize <= 0
            ) {
              const pinterestUserError =
                "La vidéo Pinterest n'a pas de source durable exploitable. Remplacez-la dans le bloc Médias.";
              await setDelivery(ch, {
                status: "failed",
                error: pinterestUserError,
              });
              results[ch] = {
                ok: false,
                error: pinterestUserError,
                code: "pinterest_video_source_not_durable",
                retryable: false,
              };
              continue;
            }

            const pinterestCoverImageUrl =
              await resolvePinterestVideoCoverImageUrl({
                coverImageUrl: channelVideo.thumbnailUrl,
                coverStoragePath: channelVideo.thumbnailStoragePath,
                coverBucket: channelVideo.thumbnailBucket,
                userId,
                videoMediaId: channelVideo.mediaId,
                videoStoragePath: channelVideo.sourceVideo?.storagePath || channelVideo.storagePath,
                videoBucket: channelVideo.sourceVideo?.bucket || channelVideo.bucket,
              });
            if (!pinterestCoverImageUrl) {
              const pinterestUserError =
                "La vidéo Pinterest nécessite une image de couverture publique. Remplacez-la dans le bloc Médias.";
              await setDelivery(ch, {
                status: "failed",
                error: pinterestUserError,
              });
              results[ch] = {
                ok: false,
                error: pinterestUserError,
                code: "pinterest_video_cover_missing",
                retryable: false,
              };
              continue;
            }

            const pinterestVariant = asRecord(
              channelVideo.transformedVariant,
            );
            const pinterestVideoSettings = videoSettingsByChannel[ch];
            const pinterestVariantIdentity =
              String(pinterestVariant.signature || "").trim() ||
              [
                String(pinterestVideoSettings?.format || "original"),
                String(
                  pinterestVideoSettings?.adaptationMode || "source",
                ),
              ].join(":");
            // Signed URLs are deliberately excluded. The identity survives a
            // refreshed Supabase URL and distinguishes every adapted variant.
            const pinterestSourceFingerprint = [
              pinterestVideoStoragePath,
              pinterestVideoSize,
              pinterestVariantIdentity,
            ].join(":");
            const pinterestOperationId = `${publicationId}:${asyncChannelEventId}`;
            const hasRawPinterestCheckpoint =
              body._pinterestVideoCheckpoint !== null &&
              body._pinterestVideoCheckpoint !== undefined;
            const rawPinterestCheckpoint = hasRawPinterestCheckpoint
              ? body._pinterestVideoCheckpoint
              : undefined;
            const pinterestProtocolBase: PinterestVideoDurableProtocolArgs = {
              apiBaseUrl: getPinterestApiBaseUrl(),
              accessToken: pinterestAccessToken,
              operationId: pinterestOperationId,
              sourceFingerprint: pinterestSourceFingerprint,
              boardId,
              title: pinterestTitle,
              description,
              link: pinterestLink,
              coverImageUrl: pinterestCoverImageUrl,
              videoSize: pinterestVideoSize,
              videoContentType: channelVideo.type || "video/mp4",
              videoFileName: channelVideo.name || "video-inrcy.mp4",
              checkpoint: rawPinterestCheckpoint,
              persistCheckpoint: persistPinterestVideoCheckpoint,
            };

            const pinterestPhaseDeadline = Date.now() + 35_000;
            let pinterestPhaseAdvances = 0;
            let pinterestStep = await advancePinterestVideoProtocol(
              pinterestProtocolBase,
            );

            for (;;) {
              if (pinterestStep.state === "needs_video_file") {
                if (pinterestPhaseAdvances >= 8) break;
                pinterestStep = await withPinterestVideoProtocolAsset(
                  {
                    userId,
                    videoUrl: pinterestVideoUrl,
                    videoStoragePath: pinterestVideoStoragePath,
                    videoContentType: channelVideo.type,
                    videoFileName: channelVideo.name,
                    coverImageUrl: pinterestCoverImageUrl,
                  },
                  async (asset) =>
                    await advancePinterestVideoProtocol({
                      ...pinterestProtocolBase,
                      checkpoint: pinterestStep.checkpoint,
                      videoFile: asset.videoFile,
                      videoSize: asset.videoSize,
                      videoContentType: asset.videoContentType,
                      videoFileName: asset.videoFileName,
                      coverImageUrl: asset.coverImageUrl,
                    }),
                );
                pinterestPhaseAdvances += 1;
                continue;
              }

              if (
                pinterestStep.state === "continue" &&
                pinterestPhaseAdvances < 8 &&
                Date.now() < pinterestPhaseDeadline
              ) {
                pinterestStep = await advancePinterestVideoProtocol({
                  ...pinterestProtocolBase,
                  checkpoint: pinterestStep.checkpoint,
                });
                pinterestPhaseAdvances += 1;
                continue;
              }

              if (
                pinterestStep.state === "waiting" &&
                pinterestPhaseAdvances < 8
              ) {
                const requestedRetryAt = Date.parse(
                  String(
                    pinterestStep.retryAt ||
                      pinterestStep.checkpoint.nextPollAt ||
                      "",
                  ),
                );
                const waitMs = Number.isFinite(requestedRetryAt)
                  ? Math.max(0, Math.min(5_000, requestedRetryAt - Date.now()))
                  : 1_200;
                const remainingMs = pinterestPhaseDeadline - Date.now();
                if (waitMs + 1_000 >= remainingMs) break;

                // Pinterest alone needs a provider-side readiness poll for
                // video. We keep sending the original file unchanged and use
                // the request's existing time budget before falling back to
                // the durable minute cron.
                if (waitMs > 0) {
                  await new Promise<void>((resolve) =>
                    setTimeout(resolve, waitMs),
                  );
                }
                pinterestStep = await advancePinterestVideoProtocol({
                  ...pinterestProtocolBase,
                  checkpoint: pinterestStep.checkpoint,
                  respectNextPollAt: false,
                });
                pinterestPhaseAdvances += 1;
                continue;
              }
              break;
            }

            if (
              pinterestStep.state === "continue" ||
              pinterestStep.state === "waiting"
            ) {
              return await queuePinterestVideoContinuation({
                step: pinterestStep,
              });
            }

            if (
              pinterestStep.state === "completed" &&
              pinterestStep.result
            ) {
              await persistPinterestVideoCheckpoint(
                pinterestStep.checkpoint,
                {
                  pinterestVideoContinuation: false,
                  pinterestVideoNextPollAt: null,
                },
              );
              const pin = asRecord(pinterestStep.result.pin);
              const pinId = String(
                pin.id ||
                  pin.pin_id ||
                  pinterestStep.checkpoint.pinId ||
                  "",
              ).trim();
              const pinUrl =
                normalizePublicHttpUrl(pin.url) ||
                normalizePublicHttpUrl(pin.link) ||
                (pinId
                  ? `https://www.pinterest.com/pin/${encodeURIComponent(pinId)}/`
                  : null);
              await setDelivery(ch, {
                status: "delivered",
                error: null,
              });
              results[ch] = {
                ok: true,
                external_id: pinId || null,
                external_url: pinUrl,
                board_id: String(pin.board_id || boardId),
                board_name: boardName || null,
                media_type: "video",
                media_id: pinterestStep.result.mediaId,
                media_status: pinterestStep.result.mediaStatus,
                cover_image_url: pinterestCoverImageUrl,
              };
              continue;
            }

            if (
              pinterestStep.state === "failed" ||
              pinterestStep.state === "expired" ||
              pinterestStep.state === "outcome_unknown"
            ) {
              await persistPinterestVideoCheckpoint(
                pinterestStep.checkpoint,
                {
                  pinterestVideoContinuation: false,
                  pinterestVideoNextPollAt: null,
                },
              );
              const outcomeUnknown =
                pinterestStep.state === "outcome_unknown";
              const protocolFailure = outcomeUnknown
                ? pinterestStep.checkpoint.outcomeUnknown
                : pinterestStep.checkpoint.failure;
              const pinterestUserError =
                protocolFailure?.message ||
                (outcomeUnknown
                  ? "Pinterest a peut-être reçu la publication. Vérifiez le canal avant toute nouvelle tentative."
                  : "Pinterest n'a pas pu finaliser la publication vidéo.");
              await setDelivery(ch, {
                status: "failed",
                error: pinterestUserError,
              });
              results[ch] = {
                ok: false,
                error: pinterestUserError,
                code: outcomeUnknown
                  ? "pinterest_video_outcome_unknown"
                  : protocolFailure?.code ||
                    `pinterest_video_${pinterestStep.state}`,
                retryable: false,
                ...(outcomeUnknown
                  ? {
                      outcome_unknown: true,
                      requestMayHaveSucceeded: true,
                    }
                  : {}),
                diagnostics: {
                  state: pinterestStep.state,
                  phase: pinterestStep.checkpoint.phase,
                  media_id: pinterestStep.checkpoint.mediaId || null,
                },
              };
              continue;
            }

            const pinterestUserError =
              "Pinterest n'a pas pu reprendre la préparation de cette vidéo.";
            await setDelivery(ch, {
              status: "failed",
              error: pinterestUserError,
            });
            results[ch] = {
              ok: false,
              error: pinterestUserError,
              code: "pinterest_video_invalid_durable_state",
              retryable: false,
            };
            continue;
          }

          if (mediaModeByChannel[ch] !== "images") {
            const pinterestUserError =
              "Pinterest nécessite une image ou une vidéo.";
            await setDelivery(ch, {
              status: "failed",
              error: pinterestUserError,
            });
            results[ch] = { ok: false, error: pinterestUserError };
            continue;
          }

          const expectedPinterestImageCount = getExpectedChannelImageCount(ch);
          const pinterestImageUrls = pickCompleteChannelImageUrls({
            channel: ch,
            candidates: [
              "socialFeedPublishableUrls",
              "publishableUrls",
              "images",
            ],
            legacyFallback: externalImageUrls,
            limit: 5,
            allowPartial: true,
          });

          if (!pinterestImageUrls.length) {
            const pinterestUserError =
              "Veuillez ajouter au moins 1 image pour publier sur Pinterest.";
            await setDelivery(ch, {
              status: "failed",
              error: pinterestUserError,
            });
            results[ch] = { ok: false, error: pinterestUserError };
            continue;
          }

          const pin = await createPinterestImagePin({
            accessToken: pinterestAccessToken,
            userId,
            boardId,
            title: pinterestTitle,
            description,
            imageUrls: pinterestImageUrls,
            link: pinterestLink,
          });
          const publishedPinterestImageCount = Number(
            pin.prepared_image_count ??
              pin.prepared_image_urls?.length ??
              pinterestImageUrls.length,
          );
          const pinterestImageWarning = getImagePublicationWarning({
            channelLabel: "Pinterest",
            expectedCount: Math.max(
              expectedPinterestImageCount,
              pinterestImageUrls.length,
              Number(pin.requested_image_count || 0),
            ),
            publishedCount: publishedPinterestImageCount,
          });

          await setDelivery(ch, {
            status: "delivered",
            error: null,
          });
          results[ch] = {
            ok: true,
            external_id: pin.id || null,
            external_url: pin.url || null,
            board_id: boardId,
            board_name: boardName || null,
            media_type: "image",
            image_count: publishedPinterestImageCount,
            expected_image_count: Math.max(
              expectedPinterestImageCount,
              pinterestImageUrls.length,
              Number(pin.requested_image_count || 0),
            ),
            ...(pin.rejected_images?.length
              ? { media_failures: pin.rejected_images }
              : {}),
            ...(pinterestImageWarning
              ? {
                  warning: pinterestImageWarning.code,
                  warning_message: pinterestImageWarning.message,
                }
              : {}),
            images_harmonized: Boolean(pin.images_harmonized),
            image_preparation_message: pin.images_harmonized
              ? "Les images Pinterest ont été harmonisées automatiquement pour conserver un format identique."
              : null,
            target_width: pin.target_width || null,
            target_height: pin.target_height || null,
          };
          continue;
        }

        if (ch === "gmb") {
          const gmb = asRecord(gmbRow);
          const gmbState = liveChannelStates.gmb;
          const locationName = String(gmbState?.resource_id || "").trim();
          const accountName = String(gmbState?.account_name || "").trim();
          if (
            !isOfficialPublicationChannelConnected(gmbState) ||
            !locationName ||
            !accountName
          ) {
            const gmbUserError =
              "Google Business à connecter. Rendez-vous dans Canaux.";
            logPublishChannelFailure({
              route: "booster_publish_now",
              channel: "gmb",
              userId,
              publicationId,
              stage: "precheck",
              error: "not_connected",
              userMessage: gmbUserError,
              diagnostics: {
                official_connected: Boolean(gmbState?.connected),
                connection_status: gmbState?.connection_status || null,
                requires_update: Boolean(gmbState?.requiresUpdate),
                raw_status: String(gmb["status"] || "") || null,
                has_location: Boolean(locationName),
                has_account: Boolean(accountName),
              },
            });
            await setDelivery(ch, { status: "failed", error: gmbUserError });
            results[ch] = { ok: false, error: gmbUserError };
            continue;
          }

          // The publication request already resolved the active iNrCy account.
          // Reuse that durable server identity instead of asking Supabase Auth to
          // authenticate the browser cookie a second time. Long-running video
          // publications and internal workers may no longer have that cookie
          // context even though the Google Business integration is still valid.
          const tok = await getGmbToken({
            supabase: supabaseAdmin,
            userId,
            purpose: "publication",
            accountName,
            locationName,
          });
          if (!tok?.accessToken) {
            const gmbUserError = GOOGLE_BUSINESS_RECONNECT_USER_MESSAGE;
            logPublishChannelFailure({
              route: "booster_publish_now",
              channel: "gmb",
              userId,
              publicationId,
              stage: "token",
              error: "missing_or_expired_token",
              userMessage: gmbUserError,
            });
            await markPublishChannelReconnectRequired({
              channel: "gmb",
              userId,
              stage: "token",
              attemptStartedAt: publicationAttemptStartedAt,
              error: "missing_or_expired_token",
              userMessage: gmbUserError,
            });
            await setDelivery(ch, { status: "failed", error: gmbUserError });
            results[ch] = { ok: false, error: gmbUserError };
            continue;
          }

          let gmbWarning: { code: string; message: string } | null = null;
          let gmbMediaRepaired = false;
          const selectedGmbImageCount =
            mediaModeByChannel[ch] === "images"
              ? Math.max(
                  getExpectedChannelImageCount(ch),
                  Array.isArray(imagesByChannel?.[ch])
                    ? (imagesByChannel[ch] as ImagePayload[]).length
                    : images.length,
                )
              : 0;
          // Resolve the complete ordered selection before taking image 1.
          // A partial derivative list could otherwise substitute image 2.
          const preparedGmbChannelImages =
            mediaModeByChannel[ch] === "images"
              ? pickCompleteChannelImageUrls({
                  channel: ch,
                  candidates: [
                    "gmbPublishableUrls",
                    "publishableUrls",
                    "images",
                  ],
                  legacyFallback: gmbImageUrls,
                  limit: 5,
                })
              : [];
          const expectedGmbImageCount = Math.min(
            Math.max(selectedGmbImageCount, preparedGmbChannelImages.length),
            1,
          );
          const rawGmbChannelImages =
            preparedGmbChannelImages.length >= selectedGmbImageCount
              ? preparedGmbChannelImages.slice(0, 1)
              : [];
          let probedGmbImages = rawGmbChannelImages.length
            ? await filterGoogleBusinessMediaUrls({
                urls: rawGmbChannelImages,
                kind: "image",
              })
            : { acceptedUrls: [] as string[], rejected: [], probes: [] };
          let gmbChannelImages = probedGmbImages.acceptedUrls.slice(0, 1);
          const channelGmbSourceImages = Array.isArray(imagesByChannel?.[ch])
            ? (imagesByChannel[ch] as ImagePayload[]).slice(0, 5)
            : [];
          const fallbackGmbSourceImages = Array.isArray(images)
            ? (images as ImagePayload[]).slice(0, 5)
            : [];
          const gmbRepairInputs = (
            channelGmbSourceImages.length
              ? channelGmbSourceImages
              : fallbackGmbSourceImages.length
                ? fallbackGmbSourceImages
                : rawGmbChannelImages.map((publicUrl, index) => ({
                    name: `google-business-${index + 1}.jpg`,
                    type: "image/jpeg",
                    publicUrl,
                  }))
          ).slice(0, 1);
          const gmbRepairErrors: Array<{
            name: string;
            reason: string;
            stage: string;
          }> = [];

          const rebuildGoogleBusinessImages = async () => {
            if (!gmbRepairInputs.length) return [] as string[];
            const repaired = await uploadImageSet(
              userId,
              gmbRepairInputs,
              { gmb: true },
            );
            const scopedErrors = repaired.uploadErrors.map((entry) => ({
              ...entry,
              stage: `gmb-repair:${entry.stage}`,
            }));
            gmbRepairErrors.push(...scopedErrors);
            uploadErrors.push(...scopedErrors);

            if (repaired.imageSet.gmbPublishableUrls.length) {
              const existingImageSet = getChannelImageSet(ch);
              channelImageSets[ch] = {
                ...existingImageSet,
                gmbPublishableUrls:
                  repaired.imageSet.gmbPublishableUrls.slice(0, 1),
              };
            }

            probedGmbImages = repaired.imageSet.gmbPublishableUrls.length
              ? await filterGoogleBusinessMediaUrls({
                  urls: repaired.imageSet.gmbPublishableUrls.slice(0, 1),
                  kind: "image",
                })
              : { acceptedUrls: [] as string[], rejected: [], probes: [] };
            return probedGmbImages.acceptedUrls.slice(0, 1);
          };

          if (
            expectedGmbImageCount > 0 &&
            gmbChannelImages.length < expectedGmbImageCount
          ) {
            const repairedImages = await rebuildGoogleBusinessImages();
            if (repairedImages.length >= gmbChannelImages.length) {
              gmbChannelImages = repairedImages;
              gmbMediaRepaired = repairedImages.length > 0;
            }
          }

          if (expectedGmbImageCount > 0 && !gmbChannelImages.length) {
            const probeReason = describeGoogleBusinessMediaProbeFailures(
              probedGmbImages.probes,
            );
            const preparationReason = gmbRepairErrors
              .map((entry) => `${entry.name} (${entry.stage}) : ${entry.reason}`)
              .join(" ");
            const gmbImageError = [
              "Google Business n’a reçu aucune image : iNrCy a tenté de la reconvertir automatiquement, mais aucune variante conforme et publiquement accessible n’a pu être préparée.",
              probeReason,
              preparationReason,
            ]
              .filter(Boolean)
              .join(" ")
              .slice(0, 1800);
            await setDelivery(ch, { status: "failed", error: gmbImageError });
            results[ch] = {
              ok: false,
              code: "gmb_media_preflight_failed",
              retryable: true,
              error: gmbImageError,
              media_diagnostics: {
                probes: toGoogleBusinessMediaProbeDiagnostics(
                  probedGmbImages.probes,
                ),
                preparation_errors: gmbRepairErrors,
              },
            };
            continue;
          }

          const rawGmbChannelVideos =
            mediaModeByChannel[ch] === "video" &&
            channelVideo
              ? [channelVideo.publicUrl].filter(Boolean).slice(0, 1)
              : [];
          const probedGmbVideos = rawGmbChannelVideos.length
            ? await filterGoogleBusinessMediaUrls({
                urls: rawGmbChannelVideos,
                kind: "video",
              })
            : { acceptedUrls: [] as string[] };
          const gmbChannelVideos = probedGmbVideos.acceptedUrls.slice(0, 1);
          if (
            mediaModeByChannel[ch] === "video" &&
            rawGmbChannelVideos.length > 0 &&
            !gmbChannelVideos.length
          ) {
            const gmbVideoError =
              "Google Business n’a pas reçu la vidéo : l’URL ou le fichier préparé n’était plus accessible ou conforme au moment de l’envoi.";
            await setDelivery(ch, { status: "failed", error: gmbVideoError });
            results[ch] = {
              ok: false,
              code: "video_conversion_or_probe_failed",
              retryable: true,
              error: gmbVideoError,
            };
            continue;
          }
          if (
            mediaModeByChannel[ch] === "video" &&
            !gmbChannelVideos.length &&
            !gmbWarning
          ) {
            const gmbVideoError =
              "La variante vidéo Google Business n’était pas disponible. La publication texte n’a pas été envoyée à la place.";
            await setDelivery(ch, { status: "failed", error: gmbVideoError });
            results[ch] = {
              ok: false,
              code: "video_variant_required",
              retryable: true,
              error: gmbVideoError,
            };
            continue;
          }

          const gmbSummary = buildBoosterGmbSummary(channelPost, {
            websiteUrl: getPublicationWebsiteUrl("gmb"),
            phone: businessPhone,
          });
          const gmbCallToAction = getBoosterGmbCallToAction(channelPost, {
            websiteUrl: getPublicationWebsiteUrl("gmb"),
            phone: businessPhone,
          });
          let gmbResp: any = null;
          const publishGoogleBusiness = (options?: {
            imageUrls?: string[];
            withoutCta?: boolean;
          }) =>
            gmbCreateLocalPost({
              accessToken: tok.accessToken,
              accountName,
              locationName,
              summary: gmbSummary,
              imageUrls:
                (options?.imageUrls || gmbChannelImages).length
                  ? options?.imageUrls || gmbChannelImages
                  : undefined,
              videoUrls: gmbChannelVideos.length ? gmbChannelVideos : undefined,
              languageCode: "fr-FR",
              callToAction:
                !options?.withoutCta && gmbCallToAction
                  ? gmbCallToAction
                  : undefined,
            });

          try {
            gmbResp = await publishGoogleBusiness();
          } catch (gmbErr: unknown) {
            // A timed-out POST may already have created the remote post. A
            // degraded retry would therefore risk publishing it twice.
            if (isGoogleBusinessPostOutcomeUnknown(gmbErr)) {
              throw gmbErr;
            }
            let lastGmbError: unknown = gmbErr;

            // A known media rejection (HTTP response received) is safe to
            // repair and retry: Google confirmed that the first POST failed.
            if (
              mediaModeByChannel[ch] === "images" &&
              gmbChannelImages.length > 0 &&
              isGoogleBusinessImageError(gmbErr)
            ) {
              const repairedImages = await rebuildGoogleBusinessImages();
              if (repairedImages.length) {
                gmbChannelImages = repairedImages;
                try {
                  gmbResp = await publishGoogleBusiness({
                    imageUrls: repairedImages,
                  });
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

            // CTA is the only allowed degraded retry. The media is always
            // preserved; iNrCy must never create a text-only replacement.
            if (
              lastGmbError &&
              gmbCallToAction &&
              !isGoogleBusinessImageError(lastGmbError)
            ) {
              try {
                gmbResp = await publishGoogleBusiness({ withoutCta: true });
                gmbWarning = {
                  code: "published_without_cta",
                  message: "Google Business a publié le média sans bouton CTA.",
                };
                lastGmbError = null;
              } catch (ctaError: unknown) {
                if (isGoogleBusinessPostOutcomeUnknown(ctaError)) {
                  throw ctaError;
                }
                lastGmbError = ctaError;
              }
            }

            if (lastGmbError) {
              if (
                mediaModeByChannel[ch] === "images" &&
                isGoogleBusinessImageError(lastGmbError)
              ) {
                const providerReason = (
                  lastGmbError instanceof Error
                    ? lastGmbError.message
                    : String(lastGmbError || "refus du média")
                ).slice(0, 800);
                const failure = new Error(
                  `Google Business a refusé l’image même après sa reconversion automatique. Motif Google : ${providerReason}`,
                );
                Object.assign(failure, {
                  code: "gmb_media_publish_failed",
                  retryable: true,
                  mediaDiagnostics: {
                    probes: toGoogleBusinessMediaProbeDiagnostics(
                      probedGmbImages.probes,
                    ),
                    preparation_errors: gmbRepairErrors,
                  },
                });
                throw failure;
              }
              throw lastGmbError;
            }
          }

          const gmbRespRec = asRecord(gmbResp);
          const externalId = String(gmbRespRec["name"] ?? "");
          await setDelivery(ch, {
            status: "delivered",
            error: null,
          });
          results[ch] = {
            ok: true,
            external_id: externalId || null,
            ...(gmbMediaRepaired ? { media_repaired: true } : {}),
            ...(probedGmbImages.probes.length
              ? {
                  media_diagnostics: {
                    probes: toGoogleBusinessMediaProbeDiagnostics(
                      probedGmbImages.probes,
                    ),
                    preparation_errors: gmbRepairErrors,
                  },
                }
              : {}),
            ...(gmbWarning
              ? {
                  warning: gmbWarning.code,
                  warning_message: gmbWarning.message,
                }
              : {}),
          };
          continue;
        }

        const unsupportedChannelMessage =
          "Ce canal de publication n'est pas pris en charge.";
        await setDelivery(ch, {
          status: "failed",
          error: unsupportedChannelMessage,
        });
        results[ch] = {
          ok: false,
          error: unsupportedChannelMessage,
          code: "unsupported_channel",
          retryable: false,
        };
      } catch (e: unknown) {
        // These channels acquire the credential guard before publishing. Bluesky
        // separately marks an unconfirmed create, which must never enter this path.
        if ((ch === "x" || ch === "tiktok" || ch === "bluesky") && e instanceof IntegrationTokenRefreshLockError) {
          const failure = asRecord(e);
          if (!checkingRefreshGuard || guardedDispatch?.resumingUpload || failure.requestMayHaveSucceeded ||
              failure.outcome_unknown || failure.delivery_unknown || failure.deliveryUnknown) {
            const error = "Vérifiez la publication sur le canal avant toute nouvelle tentative.";
            await setDelivery(ch, { status: "failed", error });
            results[ch] = { ok: false, code: "provider_status_unknown", error, retryable: false,
              outcome_unknown: true, requestMayHaveSucceeded: true };
            continue;
          }
          if (guardedDispatch?.defer) {
            // A lost compare-and-swap must never fall through to terminal writes.
            asyncFailureContext = null;
            const pollAfterMs = await guardedDispatch.defer(e);
            if (!pollAfterMs) {
              return NextResponse.json({ ok: false, code: "async_channel_claim_lost",
                publication_id: publicationId, channel: ch }, { status: 409 });
            }
            return NextResponse.json({
              ok: true, done: false, queued: true, asyncDispatch: true,
              publication_id: publicationId, channel: ch, pollAfterMs,
              results: { [ch]: { ok: true, pending: true, status: "processing",
                code: e.code, stage: "before_publish", requestMayHaveSucceeded: false } },
            }, { status: 202, headers: { "Retry-After": String(Math.ceil(pollAfterMs / 1_000)) } });
          }
          const message = `${PUBLICATION_CHANNEL_LABELS[ch]} — ${e.message}`;
          await setDelivery(ch, { status: "failed", error: message });
          results[ch] = {
            ok: false, code: e.code, error: message, retryable: true,
            stage: "before_publish", requestMayHaveSucceeded: false,
          };
          logPublishChannelFailure({
            route: "booster_publish_now", channel: ch, userId, publicationId,
            stage: "before_publish", error: e.code, userMessage: message,
          });
          continue;
        }
        const exceptionRecord = asRecord(e);
        const exceptionCode = String(exceptionRecord.code || "").trim();
        const exceptionRetryable = exceptionRecord.retryable;
        const socialUnconfirmed = (ch === "bluesky" && exceptionCode === "bluesky_publication_unconfirmed") ||
          (ch === "snapchat" && exceptionCode === "snapchat_publication_unconfirmed") ||
          (ch === "dailymotion" && exceptionCode === "dailymotion_publication_unconfirmed");
        const outcomeUnknown = socialUnconfirmed || isGoogleBusinessPostOutcomeUnknown(e);
        const msg = getPublishChannelUserMessage(
          ch,
          e,
          "L'action n'a pas pu être finalisée.",
        );
        logPublishChannelFailure({
          route: "booster_publish_now",
          channel: ch,
          userId,
          publicationId,
          stage: "exception",
          error: e,
          userMessage: msg,
        });
        await markPublishChannelReconnectRequired({
          channel: ch,
          userId,
          stage: "exception",
          attemptStartedAt: publicationAttemptStartedAt,
          error: e,
          userMessage: msg,
        });
        await setDelivery(ch, { status: "failed", error: msg });
        results[ch] = {
          ok: false,
          error: msg,
          raw_error: e instanceof Error ? e.message : String(e || ""),
          ...(Object.keys(asRecord(exceptionRecord.mediaDiagnostics)).length
            ? {
                media_diagnostics: asRecord(
                  exceptionRecord.mediaDiagnostics,
                ),
              }
            : {}),
          ...(exceptionCode ? { code: exceptionCode } : {}),
          ...(typeof exceptionRetryable === "boolean"
            ? { retryable: exceptionRetryable }
            : {}),
          ...(outcomeUnknown
            ? { outcome_unknown: true, retryable: false }
            : {}),
          ...(socialUnconfirmed ? { code: "provider_status_unknown" } : {}),
        };
      }
    }

    if (results.snapchat) results.snapchat = { ...results.snapchat, snapchat_mode: snapchatMode };
    for (const channel of ["facebook", "instagram"] as const) {
      if (Object.keys(asRecord(results[channel])).length) results[channel] = normalizeMetaPublicationRestrictionResult(results[channel], channel);
    }

    await Promise.all(selected.map(channel => reportPublishedMusic({
      userId, publicationId, channel, result: asRecord(results[channel]),
      placement: channel === "facebook" ? facebookPublicationSettings?.placement
        : channel === "instagram" ? instagramPublicationSettings?.placement : null,
      reelCredit: reelCredits[channel],
      studioMediaId: mediaModeByChannel[channel] === "video" ? publicationVideoByChannel[channel]?.mediaId : null,
    })));

    if (internalAsyncDispatch) {
      const channel = selected[0];
      const channelResult = Object.keys(asRecord(results[channel])).length
        ? asRecord(results[channel])
        : {
            ok: false,
            error: "Le canal n'a retourné aucun résultat exploitable.",
            code: "missing_channel_result",
          };
      const channelSucceeded = channelResult.ok !== false;
      if (!channelSucceeded && Number(body._asyncTargetCount || 1) <= 1) {
        await supabaseAdmin
          .from("publication_deliveries")
          .update({
            status: "failed",
            error: String(channelResult.error || "Échec de publication."),
          })
          .eq("publication_id", publicationId)
          .eq("user_id", userId)
          .eq("channel", channel);
      }

      await updateAsyncChannelEvent({
        userId,
        eventId: asyncChannelEventId,
        patch: {
          status: channelSucceeded ? "completed" : "failed",
          result: channelResult,
          completedAt: new Date().toISOString(),
        },
      });
      await completeExecutionIdempotencyLock({
        supabase: supabaseAdmin,
        lockId: asyncChannelLockId,
        result: {
          ok: channelSucceeded,
          publication_id: publicationId,
          channel,
          result: channelResult,
          asyncDispatch: true,
        },
        metadata: { publicationId, channel, asyncDispatch: true },
      });

      if (channel === "inr_search" && channelSucceeded) {
        const provisioned = await ensureSystemManagedInrSearch(
          supabaseAdmin as any,
          userId,
        );
        const slug = String(
          provisioned.inrSearch?.publishedSlug ||
            provisioned.inrSearch?.slug ||
            "",
        );
        revalidateInrSearchPublicRoutes(slug);
        await notifyInrSearchIndexing(slug);
      }

      const finalization = await finalizeAsyncPublicationIfReady({
        userId,
        publicationId,
      });
      asyncFailureContext = null;
      const summary = buildResultsSummary(
        { [channel]: channelResult },
        [channel],
      );
      return NextResponse.json({
        ok: channelSucceeded,
        queued: false,
        asyncDispatch: true,
        publication_id: publicationId,
        channel,
        results: { [channel]: channelResult },
        summary,
        finalized: finalization.finalized === true,
      });
    }

    const persistedVideo =
      hasAnyVideoChannel && publicationVideo ? publicationVideo : null;
    const videoByChannel = publicationVideoByChannel;

    const persistedPostByChannel = Object.fromEntries(
      selected.map((channel) => {
        const rawBaseValue = (postByChannel as Record<string, unknown>)[
          channel
        ] as Record<string, unknown> | undefined;
        const baseValue = {
          ...(rawBaseValue || {}),
          ...getChannelPost(channel),
        };
        const channelPersistedVideo =
          mediaModeByChannel[channel] === "video"
            ? getPublicationVideoForChannel(channel)
            : null;
        const originalVideo =
          persistedVideo ||
          channelPersistedVideo?.sourceVideo ||
          channelPersistedVideo;

        if (mediaModeByChannel[channel] === "video" && originalVideo) {
          return [
            channel,
            {
              ...(baseValue || {}),
              images: [],
              attachments: [originalVideo],
              video: originalVideo,
              sourceVideo: originalVideo,
              mediaMode: "video",
              videoSettings: videoSettingsByChannel[channel] || null,
              videoFormat: videoSettingsByChannel[channel]?.format || null,
              videoAdaptationMode:
                videoSettingsByChannel[channel]?.adaptationMode || null,
            },
          ];
        }

        if (mediaModeByChannel[channel] === "none") {
          return [
            channel,
            {
              ...(baseValue || {}),
              images: [],
              attachments: [],
              mediaMode: "none",
              videoSettings: videoSettingsByChannel[channel] || null,
            },
          ];
        }

        const imageSet = channelImageSets[channel];
        const originalImages = getOriginalImagesForChannel(channel);
        return [
          channel,
          imageSet
            ? {
                ...(baseValue || {}),
                images: originalImages.map((attachment) => attachment.url),
                attachments: originalImages,
                publishableUrls: imageSet.publishableUrls,
                instagramPublishableUrls: imageSet.instagramPublishableUrls,
                socialFeedPublishableUrls: imageSet.socialFeedPublishableUrls,
                siteCardPublishableUrls: imageSet.siteCardPublishableUrls,
                gmbPublishableUrls: imageSet.gmbPublishableUrls,
                storagePaths: imageSet.storagePaths,
                publishableStoragePaths: imageSet.publishableStoragePaths,
                socialFeedStoragePaths: imageSet.socialFeedStoragePaths,
                mediaMode: "images",
                videoSettings: videoSettingsByChannel[channel] || null,
              }
            : {
                ...(baseValue || {}),
                mediaMode: "images",
                videoSettings: videoSettingsByChannel[channel] || null,
              },
        ];
      }),
    );

    const summary = buildResultsSummary(results, selected);

    // Sécurité compteur/stats : on ne valide l'action Booster que si au moins un canal a réellement publié.
    // Ainsi, les compteurs, missions et UI ne montent pas quand tous les canaux échouent.
    if (summary.successCount <= 0) {
      await syncMediaWorkspaceLifecycle("failed", {
        publicationId,
        failureStage: "publish_results",
        summary,
      });
      await failExecutionIdempotencyLock({
        supabase: supabaseAdmin,
        lockId: publishIdempotencyLockId,
        error: "Aucun canal publié avec succès.",
        result: { publicationId, summary },
        metadata: { stage: "publish_results" },
      });
      shouldFailPublishIdempotencyLockOnError = false;
      return NextResponse.json(
        {
          ok: false,
          error:
            "Aucun canal n'a pu publier. Les compteurs et les UI n'ont pas été mis à jour.",
          publication_id: publicationId,
          mediaType,
          mediaModeByChannel,
          videoSettingsByChannel,
          video: persistedVideo,
          videoByChannel,
          images: uploadedUrls,
          publishableUrls,
          instagramPublishableUrls,
          socialFeedPublishableUrls,
          siteCardPublishableUrls,
          gmbPublishableUrls,
          uploadErrors,
          results,
          summary,
          historyEventId: null,
          historyPersisted: false,
        },
        { status: 200 },
      );
    }

    // 5) Log publication / valorisation event uniquement après succès réel.
    // Historique iNrSend uniquement après un succès réel.
    // Une publication canal ne doit jamais être relancée parce que son journal a
    // rencontré un incident transitoire : on réessaie seulement l'écriture du log,
    // avec le même identifiant, puis le filet de réconciliation iNrAgent prend le relais.
    const historyEventId = randomUUID();
    const historyEventRow = {
      id: historyEventId,
      user_id: userId,
      module: eventModule,
      type: eventType,
      payload: {
        workflowTool: eventModule,
        workflowAction,
        ...(origin ? { origin, source: origin.source } : {}),
        mediaType,
        mediaModeByChannel,
        instagramPublicationSettings:
          canonicalInstagramPublicationSettings,
        facebookPublicationSettings: canonicalFacebookPublicationSettings,
        soundtrackId: publicationSoundtrackId,
        soundtrackByChannel: publicationSoundtrackByChannel,
        soundtrackStartMsByChannel,
        threadsPublicationSettings,
        ...(selected.includes("snapchat") ? { snapchatMode } : {}),
        ...(selected.includes("dailymotion") ? { dailymotionForKids } : {}),
        ...(socialLanguage ? { socialLanguage } : {}),
        videoSettingsByChannel,
        video: persistedVideo,
        videoByChannel,
        attachments: persistedVideo
          ? [persistedVideo]
          : originalPublicationImageAttachments,
        idea,
        channels: summary.successChannels,
        attemptedChannels: selected,
        post: firstPost,
        postByChannel: persistedPostByChannel,
        imageSettingsByChannel,
        images: uploadedUrls,
        publishableUrls,
        instagramPublishableUrls,
        socialFeedPublishableUrls,
        siteCardPublishableUrls,
        gmbPublishableUrls,
        uploadErrors,
        publication_id: publicationId,
        mediaWorkspaceId: mediaWorkspaceId || null,
        mediaWorkspaceRevision: workspaceConsumption?.workspaceRevision || null,
        mediaWorkspaceConsumptionSource:
          strictMediaCutover ? "workspace_cutover_v1" : workspaceConsumption?.source || "legacy_fallback",
        idempotencyKey: publishIdempotencyKey || null,
        idempotencyLockId: publishIdempotencyLockId || null,
        results,
        summary,
      },
    };

    let historyPersisted = false;
    let historyPersistenceError: string | null = null;
    const { error: historyInsertError } = await supabaseAdmin
      .from("app_events")
      .insert(historyEventRow);

    if (!historyInsertError) {
      historyPersisted = true;
    } else {
      const { error: historyRetryError } = await supabaseAdmin
        .from("app_events")
        .upsert(historyEventRow, { onConflict: "id" });
      historyPersisted = !historyRetryError;
      historyPersistenceError = historyRetryError?.message || historyInsertError.message;
    }

    if (!historyPersisted) {
      console.error("[booster-publish] iNrSend history persistence failed", {
        userId,
        publicationId,
        historyEventId,
        originSource: origin?.source || null,
        error: historyPersistenceError,
      });
    }

    if (summary.successChannels.includes("inr_search")) {
      const provisioned = await ensureSystemManagedInrSearch(supabaseAdmin as any, userId);
      const slug = String(provisioned.inrSearch?.publishedSlug || provisioned.inrSearch?.slug || "");
      revalidateInrSearchPublicRoutes(slug);
      await notifyInrSearchIndexing(slug);
    }

    const responsePayload = {
      ok: true,
      publication_id: publicationId,
      mediaType,
      mediaModeByChannel,
      videoSettingsByChannel,
      video: persistedVideo,
      videoByChannel,
      images: uploadedUrls,
      publishableUrls,
      instagramPublishableUrls,
      socialFeedPublishableUrls,
      gmbPublishableUrls,
      uploadErrors,
      results,
      summary,
      historyEventId,
      historyPersisted,
      idempotencyKey: publishIdempotencyKey || null,
      mediaWorkspaceId: mediaWorkspaceId || null,
      mediaWorkspaceRevision: workspaceConsumption?.workspaceRevision || null,
      mediaWorkspaceConsumptionSource:
        strictMediaCutover ? "workspace_cutover_v1" : workspaceConsumption?.source || "legacy_fallback",
    };

    await syncMediaWorkspaceLifecycle("published", {
      publicationId,
      successfulChannels: summary.successChannels,
      summary,
    });

    await completeExecutionIdempotencyLock({
      supabase: supabaseAdmin,
      lockId: publishIdempotencyLockId,
      result: responsePayload,
      metadata: { publicationId, summary },
    });
    shouldFailPublishIdempotencyLockOnError = false;

    return NextResponse.json(responsePayload);
  } catch (e: unknown) {
    if (asyncPreparationFailureContext) {
      const message = getSimpleFrenchErrorMessage(
        e,
        "La préparation des médias n'a pas pu être finalisée.",
      );
      await updateAsyncPublicationJobEvent({
        userId: asyncPreparationFailureContext.userId,
        publicationId: asyncPreparationFailureContext.publicationId,
        patch: {
          status: "queued",
          stage: "media_preparation",
          lastPreparationError: message,
          lastPreparationFailedAt: new Date().toISOString(),
        },
      }).catch(() => undefined);
      await failAsyncPublicationPreparationLease({
        lockId: asyncPreparationFailureContext.preparationLockId,
        publicationId: asyncPreparationFailureContext.publicationId,
        error: message,
      }).catch(() => undefined);
      captureApiException(req, e, {
        area: "booster",
        operation: "POST /api/booster/publish-now preparation worker",
        statusCode: 503,
      });
      return NextResponse.json(
        {
          ok: false,
          done: false,
          queued: true,
          asyncDispatch: true,
          retryable: true,
          code: "async_preparation_failed",
          error: message,
          publication_id: asyncPreparationFailureContext.publicationId,
        },
        { status: 503 },
      );
    }

    if (asyncFailureContext) {
      const message = getSimpleFrenchErrorMessage(
        e,
        "La publication n'a pas pu être finalisée sur ce canal.",
      );
      const failedResult = {
        ok: false,
        error: message,
        raw_error: e instanceof Error ? e.message : String(e || ""),
        code: "async_channel_unhandled_exception",
      };
      if (asyncFailureContext.targetCount <= 1) {
        await supabaseAdmin
          .from("publication_deliveries")
          .update({ status: "failed", error: message })
          .eq("publication_id", asyncFailureContext.publicationId)
          .eq("user_id", asyncFailureContext.userId)
          .eq("channel", asyncFailureContext.channel)
          .then(() => undefined);
      }
      await updateAsyncChannelEvent({
        userId: asyncFailureContext.userId,
        eventId: asyncFailureContext.channelEventId,
        patch: {
          status: "failed",
          result: failedResult,
          completedAt: new Date().toISOString(),
        },
      }).catch(() => undefined);
      await completeExecutionIdempotencyLock({
        supabase: supabaseAdmin,
        lockId: asyncFailureContext.channelLockId,
        result: {
          ok: false,
          publication_id: asyncFailureContext.publicationId,
          channel: asyncFailureContext.channel,
          result: failedResult,
          asyncDispatch: true,
        },
        metadata: {
          publicationId: asyncFailureContext.publicationId,
          channel: asyncFailureContext.channel,
          targetKey: asyncFailureContext.targetKey,
          asyncDispatch: true,
        },
      });
      await finalizeAsyncPublicationIfReady({
        userId: asyncFailureContext.userId,
        publicationId: asyncFailureContext.publicationId,
      }).catch(() => undefined);
      return NextResponse.json({
        ok: false,
        queued: false,
        asyncDispatch: true,
        publication_id: asyncFailureContext.publicationId,
        channel: asyncFailureContext.channel,
        results: { [asyncFailureContext.channel]: failedResult },
      });
    }

    if (lifecycleWorkspaceId && lifecycleUserId) {
      await syncPublicationWorkspaceContext({
        accountId: lifecycleUserId,
        workspaceId: lifecycleWorkspaceId,
        operation: "publish",
        status: "failed",
        metadata: {
          failureStage: "unhandled_exception",
          failureMessage: e instanceof Error ? e.message : String(e || "Erreur inconnue"),
        },
      }).catch(() => undefined);
    }
    if (
      shouldFailPublishIdempotencyLockOnError &&
      publishIdempotencyLockId
    ) {
      const failureMessage = getSimpleFrenchErrorMessage(
        e,
        "L'action n'a pas pu être finalisée.",
      );
      await failExecutionIdempotencyLock({
        supabase: supabaseAdmin,
        lockId: publishIdempotencyLockId,
        error: failureMessage,
        result: {
          ok: false,
          code: "publish_now_failed",
        },
        metadata: { stage: "unhandled_exception" },
      }).catch(() => undefined);
      shouldFailPublishIdempotencyLockOnError = false;
    }
    captureApiException(req, e, {
      area: "booster",
      operation: "POST /api/booster/publish-now",
      statusCode: 500,
    });
    return jsonUserFacingError(e, {
      status: 500,
      fallback: "L'action n'a pas pu être finalisée.",
      code: "publish_now_failed",
    });
  }
}

export const POST = withApi(publishNowHandler, { route: "/api/booster/publish-now" });
