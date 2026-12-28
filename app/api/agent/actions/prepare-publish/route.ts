import { requiresPremiumSocialAccess } from "@/lib/premiumSocialTypes";
import { normalizeThreadsPublicationPreferences } from "@/lib/threadsPublicationPreferences";
import { MEDIA_FIRST_PUBLICATION_IDEA, type AiMediaSubjectSource } from "@/lib/aiMediaSubject";
import { isMetaChannelPilotEnabledForAccount, isMetaChannelPilotEnabledForActorAndAccount, metaChannelPilotDeniedResponse } from "@/lib/metaChannelRolloutServer";
import { NextResponse } from "next/server";
import { resolveInrAgentActionRequest } from "@/lib/inrAgentRequest";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { enforceRateLimit } from "@/lib/rateLimit";
import { commitAiCredits, computeBoosterAiCredits, reserveAiCredits, reserveInrAgentEditorialCredits, rollbackAiCredits, isAdminUserForAi, type AiCreditReservation } from "@/lib/aiUsageQuota";
import { type BoosterChannels } from "@/lib/boosterPrompt";
import { getBoosterGenerationContext } from "@/lib/boosterGenerationContext";
import { INR_AGENT_VIDEO_AI_PREPARATION_VERSION } from "@/lib/inrAgentVideoPreparation";
import { isValidJobForSector } from "@/lib/activityCatalog";
import { normalizeInrAgentPublicationMediaTypes, type InrAgentTheme, type InrAgentValidationMode } from "@/lib/inrAgentSettings";
import { rowToInrAgentAction } from "@/lib/inrAgentActions";
import { videoAiContextReferenceAliases } from "@/lib/videoAiContextReference";
import { generateInrAgentMedia } from "@/lib/inrAgentMediaGeneration";
import { classifyAiMediaGenerationError, getAiMediaGenerationPublicError } from "@/lib/aiMediaGenerationPublicErrors";
import { getAiMediaQuotaSnapshot } from "@/lib/aiMediaGenerationQuota";
import { getDashboardEditionForAccountId } from "@/lib/dashboardEditionServer";
import { inrAgentManualCreditAvailability, inrAgentManualMediaUnitBudget, inrAgentManualPublishCreditBudget } from "@/lib/inrAgentManualCreditPolicy";
import { buildInrAgentMediaFormatPlan, bindInrAgentMediaFormatVariants, type InrAgentMediaFormatPlan } from "@/lib/inrAgentMediaFormats";
import { loadInrAgentStudioMediaPreferences } from "@/lib/inrAgentMediaPreferencesServer";
import { blocksInrAgentReferenceFallback } from "@/lib/inrAgentMediaReferences";
import { normalizeAiMediaGeneratorPreferences } from "@/lib/aiMediaGenerationPreferences";
import { applySafePreferredCta } from "@/lib/boosterCtaPreferences";
import { fitConfiguredGeneratedThreadsPost } from "@/lib/threadsGeneratedCaption";
import { loadBoosterCtaDefaults } from "@/lib/boosterCtaDefaultsServer";
import { releaseInrAgentPublicationIdea } from "@/lib/inrAgentPublicationIdeaLifecycle";
import { inrAgentPublicationImageCount, isInrAgentExistingMediaChoice, isInrAgentLibraryChoice, isInrAgentVideoChoice } from "@/lib/inrAgentPublicationMediaMix";
import type { InrAgentVideoChannelExclusion } from "@/lib/inrAgentLibraryVideo";
import { loadInstantMediaMixState } from "@/lib/inrAgentInstantMediaState";
import { readInrAgentFrozenMediaSettings } from "@/lib/inrAgentFrozenMediaSettings";
import { createHash, randomUUID } from "node:crypto";
import { inrAgentChannelToBoosterPublishChannel } from "@/lib/inrAgentPublishChannels";
import { type EditorialPreparationTarget, type ImageBankAsset, type InrAgentPublicationPreparationContext } from "@/lib/inrAgentPublicationPreparationTypes";
import { boosterToAgentChannel, themeLabels, channelMediaReadiness, asRecord, getExecutionPolicy, getInitialStatus, requiresManualValidation, hasUsefulContent, buildPreviewText, buildSummary, channelMediaAdaptation } from "@/lib/inrAgentPublicationPreparationPolicy";
import { loadEditorialPreparationTarget, selectConnectedChannels, loadPublishAutomationSettings, loadInrAgentTone, loadEarlierEditorialAngles, resolveMediaGenerationActorAuthUserId } from "@/lib/inrAgentPublicationPreparationRepository";
import { generatedPickerItemToAgentMedia, IMAGE_BANK_DIVERSIFICATION_RATE, isRecentlyUsedMediaRow, getRecentMediaTrace, selectInrAgentPublicationMedia, selectInrAgentReplacementImage } from "@/lib/inrAgentPublicationMediaSelection";
import { prepareInrAgentExistingPublicationImages, prepareInrAgentSelectedMediaAnalysis } from "@/lib/inrAgentPublicationMediaAnalysis";
import { InrAgentMediaUnderstandingError, isPermanentlyUnreadableInrAgentMedia } from "@/lib/inrAgentMediaUnderstandingError";
import { generateBoosterPosts, prepareInrAgentEditorialIdea } from "@/lib/inrAgentPublicationEditorialService";
import { canUseInrAgentPublicationSettings, resolveInrAgentEditorialQuotaPublicationsPerDay, type InrAgentEditorialQuotaClient, type InrAgentPublicationOptionClient } from "@/lib/inrAgentPublicationOptionAccessServer";
import { INR_AGENT_ADMIN_PUBLISH_MODE, inrAgentPublishUsesRestrictedOptions, readInrAgentAdminPublishOptIn, type InrAgentAdminAutomaticPublish } from "@/lib/inrAgentAdminPublishPolicy";
import { isInrAgentAdminAutomaticPublicationAuthorized, parkInrAgentAdminAutomaticPublications } from "@/lib/inrAgentAdminPublishServer";
import { INR_AGENT_EDITORIAL_SLOT_CHANGED, INR_AGENT_WRITER_TIMEOUT, INR_AGENT_WRITER_TIMEOUT_MESSAGE, inrAgentEditorialMediaRefusal, isInrAgentPublicationWriterTimeout } from "@/lib/inrAgentEditorialRetryPolicy";

export const maxDuration = 800;
export const runtime = "nodejs";

