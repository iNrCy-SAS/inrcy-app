"use client";
import { isMetaPilotChannelVisible } from "@/lib/metaChannelUiAccess";
import MediaLibraryVideo from "../mediatheque/MediaLibraryVideo";
import { isChannelKey as isBoosterChannelKey } from "../booster/publier/publishModal.foundations";
import { publicationScheduleParts } from "@/lib/publicationScheduleTime";
import { preparePublicationScheduleBatch, savePublicationScheduleGroup, publicationScheduleBatchProgress, clearPublicationScheduleBatch, completePublicationScheduleBatch, recoverablePublicationScheduleSelections } from "@/lib/publicationScheduleBatch";
import { postBoosterScheduledAction } from "@/lib/boosterScheduleClient";
import { getLocalizedAiMediaGenerationErrorMessage } from "@/lib/aiMediaGenerationPublicErrorI18n";
import { useInrAssistantAgentSettingsControls } from '../_hooks/useInrAssistantAgentSettingsControls';
import { useInrAssistantPlanningWorkspaceControls } from "../_hooks/useInrAssistantPlanningWorkspaceControls";

import AgentPublicationIdeasEditor from "./_components/AgentPublicationIdeasEditor";
import AgentWorkspaceHeader from "./_components/AgentWorkspaceHeader";
import AgentWorkspaceMessages from "./_components/AgentWorkspaceMessages";
import AgentCampaignAccess from "./_components/AgentCampaignAccess";
import { INR_AGENT_WORKSPACES, isAutomationInAgentWorkspace, filterAgentWorkspaceSchedule, type InrAgentWorkspace } from "@/lib/inrAgentWorkspaces";
import AgentPublicationChannelList from "./_components/AgentPublicationChannelList";
import AgentPublicationMediaMix from "./_components/AgentPublicationMediaMix";
import { initialInrAgentPublicationMediaMix } from "@/lib/inrAgentPublicationMediaMix";
import AgentMediaReferences from "./_components/AgentMediaReferences";
import AgentMediaImage from "./_components/AgentMediaImage";
import { recoverAgentMediaPreviewUrl } from "./_lib/agent.media-preview-recovery";
import { loadMediaPublicationWorkspace } from "@/lib/mediaWorkspaceClient";
import { scheduledPublicationPreviewWorkspaceId, withScheduledPublicationWorkspacePreview } from "@/lib/scheduledPublicationWorkspacePreview";
import AgentSettingsMultiSelect from "./_components/AgentSettingsMultiSelect";
import AgentPremiumFrequencySelect from "./_components/AgentPremiumFrequencySelect";
import AgentDailyOption from "./_components/AgentDailyOption";
import AgentSchedulePopover from "./_components/AgentSchedulePopover";
import { isInrAgentAnimationProviderConsent } from "@/lib/inrAgentMediaReferences";
import { apiChannelToUi } from "./_lib/agent.config";
import { inrAgentPublicationVideoPolicy, pendingInrAgentPublicationChannels, selectedInrAgentPublicationChannels, unvalidatedInrAgentPublicationChannels, preparedInrAgentPublicationChannels, withInrAgentPublicationChannelSelection } from "@/lib/inrAgentPublicationChannelSelection";
import { canReviseInrAgentPublication, inrAgentPublicationNeedsRevisionReview } from "@/lib/inrAgentPublicationRevision";
import { canReviewCorrectedEditorialPreparation, editorialPlanNeedsMedia, editorialPlanRequiresVideo } from "@/lib/inrAgentEditorialManualReview";
import { editorialChannelIssue } from "@/lib/inrAgentEditorialChannelRequirements";

import { CLASSIC_ONLY_THREADS_PUBLICATION_PREFERENCES, normalizeThreadsPublicationPreferences, getEnabledThreadsPublicationModes, isThreadsPublicationModeEnabled, type ThreadsPublicationMode, type ThreadsPublicationPreferences } from "@/lib/threadsPublicationPreferences";
import { readDailymotionAudience, applyDailymotionAudience, readSnapchatMode, applySnapchatMode, reviewSocialCaption, type SnapchatMode } from "./_lib/agent.premium-social";
import { readInrAgentThreadsPublicationSettings, applyInrAgentThreadsPublicationSettings } from "@/lib/inrAgentThreadsPublication";
import { useDashboardViewerAccess } from "../_components/DashboardViewerAccessProvider";
import { useLocale, useTranslations } from "next-intl";
import { getLocalizedErrorMessage } from "@/lib/userFacingErrors";
import type { PublicationMediaApplication } from "@/lib/publicationMediaApplication";

import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type TouchEvent as ReactTouchEvent,
} from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabaseClient";
import { resolveActiveBrowserUserId } from "@/lib/browserAccountCache";
import EmojiPickerButton from "../_components/EmojiPickerButton";
import {
  getPublicationMaxImageCountForChannel,
  INR_MEDIA_IMAGE_FORMATS_LABEL,
  INR_MEDIA_IMAGE_MAX_MB_LABEL,
  INR_MEDIA_VIDEO_FORMATS_LABEL,
  INR_MEDIA_VIDEO_SOURCE_MAX_MB_LABEL,
  isInrMediaImageFile,
} from "@/lib/mediaRules";
import { makeAttachmentPath } from "@/app/dashboard/mails/_lib/mailboxPhase25";
import {
  consumeInrStudioReturn,
  createInrStudioHandoff,
  clearInrStudioHandoff,
  type InrStudioReturnedMedia,
} from "@/lib/inrStudioNavigation";
import { useInrStudioSession } from "../_hooks/useInrStudioSession";
import { useUnsavedExitGuard } from "../_hooks/useUnsavedExitGuard";
import { useInrAssistantRefresh } from "../_hooks/useInrAssistantRefresh";
import { useInrAssistantScheduledPublicationControls } from "../_hooks/useInrAssistantScheduledPublicationControls";
import { confirmInrcy } from "@/lib/inrcyDialog";
import { normalizeRichMailHtmlForSend } from "@/lib/mailRichText";
import CampaignScheduleModal from "../_components/CampaignScheduleModal";
import PublishScheduleModal, {
  type PublishScheduleItem,
  type PublishScheduleSelection,
} from "../_components/PublishScheduleModal";
import TiktokPublicationSettingsModal, {
  type TiktokPublicationSettings,
  type TiktokPublicationValidationMeta,
} from "../booster/publier/components/TiktokPublicationSettingsModal";
import TiktokReviewCheckbox from "../booster/publier/components/TiktokReviewCheckbox";
import RichSiteContentEditor, { syncSiteText } from "../booster/publier/components/RichSiteContentEditor";
import RichTextToolbar from "../_components/RichTextToolbar";
import VisiblePublicationLinkButton from "../_components/VisiblePublicationLinkButton";
import MediaLibraryPickerModal, {
  type MediaLibraryPickerItem,
} from "../_components/MediaLibraryPickerModal";
import MediaOptimizerModal, {
  type MediaOptimizerItem,
} from "../_components/MediaOptimizerModal";
import {
  MEDIA_LIBRARY_EMAIL_TARGET_BYTES,
  getMediaLibraryOptimizationRequirements,
} from "@/lib/mediaLibraryOptimizationPolicy";
import {
  CLASSIC_ONLY_INSTAGRAM_PUBLICATION_PREFERENCES,
  getEnabledInstagramPublicationPlacements,
  isInstagramPublicationPlacementEnabled,
  normalizeInstagramPublicationPreferences,
  type InstagramPublicationPlacement,
  type InstagramPublicationPreferences,
} from "@/lib/instagramPublicationPreferences";
import {
  CLASSIC_ONLY_FACEBOOK_PUBLICATION_PREFERENCES,
  getEnabledFacebookPublicationPlacements,
  isFacebookPublicationPlacementEnabled,
  normalizeFacebookPublicationPreferences,
  type FacebookPublicationPlacement,
  type FacebookPublicationPreferences,
} from "@/lib/facebookPublicationPreferences";
import {
  isInrAgentMetaChannel,
  readInrAgentPublicationSelection,
  type InrAgentPublicationPlacement,
} from "@/lib/inrAgentPublicationPlacement";
import { readInrAgentPinterestBoardSelection } from "@/lib/inrAgentPinterestBoard";
import { readInrAgentPublicationSoundtrack, readInrAgentPublicationSoundtrackStart, applyInrAgentPublicationSoundtrack, canConfigureInrAgentPublicationSoundtrack, isInrAgentPublicationSoundtrackLocked } from "@/lib/inrAgentPublicationSoundtrack";
import { getMetaMusicPreviewDuration } from "@/lib/metaImageMotionTiming";
import { createInrAgentPublicationSoundtrackSaveQueue, type InrAgentPublicationSoundtrackSaveQueue } from "@/lib/inrAgentPublicationSoundtrackSaveQueue";
import MediaSoundtrackSelector from "../_components/MediaSoundtrackSelector";
import { PUBLISH_CHANNEL_IDENTITY } from "../booster/publier/components/publishChannelIdentity";
import {
  readPinterestBoardUiCache,
  writePinterestBoardUiCache,
  type PinterestUiBoard,
} from "@/lib/pinterestUiSessionCache";
import {
  buildBoosterWhatsAppUrl,
  getBoosterWhatsAppPhoneFromUrl,
} from "@/lib/boosterWhatsappCta";
import {
  UNIVERSAL_MEDIA_VIDEO_EXTENSIONS,
  UNIVERSAL_MEDIA_VIDEO_MIME_TYPES,
  detectUniversalUploadMediaType,
  getUniversalMediaContentType,
} from "@/lib/mediaUploadPolicy";
import { containsForbiddenXUrl, X_FORBIDDEN_URL_ERROR } from "@/lib/xChannel";
import {
  buildPreferredCtaPatch,
  getLocalizedCtaModeHelp,
  getLocalizedPreferredCtaLabel,
  getLocalizedWebsiteSourceLabelForChannel,
  getPreferredCtaChoiceFromPost,
  getCtaModeForPreferredChoice,
  getPreferredCtaOptionsForChannel,
  getWebsiteUrlForChannel,
  normalizeBoosterAiLanguage,
  normalizeBoosterPreferredCta,
  normalizeVideoAdaptationMode,
  normalizeVideoFormat,
  type BoosterCtaDefaults,
  type BoosterCtaMode,
  type BoosterPreferredCta,
  type ChannelKey as BoosterChannelKey,
  type ChannelPost as BoosterChannelPost,
} from "../booster/publier/publishModal.shared";
import { normalizeAiChannelCtaMap } from "@/lib/aiChannelCtaPreferences";
import { buildCtaTextForChannel, getCtaPhone } from "@/lib/boosterCta";
import {
  INR_AGENT_PUBLICATION_IDEA_INITIAL_ITEMS,
  INR_AGENT_PUBLICATION_IDEA_MAX_LENGTH,
  inrAgentPublicationIdeaFieldCount,
  normalizeInrAgentPublicationIdeas,
} from "@/lib/inrAgentSettings";
import {
  createInrAgentTiktokValidationSession,
  resolveReusableInrAgentTiktokSettings,
  type InrAgentTiktokCreatorInfo,
  type InrAgentTiktokValidationSession,
} from "@/lib/inrAgentTiktokValidationSession";
import {
  effectiveInrAgentMonthDays,
  inrAgentMonthlyDateCount,
  normalizeInrAgentMonthDays,
} from "@/lib/inrAgentMonthSchedule";
import { isStandardAgentAutomationKey } from "@/lib/standardAgentPolicy";
import { getInrAgentPublicationOptionAccess, isInrAgentHighPublicationFrequency } from "@/lib/inrAgentAdminPublishPolicy";
import { useDashboardEdition, useDashboardSubscriptionEdition } from "../_components/DashboardEditionProvider";
import LocalMediaUploadChoice from "../_components/LocalMediaUploadChoice";
import styles from "./agent.module.css";
import dashboardStyles from "../dashboard.module.css";
import { useAgentCampaignRecipients } from "./_hooks/useAgentCampaignRecipients";
import { useAgentResponsiveUi } from "./_hooks/useAgentResponsiveUi";
import {
  useAgentRuntimeData,
} from "./_hooks/useAgentRuntimeData";
import { useAgentRichTextEditors } from "./_hooks/useAgentRichTextEditors";
import { useAgentAutomationController } from "./_hooks/useAgentAutomationController";
import { useAgentManualCredits } from "./_hooks/useAgentManualCredits";
import { useScheduledStudioCredits } from "./_hooks/useScheduledStudioCredits";
import {
  INSTANT_PUBLICATION_PREPARATION_ID,
  buildPublicationViewerItems,
  nextPublicationViewerId,
} from "./_lib/agent.publication-carousel";
import { useAgentActionExecution } from "./_hooks/useAgentActionExecution";
import AgentFeedbackModals from "./_components/AgentFeedbackModals";
import {
  AgentScheduleModal,
  AttachmentModal,
  CampaignDraftConfirmModal,
  CampaignEditChoiceModal,
  MailAccountEditModal,
  PublishEditChoiceModal,
  RecipientsPreviewModal,
  ValidationChoiceModal,
} from "./_components/AgentActionModals";
import {
  CampaignMailTextModal,
  RecipientsPickerModal,
} from "./_components/AgentCampaignEditors";

import {
  AutomationIcon,
  AutomationSettingsIcon,
  CalendarMetaIcon,
  DownloadActionIcon,
  ImageMetaIcon,
  TextMetaIcon,
  NavigationChevronIcon,
  PencilActionIcon,
  RefuseActionIcon,
  SaveActionIcon,
  SendPlaneIcon,
  ShieldLineIcon,
  SparkSettingsIcon,
  ValidateActionIcon,
  renderRichInlineText,
} from "./_components/AgentVisuals";
import type {
  AutomationKey,
  ChannelKey,
  PublishMediaMutation,
  AutomationConfig,
  AgentPreparedAction,
  AgentMediaLibraryItem,
  CampaignAttachmentRef,
  AgentMailAccount,
  CampaignMailPreview,
  AgentScheduledAction,
  ScheduledActionEditSession,
  ScheduleOnlyEditState,
  AutomationScheduleEditState,
  AgentConfirmDialogState,
  ScheduleListItem,
} from "./_lib/agent.types";

type AgentMediaOptimizerRequest = {
  source:
    | { kind: "file"; file: File }
    | { kind: "library"; item: MediaOptimizerItem };
  destination: "publish" | "campaign";
};

type PendingAgentTiktokValidation = (
  | { kind: "run_now" }
  | { kind: "confirm_existing_plan" }
  | { kind: "save_existing_edit" }
  | { kind: "review" }
  | { kind: "channel_selection"; channels: ChannelKey[]; confirmPending?: boolean }
  | {
      kind: "schedule";
      selections: PublishScheduleSelection[];
      immediateChannels: BoosterChannelKey[];
    }) & { actionId?: string; reviewSignature?: string | null };

type AgentTiktokPublicationReview = {
  signature: string;
  session: InrAgentTiktokValidationSession;
};

function agentTiktokReviewSignature(action: AgentPreparedAction | null, channels: ChannelKey[]) {
  if (!action) return null;
  return JSON.stringify({
    id: action.id, updatedAt: action.updatedAt, title: action.title,
    summary: action.summary, previewText: action.previewText,
    payload: action.payload, imageAssets: action.imageAssets,
    channels: [...channels].sort(),
  });
}

function agentTiktokReviewCandidate(args: {
  signature: string | null;
  review?: AgentTiktokPublicationReview;
  session: InrAgentTiktokValidationSession | null;
}) {
  if (!args.signature) return null;
  // A changed publication must be reviewed again, even when session reuse was enabled.
  if (args.review) return args.review.signature === args.signature ? args.review.session : null;
  return args.session;
}
import {
  AGENT_MEDIA_MAX_IMAGE_BYTES,
  AGENT_MEDIA_MAX_VIDEO_BYTES,
  channelOrder,
  channelOptions,
  statsRubriqueOptions,
  pendingActionStatuses,
  weekDays,
  hourOptions,
  settingsOptions,
  automations,
  apiToDay,
  AGENT_RICH_TEXT_EDITOR_STYLE,
} from "./_lib/agent.config";

import {
  toggleItem,
  firstSafeString,
  asRecord,
  isInrAgentEditorialPreparationRunning,
  isInrAgentEditorialPreparationWaitingForCron,
  inrAgentEditorialPreparationState,
} from "./_lib/agent.utils";
import {
  mediaPatchFromLibraryItem,
  readAgentApiJson,
  readAgentMediaFileInfo,
} from "./_lib/agent.publish-media-foundations";
import {
  orderChannels,
  toggleChannelItem,
  boosterDisplayKeyFromAgentChannel,
  boosterChannelKeyFromAgentChannel,
  normalizeAgentCtaMode,
  connectedChannelsForAutomation,
  dayOffsetLabel,
  normalizeConfigScheduleSlots,
  normalizeConfigMonthScheduleSlots,
  settingsToConfigs,
} from "./_lib/agent.settings";
import {
  extractImageAsset,
  imageAssetUrl,
  imageAssetAlt,
  extractChannelPreview,
  isPublishPreparedAction,
  publishPostParagraphs,
  channelRequiresVideo,
  channelSupportsHashtags,
  extractPublishMediaPreview,
  getPublishMediaRecord,
  getMediaVideoSettingsRecord,
  extractPublishMediaAdaptationPreview,
  extractPublishCtaLine,
} from "./_lib/agent.publish-preview";
import {
  previewParagraphs,
  isCampaignAutomationKey,
  normalizeCampaignAttachmentRefs,
  recipientsForAction,
  extractCampaignMailPreview,
  channelsForAction,
  targetThemesLabel,
  recipientsCountForAction,
} from "./_lib/agent.campaign-preview";
import {
  formatActionDate,
  statsReportsFromActions,
  formatDateTimeLabel,
  formatMiniDateLabel,
  formatReportDateLabel,
} from "./_lib/agent.reports";
import {
  isScheduledSimpleMailAction,
  isScheduledStatsAction,
  preparedActionDirtySignature,
  scheduledAutomationKey,
  scheduledActionToPreparedAction,
  updateScheduledEditPublishText,
  planScheduledEditPublishMedia,
  updateScheduledEditPublishMedia,
  updateScheduledEditPublishPlacement,
  updateScheduledEditPinterestBoard,
  updateScheduledEditCampaign,
  scheduledEditUpdateFromAction,
  computeNextOccurrence,
} from "./_lib/agent.schedule";
import { buildAgentScheduleItems } from "./_lib/agent.schedule-items";
import { publicationValidationState, publicationReviewStates, publicationChannelReviewState, countPublicationValidationStates, filterPublicationsByValidation, type PublicationValidationFilters } from "./_lib/agent.publication-validation";
import { inrAgentPublicationFailureMessageKey, inrAgentPublicationFailurePublicCode } from "@/lib/inrAgentPublicationFailureMessage";
import AgentPublicationNavigation from "./_components/AgentPublicationNavigation";
import {
  hasPublicationSchedulePassed,
  isHiddenRefusedPublication,
  canReopenPublicationValidation,
  nextPublicationVisibilityRefreshDelay,
} from "./_lib/agent.publication-visibility";
import {
  agentActionStatusLabel,
  agentActionTypeLabel,
  agentAutomationSettingsTitle,
  agentAutomationTitle,
  agentChannelLabel,
  agentConnectedChannelMessage,
  agentContentKindLabel,
  agentFrequencyLabel,
  agentPublicationFrequencyLabel,
  agentMediaStatusLabel,
  agentSourceLabel,
  agentThemeLabel,
  agentThemeListLabel,
  agentToolLabel,
  agentValidationLabel,
  agentWeekdayLabel,
  type AgentTranslator,
} from "./_lib/agent.i18n";

// Only locally translated scheduling advice can skip the generic error fallback.
class PublicationScheduleValidationError extends Error {
  static localizedMessage(error: unknown) {
    return error instanceof PublicationScheduleValidationError ? error.message : undefined;
  }
}

function agentXPostContainsForbiddenUrl(post: {
  title?: unknown;
  body?: unknown;
  cta?: unknown;
  ctaUrl?: unknown;
  hashtags?: unknown;
}) {
  const hashtags = Array.isArray(post.hashtags)
    ? post.hashtags.join(" ")
    : post.hashtags;
  return [post.title, post.body, post.cta, post.ctaUrl, hashtags].some(
    containsForbiddenXUrl
  );
}

const AGENT_VIDEO_OPTIMIZER_ACCEPT = [
  ...UNIVERSAL_MEDIA_VIDEO_MIME_TYPES,
  ...UNIVERSAL_MEDIA_VIDEO_EXTENSIONS.map((extension) => `.${extension}`),
].join(",");

function publicationFailureMessage(action: AgentPreparedAction | null, locale: string, translate?: (key: string) => string) {
  if (!action || (action.status !== "failed" && !["failed", "retry", "scheduling_retry"].includes(inrAgentEditorialPreparationState(action) || ""))) return null;
  if (inrAgentEditorialPreparationState(action) === "retry" && action.lastError === "Le média est en cours de finalisation ou de récupération. Les fichiers déjà créés sont conservés.") return null;
  const schedulingErrorKey = action.lastError === "TikTok attend la validation de ses paramètres avant programmation."
    ? "publication_scheduling_tiktok_review"
    : action.lastError === "Cette publication attend une validation manuelle."
    ? "publication_scheduling_permission_review"
    : action.lastError === "Un canal sélectionné est vide ou attend sa validation."
    ? "publication_scheduling_channel_review"
    : null;
  if (schedulingErrorKey && translate) return translate(schedulingErrorKey);
  const preparationErrorKey = inrAgentPublicationFailureMessageKey(action.lastError);
  if (preparationErrorKey && translate) return translate(preparationErrorKey);
  const mediaCode = inrAgentPublicationFailurePublicCode(action.lastError);
  if (mediaCode) return getLocalizedAiMediaGenerationErrorMessage(mediaCode, locale);
  // This reviewed public sentence is already returned by prepare-publish.
  // Unknown diagnostics still go through the strict, localized error boundary.
  const publicMediaPreparationFailure = action.lastError ===
    "Le média de cette publication n’a pas pu être préparé. Réessayez dans quelques instants.";
  return getLocalizedErrorMessage(action.lastError, locale, undefined, {
    allowUnknownMessage: publicMediaPreparationFailure,
  });
}

function PublicationFailureNotice({ message }: { message: string | null }) {
  return message ? (
    <p className={styles.publishTextUrlError} role="alert">{message}</p>
  ) : null;
}

function isAgentActionAwaitingValidation(action: AgentPreparedAction | null) {
  if (!action) return false;
  if (
    action.validationRequired === false ||
    action.executionPolicy === "automatic_after_settings"
  ) {
    return false;
  }
  const editorialPlan = asRecord(action.payload?.editorialPlan);
  return (
    pendingActionStatuses.has(action.status) ||
    (action.status === "draft" && editorialPlan?.state === "ready")
  );
}

function isRobotPlannedPublication(
  action: AgentPreparedAction | null | undefined
) {
  return Boolean(
    action &&
      action.automationKey === "publish" &&
      action.actionType === "publication" &&
      action.targetTool === "booster" &&
      action.validationRequired === true &&
      action.executionPolicy === "manual_validation" &&
      action.scheduledFor &&
      (asRecord(action.payload?.editorialPlan) || inrAgentPublicationNeedsRevisionReview(action.payload))
  );
}

function isPublicationCarouselAction(
  action: AgentPreparedAction,
  nowTimestamp: number
) {
  if (
    action.automationKey !== "publish" ||
    action.actionType !== "publication"
  ) {
    return false;
  }
  if (hasPublicationSchedulePassed(action, nowTimestamp) || isHiddenRefusedPublication(action, nowTimestamp)) return false;
  const editorialPlan = asRecord(action.payload?.editorialPlan);
  if (editorialPlan && action.status !== "cancelled") return true;
  if (isAgentActionAwaitingValidation(action)) return true;
  if (
    ["validated", "scheduled", "completed", "refused"].includes(action.status)
  ) {
    return true;
  }
  return Boolean(
    action.validatedAt && ["executing", "failed"].includes(action.status)
  );
}

function publicationActionTime(action: AgentPreparedAction) {
  const timestamp = new Date(
    action.scheduledFor ||
      action.preparedAt ||
      action.updatedAt ||
      action.createdAt ||
      0
  ).getTime();
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function publicationActionSortGroup(action: AgentPreparedAction) {
  if (isAgentActionAwaitingValidation(action)) return 0;
  if (
    asRecord(action.payload?.editorialPlan) &&
    !["validated", "scheduled", "completed", "refused"].includes(action.status)
  ) {
    return 1;
  }
  return 2;
}

function AgentWorkingIndicator({
  title,
  progress,
}: {
  title: string;
  progress?: number | null;
}) {
  const normalizedProgress =
    typeof progress === "number"
      ? Math.min(100, Math.max(0, Math.round(progress)))
      : null;

  return (
    <span
      className={styles.robotWorkingSpinner}
      data-publication-spinner
      role="progressbar"
      aria-label={title}
      aria-valuenow={normalizedProgress ?? undefined}
    >
      {normalizedProgress !== null ? (
        <b className={styles.robotWorkingProgress}>{normalizedProgress}%</b>
      ) : null}
    </span>
  );
}

type AgentClientProps = { workspace?: InrAgentWorkspace };

export default function AgentClient({ workspace = "publications" }: AgentClientProps) {
  const edition = useDashboardEdition();
  const { activeAccountId } = useDashboardViewerAccess();
  if (edition === "basic" && workspace !== "publications") return <AgentCampaignAccess />;
  if (edition === "standard" && workspace === "campaigns") return <AgentCampaignAccess />;
  return <AgentWorkspaceMessages workspace={workspace}><AgentWorkspaceClient key={`${workspace}:${edition}:${activeAccountId}`} workspace={workspace} manualPlanningOnly={edition === "basic"} /></AgentWorkspaceMessages>;
}

function AgentWorkspaceClient({ workspace, manualPlanningOnly = false }: { workspace: InrAgentWorkspace; manualPlanningOnly?: boolean }) {
  const { metaPilotEnabled, premiumSocialAccess, xChannelAccess, snapchatAccess, activeAccountId, actorUserId, viewerIsAdmin } = useDashboardViewerAccess();
  const i18nT = useTranslations("agent");
  const mediaT = useTranslations("media");
  const boosterT = useTranslations("booster");
  const boosterRuntimeT = boosterT as unknown as (
    key: string,
    values?: Record<string, string | number>
  ) => string;
  const locale = useLocale();
  const runtimeT = i18nT as unknown as AgentTranslator;
  const router = useRouter();
  const standardMode = useDashboardEdition() === "standard" || manualPlanningOnly;
  const visibleAutomations = useMemo(
    () => (standardMode
        ? automations.filter((automation) => isStandardAgentAutomationKey(automation.key))
        : automations).filter((automation) => isAutomationInAgentWorkspace(workspace, automation.key)).map((automation) => ({ ...automation, availableChannels: automation.availableChannels.filter((channel) => isMetaPilotChannelVisible(channel, metaPilotEnabled, premiumSocialAccess, xChannelAccess, snapchatAccess)), availableThemes: automation.availableThemes.filter((theme) => isMetaPilotChannelVisible(theme, metaPilotEnabled, premiumSocialAccess, xChannelAccess, snapchatAccess)) })),
    [standardMode, metaPilotEnabled, premiumSocialAccess, xChannelAccess, snapchatAccess, workspace]
  );
  const {
    agentSettings,
    serverPublicationOptionAccess,
    setAgentSettings,
    configs,
    setConfigs,
    settingsRevisionRef,
    agentConnectedChannels,
    connectedChannelsAccountId,
    connectedChannelsLoadState,
    loadState,
    hasCachedSettings,
    retrySettings,
    initialManualCredits,
    checkOpeningCredits,
    saveState,
    setSaveState,
    setTableMissing,
    notice,
    setNotice,
    actions,
    setActions,
    historyPublications,
    scheduledActions,
    setScheduledActions,
    setScheduledActionsTableMissing,
    actionsLoadState,
    refreshPlanning,
    refreshActions,
    refreshScheduledActions,
    refreshAssistantData,
    showNotice,
  } = useAgentRuntimeData({ standardMode, manualPlanningOnly });
  const [publicationVisibilityNow, setPublicationVisibilityNow] = useState(0);
  const { isMobileHeader } = useAgentResponsiveUi();
  const [selectedKey, setSelectedKey] = useState<AutomationKey>(INR_AGENT_WORKSPACES[workspace].initialAutomation);
  const [selectedPreparedActionId, setSelectedPreparedActionId] = useState<
    string | null
  >(null);
  const [publicationRestoreState, setPublicationRestoreState] = useState<"idle" | "saving">("idle");
  const [editorialRestoreError, setEditorialRestoreError] = useState<{ id: string; version: string | null | undefined; message: string } | null>(null);
  const publicationRestoreInFlightRef = useRef(false);
  const [publicationStatusFilters, setPublicationStatusFilters] = useState<PublicationValidationFilters>({ validated: true, pending: true, creating: true, failed: true, refused: true });
  const publicationSwipeStartRef = useRef<{
    x: number;
    y: number;
  } | null>(null);
  const [settingsKey, setSettingsKey] = useState<AutomationKey | null>(null);
  const [agentReferenceBusy, setAgentReferenceBusy] = useState(false);
  const [publicationIdeasOpen, setPublicationIdeasOpen] = useState(false);
  const [editedIdeas, setPublicationIdeasDraft] = useState<string[] | null>(null);
  // An early open must follow the live settings until the first edit.
  const publicationIdeasDraft = editedIdeas ?? configs.publish.publicationIdeas;
  const [publicationIdeasSaveState, setPublicationIdeasSaveState] = useState<
    "idle" | "saving"
  >("idle");
  const [publicationIdeaVoiceIndex, setPublicationIdeaVoiceIndex] = useState<
    number | null
  >(null);
  const [publicationIdeaStates, setPublicationIdeaStates] = useState<
    Record<string, { status: "active" | "disabled" | "used"; reserved_action_id: string | null; order_key: number }>
  >({});
  const [publicationIdeaToggleBusy, setPublicationIdeaToggleBusy] = useState<string | null>(null);
  const [draggedPublicationIdea, setDraggedPublicationIdea] = useState<string | null>(null);
  const [publicationIdeaDropTarget, setPublicationIdeaDropTarget] = useState<string | null>(null);
  const [agentConfirmDialog, setAgentConfirmDialog] =
    useState<AgentConfirmDialogState>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(manualPlanningOnly);
  const [scheduledEditSession, setScheduledEditSession] =
    useState<ScheduledActionEditSession | null>(null);
  const scheduledEditBatchOwnerRef = useRef({});
  const scheduledEditorScopeRef = useRef({ activeAccountId, actorUserId, session: scheduledEditSession });
  useLayoutEffect(() => { scheduledEditorScopeRef.current = { activeAccountId, actorUserId, session: scheduledEditSession }; }, [activeAccountId, actorUserId, scheduledEditSession]);
  const scheduledEditorOpenVersion = useRef(0);
  useLayoutEffect(() => () => { scheduledEditorOpenVersion.current += 1; }, [activeAccountId, actorUserId, scheduleOpen]);
  const [scheduleOnlyEdit, setScheduleOnlyEdit] =
    useState<ScheduleOnlyEditState | null>(null);
  const [scheduleOnlyEditError, setScheduleOnlyEditError] = useState<
    string | null
  >(null);
  const [automationScheduleEdit, setAutomationScheduleEdit] =
    useState<AutomationScheduleEditState | null>(null);
  const [automationScheduleEditError, setAutomationScheduleEditError] =
    useState<string | null>(null);
  const [scheduleMutationState, setScheduleMutationState] = useState<
    "idle" | "saving"
  >("idle");
  const [validationChoiceOpen, setValidationChoiceOpen] = useState(false);
  const [validationScheduleOpen, setValidationScheduleOpen] = useState(false);
  const [validationScheduleState, setValidationScheduleState] = useState<
    "idle" | "saving"
  >("idle");
  const [tiktokSettingsOpen, setTiktokSettingsOpen] = useState(false);
  const [pendingTiktokValidation, setPendingTiktokValidation] =
    useState<PendingAgentTiktokValidation | null>(null);
  const [tiktokValidationSession, setTiktokValidationSession] =
    useState<InrAgentTiktokValidationSession | null>(null);
  const [tiktokPublicationReviews, setTiktokPublicationReviews] = useState<
    Record<string, AgentTiktokPublicationReview>
  >({});
  const tiktokReviewSignatureRef = useRef<string | null>(null);
  const [tiktokSessionCheckState, setTiktokSessionCheckState] = useState<
    "idle" | "checking"
  >("idle");
  const tiktokSessionCheckInFlightRef = useRef(false);
  const [
    pendingImmediateAgentPublishAfterSchedule,
    setPendingImmediateAgentPublishAfterSchedule,
  ] = useState<{
    action: AgentPreparedAction;
    actionId: string;
    channels: BoosterChannelKey[];
    tiktokPublicationSettings?: TiktokPublicationSettings | null;
  } | null>(null);
  const [selectedChannelByAction, setSelectedChannelByAction] = useState<
    Record<string, ChannelKey>
  >({});
  const [selectedChannelByAutomation, setSelectedChannelByAutomation] =
    useState<Partial<Record<AutomationKey, ChannelKey>>>({});
  const [campaignEditOpen, setCampaignEditOpen] = useState(false);
  const [publishEditChoiceOpen, setPublishEditChoiceOpen] = useState(false);
  const [mailTextEditOpen, setMailTextEditOpen] = useState(false);
  const [attachmentPreviewOpen, setAttachmentPreviewOpen] = useState(false);
  const [campaignDraftConfirmOpen, setCampaignDraftConfirmOpen] =
    useState(false);
  const [campaignTextDraft, setCampaignTextDraft] = useState({
    subject: "",
    body: "",
    html: "",
  });
  const [campaignSaveState, setCampaignSaveState] = useState<"idle" | "saving">(
    "idle"
  );
  const [campaignDraftSaveState, setCampaignDraftSaveState] = useState<
    "idle" | "saving"
  >("idle");
  const [recipientsPreviewOpen, setRecipientsPreviewOpen] = useState(false);
  const [mailAccountEditOpen, setMailAccountEditOpen] = useState(false);
  const [mailAccounts, setMailAccounts] = useState<AgentMailAccount[]>([]);
  const [mailAccountsLoading, setMailAccountsLoading] = useState(false);
  const [selectedMailAccountId, setSelectedMailAccountId] = useState("");
  const [attachmentUploadState, setAttachmentUploadState] = useState<
    "idle" | "saving"
  >("idle");
  const [campaignMediaLibraryPickerOpen, setCampaignMediaLibraryPickerOpen] =
    useState(false);
  const [publishMediaPreviewOpen, setPublishMediaPreviewOpen] = useState(false);
  const [publishMediaActiveIndex, setPublishMediaActiveIndex] = useState(0);
  const [publishMediaLibraryPickerOpen, setPublishMediaLibraryPickerOpen] =
    useState(false);
  const [publishMediaUploadState, setPublishMediaUploadState] = useState<
    "idle" | "saving"
  >("idle");
  const [publishMediaApplyFeedback, setPublishMediaApplyFeedback] = useState<{
    scope: string;
    removed?: boolean;
    tone: "success" | "info" | "error";
    message: string;
    skipped?: string;
  } | null>(null);
  const [mediaOptimizerRequest, setMediaOptimizerRequest] =
    useState<AgentMediaOptimizerRequest | null>(null);
  const [mediaOptimizerQueue, setMediaOptimizerQueue] = useState<
    AgentMediaOptimizerRequest[]
  >([]);
  const [mediaOptimizerCompleted, setMediaOptimizerCompleted] = useState(false);
  const [publishEditOpen, setPublishEditOpen] = useState(false);
  const [publishTextDraft, setPublishTextDraft] = useState({
    channel: "" as ChannelKey | "",
    title: "",
    body: "",
    cta: "",
    ctaMode: "none" as BoosterCtaMode,
    ctaUrl: "",
    ctaPhone: "",
    ctaAction: "",
    hashtags: "",
  });
  const publishTextDraftHasForbiddenXUrl =
    publishTextDraft.channel === "x" &&
    agentXPostContainsForbiddenUrl(publishTextDraft);
  const [publishCtaDefaults, setPublishCtaDefaults] =
    useState<BoosterCtaDefaults | null>(null);
  const [instagramPublicationPreferences, setInstagramPublicationPreferences] =
    useState<InstagramPublicationPreferences>(
      CLASSIC_ONLY_INSTAGRAM_PUBLICATION_PREFERENCES
    );
  const [facebookPublicationPreferences, setFacebookPublicationPreferences] =
    useState<FacebookPublicationPreferences>(
      CLASSIC_ONLY_FACEBOOK_PUBLICATION_PREFERENCES
    );
  const [threadsPublicationPreferences, setThreadsPublicationPreferences] = useState<ThreadsPublicationPreferences>(CLASSIC_ONLY_THREADS_PUBLICATION_PREFERENCES);
  const [savingDailymotionAudience, setSavingDailymotionAudience] = useState(false);
  const [savingSnapchatMode, setSavingSnapchatMode] = useState(false);
  const [threadsModeSaveState, setThreadsModeSaveState] = useState<"idle" | "saving">("idle");
  const [publishPlacementSaveState, setPublishPlacementSaveState] = useState<
    "idle" | "saving"
  >("idle");
  const [publishSoundtrackDrafts, setPublishSoundtrackDrafts] = useState<Record<string, { id: string | null; startMs: number }>>({});
  const publishSoundtrackVersionsRef = useRef(new Map<string, number>());
  const publishSoundtrackQueuesRef = useRef(new Map<string, InrAgentPublicationSoundtrackSaveQueue>());
  const publishSoundtrackSavedActionsRef = useRef(new Map<string, AgentPreparedAction>());
  const initialPinterestBoardCache = useMemo(
    () => readPinterestBoardUiCache(),
    []
  );
  const [pinterestBoards, setPinterestBoards] = useState<PinterestUiBoard[]>(
    () => initialPinterestBoardCache?.boards || []
  );
  const [pinterestDefaultBoardId, setPinterestDefaultBoardId] = useState(
    () => initialPinterestBoardCache?.defaultBoardId || ""
  );
  const [pinterestBoardsLoading, setPinterestBoardsLoading] = useState(false);
  const [pinterestBoardsError, setPinterestBoardsError] = useState("");
  const [pinterestBoardSaveState, setPinterestBoardSaveState] = useState<
    "idle" | "saving"
  >("idle");
  const [publishSaveState, setPublishSaveState] = useState<"idle" | "saving">(
    "idle"
  );
  const [publishChannelSelectionSaving, setPublishChannelSelectionSaving] = useState(false);
  const [publicationChannelPreparing, setPublicationChannelPreparing] = useState<ChannelKey | null>(null);
  const publishChannelSelectionBusy = useRef(false);
  const regenerationInFlight = useRef<string | null>(null);
  const [mediaRecovery, setMediaRecovery] = useState<{
    actionId: string;
    channel: ChannelKey;
    scope: "channel" | "publication";
    token: string;
    expiresAt: number;
  } | null>(null);
  const [publishRegeneration, setPublishRegeneration] = useState<{
    actionId: string;
    kind: "content" | "media";
    channel: ChannelKey;
    scope: "channel" | "publication";
  } | null>(null);

  const {
    publishBodyEditorRef,
    publishEmojiSelectionRef,
    saveRichEditorSelection,
    applyPublishTextFormat,
    insertPublishEmoji,
  } = useAgentRichTextEditors({
    setCampaignTextDraft,
    setPublishTextDraft,
  });

  useEffect(() => {
    let timeoutId: number | null = null;

    const refreshPublicationVisibility = () => {
      const nowTimestamp = Date.now();
      setPublicationVisibilityNow(nowTimestamp);
      const nextDelay = nextPublicationVisibilityRefreshDelay(
        actions.filter(
          (action) =>
            action.automationKey === "publish" &&
            action.actionType === "publication"
        ),
        nowTimestamp
      );
      if (nextDelay !== null) {
        timeoutId = window.setTimeout(refreshPublicationVisibility, nextDelay);
      }
    };

    refreshPublicationVisibility();
    return () => {
      if (timeoutId !== null) window.clearTimeout(timeoutId);
    };
  }, [actions]);

  useEffect(() => {
    let alive = true;

    async function loadPublishCtaDefaults() {
      try {
        const response = await fetch("/api/booster/cta-defaults", {
          cache: "no-store",
        });
        if (!response.ok) return;
        const payload = await response.json().catch(() => ({}));
        if (!alive) return;
        setPublishCtaDefaults({
          preferredWebsiteUrl: String(
            payload?.preferredWebsiteUrl || ""
          ).trim(),
          preferredWebsiteLabel: String(
            payload?.preferredWebsiteLabel || ""
          ).trim(),
          siteWebUrl: String(payload?.siteWebUrl || "").trim(),
          phone: String(payload?.phone || "").trim(),
          preferredCta: normalizeBoosterPreferredCta(payload?.preferredCta),
          aiLanguage: normalizeBoosterAiLanguage(payload?.aiLanguage),
          channelCtas: normalizeAiChannelCtaMap(payload?.channelCtas),
        });
      } catch {
        // La modale reste utilisable sans valeurs par défaut.
      }
    }

    loadPublishCtaDefaults();
    const handleAiConfigurationUpdated = () => loadPublishCtaDefaults();
    window.addEventListener(
      "inrcy:ai-configuration-updated",
      handleAiConfigurationUpdated
    );
    return () => {
      alive = false;
      window.removeEventListener(
        "inrcy:ai-configuration-updated",
        handleAiConfigurationUpdated
      );
    };
  }, []);

  useEffect(() => {
    let alive = true;

    async function loadMetaPublicationPreferences() {
      const [instagramResult, facebookResult] = await Promise.allSettled([
        fetch("/api/integrations/instagram/publication-preferences", {
          cache: "no-store",
        }),
        fetch("/api/integrations/facebook/publication-preferences", {
          cache: "no-store",
        }),
      ]);
      if (!alive) return;

      if (instagramResult.status === "fulfilled" && instagramResult.value.ok) {
        const payload = await instagramResult.value.json().catch(() => ({}));
        if (alive) {
          setInstagramPublicationPreferences(
            normalizeInstagramPublicationPreferences(payload?.preferences)
          );
        }
      }
      if (facebookResult.status === "fulfilled" && facebookResult.value.ok) {
        const payload = await facebookResult.value.json().catch(() => ({}));
        if (alive) {
          setFacebookPublicationPreferences(
            normalizeFacebookPublicationPreferences(payload?.preferences)
          );
        }
      }
    }

    loadMetaPublicationPreferences().catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [metaPilotEnabled]);

  useEffect(() => {
    let alive = true;
    setThreadsPublicationPreferences(CLASSIC_ONLY_THREADS_PUBLICATION_PREFERENCES);
    if (!metaPilotEnabled || connectedChannelsAccountId !== activeAccountId || connectedChannelsLoadState !== "ready" || !agentConnectedChannels?.threads) return;
    async function loadThreadsPublicationPreferences() {
      const response = await fetch("/api/integrations/threads/publication-preferences", { cache: "no-store" });
      if (!alive || !response.ok) return;
      const payload = await response.json().catch(() => ({}));
      if (alive) setThreadsPublicationPreferences(normalizeThreadsPublicationPreferences(payload?.preferences));
    }
    loadThreadsPublicationPreferences().catch(() => undefined);
    return () => { alive = false; };
  }, [activeAccountId, metaPilotEnabled, connectedChannelsAccountId, connectedChannelsLoadState, agentConnectedChannels?.threads]);

  const pendingActionsByAutomation = useMemo(() => {
    return actions.reduce<Record<AutomationKey, number>>(
      (acc, action) => {
        if (
          action.automationKey &&
          isAgentActionAwaitingValidation(action) &&
          !(
            action.automationKey === "publish" &&
            hasPublicationSchedulePassed(action, publicationVisibilityNow)
          )
        ) {
          acc[action.automationKey] += 1;
        }
        return acc;
      },
      { publish: 0, grow: 0, loyalty: 0, stats: 0 }
    );
  }, [actions, publicationVisibilityNow]);

  const manualCredits = useAgentManualCredits(JSON.stringify([agentSettings, actions.map(action => action.id), saveState]), !manualPlanningOnly, initialManualCredits);
  const workspaceMounted = useRef(false);
  useEffect(() => {
    workspaceMounted.current = true;
    return () => { workspaceMounted.current = false; };
  }, []);
  const manualCreditHelp = !manualCredits.availability
    ? i18nT("manual_credits_checking")
    : !manualCredits.availability.ready
      ? i18nT("manual_credits_unavailable")
      : !manualCredits.availability.allowed
        ? `${i18nT("manual_credits_insufficient")} — ${i18nT("manual_credits_insufficient_help")}` : "";

  const {
    prepareActionState,
    prepareProgress,
    testNowKey,
    instantPublicationPreparing,
    prepareNowConfirm,
    setPrepareNowConfirm,
    settingsPlanImpact,
    setSettingsPlanImpact,
    updateConfig,
    updateConfigFrequency,
    updateConfigScheduleSlot,
    updateConfigMonthDay,
    updateConfigMonthScheduleSlot,
    persistSettings,
    saveSettings: saveAutomationSettings,
    setAutomationEnabled,
    confirmEditorialPlanSettings: confirmPlanSettings,
    testAutomationNow,
    confirmPrepareNowReplacement,
  } = useAgentAutomationController({
    agentSettings,
    setAgentSettings,
    configs,
    setConfigs,
    settingsRevisionRef,
    agentConnectedChannels,
    connectedChannelsLoadState,
    loadState,
    saveState,
    setSaveState,
    setTableMissing,
    setNotice,
    setSettingsKey,
    pendingActionsByAutomation,
    setActions,
    refreshActions,
    setSelectedKey,
    selectedPreparedActionId,
    setSelectedPreparedActionId,
    showNotice,
    checkManualPublishCredits: async () => {
      const latest = loadState === "loading" ? await checkOpeningCredits() : await manualCredits.refresh();
      if (!workspaceMounted.current) return false;
      if (!latest?.ready || !latest.allowed) {
        showNotice(i18nT(latest?.ready ? "manual_credits_insufficient_help" : "manual_credits_unavailable"));
        return false;
      }
      return true;
    },
  });

  const instantPublishPreparationInProgress = instantPublicationPreparing;
  const isInstantPublicationPreview =
    instantPublishPreparationInProgress &&
    selectedKey === "publish" &&
    selectedPreparedActionId === INSTANT_PUBLICATION_PREPARATION_ID &&
    !scheduledEditSession && publicationStatusFilters.creating;

  const allPublicationCarouselActions = useMemo(
    () =>
      actions
        .filter((action) =>
          isPublicationCarouselAction(action, publicationVisibilityNow)
        )
        .sort((left, right) => {
          const leftGroup = publicationActionSortGroup(left);
          const rightGroup = publicationActionSortGroup(right);
          if (leftGroup !== rightGroup) return leftGroup - rightGroup;
          const delta =
            publicationActionTime(left) - publicationActionTime(right);
          return leftGroup < 2 ? delta : -delta;
        }),
    [actions, publicationVisibilityNow]
  );

  const publicationStatusCounts = useMemo(() => {
    const counts = countPublicationValidationStates(allPublicationCarouselActions, publicationVisibilityNow, snapchatAccess);
    if (instantPublishPreparationInProgress) counts.creating++;
    return counts;
  }, [allPublicationCarouselActions, publicationVisibilityNow, instantPublishPreparationInProgress, snapchatAccess]);
  const publicationCarouselActions = useMemo(
    () => filterPublicationsByValidation(allPublicationCarouselActions, publicationStatusFilters, publicationVisibilityNow, snapchatAccess),
    [allPublicationCarouselActions, publicationStatusFilters, publicationVisibilityNow, snapchatAccess],
  );

  const selectedPreparedActionFromActions = useMemo(() => {
    if (selectedKey === "publish") {
      if (isInstantPublicationPreview) return null;
      const explicitlySelectedPublication = actions.find(
        (action) =>
          action.id === selectedPreparedActionId &&
          action.automationKey === "publish" &&
          action.actionType === "publication" &&
          publicationReviewStates(action, publicationVisibilityNow, snapchatAccess).some(state => publicationStatusFilters[state]) &&
          !isHiddenRefusedPublication(action, publicationVisibilityNow)
      );
      return (
        explicitlySelectedPublication ??
        publicationCarouselActions.find(
          (action) => action.id === selectedPreparedActionId
        ) ??
        publicationCarouselActions.find(isAgentActionAwaitingValidation) ??
        publicationCarouselActions[0] ??
        null
      );
    }

    const isSelectable = (action: AgentPreparedAction) =>
      isAgentActionAwaitingValidation(action);
    return (
      actions.find(
        (action) =>
          action.id === selectedPreparedActionId &&
          action.automationKey === selectedKey &&
          isSelectable(action)
      ) ??
      actions.find(
        (action) => action.automationKey === selectedKey && isSelectable(action)
      ) ??
      null
    );
  }, [
    actions,
    publicationCarouselActions,
    publicationStatusFilters,
    publicationVisibilityNow,
    snapchatAccess,
    isInstantPublicationPreview,
    selectedKey,
    selectedPreparedActionId,
  ]);

  const selectedPreparedAction =
    scheduledEditSession?.action ?? selectedPreparedActionFromActions;
  const selectedEditorialPlan = asRecord(
    selectedPreparedAction?.payload?.editorialPlan
  );
  const scheduledEditDirty = Boolean(scheduledEditSession?.dirty);

  const selected = useMemo(
    () =>
      visibleAutomations.find((automation) => automation.key === selectedKey) ??
      visibleAutomations[0],
    [selectedKey, visibleAutomations]
  );

  const selectedPublicationValidationState = publicationValidationState(
    selectedPreparedAction
  );
  // Regeneration replaces one revision of the whole publication, even for
  // a single channel. Keep the lock on that source when browsing other posts.
  const selectedPublicationActionId = scheduledEditSession
    ? firstSafeString(selectedPreparedAction?.payload.sourceActionId,
        asRecord(selectedPreparedAction?.payload.publishPayload)?.inrAgentActionId)
    : selectedPreparedAction?.id;
  const selectedPublicationRegenerating = Boolean(publishRegeneration && publishRegeneration.actionId === selectedPublicationActionId);
  const visiblePublicationId = useRef(selectedPublicationActionId);
  useLayoutEffect(() => { visiblePublicationId.current = selectedPublicationActionId; }, [selectedPublicationActionId]);
  const canEditPublicationSoundtrack = isAgentActionAwaitingValidation(
    selectedPreparedAction
  ) && publishPlacementSaveState !== "saving" && !publishChannelSelectionSaving
    && publishSaveState !== "saving" && publishMediaUploadState !== "saving"
    && campaignDraftSaveState !== "saving" && validationScheduleState !== "saving" && !selectedPublicationRegenerating;
  const canReviewSelectedAction = isAgentActionAwaitingValidation(selectedPreparedAction)
    && !selectedPublicationRegenerating && publishPlacementSaveState !== "saving" && !publishChannelSelectionSaving;
  const canEditSelectedPublication = canReviseInrAgentPublication(selectedPreparedAction)
    && !selectedPublicationRegenerating && publishPlacementSaveState !== "saving" && !publishChannelSelectionSaving;
  const canRestoreEditorialPreparation = !manualPlanningOnly && !scheduledEditSession
    && canReviewCorrectedEditorialPreparation(selectedPreparedAction, publicationVisibilityNow);
  const canRegenerateSelectedPublication = !manualPlanningOnly && canEditSelectedPublication && !scheduledEditDirty
    && publishSaveState !== "saving" && publishMediaUploadState !== "saving"
    && validationScheduleState !== "saving" && !publicationChannelPreparing
    && Boolean(selectedPublicationActionId) && tiktokSessionCheckState !== "checking"
    && !savingDailymotionAudience && !savingSnapchatMode && threadsModeSaveState !== "saving"
    && pinterestBoardSaveState !== "saving" && campaignDraftSaveState !== "saving"
    && scheduleMutationState !== "saving" && publicationRestoreState !== "saving";
  const publicationViewerActions = buildPublicationViewerItems(
    publicationCarouselActions,
    selectedKey === "publish" ? selectedPreparedAction : null,
    instantPublishPreparationInProgress && publicationStatusFilters.creating,
  );
  const noMatchingPublications = selectedKey === "publish" && !scheduledEditSession && !isInstantPublicationPreview && !publicationCarouselActions.length && (allPublicationCarouselActions.length > 0 || Object.values(publicationStatusFilters).some(value => !value));
  const selectedPublicationIndex = publicationViewerActions.findIndex(
    (item) => item.id === (isInstantPublicationPreview
      ? INSTANT_PUBLICATION_PREPARATION_ID
      : selectedPreparedAction?.id),
  );
  const canNavigatePublications =
    selected.key === "publish" &&
    !scheduledEditSession &&
    tiktokSessionCheckState !== "checking" && publicationRestoreState !== "saving" &&
    publicationViewerActions.length > 1;

  function movePublication(offset: number) {
    if (!canNavigatePublications || tiktokSessionCheckInFlightRef.current)
      return;
    const nextId = nextPublicationViewerId(
      publicationViewerActions,
      isInstantPublicationPreview ? INSTANT_PUBLICATION_PREPARATION_ID : selectedPreparedAction?.id ?? null,
      offset,
    );
    if (!nextId) return;
    setSelectedPreparedActionId(nextId);
    setPublishMediaActiveIndex(0);
  }

  function startPublicationSwipe(event: ReactTouchEvent<HTMLElement>) {
    const touch = event.touches[0];
    if (!touch || event.touches.length !== 1) return;
    publicationSwipeStartRef.current = { x: touch.clientX, y: touch.clientY };
  }

  function finishPublicationSwipe(event: ReactTouchEvent<HTMLElement>) {
    const start = publicationSwipeStartRef.current;
    publicationSwipeStartRef.current = null;
    const touch = event.changedTouches[0];
    if (!start || !touch || !canNavigatePublications) return;
    const deltaX = touch.clientX - start.x;
    const deltaY = touch.clientY - start.y;
    if (Math.abs(deltaX) < 48 || Math.abs(deltaX) <= Math.abs(deltaY) * 1.2) {
      return;
    }
    movePublication(deltaX < 0 ? 1 : -1);
  }

  const settingsAutomation = useMemo(
    () =>
      visibleAutomations.find((automation) => automation.key === (publicationIdeasOpen ? "publish" : settingsKey)) ??
      null,
    [publicationIdeasOpen, settingsKey, visibleAutomations]
  );
  const settingsAvailableThemes = useMemo(
    () =>
      settingsAutomation?.availableThemes.filter(
        (theme) =>
          !(
            standardMode &&
            settingsAutomation.key === "stats" &&
            theme === "Mails"
          )
      ) ?? [],
    [settingsAutomation, standardMode]
  );

  const upcomingScheduleItems = useMemo<ScheduleListItem[]>(() => {
    const items = buildAgentScheduleItems({
      snapchatAccess,
      actions,
      historyPublications,
      scheduledActions,
      visibleAutomations: manualPlanningOnly ? [] : visibleAutomations,
      configs,
      connectedChannels: agentConnectedChannels,
      locale,
      translate: runtimeT,
      timezone: agentSettings.timezone,
    });
    const manualAutomations = new Map(scheduledActions.map((action) => [
      action.id, scheduledActionToPreparedAction(action, snapchatAccess)?.automationKey ?? scheduledAutomationKey(action),
    ]));
    return filterAgentWorkspaceSchedule(workspace, items, manualAutomations);
  }, [
    workspace,
    snapchatAccess,
    manualPlanningOnly,
    actions,
    historyPublications,
    agentConnectedChannels,
    configs,
    locale,
    runtimeT,
    scheduledActions,
    visibleAutomations,
    agentSettings.timezone,
  ]);

  const selectedConfig = configs[selected.key];
  const selectedAvailableChannels = useMemo(
    () => connectedChannelsForAutomation(selected, agentConnectedChannels),
    [agentConnectedChannels, selected]
  );
  const settingsConfig = settingsAutomation ? configs[settingsAutomation.key] : null;
  const settingsPublicationMediaMix = initialInrAgentPublicationMediaMix(settingsConfig ?? {});
  const saveSettings = () => {
    const publish = settingsAutomation?.key === "publish";
    const changed = publish && JSON.stringify(settingsConfig) !== JSON.stringify(settingsToConfigs(agentSettings).publish);
    // Reopening the pending draft and saving without edits must not advance its cutover.
    if (publish && !changed && agentSettings.automations.publish.metadata.pendingEditorialSettings) {
      setSettingsKey(null);
      return;
    }
    return saveAutomationSettings(publish && settingsConfig?.publicationMediaMix ? settingsPublicationMediaMix : undefined, changed);
  };
  const settingsVideoEnabled = settingsConfig?.publicationMediaMix
    ? settingsPublicationMediaMix.video8s > 0
    : Boolean(settingsConfig?.publicationMediaTypes.video);
  const settingsPublicationIdeaFieldCount = publicationIdeasOpen
    ? inrAgentPublicationIdeaFieldCount(publicationIdeasDraft)
    : 0;
  const settingsPublicationIdeaVoiceBusy = publicationIdeaVoiceIndex !== null;
  const savedPublicationIdeas = normalizeInrAgentPublicationIdeas(
    agentSettings.automations.publish.metadata?.publicationIdeas,
  );
  const settingsPublicationIdeaEntries = Array.from(
    { length: settingsPublicationIdeaFieldCount },
    (_, index) => ({ index, value: publicationIdeasDraft[index] || "" }),
  ).sort((left, right) => {
    const leftOrder = publicationIdeaStates[left.value]?.order_key;
    const rightOrder = publicationIdeaStates[right.value]?.order_key;
    if (typeof leftOrder === "number" && typeof rightOrder === "number") {
      return leftOrder - rightOrder || left.index - right.index;
    }
    if (typeof leftOrder === "number") return -1;
    if (typeof rightOrder === "number") return 1;
    return left.index - right.index;
  });
  const savedPublicationIdeaOrder = Array.from(new Set(settingsPublicationIdeaEntries
    .map((entry) => entry.value)
    .filter((value) => value.trim() && savedPublicationIdeas.includes(value) && publicationIdeaStates[value])));
  const updateSettingsPublicationIdea = (index: number, nextValue: string) => {
    if (!publicationIdeasOpen) return;
    const publicationIdeas = Array.from(
      { length: settingsPublicationIdeaFieldCount },
      (_, ideaIndex) => publicationIdeasDraft[ideaIndex] || ""
    );
    publicationIdeas[index] = nextValue.slice(
      0,
      INR_AGENT_PUBLICATION_IDEA_MAX_LENGTH
    );
    setPublicationIdeasDraft(publicationIdeas);
  };
  const resetSettingsPublicationIdeas = () => {
    if (!publicationIdeasOpen) return;
    setPublicationIdeasDraft(Array.from(
      { length: INR_AGENT_PUBLICATION_IDEA_INITIAL_ITEMS },
      () => "",
    ));
  };
  async function savePublicationIdeas() {
    if (loadState !== "ready" || publicationIdeasSaveState === "saving") return;
    setPublicationIdeasSaveState("saving");
    try {
      const response = await fetch("/api/agent/publication-ideas", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ publicationIdeas: publicationIdeasDraft }),
      });
      const payload = await response.json().catch(() => null) as {
        publicationIdeas?: string[];
        states?: Array<{ idea_text: string; status: "active" | "disabled" | "used"; reserved_action_id: string | null; order_key: number }>;
        error?: string;
      } | null;
      if (!response.ok || !payload?.publicationIdeas || !payload.states) {
        throw new Error(getLocalizedErrorMessage(payload, locale, i18nT("publication_ideas_save_failed")));
      }
      const savedIdeas = payload.publicationIdeas;
      setPublicationIdeasDraft(savedIdeas);
      setPublicationIdeaStates(Object.fromEntries(
        payload.states.map((state) => [state.idea_text, state]),
      ));
      setAgentSettings((current) => ({
        ...current,
        automations: {
          ...current.automations,
          publish: {
            ...current.automations.publish,
            metadata: { ...current.automations.publish.metadata, publicationIdeas: savedIdeas },
          },
        },
      }));
      setConfigs((current) => ({
        ...current,
        publish: { ...current.publish, publicationIdeas: savedIdeas },
      }));
      await refreshActions(true);
      showNotice(i18nT("publication_ideas_saved"));
    } catch (error) {
      showNotice(getLocalizedErrorMessage(error, locale, i18nT("publication_ideas_save_failed")));
    } finally {
      setPublicationIdeasSaveState("idle");
    }
  }
  const settingsMonthlyDateCount = settingsConfig
    ? inrAgentMonthlyDateCount(settingsConfig.frequency)
    : 0;
  const subscriptionEdition = useDashboardSubscriptionEdition();
  const [dailyOptionAccess, setDailyOptionAccess] = useState<{ accountId: string; actorUserId: string; max: 1 | 2 | 3; paidUntil: string | null } | null>(null);
  const publicationOptionAccess = serverPublicationOptionAccess ?? getInrAgentPublicationOptionAccess(subscriptionEdition, viewerIsAdmin);
  const settingsMaxPublicationsPerDay = subscriptionEdition === "premium" && dailyOptionAccess?.accountId === activeAccountId && dailyOptionAccess.actorUserId === actorUserId
    ? dailyOptionAccess.max === 3 && (!dailyOptionAccess.paidUntil || Date.parse(dailyOptionAccess.paidUntil) <= Date.now()) ? 2 : dailyOptionAccess.max
    : publicationOptionAccess.maxPublicationsPerDay ?? (publicationOptionAccess.highFrequency ? 2 : 1);
  const settingsPublishDaily = settingsAutomation?.key === "publish" && publicationOptionAccess.highFrequency && settingsConfig?.frequency ===
    settingsOptions.publish.frequency.find((option) => option.value === "daily")?.label;
  const settingsPublishWithoutApproval = settingsAutomation?.key === "publish" && publicationOptionAccess.automaticPublish && settingsConfig?.validation ===
    settingsOptions.publish.validation.find((option) => option.value === "admin_automatic_publish")?.label;
  const settingsMonthDays = settingsConfig
    ? normalizeInrAgentMonthDays(
        settingsConfig.monthDays,
        settingsConfig.frequency
      )
    : [];
  const settingsAvailableChannels = useMemo(
    () =>
      settingsAutomation
        ? connectedChannelsForAutomation(
            settingsAutomation,
            agentConnectedChannels
          )
        : [],
    [agentConnectedChannels, settingsAutomation]
  );

  useEffect(() => {
    setPublicationIdeaVoiceIndex(null);
    setDraggedPublicationIdea(null);
    setPublicationIdeaDropTarget(null);
  }, [settingsKey, publicationIdeasOpen]);
  useEffect(() => {
    if (!publicationIdeasOpen) return;
    const controller = new AbortController();
    void fetch("/api/agent/publication-ideas", { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(i18nT("publication_ideas_load_failed"));
        return response.json() as Promise<{
          states?: Array<{ idea_text: string; status: "active" | "disabled" | "used"; reserved_action_id: string | null; order_key: number }>;
        }>;
      })
      .then((payload) => {
        if (controller.signal.aborted) return;
        setPublicationIdeaStates(Object.fromEntries(
          (payload.states || []).map((state) => [state.idea_text, state]),
        ));
      })
      .catch((error) => {
        if (!controller.signal.aborted) console.warn("[inr-agent] publication idea states", error);
      });
    return () => controller.abort();
  }, [publicationIdeasOpen, agentSettings.automations.publish.metadata?.publicationIdeas, i18nT]);

  async function togglePublicationIdea(ideaText: string, active: boolean) {
    if (publicationIdeaToggleBusy) return;
    setPublicationIdeaToggleBusy(ideaText);
    try {
      const response = await fetch("/api/agent/publication-ideas", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ideaText, active }),
      });
      const payload = await response.json().catch(() => null) as {
        state?: { idea_text: string; status: "active" | "disabled" | "used"; reserved_action_id: string | null; order_key: number };
        error?: string;
        code?: string;
      } | null;
      if (!response.ok || !payload?.state) {
        throw new Error(payload?.code === "INR_AGENT_IDEA_NOT_SAVED"
          ? i18nT("publication_idea_not_saved")
          : payload?.code === "INR_AGENT_IDEA_INVALID"
            ? i18nT("publication_idea_invalid")
            : i18nT("publication_idea_update_failed"));
      }
      setPublicationIdeaStates((current) => ({
        ...current,
        [ideaText]: payload.state!,
      }));
      await refreshActions(true);
    } catch (error) {
      showNotice(getLocalizedErrorMessage(error, locale, i18nT("publication_idea_update_failed")));
    } finally {
      setPublicationIdeaToggleBusy(null);
    }
  }
  async function reorderPublicationIdeas(ideaTexts: string[]) {
    if (publicationIdeaToggleBusy || ideaTexts.length !== savedPublicationIdeaOrder.length) return;
    setPublicationIdeaToggleBusy("reorder");
    try {
      const response = await fetch("/api/agent/publication-ideas", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ideaTexts }),
      });
      const payload = await response.json().catch(() => null) as {
        states?: Array<{ idea_text: string; status: "active" | "disabled" | "used"; reserved_action_id: string | null; order_key: number }>;
      } | null;
      if (!response.ok || !payload?.states) {
        throw new Error(i18nT("publication_idea_reorder_failed"));
      }
      setPublicationIdeaStates(Object.fromEntries(
        payload.states.map((state) => [state.idea_text, state]),
      ));
    } catch (error) {
      showNotice(getLocalizedErrorMessage(error, locale, i18nT("publication_idea_reorder_failed")));
    } finally {
      setPublicationIdeaToggleBusy(null);
      setDraggedPublicationIdea(null);
      setPublicationIdeaDropTarget(null);
    }
  }
  function movePublicationIdea(ideaText: string, targetIndex: number) {
    const sourceIndex = savedPublicationIdeaOrder.indexOf(ideaText);
    if (sourceIndex < 0 || targetIndex < 0 || targetIndex >= savedPublicationIdeaOrder.length || sourceIndex === targetIndex) return;
    const nextOrder = [...savedPublicationIdeaOrder];
    nextOrder.splice(sourceIndex, 1);
    nextOrder.splice(targetIndex, 0, ideaText);
    void reorderPublicationIdeas(nextOrder);
  }
  const settingsDisplayedChannels = useMemo(
    () =>
      (settingsAutomation?.availableChannels ?? []).filter(
        (channel) =>
          channel !== "pinterest" ||
          settingsAvailableChannels.includes("pinterest") ||
          settingsConfig?.channels.includes("pinterest")
      ),
    [settingsAutomation, settingsAvailableChannels, settingsConfig?.channels]
  );
  const settingsNoConnectedChannelBlock = Boolean(
    settingsAutomation &&
      settingsAutomation.key !== "stats" &&
      settingsAutomation.availableChannels.length > 0 &&
      connectedChannelsLoadState === "ready" &&
      settingsAvailableChannels.length === 0
  );
  const settingsConnectedChannelMessage = settingsNoConnectedChannelBlock
    ? settingsAutomation
      ? agentConnectedChannelMessage(settingsAutomation.key, runtimeT)
      : ""
    : "";
  const hasPreparedAction = Boolean(selectedPreparedAction);
  const preparedImage = selectedPreparedAction
    ? extractImageAsset(selectedPreparedAction)
    : null;
  const preparedImageUrl = imageAssetUrl(preparedImage);
  const selectedConfigChannels = useMemo(
    () => orderChannels(selectedConfig.channels, selectedAvailableChannels),
    [selectedAvailableChannels, selectedConfig.channels]
  );
  const isPublishView = selected.key === "publish";
  const selectedScheduledExecution = asRecord(selectedPreparedAction?.payload?.scheduledExecution);
  const linkedScheduledActionIds = Array.isArray(selectedScheduledExecution?.scheduledActionIds)
    ? selectedScheduledExecution.scheduledActionIds.map(String)
    : [];
  const displayedPublicationScheduleItem = isPublishView && selectedPreparedAction?.scheduledFor
    ? upcomingScheduleItems.find((item) =>
        item.editable && item.scheduledAtIso && item.automationKey === "publish" && (
          item.source === "editorial" && item.preparedActionId === selectedPreparedAction.id ||
          item.source === "manual" && (
            item.scheduledActionId === scheduledEditSession?.scheduledAction.id ||
            item.preparedActionId === selectedPreparedAction.id ||
            linkedScheduledActionIds.includes(item.scheduledActionId || "")
          )
        ),
      ) || null
    : null;
  const preparedChannels = useMemo(
    () =>
      selectedPreparedAction
        ? orderChannels(
            channelsForAction(isPublishView ? { ...selectedPreparedAction, targetChannels: preparedInrAgentPublicationChannels(selectedPreparedAction.payload, selectedPreparedAction.targetChannels) } : selectedPreparedAction, selectedConfigChannels),
            selectedAvailableChannels
          )
        : [],
    [selectedAvailableChannels, selectedPreparedAction, selectedConfigChannels, isPublishView]
  );
  const pendingPublicationChannels = useMemo(() => pendingInrAgentPublicationChannels(selectedPreparedAction?.payload, snapchatAccess).map(key => apiChannelToUi[key]).filter((key): key is ChannelKey => Boolean(key)), [selectedPreparedAction?.payload, snapchatAccess]);
  const unvalidatedPublicationChannels = unvalidatedInrAgentPublicationChannels(selectedPreparedAction?.payload, snapchatAccess);
  const selectedPublishChannels = useMemo(() => selectedInrAgentPublicationChannels(selectedPreparedAction?.payload, preparedChannels, snapchatAccess).map(key => apiChannelToUi[key]).filter((key): key is ChannelKey => Boolean(key)), [selectedPreparedAction?.payload, preparedChannels, snapchatAccess]);
  const libraryPolicy = inrAgentPublicationVideoPolicy(selectedPreparedAction?.payload);
  const libraryExcluded = libraryPolicy.disabledChannels.map(key => apiChannelToUi[key]).filter((key): key is ChannelKey => Boolean(key));
  const publicationPreviewChannels = useMemo(() => {
    const channels = orderChannels([...new Set([...preparedChannels, ...pendingPublicationChannels])], selectedAvailableChannels);
    if (!isPublishView || scheduledEditSession || Object.values(publicationStatusFilters).every(Boolean)) return channels;
    return channels.filter(channel => {
      const state = publicationChannelReviewState(selectedPreparedAction, boosterChannelKeyFromAgentChannel(channel), publicationVisibilityNow, snapchatAccess);
      return Boolean(state && publicationStatusFilters[state] && selectedPublishChannels.includes(channel));
    });
  }, [isPublishView, scheduledEditSession, preparedChannels, pendingPublicationChannels, selectedAvailableChannels, selectedPublishChannels, selectedPreparedAction, publicationStatusFilters, publicationVisibilityNow, snapchatAccess]);
  const canEditPublicationChannels = Boolean(selectedPreparedAction && !selectedPublicationRegenerating && !publishChannelSelectionSaving && ["prepared", "pending_validation", "pending", "draft", "validated", "scheduled"].includes(selectedPreparedAction.status));
  const selectablePreviewChannels = isInstantPublicationPreview
    ? []
    : hasPreparedAction
    ? publicationPreviewChannels
    : selectedConfigChannels;
  const displayChannels = isPublishView
    ? connectedChannelsLoadState === "ready" ? selectedAvailableChannels : []
    : hasPreparedAction
    ? preparedChannels
    : loadState === "loading" && !hasCachedSettings
    ? []
    : selectedConfigChannels;
  const previewNavigationChannels = isPublishView
    ? selectablePreviewChannels
    : displayChannels.length > 0
    ? displayChannels
    : selectedConfigChannels;
  const selectedStatsRubriques =
    selected.key === "stats" && (loadState === "ready" || hasCachedSettings)
      ? selectedConfig.themes.filter(
          (theme) =>
            Boolean(statsRubriqueOptions[theme]) &&
            !(standardMode && theme === "Mails")
        )
      : [];
  const placeholderPreviewChannels = !selectedPreparedAction
    ? previewNavigationChannels
    : [];
  const selectedAutomationChannel = selectedChannelByAutomation[selected.key];
  const activePreviewChannel = isInstantPublicationPreview
    ? null
    : selectedPreparedAction
    ? publicationPreviewChannels.includes(
        selectedChannelByAction[selectedPreparedAction.id] as ChannelKey
      )
      ? selectedChannelByAction[selectedPreparedAction.id]
      : publicationPreviewChannels[0] ?? null
    : placeholderPreviewChannels.includes(
        selectedAutomationChannel as ChannelKey
      )
    ? (selectedAutomationChannel as ChannelKey)
    : placeholderPreviewChannels[0] ?? null;
  const activePublicationChannelEmpty = Boolean(isPublishView && activePreviewChannel && pendingPublicationChannels.includes(activePreviewChannel));
  const activePublicationReviewState = isInstantPublicationPreview ? "creating"
    : publicationChannelReviewState(selectedPreparedAction, activePreviewChannel && boosterChannelKeyFromAgentChannel(activePreviewChannel), publicationVisibilityNow, snapchatAccess);
  const automaticTiktokReview = activePreviewChannel === "tiktok" && activePublicationReviewState === "pending"
    && (selectedPreparedAction?.executionPolicy === "automatic_after_settings" || selectedPreparedAction?.validationRequired === false);
  const canConfirmAdditionalChannels = canEditPublicationChannels && activePublicationReviewState === "pending"
    && (automaticTiktokReview || Boolean(activePreviewChannel && unvalidatedPublicationChannels.includes(boosterChannelKeyFromAgentChannel(activePreviewChannel))))
    && !pendingPublicationChannels.length;
  const activePreviewChannelLabel = isInstantPublicationPreview
    ? "—"
    : activePreviewChannel
    ? agentChannelLabel(activePreviewChannel, runtimeT)
    : i18nT("preview_label");
  const preparedChannelPreview = selectedPreparedAction
    ? extractChannelPreview(selectedPreparedAction, activePreviewChannel)
    : null;
  const preparedParagraphs = previewParagraphs(
    preparedChannelPreview?.body || selectedPreparedAction?.summary || ""
  );
  const publishMediaPreview = isPublishView
    ? extractPublishMediaPreview(
        selectedPreparedAction,
        activePreviewChannel,
        publishMediaActiveIndex
      )
    : null;
  const selectedPublicationUsesTiktok = Boolean(
    isPublishView && selectedPublishChannels.includes("tiktok")
  );
  const tiktokPublishPreview = preparedChannels.includes("tiktok")
    ? extractChannelPreview(selectedPreparedAction!, "tiktok")
    : null;
  const tiktokPublishMediaPreview = preparedChannels.includes("tiktok")
    ? extractPublishMediaPreview(selectedPreparedAction, "tiktok")
    : null;
  const tiktokPublishMediaType: "video" | "images" =
    tiktokPublishMediaPreview?.kind === "video" ? "video" : "images";
  const tiktokPublishMediaRecord = preparedChannels.includes("tiktok")
    ? getPublishMediaRecord(selectedPreparedAction, "tiktok")
    : null;
  const tiktokPublishVideoDurationSeconds =
    Number(
      tiktokPublishMediaRecord?.duration ||
        tiktokPublishMediaRecord?.duration_seconds ||
        0
    ) || null;
  const tiktokCurrentReviewSignature = agentTiktokReviewSignature(selectedPreparedAction, selectedPublishChannels);
  const tiktokCurrentReview = selectedPreparedAction ? tiktokPublicationReviews[selectedPreparedAction.id] : undefined;
  const tiktokReviewCurrent = Boolean(tiktokCurrentReview
    && tiktokCurrentReview.signature === tiktokCurrentReviewSignature
    && tiktokCurrentReview.session.expiresAt > Date.now());
  useEffect(() => {
    tiktokReviewSignatureRef.current = tiktokCurrentReviewSignature;
  }, [tiktokCurrentReviewSignature]);
  const activeMetaPublicationChannel = isInrAgentMetaChannel(
    activePreviewChannel
  )
    ? activePreviewChannel
    : null;
  const publishPlacementSelection =
    selectedPreparedAction && activeMetaPublicationChannel
      ? readInrAgentPublicationSelection(
          selectedPreparedAction.payload,
          activeMetaPublicationChannel
        )
      : {
          version: 2 as const,
          primaryPlacement: "classic" as const,
          includeStory: false,
          placements: ["classic" as const],
        };
  const publishPlacement: InrAgentPublicationPlacement =
    publishPlacementSelection.primaryPlacement;
  const publishIncludeStory = publishPlacementSelection.includeStory;
  const publishContentFormat = publishPlacement === "story" ? "story"
    : publishIncludeStory ? `${publishPlacement}_story` : publishPlacement;
  const publishSoundtrackDraftKey = `${selectedPreparedAction?.id || ""}:${activeMetaPublicationChannel || ""}`;
  const publishSoundtrackId = Object.hasOwn(publishSoundtrackDrafts, publishSoundtrackDraftKey)
    ? publishSoundtrackDrafts[publishSoundtrackDraftKey].id
    : activeMetaPublicationChannel
      ? readInrAgentPublicationSoundtrack(selectedPreparedAction?.payload, activeMetaPublicationChannel) : null;
  const publishSoundtrackStartMs = publishSoundtrackDrafts[publishSoundtrackDraftKey]?.startMs ??
    (activeMetaPublicationChannel ? readInrAgentPublicationSoundtrackStart(selectedPreparedAction?.payload, activeMetaPublicationChannel) : 0);
  const publishSoundtrackEligible = Boolean(activeMetaPublicationChannel &&
    canConfigureInrAgentPublicationSoundtrack(selectedPreparedAction?.payload, activeMetaPublicationChannel));
  const publishSoundtrackLocked = Boolean(activeMetaPublicationChannel &&
    isInrAgentPublicationSoundtrackLocked(selectedPreparedAction?.payload, activeMetaPublicationChannel));
  const publishPlacementOptions: InrAgentPublicationPlacement[] =
    activeMetaPublicationChannel === "instagram"
      ? getEnabledInstagramPublicationPlacements(
          instagramPublicationPreferences
        )
      : activeMetaPublicationChannel === "facebook"
      ? getEnabledFacebookPublicationPlacements(facebookPublicationPreferences)
      : ["classic"];
  const publishStoryOptionEnabled =
    activeMetaPublicationChannel === "instagram"
      ? instagramPublicationPreferences.storiesEnabled
      : activeMetaPublicationChannel === "facebook"
        ? facebookPublicationPreferences.storiesEnabled
        : false;
  const publishMediaOnly = Boolean(
    activeMetaPublicationChannel && publishPlacement === "story"
  );
  const activeDailymotionAudience = readDailymotionAudience(selectedPreparedAction?.payload);
  const activeSnapchatMode = readSnapchatMode(selectedPreparedAction?.payload);
  const draftReview = reviewSocialCaption(publishTextDraft.channel,
    { ...publishTextDraft, hashtags: publishTextDraft.hashtags.split(/[\s,;]+/).filter(Boolean) },
    { websiteUrl: publishCtaDefaults?.siteWebUrl, phone: publishCtaDefaults?.phone }, activeSnapchatMode);
  const activeThreadsPublicationMode = readInrAgentThreadsPublicationSettings(selectedPreparedAction?.payload).mode;
  const activeThreadsGhost = activePreviewChannel === "threads" && activeThreadsPublicationMode === "ghost";
  const threadsModeEnabled = isThreadsPublicationModeEnabled(activeThreadsPublicationMode, threadsPublicationPreferences);
  const savedPinterestBoard = selectedPreparedAction
    ? readInrAgentPinterestBoardSelection(selectedPreparedAction.payload)
    : null;
  const activePinterestBoardId =
    savedPinterestBoard?.boardId || pinterestDefaultBoardId;

  useEffect(() => {
    if (!isPublishView || activePreviewChannel !== "pinterest") return;
    let cancelled = false;
    setPinterestBoardsLoading(true);
    setPinterestBoardsError("");
    void fetch("/api/integrations/pinterest/boards", { cache: "no-store" })
      .then(async (response) => {
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || !payload?.ok) {
          throw new Error(
            String(
              payload?.error || boosterRuntimeT("pinterest_boards_load_failed")
            )
          );
        }
        const boards = (Array.isArray(payload.boards) ? payload.boards : [])
          .map((value: unknown): PinterestUiBoard | null => {
            const record = asRecord(value);
            const id = String(record?.id || "").trim();
            if (!id) return null;
            return {
              id,
              name:
                String(record?.name || "Tableau Pinterest").trim() ||
                "Tableau Pinterest",
            };
          })
          .filter((value: PinterestUiBoard | null): value is PinterestUiBoard =>
            Boolean(value)
          );
        if (cancelled) return;
        const defaultBoardId = String(payload.defaultBoardId || "").trim();
        setPinterestBoards(boards);
        setPinterestDefaultBoardId(defaultBoardId);
        writePinterestBoardUiCache(boards, defaultBoardId);
      })
      .catch((error) => {
        if (!cancelled) {
          setPinterestBoardsError(
            getLocalizedErrorMessage(error, locale, boosterRuntimeT("pinterest_boards_load_failed"))
          );
        }
      })
      .finally(() => {
        if (!cancelled) setPinterestBoardsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activePreviewChannel, boosterRuntimeT, isPublishView, locale]);
  const publishHasUsableMedia = Boolean(
    publishMediaPreview?.kind === "image" ||
      publishMediaPreview?.kind === "video"
  );
  const publishBoosterChannel =
    boosterChannelKeyFromAgentChannel(activePreviewChannel);
  const publishImageMaxCount =
    getPublicationMaxImageCountForChannel(publishBoosterChannel);
  const publishImageCount =
    publishMediaPreview?.kind === "image" ? publishMediaPreview.count : 0;
  const publishImageLimitReached = publishImageMaxCount > 0 && publishImageCount >= publishImageMaxCount;
  const publishMediaAdaptationPreview = isPublishView
    ? extractPublishMediaAdaptationPreview(
        selectedPreparedAction,
        activePreviewChannel
      )
    : null;
  const publishMediaRetouchLabel =
    publishMediaPreview?.kind === "video"
      ? mediaT("ai_generator_studio_tab_retouch")
      : i18nT(
          publishMediaPreview?.kind === "image" ? "adapt_image" : "adapt_media"
        );
  const publishMediaRetouchIcon =
    publishMediaPreview?.kind === "video"
      ? "🎞️"
      : publishMediaPreview?.kind === "image"
      ? "🪄"
      : "✨";
  // The visible gallery filters unreadable legacy records before indexing.
  // Copy the exact visible item rather than indexing the unfiltered records again.
  const currentPublishMediaRecord =
    publishMediaPreview?.items[publishMediaPreview.activeIndex]?.record ?? null;
  const publishMediaApplyScope = JSON.stringify([
    actorUserId, activeAccountId, selectedPreparedAction?.id, activePreviewChannel,
    publishMediaPreview?.activeIndex,
    firstSafeString(currentPublishMediaRecord?.id, currentPublishMediaRecord?.storagePath,
      currentPublishMediaRecord?.storage_path, currentPublishMediaRecord?.url),
  ]);
  const publishMediaApplyDisabledReason = publishMediaUploadState === "saving"
    ? i18nT("media_apply_saving")
    : !canEditSelectedPublication
      ? i18nT("media_apply_locked")
      : !currentPublishMediaRecord
        ? i18nT("media_apply_missing")
        : preparedChannels.length < 2
          ? i18nT("media_apply_single_channel")
          : null;
  // After removal the gallery points to another item, or is empty.
  const publishMediaRemovalScope = JSON.stringify([
    actorUserId, activeAccountId, selectedPreparedAction?.id, activePreviewChannel,
  ]);
  const visiblePublishMediaApplyFeedback =
    publishMediaApplyFeedback?.scope === (publishMediaApplyFeedback?.removed ? publishMediaRemovalScope : publishMediaApplyScope)
      ? publishMediaApplyFeedback : null;
  const pendingRemoval = useRef<string | null>(null);
  useEffect(() => {
    pendingRemoval.current = null;
  }, [publishMediaApplyScope, publishMediaPreviewOpen, canEditSelectedPublication]);

  const publishParagraphs = isPublishView
    ? publishPostParagraphs(
        preparedChannelPreview?.body || (activePreviewChannel === "snapchat" || activePreviewChannel === "dailymotion" ? "" : selectedPreparedAction?.summary) || ""
      )
    : [];
  const publishHasText = Boolean(
    isPublishView &&
      (preparedChannelPreview?.title || preparedChannelPreview?.body)
  );
  const reviewIssues = useMemo(() => {
    const action = selectedPreparedAction;
    if (!isPublishView || !action || (!canRestoreEditorialPreparation &&
      !(action.status === "pending_validation" && selectedEditorialPlan?.manualReview === true))) return [];
    return selectedPublishChannels.map(channel => ({
      channel, issue: editorialChannelIssue(action.payload, boosterChannelKeyFromAgentChannel(channel), activeAccountId || ""),
    })).filter(item => item.issue);
  }, [activeAccountId, canRestoreEditorialPreparation, isPublishView, selectedEditorialPlan, selectedPreparedAction, selectedPublishChannels]);
  const reviewHint = reviewIssues.length ? i18nT(
    reviewIssues.every(item => item.issue === "media") ? "publication_review_media_missing"
      : reviewIssues.every(item => item.issue === "text") ? "publication_review_text_missing"
      : "publication_preparation_incomplete",
    { channels: reviewIssues.length === selectedPublishChannels.length && reviewIssues.length > 1
      ? i18nT("media_all_channels") : reviewIssues.map(item => agentChannelLabel(item.channel, runtimeT)).join(", ") }
  ) : null;
  const publishFailureMessage = !isPublishView ? null
    : editorialRestoreError && editorialRestoreError.id === selectedPreparedAction?.id && editorialRestoreError.version === selectedPreparedAction.updatedAt
    ? editorialRestoreError.message
    : reviewHint || (canRestoreEditorialPreparation ? null : publicationFailureMessage(selectedPreparedAction, locale, i18nT));
  const publishPreparationState = isPublishView
    ? inrAgentEditorialPreparationState(selectedPreparedAction)
    : null;
  const publishMediaRecoveryPending = publishPreparationState === "retry" && selectedPreparedAction?.lastError ===
    "Le média est en cours de finalisation ou de récupération. Les fichiers déjà créés sont conservés.";
  const publishPreparationStatus = publishMediaRecoveryPending
    ? i18nT("publication_preparation_generating")
    : publishPreparationState === "queued"
    ? i18nT("publication_preparation_waiting")
    : publishPreparationState === "generating"
    ? i18nT("publication_preparation_generating")
    : publishPreparationState === "retry"
    ? i18nT("publication_preparation_retry")
    : publishPreparationState === "scheduling_retry"
    ? i18nT("publication_scheduling_retry")
    : null;
  const publishPreparationInProgress = Boolean(
    isPublishView &&
      (isInstantPublicationPreview ||
        isInrAgentEditorialPreparationRunning(selectedPreparedAction))
  );
  const publishContentKind = isPublishView
    ? isInstantPublicationPreview
      ? "—"
      : activePublicationChannelEmpty
      ? i18nT("publication_channel_empty")
      : publishMediaOnly
      ? i18nT("publication_mode_media_only")
      : publishHasText
      ? i18nT("titre_et_texte_7f7b4e2a")
      : i18nT("texte_seul_24210789")
    : "—";
  const publishValidationLabel = activePublicationReviewState
    ? i18nT({
        validated: "action_status_validated",
        pending: "publication_channel_review_pending",
        creating: "publication_status_creating",
        failed: "publication_status_failed",
        refused: "action_status_refused",
      }[activePublicationReviewState])
    : "—";
  const agentPublishScheduleItems = useMemo<PublishScheduleItem[]>(() => {
    if (!selectedPreparedAction || !isPublishView) return [];
    const seen = new Set<BoosterChannelKey>();
    return selectedPublishChannels
      .map((channel) => {
        const boosterChannel = boosterChannelKeyFromAgentChannel(channel);
        if (seen.has(boosterChannel)) return null;
        seen.add(boosterChannel);
        const preview = extractChannelPreview(selectedPreparedAction, channel);
        const media = extractPublishMediaPreview(
          selectedPreparedAction,
          channel
        );
        const metaChannel = isInrAgentMetaChannel(channel) ? channel : null;
        const placementSelection = metaChannel
          ? readInrAgentPublicationSelection(
              selectedPreparedAction.payload,
              metaChannel
            )
          : {
              version: 2 as const,
              primaryPlacement: "classic" as const,
              includeStory: false,
              placements: ["classic" as const],
            };
        const placement = placementSelection.primaryPlacement;
        const mediaOnly = Boolean(metaChannel && placement === "story");
        const placementAllowed = placementSelection.placements.every(
          (selectedPlacement) =>
            metaChannel === "instagram"
              ? isInstagramPublicationPlacementEnabled(
                  selectedPlacement as InstagramPublicationPlacement,
                  instagramPublicationPreferences
                )
              : metaChannel === "facebook"
              ? isFacebookPublicationPlacementEnabled(
                  selectedPlacement as FacebookPublicationPlacement,
                  facebookPublicationPreferences
                )
              : true
        );
        const requiresMetaMedia = Boolean(
          metaChannel &&
            (placement !== "classic" || placementSelection.includeStory)
        );
        const hasText = Boolean(
          !mediaOnly &&
            (preview?.title ||
              preview?.body ||
              preview?.cta ||
              preview?.hashtags.length ||
              (channel !== "snapchat" && channel !== "dailymotion" && selectedPreparedAction.summary))
        );
        const blockers: string[] = [];
        if (reviewHint && reviewIssues.some(item => item.channel === channel)) blockers.push(reviewHint);
        const social = reviewSocialCaption(channel, preview,
          { websiteUrl: publishCtaDefaults?.siteWebUrl, phone: publishCtaDefaults?.phone }, activeSnapchatMode);
        if (social?.invalid) blockers.push(boosterT(social.hint));
        if (channel === "dailymotion") {
          if (media.kind !== "video") blockers.push(boosterT("dailymotion_video_required"));
          if (activeDailymotionAudience === undefined) blockers.push(boosterT("dailymotion_audience_required"));
        }
        if (channel === "snapchat" && media.kind !== "video") {
          if (activeSnapchatMode === "spotlight") blockers.push(boosterT("snapchat_video_required"));
          else if (media.kind !== "image") blockers.push(boosterT("snapchat_story_hint"));
        }
        if (channel === "threads" && (!metaPilotEnabled || !isThreadsPublicationModeEnabled(readInrAgentThreadsPublicationSettings(selectedPreparedAction.payload).mode, threadsPublicationPreferences))) blockers.push(i18nT("threads_ghost_disabled"));
        if (channel === "pinterest" && media.kind !== "image" && media.kind !== "video") {
          blockers.push(boosterT("requirement_pinterest_media_required"));
        }
        if (media.statusTone === "blocked" && media.kind === "none") {
          blockers.push(i18nT("add_media"));
        } else if (media.statusTone === "blocked" && media.statusLabel) {
          blockers.push(agentMediaStatusLabel(media.statusLabel, runtimeT));
        }
        if (!mediaOnly && !hasText && media.kind === "none") {
          blockers.push(i18nT("publish_requires_content"));
        }
        if (requiresMetaMedia && media.kind === "none") {
          blockers.push(i18nT("publication_mode_requires_media"));
        }
        if (requiresMetaMedia && !placementAllowed) {
          blockers.push(
            placement === "story" || placementSelection.includeStory
              ? i18nT("publication_mode_story_disabled")
              : i18nT("publication_mode_reel_disabled")
          );
        }
        if (channel === "youtube" && media.kind !== "video") {
          blockers.push(i18nT("youtube_requires_video"));
        }
        if (
          channel === "instagram" &&
          media.kind !== "image" &&
          media.kind !== "video"
        ) {
          blockers.push(i18nT("instagram_requires_media"));
        }
        if (
          channel === "tiktok" &&
          media.kind !== "image" &&
          media.kind !== "video"
        ) {
          blockers.push(i18nT("tiktok_requires_media"));
        }
        if (
          channel === "x" &&
          agentXPostContainsForbiddenUrl({
            title: preview.title,
            body: preview.body,
            cta: preview.cta,
            ctaUrl: preview.ctaUrl,
            hashtags: preview.hashtags,
          })
        ) {
          blockers.push(X_FORBIDDEN_URL_ERROR);
        }
        return {
          channel: boosterChannel,
          label: agentChannelLabel(channel, runtimeT),
          mediaLabel: channel === "threads" && readInrAgentThreadsPublicationSettings(selectedPreparedAction.payload).mode === "ghost"
            ? i18nT("threads_mode_ghost")
            : mediaOnly
            ? `${
                placement === "story"
                  ? i18nT("publication_mode_story")
                  : i18nT("publication_mode_reel")
              } · ${i18nT("publication_mode_media_only")}`
            : `${agentContentKindLabel(media.kind, hasText, runtimeT)}${
                placementSelection.includeStory
                  ? ` + ${i18nT("publication_mode_story")}`
                  : ""
              }`,
          blockers: Array.from(new Set(blockers)),
        } satisfies PublishScheduleItem;
      })
      .filter((item): item is PublishScheduleItem => Boolean(item));
  }, [
    activeSnapchatMode, activeDailymotionAudience, boosterT, publishCtaDefaults,
    facebookPublicationPreferences,
    threadsPublicationPreferences,
    metaPilotEnabled,
    i18nT,
    runtimeT,
    instagramPublicationPreferences,
    isPublishView,
    reviewHint,
    reviewIssues,
    selectedPublishChannels,
    selectedPreparedAction,
  ]);
  const publishCtaLine = isPublishView
    ? extractPublishCtaLine(
        selectedPreparedAction,
        activePreviewChannel,
        preparedChannelPreview,
      )
    : "—";
  const preparedRecipientsCount = recipientsCountForAction(
    selectedPreparedAction
  );
  const isCampaignView = isCampaignAutomationKey(selected.key);
  const campaignMailPreview = isCampaignView
    ? extractCampaignMailPreview(selectedPreparedAction)
    : null;
  const hasCampaignPreview = Boolean(
    isCampaignView && selectedPreparedAction && campaignMailPreview
  );
  const campaignPlaceholderPreview: CampaignMailPreview | null = isCampaignView
    ? {
        subject: "—",
        body: "—",
        paragraphs: ["—"],
        mission: "—",
        recipientsCount: 0,
        mailAccountLabel: "—",
        mailAccountProvider: "Mails",
        attachment: null,
      }
    : null;
  const campaignDisplayPreview =
    campaignMailPreview ?? campaignPlaceholderPreview;
  const campaignRecipients = recipientsForAction(selectedPreparedAction);
  const campaignAttachments = normalizeCampaignAttachmentRefs(
    selectedPreparedAction?.payload?.attachments ||
      asRecord(selectedPreparedAction?.payload?.campaign)?.attachments
  );
  const recipientsEditor = useAgentCampaignRecipients({
    selectedPreparedAction, selectedKey, campaignSaveState, setCampaignSaveState,
    patchCampaignAction, i18nT: runtimeT, showNotice,
    onOpen: () => { setRecipientsPreviewOpen(false); setCampaignEditOpen(false); },
  });
  const selectedAutomationSettings = agentSettings.automations[selected.key];
  const statsReports = useMemo(
    () => statsReportsFromActions(actions, { automaticOnly: true, limit: 5 }),
    [actions]
  );
  const latestStatsReport = useMemo(
    () => statsReportsFromActions(actions, { limit: 1 })[0] ?? null,
    [actions]
  );
  const latestAutomaticStatsReport = statsReports[0] ?? null;
  const latestStatsRecommendations =
    latestAutomaticStatsReport?.recommendations ?? [];
  const statsLastReportLabel = latestStatsReport
    ? formatDateTimeLabel(
        latestStatsReport.document.createdAt ||
          latestStatsReport.completedAt ||
          latestStatsReport.createdAt,
        "—",
        locale
      )
    : i18nT("aucun_b2ed82f1");
  const statsNextRunLabel = formatDateTimeLabel(
    selectedAutomationSettings?.nextRunAt ||
      (selected.key === "stats" ? computeNextOccurrence(selectedConfig, agentSettings.timezone) : null),
    i18nT("schedule_inactive"),
    locale
  );
  const statsAutomationLabel = selectedConfig.enabled
    ? i18nT("automation_enabled")
    : i18nT("automation_disabled");
  const statsFrequencyLabel = agentFrequencyLabel(
    selectedConfig.frequency || "Chaque semaine",
    runtimeT
  );
  const statsStoredCountLabel = `${statsReports.length}/5`;
  const showFooterDate = !isPublishView || isInstantPublicationPreview || Boolean(selectedPreparedAction);
  const footerDateLabel =
    selected.key === "stats"
      ? statsNextRunLabel
      : hasPreparedAction && selectedPreparedAction?.scheduledFor
      ? formatActionDate(
          selectedPreparedAction.scheduledFor,
          selectedConfig,
          locale
        )
      : isPublishView ? i18nT("publication_not_scheduled") : "—";

  useEffect(() => {
    if (!selectedPreparedAction || publicationPreviewChannels.length === 0) return;

    setSelectedChannelByAction((current) => {
      const currentChannel = current[selectedPreparedAction.id];
      if (currentChannel && publicationPreviewChannels.includes(currentChannel)) {
        return current;
      }
      return { ...current, [selectedPreparedAction.id]: publicationPreviewChannels[0] };
    });
  }, [selectedPreparedAction, publicationPreviewChannels]);

  function selectPreviewChannel(channelKey: ChannelKey) {
    setPublishMediaActiveIndex(0);
    if (selectedPreparedAction) {
      setSelectedChannelByAction((current) => ({
        ...current,
        [selectedPreparedAction.id]: channelKey,
      }));
      return;
    }

    setSelectedChannelByAutomation((current) => ({
      ...current,
      [selected.key]: channelKey,
    }));
  }

  function movePreviewChannel(direction: -1 | 1) {
    const channels = previewNavigationChannels;
    if (channels.length < 2) return;

    const currentIndex = activePreviewChannel
      ? channels.indexOf(activePreviewChannel)
      : -1;
    const fallbackIndex = direction > 0 ? 0 : channels.length - 1;
    const nextIndex =
      currentIndex >= 0
        ? (currentIndex + direction + channels.length) % channels.length
        : fallbackIndex;

    const nextChannel = channels[nextIndex];
    if (nextChannel) selectPreviewChannel(nextChannel);
  }

  function openMailTextEditor() {
    const preview = extractCampaignMailPreview(selectedPreparedAction);
    if (!preview) return;
    setCampaignTextDraft({ subject: preview.subject, body: preview.body, html: preview.html || "" });
    setCampaignEditOpen(false);
    setMailTextEditOpen(true);
  }

  async function saveCampaignText() {
    if (!selectedPreparedAction || campaignSaveState === "saving") return;
    const subject = campaignTextDraft.subject.trim();
    const body = campaignTextDraft.body.trim();
    if (!subject || !body) {
      showNotice(i18nT("l_objet_et_le_corps_du_99f7bad3"));
      return;
    }

    setCampaignSaveState("saving");
    setNotice(null);

    try {
      await patchCampaignAction(
        {
          editType: "campaign_text",
          subject,
          bodyText: body,
          bodyHtml: normalizeRichMailHtmlForSend(body, campaignTextDraft.html),
        },
        i18nT("modification_du_mail_impossible_79c8df8a")
      );
      setMailTextEditOpen(false);
      showNotice(
        scheduledEditSession
          ? i18nT("texte_modifie_temporairement_valider_l_enregistr_97bc9fa5")
          : i18nT("texte_de_la_campagne_mis_a_2147ff62")
      );
    } catch {
      showNotice(i18nT("modification_du_mail_impossible_79c8df8a"));
    } finally {
      setCampaignSaveState("idle");
    }
  }

  function openPublishTextEditor() {
    if (
      !selectedPreparedAction ||
      !isPublishPreparedAction(selectedPreparedAction) ||
      !activePreviewChannel
    ) {
      showNotice(i18nT("prepare_d_abord_une_publication_f42a456a"));
      return;
    }
    const preview = extractChannelPreview(
      selectedPreparedAction,
      activePreviewChannel
    );
    setPublishTextDraft({
      channel: activePreviewChannel,
      title: preview.title || "",
      body: preview.body || "",
      cta: preview.cta || "",
      ctaMode: normalizeAgentCtaMode(preview.ctaMode),
      ctaUrl: preview.ctaUrl || "",
      ctaPhone: preview.ctaPhone || "",
      ctaAction: preview.ctaAction || "",
      hashtags: preview.hashtags.join(" "),
    });
    setPublishEditChoiceOpen(false);
    setPublishEditOpen(true);
  }

  function validateAgentPublishMediaFile(file: File) {
    const detectedType = detectUniversalUploadMediaType({
      name: file.name,
      mimeType: file.type,
    });
    const isImage = detectedType === "image" && isInrMediaImageFile(file);
    const isVideo = detectedType === "video";
    if (!isImage && !isVideo) {
      throw new Error(i18nT("invalid_media"));
    }
    if (activePreviewChannel === "dailymotion" && !isVideo) throw new Error(boosterT("dailymotion_video_required"));
    if (activePreviewChannel === "youtube" && !isVideo) {
      throw new Error(i18nT("youtube_requires_video"));
    }
    return isVideo ? "video" : "image";
  }

  function openMediaOptimizerForFiles(
    files: File[],
    destination: AgentMediaOptimizerRequest["destination"]
  ) {
    const requests = files
      .filter((file) => {
        const mediaType = detectUniversalUploadMediaType({
          name: file.name,
          mimeType: file.type,
        });
        return mediaType === "image" || mediaType === "video";
      })
      .map<AgentMediaOptimizerRequest>((file) => ({
        source: { kind: "file", file },
        destination,
      }));
    const [first, ...rest] = requests;
    if (!first) return false;
    setMediaOptimizerRequest(first);
    setMediaOptimizerQueue(rest);
    setMediaOptimizerCompleted(false);
    return true;
  }

  function openMediaOptimizerForLibraryItem(
    item: MediaLibraryPickerItem,
    destination: AgentMediaOptimizerRequest["destination"]
  ) {
    setMediaOptimizerRequest({
      source: { kind: "library", item: item as MediaOptimizerItem },
      destination,
    });
    setMediaOptimizerQueue([]);
    setMediaOptimizerCompleted(false);
  }

  function closeMediaOptimizer() {
    if (mediaOptimizerCompleted && mediaOptimizerQueue.length > 0) {
      const [next, ...rest] = mediaOptimizerQueue;
      setMediaOptimizerRequest(next);
      setMediaOptimizerQueue(rest);
      setMediaOptimizerCompleted(false);
      return;
    }
    setMediaOptimizerRequest(null);
    setMediaOptimizerQueue([]);
    setMediaOptimizerCompleted(false);
  }

  async function selectPublishMediaFromLibrary(
    item: AgentMediaLibraryItem | MediaLibraryPickerItem
  ) {
    if (!item) return false;
    if (activePreviewChannel === "dailymotion" && item.media_type !== "video") {
      showNotice(boosterT("dailymotion_video_required"));
      return false;
    }
    if (activePreviewChannel === "youtube" && item.media_type !== "video") {
      showNotice(i18nT("youtube_requires_video"));
      return false;
    }
    const mutation: PublishMediaMutation =
      item.media_type === "image" && publishMediaPreview?.kind !== "video" ? "append" : "replace";
    if (item.media_type === "image" && mutation === "append" && publishImageLimitReached) {
      showNotice(i18nT("max_images_channel", { count: publishImageMaxCount }));
      return false;
    }
    setPublishMediaUploadState("saving");
    try {
      await savePublishMediaPatch(mediaPatchFromLibraryItem(item), mutation);
      if (item.media_type === "image") {
        setPublishMediaActiveIndex(
          mutation === "append" ? Math.min(publishImageCount, publishImageMaxCount - 1) : 0
        );
        showNotice(i18nT(mutation === "append" ? "publish_image_added" : "publish_image_updated"));
      } else {
        setPublishMediaActiveIndex(0);
        showNotice(i18nT("publish_video_updated"));
      }
      return true;
    } catch (error) {
      const message = getLocalizedErrorMessage(error, locale, i18nT("publish_media_update_failed"));
      setPublishMediaApplyFeedback({ scope: publishMediaApplyScope, tone: "error", message });
      showNotice(message);
      return false;
    } finally {
      setPublishMediaUploadState("idle");
    }
  }

  const plannedVideoLabel = selectedPreparedAction && selectedEditorialPlan && editorialPlanNeedsMedia(selectedPreparedAction, publishHasUsableMedia)
    && editorialPlanRequiresVideo(selectedEditorialPlan)
    ? i18nT(selectedEditorialPlan.mediaChoice === "video8s" || selectedEditorialPlan.videoDurationSeconds === 8 ? "publication_media_video" : "media_video")
    : null;
  const manualStudioCredits = useScheduledStudioCredits({ enabled: Boolean(scheduledEditSession), accountId: activeAccountId,
    kind: plannedVideoLabel || publishMediaPreview?.kind === "video" || channelRequiresVideo(activePreviewChannel) ? "video" : "image" });
  const publishMediaGenerationLabel = plannedVideoLabel || (publishHasUsableMedia ? i18nT("regenerate_media") : mediaT("ai_generator_generate_media"));
  const canGeneratePublishMedia = scheduledEditSession
    ? canEditSelectedPublication && manualStudioCredits.generateAllowed
    : canRegenerateSelectedPublication;
  const manualStudioCreditHelp = manualStudioCredits.generate.insufficient || manualStudioCredits.modify.insufficient
    ? mediaT("ai_generator_video_credit_insufficient")
    : manualStudioCredits.unavailable || manualStudioCredits.generate.error || manualStudioCredits.modify.error
      ? mediaT("ai_generator_credits_unavailable") : mediaT("ai_generator_credit_quote_loading");
  const { openStudio, studio, completeReturn } = useInrStudioSession({
    onReturned: (result) => {
      void applyInrStudioReturn(result);
    },
    onClosed: () => { if (scheduledEditSession) void manualStudioCredits.refresh(); },
  });
  const historicalStudioReturnHandledRef = useRef(false);
  const onHistoricalStudioReturn = useEffectEvent((result: ReturnType<typeof consumeInrStudioReturn>) => {
    if (!result?.item) {
      showNotice(i18nT("publish_media_update_failed"));
      return;
    }
    void applyInrStudioReturn(result);
  });

  useEffect(() => {
    if (historicalStudioReturnHandledRef.current) return;
    const params = new URLSearchParams(window.location.search);
    const returnKey = String(params.get("studio_return") || "").trim();
    if (!returnKey) {
      historicalStudioReturnHandledRef.current = true;
      return;
    }

    historicalStudioReturnHandledRef.current = true;
    const result = consumeInrStudioReturn(returnKey);
    params.delete("studio_return");
    window.history.replaceState(
      window.history.state,
      "",
      `${window.location.pathname}${
        params.size ? `?${params.toString()}` : ""
      }${window.location.hash}`
    );
    onHistoricalStudioReturn(result);
  }, []);

  async function applyInrStudioReturn(result: InrStudioReturnedMedia) {
    if (!result.item) {
      showNotice(i18nT("publish_media_update_failed"));
      completeReturn();
      return;
    }

    const returnedRecord = result.item;
    try {
      const returnedMediaIndex = Number(result.context.mediaIndex);
      const returnedChannel = String(result.context.channel || "").trim();
      const returnedActionId = String(result.context.actionId || "").trim();
      if (
        !Number.isInteger(returnedMediaIndex) ||
        returnedMediaIndex < 0 ||
        !returnedActionId ||
        (!channelOrder.includes(returnedChannel as ChannelKey) || !isMetaPilotChannelVisible(returnedChannel, metaPilotEnabled, premiumSocialAccess, xChannelAccess, snapchatAccess))
      ) {
        showNotice(i18nT("publish_media_update_failed"));
        return;
      }
      const returnedTargetAction =
        scheduledEditSession?.action.id === returnedActionId
          ? scheduledEditSession.action
          : actions.find((action) => action.id === returnedActionId) || null;
      if (
        result.context.scheduledEdit === true &&
        scheduledEditSession?.action.id !== returnedActionId
      ) {
        // Une ancienne navigation ne peut pas reconstruire sans risque une
        // session planifiée locale. Le média reste enregistré en Médiathèque.
        showNotice(i18nT("publish_media_update_failed"));
        return;
      }

      if (result.action === "retouch" || result.action === "modify") {
        const returnedMediaType = firstSafeString(
          returnedRecord.media_type,
          returnedRecord.mediaType,
          result.context.mediaType
        ).toLowerCase();
        const isReturnedVideo =
          returnedMediaType === "video" ||
          returnedRecord.studio_video_retouch === true;

        if (isReturnedVideo) {
          const returnedVideoChannel = firstSafeString(
            result.context.videoChannel,
            boosterChannelKeyFromAgentChannel(returnedChannel as ChannelKey)
          ) as BoosterChannelKey;
          const sourceMediaRecord =
            asRecord(returnedRecord.source_media_record) ||
            getPublishMediaRecord(
              returnedTargetAction,
              returnedChannel as ChannelKey,
              returnedMediaIndex
            ) ||
            returnedRecord;

          const videoFormat = normalizeVideoFormat(
            returnedVideoChannel,
            firstSafeString(
              returnedRecord.video_format,
              sourceMediaRecord.videoFormat
            )
          );
          const videoAdaptationMode = normalizeVideoAdaptationMode(
            firstSafeString(
              returnedRecord.video_adaptation_mode,
              sourceMediaRecord.videoAdaptationMode
            )
          );
          const videoSettings = {
            format: videoFormat,
            adaptationMode: videoAdaptationMode,
          };
          const transformedVariants = Array.isArray(
            returnedRecord.transformed_variants
          )
            ? returnedRecord.transformed_variants
            : Array.isArray(sourceMediaRecord.transformedVariants)
            ? sourceMediaRecord.transformedVariants
            : [];
          const videoSettingsByChannel = {
            ...(asRecord(sourceMediaRecord.videoSettingsByChannel) || {}),
            [returnedVideoChannel]: videoSettings,
          };
          const storagePath = firstSafeString(
            returnedRecord.storage_path,
            sourceMediaRecord.storagePath,
            sourceMediaRecord.storage_path,
            sourceMediaRecord.path
          );
          const publicUrl = firstSafeString(
            returnedRecord.signed_url,
            returnedRecord.public_url,
            sourceMediaRecord.publicUrl,
            sourceMediaRecord.signed_url,
            sourceMediaRecord.url
          );
          const mimeType = firstSafeString(
            returnedRecord.mime_type,
            sourceMediaRecord.mimeType,
            sourceMediaRecord.mime_type,
            sourceMediaRecord.type,
            "video/mp4"
          );
          const videoMediaPatch = {
            ...sourceMediaRecord,
            ...(returnedRecord.id ? { id: returnedRecord.id } : {}),
            storagePath,
            storage_path: storagePath,
            path: storagePath,
            publicUrl,
            signed_url: publicUrl,
            url: publicUrl,
            name: firstSafeString(
              returnedRecord.original_file_name,
              sourceMediaRecord.name,
              publishMediaPreview?.name,
              "video-inragent.mp4"
            ),
            type: mimeType,
            mimeType,
            mime_type: mimeType,
            size:
              Number(returnedRecord.size_bytes || sourceMediaRecord.size || 0) ||
              0,
            duration:
              Number(
                returnedRecord.duration_seconds ||
                  sourceMediaRecord.duration ||
                  sourceMediaRecord.duration_seconds ||
                  0
              ) || null,
            duration_seconds:
              Number(
                returnedRecord.duration_seconds ||
                  sourceMediaRecord.duration_seconds ||
                  sourceMediaRecord.duration ||
                  0
              ) || null,
            kind: "video",
            mediaType: "video",
            sourceMetadata:
              asRecord(returnedRecord.source_metadata) ||
              asRecord(sourceMediaRecord.sourceMetadata) ||
              asRecord(sourceMediaRecord.source_metadata) ||
              null,
            videoSettings,
            videoSettingsByChannel,
            videoFormat,
            videoAdaptationMode,
            transformedVariants,
          };

          setPublishMediaUploadState("saving");
          try {
            await savePublishMediaPatch(videoMediaPatch, "replace", {
              actionId: returnedActionId,
              channel: returnedChannel as ChannelKey,
              mediaIndex: returnedMediaIndex,
              requireExactTarget: true,
            });
            if (selectedPreparedAction?.id === returnedActionId) {
              setPublishMediaActiveIndex(returnedMediaIndex);
            }
            showNotice(i18nT("publish_video_updated"));
          } finally {
            setPublishMediaUploadState("idle");
          }
          return;
        }

        const returnedItem =
          returnedRecord as unknown as MediaLibraryPickerItem;
        if (returnedItem.media_type !== "image") {
          showNotice(i18nT("publish_media_update_failed"));
          return;
        }
        setPublishMediaUploadState("saving");
        try {
          await savePublishMediaPatch(
            mediaPatchFromLibraryItem(returnedItem),
            "replace",
            {
              actionId: returnedActionId,
              channel: returnedChannel as ChannelKey,
              mediaIndex: returnedMediaIndex,
              requireExactTarget: true,
            }
          );
          if (selectedPreparedAction?.id === returnedActionId) {
            setPublishMediaActiveIndex(returnedMediaIndex);
          }
          showNotice(i18nT("publish_image_updated"));
        } finally {
          setPublishMediaUploadState("idle");
        }
        return;
      }

      const returnedItem = returnedRecord as unknown as MediaLibraryPickerItem;
      if (
        returnedItem.media_type !== "image" &&
        returnedItem.media_type !== "video"
      ) {
        showNotice(i18nT("publish_media_update_failed"));
        return;
      }
      const returnedMutation: PublishMediaMutation =
        result.context.mediaMutation === "replace" || returnedItem.media_type === "video" ? "replace" : "append";
      await savePublishMediaPatch(
        mediaPatchFromLibraryItem(returnedItem),
        returnedMutation,
        {
          actionId: returnedActionId,
          channel: returnedChannel as ChannelKey,
          mediaIndex: returnedMediaIndex,
          requireExactTarget: true,
        }
      );
      showNotice(
        i18nT(
          returnedItem.media_type === "image" && returnedMutation === "append"
            ? "publish_image_added"
            : returnedItem.media_type === "image" ? "publish_image_updated" : "publish_video_updated"
        )
      );
    } catch {
      showNotice(i18nT("publish_media_update_failed"));
    } finally {
      completeReturn();
    }
  }

  function openPublishMediaEditor() {
    if (activeThreadsGhost) { showNotice(i18nT("threads_ghost_help")); return; }
    if (
      !selectedPreparedAction ||
      !isPublishPreparedAction(selectedPreparedAction) ||
      !activePreviewChannel
    ) {
      showNotice(i18nT("prepare_d_abord_une_publication_f42a456a"));
      return;
    }
    setPublishEditChoiceOpen(false);
    setPublishMediaApplyFeedback(null);
    setPublishMediaActiveIndex(0);
    setPublishMediaPreviewOpen(true);
  }

  async function openPublishImageInStudio(tab: "modify" | "retouch", stillCurrent: () => boolean = () => true) {
    if (!stillCurrent()) return;
    if (manualPlanningOnly && tab === "modify" && !manualStudioCredits.modifyAllowed) { showNotice(manualStudioCreditHelp); return; }
    if (manualPlanningOnly && tab === "modify") manualStudioCredits.prepareModification();
    if (!publishMediaPreview?.url) {
      showNotice(i18nT("add_image_first"));
      return;
    }
    try {
      const sourceName = publishMediaPreview.name || "image-inragent.jpg";
      const sourceMimeType = getUniversalMediaContentType({
        mediaType: "image",
        name: sourceName || publishMediaPreview.url,
        mimeType: firstSafeString(
          currentPublishMediaRecord?.mimeType,
          currentPublishMediaRecord?.mime_type,
          currentPublishMediaRecord?.type
        ),
      });
      const { href, handoff } = await createInrStudioHandoff({
        tab,
        origin: manualPlanningOnly ? "booster" : "inr-agent",
        source: {
          url: publishMediaPreview.url,
          name: sourceName,
          mimeType: sourceMimeType,
        },
        context: {
          actionId: selectedPreparedAction?.id || null,
          // Keep the iNrAgent channel key for the return path. Booster channel
          // aliases (for example site_web or youtube_shorts) are only useful
          // while preparing the media and must not be cast back to ChannelKey.
          channel: activePreviewChannel,
          mediaIndex: publishMediaActiveIndex,
          mediaType: "image",
          scheduledEdit: Boolean(scheduledEditSession),
        },
      });
      if (!stillCurrent()) { await clearInrStudioHandoff(handoff.key); return; }
      openStudio(href);
    } catch {
      showNotice(i18nT("image_adaptation_failed"));
    }
  }

  async function openScheduledMediaGeneration(stillCurrent: () => boolean = () => true) {
    if (!stillCurrent()) return;
    if (!scheduledEditSession || !selectedPreparedAction || !activePreviewChannel) return;
    if (!manualStudioCredits.generateAllowed) { showNotice(manualStudioCreditHelp); return; }
    try {
      const { href, handoff } = await createInrStudioHandoff({ tab: "generate", origin: "booster",
        publicationBrief: preparedChannelPreview?.body || selectedPreparedAction.summary || selectedPreparedAction.title,
        context: { actionId: selectedPreparedAction.id, channel: activePreviewChannel, mediaIndex: publishMediaActiveIndex,
          mediaType: publishMediaPreview?.kind === "video" || channelRequiresVideo(activePreviewChannel) ? "video" : "image", scheduledEdit: true, mediaMutation: "replace" },
      });
      if (!stillCurrent()) { await clearInrStudioHandoff(handoff.key); return; }
      openStudio(href);
    } catch { showNotice(i18nT("publish_media_update_failed")); }
  }

  function getCurrentVideoSettings() {
    const rawSettings = getMediaVideoSettingsRecord(
      currentPublishMediaRecord,
      publishBoosterChannel
    );
    return {
      format: normalizeVideoFormat(
        publishBoosterChannel,
        rawSettings?.format || currentPublishMediaRecord?.videoFormat
      ),
      adaptationMode: normalizeVideoAdaptationMode(
        rawSettings?.adaptationMode ||
          currentPublishMediaRecord?.videoAdaptationMode
      ),
    };
  }

  async function openPublishVideoInStudio(stillCurrent: () => boolean = () => true) {
    if (!stillCurrent()) return;
    if (!publishMediaPreview?.url) {
      showNotice(i18nT("add_video_first"));
      return;
    }
    if (!currentPublishMediaRecord) {
      showNotice(i18nT("publish_media_update_failed"));
      return;
    }

    try {
      const settings = getCurrentVideoSettings();
      const originalVideo = asRecord(currentPublishMediaRecord.originalVideo);
      const sourceMediaRecord = originalVideo || currentPublishMediaRecord;
      const transformedVariants = Array.isArray(
        currentPublishMediaRecord.transformedVariants
      )
        ? currentPublishMediaRecord.transformedVariants
        : Array.isArray(sourceMediaRecord.transformedVariants)
        ? sourceMediaRecord.transformedVariants
        : [];
      const videoSettingsByChannel =
        asRecord(currentPublishMediaRecord.videoSettingsByChannel) ||
        asRecord(sourceMediaRecord.videoSettingsByChannel) ||
        {};
      const sourceName =
        publishMediaPreview.name ||
        firstSafeString(sourceMediaRecord.name, "video-inragent.mp4");
      const sourceMimeType = getUniversalMediaContentType({
        mediaType: "video",
        name: sourceName || publishMediaPreview.url,
        mimeType: firstSafeString(
          sourceMediaRecord.mimeType,
          sourceMediaRecord.mime_type,
          sourceMediaRecord.type
        ),
      });
      const sourceMetadata =
        asRecord(currentPublishMediaRecord.sourceMetadata) ||
        asRecord(currentPublishMediaRecord.source_metadata) ||
        asRecord(sourceMediaRecord.sourceMetadata) ||
        asRecord(sourceMediaRecord.source_metadata) ||
        null;
      const videoMediaRecord = {
        ...sourceMediaRecord,
        transformedVariants,
        videoSettingsByChannel,
      };
      const { href, handoff } = await createInrStudioHandoff({
        tab: "retouch",
        origin: "inr-agent",
        source: {
          mediaType: "video",
          url: publishMediaPreview.url,
          name: sourceName,
          mimeType: sourceMimeType,
        },
        context: {
          actionId: selectedPreparedAction?.id || null,
          channel: activePreviewChannel || null,
          videoChannel: publishBoosterChannel,
          mediaIndex: publishMediaActiveIndex,
          mediaType: "video",
          scheduledEdit: Boolean(scheduledEditSession),
        },
        payload: {
          videoChannel: publishBoosterChannel,
          videoFormat: settings.format,
          videoAdaptationMode: settings.adaptationMode,
          videoStoragePath:
            firstSafeString(
              sourceMediaRecord.storagePath,
              sourceMediaRecord.storage_path,
              sourceMediaRecord.path
            ) || null,
          videoPublicUrl: publishMediaPreview.url,
          videoDurationSeconds:
            Number(
              currentPublishMediaRecord.duration ||
                currentPublishMediaRecord.duration_seconds ||
                sourceMediaRecord.duration ||
                sourceMediaRecord.duration_seconds ||
                0
            ) || null,
          videoSize:
            Number(
              currentPublishMediaRecord.size || sourceMediaRecord.size || 0
            ) || null,
          videoSourceMetadata: sourceMetadata,
          videoTransformedVariants: transformedVariants,
          videoMediaRecord,
          deferVideoPreparation: false,
        },
      });
      if (!stillCurrent()) { await clearInrStudioHandoff(handoff.key); return; }
      openStudio(href);
    } catch {
      showNotice(i18nT("publish_media_update_failed"));
    }
  }

  function openPublishMediaRetouchPreview() {
    if (!publishMediaPreview?.url) {
      showNotice(i18nT("add_media_first"));
      return;
    }
    if (publishMediaPreview.kind === "video") {
      void openPublishVideoInStudio();
      return;
    }
    if (publishMediaPreview.kind === "image") {
      void openPublishImageInStudio("retouch");
      return;
    }
    showNotice(i18nT("media_not_adaptable"));
  }

  async function savePublishMediaPatch(
    media: Record<string, unknown> | null,
    mutation: PublishMediaMutation = media ? "replace" : "remove",
    options: {
      applyToAllChannels?: boolean;
      removalTarget?: Record<string, unknown>;
      actionId?: string;
      channel?: ChannelKey;
      mediaIndex?: number;
      requireExactTarget?: boolean;
    } = {}
  ) {
    setPublishMediaApplyFeedback(null);
    const explicitActionId = String(options.actionId || "").trim();
    const targetActionId = explicitActionId || selectedPreparedAction?.id || "";
    const targetChannel = options.channel || activePreviewChannel;
    if (
      !targetActionId ||
      regenerationInFlight.current === targetActionId ||
      !targetChannel ||
      (options.requireExactTarget && (!explicitActionId || !options.channel))
    ) {
      throw new Error(i18nT("publish_media_update_failed"));
    }
    const targetMediaIndex = Number.isInteger(options.mediaIndex)
      ? Number(options.mediaIndex)
      : publishMediaActiveIndex;

    if (scheduledEditSession) {
      if (targetActionId !== scheduledEditSession.action.id) {
        throw new Error(i18nT("publish_media_update_failed"));
      }
      const mediaApplication = planScheduledEditPublishMedia(
        scheduledEditSession.action, targetChannel, media, targetMediaIndex, mutation,
        options.applyToAllChannels ? preparedChannels : [], options.removalTarget
      );
      if (options.removalTarget && !mediaApplication.appliedChannels.length) {
        throw new Error(i18nT("media_remove_all_missing"));
      }
      if (!options.applyToAllChannels && !mediaApplication.appliedChannels.length && mediaApplication.skippedChannels.length) {
        throw new Error(i18nT(`media_apply_skip_${mediaApplication.skippedChannels[0].code}`));
      }
      updateScheduledEditAction((action) =>
        updateScheduledEditPublishMedia(
          action,
          targetChannel,
          media,
          targetMediaIndex,
          mutation,
          options.applyToAllChannels ? preparedChannels : [], options.removalTarget
        )
      );
      return mediaApplication;
    }

    await publishSoundtrackQueuesRef.current.get(targetActionId)?.flush();
    const response = await fetch("/api/agent/actions", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        actionId: targetActionId,
        editType: "publish_channel_media",
        channel: targetChannel,
        media,
        removeMedia: media === null,
        mediaOperation: mutation,
        mediaIndex: targetMediaIndex,
        removalTarget: options.removalTarget,
        applyToAllChannels: options.applyToAllChannels === true,
      }),
    });
    const payload = (await readAgentApiJson(
      response,
      i18nT("publish_media_update_failed")
    )) as {
      action?: AgentPreparedAction;
      error?: string;
      code?: string;
      mediaApplication?: PublicationMediaApplication;
    };

    if (options.removalTarget && payload?.code === "media_slot_missing") {
      throw new Error(i18nT("media_remove_all_missing"));
    }

    if (
      !response.ok ||
      !payload?.action ||
      payload.action.id !== targetActionId
    ) {
      throw new Error(getLocalizedErrorMessage(payload, locale, i18nT("publish_media_update_failed")));
    }

    const updatedAction = payload.action;
    setActions((current) =>
      current.map((action) =>
        action.id === updatedAction.id ? updatedAction : action
      )
    );
    if (inrAgentPublicationNeedsRevisionReview(updatedAction.payload)) await refreshScheduledActions(true);
    return payload.mediaApplication;
  }

  async function savePublishPlacement(
    nextPlacement: InrAgentPublicationPlacement,
    nextIncludeStory = false
  ) {
    if (
      !selectedPreparedAction ||
      regenerationInFlight.current === selectedPublicationActionId ||
      !activeMetaPublicationChannel ||
      publishPlacementSaveState === "saving"
    ) {
      return;
    }
    const normalizedIncludeStory =
      nextPlacement !== "story" && nextIncludeStory;
    if (
      (nextPlacement !== "classic" || normalizedIncludeStory) &&
      !publishHasUsableMedia
    ) {
      showNotice(i18nT("publication_mode_requires_media"));
      return;
    }

    setPublishPlacementSaveState("saving");
    setNotice(null);
    try {
      if (scheduledEditSession) {
        updateScheduledEditAction((action) =>
          updateScheduledEditPublishPlacement(
            action,
            activeMetaPublicationChannel,
            nextPlacement,
            normalizedIncludeStory
          )
        );
      } else {
        await flushPublishSoundtrackSaves(selectedPreparedAction);
        const response = await fetch("/api/agent/actions", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            actionId: selectedPreparedAction.id,
            editType: "publish_channel_placement",
            channel: activeMetaPublicationChannel,
            placement: nextPlacement,
            includeStory: normalizedIncludeStory,
          }),
        });
        const payload = (await response.json().catch(() => null)) as {
          action?: AgentPreparedAction;
          error?: string;
        } | null;
        if (!response.ok || !payload?.action) {
          throw new Error(
            getLocalizedErrorMessage(payload, locale, i18nT("publication_mode_update_failed"))
          );
        }
        const updatedAction = payload.action;
        setActions((current) =>
          current.map((action) =>
            action.id === updatedAction.id ? updatedAction : action
          )
        );
      }
      showNotice(
        `${i18nT("publication_mode_label")} · ${
          nextPlacement === "reel"
            ? i18nT("publication_mode_reel")
            : nextPlacement === "story"
              ? i18nT("publication_mode_story")
              : i18nT("publication_mode_classic")
        }${
          normalizedIncludeStory
            ? ` + ${i18nT("publication_mode_story")}`
            : ""
        }`
      );
    } catch (error) {
      showNotice(
        getLocalizedErrorMessage(error, locale, i18nT("publication_mode_update_failed"))
      );
    } finally {
      setPublishPlacementSaveState("idle");
    }
  }

  async function flushPublishSoundtrackSaves(action: AgentPreparedAction) {
    await publishSoundtrackQueuesRef.current.get(action.id)?.flush();
    const saved = publishSoundtrackSavedActionsRef.current.get(action.id);
    return saved && (Date.parse(saved.updatedAt || "") || 0) > (Date.parse(action.updatedAt || "") || 0) ? saved : action;
  }

  function savePublishSoundtrack(soundtrackId: string | null, soundtrackStartMs = 0) {
    if (!selectedPreparedAction || !activeMetaPublicationChannel || !canEditPublicationSoundtrack || publishSoundtrackLocked) return;
    const targetActionId = selectedPreparedAction.id;
    const targetChannel = activeMetaPublicationChannel;
    if (scheduledEditSession) {
      updateScheduledEditAction(action => ({ ...action,
        payload: applyInrAgentPublicationSoundtrack(action.payload || {}, targetChannel, soundtrackId, soundtrackStartMs),
      }));
      return;
    }
    const draftKey = `${targetActionId}:${targetChannel}`;
    const version = (publishSoundtrackVersionsRef.current.get(draftKey) || 0) + 1;
    publishSoundtrackVersionsRef.current.set(draftKey, version);
    setPublishSoundtrackDrafts(current => ({ ...current, [draftKey]: { id: soundtrackId, startMs: soundtrackStartMs } }));
    let queue = publishSoundtrackQueuesRef.current.get(targetActionId);
    if (!queue) {
      queue = createInrAgentPublicationSoundtrackSaveQueue();
      publishSoundtrackQueuesRef.current.set(targetActionId, queue);
    }
    const saveQueue = queue;
    const clearCurrentDraft = () => {
      if (publishSoundtrackVersionsRef.current.get(draftKey) !== version) return;
      setPublishSoundtrackDrafts(current => {
        const next = { ...current };
        delete next[draftKey];
        return next;
      });
    };
    void saveQueue.enqueue(async () => {
        const response = await fetch("/api/agent/actions", {
          method: "PATCH", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ actionId: targetActionId, editType: "publish_channel_soundtrack", channel: targetChannel, soundtrackId, ...(soundtrackStartMs ? { soundtrackStartMs } : {}) }),
        });
        const payload = await response.json().catch(() => null) as { action?: AgentPreparedAction; error?: string } | null;
        if (!response.ok || !payload?.action || payload.action.id !== targetActionId) {
          throw new Error(getLocalizedErrorMessage(payload, locale, i18nT("publication_mode_update_failed")));
        }
        const updatedAction = payload.action;
        publishSoundtrackSavedActionsRef.current.set(targetActionId, updatedAction);
        setActions(current => current.map(action => action.id === updatedAction.id ? updatedAction : action));
        if (inrAgentPublicationNeedsRevisionReview(updatedAction.payload)) await refreshScheduledActions(true);
    }, targetChannel).then(clearCurrentDraft).catch(error => {
      if (publishSoundtrackVersionsRef.current.get(draftKey) !== version) return;
      clearCurrentDraft();
      saveQueue.acknowledgeFailure(targetChannel);
      showNotice(getLocalizedErrorMessage(error, locale, i18nT("publication_mode_update_failed")));
    });
  }

  async function saveTiktokPhotoFormat(fullScreen: boolean) {
    if (!selectedPreparedAction || activePreviewChannel !== "tiktok" || scheduledEditSession || publishPlacementSaveState === "saving") return;
    setPublishPlacementSaveState("saving");
    setNotice(null);
    try {
      const response = await fetch("/api/agent/actions", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ actionId: selectedPreparedAction.id, editType: "publish_photo_format", channel: "tiktok", fullScreen }),
      });
      const payload = await response.json().catch(() => null) as { action?: AgentPreparedAction; error?: string } | null;
      if (!response.ok || !payload?.action) throw new Error(getLocalizedErrorMessage(payload, locale, i18nT("publication_mode_update_failed")));
      const updatedAction = payload.action;
      setActions((current) => current.map((action) => action.id === updatedAction.id ? updatedAction : action));
      showNotice(i18nT(fullScreen ? "media_photo_fullscreen_format" : "media_photo_shared_format"));
    } catch (error) { showNotice(getLocalizedErrorMessage(error, locale, i18nT("publication_mode_update_failed"))); }
    finally { setPublishPlacementSaveState("idle"); }
  }

  async function saveDailymotionAudience(dailymotionForKids: boolean) {
    if (!selectedPreparedAction || !isMetaPilotChannelVisible("dailymotion", metaPilotEnabled, premiumSocialAccess, xChannelAccess, snapchatAccess) || activePreviewChannel !== "dailymotion" || savingDailymotionAudience) return;
    setSavingDailymotionAudience(true);
    try {
      if (scheduledEditSession) {
        updateScheduledEditAction(action => ({ ...action, payload: applyDailymotionAudience(action.payload, dailymotionForKids) }));
      } else {
        const response = await fetch("/api/agent/actions", {
          method: "PATCH", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ actionId: selectedPreparedAction.id, editType: "publish_dailymotion_audience", channel: "dailymotion", dailymotionForKids }),
        });
        const payload = await response.json().catch(() => null) as { action?: AgentPreparedAction; error?: string } | null;
        if (!response.ok || !payload?.action || payload.action.id !== selectedPreparedAction.id || readDailymotionAudience(payload.action.payload) !== dailymotionForKids) {
          throw new Error(getLocalizedErrorMessage(payload, locale, i18nT("publication_mode_update_failed")));
        }
        const updated = payload.action;
        setActions(current => current.map(action => action.id === updated.id ? updated : action));
      }
      showNotice("Dailymotion · " + boosterT(dailymotionForKids ? "dailymotion_for_kids" : "dailymotion_not_for_kids"));
    } catch (error) {
      showNotice(getLocalizedErrorMessage(error, locale, i18nT("publication_mode_update_failed")));
    } finally { setSavingDailymotionAudience(false); }
  }

  async function saveSnapchatMode(mode: SnapchatMode) {
    if (!selectedPreparedAction || !isMetaPilotChannelVisible("snapchat", metaPilotEnabled, premiumSocialAccess, xChannelAccess, snapchatAccess) || activePreviewChannel !== "snapchat" || savingSnapchatMode) return;
    if (mode === "spotlight" && publishMediaPreview?.kind !== "video") {
      showNotice(boosterT("snapchat_video_required"));
      return;
    }
    setSavingSnapchatMode(true);
    try {
      if (scheduledEditSession) {
        updateScheduledEditAction(action => ({ ...action, payload: applySnapchatMode(action.payload, mode) }));
      } else {
        const response = await fetch("/api/agent/actions", {
          method: "PATCH", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ actionId: selectedPreparedAction.id, editType: "publish_snapchat_mode", channel: "snapchat", mode }),
        });
        const payload = await response.json().catch(() => null) as { action?: AgentPreparedAction; error?: string } | null;
        if (!response.ok || !payload?.action || payload.action.id !== selectedPreparedAction.id) {
          throw new Error(getLocalizedErrorMessage(payload, locale, i18nT("publication_mode_update_failed")));
        }
        const updated = payload.action;
        setActions(current => current.map(action => action.id === updated.id ? updated : action));
      }
      showNotice(mode === "spotlight" ? "Snapchat · Spotlight" : "Snapchat · Story");
    } catch (error) {
      showNotice(getLocalizedErrorMessage(error, locale, i18nT("publication_mode_update_failed")));
    } finally { setSavingSnapchatMode(false); }
  }

  async function saveThreadsPublicationMode(mode: ThreadsPublicationMode) {
    if (!selectedPreparedAction || activePreviewChannel !== "threads" || !metaPilotEnabled || threadsModeSaveState === "saving") return;
    if (!isThreadsPublicationModeEnabled(mode, threadsPublicationPreferences)) { showNotice(i18nT("threads_ghost_disabled")); return; }
    setThreadsModeSaveState("saving");
    try {
      if (scheduledEditSession) {
        updateScheduledEditAction((action) => ({ ...action, payload: applyInrAgentThreadsPublicationSettings(action.payload || {}, mode) }));
      } else {
        const response = await fetch("/api/agent/actions", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ actionId: selectedPreparedAction.id, editType: "publish_threads_mode", channel: "threads", mode }) });
        const payload = await response.json().catch(() => null) as { action?: AgentPreparedAction; error?: string } | null;
        if (!response.ok || !payload?.action) throw new Error(getLocalizedErrorMessage(payload, locale, i18nT("publication_mode_update_failed")));
        const updatedAction = payload.action;
        setActions((current) => current.map((action) => action.id === updatedAction.id ? updatedAction : action));
      }
      showNotice(i18nT(mode === "ghost" ? "threads_mode_ghost" : "publication_mode_classic"));
    } catch (error) { showNotice(getLocalizedErrorMessage(error, locale, i18nT("publication_mode_update_failed"))); }
    finally { setThreadsModeSaveState("idle"); }
  }

  async function savePublishPinterestBoard(nextBoardId: string) {
    if (
      !selectedPreparedAction ||
      activePreviewChannel !== "pinterest" ||
      pinterestBoardSaveState === "saving"
    ) {
      return;
    }
    const board = pinterestBoards.find(
      (candidate) => candidate.id === nextBoardId
    );
    if (!board) return;

    setPinterestBoardSaveState("saving");
    setPinterestBoardsError("");
    try {
      if (scheduledEditSession) {
        updateScheduledEditAction((action) =>
          updateScheduledEditPinterestBoard(action, {
            boardId: board.id,
            boardName: board.name,
          })
        );
      } else {
        const response = await fetch("/api/agent/actions", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            actionId: selectedPreparedAction.id,
            editType: "publish_pinterest_board",
            channel: "pinterest",
            boardId: board.id,
            boardName: board.name,
          }),
        });
        const payload = (await response.json().catch(() => null)) as {
          action?: AgentPreparedAction;
          error?: string;
        } | null;
        if (!response.ok || !payload?.action) {
          throw new Error(
            getLocalizedErrorMessage(payload, locale, i18nT("publication_mode_update_failed"))
          );
        }
        const updatedAction = payload.action;
        setActions((current) =>
          current.map((action) =>
            action.id === updatedAction.id ? updatedAction : action
          )
        );
      }
    } catch (error) {
      const message =
        getLocalizedErrorMessage(error, locale, i18nT("publication_mode_update_failed"));
      setPinterestBoardsError(message);
      showNotice(message);
    } finally {
      setPinterestBoardSaveState("idle");
    }
  }

  async function uploadPublishMedia(
    file: File | null | undefined,
    mutation: Extract<PublishMediaMutation, "append" | "replace"> = publishMediaPreview?.kind === "video" ? "replace" : "append"
  ) {
    if (
      !file ||
      !selectedPreparedAction ||
      !activePreviewChannel ||
      publishMediaUploadState === "saving"
    )
      return;

    let mediaKind: "image" | "video";
    try {
      mediaKind = validateAgentPublishMediaFile(file);
    } catch {
      showNotice(i18nT("invalid_media"));
      return;
    }

    const optimizationRequirements = getMediaLibraryOptimizationRequirements({
      mediaType: mediaKind,
      sizeBytes: file.size,
      targetBytes:
        mediaKind === "image"
          ? AGENT_MEDIA_MAX_IMAGE_BYTES
          : AGENT_MEDIA_MAX_VIDEO_BYTES,
      name: file.name,
      mimeType: file.type,
    });
    if (optimizationRequirements.needsOptimization) {
      openMediaOptimizerForFiles([file], "publish");
      return;
    }

    if (
      mediaKind === "image" &&
      mutation === "append" &&
      publishImageLimitReached
    ) {
      showNotice(i18nT("max_images_channel", { count: publishImageMaxCount }));
      return;
    }

    setPublishMediaUploadState("saving");
    setNotice(null);

    try {
      const clientId = `agent-${Date.now()}-${file.name}-${file.size}`;
      const prepareResponse = await fetch("/api/media-library/upload", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          mode: "prepare",
          files: [
            {
              client_id: clientId,
              name: file.name,
              type: file.type,
              size: file.size,
              last_modified: file.lastModified,
            },
          ],
        }),
      });
      const preparePayload = await readAgentApiJson(
        prepareResponse,
        i18nT("publish_media_update_failed")
      );
      if (!prepareResponse.ok)
        throw new Error(
          getLocalizedErrorMessage(preparePayload, locale, i18nT("publish_media_update_failed"))
        );
      const prepared = Array.isArray(preparePayload?.items)
        ? preparePayload.items[0]
        : null;
      if (!prepared?.token || !prepared?.storage_path)
        throw new Error(i18nT("publish_media_update_failed"));

      const mediaInfo = await readAgentMediaFileInfo(file, mediaKind);

      const supabase = createClient();
      const { error: uploadError } = await supabase.storage
        .from(prepared.bucket || "inrcy-pro-media")
        .uploadToSignedUrl(prepared.storage_path, prepared.token, file, {
          contentType:
            prepared.content_type || file.type || "application/octet-stream",
        });
      if (uploadError) throw uploadError;

      const finalizeResponse = await fetch("/api/media-library/upload", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          mode: "finalize",
          source: "inr_agent",
          uploads: [
            {
              client_id: clientId,
              original_name: prepared.original_name || file.name,
              storage_path: prepared.storage_path,
              mime_type:
                prepared.content_type ||
                file.type ||
                "application/octet-stream",
              size_bytes: file.size,
              width: mediaInfo.width,
              height: mediaInfo.height,
              duration_seconds: mediaInfo.duration_seconds,
            },
          ],
        }),
      });
      const finalizePayload = await readAgentApiJson(
        finalizeResponse,
        i18nT("publish_media_update_failed")
      );
      if (!finalizeResponse.ok || !finalizePayload?.ok) {
        throw new Error(
          getLocalizedErrorMessage(finalizePayload, locale, i18nT("publish_media_update_failed"))
        );
      }
      const result = Array.isArray(finalizePayload?.results)
        ? finalizePayload.results.find((item: any) => item?.ok)
        : null;
      if (!result?.storage_path)
        throw new Error(i18nT("publish_media_update_failed"));

      await savePublishMediaPatch(
        {
          id: result.id || null,
          bucket: result.bucket_name || prepared.bucket || "inrcy-pro-media",
          bucketName:
            result.bucket_name || prepared.bucket || "inrcy-pro-media",
          path: result.storage_path,
          storagePath: result.storage_path,
          publicUrl: result.signed_url || "",
          url: result.signed_url || "",
          name:
            result.title ||
            prepared.original_name ||
            file.name ||
            (mediaKind === "video"
              ? i18nT("media_video")
              : i18nT("media_image")),
          title: result.title || prepared.original_name || file.name || "",
          type:
            result.mime_type ||
            prepared.content_type ||
            file.type ||
            "application/octet-stream",
          mimeType:
            result.mime_type ||
            prepared.content_type ||
            file.type ||
            "application/octet-stream",
          size: result.size_bytes || file.size || 0,
          width: result.width || mediaInfo.width || null,
          height: result.height || mediaInfo.height || null,
          duration:
            result.duration_seconds || mediaInfo.duration_seconds || null,
          duration_seconds:
            result.duration_seconds || mediaInfo.duration_seconds || null,
          kind: result.media_type || mediaKind,
          mediaType: result.media_type || mediaKind,
          source: "pro_media_library",
        },
        mediaKind === "video" ? "replace" : mutation
      );
      if (mediaKind === "image" && mutation === "append") {
        setPublishMediaActiveIndex(
          Math.min(publishImageCount, publishImageMaxCount - 1)
        );
      } else if (mediaKind === "video") {
        setPublishMediaActiveIndex(0);
      }
      showNotice(
        mediaKind === "video"
          ? i18nT("publish_video_updated")
          : mutation === "append"
          ? i18nT("publish_image_added")
          : i18nT("publish_image_updated")
      );
    } catch (error) {
      const message = getLocalizedErrorMessage(error, locale, i18nT("publish_media_update_failed"));
      setPublishMediaApplyFeedback({ scope: publishMediaApplyScope, tone: "error", message });
      showNotice(message);
    } finally {
      setPublishMediaUploadState("idle");
    }
  }

  const selectPublishMediaFromPicker = async (
    items: MediaLibraryPickerItem[]
  ) => {
    const item = items[0];
    if (!item) return;
    await selectPublishMediaFromLibrary(item);
  };

  async function removePublishMedia() {
    if (!selectedPreparedAction || publishMediaUploadState === "saving") return;
    setPublishMediaUploadState("saving");
    setNotice(null);

    try {
      await savePublishMediaPatch(null, "remove");
      if (publishMediaPreview?.kind === "image") {
        setPublishMediaActiveIndex((current) =>
          Math.max(0, Math.min(current, Math.max(0, publishImageCount - 2)))
        );
      } else {
        setPublishMediaActiveIndex(0);
      }
      showNotice(i18nT("publish_media_removed"));
    } catch {
      showNotice(i18nT("publish_media_remove_failed"));
    } finally {
      setPublishMediaUploadState("idle");
    }
  }

  async function removePublishMediaEverywhere() {
    if (!selectedPreparedAction || !activePreviewChannel || !currentPublishMediaRecord ||
      !publishMediaPreview || !canEditSelectedPublication || preparedChannels.length < 2 ||
      publishMediaUploadState === "saving" || pendingRemoval.current !== null) return;

    pendingRemoval.current = publishMediaApplyScope;
    const confirmed = await confirmInrcy({
      title: i18nT("media_remove_all_title"),
      message: i18nT("media_remove_all_confirm"),
      confirmLabel: i18nT("media_remove_everywhere"),
      cancelLabel: i18nT("annuler_49ba3292"),
      variant: "danger",
    });
    if (pendingRemoval.current !== publishMediaApplyScope) return;
    pendingRemoval.current = null;
    if (!confirmed) return;

    setPublishMediaUploadState("saving");
    setNotice(null);
    try {
      const result = await savePublishMediaPatch(null, "remove", {
        actionId: selectedPreparedAction.id,
        channel: activePreviewChannel,
        mediaIndex: publishMediaPreview.activeIndex,
        removalTarget: currentPublishMediaRecord,
        requireExactTarget: true,
        applyToAllChannels: true,
      });
      if (!result) throw new Error(i18nT("publish_media_remove_failed"));
      const count = result.appliedChannels.length;
      const label = (channel: string) => agentChannelLabel(apiChannelToUi[channel] || channel as ChannelKey, runtimeT);
      if (count) setPublishMediaActiveIndex(Math.max(0, Math.min(publishMediaPreview.activeIndex, publishImageCount - 2)));
      setPublishMediaApplyFeedback({
        scope: publishMediaRemovalScope,
        removed: true,
        tone: count ? "success" : "info",
        message: count ? i18nT(scheduledEditSession ? "media_remove_all_pending"
          : count === 1 ? "media_remove_all_done" : "media_remove_all_success", {
            count, channels: result.appliedChannels.map(label).join(", "),
          }) : i18nT("media_remove_all_unchanged"),
        skipped: result.skippedChannels.length ? i18nT("media_apply_skipped", {
          channels: result.skippedChannels.map(item => `${label(item.channel)} (${i18nT(`media_apply_skip_${item.code}`)})`).join(", "),
        }) : undefined,
      });
    } catch (error) {
      setPublishMediaApplyFeedback({
        scope: publishMediaApplyScope, tone: "error",
        message: getLocalizedErrorMessage(error, locale, i18nT("publish_media_remove_failed")),
      });
    } finally {
      setPublishMediaUploadState("idle");
    }
  }

  async function applyCurrentPublishMediaEverywhere(
    mutation: "append" | "replace" = publishMediaPreview?.kind === "image" ? "append" : "replace"
  ) {
    if (
      !currentPublishMediaRecord ||
      !activePreviewChannel ||
      !canEditSelectedPublication ||
      preparedChannels.length < 2 ||
      publishMediaUploadState === "saving"
    ) {
      return;
    }
    setPublishMediaUploadState("saving");
    setPublishMediaApplyFeedback(null);
    setNotice(null);
    try {
      const result = await savePublishMediaPatch(currentPublishMediaRecord, mutation, {
        applyToAllChannels: true,
        mediaIndex: publishMediaPreview?.activeIndex ?? 0,
      });
      if (!result) throw new Error(i18nT("publish_media_update_failed"));
      const channelLabels = (channels: string[]) => channels.map(channel =>
        agentChannelLabel(apiChannelToUi[channel] || channel as ChannelKey, runtimeT)
      ).join(", ");
      const skipped = result.skippedChannels.length
        ? i18nT("media_apply_skipped", {
            channels: result.skippedChannels.map(item => `${channelLabels([item.channel])} (${i18nT(`media_apply_skip_${item.code}`)})`).join(", "),
          })
        : undefined;
      const message = result.appliedChannels.length
        ? i18nT(scheduledEditSession ? "media_apply_pending_success" : "media_apply_success", {
            count: result.appliedChannels.length,
            channels: channelLabels(result.appliedChannels),
          })
        : result.unchangedChannels.length
          ? i18nT("media_apply_unchanged")
          : i18nT("media_apply_no_compatible_channel");
      setPublishMediaApplyFeedback({
        scope: publishMediaApplyScope,
        tone: result.appliedChannels.length ? "success" : result.unchangedChannels.length ? "info" : "error",
        message,
        skipped,
      });
    } catch (error) {
      setPublishMediaApplyFeedback({ scope: publishMediaApplyScope, tone: "error",
        message: getLocalizedErrorMessage(error, locale, i18nT("publish_media_update_failed")) });
    } finally {
      setPublishMediaUploadState("idle");
    }
  }

  function updatePublishCtaDraft(patch: Partial<typeof publishTextDraft>) {
    setPublishTextDraft((current) => ({ ...current, ...patch }));
  }

  function applyPublishPreferredCta(choice: BoosterPreferredCta) {
    const displayKey = boosterDisplayKeyFromAgentChannel(
      publishTextDraft.channel
    );
    const currentPost: BoosterChannelPost = {
      title: publishTextDraft.title,
      content: publishTextDraft.body,
      cta: publishTextDraft.cta,
      ctaMode: publishTextDraft.ctaMode,
      ctaUrl: publishTextDraft.ctaUrl,
      ctaPhone: publishTextDraft.ctaPhone,
                  ctaAction: publishTextDraft.ctaAction,
      hashtags: publishTextDraft.hashtags.split(/[\s,;]+/).filter(Boolean),
    };
    const patch = buildPreferredCtaPatch(
      displayKey,
      choice,
      currentPost,
      publishCtaDefaults,
      publishCtaDefaults?.aiLanguage
    );
    setPublishTextDraft((current) => ({
      ...current,
      cta: String(patch.cta ?? current.cta ?? ""),
      ctaMode: normalizeAgentCtaMode(patch.ctaMode ?? current.ctaMode),
      ctaUrl: String(patch.ctaUrl ?? current.ctaUrl ?? ""),
      ctaPhone: String(patch.ctaPhone ?? current.ctaPhone ?? ""),
      ctaAction: String(patch.ctaAction ?? current.ctaAction ?? ""),
    }));
  }

  async function savePublishText(
    options: { applyToAllChannels?: boolean } = {}
  ) {
    if (!selectedPreparedAction || publishSaveState === "saving") return;
    if (!scheduledEditSession && regenerationInFlight.current === selectedPreparedAction.id) return;
    const channel = publishTextDraft.channel;
    const body = publishTextDraft.body.trim();
    if (draftReview?.invalid) {
      showNotice(boosterT(draftReview.hint));
      return;
    }
    if (!channel || (!body && ((channel !== "snapchat" && channel !== "dailymotion") || options.applyToAllChannels))) {
      showNotice(i18nT("le_contenu_de_la_publication_est_d18cf916"));
      return;
    }
    if (
      (channel === "x" ||
        (options.applyToAllChannels && preparedChannels.includes("x"))) &&
      agentXPostContainsForbiddenUrl(publishTextDraft)
    ) {
      showNotice(X_FORBIDDEN_URL_ERROR);
      return;
    }

    if (scheduledEditSession) {
      updateScheduledEditAction((action) =>
        updateScheduledEditPublishText(
          action,
          channel,
          {
            title: publishTextDraft.title.trim(),
            body,
            cta: publishTextDraft.cta.trim(),
            ctaMode: publishTextDraft.ctaMode,
            ctaUrl: publishTextDraft.ctaUrl.trim(),
            ctaPhone: publishTextDraft.ctaPhone.trim(),
            ctaAction: publishTextDraft.ctaAction,
            hashtags: publishTextDraft.hashtags,
          },
          options.applyToAllChannels ? preparedChannels : []
        )
      );
      setPublishEditOpen(false);
      showNotice(
        options.applyToAllChannels
          ? i18nT("publish_content_applied_everywhere")
          : i18nT("texte_modifie_temporairement_valider_l_enregistr_97bc9fa5")
      );
      return;
    }

    setPublishSaveState("saving");
    setNotice(null);

    try {
      await flushPublishSoundtrackSaves(selectedPreparedAction);
      const response = await fetch("/api/agent/actions", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          actionId: selectedPreparedAction.id,
          editType: "publish_channel_text",
          channel,
          title: publishTextDraft.title.trim(),
          content: body,
          cta: publishTextDraft.cta.trim(),
          ctaMode: publishTextDraft.ctaMode,
          ctaUrl: publishTextDraft.ctaUrl.trim(),
          ctaPhone: publishTextDraft.ctaPhone.trim(),
            ctaAction: publishTextDraft.ctaAction,
          hashtags: publishTextDraft.hashtags,
          applyToAllChannels: options.applyToAllChannels === true,
        }),
      });
      const payload = (await readAgentApiJson(
        response,
        i18nT("modification_de_la_publication_impossible_e4568d66")
      )) as {
        action?: AgentPreparedAction;
        error?: string;
      };

      if (!response.ok || !payload?.action) {
        throw new Error(
          getLocalizedErrorMessage(payload, locale, i18nT("modification_de_la_publication_impossible_e4568d66"))
        );
      }

      const updatedAction = payload.action;
      setActions((current) =>
        current.map((action) =>
          action.id === updatedAction.id ? updatedAction : action
        )
      );
      setPublishEditOpen(false);
      if (inrAgentPublicationNeedsRevisionReview(updatedAction.payload)) await refreshScheduledActions(true);
      showNotice(
        options.applyToAllChannels
          ? i18nT("publish_content_applied_everywhere")
          : i18nT("publication_mise_a_jour_de5f8c83")
      );
    } catch (error) {
      showNotice(
        getLocalizedErrorMessage(error, locale, i18nT("modification_de_la_publication_impossible_e4568d66"))
      );
    } finally {
      setPublishSaveState("idle");
    }
  }

  async function patchCampaignAction(
    body: Record<string, unknown>,
    fallbackError: string
  ) {
    if (!selectedPreparedAction)
      throw new Error(i18nT("scheduled_action_not_found"));

    if (scheduledEditSession) {
      const nextAction = updateScheduledEditCampaign(
        scheduledEditSession.action,
        body
      );
      updateScheduledEditAction(() => nextAction);
      return nextAction;
    }

    const response = await fetch("/api/agent/actions", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        actionId: selectedPreparedAction.id,
        ...body,
      }),
    });
    const payload = (await response.json().catch(() => null)) as {
      action?: AgentPreparedAction;
      error?: string;
      detail?: string;
    } | null;

    if (!response.ok || !payload?.action) {
      throw new Error(getLocalizedErrorMessage(payload, locale, fallbackError));
    }

    const updatedAction = payload.action;
    setActions((current) =>
      current.map((action) =>
        action.id === updatedAction.id ? updatedAction : action
      )
    );
    return updatedAction;
  }

  async function loadMailAccountsForAgent() {
    setMailAccountsLoading(true);
    try {
      const response = await fetch("/api/integrations/status", {
        cache: "no-store",
      });
      const payload = (await response.json().catch(() => null)) as {
        mailAccounts?: AgentMailAccount[];
        accounts?: AgentMailAccount[];
        error?: string;
      } | null;
      if (!response.ok)
        throw new Error(getLocalizedErrorMessage(payload, locale, i18nT("mailboxes_unavailable")));
      const accounts = Array.isArray(payload?.mailAccounts)
        ? payload.mailAccounts
        : Array.isArray(payload?.accounts)
        ? payload.accounts.filter(
            (account) => (account as any)?.category === "mail"
          )
        : [];
      setMailAccounts(accounts);
    } catch {
      showNotice(i18nT("mailboxes_unavailable"));
    } finally {
      setMailAccountsLoading(false);
    }
  }

  async function openMailAccountEditor() {
    const current = asRecord(selectedPreparedAction?.payload?.mailAccount);
    setSelectedMailAccountId(
      firstSafeString(selectedPreparedAction?.payload?.accountId, current?.id)
    );
    setCampaignEditOpen(false);
    setMailAccountEditOpen(true);
    await loadMailAccountsForAgent();
  }

  async function saveCampaignMailAccount() {
    if (!selectedPreparedAction || campaignSaveState === "saving") return;
    if (!selectedMailAccountId) {
      showNotice(i18nT("mailbox_required"));
      return;
    }

    setCampaignSaveState("saving");
    try {
      await patchCampaignAction(
        { editType: "campaign_mail_account", accountId: selectedMailAccountId },
        i18nT("mailbox_update_failed")
      );
      setMailAccountEditOpen(false);
      showNotice(i18nT("mailbox_updated"));
    } catch {
      showNotice(i18nT("mailbox_update_failed"));
    } finally {
      setCampaignSaveState("idle");
    }
  }

  async function saveCampaignAttachments(attachments: CampaignAttachmentRef[]) {
    await patchCampaignAction(
      { editType: "campaign_attachments", attachments },
      i18nT("attachment_add_failed")
    );
  }

  async function uploadCampaignAttachment(filesInput: FileList | null) {
    if (!selectedPreparedAction || attachmentUploadState === "saving") return;
    const files = Array.from(filesInput || []).slice(0, 10);
    if (!files.length) return;

    const directFiles: File[] = [];
    const oversizedMedia: File[] = [];
    const oversizedUnsupported: File[] = [];
    for (const file of files) {
      const mediaType = detectUniversalUploadMediaType({
        name: file.name,
        mimeType: file.type,
      });
      if (mediaType === "image" || mediaType === "video") {
        const requirements = getMediaLibraryOptimizationRequirements({
          mediaType,
          sizeBytes: file.size,
          targetBytes: MEDIA_LIBRARY_EMAIL_TARGET_BYTES,
          name: file.name,
          mimeType: file.type,
        });
        if (requirements.needsOptimization) oversizedMedia.push(file);
        else directFiles.push(file);
      } else if (file.size <= MEDIA_LIBRARY_EMAIL_TARGET_BYTES) {
        directFiles.push(file);
      } else {
        oversizedUnsupported.push(file);
      }
    }

    if (!directFiles.length) {
      if (oversizedUnsupported.length > 0) {
        showNotice(
          i18nT("attachment_too_large_unoptimizable", {
            file: oversizedUnsupported[0].name,
          })
        );
      }
      if (oversizedMedia.length > 0) {
        openMediaOptimizerForFiles(oversizedMedia, "campaign");
      }
      return;
    }

    setAttachmentUploadState("saving");
    try {
      const supabase = createClient();
      const { data: auth } = await supabase.auth.getUser();
      const userId = auth?.user?.id
        ? resolveActiveBrowserUserId(auth.user.id)
        : null;
      const uploaded: CampaignAttachmentRef[] = [];

      for (const file of directFiles) {
        const path = makeAttachmentPath(file.name || "piece-jointe", userId);
        const { error } = await supabase.storage
          .from("inrbox_attachments")
          .upload(path, file, {
            cacheControl: "3600",
            upsert: false,
            contentType: file.type || "application/octet-stream",
          });
        if (error) throw error;
        uploaded.push({
          bucket: "inrbox_attachments",
          path,
          name: file.name || "piece-jointe",
          type: file.type || "application/octet-stream",
          size: file.size || 0,
        });
      }

      const current = normalizeCampaignAttachmentRefs(
        selectedPreparedAction.payload?.attachments
      );
      await saveCampaignAttachments([...current, ...uploaded].slice(0, 10));
      showNotice(
        oversizedUnsupported.length > 0
          ? i18nT("attachments_added_with_warning", {
              count: uploaded.length,
              file: oversizedUnsupported[0].name,
            })
          : i18nT("attachments_added", { count: uploaded.length })
      );
    } catch {
      showNotice(i18nT("attachment_add_failed"));
    } finally {
      setAttachmentUploadState("idle");
    }

    if (oversizedMedia.length > 0) {
      openMediaOptimizerForFiles(oversizedMedia, "campaign");
    }
  }

  async function addCampaignAttachmentsFromMediaLibrary(
    items: MediaLibraryPickerItem[]
  ) {
    if (!selectedPreparedAction || attachmentUploadState === "saving")
      return false;
    const picked = items.slice(0, 10).map((item) => ({
      bucket: item.bucket_name || "inrcy-pro-media",
      path: item.storage_path,
      name:
        item.title ||
        item.storage_path.split("/").pop() ||
        (item.media_type === "video"
          ? i18nT("media_video_inrcy")
          : i18nT("media_image_inrcy")),
      type:
        item.mime_type ||
        (item.media_type === "video" ? "video/mp4" : "image/jpeg"),
      size: item.size_bytes || 0,
    })) as CampaignAttachmentRef[];
    if (!picked.length) return false;

    setAttachmentUploadState("saving");
    try {
      const current = normalizeCampaignAttachmentRefs(
        selectedPreparedAction.payload?.attachments
      );
      await saveCampaignAttachments([...current, ...picked].slice(0, 10));
      showNotice(i18nT("attachments_library_added", { count: picked.length }));
      return true;
    } catch {
      showNotice(i18nT("attachment_add_failed"));
      return false;
    } finally {
      setAttachmentUploadState("idle");
    }
  }

  async function handleOptimizedAgentMedia(item: MediaOptimizerItem) {
    const request = mediaOptimizerRequest;
    if (!request) {
      throw new Error(i18nT("optimized_media_destination_unavailable"));
    }

    if (
      request.destination === "campaign" &&
      Number(item.size_bytes || 0) > MEDIA_LIBRARY_EMAIL_TARGET_BYTES
    ) {
      throw new Error(i18nT("optimized_media_still_too_large"));
    }

    const inserted =
      request.destination === "campaign"
        ? await addCampaignAttachmentsFromMediaLibrary([item])
        : await selectPublishMediaFromLibrary(item);
    if (!inserted) {
      throw new Error(i18nT("optimized_media_insert_failed"));
    }
    setMediaOptimizerCompleted(true);
  }

  async function removeCampaignAttachment(path: string) {
    if (!selectedPreparedAction || attachmentUploadState === "saving") return;
    setAttachmentUploadState("saving");
    try {
      const current = normalizeCampaignAttachmentRefs(
        selectedPreparedAction.payload?.attachments
      );
      await saveCampaignAttachments(
        current.filter((attachment) => attachment.path !== path)
      );
      showNotice(i18nT("attachment_removed"));
    } catch {
      showNotice(i18nT("attachment_remove_failed"));
    } finally {
      setAttachmentUploadState("idle");
    }
  }

  async function saveCampaignAsDraft() {
    if (!selectedPreparedAction || campaignDraftSaveState === "saving") return;
    if (scheduledEditSession) {
      showNotice(i18nT("scheduled_edit_save_first"));
      setCampaignDraftConfirmOpen(false);
      return;
    }

    setCampaignDraftSaveState("saving");
    setNotice(null);

    try {
      const response = await fetch("/api/agent/actions", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          actionId: selectedPreparedAction.id,
          editType: "save_campaign_draft",
        }),
      });
      const payload = (await response.json().catch(() => null)) as {
        action?: AgentPreparedAction;
        draftId?: string | null;
        error?: string;
      } | null;

      if (!response.ok || !payload?.action) {
        throw new Error(getLocalizedErrorMessage(payload, locale, i18nT("draft_save_failed")));
      }

      const updatedAction = payload.action;
      setActions((current) =>
        current.map((action) =>
          action.id === updatedAction.id ? updatedAction : action
        )
      );
      setCampaignDraftConfirmOpen(false);
      showNotice(i18nT("campaign_draft_saved"));
    } catch {
      showNotice(i18nT("draft_save_failed"));
    } finally {
      setCampaignDraftSaveState("idle");
    }
  }

  async function savePublishAsDraft() {
    if (!selectedPreparedAction || campaignDraftSaveState === "saving") return;
    if (scheduledEditSession) {
      showNotice(i18nT("scheduled_edit_save_first"));
      setCampaignDraftConfirmOpen(false);
      return;
    }

    setCampaignDraftSaveState("saving");
    setNotice(null);

    try {
      await flushPublishSoundtrackSaves(selectedPreparedAction);
      const response = await fetch("/api/agent/actions", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          actionId: selectedPreparedAction.id,
          editType: "save_publish_draft",
        }),
      });
      const payload = (await response.json().catch(() => null)) as {
        action?: AgentPreparedAction;
        draftId?: string | null;
        error?: string;
      } | null;

      if (!response.ok || !payload?.action) {
        throw new Error(getLocalizedErrorMessage(payload, locale, i18nT("draft_save_failed")));
      }

      const updatedAction = payload.action;
      setActions((current) =>
        current.map((action) =>
          action.id === updatedAction.id ? updatedAction : action
        )
      );
      setCampaignDraftConfirmOpen(false);
      showNotice(i18nT("publication_draft_saved"));
    } catch {
      showNotice(i18nT("draft_save_failed"));
    } finally {
      setCampaignDraftSaveState("idle");
    }
  }

  async function savePublicationChannelSelection(nextChannels: ChannelKey[], tiktokPublicationSettings?: TiktokPublicationSettings | null, confirmPending = false) {
    let action = selectedPreparedAction;
    if (!action || !canEditPublicationChannels || publishChannelSelectionBusy.current) return;
    const confirmingTiktok = confirmPending && (unvalidatedPublicationChannels.includes("tiktok") || automaticTiktokReview);
    const enablingScheduledTiktok = !selectedPublishChannels.includes("tiktok") && (scheduledEditSession || ["validated", "scheduled"].includes(action.status));
    if (nextChannels.includes("tiktok") && preparedChannels.includes("tiktok") && (confirmingTiktok || enablingScheduledTiktok) && !tiktokPublicationSettings) {
      if (tiktokSessionCheckInFlightRef.current) return;
      const reviewSignature = tiktokCurrentReviewSignature;
      const reusableSettings = await resolveAgentTiktokSessionSettings();
      // Navigation or editing during the account check invalidates this intent.
      if (tiktokReviewSignatureRef.current !== reviewSignature) return;
      if (!reusableSettings) {
        openAgentTiktokSettings({ kind: "channel_selection", channels: nextChannels, confirmPending });
        return;
      }
      tiktokPublicationSettings = reusableSettings;
    }
    const nextPayload = withInrAgentPublicationChannelSelection({ ...action.payload, ...(tiktokPublicationSettings ? { tiktokPublicationSettings } : {}) }, preparedChannels.map(boosterChannelKeyFromAgentChannel), nextChannels.map(boosterChannelKeyFromAgentChannel));
    publishChannelSelectionBusy.current = true;
    setPublishChannelSelectionSaving(true);
    try {
      action = await flushPublishSoundtrackSaves(action);
      const response = await fetch(scheduledEditSession ? `/api/agent/scheduled-actions/${scheduledEditSession.scheduledAction.id}` : "/api/agent/actions", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ actionId: scheduledEditSession ? undefined : action.id, editType: "publish_channel_selection", channels: nextChannels.map(boosterChannelKeyFromAgentChannel), expectedUpdatedAt: scheduledEditSession?.scheduledAction.updatedAt || action.updatedAt || null, confirmPending, ...(tiktokPublicationSettings ? { tiktokPublicationSettings } : {}) }),
      });
      const result = await response.json().catch(() => null) as { action?: AgentPreparedAction; scheduledActions?: AgentScheduledAction[]; error?: string } | null;
      if (!response.ok || !result || (!result.action && !result.scheduledActions?.length)) throw publicationValidationError(result) ?? new Error(getLocalizedErrorMessage(result, locale, i18nT("publication_channel_selection_failed")));
      const saved = result.action;
      if (saved) setActions(current => current.map(item => item.id === saved.id ? saved : item));
      if (scheduledEditSession) {
        const scheduled = result.scheduledActions?.find(item => item.id === scheduledEditSession.scheduledAction.id);
        if (scheduled) setScheduledEditSession(current => {
          if (!current || current.scheduledAction.id !== scheduled.id) return current;
          const updated = { ...current.action, payload: { ...nextPayload, publicationChannelSelection: saved?.payload.publicationChannelSelection || scheduled.payload.publicationChannelSelection }, updatedAt: scheduled.updatedAt };
          return { ...current, scheduledAction: scheduled, action: updated, baselineSignature: current.dirty ? current.baselineSignature : preparedActionDirtySignature(updated) };
        });
      }
      if (scheduledEditSession || saved?.status === "scheduled" || saved?.status === "validated") await refreshScheduledActions(true);
      const emptyChannels = nextChannels.filter(key => !preparedChannels.includes(key));
      if (emptyChannels.length) {
        selectPreviewChannel(emptyChannels[0]);
        showNotice(i18nT("publication_channel_empty"));
      } else if (confirmPending) {
        showNotice(i18nT("publication_additional_channels_validated"));
      } else if (nextChannels.length < selectedPublishChannels.length) {
        showNotice(i18nT(nextChannels.length ? "publication_channel_content_retained" : "publication_channel_selection_required"));
      }
    } catch (error) {
      showNotice(PublicationScheduleValidationError.localizedMessage(error) ?? getLocalizedErrorMessage(error, locale, i18nT("publication_channel_selection_failed")));
      await refreshActions(true);
    } finally {
      publishChannelSelectionBusy.current = false;
      setPublishChannelSelectionSaving(false);
    }
  }

  async function prepareAdditionalPublicationChannel(channel: ChannelKey) {
    const action = selectedPreparedAction;
    if (!action || !canEditPublicationChannels || publishChannelSelectionBusy.current || !agentConnectedChannels?.[channel]) return;
    const sourceId = scheduledEditSession
      ? firstSafeString(action.payload.sourceActionId, asRecord(action.payload.publishPayload)?.inrAgentActionId)
      : action.id;
    if (!sourceId) { showNotice(i18nT("publication_new_channel_unavailable")); return; }
    publishChannelSelectionBusy.current = true;
    setPublicationChannelPreparing(channel);
    setPublishChannelSelectionSaving(true);
    showNotice(i18nT("publication_channel_preparing"));
    try {
      const response = await fetch("/api/agent/actions/regenerate-channel", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ actionId: sourceId, channel: boosterChannelKeyFromAgentChannel(channel), kind: "content", scope: "channel", prepareMissingChannel: true }),
      });
      const result = await response.json().catch(() => null) as { action?: AgentPreparedAction; scheduledActions?: AgentScheduledAction[]; error?: string } | null;
      if (!response.ok || !result?.action) throw new Error(getLocalizedErrorMessage(result, locale, i18nT("publication_channel_selection_failed")));
      const saved = result.action;
      setActions(current => current.map(item => item.id === saved.id ? saved : item));
      if (scheduledEditSession) {
        const scheduled = result.scheduledActions?.find(item => item.id === scheduledEditSession.scheduledAction.id);
        if (scheduled) setScheduledEditSession(current => {
          if (!current || current.scheduledAction.id !== scheduled.id) return current;
          const channelKey = boosterChannelKeyFromAgentChannel(channel);
          const maps = Object.fromEntries(["postByChannel", "imagesByChannel", "videoByChannel", "mediaModeByChannel"].map(key => [key, {
            ...(asRecord(current.action.payload[key]) || {}), ...(asRecord(saved.payload[key])?.[channelKey] !== undefined ? { [channelKey]: asRecord(saved.payload[key])![channelKey] } : {}),
          }]));
          const updated = { ...current.action, targetChannels: [...new Set([...current.action.targetChannels, channelKey])], updatedAt: scheduled.updatedAt,
            payload: { ...current.action.payload, ...maps, publicationChannelSelection: saved.payload.publicationChannelSelection } };
          return { ...current, scheduledAction: scheduled, action: updated, baselineSignature: current.dirty ? current.baselineSignature : preparedActionDirtySignature(updated) };
        });
      }
      selectPreviewChannel(channel);
      if (["scheduled", "validated"].includes(saved.status)) await refreshScheduledActions(true);
      showNotice(i18nT("publication_new_channel_ready"));
    } catch (error) {
      showNotice(getLocalizedErrorMessage(error, locale, i18nT("publication_channel_selection_failed")));
    } finally {
      publishChannelSelectionBusy.current = false;
      setPublicationChannelPreparing(null);
      setPublishChannelSelectionSaving(false);
    }
  }

  function updateScheduledEditAction(
    updater: (action: AgentPreparedAction) => AgentPreparedAction
  ) {
    setScheduledEditSession((current) => {
      if (!current) return current;
      const nextAction = updater(current.action);
      return {
        ...current,
        action: nextAction,
        dirty:
          preparedActionDirtySignature(nextAction) !==
          current.baselineSignature,
      };
    });
  }

  function openAgentConfirmDialog(
    config: NonNullable<AgentConfirmDialogState>
  ) {
    setAgentConfirmDialog(config);
  }

  function requestAutomationToggle(key: AutomationKey) {
    if (loadState === "loading" || saveState === "saving") return;
    if (configs[key].enabled) { void setAutomationEnabled(key, false); return; }
    openAgentConfirmDialog({
      title: key === "publish" && configs[key].validation === settingsOptions.publish.validation.find((option) => option.value === "admin_automatic_publish")?.label
        ? i18nT("automatic_publish_confirm_title")
        : i18nT("automation_enable_confirm_title"),
      message: key === "publish" && configs[key].validation === settingsOptions.publish.validation.find((option) => option.value === "admin_automatic_publish")?.label
        ? i18nT("automatic_publish_confirm_message")
        : i18nT("automation_enable_confirm_message"),
      confirmLabel: key === "publish" && configs[key].validation === settingsOptions.publish.validation.find((option) => option.value === "admin_automatic_publish")?.label
        ? i18nT("automatic_publish_confirm_action")
        : i18nT("automation_enable_confirm_yes"),
      alternateLabel: i18nT("automation_enable_confirm_verify"),
      hideCancel: true,
      onConfirm: async () => { await setAutomationEnabled(key, true); },
      onAlternate: () => { setPublicationIdeasOpen(false); setSettingsKey(key); },
    });
  }

  async function confirmAgentDialog() {
    const dialog = agentConfirmDialog;
    if (!dialog) return;
    setAgentConfirmDialog(null);
    await dialog.onConfirm();
  }

  async function confirmAgentDialogAlternate() {
    const dialog = agentConfirmDialog;
    if (!dialog?.onAlternate) return;
    setAgentConfirmDialog(null);
    await dialog.onAlternate();
  }

  function exitScheduledEditSession(
    options: {
      silent?: boolean;
      force?: boolean;
      onAfterExit?: () => void;
      canContinue?: () => boolean;
      onDecision?: () => void;
    } = {}
  ) {
    const session = scheduledEditSession;
    if (options.canContinue?.() === false) { options.onDecision?.(); return false; }
    if (!session) {
      options.onAfterExit?.();
      options.onDecision?.();
      return true;
    }

    const restorePreviousState = () => {
      const current = scheduledEditorScopeRef.current;
      if (options.canContinue?.() === false || current.activeAccountId !== activeAccountId || current.actorUserId !== actorUserId || current.session?.scheduledAction.id !== session.scheduledAction.id || current.session.scheduledAction.updatedAt !== session.scheduledAction.updatedAt || preparedActionDirtySignature(current.session.action) !== preparedActionDirtySignature(session.action)) { options.onDecision?.(); return false; }
      setScheduledEditSession(null);
      setValidationChoiceOpen(false);
      setValidationScheduleOpen(false);
      setPublishEditChoiceOpen(false);
      setPublishEditOpen(false);
      setPublishMediaPreviewOpen(false);
      setCampaignEditOpen(false);
      setMailTextEditOpen(false);
      setRecipientsPreviewOpen(false);
      recipientsEditor.close();
      setAttachmentPreviewOpen(false);
      setMailAccountEditOpen(false);
      setSelectedKey(session.previousSelectedKey);
      if (!options.silent) {
        showNotice(i18nT("scheduled_edit_cancelled"));
      }
      options.onAfterExit?.();
      options.onDecision?.();
      return true;
    };

    if (!options.force) {
      const hasChanges = session.dirty;
      if (!hasChanges) {
        return restorePreviousState();
      }
      void confirmInrcy({
        eyebrow: i18nT("edition_inragent_f58f5494"),
        title: i18nT("continuer_sans_sauvegarder_c43811c9"),
        message: i18nT("les_modifications_en_cours_seront_perdues_09635085"),
        confirmLabel: i18nT("continuer_129ffff9"),
        cancelLabel: i18nT("annuler_49ba3292"),
        variant: "danger",
      }).then((confirmed) => {
        if (confirmed) restorePreviousState();
        else options.onDecision?.();
      }).catch(() => options.onDecision?.());
      return false;
    }

    return restorePreviousState();
  }

  useInrAssistantRefresh({ topics: ["agents"], accountId: activeAccountId, blocked: Boolean(settingsKey || publicationIdeasOpen || scheduledEditSession || campaignEditOpen || publishEditOpen || publishEditChoiceOpen || mailTextEditOpen || recipientsEditor.isOpen || mailAccountEditOpen || scheduleOnlyEdit || automationScheduleEdit || scheduleOpen || validationChoiceOpen || validationScheduleOpen || tiktokSettingsOpen || agentConfirmDialog || prepareNowConfirm || publishRegeneration || publicationChannelPreparing || agentReferenceBusy || publishChannelSelectionSaving) || saveState === "saving" || publicationIdeasSaveState === "saving" || campaignSaveState === "saving" || publishSaveState === "saving" || scheduleMutationState === "saving" || validationScheduleState === "saving" || publicationRestoreState === "saving", refresh: ({ canApply }) => refreshAssistantData(canApply) });

  useUnsavedExitGuard({
    active: Boolean(scheduledEditSession),
    shouldBlock: scheduledEditDirty,
    onConfirmExit: () => {
      exitScheduledEditSession({ silent: true, force: true });
    },
    eyebrow: i18nT("edition_inragent_f58f5494"),
    title: i18nT("continuer_sans_sauvegarder_c43811c9"),
    message: i18nT("les_modifications_en_cours_seront_perdues_09635085"),
    confirmLabel: i18nT("continuer_129ffff9"),
    cancelLabel: i18nT("annuler_49ba3292"),
    variant: "danger",
  });

  function requestPlanningWorkspace(target: "calendar" | "help", canContinue: () => boolean = () => true): Promise<void> {
    return new Promise((resolve, reject) => {
      let applied = false;
      exitScheduledEditSession({ silent: true, canContinue, onAfterExit: () => {
        if (!canContinue()) return;
        if (target === "help") setHelpOpen(true);
        else { setScheduleOpen(true); void refreshPlanning(); }
        applied = true;
      }, onDecision: () => { if (applied) resolve(); else reject(new Error("Planning navigation was cancelled or changed")); } });
    });
  }
  useInrAssistantPlanningWorkspaceControls({ enabled: workspace === "publications", calendarOpen: scheduleOpen, helpOpen,
    stateKey: JSON.stringify([selected.key, scheduledEditSession?.scheduledAction.id, scheduledEditSession?.scheduledAction.updatedAt]),
    busy: scheduleMutationState === "saving" || publishSaveState === "saving" || Boolean(agentConfirmDialog), open: requestPlanningWorkspace, closeHelp: () => setHelpOpen(false) });

  function requestAgentSettings(open: boolean, canContinue: () => boolean): Promise<void> {
    return new Promise((resolve, reject) => {
      if (manualPlanningOnly || (workspace !== 'publications' && workspace !== 'stats') || !canContinue()) { reject(new Error('agent_settings_unavailable')); return; }
      let applied = false;
      exitScheduledEditSession({ silent: true, canContinue, onAfterExit: () => {
        if (!canContinue()) return;
        setPublicationIdeasOpen(false); setSettingsKey(open ? selected.key : null); applied = true;
      }, onDecision: () => { if (applied) resolve(); else reject(new Error('agent_settings_cancelled_or_changed')); } });
    });
  }
  useInrAssistantAgentSettingsControls({ enabled: !manualPlanningOnly && (workspace === 'publications' || workspace === 'stats'),
    agent: selected.key === 'publish' || selected.key === 'stats' ? selected.key : null, open: Boolean(settingsAutomation && settingsConfig && settingsKey === selected.key && !publicationIdeasOpen),
    busy: loadState === 'loading' || saveState === 'saving' || agentReferenceBusy || settingsPublicationIdeaVoiceBusy || publicationIdeasSaveState === 'saving' || Boolean(agentConfirmDialog),
    stateKey: JSON.stringify([selected.key, scheduledEditSession?.scheduledAction.id, scheduledEditSession?.scheduledAction.updatedAt]), request: requestAgentSettings });

  async function openScheduledActionEditor(actionId: string | null | undefined, canContinue: () => boolean = () => true) {
    if (!actionId || !canContinue()) return;
    const openVersion = ++scheduledEditorOpenVersion.current;
    if (scheduledEditSession) {
      if (scheduledEditSession.scheduledAction.id === actionId) return;
      if (
        !exitScheduledEditSession({
          silent: true,
          canContinue,
          onAfterExit: () => openScheduledActionEditor(actionId, canContinue),
        })
      ) {
        return;
      }
    }
    const scheduledAction = scheduledActions.find(
      (item) => item.id === actionId
    );
    if (!scheduledAction) {
      showNotice(i18nT("scheduled_action_not_found"));
      return;
    }
    if (isScheduledSimpleMailAction(scheduledAction)) {
      const params = new URLSearchParams({
        folder: "mails",
        scheduled_edit_id: scheduledAction.id,
      });
      router.push(`/dashboard/mails?${params.toString()}`);
      return;
    }

    if (isScheduledStatsAction(scheduledAction)) {
      setScheduleOpen(false);
      setValidationChoiceOpen(false);
      setValidationScheduleOpen(false);
      setSelectedKey("stats");
      return;
    }

    const sourceActionId = firstSafeString(scheduledAction.payload.sourceActionId,
      asRecord(scheduledAction.payload.publishPayload)?.inrAgentActionId);
    if (scheduledAction.actionType === "publication" && scheduledAction.targetTool === "booster" && sourceActionId) {
      // Edit the same authoritative publication, rather than a detached
      // scheduled snapshot that could keep an obsolete approval.
      const sourceAction = actions.find(action => action.id === sourceActionId);
      if (!sourceAction || !canReviseInrAgentPublication(sourceAction)) {
        showNotice(i18nT("scheduled_action_not_openable"));
        return;
      }
      setScheduleOpen(false);
      setValidationChoiceOpen(false);
      setValidationScheduleOpen(false);
      setScheduledEditSession(null);
      setSelectedPreparedActionId(sourceAction.id);
      setSelectedKey("publish");
      return;
    }

    const accountAtOpen = activeAccountId, actorAtOpen = actorUserId;
    const stillCurrent = () => canContinue() && openVersion === scheduledEditorOpenVersion.current
      && scheduledEditorScopeRef.current.activeAccountId === accountAtOpen
      && scheduledEditorScopeRef.current.actorUserId === actorAtOpen;
    let previewAction = scheduledAction;
    const workspaceId = scheduledPublicationPreviewWorkspaceId(scheduledAction.payload);
    if (workspaceId) {
      try {
        const workspace = await loadMediaPublicationWorkspace({ workspaceId });
        if (!stillCurrent()) return;
        previewAction = { ...scheduledAction, payload: withScheduledPublicationWorkspacePreview(scheduledAction.payload, workspace, scheduledAction.channels) };
      } catch (error) {
        if (stillCurrent()) showNotice(getLocalizedErrorMessage(error, locale, i18nT("scheduled_action_not_openable")));
        return;
      }
    }
    if (!stillCurrent()) return;
    const action = scheduledActionToPreparedAction(previewAction, snapchatAccess);
    if (!action) {
      showNotice(i18nT("scheduled_action_not_openable"));
      return;
    }
    const nextKey = (action.automationKey ||
      scheduledAutomationKey(scheduledAction)) as AutomationKey;
    setScheduleOpen(false);
    setValidationChoiceOpen(false);
    setValidationScheduleOpen(false);
    setSelectedKey(nextKey);
    clearPublicationScheduleBatch(scheduledEditBatchOwnerRef.current);
    setScheduledEditSession({
      scheduledAction,
      action,
      previousSelectedKey: selectedKey,
      baselineSignature: preparedActionDirtySignature(action),
      dirty: false,
    });
    showNotice(i18nT("scheduled_action_edit_opened"));
  }

  async function patchScheduledAction(
    actionId: string,
    body: Record<string, unknown>
  ) {
    const response = await fetch(`/api/agent/scheduled-actions/${actionId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", "X-Inrcy-Expected-Account-Id": activeAccountId },
      body: JSON.stringify({
        ...body,
        expectedUpdatedAt: body.expectedUpdatedAt ?? (scheduledEditSession?.scheduledAction.id === actionId
          ? scheduledEditSession.scheduledAction.updatedAt
          : scheduledActions.find(action => action.id === actionId)?.updatedAt),
      }),
    });
    const payload = (await readAgentApiJson(
      response,
      i18nT("schedule_update_failed")
    )) as {
      scheduledAction?: AgentScheduledAction;
      error?: string;
      tableMissing?: boolean;
    };
    if (!response.ok || !payload?.scheduledAction) {
      if (payload?.tableMissing) setScheduledActionsTableMissing(true);
      throw Object.assign(publicationValidationError(payload) ?? new Error(getLocalizedErrorMessage(payload, locale, i18nT("schedule_update_failed"))), { status: response.status, scheduleRejectedBeforeMutation: response.status === 400 && (payload as Record<string, unknown>)?.scheduleRejectedBeforeMutation === true });
    }
    return payload.scheduledAction;
  }

  async function createExtraScheduledAction(body: Record<string, unknown>) {
    const payload = await postBoosterScheduledAction({ expectedAccountId: activeAccountId, source: "manual", timezone: agentSettings.timezone || "Europe/Paris", ...body });
    if (!payload.scheduledAction) throw new Error(i18nT("schedule_update_failed"));
    return payload.scheduledAction as AgentScheduledAction;
  }

  function applySavedScheduledEdit(
    savedActions: AgentScheduledAction[],
    options: { closeEdit?: boolean } = {}
  ) {
    if (savedActions.length) {
      const savedIds = new Set(savedActions.map((action) => action.id));
      setScheduledActions((current) => [
        ...savedActions,
        ...current.filter((action) => !savedIds.has(action.id)),
      ]);
    }
    if (options.closeEdit !== false) {
      exitScheduledEditSession({ silent: true, force: true });
    } else if (savedActions[0]) {
      setScheduledEditSession((current) =>
        current
          ? {
              ...current,
              scheduledAction: savedActions[0],
              baselineSignature: preparedActionDirtySignature(current.action),
              dirty: false,
            }
          : current
      );
    }
  }

  async function saveScheduledEditPublication(
    selections: PublishScheduleSelection[],
    tiktokPublicationSettings?: TiktokPublicationSettings | null
  ) {
    const session = scheduledEditSession;
    const stillCurrent = () => {
      const current = scheduledEditorScopeRef.current;
      return Boolean(session && current.session
        && current.activeAccountId === activeAccountId && current.actorUserId === actorUserId
        && current.session.scheduledAction.id === session.scheduledAction.id
        && current.session.scheduledAction.updatedAt === session.scheduledAction.updatedAt
        && preparedActionDirtySignature(current.session.action) === preparedActionDirtySignature(session.action));
    };
    if (!session) return;
    if (!selections.length) {
      throw new Error(i18nT("schedule_channels_required"));
    }

    const grouped = Array.from(
      selections.reduce<Map<string, BoosterChannelKey[]>>(
        (groups, selection) => {
          const channels = groups.get(selection.scheduledAt) || [];
          if (!channels.includes(selection.channel))
            channels.push(selection.channel);
          groups.set(selection.scheduledAt, channels);
          return groups;
        },
        new Map<string, BoosterChannelKey[]>()
      )
    );
    if (!grouped.length) {
      throw new Error(i18nT("schedule_channels_required"));
    }
    const reviewedAction = tiktokPublicationSettings ? {
      ...session.action, payload: { ...session.action.payload, tiktokPublicationSettings,
        publishPayload: { ...(asRecord(session.action.payload.publishPayload) || {}), tiktokPublicationSettings } },
    } : session.action;

    const intent = JSON.stringify({ account: activeAccountId, id: session.scheduledAction.id, selections, action: preparedActionDirtySignature(reviewedAction) });
    const requests = grouped.map(([scheduledAt, channels], index) => ({ key: String(index), kind: index === 0 ? "PATCH" as const : "POST" as const,
      ...(index === 0 ? { targetId: session.scheduledAction.id } : {}), body: {
        expectedAccountId: activeAccountId, source: "manual", timezone: agentSettings.timezone || "Europe/Paris",
        ...scheduledEditUpdateFromAction(reviewedAction, { scheduledAt, channels, snapchatAccess }),
        ...(index === 0 ? { expectedUpdatedAt: session.scheduledAction.updatedAt } : {}),
      } }));
    let batch;
    try { batch = await preparePublicationScheduleBatch({ owner: scheduledEditBatchOwnerRef.current,
      scope: "agent:" + activeAccountId + ":" + session.scheduledAction.id, accountId: activeAccountId, actorUserId,
      intent, selectionSignature: JSON.stringify(selections), requests,
      allowRebase: preparedActionDirtySignature(session.action) === session.baselineSignature }); }
    catch { throw new Error(i18nT("schedule_partial_changed")); }
    const savedActions: AgentScheduledAction[] = [];
    try {
      for (let index = 0; index < grouped.length; index += 1) {
        if (!stillCurrent()) throw new Error(i18nT("schedule_update_failed"));
        const saved = await savePublicationScheduleGroup<AgentScheduledAction>(batch, String(index), requests[index].body, payload => index === 0
          ? patchScheduledAction(session.scheduledAction.id, payload)
          : createExtraScheduledAction(payload));
        if (!stillCurrent()) return;
        savedActions.push(saved);
        // Make each durable receipt visible even if a later group fails.
        setScheduledActions(current => [saved, ...current.filter(action => action.id !== saved.id)]);
      }
      completePublicationScheduleBatch(scheduledEditBatchOwnerRef.current);
      applySavedScheduledEdit(savedActions, { closeEdit: false });
      await Promise.all([refreshScheduledActions(true), refreshActions(true)]);
    } catch (error) {
      if (!stillCurrent()) throw error;
      await Promise.all([refreshScheduledActions(true), refreshActions(true)]);
      const progress = publicationScheduleBatchProgress(scheduledEditBatchOwnerRef.current);
      const validation = error instanceof PublicationScheduleValidationError ? error : publicationValidationError(asRecord(error)?.payload);
      if (progress.saved) {
        const summary = i18nT("schedule_partial_saved", { saved: progress.saved, total: progress.total });
        throw new PublicationScheduleValidationError(validation ? summary + " " + validation.message : summary);
      }
      throw validation ?? error;
    }
  }

  async function saveScheduledEditCampaign(scheduledAt: string) {
    const session = scheduledEditSession;
    if (!session) return;
    const saved = await patchScheduledAction(
      session.scheduledAction.id,
      scheduledEditUpdateFromAction(session.action, { scheduledAt, snapchatAccess })
    );
    applySavedScheduledEdit([saved], { closeEdit: false });
    await refreshScheduledActions(true);
  }

  async function performDeleteScheduledEditAction(
    session: ScheduledActionEditSession
  ) {
    setScheduleMutationState("saving");
    setNotice(null);
    try {
      const response = await fetch(
        `/api/agent/scheduled-actions/${session.scheduledAction.id}`,
        { method: "DELETE", headers: { "Content-Type": "application/json", "X-Inrcy-Expected-Account-Id": activeAccountId }, body: JSON.stringify({ expectedUpdatedAt: session.scheduledAction.updatedAt }) }
      );
      const payload = (await response.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (!response.ok) {
        throw new Error(
          getLocalizedErrorMessage(payload, locale, i18nT("scheduled_action_delete_failed"))
        );
      }
      exitScheduledEditSession({ silent: true, force: true });
      await refreshScheduledActions(true);
      showNotice(i18nT("scheduled_action_deleted"));
    } catch {
      showNotice(i18nT("scheduled_action_delete_failed"));
    } finally {
      setScheduleMutationState("idle");
    }
  }

  async function deleteScheduledEditAction() {
    const session = scheduledEditSession;
    if (!session || scheduleMutationState === "saving") return;
    openAgentConfirmDialog({
      title: i18nT("supprimer_ce_contenu_programme_69dec33b"),
      message: i18nT(
        "ce_contenu_programme_sera_supprime_definitivemen_c71f5bb9"
      ),
      confirmLabel: i18nT("supprimer_1acfc1c7"),
      cancelLabel: i18nT("annuler_49ba3292"),
      tone: "danger",
      onConfirm: () => performDeleteScheduledEditAction(session),
    });
  }

  function configPatchFromScheduledAt(
    config: AutomationConfig,
    scheduledAt: string,
    previousScheduledAt: string | null
  ): Pick<AutomationConfig, "day" | "time" | "scheduleSlots"> & Partial<Pick<AutomationConfig, "monthDays" | "monthlyScheduleSlots">> {
    const date = new Date(scheduledAt);
    if (Number.isNaN(date.getTime())) {
      throw new Error(i18nT("future_date_required"));
    }

    const local = publicationScheduleParts(date, agentSettings.timezone);
    const day = apiToDay[local.weekday] || config.day || "Lundi";
    const time = local.time;
    const previous = previousScheduledAt ? publicationScheduleParts(previousScheduledAt, agentSettings.timezone) : null;
    if (inrAgentMonthlyDateCount(config.frequency) > 0) {
      const slots = normalizeConfigMonthScheduleSlots(config);
      const days = Array.from(new Set(slots.map(slot => slot.day)));
      const sourceDate = previous ?? local;
      const effectiveDays = effectiveInrAgentMonthDays(sourceDate.year, sourceDate.month, days);
      const sourceDay = days[effectiveDays.indexOf(sourceDate.day)];
      const sourceSlot = slots.findIndex(slot => slot.day === sourceDay && (!previous || slot.time === previous.time));
      const targetDay = previous && previous.date === local.date ? sourceDay : local.day;
      if (sourceSlot < 0 || (targetDay !== sourceDay && days.includes(targetDay))
        || slots.some((slot, index) => index !== sourceSlot && slot.day === sourceDay && slot.time === time)) {
        throw new Error(i18nT("agent_publish_schedule_conflict"));
      }
      const monthlyScheduleSlots = slots.map((slot, index) => slot.day === sourceDay
        ? { day: targetDay, time: index === sourceSlot ? time : slot.time } : slot)
        .sort((left, right) => left.day - right.day || left.time.localeCompare(right.time));
      return { day: config.day, time: monthlyScheduleSlots[0].time, scheduleSlots: config.scheduleSlots,
        monthDays: Array.from(new Set(monthlyScheduleSlots.map(slot => slot.day))), monthlyScheduleSlots };
    }
    const normalizedSlots = normalizeConfigScheduleSlots(config);
    const previousDay = previous ? apiToDay[previous.weekday] : config.day;
    const sourceSlot = normalizedSlots.findIndex(slot => slot.day === previousDay && (!previous || slot.time === previous.time));
    if (sourceSlot < 0 || (day !== previousDay && normalizedSlots.some(slot => slot.day === day))
      || normalizedSlots.some((slot, index) => index !== sourceSlot && slot.day === previousDay && slot.time === time)) {
      throw new Error(i18nT("agent_publish_schedule_conflict"));
    }
    const scheduleSlots = normalizedSlots.map((slot, index) => slot.day === previousDay
      ? { day, time: index === sourceSlot ? time : slot.time } : slot);
    return { day: scheduleSlots[0].day, time: scheduleSlots[0].time, scheduleSlots };
  }

  async function confirmEditorialPlanSettings(mode: "now" | "next_cycle") {
    if (await confirmPlanSettings(mode)) {
      setAutomationScheduleEdit(null);
      setAutomationScheduleEditError(null);
      await refreshScheduledActions(true);
    }
  }

  async function saveAutomationScheduleEdit(scheduledAt: string): Promise<void | false> {
    if (!automationScheduleEdit) return;
    setAutomationScheduleEditError(null);

    try {
      const savedConfigs = settingsToConfigs(agentSettings);
      const currentConfig = savedConfigs[automationScheduleEdit.key];
      const patch = configPatchFromScheduledAt(currentConfig, scheduledAt, automationScheduleEdit.scheduledAtIso);
      const nextConfigs: Record<AutomationKey, AutomationConfig> = {
        ...savedConfigs,
        [automationScheduleEdit.key]: {
          ...currentConfig,
          ...patch,
        },
      };
      let awaitingChoice = false;
      if (!await persistSettings({
        configsOverride: nextConfigs,
        showSuccess: false,
        confirmPublicationSettings: automationScheduleEdit.key === "publish" &&
          JSON.stringify(currentConfig) !== JSON.stringify(nextConfigs.publish),
        onConfirmationRequired: () => { awaitingChoice = true; },
      })) {
        if (awaitingChoice) return false;
        throw new Error(i18nT("schedule_update_failed"));
      }
      setAutomationScheduleEdit(null);
      await refreshScheduledActions(true);
      showNotice(i18nT("programmation_mise_a_jour_ea5f575f"));
    } catch {
      const message = i18nT("schedule_update_failed");
      setAutomationScheduleEditError(message);
      throw new Error(message);
    }
  }

  async function saveScheduleOnlyEdit(scheduledAt: string) {
    if (!scheduleOnlyEdit) return;
    setScheduleOnlyEditError(null);
    try {
      if (scheduleOnlyEdit.source === "editorial") {
        const response = await fetch("/api/agent/actions", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            actionId: scheduleOnlyEdit.actionId,
            editType: "reschedule_editorial",
            expectedUpdatedAt: scheduleOnlyEdit.expectedUpdatedAt,
            scheduledFor: scheduledAt,
          }),
        });
        const payload = (await response.json().catch(() => null)) as {
          action?: AgentPreparedAction;
          error?: string;
        } | null;
        if (!response.ok || !payload?.action) {
          throw new Error(getLocalizedErrorMessage(payload, locale, i18nT("schedule_update_failed")));
        }
        const savedAction = payload.action;
        setActions((current) =>
          current.map((action) =>
            action.id === savedAction.id ? savedAction : action
          )
        );
        await refreshActions(true);
      } else {
        const saved = await patchScheduledAction(scheduleOnlyEdit.actionId, {
          expectedUpdatedAt: scheduleOnlyEdit.expectedUpdatedAt,
          scheduledAt,
        });
        setScheduledActions((current) =>
          current.map((action) => (action.id === saved.id ? saved : action))
        );
        await Promise.all([refreshScheduledActions(true), refreshActions(true)]);
      }
      setScheduleOnlyEdit(null);
      showNotice(i18nT("programmation_mise_a_jour_ea5f575f"));
    } catch (error) {
      const message = getLocalizedErrorMessage(error, locale, i18nT("schedule_update_failed"));
      setScheduleOnlyEditError(message);
      throw new Error(message);
    }
  }

  async function performCancelScheduledAction(actionId: string) {
    setScheduleMutationState("saving");
    try {
      const response = await fetch(`/api/agent/scheduled-actions/${actionId}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json", "X-Inrcy-Expected-Account-Id": activeAccountId },
        body: JSON.stringify({ expectedUpdatedAt: scheduledActions.find(action => action.id === actionId)?.updatedAt }),
      });
      const payload = (await response.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (!response.ok)
        throw new Error(
          getLocalizedErrorMessage(payload, locale, i18nT("scheduled_action_delete_failed"))
        );
      showNotice(i18nT("scheduled_action_deleted"));
      await refreshScheduledActions(true);
    } catch {
      showNotice(i18nT("scheduled_action_delete_failed"));
    } finally {
      setScheduleMutationState("idle");
    }
  }

  async function cancelScheduledAction(actionId: string | null | undefined) {
    if (!actionId || scheduleMutationState === "saving") return;
    openAgentConfirmDialog({
      title: i18nT("supprimer_cette_action_programmee_01310ea3"),
      message: i18nT("cette_action_sera_retiree_du_planning_31e5e378"),
      confirmLabel: i18nT("supprimer_1acfc1c7"),
      cancelLabel: i18nT("annuler_49ba3292"),
      tone: "danger",
      onConfirm: () => performCancelScheduledAction(actionId),
    });
  }

  async function performCancelPreparedAction(actionId: string) {
    setScheduleMutationState("saving");
    try {
      const response = await fetch("/api/agent/actions", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ actionId, status: "cancelled" }),
      });
      const payload = (await response.json().catch(() => null)) as {
        action?: AgentPreparedAction;
        error?: string;
      } | null;
      if (!response.ok || !payload?.action) {
        throw new Error(
          getLocalizedErrorMessage(payload, locale, i18nT("scheduled_action_delete_failed"))
        );
      }
      const cancelledAction = payload.action;
      setActions((current) =>
        current.map((action) =>
          action.id === cancelledAction.id ? cancelledAction : action
        )
      );
      showNotice(i18nT("scheduled_action_deleted"));
      await refreshActions(true);
    } catch {
      showNotice(i18nT("scheduled_action_delete_failed"));
    } finally {
      setScheduleMutationState("idle");
    }
  }

  async function cancelPreparedAction(actionId: string | null | undefined) {
    if (!actionId || scheduleMutationState === "saving") return;
    openAgentConfirmDialog({
      title: i18nT("supprimer_cette_action_programmee_01310ea3"),
      message: i18nT("cette_action_sera_retiree_du_planning_31e5e378"),
      confirmLabel: i18nT("supprimer_1acfc1c7"),
      cancelLabel: i18nT("annuler_49ba3292"),
      tone: "danger",
      onConfirm: () => performCancelPreparedAction(actionId),
    });
  }

  async function performDisableAutomationFromSchedule(key: AutomationKey) {
    setScheduleMutationState("saving");
    try {
      await setAutomationEnabled(key, false);
    } catch {
      showNotice(i18nT("automation_disable_failed"));
    } finally {
      setScheduleMutationState("idle");
    }
  }

  async function disableAutomationFromSchedule(
    key: AutomationKey | null | undefined
  ) {
    if (!key || scheduleMutationState === "saving") return;
    const automation = visibleAutomations.find((item) => item.key === key);
    openAgentConfirmDialog({
      title: i18nT("desactiver_l_automatisation_value_16e4507f", {
        value0: automation?.title || "iNr’Agent",
      }),
      message: i18nT("les_prochaines_actions_automatiques_de_cette_10b200ec"),
      confirmLabel: i18nT("desactiver_d2839748"),
      cancelLabel: i18nT("annuler_49ba3292"),
      tone: "danger",
      onConfirm: () => performDisableAutomationFromSchedule(key),
    });
  }

  function handleScheduleRowOpenContent(item: ScheduleListItem, canContinue: () => boolean = () => true) {
    if (!canContinue()) return;
    if (item.source === "manual") {
      openScheduledActionEditor(item.scheduledActionId, canContinue);
      return;
    }
    if (item.source === "editorial") {
      if (!item.contentReady || !item.preparedActionId) {
        showNotice(i18nT("preparation_en_cours_28379fdb"));
        return;
      }
      const openEditorialContent = () => {
        setScheduleOpen(false);
        setValidationChoiceOpen(false);
        setValidationScheduleOpen(false);
        setSelectedPreparedActionId(item.preparedActionId || null);
        setSelectedKey("publish");
      };
      if (
        !exitScheduledEditSession({
          silent: true,
          onAfterExit: openEditorialContent,
        })
      )
        return;
      openEditorialContent();
      return;
    }
    if (item.automationKey) {
      const openContent = () => {
        setScheduleOpen(false);
        setValidationChoiceOpen(false);
        setValidationScheduleOpen(false);
        setSelectedKey(item.automationKey as AutomationKey);
      };
      if (
        !exitScheduledEditSession({
          silent: true,
          onAfterExit: openContent,
        })
      )
        return;
      openContent();
    }
  }

  function handleScheduleRowReschedule(item: ScheduleListItem) {
    if (item.preparedActionId && item.preparedActionId === regenerationInFlight.current) {
      showNotice(i18nT("saving_in_progress"));
      return;
    }
    if (item.source === "editorial") {
      const actionId = item.preparedActionId;
      const scheduledAtIso = item.scheduledAtIso;
      if (!actionId || !scheduledAtIso) {
        showNotice(i18nT("scheduled_action_not_found"));
        return;
      }
      const openScheduleEdit = () => {
        setScheduleOnlyEditError(null);
        setScheduleOnlyEdit({
          actionId,
          label: item.action,
          scheduledAtIso,
          source: "editorial",
          expectedUpdatedAt: actions.find(action => action.id === actionId)?.updatedAt,
        });
      };
      if (
        !exitScheduledEditSession({
          silent: true,
          onAfterExit: openScheduleEdit,
        })
      )
        return;
      openScheduleEdit();
      return;
    }
    if (item.source === "manual") {
      const scheduledAction = scheduledActions.find(
        (action) => action.id === item.scheduledActionId
      );
      if (!scheduledAction) {
        showNotice(i18nT("scheduled_action_not_found"));
        return;
      }
      const openScheduleEdit = () => {
        setScheduleOnlyEditError(null);
        setScheduleOnlyEdit({
          actionId: scheduledAction.id,
          label: item.action,
          scheduledAtIso: scheduledAction.scheduledAt,
          source: "manual",
          expectedUpdatedAt: scheduledAction.updatedAt,
        });
      };
      if (
        !exitScheduledEditSession({
          silent: true,
          onAfterExit: openScheduleEdit,
        })
      )
        return;
      openScheduleEdit();
      return;
    }
    if (item.automationKey) {
      const openScheduleEdit = () => {
        setAutomationScheduleEditError(null);
        setAutomationScheduleEdit({
          key: item.automationKey as AutomationKey,
          label: item.action,
          scheduledAtIso: item.scheduledAtIso || null,
        });
      };
      if (
        !exitScheduledEditSession({
          silent: true,
          onAfterExit: openScheduleEdit,
        })
      )
        return;
      openScheduleEdit();
    }
  }

  async function handleScheduleRowDelete(item: ScheduleListItem) {
    if (item.preparedActionId && item.preparedActionId === regenerationInFlight.current) {
      showNotice(i18nT("saving_in_progress"));
      return;
    }
    if (item.source === "editorial") {
      await cancelPreparedAction(item.preparedActionId);
      return;
    }
    if (item.source === "manual") {
      await cancelScheduledAction(item.scheduledActionId);
      return;
    }
    await disableAutomationFromSchedule(item.automationKey);
  }

  function canSchedulePreparedAction(
    action: AgentPreparedAction | null | undefined
  ) {
    if (!action) return false;
    if (
      action.automationKey === "publish" &&
      action.targetTool === "booster" &&
      action.actionType === "publication"
    )
      return true;
    if (
      (action.automationKey === "grow" || action.automationKey === "loyalty") &&
      ["propulser", "fideliser", "mails"].includes(action.targetTool)
    )
      return true;
    return false;
  }

  function openValidationScheduleModal() {
    setValidationChoiceOpen(false);
    setValidationScheduleOpen(true);
  }

  function publicationValidationError(input: unknown) {
    if (!input || typeof input !== "object") return null;
    const payload = input as { code?: string; channels?: unknown[]; issues?: { channel: string; field: string; length: number; limit: number }[] };
    const advice: string[] = [];
    if (Array.isArray(payload?.channels) && (payload.code === "INR_AGENT_SCHEDULE_IMAGE_FORMAT" ||
      payload.code === "INR_AGENT_SCHEDULE_IMAGE_UNAVAILABLE" || payload.code === "INR_AGENT_EDITORIAL_INCOMPLETE")) {
      const channels = payload.channels
        .filter((key): key is string => typeof key === "string" && Object.hasOwn(apiChannelToUi, key))
        .map(key => agentChannelLabel(apiChannelToUi[key], runtimeT)).join(", ");
      if (channels) advice.push(i18nT(
        payload.code === "INR_AGENT_EDITORIAL_INCOMPLETE" ? "publication_preparation_incomplete"
          : payload.code === "INR_AGENT_SCHEDULE_IMAGE_FORMAT" ? "publication_schedule_image_format" : "publication_schedule_image_unavailable",
        { channels },
      ));
    }
    if ((advice.length || payload.code === "INR_AGENT_SCHEDULE_TEXT_TOO_LONG") && Array.isArray(payload.issues)) {
      // X, Instagram, and the two independent fields on Pinterest and TikTok.
      const messages = payload.issues.slice(0, 6).map(issue => {
        if (!issue || !Number.isSafeInteger(issue.length) || !Number.isSafeInteger(issue.limit) ||
            issue.limit < 1 || issue.length <= issue.limit) return "";
        const values = { count: issue.length, limit: issue.limit };
        if (issue.channel === "x" && issue.field === "post") return i18nT("publication_schedule_x_length", values);
        if (issue.channel === "pinterest" && issue.field === "title") return i18nT("publication_schedule_pin_title_length", values);
        if (issue.channel === "pinterest" && issue.field === "description") return i18nT("publication_schedule_pin_description_length", values);
        if (issue.channel === "tiktok" && issue.field === "title") return i18nT("publication_schedule_tiktok_title_length", values);
        if ((issue.channel === "instagram" || issue.channel === "tiktok") && issue.field === "caption") {
          return i18nT("publication_schedule_caption_length", { ...values, channel: issue.channel === "instagram" ? "Instagram" : "TikTok" });
        }
        return "";
      }).filter(Boolean);
      advice.push(...messages);
      if (!advice.length && payload.code === "INR_AGENT_SCHEDULE_TEXT_TOO_LONG") advice.push(i18nT("publication_scheduling_text_review"));
    }
    if (payload.code === "INR_AGENT_CHANNEL_REVIEW_REQUIRED") advice.push(i18nT("publication_scheduling_channel_review"));
    return advice.length ? new PublicationScheduleValidationError(advice.join(" ")) : null;
  }

  function publicationScheduleFailure(error: unknown) {
    return PublicationScheduleValidationError.localizedMessage(error)
      || getLocalizedErrorMessage(error, locale, i18nT("publication_schedule_failed"));
  }

  async function persistScheduledPreparedAction(
    body: Record<string, unknown>,
    successMessage = i18nT("scheduled_action_success"),
    options: { closeSchedule?: boolean; showSuccessNotice?: boolean } = {}
  ) {
    const soundtrackActionId = typeof body.actionId === "string" ? body.actionId : null;
    if (soundtrackActionId && regenerationInFlight.current === soundtrackActionId) throw new Error(i18nT("saving_in_progress"));
    if (soundtrackActionId) await publishSoundtrackQueuesRef.current.get(soundtrackActionId)?.flush();
    const response = await fetch("/api/agent/actions/schedule", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const payload = (await readAgentApiJson(
      response,
      i18nT("schedule_update_failed")
    )) as {
      action?: AgentPreparedAction;
      scheduledAction?: AgentScheduledAction | null;
      scheduledActions?: AgentScheduledAction[];
      error?: string;
      code?: string;
      channels?: string[];
      issues?: { channel: string; field: string; length: number; limit: number }[];
      tableMissing?: boolean;
    };

    if (!response.ok) {
      if (payload?.tableMissing) setScheduledActionsTableMissing(true);
      const validation = publicationValidationError(payload);
      if (validation) throw validation;
      throw new Error(getLocalizedErrorMessage(payload, locale, i18nT("schedule_update_failed")));
    }

    if (payload?.action) {
      const updatedAction = payload.action;
      setActions((current) =>
        current.map((action) =>
          action.id === updatedAction.id ? updatedAction : action
        )
      );
    }
    const newScheduledActions = Array.isArray(payload?.scheduledActions)
      ? payload.scheduledActions
      : payload?.scheduledAction
      ? [payload.scheduledAction]
      : [];
    if (newScheduledActions.length) {
      const newIds = new Set(newScheduledActions.map((item) => item.id));
      setScheduledActions((current) => [
        ...newScheduledActions,
        ...current.filter((item) => !newIds.has(item.id)),
      ]);
    }

    if (options.closeSchedule !== false) {
      setValidationScheduleOpen(false);
    }
    if (options.showSuccessNotice !== false) {
      showNotice(successMessage);
    }
    await refreshActions(true);
    await refreshScheduledActions(true);
  }

  async function readCurrentTiktokCreatorInfo() {
    const response = await fetch("/api/integrations/tiktok/creator-info", {
      credentials: "include",
      cache: "no-store",
    });
    const payload = (await response.json().catch(() => null)) as {
      ok?: boolean;
      creatorInfo?: Record<string, unknown>;
    } | null;
    if (!response.ok || !payload?.ok || !payload.creatorInfo) return null;

    const creatorInfo = asRecord(payload.creatorInfo);
    if (!creatorInfo) return null;
    const privacyLevelOptions = Array.isArray(creatorInfo.privacyLevelOptions)
      ? creatorInfo.privacyLevelOptions
          .map((option) => String(option || "").trim())
          .filter(Boolean)
      : [];
    const maxDuration = Number(creatorInfo.maxVideoDurationSeconds);

    return {
      accountKey: firstSafeString(
        creatorInfo.accountKey,
        creatorInfo.username,
        creatorInfo.displayName
      ),
      username: firstSafeString(creatorInfo.username),
      displayName: firstSafeString(creatorInfo.displayName),
      privacyLevelOptions,
      commentDisabled: creatorInfo.commentDisabled === true,
      duetDisabled: creatorInfo.duetDisabled === true,
      stitchDisabled: creatorInfo.stitchDisabled === true,
      maxVideoDurationSeconds:
        Number.isFinite(maxDuration) && maxDuration > 0 ? maxDuration : null,
    } satisfies InrAgentTiktokCreatorInfo;
  }

  async function resolveAgentTiktokSessionSettings() {
    const actionId = selectedPreparedAction?.id;
    const signature = tiktokCurrentReviewSignature;
    const session = agentTiktokReviewCandidate({
      signature, review: tiktokCurrentReview, session: tiktokValidationSession,
    });
    if (!actionId || !signature || !session || tiktokSessionCheckInFlightRef.current) return null;

    const invalidateReview = () => {
      setTiktokValidationSession(null);
      setTiktokPublicationReviews(current => current[actionId]
        ? { ...current, [actionId]: { ...current[actionId], signature: "" } } : current);
    };

    tiktokSessionCheckInFlightRef.current = true;
    setTiktokSessionCheckState("checking");
    try {
      const creatorInfo = await readCurrentTiktokCreatorInfo();
      if (tiktokReviewSignatureRef.current !== signature) return null;
      if (!creatorInfo) {
        invalidateReview();
        return null;
      }
      const settings = resolveReusableInrAgentTiktokSettings({
        session,
        creatorInfo,
        mediaType: tiktokPublishMediaType,
        videoDurationSeconds: tiktokPublishVideoDurationSeconds,
      });
      if (!settings) invalidateReview();
      else setTiktokPublicationReviews(current => ({ ...current, [actionId]: { signature, session } }));
      return settings;
    } catch {
      invalidateReview();
      return null;
    } finally {
      tiktokSessionCheckInFlightRef.current = false;
      setTiktokSessionCheckState("idle");
    }
  }

  function openAgentTiktokSettings(pending: PendingAgentTiktokValidation) {
    setPendingTiktokValidation({ ...pending, actionId: selectedPreparedAction?.id,
      reviewSignature: tiktokCurrentReviewSignature });
    setTiktokSettingsOpen(true);
  }

  function reviewAgentTiktokSettings() {
    openAgentTiktokSettings({ kind: "review" });
  }

  async function confirmRobotPlannedPublication(
    tiktokPublicationSettings?: TiktokPublicationSettings | null
  ) {
    const action = selectedPreparedAction;
    if (
      !action ||
      !isRobotPlannedPublication(action) ||
      validationScheduleState === "saving"
    ) {
      return;
    }

    if (reviewHint && reviewIssues.length) {
      selectPreviewChannel(reviewIssues[0].channel);
      showNotice(reviewHint);
      return;
    }
    const blockedItems = agentPublishScheduleItems.filter(item => item.blockers?.length);
    if (blockedItems.length) {
      const channel = apiChannelToUi[blockedItems[0].channel];
      if (channel && previewNavigationChannels.includes(channel)) selectPreviewChannel(channel);
      showNotice(blockedItems.map(item => `${item.label} · ${item.blockers?.[0]}`).join(" — "));
      return;
    }

    if (selectedPublicationUsesTiktok && !tiktokPublicationSettings) {
      if (tiktokSessionCheckInFlightRef.current) return;
      const reusableSettings = await resolveAgentTiktokSessionSettings();
      if (reusableSettings) {
        await confirmRobotPlannedPublication(reusableSettings);
        return;
      }
      openAgentTiktokSettings({ kind: "confirm_existing_plan" });
      return;
    }

    setValidationScheduleState("saving");
    setNotice(null);
    try {
      await persistScheduledPreparedAction(
        {
          actionId: action.id,
          confirmExistingPlan: true,
          timezone: agentSettings.timezone || "Europe/Paris",
          ...(tiktokPublicationSettings ? { tiktokPublicationSettings } : {}),
        },
        i18nT("scheduled_action_success")
      );
      setValidationChoiceOpen(false);
    } catch (error) {
      await refreshActions(true);
      showNotice(publicationScheduleFailure(error));
    } finally {
      setValidationScheduleState("idle");
    }
  }

  async function saveScheduledEditAtExistingDate(
    tiktokPublicationSettings?: TiktokPublicationSettings | null
  ) {
    const session = scheduledEditSession;
    if (!session || validationScheduleState === "saving") return;

    const scheduledAt =
      session.scheduledAction.scheduledAt || session.action.scheduledFor;
    if (!scheduledAt) {
      showNotice(i18nT("future_date_required"));
      return;
    }

    const isPublication =
      session.action.automationKey === "publish" &&
      session.action.actionType === "publication" &&
      session.action.targetTool === "booster";

    if (isPublication && selectedPublicationUsesTiktok && !tiktokPublicationSettings) {
      if (tiktokSessionCheckInFlightRef.current) return;
      const reusableSettings = await resolveAgentTiktokSessionSettings();
      if (reusableSettings) {
        await saveScheduledEditAtExistingDate(reusableSettings);
        return;
      }
      openAgentTiktokSettings({ kind: "save_existing_edit" });
      return;
    }

    setValidationScheduleState("saving");
    setNotice(null);
    try {
      if (isPublication) {
        const seen = new Set<BoosterChannelKey>();
        const recovered = recoverablePublicationScheduleSelections("agent:" + activeAccountId + ":" + session.scheduledAction.id, activeAccountId, actorUserId);
        const pendingSelections = recovered?.flatMap(selection => isBoosterChannelKey(selection.channel) ? [{ ...selection, channel: selection.channel }] : []);
        if (recovered && recovered.length !== pendingSelections?.length) throw new Error(i18nT("schedule_partial_changed"));
        const selections = pendingSelections || selectedPublishChannels
          .map(boosterChannelKeyFromAgentChannel)
          .filter((channel) => {
            if (seen.has(channel)) return false;
            seen.add(channel);
            return true;
          })
          .map((channel) => ({ channel, scheduledAt }));
        await saveScheduledEditPublication(selections, tiktokPublicationSettings);
      } else {
        await saveScheduledEditCampaign(scheduledAt);
      }
      exitScheduledEditSession({ silent: true, force: true });
      showNotice(
        isPublication
          ? i18nT("scheduled_action_updated")
          : i18nT("scheduled_campaign_updated")
      );
    } catch (error) {
      showNotice(
        PublicationScheduleValidationError.localizedMessage(error) ?? getLocalizedErrorMessage(error, locale, isPublication
          ? i18nT("scheduled_publication_update_failed")
          : i18nT("scheduled_campaign_update_failed"))
      );
    } finally {
      setValidationScheduleState("idle");
    }
  }

  async function scheduleValidatedCampaign(scheduledAt: string) {
    if (!selectedPreparedAction || validationScheduleState === "saving") return;
    if (
      !scheduledAt ||
      new Date(scheduledAt).getTime() <= Date.now() + 30_000
    ) {
      showNotice(i18nT("future_date_required"));
      return;
    }

    if (scheduledEditSession) {
      setValidationScheduleState("saving");
      setNotice(null);
      try {
        await saveScheduledEditCampaign(scheduledAt);
      } catch {
        const message = i18nT("scheduled_campaign_update_failed");
        showNotice(message);
        throw new Error(message);
      } finally {
        setValidationScheduleState("idle");
      }
      return;
    }

    setValidationScheduleState("saving");
    setNotice(null);
    try {
      await persistScheduledPreparedAction(
        {
          actionId: selectedPreparedAction.id,
          scheduledAt,
          timezone: agentSettings.timezone || "Europe/Paris",
        },
        i18nT("scheduled_campaign_success"),
        { closeSchedule: false, showSuccessNotice: false }
      );
    } catch {
      const message = i18nT("campaign_schedule_failed");
      showNotice(message);
      throw new Error(message);
    } finally {
      setValidationScheduleState("idle");
    }
  }

  async function scheduleValidatedPublication(
    selections: PublishScheduleSelection[],
    immediateChannels: BoosterChannelKey[] = [],
    tiktokPublicationSettings?: TiktokPublicationSettings | null
  ) {
    if (!selectedPreparedAction || validationScheduleState === "saving") return;
    if (!selections.length) {
      showNotice(i18nT("schedule_channels_required"));
      return;
    }

    const tiktokWillRun =
      selections.some((selection) => selection.channel === "tiktok") ||
      immediateChannels.includes("tiktok");
    let effectiveTiktokSettings = tiktokPublicationSettings || null;
    if (tiktokWillRun && !effectiveTiktokSettings) {
      if (tiktokSessionCheckInFlightRef.current) return;
      effectiveTiktokSettings = await resolveAgentTiktokSessionSettings();
    }
    if (tiktokWillRun && !effectiveTiktokSettings) {
      openAgentTiktokSettings({
        kind: "schedule",
        selections,
        immediateChannels,
      });
      setValidationScheduleOpen(false);
      throw new Error("");
    }

    if (scheduledEditSession) {
      setValidationScheduleState("saving");
      setNotice(null);
      try {
        await saveScheduledEditPublication(selections, effectiveTiktokSettings);
        setPendingImmediateAgentPublishAfterSchedule(null);
      } catch (error) {
        const message = error instanceof Error ? error.message : i18nT("scheduled_publication_update_failed");
        showNotice(message);
        throw new Error(message);
      } finally {
        setValidationScheduleState("idle");
      }
      return;
    }

    setValidationScheduleState("saving");
    setNotice(null);
    try {
      await persistScheduledPreparedAction(
        {
          actionId: selectedPreparedAction.id,
          scheduleSelections: selections,
          timezone: agentSettings.timezone || "Europe/Paris",
          ...(effectiveTiktokSettings
            ? { tiktokPublicationSettings: effectiveTiktokSettings }
            : {}),
        },
        i18nT("scheduled_publication_success", { count: selections.length }),
        { closeSchedule: false, showSuccessNotice: false }
      );

      const immediateChannelsToPublish = Array.from(new Set(immediateChannels))
        .filter((channel): channel is BoosterChannelKey => Boolean(channel))
        .filter(
          (channel) =>
            !selections.some((selection) => selection.channel === channel)
        );

      setPendingImmediateAgentPublishAfterSchedule(
        immediateChannelsToPublish.length
          ? {
              action: selectedPreparedAction,
              actionId: selectedPreparedAction.id,
              channels: immediateChannelsToPublish,
              tiktokPublicationSettings: effectiveTiktokSettings,
            }
          : null
      );
    } catch (error) {
      const message = publicationScheduleFailure(error);
      showNotice(message);
      throw error instanceof PublicationScheduleValidationError ? error : new Error(message);
    } finally {
      setValidationScheduleState("idle");
    }
  }

  const {
    actionMutationState,
    actionMutationIntent,
    agentPublishExecutionProgress,
    agentPublishSuccessSummary,
    setAgentPublishSuccessSummary,
    agentCampaignLaunchNotice,
    setAgentCampaignLaunchNotice,
    executeImmediateAgentPublicationAfterSchedule,
    updateActionStatus,
  } = useAgentActionExecution({
    activeAccountId,
    snapchatAccess,
    isCurrentSchedulingScope: () => scheduledEditorScopeRef.current.activeAccountId === activeAccountId && scheduledEditorScopeRef.current.actorUserId === actorUserId,
    selectedPreparedAction,
    scheduledEditSession,
    setActions,
    setScheduledActions,
    setTableMissing,
    setNotice,
    setValidationChoiceOpen,
    setValidationScheduleOpen,
    refreshActions,
    refreshScheduledActions: async (silent?: boolean) => { await refreshScheduledActions(silent); },
    patchScheduledAction,
    exitScheduledEditSession,
    deleteScheduledEditAction,
    beforePublicationMutation: flushPublishSoundtrackSaves,
    showNotice,
  });

  async function requestImmediateAgentPublication() {
    if (regenerationInFlight.current === selectedPublicationActionId) return;
    if (selectedPublicationUsesTiktok) {
      if (tiktokSessionCheckInFlightRef.current) return;
      setValidationChoiceOpen(false);
      const reusableSettings = await resolveAgentTiktokSessionSettings();
      if (reusableSettings) {
        await updateActionStatus("validated", {
          tiktokPublicationSettings: reusableSettings,
        });
        return;
      }
      openAgentTiktokSettings({ kind: "run_now" });
      return;
    }
    await updateActionStatus("validated");
  }

  function closeAgentTiktokSettingsModal() {
    const pending = pendingTiktokValidation;
    setTiktokSettingsOpen(false);
    setPendingTiktokValidation(null);
    if (pending?.kind === "schedule") {
      setValidationScheduleOpen(true);
    } else if (pending?.kind === "run_now") {
      setValidationChoiceOpen(true);
    }
  }

  async function validateAgentTiktokSettings(
    settings: TiktokPublicationSettings,
    meta: TiktokPublicationValidationMeta
  ) {
    const pending = pendingTiktokValidation;
    if (!pending) return;
    if (!selectedPreparedAction || !tiktokCurrentReviewSignature
      || pending.actionId !== selectedPreparedAction.id
      || pending.reviewSignature !== tiktokCurrentReviewSignature) {
      setTiktokSettingsOpen(false);
      setPendingTiktokValidation(null);
      showNotice(i18nT("verification_indisponible_83dd6d8c"));
      return;
    }

    const session = createInrAgentTiktokValidationSession({ settings, creatorInfo: meta.creatorInfo });
    setTiktokPublicationReviews(current => ({ ...current, [selectedPreparedAction.id]: {
      signature: tiktokCurrentReviewSignature, session,
    } }));
    setTiktokValidationSession(meta.rememberForSession ? session : null);
    setTiktokSettingsOpen(false);
    setPendingTiktokValidation(null);

    if (pending.kind === "review") return;
    if (pending.kind === "channel_selection") {
      await savePublicationChannelSelection(pending.channels, settings, pending.confirmPending);
      return;
    }

    if (pending.kind === "run_now") {
      await updateActionStatus("validated", {
        tiktokPublicationSettings: settings,
      });
      return;
    }

    if (pending.kind === "confirm_existing_plan") {
      await confirmRobotPlannedPublication(settings);
      return;
    }
    if (pending.kind === "save_existing_edit") {
      await saveScheduledEditAtExistingDate(settings);
      return;
    }

    const action = selectedPreparedAction;
    await scheduleValidatedPublication(
      pending.selections,
      pending.immediateChannels,
      settings
    );
    setValidationScheduleOpen(false);
    setValidationChoiceOpen(false);
    setPendingImmediateAgentPublishAfterSchedule(null);
    const scheduledChannels = new Set(
      pending.selections.map((selection) => selection.channel)
    );
    const immediateChannels = Array.from(
      new Set(pending.immediateChannels)
    ).filter((channel) => !scheduledChannels.has(channel));
    if (action && immediateChannels.length) {
      await executeImmediateAgentPublicationAfterSchedule({
        action,
        actionId: action.id,
        channels: immediateChannels,
        tiktokPublicationSettings: settings,
      });
    }
  }

  async function performPublishChannelRegeneration(
    kind: "content" | "media",
    channel: ChannelKey,
    scope: "channel" | "publication" = "channel",
    recoveryToken?: string
  ) {
    if (
      !selectedPreparedAction ||
      !selectedPublicationActionId ||
      !canRegenerateSelectedPublication ||
      regenerationInFlight.current ||
      publishRegeneration ||
      actionMutationState === "saving"
    ) {
      return;
    }

    const sourceActionId = selectedPublicationActionId;
    if (recoveryToken !== undefined && (!recoveryToken || scheduledEditSession ||
        scheduledEditorScopeRef.current.activeAccountId !== activeAccountId ||
        scheduledEditorScopeRef.current.actorUserId !== actorUserId)) return;
    regenerationInFlight.current = sourceActionId;
    setNotice(null);
    setPublishRegeneration({ actionId: sourceActionId, kind, channel, scope });
    try {
      const latestAction = await flushPublishSoundtrackSaves(selectedPreparedAction);
      const response = await fetch("/api/agent/actions/regenerate-channel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          actionId: sourceActionId,
          channel: boosterChannelKeyFromAgentChannel(channel),
          kind: recoveryToken === undefined ? kind : "recover_media",
          recoveryToken,
          scope,
          ...(!scheduledEditSession ? { expectedUpdatedAt: recoveryToken ? selectedPreparedAction.updatedAt : latestAction.updatedAt } : {}),
        }),
      });
      const payload = (await response.json().catch(() => null)) as {
        action?: AgentPreparedAction;
        error?: string;
        code?: string;
        recoveryToken?: string;
      } | null;
      const currentScope = scheduledEditorScopeRef.current;
      if (currentScope.activeAccountId !== activeAccountId || currentScope.actorUserId !== actorUserId) return;
      if (response.status === 409) {
        await Promise.allSettled([refreshActions(true), refreshScheduledActions(true)]);
        const refreshedScope = scheduledEditorScopeRef.current;
        if (refreshedScope.activeAccountId !== activeAccountId || refreshedScope.actorUserId !== actorUserId ||
            refreshedScope.session !== scheduledEditSession) return;
        if (scheduledEditSession) {
          setScheduledEditSession(null);
        }
        if (payload?.code === "media_revision_conflict") {
          setMediaRecovery(!recoveryToken && kind === "media" && payload.recoveryToken
            ? { actionId: sourceActionId, channel, scope, token: payload.recoveryToken, expiresAt: Date.now() + 15 * 60_000 }
            : null);
          showNotice(i18nT(payload.recoveryToken ? "media_recovery_available" : "media_revision_conflict"));
          return;
        }
      }
      if (!response.ok || !payload?.action) {
        throw new Error(getLocalizedErrorMessage(payload, locale, i18nT("regenerate_failed")));
      }

      const updatedAction = payload.action;
      setActions(current => current.some(action => action.id === updatedAction.id)
        ? current.map(action => action.id === updatedAction.id ? updatedAction : action)
        : [updatedAction, ...current]);
      // An earlier result must not close a newer editor or move it to another post.
      if (visiblePublicationId.current === sourceActionId && currentScope.session === scheduledEditSession) {
        if (scheduledEditSession) setScheduledEditSession(null);
        setSelectedPreparedActionId(updatedAction.id);
        if (kind === "media") setPublishMediaActiveIndex(0);
      }
      if (kind === "media") {
        setMediaRecovery(current => current?.actionId === sourceActionId ? null : current);
      }
      await refreshScheduledActions(true);
      showNotice(
        recoveryToken ? i18nT("media_recovery_done") : kind === "content"
          ? scope === "publication"
            ? i18nT("regenerate_content_all_success")
            : i18nT("regenerate_content_success", {
                channel: agentChannelLabel(channel, runtimeT),
              })
          : scope === "channel" ? i18nT("regenerate_media_channel_success", { channel: agentChannelLabel(channel, runtimeT) }) : i18nT("regenerate_media_success")
      );
    } catch (error) {
      showNotice(
        getLocalizedErrorMessage(error, locale, i18nT("regenerate_failed"))
      );
    } finally {
      regenerationInFlight.current = null;
      setPublishRegeneration(null);
    }
  }

  async function restorePublicationReview() {
    const action = selectedPreparedAction;
    if (!action || publicationRestoreInFlightRef.current || actionMutationState === "saving"
      || validationScheduleState === "saving" || tiktokSessionCheckInFlightRef.current
      || publishRegeneration || !(canReopenPublicationValidation(action, Date.now())
        || (action.status === "failed" && canRestoreEditorialPreparation && canReviewCorrectedEditorialPreparation(action, Date.now())))) return;
    publicationRestoreInFlightRef.current = true;
    setPublicationRestoreState("saving");
    if (action.status === "failed") setEditorialRestoreError(null);
    try {
      const response = await fetch("/api/agent/actions", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ actionId: action.id, ...(action.status === "failed" ? { allowIncompleteReview: true } : {}),
          editType: action.status === "failed" ? "restore_failed_editorial_publication"
          : action.status === "refused" ? "restore_refused_publication" : "restore_validated_publication", expectedUpdatedAt: action.updatedAt }),
      });
      const payload = await response.json().catch(() => null) as { action?: AgentPreparedAction; error?: string; code?: string; channels?: string[] } | null;
      if (payload?.code === "INR_AGENT_EDITORIAL_INCOMPLETE") {
        throw publicationValidationError(payload) ?? new Error(i18nT("publication_review_restore_failed"));
      }
      if (!response.ok || !payload?.action) throw new Error(getLocalizedErrorMessage(payload, locale, i18nT("publication_review_restore_failed")));
      const restored = payload.action;
      setActions(current => current.map(item => item.id === restored.id ? restored : item));
      setPublicationStatusFilters(current => ({ ...current, pending: true }));
      setSelectedPreparedActionId(restored.id);
      setTiktokValidationSession(null);
      setTiktokPublicationReviews(current => {
        const next = { ...current };
        delete next[restored.id];
        return next;
      });
      showNotice(i18nT("publication_refusal_restored"));
      await refreshScheduledActions(true);
    } catch (error) {
      const message = getLocalizedErrorMessage(error, locale, i18nT("publication_review_restore_failed"));
      if (action.status === "failed") setEditorialRestoreError({ id: action.id, version: action.updatedAt, message });
      showNotice(message);
      void refreshActions(true);
    } finally {
      publicationRestoreInFlightRef.current = false;
      setPublicationRestoreState("idle");
    }
  }

  function requestPublishChannelRegeneration(kind: "content" | "media") {
    if (kind === "media" && activeThreadsGhost) { showNotice(i18nT("threads_ghost_help")); return; }
    if (
      !selectedPreparedAction ||
      !activePreviewChannel ||
      !canRegenerateSelectedPublication ||
      publishRegeneration ||
      (kind === "content" && publishMediaOnly)
    ) {
      return;
    }
    const channel = activePreviewChannel;
    const channelLabel = agentChannelLabel(channel, runtimeT);
    openAgentConfirmDialog({
      title: kind === "media" && plannedVideoLabel ? plannedVideoLabel
        : i18nT(kind === "media" ? "regenerate_media_scope_title" : "regenerate_content_scope_title"),
      message: kind === "media" && plannedVideoLabel
        ? i18nT("publication_preparation_video_credits", { channel: channelLabel })
        : i18nT(kind === "media" ? "regenerate_media_scope_message" : "regenerate_content_scope_message", { channel: channelLabel }),
      choiceLayout: "regeneration",
      channelIcon: channelOptions[channel].src,
      confirmLabel: i18nT("regenerate_all_channels"),
      alternateLabel: i18nT("regenerate_current_channel", { channel: channelLabel }),
      tone: "warning",
      onConfirm: () => performPublishChannelRegeneration(kind, channel, "publication"),
      onAlternate: () => performPublishChannelRegeneration(kind, channel, "channel"),
    });
  }

  const agentWorking =
    saveState === "saving" ||
    publishPlacementSaveState === "saving" ||
    publishSaveState === "saving" ||
    prepareActionState === "saving" ||
    Boolean(testNowKey) ||
    actionMutationState === "saving" ||
    Boolean(publishRegeneration) ||
    publishPreparationInProgress;
  const editorialGenerationActive = actions.some(
    isInrAgentEditorialPreparationRunning
  );
  const assistantScheduledDisplayKey = publishTextDraft.channel ? boosterDisplayKeyFromAgentChannel(publishTextDraft.channel) : null;
  const assistantScheduledPost = { ...publishTextDraft, content: publishTextDraft.body, hashtags: publishTextDraft.hashtags.split(/[\s,;]+/).filter(Boolean) };
  const assistantScheduledCtaChoice = assistantScheduledDisplayKey ? getPreferredCtaChoiceFromPost(assistantScheduledDisplayKey, assistantScheduledPost) : "none";
  useInrAssistantScheduledPublicationControls({
    enabled: manualPlanningOnly && Boolean(scheduledEditSession) && isPublishView && selectedPreparedAction?.id === scheduledEditSession?.action.id,
    sessionId: scheduledEditSession?.scheduledAction.id ?? null, sourceVersion: scheduledEditSession?.scheduledAction.updatedAt ?? "", baseline: scheduledEditSession?.baselineSignature ?? "",
    channel: activePreviewChannel || null, channels: previewNavigationChannels, dirty: scheduledEditDirty,
    busy: agentWorking || savingDailymotionAudience || savingSnapchatMode || publishMediaUploadState === "saving" || threadsModeSaveState === "saving" || pinterestBoardSaveState === "saving" || pinterestBoardsLoading || Boolean(studio),
    actionSignature: scheduledEditSession ? preparedActionDirtySignature(scheduledEditSession.action) : "",
    choiceOpen: publishEditChoiceOpen, textOpen: publishEditOpen, textDraft: publishTextDraft,
    canEditContent: canEditSelectedPublication, canEditOptions: canReviewSelectedAction,
    ctaChoice: assistantScheduledCtaChoice, ctaMode: getCtaModeForPreferredChoice(assistantScheduledCtaChoice),
    ctaChoices: assistantScheduledDisplayKey ? getPreferredCtaOptionsForChannel(assistantScheduledDisplayKey).map(option => option.value) : [],
    websiteUrl: publishCtaDefaults?.siteWebUrl ?? "", supportsHashtags: channelSupportsHashtags(publishTextDraft.channel || null),
    expectedTextSignature: all => scheduledEditSession && publishTextDraft.channel ? preparedActionDirtySignature(updateScheduledEditPublishText(scheduledEditSession.action, publishTextDraft.channel, {
      title: publishTextDraft.title.trim(), body: publishTextDraft.body.trim(), cta: publishTextDraft.cta.trim(), ctaMode: publishTextDraft.ctaMode, ctaUrl: publishTextDraft.ctaUrl.trim(), ctaPhone: publishTextDraft.ctaPhone.trim(), ctaAction: publishTextDraft.ctaAction, hashtags: publishTextDraft.hashtags,
    }, all ? preparedChannels : [])) : "",
    openEditor: () => setPublishEditChoiceOpen(true), closeEditor: () => { setPublishEditOpen(false); setPublishEditChoiceOpen(false); },
    exitEditor: canContinue => new Promise<void>(resolve => { exitScheduledEditSession({ canContinue, onDecision: resolve }); }),
    openText: openPublishTextEditor,
    changeText: (field, value) => {
      if (field === "ctaPhone" && assistantScheduledCtaChoice === "whatsapp") updatePublishCtaDraft({ ctaPhone: value, ctaUrl: buildBoosterWhatsAppUrl(value) });
      else setPublishTextDraft(current => ({ ...current, [field]: value }));
    },
    changeCtaChoice: value => applyPublishPreferredCta(value as BoosterPreferredCta),
    chooseWebsite: () => { if (publishCtaDefaults?.siteWebUrl) updatePublishCtaDraft({ ctaUrl: publishCtaDefaults.siteWebUrl }); },
    applyText: async (all, canContinue) => { if (!canContinue() || !scheduledEditSession) throw new Error("scheduled_editor_stale"); await savePublishText({ applyToAllChannels: all }); },
    changeChannel: value => { if (previewNavigationChannels.includes(value as ChannelKey)) selectPreviewChannel(value as ChannelKey); },
    mediaOpen: publishMediaPreviewOpen, mediaCount: publishMediaPreview?.items?.length || (publishMediaPreview?.url ? 1 : 0), mediaIndex: publishMediaActiveIndex,
    mediaAvailable: Boolean(publishMediaPreview?.url), mediaGhost: activeThreadsGhost, libraryOpen: publishMediaLibraryPickerOpen, studioOpen: Boolean(studio),
    canGenerate: manualStudioCredits.generateAllowed, canModify: manualStudioCredits.modifyAllowed, mediaKind: publishMediaPreview?.kind ?? null,
    mediaAllAllowed: Boolean(currentPublishMediaRecord && activePreviewChannel && canEditSelectedPublication && preparedChannels.length > 1),
    expectedMediaAllSignature: scheduledEditSession && activePreviewChannel && currentPublishMediaRecord ? preparedActionDirtySignature(updateScheduledEditPublishMedia(scheduledEditSession.action, activePreviewChannel, currentPublishMediaRecord, publishMediaPreview?.activeIndex ?? 0, publishMediaPreview?.kind === "image" ? "append" : "replace", preparedChannels)) : "",
    openMedia: openPublishMediaEditor, closeMedia: () => setPublishMediaPreviewOpen(false), setMediaIndex: setPublishMediaActiveIndex, setLibraryOpen: setPublishMediaLibraryPickerOpen,
    openStudio: async (mode, canContinue) => { if (!canContinue() || !scheduledEditSession) throw new Error("scheduled_editor_stale"); if (mode === "generate") await openScheduledMediaGeneration(canContinue); else if (mode === "modify" || publishMediaPreview?.kind === "image") await openPublishImageInStudio(mode, canContinue); else await openPublishVideoInStudio(canContinue); },
    applyMediaAll: async canContinue => { if (!canContinue() || !scheduledEditSession) throw new Error("scheduled_editor_stale"); await applyCurrentPublishMediaEverywhere(); },
    placement: publishContentFormat, placements: publishPlacementOptions, storyEnabled: publishStoryOptionEnabled, hasUsableMedia: publishHasUsableMedia,
    threadsMode: activeThreadsPublicationMode, threadsModes: metaPilotEnabled ? getEnabledThreadsPublicationModes(threadsPublicationPreferences) : [],
    pinterestBoardId: activePinterestBoardId, pinterestBoardIds: !pinterestBoardsLoading && !pinterestBoardsError ? pinterestBoards.map(board => board.id) : [],
    changePlacement: async (value, canContinue) => { if (!canContinue() || !scheduledEditSession) throw new Error("scheduled_editor_stale"); await savePublishPlacement(value.replace(/_story$/, "") as InrAgentPublicationPlacement, value.endsWith("_story")); },
    changeThreadsMode: async (value, canContinue) => { if (!canContinue() || !scheduledEditSession) throw new Error("scheduled_editor_stale"); await saveThreadsPublicationMode(value as ThreadsPublicationMode); },
    changePinterestBoard: async (value, canContinue) => { if (!canContinue() || !scheduledEditSession) throw new Error("scheduled_editor_stale"); await savePublishPinterestBoard(value); },
  });
  const editorialQueueWaitingForCron = actions.some(
    isInrAgentEditorialPreparationWaitingForCron
  );
  const showEditorialCronWait =
    !agentWorking &&
    !editorialGenerationActive &&
    editorialQueueWaitingForCron &&
    !selectedPreparedAction &&
    !noMatchingPublications;
  const agentWorkingLabel = publishRegeneration
    ? publishRegeneration.kind === "content"
      ? publishRegeneration.scope === "publication"
        ? i18nT("agent_working_regenerating_all_content")
        : i18nT("agent_working_regenerating_content", {
            channel: agentChannelLabel(publishRegeneration.channel, runtimeT),
          })
      : i18nT("agent_working_regenerating_media")
    : publishPlacementSaveState === "saving" ||
      prepareActionState === "saving" ||
      Boolean(testNowKey) ||
      publishPreparationInProgress
    ? i18nT("agent_working_preparing")
    : actionMutationState === "saving"
    ? i18nT("agent_working_updating")
    : i18nT("agent_working_saving");
  const loadingPublications = isPublishView && !selectedPreparedAction && !isInstantPublicationPreview &&
    actionsLoadState === "loading" && !publicationViewerActions.length;
  const workspaceStatus = isInstantPublicationPreview ? undefined : testNowKey === "publish" && !instantPublicationPreparing
    ? i18nT("manual_credits_checking")
    : loadState === "loading" && !hasCachedSettings && !isPublishView
    ? i18nT("synchronisation_60a2d2da")
    : agentWorking ? `${agentWorkingLabel}${prepareProgress ? ` · ${prepareProgress.percent}%` : ""}`
    : showEditorialCronWait && workspace === "publications" ? i18nT("next_editorial_publication_in_a_few_minutes") : undefined;
  const showPublicationSpinner = isInstantPublicationPreview || publishPreparationState === "queued" || publishPreparationState === "generating";
  const publicationAwaitingContent = showPublicationSpinner ||
    publishPreparationState === "retry" ||
    (publishPreparationState === "failed" && !canRestoreEditorialPreparation && asRecord(selectedPreparedAction?.payload.editorialPlan)?.state !== "ready");
  const showGenerationProgress = publishPreparationState === "generating" && agentWorking && loadState !== "loading";
  const publicationPreparationMessage = isInstantPublicationPreview ? i18nT("agent_working_preparing")
    : !noMatchingPublications && !showGenerationProgress ? publishPreparationStatus : null;
  const publicationErrorMessage = !noMatchingPublications ? publishFailureMessage : null;
  const publicationChannelMessage = !noMatchingPublications && activePreviewChannel === "pinterest" ? pinterestBoardsError : null;
  const libraryFallback = selectedPreparedAction?.payload.libraryFallback;
  const libraryNotice = noMatchingPublications || publicationAwaitingContent ? "" : [
    libraryFallback === "image" ? i18nT("publication_library_fallback_image")
      : libraryFallback === "video" ? i18nT("publication_library_fallback_video")
      : libraryFallback === "ai" ? i18nT("publication_library_fallback_ai") : "",
    libraryExcluded.length ? i18nT("publication_library_excluded", {
      channels: libraryExcluded.map(channel => agentChannelLabel(channel, runtimeT)).join(", "),
    }) : "",
  ].filter(Boolean).join(" ");
  const publicationFeedbackMessage = notice && ![workspaceStatus, publicationPreparationMessage, publicationErrorMessage, publicationChannelMessage].includes(notice)
    ? notice : null;
  const scheduledEditBanner = scheduledEditSession ? (
    <div className={styles.workspaceEditBanner} role="status">
      <PencilActionIcon />
      <strong>{i18nT("action_programmee_ea2709b8")}</strong>
      <span>{scheduledEditDirty ? i18nT("modifications_non_sauvegardees_ffc636a4") : i18nT("aucune_modification_pour_le_moment_909aff44")}</span>
      <button type="button" onClick={() => exitScheduledEditSession()}>{i18nT("quitter_l_edition_08b3f0cb")}</button>
    </div>
  ) : null;

  const publicationInfoBand = isPublishView && (libraryNotice || workspaceStatus || publicationPreparationMessage || publicationErrorMessage || publicationChannelMessage || publicationFeedbackMessage || scheduledEditSession) ? (
    <div className={styles.publicationInfoBand} data-publication-info>
      {workspaceStatus ? <span role="status">{workspaceStatus}</span> : null}
      {publicationPreparationMessage && publicationPreparationMessage !== workspaceStatus ? (
        <span data-state={publishPreparationState} role="status">{publicationPreparationMessage}</span>
      ) : null}
      <PublicationFailureNotice message={publicationErrorMessage} />
      {libraryNotice ? <span role="status">{libraryNotice}</span> : null}
      {publicationChannelMessage && publicationChannelMessage !== publicationErrorMessage ? <span role="alert">{publicationChannelMessage}</span> : null}
      {publicationFeedbackMessage ? <span role="status">{publicationFeedbackMessage}</span> : null}
      {scheduledEditBanner}
    </div>
  ) : null;

  return (
    <main className={`${styles.agentPage} ${styles.agentWorkspace}`} data-agent-workspace={workspace} data-manual-publications-planning={manualPlanningOnly || undefined}>
      <AgentFeedbackModals
        publishExecutionProgress={agentPublishExecutionProgress}
        publishSuccessSummary={agentPublishSuccessSummary}
        campaignLaunchNotice={agentCampaignLaunchNotice}
        confirmDialog={agentConfirmDialog}
        onClosePublishSuccess={() => setAgentPublishSuccessSummary(null)}
        onOpenPublishedInrSend={() => {
          setAgentPublishSuccessSummary(null);
          router.push("/dashboard/mails?folder=publications");
        }}
        onCloseCampaignLaunch={() => setAgentCampaignLaunchNotice(null)}
        onOpenCampaignFolder={(folder) => {
          setAgentCampaignLaunchNotice(null);
          router.push(`/dashboard/mails?folder=${folder}`);
        }}
        onCloseConfirm={() => setAgentConfirmDialog(null)}
        onConfirm={() => void confirmAgentDialog()}
        onAlternateConfirm={() => void confirmAgentDialogAlternate()}
      />

      <section
        className={styles.agentCanvas}
        aria-label={i18nT("inr_agent_automatisations_e832d99d")}
      >
        <AgentWorkspaceHeader
          workspace={workspace}
          manualPlanningOnly={manualPlanningOnly}
          campaignMode={selectedKey === "loyalty" ? "loyalty" : "grow"}
          onCampaignMode={(mode) => {
            const changeMode = () => { setSelectedKey(mode); setSelectedPreparedActionId(null); };
            exitScheduledEditSession({ silent: true, onAfterExit: changeMode });
          }}
          onHelp={() => { void requestPlanningWorkspace("help").catch(() => {}); }}
          onIdeas={() => {
            const open = () => {
              setSettingsKey(null);
              setPublicationIdeasDraft(null);
              setPublicationIdeasOpen(true);
            };
            exitScheduledEditSession({ silent: true, onAfterExit: open });
          }}
          onPrepare={() => {
            exitScheduledEditSession({ silent: true, onAfterExit: () => testAutomationNow(selected.key) });
          }}
          onPlanning={() => { void requestPlanningWorkspace("calendar").catch(() => {}); }}
          onSettings={() => {
            const open = () => { setPublicationIdeasOpen(false); setSettingsKey(selected.key); };
            exitScheduledEditSession({ silent: true, onAfterExit: open });
          }}
          onToggle={() => {
            exitScheduledEditSession({ silent: true, onAfterExit: () => requestAutomationToggle(selected.key) });
          }}
          onClose={() => {
            const close = () => router.push("/dashboard");
            if (exitScheduledEditSession({ silent: true, onAfterExit: close })) close();
          }}
          enabled={selectedConfig.enabled}
          busy={loadState !== "ready" || saveState === "saving"}
          loadingAutomation={loadState !== "ready" && !hasCachedSettings}
          settingsBusy={saveState === "saving"}
          preparing={Boolean(testNowKey) || prepareActionState === "saving"}
          prepareDisabled={loadState === "loading" && selected.key !== "publish" || saveState === "saving" || prepareActionState === "saving" || Boolean(testNowKey)
            || (selected.key !== "stats" && connectedChannelsLoadState === "ready" && selectedAvailableChannels.length === 0)
            || (selected.key === "publish" && !manualCredits.availability?.allowed && manualCredits.availability?.ready === true)}
          prepareHelp={selected.key === "publish" ? manualCreditHelp || i18nT("instant_publish_action_help") : undefined}
          status={isPublishView ? undefined : workspaceStatus}
        />
        {!isPublishView ? scheduledEditBanner : null}
        <div className={styles.mainGrid}>
          <div className={styles.workColumn}>
            <section
              className={`${styles.previewCard} ${
                selected.key === "stats" || isCampaignView || isPublishView
                  ? styles.previewCardNoFrame
                  : ""
              }`}
              aria-label={i18nT("apercu_de_l_action_preparee_460ac719")}
            >
              <div className={styles.previewBody}>
                {selected.key === "stats" ? (
                  <div className={styles.statsPreview}>
                    <div className={styles.statsHeadCard}>
                      <span className={styles.statsHeadIcon} aria-hidden>
                        <AutomationIcon type="stats" />
                      </span>
                      <div className={styles.statsHeadCopy}>
                        <h3>{i18nT("votre_bilan_inr_stats_54abf82e")}</h3>
                        <p className={styles.statsLead}>
                          {i18nT("inr_agent_analyse_vos_donnees_et_9f6ccde7")}{" "}
                        </p>
                      </div>
                    </div>

                    <div className={styles.statsTopGrid}>
                      <article
                        className={`${styles.statsMiniCard} ${styles.statsMiniCardGreen}`}
                      >
                        <div className={styles.statsMiniHead}>
                          <span className={styles.statsMiniIcon} aria-hidden>
                            <SparkSettingsIcon />
                          </span>
                          <small>{i18nT("automatisation_598357a3")}</small>
                        </div>
                        <strong>{statsAutomationLabel}</strong>
                      </article>
                      <article
                        className={`${styles.statsMiniCard} ${styles.statsMiniCardBlue}`}
                      >
                        <div className={styles.statsMiniHead}>
                          <span className={styles.statsMiniIcon} aria-hidden>
                            <CalendarMetaIcon />
                          </span>
                          <small>{i18nT("frequence_bafbfba7")}</small>
                        </div>
                        <strong>{statsFrequencyLabel}</strong>
                      </article>
                      <article
                        className={`${styles.statsMiniCard} ${styles.statsMiniCardViolet}`}
                      >
                        <div className={styles.statsMiniHead}>
                          <span className={styles.statsMiniIcon} aria-hidden>
                            <CalendarMetaIcon />
                          </span>
                          <small>{i18nT("prochain_bilan_e0efe16b")}</small>
                        </div>
                        <strong>{statsNextRunLabel}</strong>
                      </article>
                      <article
                        className={`${styles.statsMiniCard} ${styles.statsMiniCardSky}`}
                      >
                        <div className={styles.statsMiniHead}>
                          <span className={styles.statsMiniIcon} aria-hidden>
                            <SendPlaneIcon />
                          </span>
                          <small>{i18nT("dernier_bilan_93cd87ee")}</small>
                        </div>
                        <strong>{statsLastReportLabel}</strong>
                      </article>
                      <article
                        className={`${styles.statsMiniCard} ${styles.statsMiniCardPink}`}
                      >
                        <div className={styles.statsMiniHead}>
                          <span className={styles.statsMiniIcon} aria-hidden>
                            <ShieldLineIcon />
                          </span>
                          <small>{i18nT("bilans_conserves_c7633c3f")}</small>
                        </div>
                        <strong>{statsStoredCountLabel}</strong>
                      </article>
                    </div>

                    <section
                      className={styles.statsInsightCard}
                      aria-label={i18nT(
                        "dernieres_recommandations_inragent_b873f1c0"
                      )}
                    >
                      <div className={styles.statsInsightHeader}>
                        <span className={styles.statsInsightIcon} aria-hidden>
                          <SparkSettingsIcon />
                        </span>
                        <div className={styles.statsInsightCopy}>
                          <strong>
                            {i18nT(
                              "dernieres_recommandations_inr_agent_2b60c8f9"
                            )}
                          </strong>
                        </div>
                      </div>
                      {latestStatsRecommendations.length > 0 ? (
                        <ol className={styles.statsRecommendationList}>
                          {latestStatsRecommendations.map(
                            (recommendation, index) => (
                              <li key={`stats-recommendation-${index}`}>
                                <span>{index + 1}</span>
                                <p>{recommendation}</p>
                              </li>
                            )
                          )}
                        </ol>
                      ) : (
                        <p className={styles.statsRecommendationEmpty}>
                          {i18nT(
                            "le_prochain_bilan_automatique_affichera_ici_ccda89e0"
                          )}{" "}
                        </p>
                      )}
                    </section>

                    <div className={styles.statsHistorySection}>
                      <div className={styles.statsHistoryHeader}>
                        <h4>{i18nT("5_derniers_bilans_auto_e3296ab3")}</h4>
                      </div>
                      <div className={styles.statsHistoryRow}>
                        {Array.from({ length: 5 }).map((_, index) => {
                          const report = statsReports[index];
                          return report ? (
                            <a
                              key={report.id}
                              href={report.document.downloadUrl || "#"}
                              target="_blank"
                              rel="noreferrer"
                              className={styles.statsHistoryItem}
                              aria-label={i18nT(
                                "telecharger_le_bilan_du_value_954ac90e",
                                {
                                  value0: formatMiniDateLabel(
                                    report.document.createdAt ||
                                      report.completedAt ||
                                      report.createdAt,
                                    locale
                                  ),
                                }
                              )}
                            >
                              <span
                                className={styles.statsHistoryIcon}
                                aria-hidden
                              >
                                <DownloadActionIcon />
                              </span>
                              <span className={styles.statsHistoryDate}>
                                <strong>
                                  {
                                    formatReportDateLabel(
                                      report.document.createdAt ||
                                        report.completedAt ||
                                        report.createdAt,
                                      locale,
                                      agentSettings.timezone
                                    ).date
                                  }
                                </strong>
                                <small>
                                  {
                                    formatReportDateLabel(
                                      report.document.createdAt ||
                                        report.completedAt ||
                                        report.createdAt,
                                      locale,
                                      agentSettings.timezone
                                    ).time
                                  }
                                </small>
                              </span>
                            </a>
                          ) : (
                            <div
                              key={`stats-empty-${index}`}
                              className={`${styles.statsHistoryItem} ${styles.statsHistoryItemEmpty}`}
                            >
                              <span
                                className={styles.statsHistoryIcon}
                                aria-hidden
                              >
                                <DownloadActionIcon />
                              </span>
                              <span className={styles.statsHistoryDate}>—</span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                ) : isCampaignView && campaignDisplayPreview ? (
                  <div
                    key={`${
                      selectedPreparedAction?.id || selected.key
                    }-campaign`}
                    className={`${styles.campaignPreview} ${
                      !hasCampaignPreview ? styles.campaignPreviewEmpty : ""
                    }`}
                  >
                    <div className={styles.campaignInfoGrid}>
                      <article
                        className={`${styles.campaignInfoCard} ${styles.campaignInfoTheme}`}
                      >
                        <span className={styles.campaignInfoIcon} aria-hidden>
                          <AutomationIcon type={selected.key} />
                        </span>
                        <span>
                          <small>{i18nT("rubrique_ef1b579b")}</small>
                          <strong>{campaignDisplayPreview.mission}</strong>
                        </span>
                      </article>
                      <button
                        type="button"
                        className={`${styles.campaignInfoCard} ${styles.campaignInfoRecipients}`}
                        onClick={() => setRecipientsPreviewOpen(true)}
                        disabled={
                          !hasCampaignPreview ||
                          campaignDisplayPreview.recipientsCount <= 0
                        }
                        title={
                          hasCampaignPreview
                            ? i18nT("view_recipients")
                            : i18nT("no_campaign_prepared")
                        }
                      >
                        <span className={styles.campaignInfoIcon} aria-hidden>
                          <SparkSettingsIcon />
                        </span>
                        <span>
                          <small>{i18nT("destinataires_51610ad7")}</small>
                          <strong>
                            {hasCampaignPreview
                              ? i18nT("value_contact_value_638ef1ed", {
                                  value0:
                                    campaignDisplayPreview.recipientsCount,
                                  value1:
                                    campaignDisplayPreview.recipientsCount > 1
                                      ? "s"
                                      : "",
                                })
                              : "—"}
                          </strong>
                        </span>
                        <span className={styles.campaignInfoEye} aria-hidden>
                          👁
                        </span>
                      </button>
                      <button
                        type="button"
                        className={`${styles.campaignInfoCard} ${styles.campaignInfoMail}`}
                        onClick={openMailAccountEditor}
                        disabled={!hasCampaignPreview}
                        title={
                          hasCampaignPreview
                            ? i18nT("modifier_la_boite_d_envoi_a79d173b")
                            : i18nT("no_campaign_prepared")
                        }
                      >
                        <span className={styles.campaignInfoIcon} aria-hidden>
                          <SendPlaneIcon />
                        </span>
                        <span className={styles.campaignInfoText}>
                          <small>{i18nT("boite_d_envoi_8af123c1")}</small>
                          <strong className={styles.campaignInfoMailLabel}>
                            {campaignDisplayPreview.mailAccountLabel}
                          </strong>
                        </span>
                        <span className={styles.campaignInfoEye} aria-hidden>
                          👁
                        </span>
                      </button>
                      <button
                        type="button"
                        className={`${styles.campaignInfoCard} ${styles.campaignInfoAttachment}`}
                        onClick={() => setAttachmentPreviewOpen(true)}
                        disabled={!hasCampaignPreview}
                        title={
                          hasCampaignPreview
                            ? i18nT("view_attachment")
                            : i18nT("no_campaign_prepared")
                        }
                      >
                        <span className={styles.campaignInfoIcon} aria-hidden>
                          <ImageMetaIcon />
                        </span>
                        <span>
                          <small>{i18nT("piece_jointe_2ecefd2c")}</small>
                          <strong>
                            {hasCampaignPreview
                              ? campaignAttachments.length > 0
                                ? campaignAttachments.length === 1
                                  ? campaignAttachments[0].name
                                  : i18nT("value_fichiers_0af8254f", {
                                      value0: campaignAttachments.length,
                                    })
                                : i18nT("aucune_e8f88273")
                              : "—"}
                          </strong>
                        </span>
                        <span className={styles.campaignInfoEye} aria-hidden>
                          👁
                        </span>
                      </button>
                    </div>

                    <article className={styles.campaignMailCard}>
                      <div className={styles.campaignMailSubject}>
                        <span>{i18nT("objet_89673541")}</span>
                        <strong>{campaignDisplayPreview.subject}</strong>
                      </div>
                      <div className={styles.campaignMailContent}>
                        {campaignDisplayPreview.html ? (
                          <div
                            className={styles.campaignMailRichContent}
                            dangerouslySetInnerHTML={{ __html: normalizeRichMailHtmlForSend(campaignDisplayPreview.body, campaignDisplayPreview.html) }}
                          />
                        ) : campaignDisplayPreview.paragraphs.map(
                          (paragraph, index) => (
                            <p
                              key={`${
                                selectedPreparedAction?.id || selected.key
                              }-mail-paragraph-${index}`}
                            >
                              {renderRichInlineText(
                                paragraph,
                                `${
                                  selectedPreparedAction?.id || selected.key
                                }-mail-paragraph-${index}`
                              )}
                            </p>
                          )
                        )}
                        {!hasCampaignPreview && (
                          <div className={styles.campaignEmptyHint}>
                            <span>
                              {actionsLoadState === "loading"
                                ? i18nT(
                                    "recherche_des_actions_preparees_eb05a9af"
                                  )
                                : i18nT(
                                    "aucune_campagne_automatique_preparee_pour_le_27977b8d"
                                  )}
                            </span>
                          </div>
                        )}
                      </div>
                    </article>
                  </div>
                ) : loadingPublications ? (
                  <div className={styles.publicationsLoading} role="status" aria-busy="true">
                    <span>{notice || workspaceStatus || i18nT("recherche_des_actions_preparees_eb05a9af")}</span>
                    <div aria-hidden="true" />
                  </div>
                ) : isPublishView ? (
                  <div
                    key={`${selected.key}-publish`}
                    className={`${styles.publishPreview} ${
                      !selectedPreparedAction ? styles.publishPreviewEmpty : ""
                    }`}
                  >
                    <AgentPublicationNavigation
                      current={Math.max(0, selectedPublicationIndex) + (publicationViewerActions.length ? 1 : 0)} total={publicationViewerActions.length}
                      canNavigate={canNavigatePublications} onMove={movePublication}
                      counts={publicationStatusCounts} filters={publicationStatusFilters}
                      disabled={Boolean(scheduledEditSession) || publicationRestoreState === "saving" || actionMutationState === "saving" || validationScheduleState === "saving" || tiktokSessionCheckState === "checking"}
                      onFilterChange={(state, checked) => setPublicationStatusFilters(current => ({ ...current, [state]: checked }))}
                      onFilterFocus={state => setPublicationStatusFilters(current => {
                        const reset = current[state] && Object.values(current).filter(Boolean).length === 1;
                        return {
                          validated: reset || state === "validated",
                          pending: reset || state === "pending",
                          creating: reset || state === "creating",
                          failed: reset || state === "failed",
                          refused: reset || state === "refused",
                        };
                      })}
                    />
                    {noMatchingPublications ? (
                      <div className={styles.publicationFilterEmpty}>
                        {publicationInfoBand}
                        <span aria-hidden>☷</span>
                        <strong role="status">{i18nT("publication_filter_empty")}</strong>
                        <p>{i18nT("publication_filter_empty_hint")}</p>
                      </div>
                    ) : null}
                    {!noMatchingPublications && (<div className={`${styles.publishInfoGrid} ${styles.publishInfoGridWithFormat}`}>
                      <AgentPublicationChannelList key={selectedPreparedAction?.id || "empty"} channels={orderChannels([...new Set([...selected.availableChannels, ...preparedChannels])], selected.availableChannels).map(key => ({ key, label: agentChannelLabel(key, runtimeT), src: channelOptions[key].src, connected: Boolean(agentConnectedChannels?.[key]), prepared: preparedChannels.includes(key),
                        incompatible: libraryPolicy.blocked(key) ? i18nT("publication_library_excluded", { channels: agentChannelLabel(key, runtimeT) }) : undefined }))} selectedChannels={selectedPublishChannels} disabled={!canEditPublicationChannels} saving={publishChannelSelectionSaving} preparingChannel={publicationChannelPreparing} onChange={channels => void savePublicationChannelSelection(channels)} />
                      <article
                        className={`${styles.campaignInfoCard} ${styles.publishInfoChannel}`}
                      >
                        <span className={styles.campaignInfoIcon} aria-hidden>
                          <AutomationIcon type="publish" />
                        </span>
                        <div className={styles.publishChannelCardMain}>
                          <small className={styles.publicationCardHeading}>{i18nT("publication_consulted_channel")}</small>
                          <span className={styles.publicationChannelCarousel}>
                            <button type="button" onClick={() => movePreviewChannel(-1)} disabled={publicationPreviewChannels.length < 2} aria-label={i18nT("afficher_le_canal_precedent_777ef8f0")}><NavigationChevronIcon direction="left" /></button>
                            <span className={styles.publicationChannelCurrent} aria-live="polite" title={activePreviewChannel ? agentChannelLabel(activePreviewChannel, runtimeT) : ""}>
                              {activePreviewChannel ? <img src={channelOptions[activePreviewChannel].src} alt={agentChannelLabel(activePreviewChannel, runtimeT)} width={36} height={36} /> : <span>—</span>}
                            </span>
                            <button type="button" onClick={() => movePreviewChannel(1)} disabled={publicationPreviewChannels.length < 2} aria-label={i18nT("afficher_le_canal_suivant_4802e0ec")}><NavigationChevronIcon direction="right" /></button>
                          </span>
                        </div>
                      </article>

                      <div className={styles.publishInfoActionShell}>
                        <button
                          type="button"
                          className={`${styles.campaignInfoCard} ${styles.publishInfoFormat} ${styles.publishInfoCardWithAction}`}
                          onClick={() => !manualPlanningOnly && activePublicationChannelEmpty && activePreviewChannel ? void prepareAdditionalPublicationChannel(activePreviewChannel) : openPublishTextEditor()}
                          disabled={
                            !selectedPreparedAction ||
                            publishMediaOnly ||
                            (!canEditSelectedPublication && !(activePublicationChannelEmpty && canEditPublicationChannels)) ||
                            actionMutationState === "saving"
                          }
                          title={
                            activePublicationChannelEmpty ? i18nT("publication_generate_content") : selectedPreparedAction
                              ? publishMediaOnly
                                ? i18nT("publication_mode_media_only_help")
                                : i18nT(
                                    "modifier_le_titre_le_texte_le_325c7a96"
                                  )
                              : i18nT("no_publication_prepared")
                          }
                        >
                          <span className={styles.campaignInfoIcon} aria-hidden>
                            <TextMetaIcon />
                          </span>
                          <span>
                            <small>{i18nT("contenu_f3cb82af")}</small>
                            <strong>
                              {publishMediaOnly
                                ? i18nT("publication_mode_media_only")
                                : publishContentKind}
                            </strong>
                          </span>
                        </button>
                        {!manualPlanningOnly && <button
                          type="button"
                          className={styles.publishRegenerateButton}
                          onClick={() =>
                            activePublicationChannelEmpty && activePreviewChannel ? void prepareAdditionalPublicationChannel(activePreviewChannel) : requestPublishChannelRegeneration("content")
                          }
                          disabled={
                            !selectedPreparedAction ||
                            publishMediaOnly ||
                            (!canRegenerateSelectedPublication && !(activePublicationChannelEmpty && canEditPublicationChannels)) ||
                            actionMutationState === "saving" ||
                            Boolean(publishRegeneration)
                          }
                          aria-label={i18nT(activePublicationChannelEmpty ? "publication_generate_content" : "regenerate_content")}
                          title={i18nT(activePublicationChannelEmpty ? "publication_generate_content" : "regenerate_content")}
                          aria-busy={publishRegeneration?.kind === "content" || Boolean(publicationChannelPreparing)}
                          data-busy={publishRegeneration?.kind === "content" || Boolean(publicationChannelPreparing)}
                        >
                          <span aria-hidden>↻</span>
                        </button>}
                      </div>
                      <div className={styles.publishInfoActionShell}>
                        <button
                          type="button"
                          className={`${styles.campaignInfoCard} ${styles.publishInfoAttachment} ${styles.publishInfoCardWithAction}`}
                          onClick={openPublishMediaEditor}
                          disabled={
                            activeThreadsGhost ||
                            !selectedPreparedAction ||
                            !canEditSelectedPublication ||
                            actionMutationState === "saving"
                          }
                          title={
                            activeThreadsGhost ? i18nT("threads_ghost_help") : selectedPreparedAction
                              ? i18nT("manage_media")
                              : i18nT("no_publication_prepared")
                          }
                        >
                          <span className={styles.campaignInfoIcon} aria-hidden><ImageMetaIcon /></span>
                          <span className={styles.publishMediaInfoText}>
                            <small>{i18nT("media_d8a313d3")}</small>
                            <strong>
                              {isInstantPublicationPreview
                                ? "—"
                                : publishMediaPreview?.count
                                  ? publishMediaPreview.typeLabel
                                  : i18nT("aucun_b2ed82f1")}
                            </strong>
                          </span>
                        </button>
                        {(!manualPlanningOnly || scheduledEditSession) && <button
                          type="button"
                          className={styles.publishRegenerateButton}
                          onClick={() =>
                            scheduledEditSession ? void openScheduledMediaGeneration() : requestPublishChannelRegeneration("media")
                          }
                          disabled={
                            activeThreadsGhost ||
                            !selectedPreparedAction ||
                            !canGeneratePublishMedia ||
                            actionMutationState === "saving" ||
                            Boolean(publishRegeneration)
                          }
                          aria-label={publishMediaGenerationLabel}
                          title={scheduledEditSession && !manualStudioCredits.generateAllowed ? manualStudioCreditHelp : publishMediaGenerationLabel}
                          aria-busy={publishRegeneration?.kind === "media"}
                          data-busy={publishRegeneration?.kind === "media"}
                        >
                          <span aria-hidden>{publishHasUsableMedia ? "↻" : "✦"}</span>
                        </button>}
                      </div>
                      <article className={`${styles.campaignInfoCard} ${styles.publicationFormatCard}`}>
                        <small className={styles.publicationCardHeading}>{i18nT("publication_options")}</small>
                        <span className={styles.campaignInfoIcon} aria-hidden><AutomationSettingsIcon /></span>
                        <div className={styles.publicationFormatControls}>
                          {activeMetaPublicationChannel ? (
                            <span className={styles.publishPlacementControls}>
                              <select
                                className={styles.publishPlacementSelect}
                                value={publishContentFormat}
                                onChange={(event) => {
                                  const value = event.target.value;
                                  if (value === "classic_story") void savePublishPlacement("classic", true);
                                  else if (value === "reel_story") void savePublishPlacement("reel", true);
                                  else if (value === "classic" || value === "reel" || value === "story") void savePublishPlacement(value, false);
                                }}
                                disabled={
                                  !selectedPreparedAction ||
                                  !canReviewSelectedAction ||
                                  actionMutationState === "saving"
                                }
                                aria-label={i18nT("publication_mode_label")}
                                title={i18nT("publication_mode_help")}
                              >
                                <option value="classic">{i18nT("publication_mode_classic")}</option>
                                <option value="reel" disabled={!publishPlacementOptions.includes("reel")}>{i18nT("publication_mode_reel")}</option>
                                <option value="story" disabled={!publishPlacementOptions.includes("story")}>{i18nT("publication_mode_story")}</option>
                                <option value="classic_story" disabled={!publishStoryOptionEnabled}>{i18nT("publication_mode_classic")} + {i18nT("publication_mode_story")}</option>
                                <option value="reel_story" disabled={!publishPlacementOptions.includes("reel") || !publishStoryOptionEnabled}>{i18nT("publication_mode_reel")} + {i18nT("publication_mode_story")}</option>
                              </select>
                              <span className={styles.publicationMusicControl} data-agent-publication-music={activeMetaPublicationChannel}>
                                <MediaSoundtrackSelector inline
                                  assistantUiScope={scheduledEditSession ? "scheduled" : undefined}
                                  key={`${selectedPreparedAction?.id || "empty"}:${activeMetaPublicationChannel}`}
                                  channelLabel={agentChannelLabel(activeMetaPublicationChannel, runtimeT)}
                                  channelStyle={{ "--channel-color": PUBLISH_CHANNEL_IDENTITY[activeMetaPublicationChannel].color,
                                    "--channel-rgb": PUBLISH_CHANNEL_IDENTITY[activeMetaPublicationChannel].rgb,
                                    "--channel-gradient": PUBLISH_CHANNEL_IDENTITY[activeMetaPublicationChannel].gradient } as CSSProperties}
                                  soundtrackId={publishSoundtrackId}
                                  soundtrackStartMs={publishSoundtrackStartMs}
                                  durationSeconds={publishSoundtrackEligible ? getMetaMusicPreviewDuration(publishImageCount, publishPlacement === "story" || publishIncludeStory) : undefined}
                                  reelDurationSeconds={publishSoundtrackEligible && publishPlacement === "reel" && publishIncludeStory
                                    ? getMetaMusicPreviewDuration(publishImageCount, false) : undefined}
                                  onChange={savePublishSoundtrack}
                                  scopeKey={`${selectedPreparedAction?.id || "empty"}:${activeMetaPublicationChannel}`}
                                  disabled={!selectedPreparedAction || !canEditPublicationSoundtrack || actionMutationState === "saving"}
                                  selectionLocked={publishSoundtrackLocked}
                                  inactiveHint={publishSoundtrackEligible ? undefined : boosterT("publication_music_reserved_hint")} />
                              </span>
                            </span>
                          ) : activePreviewChannel === "tiktok" && publishMediaPreview?.kind === "image" && asRecord(selectedPreparedAction?.payload.mediaFormatVariants)?.kind === "image" && !scheduledEditSession ? (
                            <span className={styles.publishPlacementControls}>
                              <select className={styles.publishPlacementSelect}
                                value={selectedPreparedAction?.payload.tiktokPhotoFullScreen !== false ? "fullscreen" : "shared"}
                                onChange={(event) => { void saveTiktokPhotoFormat(event.target.value === "fullscreen"); }}
                                disabled={!canReviewSelectedAction || actionMutationState === "saving"}
                                aria-label={i18nT("publication_mode_label")}>
                                <option value="shared">{i18nT("media_photo_shared_format")}</option>
                                <option value="fullscreen">{i18nT("media_photo_fullscreen_format")}</option>
                              </select>
                            </span>
                          ) : activePreviewChannel === "dailymotion" && isMetaPilotChannelVisible(activePreviewChannel, metaPilotEnabled, premiumSocialAccess, xChannelAccess, snapchatAccess) ? (
                            <label className={styles.dailymotionAudience}>
                              <span>{boosterT("dailymotion_audience")}</span>
                              <select className={styles.publishPlacementSelect} value={activeDailymotionAudience === undefined ? "" : String(activeDailymotionAudience)}
                                onChange={event => void saveDailymotionAudience(event.target.value === "true")}
                                disabled={!selectedPreparedAction || !canReviewSelectedAction || actionMutationState === "saving" || savingDailymotionAudience || publishMediaUploadState === "saving"}
                                required aria-label={boosterT("dailymotion_audience")} title={boosterT("dailymotion_audience")}>
                                <option value="" disabled>—</option>
                                <option value="true">{boosterT("dailymotion_for_kids")}</option>
                                <option value="false">{boosterT("dailymotion_not_for_kids")}</option>
                              </select>
                            </label>
                          ) : activePreviewChannel === "snapchat" && isMetaPilotChannelVisible(activePreviewChannel, metaPilotEnabled, premiumSocialAccess, xChannelAccess, snapchatAccess) ? (
                            <span className={styles.publishPlacementControls}>
                              <select className={styles.publishPlacementSelect} value={activeSnapchatMode}
                                onChange={event => void saveSnapchatMode(event.target.value as SnapchatMode)}
                                disabled={!selectedPreparedAction || !canReviewSelectedAction || actionMutationState === "saving" || savingSnapchatMode}
                                aria-label={i18nT("publication_mode_label")}
                                title={boosterT(publishMediaPreview?.kind === "video" ? "snapchat_spotlight_hint" : "snapchat_video_required")}>
                                <option value="story">Story</option>
                                <option value="spotlight" disabled={publishMediaPreview?.kind !== "video"}>Spotlight</option>
                              </select>
                            </span>
                          ) : activePreviewChannel === "threads" && metaPilotEnabled ? (
                            <span className={styles.publishPlacementControls}>
                              <select className={styles.publishPlacementSelect} value={activeThreadsPublicationMode}
                                onChange={(event) => { void saveThreadsPublicationMode(event.target.value as ThreadsPublicationMode); }}
                                disabled={!selectedPreparedAction || !canReviewSelectedAction || actionMutationState === "saving" || threadsModeSaveState === "saving"}
                                aria-label={i18nT("publication_mode_label")} title={i18nT("threads_ghost_help")}>
                                {!threadsModeEnabled ? <option value="ghost" disabled>{i18nT("threads_ghost_disabled")}</option> : null}
                                {getEnabledThreadsPublicationModes(threadsPublicationPreferences).map((mode) => <option key={mode} value={mode}>{i18nT(mode === "ghost" ? "threads_mode_ghost" : "publication_mode_classic")}</option>)}
                              </select>
                            </span>
                          ) : activePreviewChannel === "pinterest" ? (
                            <select
                              className={styles.publishPlacementSelect}
                              value={activePinterestBoardId}
                              onChange={(event) => {
                                void savePublishPinterestBoard(
                                  event.target.value
                                );
                              }}
                              disabled={
                                !selectedPreparedAction ||
                                !canReviewSelectedAction ||
                                actionMutationState === "saving" ||
                                pinterestBoardsLoading ||
                                pinterestBoardSaveState === "saving" ||
                                pinterestBoards.length === 0
                              }
                              aria-label={boosterRuntimeT(
                                "tableau_pinterest_1af82867"
                              )}
                              title={boosterRuntimeT(
                                "tableau_pinterest_1af82867"
                              )}
                            >
                              {pinterestBoards.length === 0 ? (
                                <option value="">
                                  {pinterestBoardsLoading
                                    ? boosterRuntimeT("chargement_01cba1df")
                                    : boosterRuntimeT("aucun_tableau_d327ddcf")}
                                </option>
                              ) : !activePinterestBoardId ? (
                                <option value="">
                                  {boosterRuntimeT(
                                    "choisir_un_tableau_77f9de39"
                                  )}
                                </option>
                              ) : null}
                              {pinterestBoards.map((board) => (
                                <option key={board.id} value={board.id}>
                                  {board.name}
                                </option>
                              ))}
                            </select>
                          ) : <span aria-hidden>—</span>}
                        </div>
                      </article>

                    </div>)}

                    {!noMatchingPublications && (<div
                      className={styles.publishPostCarousel}
                      data-navigable={canNavigatePublications}
                    >

                      <div
                        className={styles.publishPostStack}
                        onTouchStart={startPublicationSwipe}
                        onTouchEnd={finishPublicationSwipe}
                        onTouchCancel={() => {
                          publicationSwipeStartRef.current = null;
                        }}
                      >
                        <article
                          className={styles.publishPostCard}
                          data-has-media={!showPublicationSpinner && Boolean(publishMediaPreview?.url)}
                          data-media-only={publishMediaOnly}
                          data-preparing={showPublicationSpinner}
                        >
                          {!showPublicationSpinner && publishMediaPreview?.url ? (
                            <section
                              className={styles.publishInlineMedia}
                              data-media-kind={publishMediaPreview.kind}
                            >
                              <div className={styles.publishInlineMediaStage}
                                data-story-preview={Boolean(publishMediaPreview.associatedStory && publishIncludeStory && publishPlacement === "classic")}>
                                {publishMediaPreview.kind === "video" ? (
                                  <MediaLibraryVideo
                                    key={publishMediaPreview.url}
                                    src={publishMediaPreview.url}
                                    unavailableLabel={mediaT("apercu_indisponible_d0ce704a")}
                                    poster={
                                      publishMediaPreview.posterUrl || undefined
                                    }
                                    controls
                                    playsInline
                                    preload="auto"
                                  />
                                ) : publishMediaPreview.kind === "image" ? (
                                  <AgentMediaImage
                                    src={publishMediaPreview.url}
                                    accountId={activeAccountId}
                                    sourceKey={`${selectedPreparedAction?.id}:${activePreviewChannel}:${publishMediaPreview.activeIndex}`}
                                    recoverUrl={signal => recoverAgentMediaPreviewUrl({ accountId: activeAccountId, actionId: selectedPreparedAction?.id || "", channel: activePreviewChannel,
                                      record: publishMediaPreview.items[publishMediaPreview.activeIndex]?.record || {}, signal })}
                                    alt={
                                      publishMediaPreview.name ||
                                      i18nT("publication_media_alt")
                                    }
                                    loading="eager"
                                    decoding="sync"
                                  />
                                ) : (
                                  <span
                                    className={styles.publishInlineFileIcon}
                                  >
                                    <ImageMetaIcon />
                                  </span>
                                )}
                                {publishMediaPreview.associatedStory && publishIncludeStory && publishPlacement === "classic" ? (
                                  <figure className={styles.publishStoryPreview}>
                                    <AgentMediaImage
                                      src={publishMediaPreview.associatedStory.url}
                                      accountId={activeAccountId}
                                      sourceKey={`${selectedPreparedAction?.id}:instagram:story:${publishMediaPreview.activeIndex}`}
                                      recoverUrl={signal => recoverAgentMediaPreviewUrl({ accountId: activeAccountId, actionId: selectedPreparedAction?.id || "", channel: activePreviewChannel,
                                        storyIndex: publishMediaPreview.activeIndex, record: publishMediaPreview.associatedStory?.record || {}, signal })}
                                      alt={publishMediaPreview.associatedStory.name || i18nT("publication_media_alt")}
                                      loading="eager"
                                      decoding="sync"
                                    />
                                    <figcaption>{i18nT("publication_mode_story")}</figcaption>
                                  </figure>
                                ) : null}
                                <button
                                  type="button"
                                  className={styles.publishInlineMediaOpen}
                                  disabled={selectedPublicationRegenerating}
                                  onClick={() => {
                                    setPublishMediaApplyFeedback(null);
                                    setPublishMediaPreviewOpen(true);
                                  }}
                                  aria-label={i18nT("manage_media")}
                                  title={i18nT("manage_media")}
                                >
                                  👁
                                </button>
                              </div>
                              <div className={styles.publishInlineMediaCaption}>
                                <span>{publishMediaPreview.typeLabel}</span>
                                <strong title={publishMediaPreview.name}>
                                  {publishMediaPreview.name}
                                </strong>
                              </div>
                              {publishMediaPreview.items.length > 1 ? (
                                <div
                                  className={styles.publishInlineMediaStrip}
                                  role="group"
                                  aria-label={i18nT(
                                    "media_de_la_publication_82477994"
                                  )}
                                >
                                  {publishMediaPreview.items.map(
                                    (item, index) => (
                                      <button
                                        type="button"
                                        key={`${item.url}-${index}`}
                                        data-active={
                                          index ===
                                          publishMediaPreview.activeIndex
                                        }
                                        onClick={() =>
                                          setPublishMediaActiveIndex(index)
                                        }
                                        aria-label={i18nT(
                                          "afficher_l_image_value_sur_value_516cb86d",
                                          {
                                            value0: index + 1,
                                            value1:
                                              publishMediaPreview.items.length,
                                          }
                                        )}
                                      >
                                        {item.kind === "image" ? (
                                          <AgentMediaImage
                                            src={item.url}
                                            accountId={activeAccountId}
                                            sourceKey={`${selectedPreparedAction?.id}:${activePreviewChannel}:${index}`}
                                            recoverUrl={signal => recoverAgentMediaPreviewUrl({ accountId: activeAccountId, actionId: selectedPreparedAction?.id || "", channel: activePreviewChannel, record: item.record, signal })}
                                            compact
                                            alt=""
                                            aria-hidden
                                          />
                                        ) : (
                                          <span aria-hidden>🎞️</span>
                                        )}
                                      </button>
                                    )
                                  )}
                                </div>
                              ) : null}
                            </section>
                          ) : null}
                          <div className={styles.publicationContentColumn}>
                            {showPublicationSpinner ? (
                              <AgentWorkingIndicator
                                title={isInstantPublicationPreview ? i18nT("agent_working_preparing") : publishPreparationStatus || agentWorkingLabel}
                                progress={isInstantPublicationPreview ? prepareProgress?.percent : undefined}
                              />
                            ) : null}
                            {publicationInfoBand}
                            {publicationAwaitingContent ? null : activePublicationChannelEmpty ? (
                              <div className={styles.publicationEmptyChannel} role="alert">
                                <span aria-hidden>⚠</span>
                                <strong>{i18nT("publication_channel_empty")}</strong>
                                <p>{i18nT("publication_channel_empty_help")}</p>
                              </div>
                            ) : publishMediaOnly ? (
                              <div className={styles.publishMediaOnlyNotice}>
                                <span aria-hidden>🎬</span>
                                <strong>
                                  {publishPlacement === "story"
                                    ? i18nT("publication_mode_story")
                                    : i18nT("publication_mode_reel")}
                                </strong>
                                <p>{i18nT("publication_mode_media_only_help")}</p>
                              </div>
                            ) : (
                              <div className={styles.publishPostText}>
                                {activePreviewChannel !== "snapchat" && <div className={styles.publishTitleLine}>
                                  <span>{i18nT("titre_d03e0c7c")}</span>
                                  <strong>
                                    {preparedChannelPreview?.title ||
                                      (activePreviewChannel !== "dailymotion" && activePreviewChannel !== "bluesky" && selectedPreparedAction?.title) ||
                                      "—"}
                                  </strong>
                                </div>}
                                <div className={styles.publishPostContent}>
                                  {publishParagraphs.length > 0 ? (
                                    publishParagraphs.map((paragraph, index) => (
                                      <p
                                        key={`${
                                          selectedPreparedAction?.id ||
                                          selected.key
                                        }-${
                                          activePreviewChannel || "global"
                                        }-publish-paragraph-${index}`}
                                      >
                                        {renderRichInlineText(
                                          paragraph,
                                          `${
                                            selectedPreparedAction?.id ||
                                            selected.key
                                          }-${
                                            activePreviewChannel || "global"
                                          }-publish-paragraph-${index}`
                                        )}
                                      </p>
                                    ))
                                  ) : activePreviewChannel === "snapchat" || activePreviewChannel === "dailymotion" ? null : selectedPreparedAction ? (
                                    <p>
                                      {renderRichInlineText(
                                        selectedPreparedAction.summary,
                                        `${selectedPreparedAction.id}-publish-summary`
                                      )}
                                    </p>
                                  ) : (
                                    <div className={styles.publishEmptyHint}>
                                      <strong>
                                        {i18nT(
                                          manualPlanningOnly ? "manual_planning_empty_title" : "aucune_publication_automatique_preparee_pour_le_a48148f5"
                                        )}{" "}
                                      </strong>
                                      <span>
                                        {i18nT(
                                          manualPlanningOnly ? "manual_planning_empty_description" : "le_futur_contenu_du_canal_selectionne_1b1512d5"
                                        )}{" "}
                                      </span>
                                    </div>
                                  )}
                                  {preparedChannelPreview?.hashtags.length ? (
                                    <small className={styles.previewHashtags}>
                                      {preparedChannelPreview.hashtags
                                        .map(
                                          (hashtag) =>
                                            `#${hashtag.replace(/^#+/, "")}`
                                        )
                                        .join(" ")}
                                    </small>
                                  ) : null}
                                </div>
                              </div>
                            )}
                          </div>
                        </article>
                        {publishMediaOnly ? (
                          <div
                            className={`${styles.publishCtaStandalone} ${styles.publishCtaDisabled}`}
                          >
                            <div className={styles.publishCtaLine}>
                              <span>{i18nT("cta_4f4f1f7e")}</span>
                              <strong>
                                {i18nT("publication_mode_cta_disabled")}
                              </strong>
                            </div>
                          </div>
                        ) : (
                          <div className={styles.publishCtaStandalone}>
                            <div className={styles.publishCtaLine}>
                              <span>{i18nT("cta_4f4f1f7e")}</span>
                              <strong>{isInstantPublicationPreview ? "—" : publishCtaLine}</strong>
                            </div>
                          </div>
                        )}
                      </div>

                    </div>)}
                  </div>
                ) : hasPreparedAction && selectedPreparedAction ? (
                  <div
                    key={`${selectedPreparedAction.id}-${
                      activePreviewChannel || "global"
                    }`}
                    className={styles.preparedPreview}
                  >
                    {preparedImageUrl ? (
                      <div className={styles.previewImageWrap}>
                        <AgentMediaImage
                          src={preparedImageUrl}
                          accountId={activeAccountId}
                          sourceKey={selectedPreparedAction.id}
                          recoverUrl={signal => recoverAgentMediaPreviewUrl({ accountId: activeAccountId, actionId: selectedPreparedAction.id, channel: activePreviewChannel, record: preparedImage || {}, signal })}
                          alt={imageAssetAlt(preparedImage)}
                          loading="eager"
                          decoding="sync"
                        />
                      </div>
                    ) : (
                      <div className={styles.previewImageFallback}>
                        <ImageMetaIcon />
                        <span>
                          {i18nT(
                            "aucune_image_obligatoire_pour_cette_action_775a4d75"
                          )}
                        </span>
                      </div>
                    )}
                    <div className={styles.previewText}>
                      <div className={styles.previewBadgeRow}>
                        <span>
                          {i18nT("apercu_value_a6963b7d", {
                            value0: activePreviewChannelLabel,
                          })}
                        </span>
                        <span>
                          {agentActionTypeLabel(
                            selectedPreparedAction.actionType,
                            runtimeT
                          )}
                        </span>
                        <span>
                          {agentToolLabel(
                            selectedPreparedAction.targetTool,
                            runtimeT
                          )}
                        </span>
                        <span>
                          {agentActionStatusLabel(
                            selectedPreparedAction.status,
                            runtimeT
                          )}
                        </span>
                      </div>
                      <h3>
                        {preparedChannelPreview?.title ||
                          selectedPreparedAction.title}
                      </h3>
                      {preparedParagraphs.length > 0 ? (
                        preparedParagraphs.map((paragraph, index) => (
                          <p
                            key={`${selectedPreparedAction.id}-${
                              activePreviewChannel || "global"
                            }-paragraph-${index}`}
                          >
                            {renderRichInlineText(
                              paragraph,
                              `${selectedPreparedAction.id}-${
                                activePreviewChannel || "global"
                              }-paragraph-${index}`
                            )}
                          </p>
                        ))
                      ) : (
                        <p>
                          {renderRichInlineText(
                            selectedPreparedAction.summary,
                            `${selectedPreparedAction.id}-summary`
                          )}
                        </p>
                      )}
                      {preparedChannelPreview?.cta && (
                        <small className={styles.previewCta}>
                          {i18nT("appel_a_l_action_value_fae849c7", {
                            value0: preparedChannelPreview.cta,
                          })}
                        </small>
                      )}
                      {preparedChannelPreview?.hashtags.length ? (
                        <small className={styles.previewHashtags}>
                          {preparedChannelPreview.hashtags
                            .map((hashtag) => `#${hashtag.replace(/^#+/, "")}`)
                            .join(" ")}
                        </small>
                      ) : null}
                      {targetThemesLabel(selectedPreparedAction) && (
                        <small className={styles.previewTheme}>
                          {i18nT("theme_value_d32c52da", {
                            value0: agentThemeListLabel(
                              targetThemesLabel(selectedPreparedAction).split(
                                /\s*·\s*/
                              ),
                              runtimeT,
                              locale
                            ),
                          })}
                        </small>
                      )}
                      {preparedRecipientsCount > 0 && (
                        <small className={styles.previewRecipients}>
                          {i18nT("destinataires_proposes_234d5404")}{" "}
                          {preparedRecipientsCount} {i18nT("contact_1a73af9e")}
                          {preparedRecipientsCount > 1 ? "s" : ""}{" "}
                          {i18nT("crm_2a13d05e")}{" "}
                        </small>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className={styles.emptyPreview}>
                    <span className={styles.emptyOrb} aria-hidden>
                      <AutomationIcon type={selected.key} />
                    </span>
                    <h3>{i18nT("aucune_action_preparee_a9b0fde0")}</h3>
                    <p>{i18nT("quand_inr_agent_aura_prepare_la_3fc7b740")} </p>
                    <small>
                      {actionsLoadState === "loading"
                        ? i18nT("recherche_des_actions_preparees_eb05a9af")
                        : i18nT("automatisation_selectionnee_value_f18fd4cc", {
                            value0: selected.title,
                          })}
                    </small>
                  </div>
                )}
              </div>

              {!noMatchingPublications && !loadingPublications && (<div
                className={`${styles.previewMeta} ${
                  selected.key === "stats" ? styles.previewMetaStats : ""
                } ${isCampaignView ? styles.previewMetaCampaign : ""} ${
                  isPublishView ? `${styles.previewMetaPublish} ${styles.publishReviewFooter}` : ""
                }`}
                data-has-date={isPublishView ? String(showFooterDate) : undefined}
              >
                {!isPublishView && <div className={`${styles.metaItem} ${styles.channelsItem}`}>
                  {!isPublishView && (
                    <small>
                      {selected.key === "stats"
                        ? i18nT("sources_57811207")
                        : isCampaignView
                        ? i18nT("canal_61f21e6f")
                        : i18nT("canaux_b38e5b69")}
                    </small>
                  )}
                  <div
                    className={`${styles.channelScrollerWrap} ${
                      isPublishView ? styles.channelScrollerWrapPublish : ""
                    }`}
                  >
                    {isPublishView && displayChannels.length > 1 && (
                      <button
                        type="button"
                        className={styles.channelNavArrow}
                        onClick={() => movePreviewChannel(-1)}
                        disabled={previewNavigationChannels.length < 2}
                        aria-label={i18nT(
                          "afficher_le_canal_precedent_777ef8f0"
                        )}
                        title={i18nT("canal_precedent_e644dfdf")}
                      >
                        <NavigationChevronIcon direction="left" />
                      </button>
                    )}
                    <div className={styles.channelScroller}>
                      {selected.key === "stats" &&
                      selectedStatsRubriques.length > 0 ? (
                        selectedStatsRubriques.map((theme) => {
                          const rubrique = statsRubriqueOptions[theme];
                          return (
                            <button
                              type="button"
                              key={theme}
                              data-channel={
                                rubrique.channelKey ||
                                (theme === "Vue globale"
                                  ? "stats-global"
                                  : theme === "iNrBadge"
                                  ? "inrbadge"
                                  : "stats")
                              }
                              disabled
                              aria-label={
                                rubrique.channelKey
                                  ? agentChannelLabel(
                                      rubrique.channelKey,
                                      runtimeT
                                    )
                                  : agentThemeLabel(theme, runtimeT)
                              }
                              title={
                                rubrique.channelKey
                                  ? agentChannelLabel(
                                      rubrique.channelKey,
                                      runtimeT
                                    )
                                  : agentThemeLabel(theme, runtimeT)
                              }
                            >
                              <img
                                src={rubrique.src}
                                alt=""
                                loading="eager"
                                decoding="sync"
                                aria-hidden
                              />
                            </button>
                          );
                        })
                      ) : isCampaignView ? (
                        <span
                          className={styles.campaignMailPill}
                          title={i18nT("mails_8d79d3a8")}
                          aria-label={i18nT("canal_mails_0ad3f96c")}
                        >
                          <img
                            src={channelOptions.mails.src}
                            alt=""
                            loading="eager"
                            decoding="sync"
                            aria-hidden
                          />
                        </span>
                      ) : displayChannels.length > 0 ? (
                        displayChannels.map((channelKey) => {
                          const channel = channelOptions[channelKey];
                          const selectableChannel =
                            !isPublishView ||
                            selectablePreviewChannels.includes(channelKey);
                          const activeChannel =
                            selectableChannel &&
                            channelKey === activePreviewChannel;
                          const channelClassName = [
                            activeChannel ? styles.channelPillActive : "",
                            isPublishView && !selectableChannel
                              ? styles.channelPillMuted
                              : "",
                          ]
                            .filter(Boolean)
                            .join(" ");
                          return (
                            <button
                              type="button"
                              key={channelKey}
                              data-channel={channelKey}
                              className={channelClassName || undefined}
                              disabled={!selectableChannel}
                              onClick={() => {
                                if (selectableChannel)
                                  selectPreviewChannel(channelKey);
                              }}
                              aria-label={i18nT(
                                selectableChannel
                                  ? "show_channel_preview"
                                  : "channel_deselected",
                                {
                                  channel: agentChannelLabel(
                                    channelKey,
                                    runtimeT
                                  ),
                                }
                              )}
                              title={
                                selectableChannel
                                  ? agentChannelLabel(channelKey, runtimeT)
                                  : i18nT("channel_deselected", {
                                      channel: agentChannelLabel(
                                        channelKey,
                                        runtimeT
                                      ),
                                    })
                              }
                            >
                              <img
                                src={channel.src}
                                alt=""
                                className={
                                  channelKey === "linkedin"
                                    ? styles.channelLogoLinkedin
                                    : undefined
                                }
                                loading="eager"
                                decoding="sync"
                                aria-hidden
                              />
                            </button>
                          );
                        })
                      ) : (
                        <strong>—</strong>
                      )}
                    </div>
                    {isPublishView && displayChannels.length > 1 && (
                      <button
                        type="button"
                        className={styles.channelNavArrow}
                        onClick={() => movePreviewChannel(1)}
                        disabled={previewNavigationChannels.length < 2}
                        aria-label={i18nT("afficher_le_canal_suivant_4802e0ec")}
                        title={i18nT("canal_suivant_d20db274")}
                      >
                        <NavigationChevronIcon direction="right" />
                      </button>
                    )}
                  </div>
                </div>}
                {showFooterDate ? <div
                  className={`${styles.metaItem} ${styles.dateItem}`}
                  title={i18nT(
                    selected.key === "stats"
                      ? "next_automatic_report"
                      : "scheduled_date"
                  )}
                >
                  {displayedPublicationScheduleItem ? (
                    <button
                      type="button"
                      className={`${styles.metaIcon} ${styles.dateEditButton}`}
                      onClick={() => handleScheduleRowReschedule(displayedPublicationScheduleItem)}
                      disabled={selectedPublicationRegenerating || scheduleMutationState === "saving"}
                      aria-label={i18nT("modifier_la_programmation_2bdd7cdc")}
                      title={i18nT("modifier_la_programmation_2bdd7cdc")}
                    >
                      <CalendarMetaIcon />
                    </button>
                  ) : (
                    <span className={styles.metaIcon} aria-hidden>
                      <CalendarMetaIcon />
                    </span>
                  )}
                  <span className={styles.scheduledDateLabel}>
                    {isPublishView ? <small>{i18nT("scheduled_date")}</small> : null}
                    <strong>{footerDateLabel}</strong>
                  </span>
                  {displayedPublicationScheduleItem ? (
                    <button
                      type="button"
                      className={`${styles.dateEditButton} ${styles.scheduleDateEditButton}`}
                      data-schedule-action="edit-date"
                      onClick={() => handleScheduleRowReschedule(displayedPublicationScheduleItem)}
                      disabled={selectedPublicationRegenerating || scheduleMutationState === "saving"}
                      aria-label={i18nT("modifier_la_programmation_2bdd7cdc")}
                      title={i18nT("modifier_la_programmation_2bdd7cdc")}
                    >
                      <PencilActionIcon />
                    </button>
                  ) : null}
                </div> : null}
                {selected.key === "stats" ? (
                  <div className={styles.statsFooterNote}>
                    <small>{i18nT("validation_non_requise_72a87029")}</small>
                  </div>
                ) : (
                  <>
                    {!scheduledEditSession && (isCampaignView || isPublishView) && (
                      <button
                        type="button"
                        className={styles.saveCampaignDraftButton}
                        aria-label={
                          actionMutationState === "saving" ||
                          campaignDraftSaveState === "saving"
                            ? i18nT("saving_in_progress")
                            : isPublishView
                            ? i18nT("draft_save_publication_aria")
                            : i18nT("draft_save_campaign_aria")
                        }
                        title={
                          actionMutationState === "saving" ||
                          campaignDraftSaveState === "saving"
                            ? i18nT("saving_in_progress")
                            : isPublishView
                            ? i18nT("enregistrer_f7c8bcd8")
                            : i18nT("save_campaign")
                        }
                        data-tooltip={
                          actionMutationState === "saving" ||
                          campaignDraftSaveState === "saving"
                            ? i18nT("saving_in_progress")
                            : isPublishView
                            ? i18nT("enregistrer_f7c8bcd8")
                            : i18nT("save_campaign")
                        }
                        aria-busy={
                          actionMutationState === "saving" ||
                          campaignDraftSaveState === "saving"
                        }
                        disabled={
                          !hasPreparedAction ||
                          !canReviewSelectedAction ||
                          actionMutationState === "saving" ||
                          campaignDraftSaveState === "saving"
                        }
                        onClick={() => {
                          setCampaignDraftConfirmOpen(true);
                        }}
                      >
                        <span aria-hidden>
                          {actionMutationState === "saving" ||
                          campaignDraftSaveState === "saving" ? (
                            "…"
                          ) : (
                            <SaveActionIcon />
                          )}
                        </span>
                        {actionMutationState === "saving" ||
                        campaignDraftSaveState === "saving"
                          ? i18nT("enregistrement_e7d5f232")
                          : i18nT("enregistrer_f7c8bcd8")}
                      </button>
                    )}
                    {(isCampaignView || isPublishView) && (
                      <button
                        type="button"
                        className={styles.modifyCampaignButton}
                        aria-label={
                          isPublishView
                            ? i18nT("modifier_la_publication_295870a4")
                            : i18nT("modifier_la_campagne_cb246f76")
                        }
                        title={
                          isPublishView
                            ? i18nT("modifier_f260e757")
                            : i18nT("modifier_la_campagne_cb246f76")
                        }
                        data-tooltip={
                          isPublishView
                            ? i18nT("modifier_f260e757")
                            : i18nT("modifier_la_campagne_cb246f76")
                        }
                        disabled={
                          !hasPreparedAction ||
                          !(isPublishView ? canEditSelectedPublication : canReviewSelectedAction) ||
                          actionMutationState === "saving"
                        }
                        onClick={() => {
                          if (isCampaignView) {
                            setCampaignEditOpen(true);
                            return;
                          }
                          setPublishEditChoiceOpen(true);
                        }}
                      >
                        <span aria-hidden>
                          <PencilActionIcon />
                        </span>
                        {i18nT("modifier_f260e757")}{" "}
                      </button>
                    )}

                    {isPublishView ? (
                      <div
                        className={styles.publishFooterStatus}
                        data-validation-state={activePublicationReviewState}
                        aria-label={`${i18nT("statut_659499f3")} : ${publishValidationLabel}`}
                        role="status"
                      >
                        <span className={styles.publishFooterStatusIcon} aria-hidden>
                          <ShieldLineIcon />
                        </span>
                        <span className={styles.publishFooterStatusText}>
                          <small>{i18nT("statut_659499f3")}</small>
                          <strong>{publishValidationLabel}</strong>
                        </span>
                        {!scheduledEditSession && canReopenPublicationValidation(selectedPreparedAction, publicationVisibilityNow) ? (
                          <button type="button" className={styles.publicationRestoreButton}
                            disabled={publicationRestoreState === "saving" || actionMutationState === "saving" || validationScheduleState === "saving" || tiktokSessionCheckState === "checking" || Boolean(publishRegeneration)}
                            onClick={() => void restorePublicationReview()}
                            aria-label={i18nT(selectedPublicationValidationState === "refused" ? "publication_refusal_restore" : "publication_validation_restore")}
                            title={i18nT(selectedPublicationValidationState === "refused" ? "publication_refusal_restore" : "publication_validation_restore")}
                            aria-busy={publicationRestoreState === "saving"}>
                            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5 4 10l5 5M5 10h9a6 6 0 0 1 0 12" /></svg>
                          </button>
                        ) : null}

                      </div>
                    ) : null}
                    <div className={styles.previewActions}>
                      {isPublishView && selectedPublicationUsesTiktok && isAgentActionAwaitingValidation(selectedPreparedAction) && !scheduledEditSession ? (
                        <div style={{ gridColumn: "1 / -1", display: "flex", justifyContent: "center", minWidth: 0 }}>
                          <TiktokReviewCheckbox
                            checked={tiktokReviewCurrent}
                            disabled={!hasPreparedAction || selectedPublicationRegenerating || actionMutationState === "saving"
                              || validationScheduleState === "saving" || tiktokSessionCheckState === "checking"}
                            onReview={reviewAgentTiktokSettings}
                          />
                        </div>
                      ) : null}
                      {actionMutationState === "saving" ||
                      validationScheduleState === "saving" ||
                      tiktokSessionCheckState === "checking" ? (
                        <button
                          type="button"
                          className={`${styles.actionProcessingButton} ${
                            actionMutationIntent === "refused"
                              ? styles.actionProcessingButtonRefused
                              : styles.actionProcessingButtonValidated
                          }`}
                          disabled
                          aria-live="polite"
                          aria-busy="true"
                        >
                          <span
                            className={styles.actionProcessingSpinner}
                            aria-hidden
                          />
                          {scheduledEditSession
                            ? i18nT("enregistrement_e7d5f232")
                            : tiktokSessionCheckState === "checking"
                            ? i18nT("tiktok_session_checking")
                            : actionMutationIntent === "refused"
                            ? i18nT("refus_en_cours_6be9a897")
                            : i18nT("validation_en_cours_25be85c2")}
                        </button>
                      ) : (
                        <>
                          {canRestoreEditorialPreparation ? (
                            <button type="button" className={`${styles.validateButton} ${styles.publicationPreparationRestoreButton}`}
                              disabled={!canEditSelectedPublication || publicationRestoreState === "saving" || Boolean(publishRegeneration)
                                || publishMediaUploadState === "saving" || publishSaveState === "saving" || savingDailymotionAudience || savingSnapchatMode}
                              aria-busy={publicationRestoreState === "saving"} onClick={() => void restorePublicationReview()}>
                              {publicationRestoreState === "saving" ? (
                                <><span className={styles.actionProcessingSpinner} aria-hidden />{i18nT("saving_in_progress")}</>
                              ) : i18nT("publication_preparation_restore")}
                            </button>
                          ) : <button
                            type="button"
                            className={styles.validateButton}
                            disabled={
                              savingDailymotionAudience || savingSnapchatMode || !hasPreparedAction || (!canReviewSelectedAction && !canConfirmAdditionalChannels) || (isPublishView && (!selectedPublishChannels.length || pendingPublicationChannels.length > 0 || (!scheduledEditSession && activePublicationReviewState !== "pending")))
                            }
                            onClick={() => {
                              const dailyIssue = agentPublishScheduleItems.find(item => item.channel === "dailymotion")?.blockers?.[0];
                              if (isPublishView && dailyIssue && (scheduledEditSession || canConfirmAdditionalChannels || isRobotPlannedPublication(selectedPreparedAction) || selectedPublishChannels.length === 1)) {
                                if (previewNavigationChannels.includes("dailymotion")) selectPreviewChannel("dailymotion");
                                showNotice("Dailymotion · " + dailyIssue);
                                return;
                              }
                              if (canConfirmAdditionalChannels) {
                                void savePublicationChannelSelection(selectedPublishChannels, null, true);
                                return;
                              }
                              if (scheduledEditSession) {
                                void saveScheduledEditAtExistingDate();
                                return;
                              }
                              if (
                                isRobotPlannedPublication(
                                  selectedPreparedAction
                                )
                              ) {
                                void confirmRobotPlannedPublication();
                                return;
                              }
                              if (
                                canSchedulePreparedAction(selectedPreparedAction)
                              ) {
                                setValidationChoiceOpen(true);
                              } else if (isPublishView) {
                                void requestImmediateAgentPublication();
                              } else {
                                void updateActionStatus("validated");
                              }
                            }}
                          >
                            <span aria-hidden>
                              <ValidateActionIcon />
                            </span>
                            {scheduledEditSession
                              ? i18nT("enregistrer_f7c8bcd8")
                              : i18nT("valider_be4220f7")}{" "}
                          </button>}
                          {!scheduledEditSession && (
                            <button
                              type="button"
                              className={styles.refuseButton}
                              disabled={
                                !hasPreparedAction || !canReviewSelectedAction || (isPublishView && activePublicationReviewState !== "pending")
                              }
                              onClick={() => updateActionStatus("refused")}
                            >
                              <span aria-hidden>
                                <RefuseActionIcon />
                              </span>
                              {i18nT("refuser_62897154")}{" "}
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </>
                )}
              </div>)}
              {isPublishView && (
                <nav
                  className={`${styles.publicationNavigation} ${styles.publicationNavigationBottom}`}
                  aria-label={i18nT("publication_navigation")}
                  onTouchStart={startPublicationSwipe}
                  onTouchEnd={finishPublicationSwipe}
                  onTouchCancel={() => {
                    publicationSwipeStartRef.current = null;
                  }}
                >
                  <button type="button" onClick={() => movePublication(-1)} disabled={!canNavigatePublications} aria-label={i18nT("previous_publication")}><NavigationChevronIcon direction="left" /></button>
                  <strong>{i18nT("publication_counter", { current: Math.max(0, selectedPublicationIndex) + (publicationViewerActions.length ? 1 : 0), total: publicationViewerActions.length })}</strong>
                  <button type="button" onClick={() => movePublication(1)} disabled={!canNavigatePublications} aria-label={i18nT("next_publication")}><NavigationChevronIcon direction="right" /></button>
                </nav>
              )}
            </section>
          </div>
        </div>
      </section>

      <PublishEditChoiceModal
        open={publishEditChoiceOpen}
        activeEditor={publishEditOpen ? "text" : publishMediaPreviewOpen ? "media" : null}
        isPublishView={isPublishView}
        hasPreparedAction={Boolean(selectedPreparedAction)}
        mediaName={
          publishMediaPreview?.count ? publishMediaPreview.typeLabel : undefined
        }
        onClose={() => setPublishEditChoiceOpen(false)}
        onOpenText={openPublishTextEditor}
        onOpenMedia={openPublishMediaEditor}
      />

      {publishEditOpen && selectedPreparedAction && (
        <div data-inrcy-tool-overlay
          className={styles.modalBackdrop}
          role="presentation"
          onClick={() => {
            if (publishSaveState !== "saving") setPublishEditOpen(false);
          }}
        >
          <section data-inrcy-tool-dialog
            className={`${styles.settingsModal} ${styles.publishTextModal}`}
            role="dialog"
            aria-modal="true"
            aria-label={i18nT("modifier_la_publication_295870a4")}
            onClick={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              className={styles.modalClose}
              onClick={() => setPublishEditOpen(false)}
              aria-label={i18nT("fermer_5ab4ec64")}
              disabled={publishSaveState === "saving"}
            >
              ×
            </button>
            <p className={styles.modalEyebrow}>
              {i18nT("publication_inr_agent_62b957d7")}
            </p>
            <h2>
              {i18nT("modifier_f260e757")}{" "}
              {publishTextDraft.channel
                ? channelOptions[publishTextDraft.channel]?.name
                : i18nT("le_canal_50b13add")}
            </h2>
            {publishTextDraft.channel !== "snapchat" && <label className={styles.mailTextField}>
              <span>{i18nT("titre_eb97899a")}</span>
              <input
                value={publishTextDraft.title}
                onChange={(event) =>
                  setPublishTextDraft((current) => ({
                    ...current,
                    title: event.target.value,
                  }))
                }
                maxLength={180}
                placeholder={i18nT("titre_de_la_publication_ee8fb585")}
              />
            </label>}
            <div className={styles.mailTextField}>
              <span>{i18nT("contenu_f3cb82af")}</span>
              <RichTextToolbar
                key={publishTextDraft.channel}
                className={styles.richTextToolbar}
                label={i18nT("mise_en_forme_du_contenu_78829a8e")}
                formatDisabled={boosterDisplayKeyFromAgentChannel(publishTextDraft.channel) !== "site_web"}
                onFormat={applyPublishTextFormat}
                symbols={{ editorRef: publishBodyEditorRef, disabled: publishSaveState === "saving" || publishMediaOnly || publishTextDraft.channel === "snapchat" && activeSnapchatMode === "story" }}
                onRememberSelection={() => saveRichEditorSelection(publishBodyEditorRef.current, publishEmojiSelectionRef)}
                fonts={boosterDisplayKeyFromAgentChannel(publishTextDraft.channel) === "site_web" ? {
                  editorRef: publishBodyEditorRef,
                  onChange: () => syncSiteText(publishBodyEditorRef.current, body => setPublishTextDraft(current => ({ ...current, body: body.slice(0, 6000) }))),
                } : undefined}
                link={<VisiblePublicationLinkButton value={publishTextDraft.body}
                  editorRef={publishBodyEditorRef} disabled={publishSaveState === "saving" || publishMediaOnly || publishTextDraft.channel === "snapchat" && activeSnapchatMode === "story"}
                  onChange={body => setPublishTextDraft(current => ({ ...current, body }))} />}
                emoji={(publishTextDraft.channel !== "snapchat" || activeSnapchatMode !== "story") && <EmojiPickerButton
                  onBeforeOpen={() => saveRichEditorSelection(publishBodyEditorRef.current, publishEmojiSelectionRef)}
                  onSelect={insertPublishEmoji}
                />}
              />
              <RichSiteContentEditor
                ariaLabel={i18nT("contenu_f3cb82af")}
                value={publishTextDraft.body}
                maxLength={6000}
                allowTypography={boosterDisplayKeyFromAgentChannel(publishTextDraft.channel) === "site_web"}
                pasteAsPlainText={boosterDisplayKeyFromAgentChannel(publishTextDraft.channel) !== "site_web"}
                onChange={(value) =>
                  setPublishTextDraft((current) => ({
                    ...current,
                    body: value.slice(0, 6000),
                  }))
                }
                minHeight={260}
                editorRef={publishBodyEditorRef}
                className={styles.richTextEditorSurface}
                style={AGENT_RICH_TEXT_EDITOR_STYLE}
              />
              {boosterDisplayKeyFromAgentChannel(publishTextDraft.channel) !== "site_web" && <small role="note" style={{ color: "#b9c9df", fontSize: 12, lineHeight: 1.45 }}>{boosterT("editor_native_format_hint")}</small>}
            </div>
            <div
              className={`${styles.mailTextField} ${styles.publishCtaEditor}`}
            >
              <span>{i18nT("cta_11441d32")}</span>
              {(() => {
                const displayKey = boosterDisplayKeyFromAgentChannel(
                  publishTextDraft.channel
                );
                const currentPost: BoosterChannelPost = {
                  title: publishTextDraft.title,
                  content: publishTextDraft.body,
                  cta: publishTextDraft.cta,
                  ctaMode: publishTextDraft.ctaMode,
                  ctaUrl: publishTextDraft.ctaUrl,
                  ctaPhone: publishTextDraft.ctaPhone,
                  ctaAction: publishTextDraft.ctaAction,
                  hashtags: publishTextDraft.hashtags
                    .split(/[\s,;]+/)
                    .filter(Boolean),
                };
                const ctaChoice = getPreferredCtaChoiceFromPost(
                  displayKey,
                  currentPost
                );
                const activeWebsiteUrl = getWebsiteUrlForChannel(
                  displayKey,
                  publishCtaDefaults
                );
                const activeWebsiteSourceLabel =
                  getLocalizedWebsiteSourceLabelForChannel(
                    displayKey,
                    publishCtaDefaults,
                    boosterRuntimeT
                  );
                const websiteChoices = [
                  publishCtaDefaults?.siteWebUrl
                    ? {
                        label: i18nT("site_web_7e78af33"),
                        url: publishCtaDefaults.siteWebUrl,
                      }
                    : null,
                ].filter(Boolean) as Array<{ label: string; url: string }>;
                const ctaMode = getCtaModeForPreferredChoice(ctaChoice);
                return (
                  <>
                    <div className={styles.publishCtaGrid} data-mode={ctaMode}>
                      <label>
                        <span>{i18nT("bouton_fd5aea71")}</span>
                        <select
                          value={ctaChoice}
                          onChange={(event) =>
                            applyPublishPreferredCta(
                              event.target.value as BoosterPreferredCta
                            )
                          }
                        >
                          {getPreferredCtaOptionsForChannel(displayKey).map(
                            (option) => (
                              <option key={option.value} value={option.value}>
                                {getLocalizedPreferredCtaLabel(
                                  option.value,
                                  boosterRuntimeT
                                )}
                              </option>
                            )
                          )}
                        </select>
                      </label>

                      {(ctaMode === "website" ||
                        (ctaMode === "custom" && ctaChoice !== "whatsapp")) && (
                        <label>
                          <span>{i18nT("url_de_destination_f11980ae")}</span>
                          <input
                            value={publishTextDraft.ctaUrl}
                            onChange={(event) =>
                              updatePublishCtaDraft({
                                ctaUrl: event.target.value,
                              })
                            }
                            maxLength={320}
                            placeholder={
                              activeWebsiteUrl
                                ? i18nT("website_prefilled_placeholder", {
                                    source: activeWebsiteSourceLabel,
                                  })
                                : websiteChoices.length > 1
                                ? i18nT("website_choice_placeholder")
                                : i18nT("website_optional_placeholder")
                            }
                          />
                          {ctaMode === "website" &&
                            websiteChoices.length > 0 && (
                              <div className={styles.publishCtaQuickChoices}>
                                {websiteChoices.map((choice) => (
                                  <button
                                    key={choice.label}
                                    type="button"
                                    onClick={() =>
                                      updatePublishCtaDraft({
                                        ctaUrl: choice.url,
                                      })
                                    }
                                    className={
                                      publishTextDraft.ctaUrl === choice.url
                                        ? styles.publishCtaQuickChoiceActive
                                        : ""
                                    }
                                  >
                                    {choice.label}
                                  </button>
                                ))}
                              </div>
                            )}
                        </label>
                      )}

                      {ctaChoice === "whatsapp" && (
                        <label>
                          <span>{i18nT("telephone_d3b023ea")}</span>
                          <input
                            inputMode="tel"
                            value={
                              publishTextDraft.ctaPhone ||
                              getBoosterWhatsAppPhoneFromUrl(
                                publishTextDraft.ctaUrl
                              )
                            }
                            onChange={(event) =>
                              updatePublishCtaDraft({
                                ctaPhone: event.target.value,
                                ctaUrl: buildBoosterWhatsAppUrl(
                                  event.target.value
                                ),
                              })
                            }
                            maxLength={40}
                            placeholder={
                              publishCtaDefaults?.phone
                                ? i18nT("phone_prefilled_placeholder")
                                : i18nT("telephone_d3b023ea")
                            }
                          />
                        </label>
                      )}

                      {displayKey !== "snapchat" && (ctaMode === "website" || ctaMode === "custom") && (
                        <label>
                          <span>{i18nT("texte_du_bouton_5bc213b4")}</span>
                          <input
                            value={publishTextDraft.cta}
                            onChange={(event) =>
                              updatePublishCtaDraft({ cta: event.target.value })
                            }
                            maxLength={180}
                            placeholder={
                              ctaMode === "custom"
                                ? i18nT("cta_custom_placeholder")
                                : i18nT("cta_quote_placeholder")
                            }
                          />
                        </label>
                      )}

                      {ctaMode === "call" && (
                        <label>
                          <span>{i18nT("telephone_d3b023ea")}</span>
                          <input
                            value={publishTextDraft.ctaPhone}
                            onChange={(event) =>
                              updatePublishCtaDraft({
                                ctaPhone: event.target.value,
                              })
                            }
                            maxLength={40}
                            placeholder={
                              publishCtaDefaults?.phone
                                ? i18nT("phone_prefilled_placeholder")
                                : i18nT("telephone_d3b023ea")
                            }
                          />
                        </label>
                      )}
                    </div>
                    <small className={styles.publishCtaHelp}>
                      {getLocalizedCtaModeHelp(
                        displayKey,
                        ctaMode,
                        boosterRuntimeT,
                        ctaChoice
                      )}
                    </small>
                    {ctaMode === "call" && displayKey !== "gmb" && getCtaPhone(currentPost, { phone: publishCtaDefaults?.phone || "" }) && (
                      <small className={styles.publishCtaHelp}>
                        <strong>
                          {buildCtaTextForChannel(displayKey, currentPost, {
                            websiteUrl: activeWebsiteUrl,
                            phone: publishCtaDefaults?.phone || "",
                          })}
                        </strong>
                      </small>
                    )}
                    {ctaMode === "website" && activeWebsiteUrl && (
                      <small className={styles.publishCtaHelp}>
                        {i18nT("valeur_par_defaut_disponible_depuis_26881dec")}{" "}
                        {activeWebsiteSourceLabel.toLowerCase()} :{" "}
                        {activeWebsiteUrl}
                      </small>
                    )}
                    {(ctaMode === "call" || ctaChoice === "whatsapp") &&
                      publishCtaDefaults?.phone && (
                        <small className={styles.publishCtaHelp}>
                          {i18nT(
                            "valeur_par_defaut_disponible_depuis_mon_841d60a8"
                          )}{" "}
                          {publishCtaDefaults.phone}
                        </small>
                      )}
                  </>
                );
              })()}
            </div>
            {channelSupportsHashtags(publishTextDraft.channel || null) && (
              <label className={styles.mailTextField}>
                <span>{i18nT("hashtags_338da6e1")}</span>
                <input
                  value={publishTextDraft.hashtags}
                  onChange={(event) =>
                    setPublishTextDraft((current) => ({
                      ...current,
                      hashtags: event.target.value,
                    }))
                  }
                  maxLength={280}
                  placeholder={i18nT("communication_local_0f75c043")}
                />
              </label>
            )}
            {draftReview && (
              <p className={draftReview.invalid ? styles.publishTextUrlError : styles.campaignEditHint} role={draftReview.invalid ? "alert" : "status"}>
                {draftReview.count}/{draftReview.max} · {boosterT(draftReview.hint)}
              </p>
            )}
            {publishTextDraftHasForbiddenXUrl && (
              <p className={styles.publishTextUrlError} role="alert">
                {X_FORBIDDEN_URL_ERROR}
              </p>
            )}
            <p className={styles.campaignEditHint}>
              {i18nT("la_modification_s_applique_uniquement_au_ad6a3c95")}{" "}
            </p>
            <div className={styles.modalActions}>
              <button
                type="button"
                onClick={() => setPublishEditOpen(false)}
                disabled={publishSaveState === "saving"}
              >
                {i18nT("annuler_49ba3292")}{" "}
              </button>
              <button
                type="button"
                onClick={() => void savePublishText()}
                disabled={
                  publishSaveState === "saving" ||
                  publishTextDraftHasForbiddenXUrl || draftReview?.invalid
                }
              >
                {publishSaveState === "saving"
                  ? i18nT("enregistrement_9bf1058a")
                  : i18nT("enregistrer_f7c8bcd8")}
              </button>
              <button
                type="button"
                onClick={() =>
                  void savePublishText({ applyToAllChannels: true })
                }
                disabled={
                  publishSaveState === "saving" ||
                  publishTextDraftHasForbiddenXUrl || draftReview?.invalid ||
                  preparedChannels.length < 2
                }
                title={i18nT("apply_content_everywhere_help")}
              >
                {i18nT("apply_content_everywhere")}
              </button>
            </div>
          </section>
        </div>
      )}

      <CampaignDraftConfirmModal
        open={campaignDraftConfirmOpen}
        isPublishView={isPublishView}
        campaignMailPreview={campaignMailPreview}
        selectedAutomationKey={selected.key}
        previewNavigationChannels={previewNavigationChannels}
        selectedConfigChannels={selectedConfigChannels}
        publishContentKind={publishContentKind}
        saveState={campaignDraftSaveState}
        onClose={() => setCampaignDraftConfirmOpen(false)}
        onSavePublish={savePublishAsDraft}
        onSaveCampaign={saveCampaignAsDraft}
      />

      <CampaignEditChoiceModal
        open={campaignEditOpen}
        preview={campaignMailPreview}
        attachmentCount={campaignAttachments.length}
        onClose={() => setCampaignEditOpen(false)}
        onOpenText={openMailTextEditor}
        onOpenAttachments={() => {
          setCampaignEditOpen(false);
          setAttachmentPreviewOpen(true);
        }}
        onOpenRecipients={() => {
          setCampaignEditOpen(false);
          setRecipientsPreviewOpen(true);
        }}
        onOpenMailAccount={openMailAccountEditor}
      />

      <CampaignMailTextModal
        open={mailTextEditOpen}
        preview={campaignMailPreview}
        draft={campaignTextDraft}
        saveState={campaignSaveState}
        onClose={() => setMailTextEditOpen(false)}
        onSubjectChange={(subject) =>
          setCampaignTextDraft((current) => ({ ...current, subject }))
        }
        onBodyChange={(body, html) =>
          setCampaignTextDraft((current) => ({ ...current, body, html }))
        }
        onSave={saveCampaignText}
      />

      <RecipientsPreviewModal
        open={recipientsPreviewOpen}
        preview={campaignMailPreview}
        recipients={campaignRecipients}
        onClose={() => setRecipientsPreviewOpen(false)}
        onEdit={recipientsEditor.open}
      />

      <RecipientsPickerModal {...recipientsEditor.pickerProps} preview={campaignMailPreview} />

      <MailAccountEditModal
        open={mailAccountEditOpen}
        preview={campaignMailPreview}
        accounts={mailAccounts}
        loading={mailAccountsLoading}
        selectedAccountId={selectedMailAccountId}
        saveState={campaignSaveState}
        onSelect={setSelectedMailAccountId}
        onClose={() => setMailAccountEditOpen(false)}
        onSave={saveCampaignMailAccount}
      />

      <MediaOptimizerModal
        open={Boolean(mediaOptimizerRequest)}
        sourceFile={
          mediaOptimizerRequest?.source.kind === "file"
            ? mediaOptimizerRequest.source.file
            : null
        }
        sourceItem={
          mediaOptimizerRequest?.source.kind === "library"
            ? mediaOptimizerRequest.source.item
            : null
        }
        origin={
          mediaOptimizerRequest?.destination === "campaign"
            ? "email"
            : "booster"
        }
        onClose={closeMediaOptimizer}
        onOptimized={handleOptimizedAgentMedia}
      />

      <AttachmentModal
        open={attachmentPreviewOpen}
        preview={campaignMailPreview}
        attachments={campaignAttachments}
        uploadState={attachmentUploadState}
        libraryPickerOpen={campaignMediaLibraryPickerOpen}
        onClose={() => setAttachmentPreviewOpen(false)}
        onFilesSelected={(files) => void uploadCampaignAttachment(files)}
        onOpenLibrary={() => setCampaignMediaLibraryPickerOpen(true)}
        onCloseLibrary={() => setCampaignMediaLibraryPickerOpen(false)}
        onConfirmLibrary={async (items) => {
          await addCampaignAttachmentsFromMediaLibrary(items);
        }}
        maxAttachmentBytes={MEDIA_LIBRARY_EMAIL_TARGET_BYTES}
        onOpenOptimizer={(item) =>
          openMediaOptimizerForLibraryItem(item, "campaign")
        }
        onOversizedMedia={(item) =>
          openMediaOptimizerForLibraryItem(item, "campaign")
        }
        onRemove={removeCampaignAttachment}
      />

      {publishMediaPreviewOpen && isPublishView && (
        <div data-inrcy-tool-overlay
          className={styles.modalBackdrop}
          role="presentation"
          onClick={() => {
            if (publishMediaUploadState !== "saving")
              setPublishMediaPreviewOpen(false);
          }}
        >
          <section data-inrcy-tool-dialog
            className={`${styles.settingsModal} ${styles.publishMediaModal}`}
            role="dialog"
            aria-modal="true"
            aria-label={i18nT("media_de_la_publication_82477994")}
            onClick={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              className={styles.modalClose}
              onClick={() => setPublishMediaPreviewOpen(false)}
              aria-label={i18nT("fermer_5ab4ec64")}
              disabled={publishMediaUploadState === "saving"}
            >
              ×
            </button>
            <div className={styles.publishMediaModalHeader}>
              <div>
                <h2>
                  {i18nT("gerer_le_media_value_be737c89", {
                    value0: activePreviewChannelLabel,
                  })}
                </h2>
              </div>
              <div
                className={`${styles.publishMediaStatusPill} ${
                  publishMediaPreview?.statusTone === "blocked"
                    ? styles.publishMediaStatusBlocked
                    : publishMediaPreview?.statusTone === "warning"
                    ? styles.publishMediaStatusWarning
                    : publishMediaPreview?.statusTone === "ready"
                    ? styles.publishMediaStatusReady
                    : ""
                }`}
              >
                {publishMediaPreview?.statusLabel || "—"}
              </div>
            </div>

            <div className={styles.publishMediaWorkspace}>
              <div className={styles.publishMediaPreviewColumn}>
              <div className={styles.publishMediaVisual}>
                {publishMediaPreview?.url ? (
                  publishMediaPreview.kind === "video" ? (
                    <MediaLibraryVideo
                      key={publishMediaPreview.url}
                      src={publishMediaPreview.url}
                      unavailableLabel={mediaT("apercu_indisponible_d0ce704a")}
                      poster={publishMediaPreview.posterUrl || undefined}
                      controls
                      playsInline
                      preload="auto"
                    />
                  ) : (
                    <AgentMediaImage
                      src={publishMediaPreview.url}
                      accountId={activeAccountId}
                      sourceKey={`${selectedPreparedAction?.id}:${activePreviewChannel}:${publishMediaPreview.activeIndex}`}
                      recoverUrl={signal => recoverAgentMediaPreviewUrl({ accountId: activeAccountId, actionId: selectedPreparedAction?.id || "", channel: activePreviewChannel,
                        record: publishMediaPreview.items[publishMediaPreview.activeIndex]?.record || {}, signal })}
                      alt={
                        publishMediaPreview.name ||
                        i18nT("publication_media_alt")
                      }
                    />
                  )
                ) : (
                  <div className={styles.publishMediaEmpty}>
                    <span aria-hidden>🖼️</span>
                    <strong>{i18nT("aucun_media_selectionne_cbc78904")}</strong>
                  </div>
                )}
              </div>
            {publishMediaPreview && publishMediaPreview.items.length > 1 ? (
              <div
                className={styles.publishMediaCarouselControls}
                role="group"
                aria-label={i18nT("medias_value_508589dd", {
                  value0: activePreviewChannelLabel,
                })}
              >
                <button type="button"
                  onClick={() => setPublishMediaActiveIndex((publishMediaPreview.activeIndex + publishMediaPreview.items.length - 1) % publishMediaPreview.items.length)}
                  disabled={publishMediaUploadState === "saving"}
                  aria-label={i18nT("afficher_l_image_value_sur_value_516cb86d", {
                    value0: (publishMediaPreview.activeIndex + publishMediaPreview.items.length - 1) % publishMediaPreview.items.length + 1,
                    value1: publishMediaPreview.items.length,
                  })}>
                  <NavigationChevronIcon direction="left" />
                </button>
                <strong aria-live="polite">{publishMediaPreview.activeIndex + 1} / {publishMediaPreview.items.length}</strong>
                <button type="button"
                  onClick={() => setPublishMediaActiveIndex((publishMediaPreview.activeIndex + 1) % publishMediaPreview.items.length)}
                  disabled={publishMediaUploadState === "saving"}
                  aria-label={i18nT("afficher_l_image_value_sur_value_516cb86d", {
                    value0: (publishMediaPreview.activeIndex + 1) % publishMediaPreview.items.length + 1,
                    value1: publishMediaPreview.items.length,
                  })}>
                  <NavigationChevronIcon direction="right" />
                </button>
              </div>
            ) : null}
              </div>

              <aside className={styles.publishMediaControls}>
                <div className={styles.publishMediaSourceHeader}>
                  <strong className={styles.publishMediaFilename} title={publishMediaPreview?.name}>
                    {publishMediaPreview?.name || i18nT("aucun_media_c1858e25")}
                  </strong>
                  {publishMediaPreview?.kind === "image" ? (
                    <span title={i18nT(publishImageLimitReached ? "media_images_saved_max"
                      : publishImageCount === 1 ? "media_image_saved_channel" : "media_images_saved_channel",
                      { count: publishImageCount, max: publishImageMaxCount })}>
                      {i18nT("media_image_count", { count: publishImageCount, max: publishImageMaxCount })}
                    </span>
                  ) : publishMediaPreview?.kind === "video" ? (
                    <span title={i18nT("video_preparee_pour_ce_canal_4350728f")}>{i18nT("media_video")}</span>
                  ) : null}
                </div>
                <div className={styles.publishMediaSectionHeader}>
                  <svg aria-hidden viewBox="0 0 24 24"><path d="m2 7 10-5 10 5-10 5L2 7Zm0 5 10 5 10-5M2 17l10 5 10-5" /></svg>
                  <h3>{i18nT("media_this_channel")}</h3>
                  <details className={styles.publishMediaSourceNote}>
                    <summary>{i18nT("media_upload_details")}</summary>
                    <small>
                      {INR_MEDIA_IMAGE_FORMATS_LABEL} · {INR_MEDIA_VIDEO_FORMATS_LABEL}<br />
                      {i18nT("media_source_jusqu_a_300_mo_04468d50")}{" "}
                      {INR_MEDIA_IMAGE_MAX_MB_LABEL}{" "}
                      {i18nT("pour_une_image_ou_5647eac3")}{" "}
                      {INR_MEDIA_VIDEO_SOURCE_MAX_MB_LABEL}{" "}
                      {i18nT("pour_une_video_021e8484")}
                    </small>
                  </details>
                </div>
                <div className={styles.publishMediaImageActions}>
                  {publishMediaAdaptationPreview?.userEditable && publishMediaPreview?.url ? (
                    publishMediaPreview.kind === "image" ? (
                      <>
                        <button type="button" className={styles.publishMediaModifyButton}
                          onClick={() => void openPublishImageInStudio("modify")}
                          disabled={publishMediaUploadState === "saving" || manualPlanningOnly && !manualStudioCredits.modifyAllowed}
                          title={manualPlanningOnly && !manualStudioCredits.modifyAllowed ? manualStudioCreditHelp : undefined}>
                          <span aria-hidden>✦</span>{i18nT("modifier_f260e757")}
                        </button>
                        <button type="button" className={styles.publishMediaRetouchButton}
                          onClick={() => void openPublishImageInStudio("retouch")}
                          title={publishMediaRetouchLabel}
                          disabled={publishMediaUploadState === "saving"}>
                          <svg aria-hidden viewBox="0 0 24 24"><path d="m3 18 12-12 3 3L6 21Zm9-9 3 3M5 3v6M2 6h6M19 14v6m-3-3h6M20 2v3m-1.5-1.5h3" /></svg>
                          {i18nT("media_edit_short")}
                        </button>
                      </>
                    ) : (
                      <button type="button" className={`${styles.publishMediaRetouchButton} ${styles.publishMediaVideoRetouchButton}`}
                        onClick={openPublishMediaRetouchPreview} disabled={publishMediaUploadState === "saving"}>
                        <span aria-hidden>{publishMediaRetouchIcon}</span>{publishMediaRetouchLabel}
                      </button>
                    )
                  ) : null}
                  <button type="button" className={styles.publishMediaRegenerateButton}
                    onClick={() => { if (scheduledEditSession) void openScheduledMediaGeneration(); else { setPublishMediaPreviewOpen(false); requestPublishChannelRegeneration("media"); } }}
                    disabled={!canGeneratePublishMedia || publishMediaUploadState === "saving" || Boolean(publishRegeneration) || activeThreadsGhost}
                    title={scheduledEditSession && !manualStudioCredits.generateAllowed ? manualStudioCreditHelp : undefined}
                    aria-label={publishMediaGenerationLabel}>
                    <span aria-hidden>{publishHasUsableMedia ? "↻" : "✦"}</span>{publishHasUsableMedia ? mediaT("ai_generator_regenerate") : mediaT("ai_generator_generate_media")}
                  </button>
                </div>
                {scheduledEditSession && (!manualStudioCredits.generateAllowed || publishMediaPreview?.kind === "image" && !manualStudioCredits.modifyAllowed)
                  ? <p role="status">{manualStudioCreditHelp}</p> : null}

                {!scheduledEditSession && mediaRecovery &&
                  mediaRecovery.expiresAt > publicationVisibilityNow && selectedPreparedAction?.id === mediaRecovery.actionId &&
                  (["prepared", "pending_validation", "pending", "draft"].includes(selectedPreparedAction.status) ||
                    (selectedPreparedAction.status === "failed" && selectedPreparedAction.validationRequired && selectedPreparedAction.executionPolicy === "manual_validation"
                      && !selectedPreparedAction.validatedAt && !selectedPreparedAction.refusedAt && !selectedPreparedAction.completedAt
                      && selectedEditorialPlan && selectedEditorialPlan.state !== "ready" && Date.parse(selectedPreparedAction.scheduledFor || "") > publicationVisibilityNow)) &&
                  ["manual_validation", "draft_only"].includes(selectedPreparedAction.executionPolicy) && (
                    <button type="button" className={styles.publishMediaRegenerateButton}
                      disabled={!canRegenerateSelectedPublication || Boolean(publishRegeneration) || actionMutationState === "saving"}
                      onClick={() => {
                        setPublishMediaPreviewOpen(false);
                        openAgentConfirmDialog({
                          title: i18nT("media_recovery_title"),
                          message: i18nT("media_recovery_message", { target: mediaRecovery.scope === "publication"
                            ? i18nT("regenerate_all_channels") : agentChannelLabel(mediaRecovery.channel, runtimeT) }),
                          confirmLabel: i18nT("media_recovery_confirm"),
                          tone: "warning",
                          onConfirm: () => performPublishChannelRegeneration("media", mediaRecovery.channel, mediaRecovery.scope, mediaRecovery.token),
                        });
                      }}>
                      {i18nT("media_recovery_title")}
                    </button>
                  )}
            <div className={styles.publishMediaSourcePanel}>
              <input
                id="agent-publish-media-image"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                multiple={publishMediaPreview?.kind !== "video"}
                onChange={(event) => {
                  const remaining = publishMediaPreview?.kind === "video" ? 1 : Math.max(
                    0,
                    publishImageMaxCount - publishImageCount,
                  );
                  const files = Array.from(event.currentTarget.files || []).slice(
                    0,
                    remaining,
                  );
                  void (async () => {
                    for (const file of files) {
                      await uploadPublishMedia(file, publishMediaPreview?.kind === "video" ? "replace" : "append");
                    }
                  })();
                  event.currentTarget.value = "";
                }}
                disabled={
                  publishMediaUploadState === "saving" ||
                  channelRequiresVideo(activePreviewChannel) ||
                  publishImageLimitReached
                }
              />
              <input
                id="agent-publish-media-video"
                type="file"
                accept={AGENT_VIDEO_OPTIMIZER_ACCEPT}
                onChange={(event) => {
                  void uploadPublishMedia(event.currentTarget.files?.[0]);
                  event.currentTarget.value = "";
                }}
                disabled={publishMediaUploadState === "saving"}
              />
              <input
                id="agent-publish-media-camera"
                type="file"
                accept="image/*"
                capture="environment"
                onChange={(event) => {
                  void uploadPublishMedia(event.currentTarget.files?.[0]);
                  event.currentTarget.value = "";
                }}
                disabled={
                  !isMobileHeader ||
                  publishMediaUploadState === "saving" ||
                  channelRequiresVideo(activePreviewChannel) ||
                  publishImageLimitReached
                }
              />
              <div className={styles.publishMediaActionButtons}>
                <LocalMediaUploadChoice
                  disabled={publishMediaUploadState === "saving"}
                  triggerIcon={<span aria-hidden>＋</span>}
                  triggerLabel={i18nT(publishMediaPreview?.kind === "video" ? "replace_source_media" : "ajouter_87c57ed1")}
                  image={{
                    onSelect: () =>
                      document.getElementById("agent-publish-media-image")?.click(),
                    disabled:
                      publishImageLimitReached || channelRequiresVideo(activePreviewChannel),
                    disabledReason:
                      activePreviewChannel === "dailymotion" ? boosterT("dailymotion_video_required") : activePreviewChannel === "youtube"
                        ? i18nT("youtube_requires_video")
                        : publishImageLimitReached
                          ? i18nT("maximum_de_value_images_atteint_af483c3f", {
                              value0: publishImageMaxCount,
                            })
                          : undefined,
                    detail: INR_MEDIA_IMAGE_FORMATS_LABEL,
                    maxSelection: publishMediaPreview?.kind === "video" ? 1 : Math.max(
                      0,
                      publishImageMaxCount - publishImageCount,
                    ),
                  }}
                  video={{
                    onSelect: () =>
                      document.getElementById("agent-publish-media-video")?.click(),
                    detail: INR_MEDIA_VIDEO_FORMATS_LABEL,
                  }}
                  testId="agent-local-media-choice"
                />
                <button
                  type="button"
                  onClick={() => setPublishMediaLibraryPickerOpen(true)}
                  disabled={publishMediaUploadState === "saving"}
                >
                  <span aria-hidden><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><rect x="3" y="4" width="18" height="16" rx="3" /><path d="m3 16 5-5 4 4 3-3 6 6" /><circle cx="16" cy="9" r="1.5" /></svg></span>
                  <strong>{i18nT(publishMediaPreview?.kind === "video" ? "replace_from_library" : "mediatheque_e4fa8e31")}</strong>
                </button>
                {isMobileHeader && !channelRequiresVideo(activePreviewChannel) ? (
                <label
                  htmlFor="agent-publish-media-camera"
                  aria-disabled={
                    !isMobileHeader ||
                    publishMediaUploadState === "saving" ||
                    publishImageLimitReached
                  }
                  title={
                    publishImageLimitReached
                      ? i18nT("maximum_de_value_images_atteint_af483c3f", {
                          value0: publishImageMaxCount,
                        })
                      : isMobileHeader
                      ? i18nT("take_photo_in_inrcy")
                      : i18nT("disponible_sur_mobile_386aeb66")
                  }
                  onClick={(event) => {
                    if (!isMobileHeader || publishImageLimitReached) {
                      event.preventDefault();
                    }
                  }}
                >
                  <span aria-hidden>📷</span>
                  <strong>{i18nT("prendre_une_photo_49b3ea58")}</strong>
                </label>
                ) : null}
              </div>
              <button
                type="button"
                className={styles.publishMediaDelete}
                onClick={removePublishMedia}
                disabled={!canEditSelectedPublication || publishMediaUploadState === "saving" || !publishMediaPreview?.url}
              >
                <svg aria-hidden viewBox="0 0 24 24"><path d="M3 6h18M9 6V3h6v3m-10 0 1 15h12l1-15M10 10v7m4-7v7" /></svg>
                {i18nT("media_remove_here")}
              </button>
            </div>

            <MediaLibraryPickerModal
              open={publishMediaLibraryPickerOpen}
              title={i18nT(publishMediaPreview?.kind === "video" ? "replace_from_library" : "ajouter_depuis_la_mediatheque_d0f700b2")}
              subtitle={i18nT("add_media")}
              accept={channelRequiresVideo(activePreviewChannel) ? "video" : "all"}
              multiple={false}
              maxSelection={1}
              maxImageBytes={AGENT_MEDIA_MAX_IMAGE_BYTES}
              maxVideoBytes={AGENT_MEDIA_MAX_VIDEO_BYTES}
              confirmLabel={i18nT("utiliser_ce_media_5cc61021")}
              selectedHint={
                activePreviewChannel === "dailymotion" ? boosterT("dailymotion_format_hint") :
                publishImageLimitReached
                  ? i18nT("media_picker_image_limit", {
                      max: publishImageMaxCount,
                    })
                  : i18nT("media_picker_hint")
              }
              onOpenOptimizer={(item) =>
                openMediaOptimizerForLibraryItem(item, "publish")
              }
              onOversizedMedia={(item) =>
                openMediaOptimizerForLibraryItem(item, "publish")
              }
              onClose={() => setPublishMediaLibraryPickerOpen(false)}
              onConfirm={(items) => selectPublishMediaFromPicker(items)}
            />

            <div className={styles.modalActions}>
              <div className={styles.publishMediaSectionHeader}>
                <svg aria-hidden viewBox="0 0 24 24"><circle cx="6" cy="12" r="3" /><circle cx="18" cy="5" r="3" /><circle cx="18" cy="19" r="3" /><path d="m8.6 10.5 6.8-4m-6.8 7 6.8 4" /></svg>
                <h3>{i18nT("media_all_channels")}</h3>
                <small className={styles.publishMediaApplyHelp} title={publishMediaApplyDisabledReason || i18nT("media_apply_publication_scope")}>
                  {i18nT("media_publication_scope_short")}
                </small>
              </div>
              <button
                type="button"
                className={styles.publishMediaApply}
                onClick={() => void applyCurrentPublishMediaEverywhere()}
                disabled={Boolean(publishMediaApplyDisabledReason)}
                title={i18nT(publishMediaPreview?.kind === "image" ? "apply_media_everywhere_help" : "replace_video_everywhere_help")}
              >
                <svg aria-hidden viewBox="0 0 24 24"><rect x="3" y="7" width="13" height="14" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-3"/></svg>
                {i18nT(publishMediaPreview?.kind === "image" ? "apply_media_everywhere" : "replace_video_everywhere")}
              </button>
              {publishMediaPreview?.kind === "image" ? (
                <button
                  type="button"
                  onClick={() => void applyCurrentPublishMediaEverywhere("replace")}
                  disabled={Boolean(publishMediaApplyDisabledReason)}
                  title={i18nT("replace_media_everywhere_help")}
                >
                  <svg aria-hidden viewBox="0 0 24 24"><path d="m16 2 4 4-4 4m4-4H8a4 4 0 0 0-4 4m4 12-4-4 4-4m-4 4h12a4 4 0 0 0 4-4"/></svg>
                  {i18nT("replace_media_everywhere", { position: publishMediaPreview.activeIndex + 1 })}
                </button>
              ) : null}
              <button
                type="button"
                className={styles.publishMediaDelete}
                data-testid="agent-media-remove-all"
                onClick={() => void removePublishMediaEverywhere()}
                disabled={Boolean(publishMediaApplyDisabledReason)}
                title={i18nT("media_remove_all_confirm")}
              >
                <svg aria-hidden viewBox="0 0 24 24"><path d="M3 6h18M9 6V3h6v3m-10 0 1 15h12l1-15M10 10v7m4-7v7" /></svg>
                {i18nT("media_remove_everywhere")}
              </button>
            </div>
            <div className={styles.publishMediaFeedbackSlot}>
            {visiblePublishMediaApplyFeedback && (!publishMediaApplyDisabledReason || visiblePublishMediaApplyFeedback.removed || visiblePublishMediaApplyFeedback.tone === "error") ? (
              <div
                className={styles.publishMediaApplyFeedback}
                data-tone={visiblePublishMediaApplyFeedback.tone}
                role={visiblePublishMediaApplyFeedback.tone === "error" ? "alert" : "status"}
                aria-live="polite"
              >
                <strong>
                  {visiblePublishMediaApplyFeedback.tone === "success" ? (
                    <svg aria-hidden viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="m7.5 12 3 3 6-6"/></svg>
                  ) : null}
                  {visiblePublishMediaApplyFeedback.message}
                </strong>
                {visiblePublishMediaApplyFeedback.skipped ? <small>{visiblePublishMediaApplyFeedback.skipped}</small> : null}
              </div>
            ) : publishMediaApplyDisabledReason ? (
              <small className={styles.publishMediaApplyHelp}>{publishMediaApplyDisabledReason}</small>
            ) : preparedChannels.length > 1 ? (
              <div className={styles.publishMediaChannels}>
                <strong>{i18nT("media_channel_count", { count: preparedChannels.length })}</strong>
                {preparedChannels.map(channel => <span key={channel}>{agentChannelLabel(channel, runtimeT)}</span>)}
              </div>
            ) : null}
            </div>
              </aside>
            </div>
          </section>
        </div>
      )}

      <AgentScheduleModal
        timezone={agentSettings.timezone}
        open={scheduleOpen}
        suspended={Boolean(scheduleOnlyEdit || automationScheduleEdit)}
        items={upcomingScheduleItems}
        mutationState={scheduleMutationState}
        showCampaigns={workspace === "campaigns"}
        showStats={!manualPlanningOnly}
        onClose={() => setScheduleOpen(false)}
        onOpenContent={handleScheduleRowOpenContent}
        openedItemId={scheduledEditSession?.scheduledAction.id ?? null}
        onReschedule={handleScheduleRowReschedule}
        onDelete={(item) => void handleScheduleRowDelete(item)}
      />

      <ValidationChoiceModal
        open={
          validationChoiceOpen &&
          !scheduledEditSession &&
          !isRobotPlannedPublication(selectedPreparedAction)
        }
        selectedPreparedAction={selectedPreparedAction}
        scheduledEditSession={scheduledEditSession}
        mutationState={actionMutationState}
        onClose={() => setValidationChoiceOpen(false)}
        onRunNow={requestImmediateAgentPublication}
        onSchedule={openValidationScheduleModal}
      />

      <TiktokPublicationSettingsModal
        open={tiktokSettingsOpen}
        styles={dashboardStyles}
        isMobile={isMobileHeader}
        showPreview={false}
        mediaType={tiktokPublishMediaType}
        videoDurationSeconds={tiktokPublishVideoDurationSeconds}
        previewTitle={tiktokPublishPreview?.title}
        previewContent={tiktokPublishPreview?.body}
        previewHashtags={tiktokPublishPreview?.hashtags}
        previewMediaUrl={tiktokPublishMediaPreview?.url || null}
        previewMediaName={tiktokPublishMediaPreview?.name}
        previewMediaCount={tiktokPublishMediaPreview?.count || 0}
        allowSessionReuse
        validateLabel={
          pendingTiktokValidation?.kind === "review"
            ? i18nT("tiktok_session_save")
            : undefined
        }
        onCancel={closeAgentTiktokSettingsModal}
        onValidate={(settings, meta) =>
          void validateAgentTiktokSettings(settings, meta)
        }
      />

      {validationScheduleOpen &&
        !scheduledEditSession &&
        !selectedEditorialPlan &&
        selectedPreparedAction?.automationKey === "publish" && (
          <PublishScheduleModal
            timezone={agentSettings.timezone}
            open={validationScheduleOpen}
            styles={dashboardStyles}
            items={agentPublishScheduleItems}
            localizedValidationMessage={PublicationScheduleValidationError.localizedMessage}
            isMobile={isMobileHeader}
            saving={validationScheduleState === "saving"}
            error=""
            successMessage={i18nT("programmation_reussie_1307249b")}
            savingLabel={i18nT("envoi_en_cours_2de80069")}
            enableImmediateUnselectedWarning
            onClose={() => {
              if (validationScheduleState === "saving") return;
              setValidationScheduleOpen(false);
            }}
            onConfirm={(selections, immediateChannels) =>
              scheduleValidatedPublication(selections, immediateChannels)
            }
            onSuccess={() => {
              const immediatePublishRequest =
                pendingImmediateAgentPublishAfterSchedule;
              setValidationScheduleOpen(false);
              setValidationChoiceOpen(false);
              setPendingImmediateAgentPublishAfterSchedule(null);
              if (immediatePublishRequest?.channels.length) {
                void executeImmediateAgentPublicationAfterSchedule(
                  immediatePublishRequest
                );
              }
            }}
          />
        )}

      {validationScheduleOpen &&
        !scheduledEditSession &&
        selectedPreparedAction &&
        selectedPreparedAction.automationKey !== "publish" && (
          <CampaignScheduleModal
          timezone={agentSettings.timezone}
            open={validationScheduleOpen}
            description={i18nT("campaign_schedule_description", {
              automation: agentAutomationTitle(
                selectedPreparedAction.automationKey === "loyalty"
                  ? "loyalty"
                  : "grow",
                runtimeT
              ),
            })}
            recipientCount={preparedRecipientsCount}
            subject={campaignDisplayPreview?.subject || i18nT("no_subject")}
            saving={validationScheduleState === "saving"}
            error={null}
            successMessage={i18nT("programmation_reussie_1307249b")}
            savingLabel={i18nT("programmation_en_cours_13ae187c")}
            initialScheduledAt={selectedPreparedAction.scheduledFor}
            onClose={() => {
              if (validationScheduleState === "saving") return;
              setValidationScheduleOpen(false);
            }}
            onConfirm={(scheduledAt) => scheduleValidatedCampaign(scheduledAt)}
            onSuccess={() => {
              setValidationScheduleOpen(false);
              setValidationChoiceOpen(false);
            }}
          />
        )}

      {automationScheduleEdit && (
        <div className={styles.scheduleEditLayer}>
        <CampaignScheduleModal
          timezone={agentSettings.timezone}
          open={Boolean(automationScheduleEdit)}
          title={i18nT("modifier_la_programmation_2bdd7cdc")}
          kicker={i18nT("programmation_6255df3b")}
          description={i18nT("automation_schedule_edit_description")}
          recipientCount={0}
          subject={automationScheduleEdit.label}
          showSummary={
            !["publish", "stats"].includes(automationScheduleEdit.key)
          }
          saving={scheduleMutationState === "saving"}
          error={automationScheduleEditError}
          confirmLabel={i18nT("enregistrer_f7c8bcd8")}
          savingLabel={i18nT("enregistrement_e7d5f232")}
          successMessage={i18nT("programmation_mise_a_jour_ea5f575f")}
          initialScheduledAt={automationScheduleEdit.scheduledAtIso}
          onClose={() => {
            if (scheduleMutationState === "saving") return;
            setAutomationScheduleEdit(null);
            setAutomationScheduleEditError(null);
          }}
          onConfirm={async (scheduledAt) => {
            setScheduleMutationState("saving");
            try {
              return await saveAutomationScheduleEdit(scheduledAt);
            } finally {
              setScheduleMutationState("idle");
            }
          }}
          onSuccess={() => {
            setAutomationScheduleEdit(null);
            setAutomationScheduleEditError(null);
          }}
        />
        </div>
      )}

      {scheduleOnlyEdit && (
        <div className={styles.scheduleEditLayer}>
        <CampaignScheduleModal
          timezone={agentSettings.timezone}
          open={Boolean(scheduleOnlyEdit)}
          title={i18nT("modifier_la_programmation_2bdd7cdc")}
          kicker={i18nT("programmation_6255df3b")}
          description={i18nT("scheduled_action_edit_description")}
          recipientCount={0}
          subject={scheduleOnlyEdit.label}
          showSummary={false}
          saving={scheduleMutationState === "saving"}
          error={scheduleOnlyEditError}
          confirmLabel={i18nT("enregistrer_f7c8bcd8")}
          savingLabel={i18nT("enregistrement_e7d5f232")}
          successMessage={i18nT("programmation_mise_a_jour_ea5f575f")}
          initialScheduledAt={scheduleOnlyEdit.scheduledAtIso}
          onClose={() => {
            if (scheduleMutationState === "saving") return;
            setScheduleOnlyEdit(null);
            setScheduleOnlyEditError(null);
          }}
          onConfirm={async (scheduledAt) => {
            setScheduleMutationState("saving");
            try {
              await saveScheduleOnlyEdit(scheduledAt);
            } finally {
              setScheduleMutationState("idle");
            }
          }}
          onSuccess={() => {
            setScheduleOnlyEdit(null);
            setScheduleOnlyEditError(null);
          }}
        />
        </div>
      )}

      {helpOpen && (
        <div data-inrcy-tool-overlay
          className={styles.modalBackdrop}
          role="presentation"
          onClick={() => setHelpOpen(false)}
        >
          <section data-inrcy-tool-dialog
            className={`${styles.settingsModal} ${styles.helpModal}`}
            role="dialog"
            aria-modal="true"
            aria-label={i18nT(manualPlanningOnly ? "manual_planning_help_label" : "aide_inr_agent_ec5c0488")}
            onClick={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              className={styles.modalClose}
              onClick={() => setHelpOpen(false)}
              aria-label={i18nT("fermer_5ab4ec64")}
            >
              ×
            </button>
            <p className={styles.modalEyebrow}>{i18nT("helper_1e7eebdb")}</p>
            <h2>{i18nT(manualPlanningOnly ? "manual_planning_help_title" : "qu_est_ce_qu_inr_agent_0290f6c1")}</h2>
            <div className={styles.helpContent}>
              {manualPlanningOnly ? <>
                <p>{i18nT("manual_planning_help_intro")}</p>
                <p>{i18nT("manual_planning_help_details")}</p>
              </> : <>
              <p>{i18nT("inr_agent_est_votre_programmateur_d_d3776182")} </p>
              <ul>
                <li>
                  <strong>{i18nT("publier_34e6b19e")}</strong>{" "}
                  {i18nT(
                    "prepare_des_publications_avec_booster_publier_fed8f201"
                  )}{" "}
                </li>
                {!standardMode ? (
                  <>
                    <li>
                      <strong>{i18nT("propulser_2de43942")}</strong>{" "}
                      {i18nT(
                        "prepare_des_campagnes_propulser_par_mail_4904e994"
                      )}{" "}
                    </li>
                    <li>
                      <strong>{i18nT("fideliser_8fa9e4f1")}</strong>{" "}
                      {i18nT(
                        "prepare_des_campagnes_fideliser_par_mail_e7a28bd4"
                      )}{" "}
                    </li>
                  </>
                ) : null}
                <li>
                  <strong>{i18nT("statistiques_fdce305a")}</strong>{" "}
                  {i18nT("genere_un_bilan_inr_stats_pdf_0ed72e8c")}{" "}
                </li>
              </ul>
              <p>{i18nT("les_roues_de_reglages_permettent_de_c517f1c9")} </p>
              </>}
            </div>
          </section>
        </div>
      )}

      {settingsAutomation && settingsConfig && (
        <div data-inrcy-tool-overlay
          className={`${styles.modalBackdrop} ${settingsAutomation.key === "publish" && !publicationIdeasOpen ? styles.settingsCanvasBackdrop : ""}`}
          role="presentation"
          onClick={() => {
            if (saveState !== "saving" && !settingsPublicationIdeaVoiceBusy && publicationIdeasSaveState !== "saving") {
              setSettingsKey(null);
              setPublicationIdeasOpen(false);
            }
          }}
        >
          <section data-inrcy-tool-dialog
            className={`${styles.settingsModal} ${styles.automationSettingsModal} ${publicationIdeasOpen ? styles.publicationIdeasWorkspace : ""} ${settingsAutomation.key === "publish" && !publicationIdeasOpen ? styles.publishSettingsCanvas : ""}`}
            data-automation={settingsAutomation.key}
            role="dialog"
            aria-modal="true"
            aria-label={publicationIdeasOpen
              ? i18nT("publication_ideas_title")
              : agentAutomationSettingsTitle(settingsAutomation.key, runtimeT)}
            onClick={(event) => event.stopPropagation()}
          >
            <header
              className={styles.settingsModalHeader}
            >
              <div className={styles.settingsModalHeading}>
                <p className={styles.modalEyebrow}>
                  {i18nT("automatisation_598357a3")}
                </p>
                <h2>
                  {publicationIdeasOpen
                    ? i18nT("publication_ideas_title")
                    : agentAutomationSettingsTitle(settingsAutomation.key, runtimeT)}
                </h2>
                {loadState !== "ready" ? (
                  <p className={styles.settingsSync} role="status">
                    {loadState === "error" ? (
                      <>
                        {i18nT("agent_settings_unavailable")}
                        <button type="button" onClick={retrySettings}>{i18nT("settings_retry")}</button>
                      </>
                    ) : i18nT("synchronisation_60a2d2da")}
                  </p>
                ) : !publicationIdeasOpen && settingsConnectedChannelMessage ? (
                  <p className={styles.settingsModalChannelWarning}>
                    {settingsConnectedChannelMessage}
                  </p>
                ) : null}
              </div>

              <div className={styles.settingsModalHeaderActions}>
                <button
                  type="button"
                  className={styles.modalClose}
                  disabled={saveState === "saving" || settingsPublicationIdeaVoiceBusy || publicationIdeasSaveState === "saving"}
                  onClick={() => {
                    setSettingsKey(null);
                    setPublicationIdeasOpen(false);
                  }}
                  aria-label={i18nT("fermer_5ab4ec64")}
                  title={i18nT("fermer_5ab4ec64")}
                >
                  ×
                </button>
              </div>
            </header>

            {(loadState === "ready" || hasCachedSettings) && (
            <fieldset disabled={saveState === "saving" || loadState !== "ready"} style={{ display: "contents", border: 0, padding: 0, margin: 0, minWidth: 0 }}>
            {settingsAutomation.key === "publish" ? (
              <div
                className={`${styles.settingsModalLayout} ${styles.publishSettingsLayout}`}
                style={{ display: publicationIdeasOpen ? "none" : undefined }}
              >
              <section className={`${styles.modalGrid} ${styles.settingsScheduleGrid}`}>
                <div className={styles.settingsCardHeading}>
                  <span className={`${styles.campaignInfoIcon} ${styles.settingsBlockIcon}`} aria-hidden="true"><CalendarMetaIcon /></span>
                  <h3 className={styles.settingsSectionHeading}>{i18nT("settings_section_planning")}</h3>
                </div>
                <div className={styles.settingsPlanningControls}>
                  <AgentDailyOption
                    key={`${activeAccountId}:${actorUserId}`}
                    accountId={activeAccountId}
                    actorUserId={actorUserId}
                    count={settingsConfig.publicationsPerDay ?? 1}
                    maximum={settingsMaxPublicationsPerDay}
                    manageOnly={subscriptionEdition !== "premium"}
                    active={(subscriptionEdition === "premium" || subscriptionEdition === "standard") && !publicationIdeasOpen && settingsKey === "publish"}
                    onChange={publicationsPerDay => updateConfig("publish", { publicationsPerDay })}
                    onAccessChange={access => setDailyOptionAccess({ accountId: access.accountId, actorUserId, max: access.maxPublicationsPerDay, paidUntil: access.paidUntil })}
                  />
                  {!publicationOptionAccess.highFrequency && publicationOptionAccess.automaticPublish ? (
                    <AgentPremiumFrequencySelect
                      label={i18nT("agent_publish_days")}
                      value={settingsConfig.frequency}
                      options={settingsOptions.publish.frequency.map(frequency => {
                        const label = agentPublicationFrequencyLabel(frequency.label, runtimeT);
                        const disabled = isInrAgentHighPublicationFrequency(frequency.value);
                        return {
                          value: frequency.label,
                          label: disabled ? i18nT("agent_publish_premium_frequency", { frequency: label }) : label,
                          disabled,
                        };
                      })}
                      onChange={(frequency) => updateConfigFrequency(settingsAutomation.key, frequency)}
                    />
                  ) : (
                    <label>
                      <span>{i18nT("agent_publish_days")}</span>
                      <select
                        value={settingsConfig.frequency}
                        aria-describedby={settingsPublishDaily ? "agent-publish-daily-hint" : undefined}
                        onChange={(event) => updateConfigFrequency(settingsAutomation.key, event.target.value)}
                      >
                        {settingsOptions.publish.frequency
                          .filter((frequency) => publicationOptionAccess.highFrequency || !isInrAgentHighPublicationFrequency(frequency.value))
                          .map((frequency) => (
                            <option key={frequency.value} value={frequency.label}>{agentPublicationFrequencyLabel(frequency.label, runtimeT)}</option>
                          ))}
                      </select>
                    </label>
                  )}
                  <label>
                    <span>{i18nT("contenus_prepares_a_l_avance_aa0119d0")}</span>
                    <select
                      value={settingsConfig.planningHorizonDays}
                      onChange={(event) => updateConfig(settingsAutomation.key, {
                        planningHorizonDays: Number(event.target.value) === 30 ? 30 : Number(event.target.value) === 7 ? 7 : 15,
                      })}
                    >
                      <option value={7}>{i18nT("7_jours_a0f70b5c")}</option>
                      <option value={15}>{i18nT("15_jours_recommande_9f4bc5ad")}</option>
                      <option value={30}>{i18nT("1_mois_e5493c85")}</option>
                    </select>
                  </label>
                </div>
                {(settingsConfig.publicationsPerDay ?? 1) > 1 ? <p className={styles.settingsPlanningHint}>{i18nT("agent_publish_per_day_hint")}</p> : null}
                {settingsPublishDaily ? <p id="agent-publish-daily-hint" className={styles.settingsPlanningHint}>{i18nT("agent_admin_publish_daily_hint")}</p> : null}
                <AgentSchedulePopover
                  label={i18nT("settings_section_planning")}
                  dayLabel={i18nT(settingsMonthlyDateCount > 0 ? "date_eb9a4bc1" : "jour_240ce85d")}
                  timeLabel={i18nT("horaire_db0addb3")}
                  slots={settingsMonthlyDateCount > 0
                    ? normalizeConfigMonthScheduleSlots(settingsConfig).map(slot => ({ day: String(slot.day), time: slot.time }))
                    : normalizeConfigScheduleSlots(settingsConfig)}
                  dayOptions={settingsMonthlyDateCount > 0
                    ? Array.from({ length: 31 }, (_, index) => ({ value: String(index + 1), label: String(index + 1) }))
                    : weekDays.map(day => ({ value: day, label: agentWeekdayLabel(day, runtimeT) }))}
                  timeOptions={hourOptions}
                  fixedDays={settingsPublishDaily}
                  disabled={saveState === "saving"}
                  onChange={(index, patch) => {
                    if (settingsMonthlyDateCount > 0) {
                      updateConfigMonthScheduleSlot("publish", index, {
                        ...(patch.day !== undefined ? { day: Number(patch.day) } : {}),
                        ...(patch.time !== undefined ? { time: patch.time } : {}),
                      });
                    } else {
                      updateConfigScheduleSlot("publish", index, patch);
                    }
                  }}
                />
              </section>
              <section className={`${styles.modalSection} ${styles.settingsPreferredMediaFullWidth}`}>
                <div className={styles.settingsCardHeading}>
                  <span className={`${styles.campaignInfoIcon} ${styles.settingsBlockIcon}`} aria-hidden="true"><SparkSettingsIcon /></span>
                  <h3 id="agent-media-mix-title" className={styles.settingsSectionHeading}>{i18nT("preferred_media_title")}</h3>
                </div>
                <p id="agent-media-mix-hint" className={styles.modalHint}>{i18nT("preferred_media_hint")}</p>
                <AgentPublicationMediaMix
                  value={settingsPublicationMediaMix}
                  disabled={saveState === "saving"}
                  onChange={publicationMediaMix => updateConfig("publish", { publicationMediaMix })}
                />
              </section>

              <div className={styles.settingsContentColumn}>
                <section className={`${styles.modalSection} ${styles.settingsOptionCard} ${styles.settingsChannelsCard}`}>
                  <AgentSettingsMultiSelect
                    label={i18nT("settings_section_channels")}
                    icon={<span className={`${styles.campaignInfoIcon} ${styles.settingsBlockIcon}`}><SendPlaneIcon /></span>}
                    disabled={saveState === "saving" || connectedChannelsLoadState === "loading"}
                    selected={settingsConfig.channels}
                    options={settingsDisplayedChannels.map(channelKey => ({
                      value: channelKey,
                      label: agentChannelLabel(channelKey, runtimeT),
                      icon: channelOptions[channelKey].src,
                      disabled: connectedChannelsLoadState === "ready" && !settingsAvailableChannels.includes(channelKey) && !settingsConfig.channels.includes(channelKey),
                    }))}
                    onToggle={value => {
                      const channel = settingsDisplayedChannels.find(key => key === value);
                      if (channel) updateConfig("publish", { channels: toggleChannelItem(settingsConfig.channels, channel, settingsAvailableChannels) });
                    }}
                  />
                </section>
                <section className={`${styles.modalSection} ${styles.settingsOptionCard} ${styles.settingsThemesCard}`}>
                  <AgentSettingsMultiSelect
                    label={i18nT("themes_5dfcd420")}
                    icon={<span className={`${styles.campaignInfoIcon} ${styles.settingsBlockIcon}`}><TextMetaIcon /></span>}
                    disabled={saveState === "saving"}
                    selected={settingsConfig.themes}
                    options={settingsAvailableThemes.map(theme => ({ value: theme, label: agentThemeLabel(theme, runtimeT) }))}
                    onToggle={theme => updateConfig("publish", { themes: toggleItem(settingsConfig.themes, theme) })}
                  />
                </section>
              </div>
              <section className={`${styles.settingsReferencesSection} ${styles.settingsReferenceCard}`}>
                <div className={styles.settingsCardHeading}>
                  <span className={`${styles.campaignInfoIcon} ${styles.settingsBlockIcon}`} aria-hidden="true"><ImageMetaIcon /></span>
                  <h3 className={styles.settingsSectionHeading}>{i18nT("settings_section_references")} / documents</h3>
                </div>
                <AgentMediaReferences
                  value={settingsConfig.mediaReferences}
                  disabled={saveState === "saving"}
                  videoEnabled={settingsVideoEnabled}
                  onChange={(mediaReferences) => updateConfig("publish", { mediaReferences })}
                  onBusyChange={setAgentReferenceBusy}
                />
              </section>
              <section className={`${styles.modalSection} ${styles.settingsValidationCard}`}>
                <div className={styles.settingsCardHeading}>
                  <span className={`${styles.campaignInfoIcon} ${styles.settingsBlockIcon}`} aria-hidden="true"><ShieldLineIcon /></span>
                  <h3 className={styles.settingsSectionHeading}>{i18nT("validation_dd74d182")}</h3>
                </div>
                <label>
                  <span>{i18nT("validation_dd74d182")}</span>
                  <select
                    value={settingsConfig.validation}
                    aria-describedby={settingsPublishWithoutApproval ? "agent-publish-without-approval-hint" : undefined}
                    onChange={(event) => updateConfig(settingsAutomation.key, { validation: event.target.value })}
                  >
                    {settingsOptions.publish.validation
                      .filter((option) => option.value !== "admin_automatic_publish" || publicationOptionAccess.automaticPublish)
                      .map((option) => (
                        <option key={option.value} value={option.label}>{agentValidationLabel(option.label, runtimeT)}</option>
                      ))}
                  </select>
                  {settingsPublishWithoutApproval ? <small id="agent-publish-without-approval-hint">{i18nT("agent_admin_publish_without_approval_hint")}</small> : null}
                </label>
              </section>
              </div>
            ) : (
            <div
              className={styles.settingsModalLayout}
              style={{
                display: publicationIdeasOpen ? "none" : undefined,
              }}
            >
              <div
                className={`${styles.modalGrid} ${styles.settingsScheduleGrid}`}
                data-settings-panel="planning"
              >
                <h3 className={styles.settingsSectionHeading}>{i18nT("settings_section_planning")}</h3>
                <label>
                  <span>{i18nT("frequence_bafbfba7")}</span>
                  <select
                    value={settingsConfig.frequency}
                    aria-describedby={settingsPublishDaily ? "agent-publish-daily-hint" : undefined}
                    onChange={(event) =>
                      updateConfigFrequency(
                        settingsAutomation.key,
                        event.target.value
                      )
                    }
                  >
                    {settingsOptions[settingsAutomation.key].frequency.map(
                      (frequency) => (
                        <option key={frequency.value} value={frequency.label}>
                          {agentFrequencyLabel(frequency.label, runtimeT)}
                        </option>
                      )
                    )}
                  </select>
                  {settingsPublishDaily ? <small id="agent-publish-daily-hint">{i18nT("agent_admin_publish_daily_hint")}</small> : null}
                </label>
                <label>
                    <span>
                      {i18nT("contenus_prepares_a_l_avance_aa0119d0")}
                    </span>
                    <select
                      value={settingsConfig.planningHorizonDays}
                      onChange={(event) =>
                        updateConfig(settingsAutomation.key, {
                          planningHorizonDays:
                            Number(event.target.value) === 30
                              ? 30
                              : Number(event.target.value) === 7
                              ? 7
                              : 15,
                        })
                      }
                    >
                      <option value={7}>{i18nT("7_jours_a0f70b5c")}</option>
                      <option value={15}>{i18nT("15_jours_recommande_9f4bc5ad")}</option>
                      <option value={30}>{i18nT("1_mois_e5493c85")}</option>
                    </select>
                </label>
                {settingsMonthlyDateCount > 0 ? (
                  <>
                    <div
                      className={styles.scheduleMonthDayGrid}
                      data-count={settingsMonthlyDateCount}
                    >
                      {settingsMonthDays.map((day, index) => (
                        <label
                          key={`${settingsAutomation.key}-month-day-${index}`}
                        >
                          <span>
                            {i18nT("date_eb9a4bc1")}
                            {settingsMonthlyDateCount > 1
                              ? ` ${index + 1}`
                              : ""}
                          </span>
                          <select
                            value={day}
                            onChange={(event) =>
                              updateConfigMonthDay(
                                settingsAutomation.key,
                                index,
                                Number(event.target.value)
                              )
                            }
                          >
                            {Array.from({ length: 31 }, (_, optionIndex) => {
                              const optionDay = optionIndex + 1;
                              const alreadySelected = settingsMonthDays.some(
                                (selectedDay, selectedIndex) =>
                                  selectedIndex !== index &&
                                  selectedDay === optionDay
                              );
                              return (
                                <option
                                  key={optionDay}
                                  value={optionDay}
                                  disabled={alreadySelected}
                                >
                                  {optionDay}
                                </option>
                              );
                            })}
                          </select>
                        </label>
                      ))}
                    </div>
                    <label>
                      <span>{i18nT("horaire_db0addb3")}</span>
                      <select
                        value={settingsConfig.time}
                        onChange={(event) =>
                          updateConfig(settingsAutomation.key, {
                            time: event.target.value,
                          })
                        }
                      >
                        {hourOptions.map((hour) => (
                          <option key={hour}>{hour}</option>
                        ))}
                      </select>
                    </label>
                  </>
                ) : settingsPublishDaily ? (
                  <label>
                    <span>{i18nT("horaire_db0addb3")}</span>
                    <select
                      value={settingsConfig.time}
                      onChange={(event) => updateConfig(settingsAutomation.key, {
                        time: event.target.value,
                        scheduleSlots: [{ day: settingsConfig.day, time: event.target.value }],
                      })}
                    >
                      {hourOptions.map((hour) => <option key={hour}>{hour}</option>)}
                    </select>
                  </label>
                ) : settingsConfig.frequency === "2 fois par semaine" ||
                  settingsConfig.frequency === "3 fois par semaine" ? (
                  normalizeConfigScheduleSlots(settingsConfig)
                    .slice(
                      0,
                      settingsConfig.frequency === "3 fois par semaine" ? 3 : 2
                    )
                    .map((slot, index) => (
                      <div
                        className={styles.scheduleSlotPair}
                        key={`${settingsAutomation.key}-slot-${index}`}
                      >
                        <label>
                          <span>
                            {i18nT("jour_240ce85d")} {index + 1}
                          </span>
                          <select
                            value={slot.day}
                            onChange={(event) =>
                              updateConfigScheduleSlot(
                                settingsAutomation.key,
                                index,
                                {
                                  day: event.target.value,
                                }
                              )
                            }
                          >
                            {weekDays.map((day) => (
                              <option key={day} value={day}>
                                {agentWeekdayLabel(day, runtimeT)}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label>
                          <span>
                            {i18nT("horaire_db0addb3")} {index + 1}
                          </span>
                          <select
                            value={slot.time}
                            onChange={(event) =>
                              updateConfigScheduleSlot(
                                settingsAutomation.key,
                                index,
                                {
                                  time: event.target.value,
                                }
                              )
                            }
                          >
                            {hourOptions.map((hour) => (
                              <option key={hour}>{hour}</option>
                            ))}
                          </select>
                        </label>
                      </div>
                    ))
                ) : (
                  <div className={styles.scheduleSlotPair}>
                    <label>
                      <span>{i18nT("jour_240ce85d")}</span>
                      <select
                        value={settingsConfig.day}
                        onChange={(event) =>
                          updateConfig(settingsAutomation.key, {
                            day: event.target.value,
                            scheduleSlots: [
                              {
                                day: event.target.value,
                                time: settingsConfig.time,
                              },
                              {
                                day: dayOffsetLabel(event.target.value, 3),
                                time: settingsConfig.time,
                              },
                            ],
                          })
                        }
                      >
                        {weekDays.map((day) => (
                          <option key={day} value={day}>
                            {agentWeekdayLabel(day, runtimeT)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      <span>{i18nT("horaire_db0addb3")}</span>
                      <select
                        value={settingsConfig.time}
                        onChange={(event) =>
                          updateConfig(settingsAutomation.key, {
                            time: event.target.value,
                            scheduleSlots: [
                              {
                                day: settingsConfig.day,
                                time: event.target.value,
                              },
                              {
                                day: dayOffsetLabel(settingsConfig.day, 3),
                                time: event.target.value,
                              },
                            ],
                          })
                        }
                      >
                        {hourOptions.map((hour) => (
                          <option key={hour}>{hour}</option>
                        ))}
                      </select>
                    </label>
                  </div>
                )}
                <label>
                  <span>{i18nT("validation_dd74d182")}</span>
                  <select
                    value={settingsConfig.validation}
                    onChange={(event) =>
                      updateConfig(settingsAutomation.key, {
                        validation: event.target.value,
                      })
                    }
                  >
                    {settingsOptions[settingsAutomation.key].validation.map(
                      (validation) => (
                        <option key={validation.value} value={validation.label}>
                          {agentValidationLabel(validation.label, runtimeT)}
                        </option>
                      )
                    )}
                  </select>
                </label>
              </div>

              <div className={styles.settingsContentColumn} data-settings-panel="channels">
                {isCampaignAutomationKey(settingsAutomation.key) ? (
                  <>
                    <div className={styles.campaignSettingsPair}>
                      <div className={styles.modalSection}>
                        <span>{i18nT("canal_61f21e6f")}</span>
                        {settingsDisplayedChannels.length > 0 ? (
                          <div className={styles.choiceGrid}>
                            {settingsDisplayedChannels.map((channelKey) => {
                              const channel = channelOptions[channelKey];
                              const connected =
                                connectedChannelsLoadState !== "ready" ||
                                settingsAvailableChannels.includes(channelKey);
                              const checked = settingsConfig.channels.includes(channelKey);
                              const channelLabel = agentChannelLabel(
                                channelKey,
                                runtimeT
                              );
                              return (
                                <button
                                  type="button"
                                  key={channelKey}
                                  data-channel={channelKey}
                                  data-connected={connected}
                                  className={`${
                                    checked ? styles.choiceActive : ""
                                  } ${
                                    !connected
                                      ? styles.channelChoiceDisconnected
                                      : ""
                                  }`}
                                  disabled={!connected && !checked}
                                  aria-label={
                                    connected
                                      ? channelLabel
                                      : i18nT("channel_disconnected_aria", {
                                          channel: channelLabel,
                                        })
                                  }
                                  title={
                                    connected
                                      ? channelLabel
                                      : i18nT("channel_disconnected_aria", {
                                          channel: channelLabel,
                                        })
                                  }
                                  onClick={() =>
                                    updateConfig(settingsAutomation.key, {
                                      channels: toggleChannelItem(
                                        settingsConfig.channels,
                                        channelKey,
                                        settingsAvailableChannels
                                      ),
                                    })
                                  }
                                >
                                  <img
                                    src={channel.src}
                                    alt=""
                                    loading="eager"
                                    decoding="async"
                                  />
                                  {channelLabel}
                                  {!connected ? (
                                    <span
                                      className={styles.channelDisconnectedMark}
                                      aria-hidden="true"
                                    >
                                      ×
                                    </span>
                                  ) : null}
                                </button>
                              );
                            })}
                          </div>
                        ) : (
                          <p className={styles.campaignEditHint}>
                            {connectedChannelsLoadState === "loading"
                              ? i18nT(
                                  "chargement_des_canaux_connectes_3a145d06"
                                )
                              : agentConnectedChannelMessage(
                                  settingsAutomation.key,
                                  runtimeT
                                )}
                          </p>
                        )}
                      </div>

                      <div className={styles.modalSection}>
                        <span>
                          {settingsAutomation.key === "grow"
                            ? i18nT("rubriques_propulser_1c6a7e39")
                            : i18nT("rubriques_fideliser_2ddba9ba")}
                        </span>
                        <div className={styles.choiceGrid}>
                          {settingsAutomation.availableThemes.map((theme) => {
                            const checked =
                              settingsConfig.themes.includes(theme);
                            return (
                              <button
                                type="button"
                                key={theme}
                                className={checked ? styles.choiceActive : ""}
                                onClick={() =>
                                  updateConfig(settingsAutomation.key, {
                                    themes: toggleItem(
                                      settingsConfig.themes,
                                      theme
                                    ),
                                  })
                                }
                              >
                                {agentThemeLabel(theme, runtimeT)}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>

                    <label className={styles.signatureSwitchLine}>
                      <span>
                        <strong>
                          {i18nT("signature_automatique_77745712")}
                        </strong>
                        <small>
                          {i18nT("activee_par_defaut_pour_ajouter_la_85a5ac4b")}{" "}
                        </small>
                      </span>
                      <input
                        type="checkbox"
                        checked={settingsConfig.signatureAutomatic}
                        onChange={(event) =>
                          updateConfig(settingsAutomation.key, {
                            signatureAutomatic: event.target.checked,
                          })
                        }
                      />
                    </label>
                  </>
                ) : (
                  <>
                    {settingsAutomation.availableChannels.length > 0 && (
                      <div className={styles.modalSection}>
                        <span>
                          {i18nT("canal_61f21e6f")}
                        </span>
                        {settingsDisplayedChannels.length > 0 ? (
                          <div className={styles.choiceGrid}>
                            {settingsDisplayedChannels.map((channelKey) => {
                              const channel = channelOptions[channelKey];
                              const connected =
                                connectedChannelsLoadState !== "ready" ||
                                settingsAvailableChannels.includes(channelKey);
                              const checked = settingsConfig.channels.includes(channelKey);
                              const channelLabel = agentChannelLabel(
                                channelKey,
                                runtimeT
                              );
                              return (
                                <button
                                  type="button"
                                  key={channelKey}
                                  data-channel={channelKey}
                                  data-connected={connected}
                                  className={`${
                                    checked ? styles.choiceActive : ""
                                  } ${
                                    !connected
                                      ? styles.channelChoiceDisconnected
                                      : ""
                                  }`}
                                  disabled={!connected && !checked}
                                  aria-label={
                                    connected
                                      ? channelLabel
                                      : i18nT("channel_disconnected_aria", {
                                          channel: channelLabel,
                                        })
                                  }
                                  title={
                                    connected
                                      ? channelLabel
                                      : i18nT("channel_disconnected_aria", {
                                          channel: channelLabel,
                                        })
                                  }
                                  onClick={() =>
                                    updateConfig(settingsAutomation.key, {
                                      channels: toggleChannelItem(
                                        settingsConfig.channels,
                                        channelKey,
                                        settingsAvailableChannels
                                      ),
                                    })
                                  }
                                >
                                  <img
                                    src={channel.src}
                                    alt=""
                                    loading="eager"
                                    decoding="async"
                                  />
                                  {channelLabel}
                                  {!connected ? (
                                    <span
                                      className={styles.channelDisconnectedMark}
                                      aria-hidden="true"
                                    >
                                      ×
                                    </span>
                                  ) : null}
                                </button>
                              );
                            })}
                          </div>
                        ) : (
                          <p className={styles.campaignEditHint}>
                            {connectedChannelsLoadState === "loading"
                              ? i18nT(
                                  "chargement_des_canaux_connectes_3a145d06"
                                )
                              : agentConnectedChannelMessage(
                                  settingsAutomation.key,
                                  runtimeT
                                )}
                          </p>
                        )}
                      </div>
                    )}

                    <div className={styles.modalSection}>
                      <span>
                        {settingsAutomation.key === "stats"
                          ? i18nT("rubriques_inr_stats_130152a9")
                          : i18nT("themes_5dfcd420")}
                      </span>
                      <div className={styles.choiceGrid}>
                        {settingsAvailableThemes.map((theme) => {
                          const checked = settingsConfig.themes.includes(theme);
                          return (
                            <button
                              type="button"
                              key={theme}
                              className={checked ? styles.choiceActive : ""}
                              onClick={() =>
                                updateConfig(settingsAutomation.key, {
                                  themes: toggleItem(
                                    settingsConfig.themes,
                                    theme
                                  ),
                                })
                              }
                            >
                              {agentThemeLabel(theme, runtimeT)}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </>
                )}
              </div>


            </div>
            )}

            {publicationIdeasOpen ? (
              <AgentPublicationIdeasEditor
                i18nT={i18nT}
                publicationIdeasDraft={publicationIdeasDraft}
                settingsPublicationIdeaEntries={settingsPublicationIdeaEntries}
                publicationIdeaStates={publicationIdeaStates}
                savedPublicationIdeas={savedPublicationIdeas}
                savedPublicationIdeaOrder={savedPublicationIdeaOrder}
                publicationIdeaToggleBusy={publicationIdeaToggleBusy}
                publicationIdeasSaveState={publicationIdeasSaveState}
                publicationIdeaDropTarget={publicationIdeaDropTarget}
                setDraggedPublicationIdea={setDraggedPublicationIdea}
                draggedPublicationIdea={draggedPublicationIdea}
                setPublicationIdeaDropTarget={setPublicationIdeaDropTarget}
                movePublicationIdea={movePublicationIdea}
                settingsPublicationIdeaVoiceBusy={settingsPublicationIdeaVoiceBusy}
                publicationIdeaVoiceIndex={publicationIdeaVoiceIndex}
                updateSettingsPublicationIdea={updateSettingsPublicationIdea}
                loadState={loadState}
                testNowKey={testNowKey}
                setPublicationIdeaVoiceIndex={setPublicationIdeaVoiceIndex}
                togglePublicationIdea={togglePublicationIdea}
                settingsPublicationIdeaFieldCount={settingsPublicationIdeaFieldCount}
                setPublicationIdeasDraft={setPublicationIdeasDraft}
              />
            ) : null}

            <footer
              className={styles.settingsModalFooter}
              data-save-only={settingsAutomation.key !== "stats" ? "true" : undefined}
              data-ideas-tab={publicationIdeasOpen ? "true" : undefined}
            >
              {publicationIdeasOpen ? null : (
                <p className={styles.modalNote}>
                  {i18nT("source_des_idees_value_75f522cb", {
                    value0: agentSourceLabel(settingsConfig.source, runtimeT),
                  })}
                </p>
              )}
              <div className={styles.modalActionRow}>
                {publicationIdeasOpen ? (
                  <button
                    type="button"
                    className={`${styles.modalAction} ${styles.publicationIdeasResetAction}`}
                    onClick={resetSettingsPublicationIdeas}
                    title={i18nT("publication_ideas_reset_hint")}
                    disabled={
                      publicationIdeasSaveState === "saving" ||
                      loadState === "loading" ||
                      Boolean(testNowKey) ||
                      settingsPublicationIdeaVoiceBusy ||
                      (settingsPublicationIdeaFieldCount === INR_AGENT_PUBLICATION_IDEA_INITIAL_ITEMS &&
                        !publicationIdeasDraft.some((idea) => idea.trim()))
                    }
                  >
                    {i18nT("publication_ideas_reset")}
                  </button>
                ) : null}
                <button
                  type="button"
                  className={`${styles.modalAction} ${styles.settingsSaveAction}`}
                  onClick={publicationIdeasOpen ? savePublicationIdeas : saveSettings}
                  disabled={
                    (publicationIdeasOpen ? publicationIdeasSaveState === "saving" : saveState === "saving") ||
                    loadState !== "ready" ||
                    Boolean(testNowKey) ||
                    settingsPublicationIdeaVoiceBusy ||
                    (!publicationIdeasOpen && settingsAutomation.key === "publish" && (
                      agentReferenceBusy || Boolean(settingsConfig.mediaReferences?.items.length && !settingsConfig.mediaReferences.authorized) ||
                      (settingsConfig.mediaReferences?.items.filter((item) => item.role === "character" && item.usage === "required").length || 0) > 3 ||
                      Boolean(settingsVideoEnabled &&
                        (settingsConfig.mediaReferences?.items.filter((item) => item.role === "character" && item.usage === "required").length || 0) > 1 &&
                        !isInrAgentAnimationProviderConsent(settingsConfig.mediaReferences?.animationProviderConsent))
                    ))
                  }
                >
                  {(publicationIdeasOpen ? publicationIdeasSaveState === "saving" : saveState === "saving")
                    ? i18nT("enregistrement_9bf1058a")
                    : publicationIdeasOpen
                      ? i18nT("publication_ideas_save")
                      : i18nT("enregistrer_les_reglages_a47974c5")}
                </button>
                {settingsAutomation.key === "stats" && !publicationIdeasOpen ? (
                  <button
                    type="button"
                    className={`${styles.modalAction} ${styles.modalSecondaryAction}`}
                    onClick={() => testAutomationNow(settingsAutomation.key)}
                    disabled={
                      saveState === "saving" ||
                      loadState === "loading" ||
                      prepareActionState === "saving" ||
                      Boolean(testNowKey) ||
                      settingsNoConnectedChannelBlock
                    }
                  >
                    {testNowKey === settingsAutomation.key ||
                    prepareActionState === "saving"
                      ? i18nT("envoi_du_bilan_27b6de4a")
                      : i18nT("envoyer_un_bilan_6dff1c99")}
                  </button>
                ) : null}
              </div>
            </footer>
            </fieldset>
            )}
          </section>
        </div>
      )}

      {settingsPlanImpact && (
        <div
          className={styles.modalBackdrop}
          role="presentation"
          onClick={() => {
            if (saveState !== "saving") setSettingsPlanImpact(null);
          }}
        >
          <section
            className={`${styles.settingsModal} ${styles.settingsImpactModal}`}
            role="dialog"
            aria-modal="true"
            aria-label={i18nT(
              "choisir_quand_appliquer_les_nouveaux_reglages_7448000b"
            )}
            onClick={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              className={styles.modalClose}
              onClick={() => setSettingsPlanImpact(null)}
              disabled={saveState === "saving"}
              aria-label={i18nT("fermer_5ab4ec64")}
            >
              ×
            </button>
            <p className={styles.modalEyebrow}>
              {i18nT("protection_des_quotas_377dbbf1")}
            </p>
            <h2>
              {i18nT("quand_appliquer_ces_nouveaux_reglages_nbsp_e2c80d8c")}
            </h2>
            <div className={styles.settingsImpactBody}>
            <p className={styles.settingsImpactLead}>
              {settingsPlanImpact.affectedPublications > 0 ? (
                i18nT("settings_impact_affected_count", { count: settingsPlanImpact.affectedPublications })
              ) : settingsPlanImpact.protectedUntil
                ? i18nT("settings_impact_unchanged")
                : i18nT("settings_impact_no_current")}
            </p>

            <div className={styles.settingsImpactGrid}>
              <article>
                <span>{i18nT("deja_preparees_478c2ec6")}</span>
                <strong>{settingsPlanImpact.generatedPublications}</strong>
                <small>
                  {i18nT("settings_impact_publications_count", { count: settingsPlanImpact.generatedPublications })}
                </small>
              </article>
              <article>
                <span>{i18nT("a_regenerer_maintenant_257ca76b")}</span>
                <strong>
                  {i18nT("settings_impact_media_count", { images: settingsPlanImpact.requiredImages, videos: settingsPlanImpact.requiredVideos, seconds: settingsPlanImpact.requiredVideoSeconds })}
                </strong>
                <small>
                  {i18nT("settings_impact_horizon", { days: settingsPlanImpact.horizonDays })}
                </small>
              </article>
              <article>
                <span>{i18nT("quotas_disponibles_2b1fca3c")}</span>
                <strong>
                  {!settingsPlanImpact.requiredImages && !settingsPlanImpact.requiredVideoSeconds
                    ? i18nT("settings_impact_no_quota")
                    : settingsPlanImpact.quotaAvailable
                    ? `${i18nT("settings_impact_available_images", { count: settingsPlanImpact.availableImages ?? -1 })} · ${i18nT("settings_impact_available_video_seconds", { count: settingsPlanImpact.availableVideoSeconds ?? -1 })}`
                    : i18nT("verification_indisponible_83dd6d8c")}
                </strong>
                {settingsPlanImpact.requiredImages || settingsPlanImpact.requiredVideoSeconds ? (
                  <small>{i18nT("verifies_avant_application_e042ab70")}</small>
                ) : null}
              </article>
            </div>

            {settingsPlanImpact.lostImages > 0 ||
            settingsPlanImpact.lostVideos > 0 ? (
              <p className={styles.settingsImpactWarning}>
                {i18nT("settings_impact_lost_quotas", { images: settingsPlanImpact.lostImages, videos: settingsPlanImpact.lostVideos })}
              </p>
            ) : (
              <p className={styles.settingsImpactSafe}>
                {i18nT("aucun_quota_media_deja_consomme_ne_e48d900c")}{" "}
              </p>
            )}

            {!settingsPlanImpact.quotaSufficient ? (
              <p className={styles.settingsImpactBlocked}>
                {i18nT("la_regeneration_immediate_est_bloquee_les_65192e49")}{" "}
              </p>
            ) : null}

            {settingsPlanImpact.canDefer === false ? (
              <p className={styles.settingsImpactWarning}>{i18nT("settings_defer_unavailable")}</p>
            ) : null}
            </div>
            <div className={styles.settingsImpactActions}>
              <button
                type="button"
                className={styles.modalAction}
                onClick={() => void confirmEditorialPlanSettings("next_cycle")}
                disabled={saveState === "saving" || settingsPlanImpact.canDefer === false}
              >
                {i18nT("appliquer_au_prochain_cycle_4bf28644")}{" "}
                {settingsPlanImpact.canDefer !== false && settingsPlanImpact.protectedUntil ? (
                  <small>{i18nT("recommande_aucun_contenu_perdu_0d96742f")}</small>
                ) : null}
              </button>
              <button
                type="button"
                className={`${styles.modalAction} ${styles.modalSecondaryAction}`}
                onClick={() => void confirmEditorialPlanSettings("now")}
                disabled={
                  saveState === "saving" ||
                  !settingsPlanImpact.quotaAvailable ||
                  !settingsPlanImpact.quotaSufficient
                }
              >
                {i18nT("appliquer_maintenant_e43ceda4")}{" "}
                <small>{i18nT("recalculer_le_planning_cd02c68a")}</small>
              </button>
              <button
                type="button"
                className={styles.settingsImpactCancel}
                onClick={() => setSettingsPlanImpact(null)}
                disabled={saveState === "saving"}
              >
                {i18nT("annuler_49ba3292")}{" "}
              </button>
            </div>
          </section>
        </div>
      )}

      {prepareNowConfirm && (
        <div
          className={styles.modalBackdrop}
          role="presentation"
          onClick={() => {
            if (!testNowKey && prepareActionState !== "saving")
              setPrepareNowConfirm(null);
          }}
        >
          <section
            className={`${styles.settingsModal} ${styles.campaignDraftModal}`}
            role="dialog"
            aria-modal="true"
            aria-label={i18nT("preparer_une_nouvelle_campagne_9a083283")}
            onClick={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              className={styles.modalClose}
              onClick={() => setPrepareNowConfirm(null)}
              aria-label={i18nT("fermer_5ab4ec64")}
              disabled={Boolean(testNowKey) || prepareActionState === "saving"}
            >
              ×
            </button>
            <p className={styles.modalEyebrow}>
              {i18nT("campagne_inr_agent_fa7db334")}
            </p>
            <h2>{i18nT("preparer_une_nouvelle_campagne_170bfb63")}</h2>
            <div className={styles.campaignDraftNotice}>
              <span aria-hidden>⚠️</span>
              <div>
                <strong>
                  {i18nT("une_campagne_value_est_deja_en_22243601", {
                    value0: prepareNowConfirm.label,
                  })}
                </strong>
                <p>
                  {i18nT("si_vous_continuez_la_campagne_actuelle_b57b70a9")}{" "}
                </p>
              </div>
            </div>
            <div className={styles.campaignDraftSummary}>
              <small>{i18nT("action_97c89a4d")}</small>
              <strong>{prepareNowConfirm.label}</strong>
              <small>{i18nT("campagne_en_cours_e6239411")}</small>
              <strong>
                {prepareNowConfirm.pendingCount} {i18nT("campagne_21daf4ed")}{" "}
                {prepareNowConfirm.pendingCount > 1 ? "s" : ""}{" "}
                {i18nT("a_enregistrer_en_brouillon_90f6d43b")}{" "}
              </strong>
            </div>
            <div className={styles.modalActions}>
              <button
                type="button"
                onClick={() => setPrepareNowConfirm(null)}
                disabled={
                  Boolean(testNowKey) || prepareActionState === "saving"
                }
              >
                {i18nT("annuler_49ba3292")}{" "}
              </button>
              <button
                type="button"
                onClick={confirmPrepareNowReplacement}
                disabled={
                  Boolean(testNowKey) || prepareActionState === "saving"
                }
              >
                {testNowKey === prepareNowConfirm.key ||
                prepareActionState === "saving"
                  ? prepareProgress?.key === prepareNowConfirm.key
                    ? i18nT("preparation_2c6b897e")
                    : i18nT("preparation_2c6b897e")
                  : i18nT("instant_campaign_action_label")}
              </button>
            </div>
          </section>
        </div>
      )}

      {studio}
      {!isPublishView && notice && <div className={styles.notice} role="status">{notice}</div>}
    </main>
  );
}