export async function POST(request: Request) {
  const routeStartedAt = Date.now();
  let mediaSelectionMs = 0;
  let imagePreparationMs = 0;
  let videoPreparationMs = 0;
  let aiGenerationMs = 0;
  let persistenceMs = 0;
  let generationContextMs = 0;
  let professionalContextSource:
    | "hit"
    | "database"
    | "disabled"
    | "not_loaded" = "not_loaded";
  let publicationsContextSource:
    | "hit"
    | "database"
    | "disabled"
    | "not_loaded" = "not_loaded";
  const context = await resolveInrAgentActionRequest(request);
  if (context.errorResponse) return context.errorResponse;

  const { supabase, userId, authUserId, isCron, body } = context;
  let editorialTarget: EditorialPreparationTarget | null = null;
  try {
    editorialTarget = await loadEditorialPreparationTarget({
      userId,
      isCron,
      body,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          "Le créneau éditorial à préparer est invalide ou n’est plus disponible.",
        code:
          error instanceof Error ? error.message : "editorial_target_invalid",
      },
      { status: 409 }
    );
  }
  const actorUserId = await resolveMediaGenerationActorAuthUserId({
    accountId: userId,
    requestAuthUserId: authUserId,
    isCron,
  });
  const preparationContext: InrAgentPublicationPreparationContext = Object.freeze({ accountId: userId, actorAuthUserId: actorUserId, isCron });
  const quotaAccountId = userId;
  const isAdmin = await isAdminUserForAi(supabase, actorUserId);

  if (!isAdmin) {
    const rl = await enforceRateLimit({
      name: "inr_agent_prepare_publish",
      identifier: actorUserId,
      limit: 4,
      window: "1 m",
    });
    if (rl) return rl;
  }

  const [currentAutomation, storedAgentTone] = await Promise.all([
    loadPublishAutomationSettings(userId),
    loadInrAgentTone(userId),
  ]);
  if (!await canUseInrAgentPublicationSettings(supabaseAdmin as unknown as InrAgentPublicationOptionClient, { accountId: userId, actorAuthUserId: authUserId, isCron }, currentAutomation)) {
    if (isCron) await parkInrAgentAdminAutomaticPublications({ supabase: supabaseAdmin, accountId: userId });
    return NextResponse.json({ error: "L’offre du compte ne permet plus ces réglages de publication.", code: "INR_AGENT_ADMIN_OPTIONS_FORBIDDEN" }, { status: 403 });
  }
  const frozen = currentAutomation.publicationMediaMix && editorialTarget && !editorialTarget.plan.mediaChoice
    ? readInrAgentFrozenMediaSettings(asRecord(editorialTarget.metadata.editorialMediaGeneration).signature, editorialTarget.plan.criteriaSignature)
    : null;
  const automation = frozen ? { ...currentAutomation, preferredMediaSource: frozen.preferredMediaSource, studioMediaPreferencePercent: frozen.studioMediaPreferencePercent }
    : currentAutomation;
  const adminOptIn = readInrAgentAdminPublishOptIn(automation.metadata.adminPublishOptIn);
  if (automation.validationMode === INR_AGENT_ADMIN_PUBLISH_MODE && !adminOptIn) {
    return NextResponse.json({ error: "Confirmez à nouveau le mode de publication automatique dans les réglages.", code: "INR_AGENT_ADMIN_OPT_IN_REQUIRED" }, { status: 409 });
  }
  let adminAutomaticPublish: InrAgentAdminAutomaticPublish | null = isCron && editorialTarget && editorialTarget.metadata.adminAutomaticPublishManualReview !== true && adminOptIn && automation.validationMode === INR_AGENT_ADMIN_PUBLISH_MODE
    ? { version: 1, optInId: adminOptIn.id, accountId: userId, preparedAt: new Date().toISOString() } : null;
  if (isCron && inrAgentPublishUsesRestrictedOptions(automation)) {
    const global = await supabaseAdmin.from("inr_agent_settings").select("global_enabled").eq("user_id", userId).maybeSingle();
    if (global.error || global.data?.global_enabled !== true || (adminAutomaticPublish
      && !await isInrAgentAdminAutomaticPublicationAuthorized({ supabase: supabaseAdmin, accountId: userId, isCron: true, marker: adminAutomaticPublish }))) {
      await parkInrAgentAdminAutomaticPublications({ supabase: supabaseAdmin, accountId: userId });
      return NextResponse.json({ error: "La préparation automatique n’est plus autorisée.", code: "INR_AGENT_ADMIN_AUTOMATIC_PUBLISH_FORBIDDEN" }, { status: 409 });
    }
  }
  let effectiveValidationMode: InrAgentValidationMode = adminAutomaticPublish ? INR_AGENT_ADMIN_PUBLISH_MODE : "notify_before_validation";
  if (!automation.enabled) {
    return NextResponse.json(
      { error: "L’automatisation Publier est désactivée." },
      { status: 400 }
    );
  }

  const generationContextStartedAt = Date.now();
  const generationContextPromise = getBoosterGenerationContext({
    supabase,
    userId,
  }).then((generationContext) => {
    generationContextMs = Date.now() - generationContextStartedAt;
    professionalContextSource = generationContext.cacheSource.professional;
    publicationsContextSource = generationContext.cacheSource.publications;
    return generationContext;
  });
  const earlierEditorialAnglesPromise = editorialTarget
    ? loadEarlierEditorialAngles({
        userId,
        actionId: editorialTarget.id,
        scheduledFor: editorialTarget.plan.scheduledFor,
      })
    : Promise.resolve([] as string[]);
  const studioMediaPreferencesPromise =
    (automation.publicationMediaMix || editorialTarget?.plan.mediaChoice || automation.preferredMediaSource === "ai_generation") &&
    automation.studioMediaPreferencePercent > 0
      ? loadInrAgentStudioMediaPreferences({
          supabase: supabaseAdmin,
          accountId: userId,
        })
      : Promise.resolve(null);
  const instantMediaMixPromise = editorialTarget
    ? Promise.resolve(null)
    : loadInstantMediaMixState(supabaseAdmin, userId, automation.publicationMediaTypes, automation.publicationMediaMix);

  const [
    availableChannels,
    generationContext,
    earlierEditorialAngles,
    ctaDefaults,
    studioMediaPreferences,
    instantMediaMix,
    threadsConfig,
  ] = await Promise.all([
    selectConnectedChannels({
      supabase,
      userId,
      automation,
    }),
    generationContextPromise,
    earlierEditorialAnglesPromise,
    loadBoosterCtaDefaults({ supabase, userId }),
    studioMediaPreferencesPromise,
    instantMediaMixPromise,
    supabaseAdmin.from("pro_tools_configs").select("settings").eq("user_id", userId).maybeSingle(),
  ]);
  if (availableChannels.some(requiresPremiumSocialAccess) &&
      !await (await import("@/lib/premiumSocialAccess")).hasPremiumSocialAccess(userId, availableChannels, isCron ? undefined : authUserId)) {
    return NextResponse.json({ error: "Snapchat et Dailymotion nécessitent un abonnement Premium actif.", code: "premium_required" }, { status: 403 });
  }
  if (availableChannels.includes("threads") && threadsConfig.error) return NextResponse.json({ error: "Impossible de vérifier le format Threads." }, { status: 503 });
  if (availableChannels.includes("threads") && !(await (isCron ? isMetaChannelPilotEnabledForAccount(supabaseAdmin, userId) : isMetaChannelPilotEnabledForActorAndAccount(supabaseAdmin, userId)))) return metaChannelPilotDeniedResponse();
  const threadsPreferences = normalizeThreadsPublicationPreferences(asRecord(asRecord(threadsConfig.data?.settings).threads).publicationPreferences);
  const threadsPublicationSettings = availableChannels.includes("threads") ? { mode: threadsPreferences.defaultMode } : null;
  const ghostOnlyPublication = availableChannels.length === 1 && availableChannels[0] === "threads" && threadsPublicationSettings?.mode === "ghost";
  const plannedMediaKind = editorialTarget?.plan.mediaKind;
  const requestedMediaChoice = editorialTarget ? editorialTarget.plan.mediaChoice : instantMediaMix?.mediaChoice;
  let library: import("@/lib/inrAgentExistingMediaResolution").ExistingMediaResolution | undefined;
  const requestedLibrary = isInrAgentLibraryChoice(requestedMediaChoice);
  const requestedExisting = isInrAgentExistingMediaChoice(requestedMediaChoice);
  const librarySignature = requestedExisting
    ? createHash("sha256").update(JSON.stringify([editorialTarget?.plan.criteriaSignature, requestedMediaChoice, 1])).digest("hex")
    : null;
  if (requestedExisting && availableChannels.length && !ghostOnlyPublication) {
    const saved = asRecord(editorialTarget?.metadata.editorialMediaGeneration);
    const { resolveInrAgentExistingMedia } = await import("@/lib/inrAgentExistingMediaResolution");
    try {
      library = await resolveInrAgentExistingMedia({
        context: preparationContext, business: generationContext.business, automation,
        theme: editorialTarget?.plan.theme || automation.allowedThemes[0] || "conseils",
        choice: requestedMediaChoice,
        channels: availableChannels.filter(channel => channel !== "threads" || threadsPublicationSettings?.mode !== "ghost"),
        snapshot: saved.signature === librarySignature && typeof saved.idea === "string" ? saved : undefined,
      });
    } catch (error) {
      if (!(error instanceof InrAgentMediaUnderstandingError)) throw error;
      return NextResponse.json({ code: error.code, retryable: true,
        error: "La source de médias est momentanément indisponible. Réessayez dans quelques instants." }, { status: 503 });
    }
  }
  const mediaChoice = library?.choice ?? requestedMediaChoice;
  const fromLibrary = isInrAgentLibraryChoice(mediaChoice);
  const existingOnly = isInrAgentExistingMediaChoice(mediaChoice);
  const videoChannelExclusions: InrAgentVideoChannelExclusion[] = [...(library?.exclusions || [])];
  const publicationMediaTypes = normalizeInrAgentPublicationMediaTypes(automation.publicationMediaTypes);
  const automaticMediaKind = frozen?.kind ?? (mediaChoice ? (isInrAgentVideoChoice(mediaChoice) ? "video" : "image") :
    plannedMediaKind === "video"
      ? (publicationMediaTypes.video ? "video" : "image")
      : plannedMediaKind === "image" ? "image"
      : instantMediaMix?.mediaKind || "image");
  const requestedImageCount = !ghostOnlyPublication && automaticMediaKind === "image"
    ? frozen?.count ?? (mediaChoice ? inrAgentPublicationImageCount(mediaChoice)
      : publicationMediaTypes.carousel && (editorialTarget?.plan.imageCount === 3 || instantMediaMix?.imageCount === 3) ? 3 : 1)
    : 0;
  const videoDurationSeconds = automaticMediaKind === "video" && !fromLibrary
    ? (mediaChoice === "video8s" ? 8 : editorialTarget ? editorialTarget.plan.videoDurationSeconds : 8)
    : undefined;
  // Les canaux actifs sauvegardés au moment de la préparation sont la source
  // de vérité. Le plan éditorial fige la date, le thème et le type de média,
  // mais ne doit jamais réappliquer une ancienne liste de canaux.
  const youtubeDisabledForImage = Boolean(
    automaticMediaKind === "image" &&
      availableChannels.includes("youtube_shorts")
  );
  let autoDisabledChannels: BoosterChannels[] = youtubeDisabledForImage
    ? ["youtube_shorts"]
    : [];
  if (automaticMediaKind === "image" && availableChannels.includes("dailymotion")) autoDisabledChannels.push("dailymotion");
  const excludeGhost = requestedLibrary && threadsPublicationSettings?.mode === "ghost";
  const ghostReason = "Threads est exclu car le mode fantôme accepte uniquement du texte.";
  if (excludeGhost) {
    autoDisabledChannels.push("threads");
    if (mediaChoice === "libraryVideo") videoChannelExclusions.push({ channel: "threads", code: "threads_ghost_text_only", message: ghostReason });
    if (ghostOnlyPublication) return NextResponse.json({
      error: ghostReason, code: "inr_agent_library_no_compatible_channel", autoDisabledChannels, videoChannelExclusions, retryable: false,
    }, { status: 422 });
  }
  autoDisabledChannels.push(...(library?.exclusions || []).map(item => item.channel));
  let channels = availableChannels.filter(channel => !autoDisabledChannels.includes(channel));
  if (!channels.length) {
    return NextResponse.json(
      {
        error: autoDisabledChannels.length
          ? "Les canaux sélectionnés nécessitent une vidéo. Ajoutez un canal compatible avec les images."
          : "Aucun canal Booster / Publier connecté et autorisé pour iNr’Agent.",
        ...(autoDisabledChannels.length
          ? {
              code: "INR_AGENT_IMAGE_NO_COMPATIBLE_CHANNEL",
              autoDisabledChannels,
            }
          : {}),
      },
      { status: 400 }
    );
  }

  // A manual flash needs the complete media budget before any paid text or
  // image/video generation. Automatic claimed calendar slots may borrow.
  if (!isCron && !existingOnly) {
    const edition = await getDashboardEditionForAccountId(userId);
    const wallet = await getAiMediaQuotaSnapshot({accountId:userId,actorAuthUserId:actorUserId,edition});
    const required = inrAgentManualPublishCreditBudget({kind:automaticMediaKind,imageCount:requestedImageCount,channels});
    const availability = inrAgentManualCreditAvailability({ready:wallet.creditsReady,unlimited:isAdmin,remaining:wallet.credits.remaining,required});
    if (!availability.allowed) return NextResponse.json({
      code: "INR_AGENT_MANUAL_CREDITS_INSUFFICIENT",
      error: "Cette génération ponctuelle nécessite des crédits IA disponibles. Le planning automatique d’iNr’Agent continue normalement.",
      manualPublishCredits: availability,
    },{status:wallet.creditsReady ? 429 : 503});
  }

  const { profile, business, recentPublications } = generationContext;
  const editorialIdea = await prepareInrAgentEditorialIdea({ context: preparationContext, editorialTarget, automation, mediaChoice, storedAgentTone, business, profile, recentPublications, earlierEditorialAngles });
  if (!editorialIdea.ok) {
    return NextResponse.json(
      { error: "Cette idée n’est plus disponible pour ce créneau. Le planning va la remplacer.", code: editorialIdea.code },
      { status: 409 },
    );
  }
  const { agentTone, businessProfession, agentTheme, boosterTheme, instantActionId, runtimeFocus, idea } = editorialIdea;
  let { reservedInstantIdea } = editorialIdea;
  let quotaReservation: AiCreditReservation | null = null;
  const actionCredits = computeBoosterAiCredits({
    mediaType: automaticMediaKind === "video" ? "video" : "images",
    imagesForAI: !ghostOnlyPublication && automaticMediaKind === "image" ? [{}] : [],
    videoForAI: !ghostOnlyPublication && automaticMediaKind === "video" ? {} : undefined,
  });
  if (!isAdmin) {
    const quota = editorialTarget
      ? await reserveInrAgentEditorialCredits({
          supabase, userId: quotaAccountId, credits: actionCredits,
          horizonDays: automation.planningHorizonDays, idempotencyKey: editorialTarget.id,
          resolveAuthorizedPublicationsPerDay: () => resolveInrAgentEditorialQuotaPublicationsPerDay(
            supabaseAdmin as unknown as InrAgentEditorialQuotaClient, { accountId: quotaAccountId, actorAuthUserId: authUserId, isCron },
          ),
        })
      : await reserveAiCredits({ supabase, userId: quotaAccountId, action: "booster", credits: actionCredits });
    if (quota.errorResponse) {
      if (reservedInstantIdea && instantActionId) {
        await releaseInrAgentPublicationIdea({ supabase: supabaseAdmin, userId, actionId: instantActionId });
      }
      return quota.errorResponse;
    }
    quotaReservation = quota.reservation;
  }
  try {
  const mediaSelectionStartedAt = Date.now();
  const generatedKind = automaticMediaKind;
  const desiredMediaCount = ghostOnlyPublication ? 0 : requestedImageCount || 1;
  const mediaSnapshotSignature = librarySignature ?? createHash("sha256").update(JSON.stringify(mediaChoice
    ? [editorialTarget?.plan.criteriaSignature, mediaChoice, desiredMediaCount] : [
    editorialTarget?.plan.criteriaSignature, automaticMediaKind, desiredMediaCount,
    automation.preferredMediaSource, automation.studioMediaPreferencePercent,
  ])).digest("hex");
  const savedMediaSnapshot = asRecord(editorialTarget?.metadata.editorialMediaGeneration);
  const reuseMediaSnapshot = savedMediaSnapshot.signature === mediaSnapshotSignature && typeof savedMediaSnapshot.idea === "string" &&
    (!library || savedMediaSnapshot.mediaChoice === mediaChoice);
  const { recentMediaUsage, diversifiedMediaSelection, fallbackAssets } = library?.selection ?? await selectInrAgentPublicationMedia({
    context: preparationContext, business, automation, agentTheme, ghostOnlyPublication, automaticMediaKind, requestedImageCount, videoDurationSeconds, mediaChoice,
    reuseLibraryAsset: fromLibrary && reuseMediaSnapshot && Array.isArray(savedMediaSnapshot.existingAssets)
      ? savedMediaSnapshot.existingAssets[0] : undefined,
    reuseSelection: mediaChoice === "imageBank" && reuseMediaSnapshot && Array.isArray(savedMediaSnapshot.existingAssets) && savedMediaSnapshot.existingAssets.length > 0,
  });
  let existingMediaAssets = existingOnly ? fallbackAssets : automation.preferredMediaSource === "ai_generation" ? [] : fallbackAssets;
  const generationIdea = reuseMediaSnapshot ? String(savedMediaSnapshot.idea) : idea;
  const generationTheme = reuseMediaSnapshot && typeof savedMediaSnapshot.theme === "string"
    ? savedMediaSnapshot.theme as InrAgentTheme : agentTheme;
  const generationStudioPreferences = reuseMediaSnapshot
    ? (savedMediaSnapshot.studioPreferences ? normalizeAiMediaGeneratorPreferences(savedMediaSnapshot.studioPreferences) : null)
    : studioMediaPreferences;
  if (!library && !fromLibrary && !ghostOnlyPublication && reuseMediaSnapshot && Array.isArray(savedMediaSnapshot.existingAssets)) {
    existingMediaAssets = savedMediaSnapshot.existingAssets as ImageBankAsset[];
  }
  if (fromLibrary) {
    const asset = existingMediaAssets[0];
    if (existingMediaAssets.length !== 1 || asset.librarySource !== "pro_media_library" ||
        asset.source !== "pro_media_library" || asset.mediaType !== automaticMediaKind) {
      return NextResponse.json({
        error: mediaChoice === "libraryVideo"
          ? "Aucune vidéo importée disponible. Ajoutez ou réactivez une vidéo de 75 Mo maximum dans la médiathèque."
          : "Aucune image importée disponible. Ajoutez ou réactivez une image dans la médiathèque.",
        code: "inr_agent_library_unavailable", retryable: false,
      }, { status: 422 });
    }
  }
  // A retry of a historical snapshot keeps its historical requests. New
  // preparations freeze the format plan before the first billable call.
  let generationFormatPlan: InrAgentMediaFormatPlan | null = fromLibrary ? null : reuseMediaSnapshot
    ? asRecord(savedMediaSnapshot.formatPlan).version === 1
      ? savedMediaSnapshot.formatPlan as InrAgentMediaFormatPlan : null
    : desiredMediaCount > existingMediaAssets.length
      ? buildInrAgentMediaFormatPlan({ kind: generatedKind, channels: channels.filter((channel) => channel !== "threads" || threadsPublicationSettings?.mode !== "ghost") })
      : null;
  const saveMediaSnapshot = async (target: EditorialPreparationTarget, snapshot: Record<string, unknown>) => {
    target.metadata = { ...target.metadata, editorialMediaGeneration: snapshot };
    const saved = await supabaseAdmin.from("inr_agent_actions")
      .update({ metadata: target.metadata })
      .eq("id", target.id).eq("user_id", userId).eq("status", "executing")
      .select("id").maybeSingle();
    if (saved.error || !saved.data) throw new Error("editorial_media_snapshot_unavailable");
  };
  const mediaSnapshot: Record<string, unknown> = !fromLibrary && reuseMediaSnapshot ? { ...savedMediaSnapshot, existingAssets: existingMediaAssets } : {
    signature: mediaSnapshotSignature, idea, theme: agentTheme, visualFocus: runtimeFocus,
    ...(library?.fallback ? { libraryFallback: library.fallback, requestedMediaChoice } : {}),
    studioPreferences: studioMediaPreferences,
    existingAssets: existingMediaAssets,
    formatPlan: generationFormatPlan,
    enginePolicyVersion: 2,
    ...(mediaChoice ? { mediaChoice, studioMediaPreferencePercent: automation.studioMediaPreferencePercent } : {}),
  };
  if (editorialTarget && (!reuseMediaSnapshot || fromLibrary || library?.selection)) {
    await saveMediaSnapshot(editorialTarget, mediaSnapshot);
  }
  let preparedExistingImages: Awaited<ReturnType<typeof prepareInrAgentExistingPublicationImages>> | undefined = library?.preparedImages;
  // Read library selections before starting a potentially billable part.
  const mustReadExistingImages = automaticMediaKind === "image" && existingMediaAssets.length > 0 &&
    existingMediaAssets.every((asset) =>
      asset && asset.source !== "ai_media_generation" &&
      (asset.librarySource === "pro_media_library" || asset.librarySource === "inrcy_image_bank") &&
      (asset.mediaType || asset.kind || "image") === "image");
  if (mustReadExistingImages && !preparedExistingImages) {
    // Replace only an all-library selection with no paid generation to replay.
    const canReplaceExistingImages = existingMediaAssets.length === desiredMediaCount &&
      (existingOnly || automation.useImageBank && automation.preferredMediaSource !== "ai_generation") &&
      (!reuseMediaSnapshot || savedMediaSnapshot.formatPlan === null);
    const imageStartedAt = Date.now();
    preparedExistingImages = await prepareInrAgentExistingPublicationImages(
      existingMediaAssets,
      (excluded) => canReplaceExistingImages ? selectInrAgentReplacementImage({
        context: preparationContext,
        business,
        agentTheme,
        preferredSource: automation.preferredMediaSource,
        bankOnly: mediaChoice === "imageBank",
        libraryOnly: fromLibrary,
        recentMediaUsage,
        excluded,
      }) : Promise.resolve(null),
    );
    existingMediaAssets = preparedExistingImages.assets;
    imagePreparationMs = Date.now() - imageStartedAt;
    if (editorialTarget && preparedExistingImages.replaced) {
      await saveMediaSnapshot(editorialTarget, { ...mediaSnapshot, existingAssets: existingMediaAssets });
    }
  }
  const formatGroups = generationFormatPlan?.formats || [undefined];
  const requestedGenerationCount = formatGroups.reduce((count, format) => count + Math.max(0,
    desiredMediaCount - (!generationFormatPlan || format === generationFormatPlan.defaultFormat ? existingMediaAssets.length : 0)), 0);
  const shouldGenerateMedia = requestedGenerationCount > 0;
  if (fromLibrary && shouldGenerateMedia) return NextResponse.json({
    error: "Le média importé n’est plus disponible.", code: "inr_agent_library_unavailable", retryable: false,
  }, { status: 422 });
  const generatedMediaResults: Array<
    Awaited<ReturnType<typeof generateInrAgentMedia>>
  > = [];
  const mediaRequestScope = editorialTarget
    ? `${editorialTarget.id}:${mediaSnapshotSignature.slice(0, 16)}`
    : randomUUID();
  const generatedAssetsByFormat: Record<string, ImageBankAsset[]> = {};
  const originalGenerationFormatPlan = generationFormatPlan;
  const fallbackImagePlan = generatedKind === "video" ? buildInrAgentMediaFormatPlan({
    kind: "image", channels: channels.filter((channel) => channel !== "youtube_shorts" && channel !== "dailymotion" &&
      (channel !== "threads" || threadsPublicationSettings?.mode !== "ghost")),
  }) : null;
  const recoveryCap = editorialTarget?.metadata.editorialRecoveryMediaCreditLimit;
  const partLimit = typeof recoveryCap === "number" && Number.isSafeInteger(recoveryCap) && recoveryCap >= 0
    ? Math.floor(recoveryCap / Math.max(1, requestedGenerationCount)) : undefined;
  const imagePartLimit = partLimit === undefined ? undefined : Math.floor(partLimit / Math.max(1, fallbackImagePlan?.formats.length || 1));
  const generatePart = (kind: "image" | "video", outputFormat: InrAgentMediaFormatPlan["defaultFormat"] | undefined, index: number, imageFallback = false) => {
    const requestFormat = imageFallback ? originalGenerationFormatPlan?.defaultFormat : outputFormat;
    const baseRequestId = `${mediaRequestScope}${requestFormat ? `:format:${requestFormat}` : ""}:part:${index}`;
    const maximumCredits = mediaChoice && !isCron && !isAdmin && outputFormat ? inrAgentManualMediaUnitBudget(kind, outputFormat)
      : imageFallback ? imagePartLimit : partLimit;
    return generateInrAgentMedia({
      visualContext: { focus: mediaSnapshot.visualFocus, index, count: requestedImageCount },
      supabase: supabaseAdmin, accountId: userId, actorAuthUserId: actorUserId,
      idea: requestedImageCount > 1
        ? `${generationIdea}\n\nCARROUSEL COHÉRENT DE ${requestedImageCount} IMAGES — visuel ${index + 1}/${requestedImageCount}. Même sujet et identité visuelle, cadrage et détail complémentaires aux autres visuels. Aucun fait, résultat client ou chantier inventé.`
        : generationIdea,
      theme: generationTheme, kind, adminUnlimited: isAdmin,
      studioMediaPreferencePercent: mediaChoice && typeof mediaSnapshot.studioMediaPreferencePercent === "number"
        ? mediaSnapshot.studioMediaPreferencePercent : automation.studioMediaPreferencePercent,
      studioPreferences: generationStudioPreferences,
      variantSeed: `${mediaRequestScope}:${index}`,
      generationRequestId: imageFallback
        ? `${baseRequestId}:image-fallback${outputFormat && outputFormat !== requestFormat ? `:format:${outputFormat}` : ""}` : baseRequestId,
      videoDurationSeconds: kind === "video" ? videoDurationSeconds : undefined,
      outputFormat, automaticEditorialActionId: isCron ? editorialTarget?.id : undefined,
      maximumCredits, fallbackImageCreditLimit: imagePartLimit,
      enginePolicyVersion: mediaSnapshot.enginePolicyVersion === 2 ? 2 : undefined,
      legacyFrozenRequest: reuseMediaSnapshot && mediaSnapshot.enginePolicyVersion !== 2,
      engineSeed: mediaRequestScope,
      allowImageFallback: !mediaChoice && channels.some((channel) => channel !== "youtube_shorts" && channel !== "dailymotion"),
      imageFallbackFormat: fallbackImagePlan?.defaultFormat,
    });
  };
  // At most the feed and fullscreen groups run together. Each group keeps its
  // own stable, sequential carousel parts and atomic credit reservations.
  const formatAttempts = await Promise.allSettled(formatGroups.map(async (outputFormat) => {
    const formatExisting = !generationFormatPlan || outputFormat === generationFormatPlan.defaultFormat ? existingMediaAssets : [];
    const formatAssets = [...formatExisting];
    let actualFormat = outputFormat || "legacy";
    for (let index = formatExisting.length; index < desiredMediaCount; index += 1) {
      const result = await generatePart(generatedKind, outputFormat, index);
      generatedMediaResults.push(result);
      if (result.kind === "image" && result.fallback?.outputFormat) actualFormat = result.fallback.outputFormat;
      if (result.item) formatAssets.push(generatedPickerItemToAgentMedia({ item: result.item, business }));
      if (result.outcome === "content_rejected" || mediaChoice && !result.item) break;
    }
    generatedAssetsByFormat[actualFormat] = formatAssets;
  }));
  const rejectedFormat = formatAttempts.find((attempt) => attempt.status === "rejected");
  if (rejectedFormat?.status === "rejected") throw rejectedFormat.reason;
  const imageFallbackUsed = generatedKind === "video" && generatedMediaResults.some((result) =>
    result.item && result.kind === "image" && result.fallback?.fromKind === "video");
  if (imageFallbackUsed && fallbackImagePlan) {
    generationFormatPlan = fallbackImagePlan;
    // Feed and fullscreen images keep their own native canvases. A Story
    // cannot silently stand in for an Instagram feed image (4:5 required).
    for (const format of fallbackImagePlan.formats) {
      const assets = generatedAssetsByFormat[format] || [];
      for (let index = assets.length; index < desiredMediaCount; index++) {
        const result = await generatePart("image", format, index, true);
        generatedMediaResults.push(result);
        if (!result.item) break;
        assets.push(generatedPickerItemToAgentMedia({ item: result.item, business }));
      }
      generatedAssetsByFormat[format] = assets;
      if (generatedMediaResults.some((result) => result.outcome !== "generated")) break;
    }
  }
  const generatedMediaResult =
    generatedMediaResults.find((result) => Boolean(result.item)) ||
    generatedMediaResults[0] ||
    null;
  if (generatedMediaResults.some((result) => result.outcome === "content_rejected")) {
    // A library file or another completed format must not hide a moderation refusal.
    const refusal = getAiMediaGenerationPublicError("AI_MEDIA_CONTENT_POLICY_REJECTED");
    return NextResponse.json({ error: refusal.message, code: refusal.code }, { status: refusal.status });
  }
  if (generatedMediaResults.some(result => result.errorCode === "inr_agent_ai_media_credit_reconciliation_required")) return NextResponse.json({
    error: "Le média déjà créé est conservé. Sa reprise nécessite une vérification par l’assistance.",
    code: "inr_agent_ai_media_credit_reconciliation_required", retryable: false,
  }, { status: 409 });
  // An expired reservation can also arrive as a legacy finalization failure.
  // Recover any other pending format first, even if an earlier part is terminal.
  const editorialReview = (result: (typeof generatedMediaResults)[number]) =>
    isCron && editorialTarget && !result.item && (result.outcome === "generation_failed" ||
      (result.outcome === "finalization_failed" && result.errorCode === "inr_agent_ai_media_expired_requires_review"))
      ? inrAgentEditorialMediaRefusal(result.errorCode) : null;
  const mediaAwaitingRecovery = generatedMediaResults.find((result) =>
    result.errorCode === "inr_agent_ai_media_generation_in_progress" ||
    (result.outcome === "finalization_failed" && !editorialReview(result)));
  if (mediaAwaitingRecovery) return NextResponse.json({
    error: "Le média est en cours de finalisation ou de récupération. Les fichiers déjà créés sont conservés.",
    code: mediaAwaitingRecovery.errorCode || "inr_agent_ai_media_generation_in_progress", retryable: true,
  }, { status: 503 });
  const refusal = generatedMediaResults.map(editorialReview).find(Boolean);
  const reviewResponse = refusal ? NextResponse.json({
    error: refusal.message, code: refusal.code, retryable: false,
  }, { status: refusal.status }) : null;
  if (reviewResponse && generatedMediaResults.some(result => result.outcome === "finalization_failed")) return reviewResponse;
  // A configured reference must never disappear behind an image-bank fallback.
  // This also covers failed settings reads and withdrawn authorizations.
  if (generatedMediaResults.some(blocksInrAgentReferenceFallback)) {
    const quotaReached = generatedMediaResults.some((result) => result.outcome === "quota_reached");
    const referenceUnavailable = generatedMediaResults.some(result => result.outcome === "reference_unavailable");
    if (!quotaReached && !referenceUnavailable) {
      if (reviewResponse) return reviewResponse;
      const failed = generatedMediaResults.find(result => !result.item && result.referencesRequired);
      const cause = getAiMediaGenerationPublicError(failed?.errorCode);
      return NextResponse.json({ error: cause.message, code: cause.code }, { status: cause.status });
    }
    return NextResponse.json({ error: quotaReached
      ? "Les crédits sont insuffisants pour générer le média avec vos références obligatoires. Aucun autre visuel ne les remplacera."
      : "Le média avec vos références obligatoires n’a pas pu être préparé. Vérifiez Réglages — Publier, puis reprenez la génération.",
      code: quotaReached ? "editorial_media_required_unavailable" : "inr_agent_reference_unavailable" }, { status: quotaReached ? 429 : 409 });
  }
  const generatedMediaAssets = (generatedAssetsByFormat[generationFormatPlan?.defaultFormat || "legacy"] || []).slice(existingMediaAssets.length);
  const selectedMediaAssets = [...existingMediaAssets, ...generatedMediaAssets];
  const mediaAssets: ImageBankAsset[] = selectedMediaAssets.length === desiredMediaCount
    ? selectedMediaAssets
    : fallbackAssets.length === desiredMediaCount && generatedMediaAssets.length === 0 ? fallbackAssets : selectedMediaAssets;
  const media = mediaAssets[0] || null;
  if (
    mediaAssets.length !== desiredMediaCount || Object.values(generatedAssetsByFormat).some((assets) => assets.length !== desiredMediaCount)
  ) {
    const outcomes = generatedMediaResults.map((result) => result.outcome);
    if (outcomes.includes("content_rejected")) {
      const refusal = getAiMediaGenerationPublicError("AI_MEDIA_CONTENT_POLICY_REJECTED");
      return NextResponse.json({ error: refusal.message, code: refusal.code, outcomes }, { status: refusal.status });
    }
    const primaryOutcome = outcomes.includes("quota_reached") ? "quota_reached"
      : outcomes.find((outcome) => outcome !== "generated") || "generation_failed";
    if (primaryOutcome !== "quota_reached" && reviewResponse) return reviewResponse;
    const causes = generatedMediaResults.filter(result => !result.item).map(result => classifyAiMediaGenerationError(result.errorCode))
      .filter((cause): cause is NonNullable<typeof cause> => Boolean(cause));
    const cause = causes.find(cause => cause.status >= 400 && cause.status < 500 && cause.status !== 429 && cause.code !== "AI_MEDIA_QUOTA_REACHED") || causes[0];
    if (primaryOutcome !== "quota_reached" && cause) return NextResponse.json({
      error: cause.message, code: cause.code, retryable: cause.status === 429 || cause.status >= 500, outcomes,
    }, { status: cause.status });
    return NextResponse.json(
      {
        error: primaryOutcome === "quota_reached"
          ? "Le quota de médias est insuffisant pour terminer cette publication. Les médias déjà préparés sont conservés pour la reprise."
          : desiredMediaCount > 1
          ? `Le carrousel doit contenir ses ${desiredMediaCount === 5 ? "cinq" : "trois"} images avant validation. La préparation sera reprise sans regénérer les images déjà obtenues.`
          : "Le média de cette publication n’a pas pu être préparé. Réessayez dans quelques instants.",
        code: "editorial_media_required_unavailable",
        retryable: true,
        outcomes,
      },
      { status: primaryOutcome === "quota_reached" ? 429 : 503 }
    );
  }
  if (imageFallbackUsed) {
    // A fallback image must never be sent to a video-only destination.
    if (channels.includes("dailymotion")) {
      autoDisabledChannels = [...new Set([...autoDisabledChannels, "dailymotion" as const])];
      channels = channels.filter((channel) => channel !== "dailymotion");
    }
    if (channels.includes("youtube_shorts")) {
      autoDisabledChannels = [...new Set([...autoDisabledChannels, "youtube_shorts" as const])];
      channels = channels.filter((channel) => channel !== "youtube_shorts");
    }
    if (!channels.length) return NextResponse.json({
      error: "L’image de secours est conservée. Ajoutez un canal compatible avec les images pour préparer cette publication.",
      code: "INR_AGENT_IMAGE_NO_COMPATIBLE_CHANNEL", autoDisabledChannels,
    }, { status: 409 });
  }
  mediaSelectionMs = Date.now() - mediaSelectionStartedAt - imagePreparationMs;
  // Classify the files actually selected, including a fallback or a reused
  // Studio creation: only media generated for this preparation is idea-led.
  const mediaSubjectSource: AiMediaSubjectSource = mediaAssets.some(
    (asset) => asset.source !== "ai_media_generation",
  ) ? "media" : "idea";
  const publicationIdea = mediaSubjectSource === "media" ? MEDIA_FIRST_PUBLICATION_IDEA : idea;
  const publicationFocus = mediaSubjectSource === "media" ? null : runtimeFocus;
  if (mediaSubjectSource === "media" && runtimeFocus?.source === "professional_idea") {
    const reservedActionId = editorialTarget?.id || instantActionId;
    if (reservedActionId) {
      // The file supplies a different subject: this saved idea remains available.
      await releaseInrAgentPublicationIdea({ supabase: supabaseAdmin, userId, actionId: reservedActionId });
      reservedInstantIdea = false;
    }
  }
  const failedGeneratedMediaResult = generatedMediaResults.find(
    (result) => result.outcome !== "generated"
  );
  const generationWarning = imageFallbackUsed ? "inr_agent_video_technical_failure_image_fallback_used" : failedGeneratedMediaResult
    ? failedGeneratedMediaResult.outcome === "quota_reached"
      ? "ai_generation_quota_reached_existing_media_fallback_used"
      : failedGeneratedMediaResult.outcome !== "generated"
      ? `ai_generation_${failedGeneratedMediaResult.outcome}_existing_media_fallback_used`
      : ""
    : "";
  const mediaSelectionTrace = {
    policyVersion: mediaChoice ? "explicit_publication_media_mix_v1" : "media_selection_v8_shared_editorial_instant_mix",
    ...(mediaChoice ? { mediaChoice } : {}),
    ...(library?.fallback ? { requestedMediaChoice, existingMediaFallback: library.fallback } : {}),
    editorialPlan: editorialTarget?.plan || null,
    editorialFocus: publicationFocus,
    mediaSubjectSource,
    instantMediaMix: instantMediaMix
      ? {
          preparedPublications: instantMediaMix.preparedPublications,
          videoPublications: instantMediaMix.videoPublications,
          selectedKind: instantMediaMix.mediaKind,
          historyAvailable: instantMediaMix.historyAvailable,
        }
      : null,
    triedSources: [
      ...(shouldGenerateMedia ? ["ai_media_generation"] : []),
      ...(fromLibrary ? ["pro_media_library"] : mediaChoice ? (mediaChoice === "imageBank" && !ghostOnlyPublication ? ["inrcy_image_bank"] : []) : automation.useImageBank
        ? ["pro_media_library", "inrcy_image_bank"]
        : []),
    ],
    sourcePolicy: {
      proMediaLibrary: fromLibrary ? "active_owned_imports_only" : mediaChoice ? "not_selected" : "owned_media_allowed_with_recent_reuse_exclusion",
      imageBank: "job_exact_then_generic_sector_only",
      imageBankGlobalFallbackAllowed: false,
      imageBankDiversificationRate: mediaChoice ? 0 : IMAGE_BANK_DIVERSIFICATION_RATE,
    },
    classification: {
      sector: businessProfession.sector,
      profession: businessProfession.profession,
      professionLabel: businessProfession.professionLabel,
      rawProfession: businessProfession.rawProfession,
      professionValidForSector: Boolean(
        businessProfession.sector &&
          businessProfession.profession &&
          isValidJobForSector(
            businessProfession.sector,
            businessProfession.profession
          )
      ),
    },
    diversification: diversifiedMediaSelection.diversificationTrace,
    proMediaLibraryCandidate: diversifiedMediaSelection.proCandidate,
    imageBankCandidate: diversifiedMediaSelection.imageBankCandidate,
    businessSector: businessProfession.sector,
    businessProfession: businessProfession.profession,
    businessProfessionLabel: businessProfession.professionLabel,
    rawProfession: businessProfession.rawProfession,
    aiGeneration: generatedMediaResult
      ? {
          attempted: true,
          kind: generatedMediaResult.kind,
          outcome: generatedMediaResult.outcome,
          errorCode: generatedMediaResult.errorCode || null,
          requestedCount: requestedGenerationCount,
          generatedCount: generatedMediaResults.filter((result) => Boolean(result.item)).length,
          outcomes: generatedMediaResults.map((result) => result.outcome),
          fallback: imageFallbackUsed ? { fromKind: "video", toKind: "image", reason: "technical_failure" }
            : generatedMediaResult.withoutGeneratedNarration ? { fromKind: "video", toKind: "video", reason: "narration_unavailable" } : null,
          consumedSharedStudioQuota: generatedMediaResults.some(
            (result) => result.outcome === "generated"
          ),
        }
      : {
          attempted: false,
          kind: null,
          outcome: "not_requested",
          errorCode: null,
          consumedSharedStudioQuota: false,
        },
    selectedSource: media
      ? media.source === "ai_media_generation"
        ? "ai_media_generation"
        : media.librarySource ||
          (media.source === "pro_media_library"
            ? "pro_media_library"
            : "inrcy_image_bank")
      : "none",
    selectedSector: media?.sector || "",
    selectedJob: media?.job || "",
    selectedMediaType: media?.mediaType || media?.kind || "none",
    matchLevel: media?.matchLevel || "none",
    unsafeGlobalImageBankFallbackAllowed: false,
    recentMediaPolicy: getRecentMediaTrace(recentMediaUsage),
    selectedWasRecentlyUsed:
      media && media.source !== "ai_media_generation"
        ? isRecentlyUsedMediaRow(
            {
              id: media.id,
              storage_path: media.storagePath,
            },
            media.librarySource === "pro_media_library"
              ? "pro_media_library"
              : "inrcy_image_bank",
            recentMediaUsage
          )
        : false,
    warnings: [
      generationWarning,
      ...(library?.fallback ? ["library_fallback_" + library.fallback] : []),
      ...videoChannelExclusions.map(({ channel, code }) => `${channel}_${code}`),
      preparedExistingImages?.replaced ? "unreadable_library_image_replaced" : "",
      youtubeDisabledForImage
        ? "youtube_shorts_disabled_image_publication"
        : "",
      media?.librarySource === "pro_media_library" &&
      media.source !== "ai_media_generation" &&
      media.matchLevel === "pro_library_owned_fallback"
        ? "pro_library_owned_fallback_without_business_match"
        : "",
      media?.librarySource === "inrcy_image_bank" &&
      media.matchLevel === "image_bank_sector_generic"
        ? "image_bank_generic_sector_fallback_used"
        : "",
    ].filter(Boolean),
  };
  const mediaKind = media?.mediaType || media?.kind || "image";
  if (mediaKind !== "video" && channels.includes("dailymotion")) {
    channels = channels.filter(channel => channel !== "dailymotion");
    autoDisabledChannels.push("dailymotion");
  }
  if (mediaKind !== "video" && autoDisabledChannels.includes("dailymotion")) mediaSelectionTrace.warnings.push("dailymotion_disabled_image_publication");
  const youtubeDisabledForFinalImage =
    mediaKind !== "video" && channels.includes("youtube_shorts");
  if (youtubeDisabledForFinalImage) {
    channels = channels.filter((channel) => channel !== "youtube_shorts");
    autoDisabledChannels = Array.from(
      new Set<BoosterChannels>([...autoDisabledChannels, "youtube_shorts"])
    );
    if (
      !mediaSelectionTrace.warnings.includes(
        "youtube_shorts_disabled_image_publication"
      )
    ) {
      mediaSelectionTrace.warnings.push(
        "youtube_shorts_disabled_image_publication"
      );
    }
  }
  if (!channels.length) {
    return NextResponse.json(
      {
        error:
          "Les canaux sélectionnés nécessitent une vidéo. Ajoutez un canal compatible avec les images.",
        code: "INR_AGENT_IMAGE_NO_COMPATIBLE_CHANNEL",
        autoDisabledChannels,
      },
      { status: 400 }
    );
  }
  const images = mediaAssets.filter(
    (asset) => (asset.mediaType || asset.kind || "image") === "image"
  );
  const image = images[0] || null;
  const video =
    mediaAssets.find(
      (asset) => (asset.mediaType || asset.kind || "image") === "video"
    ) || null;

  const mediaAnalysis = await prepareInrAgentSelectedMediaAnalysis({
    context: preparationContext, media, images, video, mediaSubjectSource,
    preparedImages: preparedExistingImages?.imagesForAI,
    previewFrame: library?.previewFrame,
  });
  const { videoPreparation, imagesForAI, selectedMediaContext, videoGenerationContextMode, videoAiContextRef } = mediaAnalysis;
  if (fromLibrary && !imagesForAI.length && !videoPreparation?.transcript?.trim()) {
    return NextResponse.json({
      error: "Le média importé n’a pas pu être analysé. Aucun texte n’a été rédigé.",
      code: "inr_agent_library_media_unreadable", retryable: false,
    }, { status: 422 });
  }
  videoPreparationMs = mediaAnalysis.videoPreparationMs;
  imagePreparationMs += mediaAnalysis.imagePreparationMs;

  console.info("[inr-agent] selected media AI routing", {
    userId,
    mediaId: media?.id || undefined,
    mediaType: media ? mediaKind : "none",
    mediaSource: media?.librarySource || media?.source || undefined,
    mediaSubjectSource,
    imagesSentToGeneration: imagesForAI.length,
    videoPreparationStatus: videoPreparation?.status,
    videoTranscriptAvailable: Boolean(videoPreparation?.transcript),
    videoPreparationWarnings: videoPreparation?.warnings.length || 0,
    videoContextCacheSource: videoPreparation?.cache.source,
    videoContextPersisted: videoPreparation?.cache.persisted,
    videoGenerationContextMode,
  });

  // Même logique que Booster / Publier : l'absence de média ne bloque jamais
  // la préparation du texte. Les canaux compatibles restent prêts en texte seul,
  // les canaux qui exigent un média sont marqués comme incomplets canal par canal.
  const mediaFormatBindings = generationFormatPlan ? bindInrAgentMediaFormatVariants<ImageBankAsset>({
    variants: { version: 1, kind: imageFallbackUsed ? "image" : generatedKind,
      ...(imageFallbackUsed ? { fallbackFromVideo: true as const } : {}),
      defaultFormat: generationFormatPlan.defaultFormat, byFormat: generatedAssetsByFormat }, channels,
  }) : (mediaChoice === "imageBank" || mediaChoice === "librarySingle") && media ? bindInrAgentMediaFormatVariants<ImageBankAsset>({
    // Keep the selected original on every other channel.
    variants: { version: 1, kind: "image", defaultFormat: "portrait", byFormat: { portrait: images, story: images } }, channels,
  }) : null;
  const channelSelectedMedia = (channel: string) => channel === "threads" && threadsPublicationSettings?.mode === "ghost" ? null
    : mediaFormatBindings ? mediaFormatBindings.imagesByChannel[channel]?.[0] || mediaFormatBindings.videoByChannel[channel] || null : media;
  const mediaReadinessByChannel = Object.fromEntries(
    channels.map((channel) => [channel, channelMediaReadiness(channel, channelSelectedMedia(channel))])
  );
  const mediaAdaptationByChannel = Object.fromEntries(
    channels.map((channel) => [channel, channelMediaAdaptation(channel, channelSelectedMedia(channel))])
  );

  try {
    let versions: Awaited<ReturnType<typeof generateBoosterPosts>>["versions"] =
      {};
    let recoveredChannels: Awaited<
      ReturnType<typeof generateBoosterPosts>
    >["recoveredChannels"] = [];
    const aiGenerationStartedAt = Date.now();
    try {
      ({ versions, recoveredChannels } = await generateBoosterPosts({
        idea: publicationIdea,
        mediaSubjectSource,
        mediaTranscriptAvailable: Boolean(videoPreparation?.transcript?.trim()),
        theme: boosterTheme,
        channels,
        ctaDefaults,
        profile,
        business,
        recentPublications,
        mediaType: mediaKind === "video" ? "video" : "images",
        imagesForAI,
        mediaContext: selectedMediaContext,
        accountId: userId,
        agentTone,
        earlierEditorialAngles,
        skipMediaVisionAnalysis: false,
      }));
      for (const channel of channels) {
        const post = versions[channel];
        if (!post) continue;
        versions[channel] = channel === "threads" ? fitConfiguredGeneratedThreadsPost(post, ctaDefaults) : applySafePreferredCta({
          channel,
          post,
          defaults: ctaDefaults,
          preserveExplicit: false,
        });
      }
      if (!channels.some((channel) => hasUsefulContent(versions[channel]))) {
        throw new Error("inr_agent_publication_generation_empty");
      }
    } catch (error) {
      if (!isInrAgentPublicationWriterTimeout(error)) throw error;
      return NextResponse.json({ error: INR_AGENT_WRITER_TIMEOUT_MESSAGE, code: INR_AGENT_WRITER_TIMEOUT, retryable: true }, { status: 504 });
    } finally {
      aiGenerationMs = Date.now() - aiGenerationStartedAt;
    }

    const persistenceStartedAt = Date.now();
    const now = new Date().toISOString();
    const targetChannels = channels.map(
      (channel) => boosterToAgentChannel[channel]
    );
    const targetBoosterChannelSet = new Set(channels);
    const editorialSkippedChannels = editorialTarget
      ? editorialTarget.plan.channels.filter((channel) => {
          const boosterChannel =
            inrAgentChannelToBoosterPublishChannel(channel);
          return Boolean(
            boosterChannel && !targetBoosterChannelSet.has(boosterChannel)
          );
        })
      : [];
    const previewText = buildPreviewText(versions);
    const resolvedIdea = mediaSubjectSource === "media"
      ? Object.values(versions).find((post) => post?.title?.trim())?.title || publicationIdea
      : idea;
    const title = `Publication ${themeLabels[agentTheme] || "iNr’Agent"} prête`;
    const readyEditorialPlan = editorialTarget
      ? {
          ...editorialTarget.plan,
          ...(library?.fallback ? { mediaChoice, mediaKind, imageCount: mediaKind === "image" ? 1 : 0, videoDurationSeconds: video?.duration ?? videoDurationSeconds } : {}),
          focus: publicationFocus,
          state: "ready",
          generatedAt: now,
          generatedMediaCount: mediaAssets.length,
        }
      : null;
    // A revocation while media was generated retains the paid result for review.
    if (adminAutomaticPublish && !await isInrAgentAdminAutomaticPublicationAuthorized({ supabase: supabaseAdmin, accountId: userId, actorAuthUserId: authUserId, isCron, marker: adminAutomaticPublish })) {
      adminAutomaticPublish = null;
      effectiveValidationMode = "notify_before_validation";
    }
    const previewBindings = requiresManualValidation(effectiveValidationMode) && channels.includes("instagram") &&
      !generationFormatPlan && images.length === 1 && mediaKind === "image" && existingMediaAssets[0] === images[0]
      ? await (await import("@/lib/inrAgentInstagramImagePreview")).prepareInstagramImagePreview(userId, images[0], mediaFormatBindings)
      : mediaFormatBindings;
    const payload = {
      ...(adminAutomaticPublish ? { adminAutomaticPublish } : {}),
      version: 1,
      source: "inr_agent_publish_preparer",
      idea: resolvedIdea,
      theme: agentTheme,
      boosterTheme,
      editorialFocus: publicationFocus,
      mediaSubjectSource,
      postByChannel: versions,
      ...(channels.includes("snapchat") ? { snapchatMode: "story" } : {}),
      ...(threadsPublicationSettings ? { threadsPublicationSettings } : {}),
      ctaPolicy: {
        version: 1,
        source: "channel_configuration",
        configuredChannels: Object.keys(ctaDefaults.channelCtas || {}),
      },
      selectedChannels: channels,
      targetChannels,
      autoDisabledChannels,
      ...(library?.fallback ? { libraryFallback: library.fallback, requestedMediaChoice } : {}),
      ...(videoChannelExclusions.length && video ? {
        videoChannelExclusions,
        videoChannelExclusionSource: { bucket: video.bucket, storagePath: video.storagePath },
      } : {}),
      media,
      mediaAsset: media,
      mediaAssets,
      ...(mediaChoice ? { mediaChoice } : {}),
      ...(previewBindings || {}),
      mediaSelectionTrace,
      ...(mediaSnapshot.enginePolicyVersion === 2 ? { mediaEnginePolicyVersion: 2 } : {}),
      mediaType: media ? mediaKind : "none",
      ...videoAiContextReferenceAliases(videoAiContextRef),
      videoAiPreparation: videoPreparation
        ? {
            version: INR_AGENT_VIDEO_AI_PREPARATION_VERSION,
            status: videoPreparation.status,
            frameCount: videoPreparation.frames.length,
            transcriptAvailable: Boolean(videoPreparation.transcript),
            warningCodes: videoPreparation.warnings.map(
              (warning) => warning.split(":", 1)[0]
            ),
            cacheSource: videoPreparation.cache.source,
            persisted: videoPreparation.cache.persisted,
            sourceFingerprint: videoPreparation.cache.fingerprint,
            framePaths: videoPreparation.cache.framePaths,
            timings: videoPreparation.timings,
            generationContextMode: videoGenerationContextMode,
          }
        : null,
      image,
      imageAsset: image,
      images,
      video,
      videoAsset: video,
      mediaReadinessByChannel,
      mediaAdaptationByChannel,
      mediaPolicy: "booster_publish_rules",
      imageRequiredRequested: automation.imageRequired,
      executionTarget: "booster_publish",
      ...(readyEditorialPlan ? { editorialPlan: readyEditorialPlan } : {}),
    };

    const preparationMetadata = { ...(editorialTarget?.metadata || {}) };
    delete preparationMetadata.adminAutomaticPublish;
    const actionValues = {
      user_id: userId,
      automation_key: "publish",
      action_type: "publication",
      target_tool: "booster",
      title,
      summary: buildSummary(
        channels,
        media,
        mediaAssets.length,
        mediaKind === "video" ? [] : autoDisabledChannels
      ) + videoChannelExclusions.map(item => " " + item.message).join("") +
        (excludeGhost && mediaKind !== "video" ? " " + ghostReason : ""),
      preview_text: previewText,
      target_channels: targetChannels,
      target_themes: [agentTheme],
      recipients: [],
      image_assets: mediaAssets,
      payload,
      validation_required: requiresManualValidation(effectiveValidationMode),
      execution_policy: getExecutionPolicy(effectiveValidationMode),
      status: getInitialStatus(effectiveValidationMode),
      scheduled_for: editorialTarget?.plan.scheduledFor || null,
      prepared_at: now,
      metadata: {
        ...preparationMetadata,
        ...(adminAutomaticPublish ? { adminAutomaticPublish } : {}),
        automationFrequency: automation.frequency,
        preparedManually: !isCron,
        preparedByCron: isCron,
        editorialPlan: Boolean(editorialTarget),
        editorialPlanVersion: editorialTarget ? 1 : undefined,
        editorialState: editorialTarget ? "ready" : undefined,
        editorialGeneratedAt: editorialTarget ? now : undefined,
        editorialPreviouslyGeneratedIdea: editorialTarget && publicationFocus?.source === "professional_idea"
          ? publicationFocus.subject : undefined,
        editorialNextRetryAt: editorialTarget ? null : undefined,
        editorialLastError: editorialTarget ? null : undefined,
        editorialPreparedChannels: editorialTarget ? targetChannels : undefined,
        editorialSkippedChannels: editorialTarget
          ? editorialSkippedChannels
          : undefined,
        editorialQuota: editorialTarget
          ? {
              scope: "inr_agent_editorial",
              horizonDays: automation.planningHorizonDays,
              credits: actionCredits,
              sharedMonthlyQuota: true,
              weeklyQuotaAffected: false,
              idempotencyKey: editorialTarget.id,
            }
          : undefined,
        // Les canaux récupérés le sont désormais exclusivement par une nouvelle passe IA.
        // Aucun texte éditorial générique local n'est injecté.
        aiRecoveredChannels: recoveredChannels.map(
          (channel) => boosterToAgentChannel[channel]
        ),
        fallbackAppliedChannels: [],
        mediaSelectionTrace,
      },
      updated_at: now,
    };
    const actionSelect =
      "id, automation_key, action_type, target_tool, title, summary, preview_text, target_channels, target_themes, recipients, image_assets, payload, validation_required, execution_policy, status, scheduled_for, prepared_at, validated_at, refused_at, completed_at, last_error, created_at, updated_at";
    let inserted: unknown = null;
    let insertError: { message?: string } | null = null;
    if (editorialTarget) {
      const result = await supabaseAdmin
        .from("inr_agent_actions")
        .update(actionValues)
        .eq("id", editorialTarget.id)
        .eq("user_id", userId)
        .eq("status", "executing")
        .select(actionSelect);
      if (!result.error && result.data?.length === 0) {
        return NextResponse.json({
          code: INR_AGENT_EDITORIAL_SLOT_CHANGED,
          error: "Ce créneau a changé pendant la préparation. Son état actuel a été conservé.",
        }, { status: 409 });
      }
      inserted = result.data?.length === 1 ? result.data[0] : null;
      insertError = result.error;
    } else {
      const result = await supabaseAdmin
        .from("inr_agent_actions")
        .insert({ ...actionValues, id: instantActionId, created_at: now })
        .select(actionSelect)
        .single();
      inserted = result.data;
      insertError = result.error;
    }

    if (insertError || !inserted) {
      persistenceMs = Date.now() - persistenceStartedAt;
      await rollbackAiCredits(quotaReservation);
      quotaReservation = null;
      console.warn("[inr-agent] prepare-publish timing", {
        userId,
        isCron,
        selectedChannels: channels.length,
        mediaType: media ? mediaKind : "none",
        mediaSource: media?.librarySource || media?.source || undefined,
        mediaSubjectSource,
        generationContextMs,
        professionalContextSource,
        publicationsContextSource,
        mediaSelectionMs,
        imagePreparationMs,
        videoPreparationMs,
        videoPreparationStatus: videoPreparation?.status,
        videoFramesSentToGeneration: videoPreparation?.frames.length || 0,
        videoTranscriptAvailable: Boolean(videoPreparation?.transcript),
        videoContextCacheSource: videoPreparation?.cache.source,
        videoContextPersisted: videoPreparation?.cache.persisted,
        aiGenerationMs,
        persistenceMs,
        totalMs: Date.now() - routeStartedAt,
        success: false,
        stage: "persist-action",
        message: insertError?.message || "publication_action_missing_after_write",
      });
      return NextResponse.json(
        {
          error: "Impossible d’enregistrer l’action préparée iNr’Agent.",
        },
        { status: 500 }
      );
    }

    await supabaseAdmin
      .from("inr_agent_automation_settings")
      .update({ last_prepared_at: now, updated_at: now })
      .eq("user_id", userId)
      .eq("automation_key", "publish");

    for (const usedMedia of mediaAssets) {
      if (!usedMedia.id) continue;
      try {
        const imageTable =
          usedMedia.librarySource === "pro_media_library" ||
          usedMedia.source === "pro_media_library" ||
          usedMedia.source === "ai_media_generation"
            ? "pro_media_library"
            : "inrcy_image_bank";
        const { data: usageRow } = await supabaseAdmin
          .from(imageTable)
          .select("usage_count")
          .eq("id", usedMedia.id)
          .maybeSingle();
        const nextUsageCount =
          Number(
            (usageRow as { usage_count?: unknown } | null)?.usage_count || 0
          ) + 1;
        const usagePatch =
          imageTable === "pro_media_library"
            ? {
                usage_count: nextUsageCount,
                last_used_at: now,
                updated_at: now,
              }
            : { usage_count: nextUsageCount, updated_at: now };
        await supabaseAdmin
          .from(imageTable)
          .update(usagePatch)
          .eq("id", usedMedia.id);
      } catch {
        // Non bloquant : la publication préparée reste valide même si le compteur image n'est pas mis à jour.
      }
    }
    persistenceMs = Date.now() - persistenceStartedAt;

    await commitAiCredits(quotaReservation);
    quotaReservation = null;
    console.info("[inr-agent] prepare-publish timing", {
      userId,
      isCron,
      selectedChannels: channels.length,
      targetChannels,
      mediaType: media ? mediaKind : "none",
      mediaSource: media?.librarySource || media?.source || undefined,
      mediaSubjectSource,
      imagesSentToGeneration: imagesForAI.length,
      validationRequired: requiresManualValidation(effectiveValidationMode),
      generationContextMs,
      professionalContextSource,
      publicationsContextSource,
      mediaSelectionMs,
      imagePreparationMs,
      videoPreparationMs,
      videoPreparationStatus: videoPreparation?.status,
      videoFramesSentToGeneration: videoPreparation?.frames.length || 0,
      videoTranscriptAvailable: Boolean(videoPreparation?.transcript),
      videoContextCacheSource: videoPreparation?.cache.source,
      videoContextPersisted: videoPreparation?.cache.persisted,
      aiGenerationMs,
      persistenceMs,
      totalMs: Date.now() - routeStartedAt,
      recoveredChannels: recoveredChannels.length,
      success: true,
    });
    return NextResponse.json({
      action: rowToInrAgentAction(inserted as any),
      prepared: true,
    });
  } catch (error) {
    await rollbackAiCredits(quotaReservation);
    quotaReservation = null;
    console.warn("[inr-agent] prepare-publish timing", {
      userId,
      isCron,
      selectedChannels: channels.length,
      mediaType: media ? mediaKind : "none",
      mediaSource: media?.librarySource || media?.source || undefined,
      mediaSubjectSource,
      imagesSentToGeneration: imagesForAI.length,
      generationContextMs,
      professionalContextSource,
      publicationsContextSource,
      mediaSelectionMs,
      imagePreparationMs,
      videoPreparationMs,
      videoPreparationStatus: videoPreparation?.status,
      videoFramesSentToGeneration: videoPreparation?.frames.length || 0,
      videoTranscriptAvailable: Boolean(videoPreparation?.transcript),
      videoContextCacheSource: videoPreparation?.cache.source,
      videoContextPersisted: videoPreparation?.cache.persisted,
      aiGenerationMs,
      persistenceMs,
      totalMs: Date.now() - routeStartedAt,
      success: false,
      stage: "generate-or-persist",
      message:
        error instanceof Error
          ? error.message
          : String(error || "Erreur inconnue"),
    });
    throw error;
  }
  } catch (error) {
    if (!(error instanceof InrAgentMediaUnderstandingError)) throw error;
    const unreadable = isPermanentlyUnreadableInrAgentMedia(error);
    return NextResponse.json({
      code: error.code,
      error: unreadable
        ? "Un fichier sélectionné est introuvable ou illisible. Remplacez-le dans la médiathèque ou choisissez une autre source de médias avant de relancer la préparation."
        : "L’analyse du média est momentanément indisponible. Réessayez dans quelques instants.",
    }, { status: unreadable ? 422 : 503 });
  } finally {
    // Toute sortie avant la génération du texte restitue sa réservation.
    if (quotaReservation) await rollbackAiCredits(quotaReservation);
    if (reservedInstantIdea && instantActionId) {
      await releaseInrAgentPublicationIdea({ supabase: supabaseAdmin, userId, actionId: instantActionId });
    }
  }
}
