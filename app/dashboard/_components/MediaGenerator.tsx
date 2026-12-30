"use client";
import { getAiMediaFreeBrandPolicy, resolveAiMediaImageLogoRequest } from "@/lib/aiMediaImageLogoPolicy";
import { getAiMediaHeygenCinematicAvatarIssue } from "@/lib/aiMediaHeygenRoute";

import usePaidMediaAction from "../_hooks/usePaidMediaAction";
import { getClientUserFacingErrorMessage as getSafeClientErrorMessage } from "@/lib/userFacingErrors";
import { getClientAiMediaGenerationErrorMessage } from "@/lib/aiMediaGenerationPublicErrorI18n";

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";

import useMediaGeneration, {
  MediaGenerationAccountChangedError,
  MediaGenerationCancelledError,
  type MediaGenerationFormat,
  type MediaGenerationImageStyle,
  type MediaGenerationImagePurpose,
  type MediaGenerationKind,
  type MediaGenerationLogoMode,
  type MediaGenerationNarrationVoice,
  type MediaGenerationNarrationVoiceVariant,
  type MediaGenerationPeopleMode,
  type MediaGenerationReferenceRole,
  type MediaGenerationResult,
  type MediaGenerationSource,
  type MediaGenerationSubjectSource,
  type MediaGenerationTypology,
  type MediaGenerationVisualDirection,
  type MediaGenerationVisualStyle,
  type MediaGenerationVideoDuration,
  type MediaGenerationVideoCharacterMode,
  type MediaGenerationTeamVideoSpeechMode,
} from "@/app/dashboard/_hooks/useMediaGeneration";
import useAiMediaGeneratorPreferences from "@/app/dashboard/_hooks/useAiMediaGeneratorPreferences";
import { useInrAssistantLocalInterface } from "../_hooks/useInrAssistantLocalInterface";
import { parseInrAssistantStudioFormSelection, isInrAssistantStudioFormSelectionApplied, type InrAssistantStudioFormSnapshot } from "@/lib/inrAssistantStudioFormSelection";
import MediaLibraryPickerModal, {
  type MediaLibraryPickerItem,
} from "@/app/dashboard/_components/MediaLibraryPickerModal";
import type { AiMediaGeneratorBlockDefaults } from "@/lib/aiMediaGenerationPreferences";
import {
  AI_MEDIA_INSPIRATION_MAX_COUNT,
  aiMediaBriefRequestsVisibleText,
} from "@/lib/aiMediaGenerationContracts";
import { getAiMediaVisualBriefMaxChars } from "@/lib/aiMediaVideoSpeechBudget";
import {
  AI_MEDIA_NARRATION_VOICE_VARIANTS,
  defaultAiMediaNarrationVoiceVariant,
  isAiMediaNarrationVoiceVariantForGender,
} from "@/lib/aiMediaNarrationVoices";
import {
  INR_MEDIA_ALLOWED_IMAGE_EXTENSIONS,
  INR_MEDIA_ALLOWED_IMAGE_MIME_TYPES,
} from "@/lib/mediaRules";
import {
  prepareMediaGenerationImageReference,
  prepareMediaGenerationLibraryReferenceFile,
} from "@/lib/mediaGenerationReferenceClient";
import { assertStudioInspirationImageMetadata, StudioInspirationImageOnlyError } from "@/lib/studioInspirationImagePolicy";
import { normalizeCharacterReferenceIndexes, insertStudioReference, type StudioReferenceImage } from "@/lib/mediaGenerationReferenceCollection";
export { prepareMediaGenerationImageReference } from "@/lib/mediaGenerationReferenceClient";
import MediaSubjectVoiceButton from "./MediaSubjectVoiceButton";
import MediaCharacterVoiceInput from "./MediaCharacterVoiceInput";
import { deleteCharacterVoiceSample, getCharacterVoiceSelectionState } from "@/lib/aiMediaCharacterVoiceClient";
import { AI_MEDIA_CHARACTER_VOICE_VIDEO_ENGINES, exceedsAiMediaCharacterVoiceEngineDuration, hasTooShortAiMediaCharacterVoice, isAiMediaCharacterVoiceEngine, type AiMediaCharacterVoiceSample } from "@/lib/aiMediaCharacterVoices";
import MediaGenerationCreationWorkspace, { MediaGenerationSettingsTabs } from "./MediaGenerationCreationWorkspace";
import editorStyles from "./MediaGenerationCreationWorkspace.module.css";
import MediaQuotaSummary from "./MediaQuotaSummary";
import useMediaEnginePreference from "../_hooks/useMediaEnginePreference";
import useMediaCreditQuote from "../_hooks/useMediaCreditQuote";
import MediaEngineCreditControls, { isMediaVideoReferenceCompatible, MediaCreditQuoteSummary, MediaGenerationActions } from "./MediaEngineCreditControls";
import { getAiMediaVideoModel, getAiMediaVideoModelForCharacterVoice, isAiMediaImageModelCompatible } from "@/lib/aiMediaModelCatalog";
import { canGenerateAiMediaVideoDuration } from "@/lib/aiMediaVideoTimeline";
import { getMediaVideoDurationChoices, getMediaVideoContextResolution, getAiMediaVideoReferenceCompatibilityIssue, isMediaVideoBriefCompatible } from "@/lib/aiMediaVideoClientOptions";
import { recommendAiMediaModel } from "@/lib/aiMediaModelRecommendation";

import styles from "./MediaGenerator.module.css";

export type MediaGeneratorOrigin = "menu" | "booster" | "inrsend" | "inragent" | "ads";
export type MediaGeneratorAcceptMode = "library" | "insert";
export type MediaGeneratorStudioMode = "generate" | "modify" | "retouch";

type MediaGeneratorProps = {
  source: MediaGenerationSource;
  origin: MediaGeneratorOrigin;
  publicationBrief?: string;
  acceptMode: MediaGeneratorAcceptMode;
  studioMode?: MediaGeneratorStudioMode;
  mediaType?: MediaGenerationKind;
  onAccepted: (result: MediaGenerationResult) => void | Promise<void>;
  onResultChange?: (result: MediaGenerationResult | null) => void;
  onBusyChange?: (busy: boolean) => void;
};

const FORMATS: Array<{
  id: MediaGenerationFormat;
  icon: string;
  ratio: string;
}> = [
  { id: "square", icon: "□", ratio: "1:1" },
  { id: "portrait", icon: "▯", ratio: "4:5" },
  { id: "story", icon: "▯", ratio: "9:16" },
  { id: "landscape", icon: "▭", ratio: "16:9" },
];

type StudioMediaSourceMode = "ai" | "criteria" | "real";
type StudioAiPeopleCriterion =
  | "auto"
  | "none"
  | "one"
  | "two"
  | "three"
  | "group";
type StudioAiSettingCriterion =
  | "auto"
  | "interior"
  | "exterior"
  | "studio"
  | "neutral";
type StudioAiFocusCriterion =
  | "auto"
  | "people"
  | "product"
  | "environment";
type StudioCharacterCount = 0 | 1 | 2 | 3;
type StudioImagePurpose = MediaGenerationImagePurpose;
type StudioVisualDirection = MediaGenerationVisualDirection;
type StudioTextMode = "none" | "ai" | "exact";
type StudioVideoSceneMode = "single" | "multi";
type StudioRequiredReferenceRole = Exclude<
  MediaGenerationReferenceRole,
  "inspiration"
>;

const IMAGE_STYLES: MediaGenerationImageStyle[] = [
  "photo",
  "illustration",
  "three_d",
  "graphic",
];
const LOGO_MODES: MediaGenerationLogoMode[] = ["discreet", "visible", "none"];
const MAX_TEXT_KEYWORDS = 6;
const MAX_INSPIRATION_IMAGES = AI_MEDIA_INSPIRATION_MAX_COUNT;
const IMAGE_PURPOSES: Array<{ id: StudioImagePurpose; labelKey: string }> = [
  { id: "auto", labelKey: "deduit_de_ma_consigne_0a6e237f" },
  { id: "simple", labelKey: "image_simple_4491727d" },
  { id: "social", labelKey: "publication_sociale_03d64863" },
  { id: "flyer", labelKey: "flyer_89459096" },
  { id: "product_sheet", labelKey: "fiche_produit_540d04df" },
  { id: "poster", labelKey: "affiche_793f04b8" },
  { id: "banner", labelKey: "banniere_21c9e919" },
  { id: "infographic", labelKey: "infographie_baa8636e" },
];
const VISUAL_DIRECTIONS: Array<{
  id: StudioVisualDirection;
  labelKey: string;
}> = [
  { id: "auto", labelKey: "deduite_de_ma_consigne_ee7ef0aa" },
  { id: "clean", labelKey: "epuree_a042bf10" },
  { id: "premium", labelKey: "premium_6c2f2888" },
  { id: "warm", labelKey: "chaleureuse_3d14cabd" },
  { id: "dynamic", labelKey: "dynamique_8773c690" },
  { id: "bold", labelKey: "audacieuse_9b70805e" },
];
const AI_PEOPLE_CRITERIA: StudioAiPeopleCriterion[] = [
  "auto",
  "none",
  "one",
  "two",
  "three",
  "group",
];
const AI_SETTING_CRITERIA: StudioAiSettingCriterion[] = [
  "auto",
  "interior",
  "exterior",
  "studio",
  "neutral",
];
const AI_FOCUS_CRITERIA: StudioAiFocusCriterion[] = [
  "auto",
  "people",
  "product",
  "environment",
];
const REFERENCE_ROLE_OPTIONS: Array<{
  id: StudioRequiredReferenceRole;
  labelKey: string;
}> = [
  { id: "character", labelKey: "personne_6691d67a" },
  { id: "environment", labelKey: "decor_97d1aaca" },
  { id: "product", labelKey: "produit_ff673dc2" },
];
const INSPIRATION_IMAGE_ACCEPT = [
  ...INR_MEDIA_ALLOWED_IMAGE_MIME_TYPES,
  ...INR_MEDIA_ALLOWED_IMAGE_EXTENSIONS.map((extension) => `.${extension}`),
].join(",");

type RememberPreferenceControlProps = {
  checked: boolean;
  disabled: boolean;
  saving: boolean;
  label: string;
  savingLabel: string;
  blockTitle: string;
  onChange: (checked: boolean) => void;
};

function RememberPreferenceControl({
  checked,
  disabled,
  saving,
  label,
  savingLabel,
  blockTitle,
  onChange,
}: RememberPreferenceControlProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={`${label} — ${blockTitle}`}
      className={styles.rememberPreference}
      data-checked={checked ? "true" : "false"}
      data-saving={saving ? "true" : "false"}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      <span aria-hidden="true" />
      <small>{saving ? savingLabel : label}</small>
    </button>
  );
}


function createIdentityReferenceSetId() {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return `identity-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

function normalizeTextKeywordValues(values: readonly string[]) {
  const normalized: string[] = [];
  const seen = new Set<string>();
  for (const rawValue of values) {
    for (const part of String(rawValue || "").split(/[,;\n]+/)) {
      const keyword = part
        .replace(/^[#,;\s]+|[#,;\s]+$/g, "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 48);
      if (keyword.length < 2) continue;
      const comparable = keyword.toLocaleLowerCase();
      if (seen.has(comparable)) continue;
      seen.add(comparable);
      normalized.push(keyword);
      if (normalized.length >= MAX_TEXT_KEYWORDS) return normalized;
    }
  }
  return normalized;
}

export default function MediaGenerator({
  source,
  origin,
  publicationBrief = "",
  acceptMode,
  studioMode = "generate",
  mediaType,
  onAccepted,
  onResultChange,
  onBusyChange,
}: MediaGeneratorProps) {
  const { paidActionsLocked, subscriptionLabel, subscriptionMessage, openSubscription } = usePaidMediaAction();
  const i18nT = useTranslations("shell");
  const t = useTranslations("media");
  const locale = useLocale();
  const instanceId = useId();
  const transformMode = studioMode !== "generate";
  const normalizedPublicationBrief = String(publicationBrief || "").trim();
  const publicationAvailable = normalizedPublicationBrief.length >= 3;
  const {
    quota,
    progress,
    error,
    result: generationResult,
    originChangedNotice,
    busy: generationBusy,
    cancellable: generationCancellable,
    cancellationPending,
    canRecover,
    recovering = false,
    canPauseRecovery = false,
    pauseRecovery,
    recoveryContext,
    quotaLoading,
    loadQuota,
    generate,
    retryRecovery,
    cancelRecovery,
    cancelGeneration,
    acceptDraft,
    discardDraft,
    reset,
  } = useMediaGeneration();
  const enginePreference = useMediaEnginePreference(quota?.accountId);
  const {
    preferences: savedPreferences,
    loaded: preferencesLoaded,
    loading: preferencesLoading,
    error: preferencesError,
    savingBlockIds,
    accountEpoch: preferencesAccountEpoch,
    saveBlock: savePreferenceBlock,
  } = useAiMediaGeneratorPreferences();

  const [subjectSource, setSubjectSource] =
    useState<MediaGenerationSubjectSource>(
      publicationAvailable ? "publication" : "profile"
    );
  const [customIdea, setCustomIdea] = useState("");
  const [aiInstruction, setAiInstruction] = useState("");
  const [kind, setKind] = useState<MediaGenerationKind>("image");
  const [heygenModeSelection, setHeygenModeSelection] = useState<"cinematic" | "presenter" | null>(null);
  const [format, setFormat] = useState<MediaGenerationFormat>("square");
  const [imageStyle, setImageStyle] =
    useState<MediaGenerationImageStyle>("photo");
  const [identityConsent, setIdentityConsent] = useState(false);
  const [teamVideoSpeechMode, setTeamVideoSpeechMode] =
    useState<MediaGenerationTeamVideoSpeechMode>("voiceover");
  const [teamVideoVeoConsent, setTeamVideoVeoConsent] = useState(false);
  const [teamVideoConsentOpen, setTeamVideoConsentOpen] = useState(false);
  const [mediaSourceMode, setMediaSourceMode] =
    useState<StudioMediaSourceMode>("ai");
  const [aiPeopleCriterion, setAiPeopleCriterion] =
    useState<StudioAiPeopleCriterion>("auto");
  const [aiSettingCriterion, setAiSettingCriterion] =
    useState<StudioAiSettingCriterion>("auto");
  const [aiFocusCriterion, setAiFocusCriterion] =
    useState<StudioAiFocusCriterion>("auto");
  const [realCharacterCount, setRealCharacterCount] =
    useState<StudioCharacterCount>(0);
  const [useBrandColors, setUseBrandColors] = useState(true);
  const [logoMode, setLogoMode] = useState<MediaGenerationLogoMode>("discreet");
  const [imagePurpose, setImagePurpose] = useState<StudioImagePurpose>("auto");
  const [visualDirection, setVisualDirection] =
    useState<StudioVisualDirection>("auto");
  const [textMode, setTextMode] = useState<StudioTextMode>(transformMode ? "none" : "ai");
  const [exactText, setExactText] = useState("");
  const [videoSceneMode, setVideoSceneMode] = useState<StudioVideoSceneMode>("single");
  const [durationSeconds, setDurationSeconds] =
    useState<MediaGenerationVideoDuration>(8);
  const [, setWithText] = useState(!transformMode);
  const [textKeywords, setTextKeywords] = useState<string[]>([]);
  const [textKeywordDraft, setTextKeywordDraft] = useState("");
  const [withMusic, setWithMusic] = useState(true);
  const [narrationVoice, setNarrationVoice] =
    useState<MediaGenerationNarrationVoice>("female");
  const [narrationVoiceVariant, setNarrationVoiceVariant] =
    useState<MediaGenerationNarrationVoiceVariant>("Kore");
  const [inspirationImages, setInspirationImages] = useState<
    StudioReferenceImage[]
  >([]);
  const [libraryPickerOpen, setLibraryPickerOpen] = useState(false);
  const [referenceInformationOpen, setReferenceInformationOpen] = useState(false);
  const [quotaRefreshId, setQuotaRefreshId] = useState(0);
  const [inspirationBusy, setInspirationBusy] = useState(false);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [characterVoiceBusy, setCharacterVoiceBusy] = useState(false);
  const [creationScreen, setCreationScreen] = useState(false);
  const [activeSettingsTab, setActiveSettingsTab] = useState("subject");
  const [activeAttempt, setActiveAttempt] = useState<{ kind: MediaGenerationKind; format: MediaGenerationFormat; durationSeconds: number } | null>(null);
  const [finishing, setFinishing] = useState(false);
  const [savingToLibrary, setSavingToLibrary] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const [actionError, setActionError] = useState("");
  const [cancelConfirmationOpen, setCancelConfirmationOpen] = useState(false);
  const appliedPreferencesEpochRef = useRef(-1);
  const clearedSensitiveStateEpochRef = useRef(0);
  const generationSequenceRef = useRef(0);
  useEffect(() => () => { generationSequenceRef.current += 1; }, []);
  const initializedStudioModeRef = useRef<MediaGeneratorStudioMode | null>(
    null
  );
  const identityReferenceSetIdRef = useRef("");
  if (!identityReferenceSetIdRef.current) {
    identityReferenceSetIdRef.current = createIdentityReferenceSetId();
  }
  const acceptInFlightRef = useRef(false);
  const recoveryInFlightRef = useRef(false);
  const submittedVoicePaths = useRef(new Set<string>());
  const recoveryPending = Boolean(canRecover || recovering || recoveryContext);
  const busy = (generationBusy && !recovering) || discarding;
  const operationLocked = cancellationPending || busy || finishing || voiceBusy || inspirationBusy || characterVoiceBusy;
  const releaseUnusedVoiceSample = (sample: Parameters<typeof deleteCharacterVoiceSample>[0]) => {
    // A submitted request retains its own audio until normal storage expiry.
    if (sample && !recoveryPending && !submittedVoicePaths.current.has(sample.path)) void deleteCharacterVoiceSample(sample);
  };
  const referencePickerVisible = !creationScreen && activeSettingsTab === "selection" && mediaSourceMode === "real";
  useInrAssistantLocalInterface("studio_guided_library", { open: libraryPickerOpen }, {
    open: { invoke: () => { if (operationLocked || !referencePickerVisible || (!transformMode && inspirationImages.length >= MAX_INSPIRATION_IMAGES)) throw new Error("reference_picker_unavailable"); setLibraryPickerOpen(true); }, matches: state => !!state && typeof state === "object" && (state as { open?: boolean }).open === true },
    close: { invoke: () => setLibraryPickerOpen(false), matches: state => !!state && typeof state === "object" && (state as { open?: boolean }).open === false },
  }, libraryPickerOpen || referencePickerVisible, operationLocked);
  useInrAssistantLocalInterface("studio_reference_information", { open: referenceInformationOpen }, {
    open: { invoke: () => setReferenceInformationOpen(true), matches: state => !!state && typeof state === "object" && (state as { open?: boolean }).open === true },
    close: { invoke: () => setReferenceInformationOpen(false), matches: state => !!state && typeof state === "object" && (state as { open?: boolean }).open === false },
  }, referencePickerVisible && !transformMode);
  const characterVoiceSelection = getCharacterVoiceSelectionState(
    kind === "video" && mediaSourceMode === "real" ? inspirationImages : []
  );
  // Keep the user's usual model preference so AI voices restore the other engines.
  const selectedVideoEngine = characterVoiceSelection.hasProvidedVoice && !isAiMediaCharacterVoiceEngine(enginePreference.videoEngine)
    ? "wan27" : enginePreference.videoEngine;
  const videoModel = getAiMediaVideoModelForCharacterVoice(selectedVideoEngine, characterVoiceSelection.hasProvidedVoice);
  const hasCharacterReferences = mediaSourceMode === "real" && inspirationImages.some(reference => reference.role === "character");
  const preferredHeygenVideoMode = kind === "video" && source === "studio" && heygenModeSelection === "cinematic" ? "cinematic" as const : undefined;
  const heygenVideoMode = selectedVideoEngine === "heygen-avatar" ? preferredHeygenVideoMode : undefined;
  // Only this scene preparation sends photos to FLUX; recordings stay with HeyGen.
  const heygenScenePreparation = kind === "video" && source === "studio" && selectedVideoEngine === "heygen-avatar" && !heygenVideoMode && teamVideoSpeechMode === "characters" && hasCharacterReferences;
  const videoResolution = getMediaVideoContextResolution(selectedVideoEngine, enginePreference.videoResolution,
    { format, heygenVideoMode, teamVideoSpeechMode, hasCharacterReferences });
  const preferredVideoResolution = enginePreference.videoResolution;
  const updateEnginePreference = enginePreference.update;
  useEffect(() => {
    if (kind !== "video" || operationLocked || generationResult || recoveryPending || videoResolution === preferredVideoResolution) return;
    updateEnginePreference({ videoEngine: selectedVideoEngine, videoResolution });
  }, [kind, operationLocked, generationResult, recoveryPending, videoResolution, preferredVideoResolution, selectedVideoEngine, updateEnginePreference]);
  const characterVoiceSpeechConflict = characterVoiceSelection.hasProvidedVoice && teamVideoSpeechMode !== "characters";
  const activeVoiceReferences = kind === "video" && mediaSourceMode === "real" ? inspirationImages : [];
  const wan3VoiceDurationExceeded = exceedsAiMediaCharacterVoiceEngineDuration("wan3", activeVoiceReferences);
  const characterVoiceDurationExceeded = exceedsAiMediaCharacterVoiceEngineDuration(selectedVideoEngine, activeVoiceReferences);
  const characterVoiceTooShort = hasTooShortAiMediaCharacterVoice(selectedVideoEngine, activeVoiceReferences);

  useEffect(() => {
    if (!mediaType) return;
    setKind(mediaType);
  }, [mediaType]);

  useEffect(() => {
    if (studioMode === "generate") return;
    if (initializedStudioModeRef.current === studioMode) return;
    initializedStudioModeRef.current = studioMode;
    setKind("image");
    setFormat("square");
    setSubjectSource("custom");
    setCustomIdea(
      studioMode === "retouch"
        ? t("ai_generator_retouch_default_idea")
        : t("ai_generator_modify_default_idea")
    );
    setAiInstruction("");
    setMediaSourceMode("real");
    setAiPeopleCriterion("auto");
    setAiSettingCriterion("auto");
    setAiFocusCriterion("auto");
    setRealCharacterCount(0);
    setInspirationImages([]);
    setLibraryPickerOpen(false);
    setIdentityConsent(false);
    setActionError("");
  }, [studioMode, t]);

  useEffect(() => {
    if (clearedSensitiveStateEpochRef.current === preferencesAccountEpoch)
      return;
    clearedSensitiveStateEpochRef.current = preferencesAccountEpoch;
    setCustomIdea(
      transformMode
        ? studioMode === "retouch"
          ? t("ai_generator_retouch_default_idea")
          : t("ai_generator_modify_default_idea")
        : ""
    );
    setAiInstruction("");
    setTextKeywords([]);
    setTextKeywordDraft("");
    setTextMode(transformMode ? "none" : "ai");
    setWithText(!transformMode);
    setExactText("");
    setImagePurpose("auto");
    setVisualDirection("auto");
    setVideoSceneMode("single");
    setInspirationImages([]);
    setMediaSourceMode(transformMode ? "real" : "ai");
    setAiPeopleCriterion("auto");
    setAiSettingCriterion("auto");
    setAiFocusCriterion("auto");
    setRealCharacterCount(0);
    setIdentityConsent(false);
    setTeamVideoVeoConsent(false);
    setTeamVideoConsentOpen(false);
    identityReferenceSetIdRef.current = createIdentityReferenceSetId();
  }, [preferencesAccountEpoch, studioMode, t, transformMode]);

  useEffect(() => {
    if (!preferencesLoaded) return;
    if (appliedPreferencesEpochRef.current === preferencesAccountEpoch) return;

    const block1 = savedPreferences.blocks[1];
    const block6 = savedPreferences.blocks[6];
    if (block1.saved && !transformMode) {
      if (!mediaType) setKind(block1.defaults.kind);
      setSubjectSource(
        block1.defaults.subjectSource === "publication" && !publicationAvailable
          ? "profile"
          : block1.defaults.subjectSource
      );
    }

    const block2 = savedPreferences.blocks[2];
    if (block2.saved) {
      setFormat(block2.defaults.format);
    }

    const block3 = savedPreferences.blocks[3];
    if (block3.saved) {
      setImagePurpose(block3.defaults.imagePurpose);
      setVisualDirection(block3.defaults.visualDirection);
      setVideoSceneMode(block3.defaults.sceneMode);
      setUseBrandColors(block3.defaults.useBrandColors);
      setLogoMode(block3.defaults.logoMode);
    }

    const block4 = savedPreferences.blocks[4];
    if (block4.saved) {
      setImageStyle(block4.defaults.imageStyle);
    }

    const block5 = savedPreferences.blocks[5];
    if (block5.saved && !transformMode) {
      setTeamVideoSpeechMode(block5.defaults.teamVideoSpeechMode);
      setAiPeopleCriterion(block5.defaults.aiPeopleCriterion || "auto");
      setAiSettingCriterion(block5.defaults.aiSettingCriterion || "auto");
      setAiFocusCriterion(block5.defaults.aiFocusCriterion || "auto");
      if (
        block5.defaults.sourceMode === "real" ||
        block5.defaults.identityMode === "reference_team"
      ) {
        setMediaSourceMode("real");
        setRealCharacterCount(
          block5.defaults.peopleMode === "none" ||
            block5.defaults.peopleMode === "auto"
            ? 0
            : block5.defaults.peopleMode === "team"
            ? 2
            : 1
        );
      } else if (block5.defaults.identityMode === "professional") {
        setMediaSourceMode("real");
        setRealCharacterCount(1);
      } else if (
        block5.defaults.sourceMode === "criteria" ||
        block5.defaults.peopleMode !== "auto"
      ) {
        setMediaSourceMode("criteria");
        setAiPeopleCriterion(
          block5.defaults.aiPeopleCriterion ||
            (block5.defaults.peopleMode === "none"
              ? "none"
              : block5.defaults.peopleMode === "solo"
              ? "one"
              : "group")
        );
      } else {
        setMediaSourceMode("ai");
      }
    }

    if (block6.saved) {
      setDurationSeconds(block6.defaults.durationSeconds);
      if (!block3.saved) setVideoSceneMode(block6.defaults.connectScenes ? "single" : "multi");
      setWithText(block6.defaults.withText);
      setTextMode(block6.defaults.withText ? "ai" : "none");
      setWithMusic(block6.defaults.withMusic);
      setNarrationVoice(block6.defaults.narrationVoice);
      setNarrationVoiceVariant(block6.defaults.narrationVoiceVariant);
    }

    appliedPreferencesEpochRef.current = preferencesAccountEpoch;
  }, [
    mediaType,
    preferencesAccountEpoch,
    preferencesLoaded,
    publicationAvailable,
    savedPreferences,
    transformMode,
  ]);

  useEffect(() => {
    if (!paidActionsLocked) void loadQuota();
  }, [loadQuota, paidActionsLocked]);

  useEffect(() => {
    if (!publicationAvailable && subjectSource === "publication") {
      setSubjectSource("profile");
    }
  }, [publicationAvailable, subjectSource]);

  useLayoutEffect(() => {
    onBusyChange?.(operationLocked);
    return () => onBusyChange?.(false);
  }, [onBusyChange, operationLocked]);

  useLayoutEffect(() => {
    onResultChange?.(generationResult);
  }, [generationResult, onResultChange]);

  useEffect(() => {
    if (!generationBusy) setCancelConfirmationOpen(false);
  }, [generationBusy]);

  const resolvedIdea =
    subjectSource === "publication"
      ? normalizedPublicationBrief
      : subjectSource === "custom"
      ? customIdea.trim()
      : "";
  const creativeBrief = subjectSource === "custom" ? customIdea : aiInstruction;
  const creativeBriefMaximum = getAiMediaVisualBriefMaxChars(kind, "guided");
  const creativeBriefTooLong = kind === "video" && creativeBrief.length > creativeBriefMaximum;
  const effectiveWithText = textMode !== "none";
  const structuredVisualStyle: MediaGenerationVisualStyle =
    visualDirection === "bold"
      ? "colorful"
      : visualDirection === "auto"
      ? "brand"
      : visualDirection;
  const structuredTypology: MediaGenerationTypology =
    kind === "image" &&
    ["flyer", "product_sheet"].includes(imagePurpose)
      ? "offer"
      : kind === "image" && ["poster", "banner"].includes(imagePurpose)
      ? "showcase"
      : kind === "image" && imagePurpose === "infographic"
      ? "advice"
      : "service";
  const generationAiInstruction = useMemo(() => (transformMode ? aiInstruction : creativeBrief).trim(), [transformMode, aiInstruction, creativeBrief]);
  const modelBrief = [resolvedIdea, generationAiInstruction].filter(Boolean).join("\n\n");
  const brandScenePreparation = kind === "video" && source === "studio" && !heygenScenePreparation && !heygenVideoMode &&
    selectedVideoEngine !== "kling" && selectedVideoEngine !== "kling-flash" && logoMode !== "none" &&
    quota?.imageBranding?.hasProfileLogo === true &&
    getAiMediaFreeBrandPolicy(modelBrief, quota.imageBranding.companyName, true).useLogo;
  const subjectReady =
    subjectSource === "profile" ||
    (subjectSource === "publication" && publicationAvailable) ||
    (subjectSource === "custom" && resolvedIdea.length >= 3);
  const resolvedTextKeywords = effectiveWithText
    ? normalizeTextKeywordValues([...textKeywords, textKeywordDraft])
    : [];
  const counter = quota?.credits || null;
  const exhausted = quota?.unlimited ? false : counter?.remaining === 0;
  const videoMaxDurationSeconds = quota?.videoMaxDurationSeconds ?? 30;
  const durations = getMediaVideoDurationChoices(videoMaxDurationSeconds);

  const videoDurationUnavailable =
    kind === "video" && (!durations.includes(durationSeconds) ||
      !canGenerateAiMediaVideoDuration(selectedVideoEngine, durationSeconds, videoResolution, videoSceneMode));
  const characterReferences = inspirationImages.filter(
    (image) => image.role === "character" && image.usage !== "inspiration"
  );
  const environmentReference = inspirationImages.find(
    (image) => image.role === "environment"
  );
  const productReference = inspirationImages.find(
    (image) => image.role === "product"
  );
  const inspirationReference = inspirationImages.find(
    (image) => image.role === "inspiration"
  );
  const referenceRoleLimitError =
    mediaSourceMode === "real" && !transformMode
      ? inspirationImages.filter((image) => image.role === "character")
            .length > 3
        ? i18nT("media_ui_3c28fb2837")
        : inspirationImages.filter((image) => image.role === "environment")
              .length > 1
        ? i18nT("media_ui_4ec94eaacf")
        : inspirationImages.filter((image) => image.role === "product")
              .length > 1
        ? i18nT("media_ui_6e4101a0bd")
        : ""
      : "";
  const effectiveCharacterCount = transformMode
    ? realCharacterCount
    : (Math.min(characterReferences.length, 3) as StudioCharacterCount);
  const effectivePeopleMode: MediaGenerationPeopleMode =
    mediaSourceMode === "ai"
      ? "auto"
      : mediaSourceMode === "criteria"
      ? aiPeopleCriterion === "none"
        ? "none"
        : aiPeopleCriterion === "one"
        ? "solo"
        : aiPeopleCriterion === "auto"
        ? "auto"
        : "team"
      : effectiveCharacterCount === 0
      ? "auto"
      : effectiveCharacterCount === 1
      ? "solo"
      : "team";
  const effectiveIdentityMode: MediaGenerationVideoCharacterMode =
    mediaSourceMode !== "real" || effectiveCharacterCount === 0
      ? "auto"
      : effectiveCharacterCount === 1
      ? "professional"
      : "reference_team";
  const strictIdentityReferenceMode = effectiveIdentityMode !== "auto";
  const referenceAnimationAvailable =
    kind === "video" && inspirationImages.length > 0;
  const referenceCinematicRequested = referenceAnimationAvailable;
  const animatedCharactersSpeak =
    kind === "video" && teamVideoSpeechMode === "characters";
  const teamCinematicConsentRequired =
    kind === "video" && effectiveIdentityMode === "reference_team";
  const effectiveWithNarration = kind === "video" && !animatedCharactersSpeak;
  const referenceCount = mediaSourceMode === "real" ? inspirationImages.length : 0;
  const providedCharacterVoicesCount = activeVoiceReferences.filter(reference => reference.voiceMode === "provided" && reference.voiceSample).length;
  const officialLogoIncluded = kind === "image" && quota?.imageBranding?.hasProfileLogo === true && resolveAiMediaImageLogoRequest({
    kind, source, operation: "generate", creationMode: "guided", logoMode, idea: resolvedIdea, aiInstruction: generationAiInstruction, inspirationImagesCount: referenceCount,
  }, quota.imageBranding.companyName);
  const quoteVideoReferences = (mediaSourceMode === "real" ? inspirationImages : [])
    .map(reference => ({ role: reference.role, usage: reference.usage, characterIndex: reference.characterIndex, characterName: reference.characterName }));
  const heygenCinematicAvatarIssue = getAiMediaHeygenCinematicAvatarIssue({kind, videoEngine: selectedVideoEngine, heygenVideoMode,
    format, videoResolution, durationSeconds, sceneMode: videoSceneMode, inspirationImages: quoteVideoReferences, withNarration: effectiveWithNarration});
  const heygenCinematicCandidateIssue = getAiMediaHeygenCinematicAvatarIssue({kind, videoEngine: "heygen-avatar", heygenVideoMode: "cinematic",
    format, videoResolution: "720p", durationSeconds: Math.max(videoSceneMode === "multi" ? 8 : 5, Math.min(15, durationSeconds)), sceneMode: videoSceneMode, inspirationImages: quoteVideoReferences, withNarration: effectiveWithNarration});
  const heygenCinematicCandidateReason = heygenCinematicCandidateIssue ? t(`ai_generator_heygen_cinematic_${heygenCinematicCandidateIssue.reason === "context" ? "references" : heygenCinematicCandidateIssue.reason}`) : "";
  const heygenLegacySelection = kind === "video" && selectedVideoEngine === "heygen-avatar" && !heygenVideoMode;
  const referenceCompatible = kind === "video" ? !heygenLegacySelection && !(selectedVideoEngine === "heygen-avatar" && heygenCinematicAvatarIssue) && isMediaVideoReferenceCompatible(selectedVideoEngine, referenceCount, characterVoiceSelection.hasProvidedVoice, providedCharacterVoicesCount) : isAiMediaImageModelCompatible({ engine: enginePreference.imageEngine, operation: "generate", inspirationImagesCount: referenceCount, officialLogoIncluded });
  const referenceDurationUnsupported = kind === "video" && getAiMediaVideoReferenceCompatibilityIssue(selectedVideoEngine,
    { inspirationImagesCount: referenceCount, durationSeconds: durationSeconds, videoResolution, sceneMode: videoSceneMode })?.code === "AI_MEDIA_VIDEO_REFERENCE_DURATION_UNSUPPORTED";
  const briefCompatible = kind !== "video" || isMediaVideoBriefCompatible(selectedVideoEngine, modelBrief);
  const creditQuote = useMediaCreditQuote({ kind, format, operation: "generate", creationMode: "guided",
    ...(heygenVideoMode ? {heygenVideoMode} : {}),
    inputMode: "essential", identityMode: effectiveIdentityMode, source,
    logoMode, idea: resolvedIdea, aiInstruction: generationAiInstruction,
    ...(kind === "image" ? { officialLogoIncluded } : {}),
    videoEngine: selectedVideoEngine, imageEngine: enginePreference.imageEngine,
    videoResolution, durationSeconds: kind === "video" ? durationSeconds : undefined,
    sceneMode: kind === "video" ? videoSceneMode : undefined,
    inspirationImagesCount: referenceCount, withNarration: effectiveWithNarration,
    hasProvidedCharacterVoice: characterVoiceSelection.hasProvidedVoice, providedCharacterVoicesCount,
    ...(kind === "video" ? { inspirationImages: quoteVideoReferences } : {}),
    teamVideoSpeechMode,
  }, quota, !paidActionsLocked && !videoDurationUnavailable && !referenceDurationUnsupported && referenceCompatible && briefCompatible && !creativeBriefTooLong);
  const videoCreditInsufficient = creditQuote.insufficient;
  const modelRecommendation = recommendAiMediaModel({ kind, format, operation: "generate", brief: modelBrief,
    durationSeconds, sceneMode: videoSceneMode, withNarration: effectiveWithNarration,
    teamVideoSpeechMode, language: locale, inspirationImagesCount: referenceCount,
    inputMode: "essential", identityMode: effectiveIdentityMode });
  const characterReferenceMissing =
    transformMode &&
    mediaSourceMode === "real" &&
    characterReferences.length !== effectiveCharacterCount;
  const identityConsentRequired =
    (strictIdentityReferenceMode && characterReferences.length > 0) || characterVoiceSelection.hasProvidedVoice;
  const identityConsentMissing = identityConsentRequired && !identityConsent;
  const transformReferenceMissing = transformMode && !inspirationReference;
  const visibleTextModeConflict =
    textMode === "none" &&
    aiMediaBriefRequestsVisibleText({
      kind,
      imagePurpose,
      idea: resolvedIdea,
      aiInstruction: creativeBrief,
    });
  const disabled =
    operationLocked ||
    recoveryPending ||
    !subjectReady ||
    (textMode === "exact" && exactText.trim().length < 2) ||
    visibleTextModeConflict ||
    Boolean(exhausted) ||
    videoDurationUnavailable ||
    videoCreditInsufficient ||
    !creditQuote.ready ||
    !referenceCompatible ||
    referenceDurationUnsupported ||
    !briefCompatible ||
    creativeBriefTooLong ||
    characterVoiceSelection.missingSample ||
    characterVoiceSpeechConflict ||
    characterVoiceDurationExceeded ||
    characterVoiceTooShort ||
    Boolean(referenceRoleLimitError) ||
    characterReferenceMissing ||
    identityConsentMissing ||
    transformReferenceMissing;

  const resetDate = useMemo(() => {
    if (!quota?.resetAt) return "";
    const parsed = new Date(quota.resetAt);
    if (Number.isNaN(parsed.getTime())) return "";
    return new Intl.DateTimeFormat(locale, {
      day: "numeric",
      month: "long",
    }).format(parsed);
  }, [locale, quota?.resetAt]);


  const clearTransientState = () => {
    if (!generationResult && !canRecover) reset();
    setActionError("");
    setSavingToLibrary(false);
  };

  const resetReferenceConsent = () => {
    identityReferenceSetIdRef.current = createIdentityReferenceSetId();
    setIdentityConsent(false);
    setTeamVideoVeoConsent(false);
    setTeamVideoConsentOpen(false);
    if (actionError || error) clearTransientState();
  };

  const selectMediaSourceMode = (mode: StudioMediaSourceMode) => {
    setMediaSourceMode(mode);
    if (mode === "ai" && transformMode) {
      setInspirationImages([]);
    } else if (characterReferences.length === 0) {
      // Un décor ou un produit peut être l'unique référence de la scène.
      // Le Studio ne doit pas créer implicitement un personnage obligatoire.
      setRealCharacterCount(0);
    }
    resetReferenceConsent();
  };

  const removeReferenceImage = (
    role: MediaGenerationReferenceRole,
    characterIndex?: 1 | 2 | 3
  ) => {
    inspirationImages.filter((image) => image.role === role && (role !== "character" || image.characterIndex === characterIndex)).forEach((image) => { releaseUnusedVoiceSample(image.voiceSample); });
    setInspirationImages((current) =>
      current.filter(
        (image) =>
          !(
            image.role === role &&
            (role !== "character" || image.characterIndex === characterIndex)
          )
      )
    );
    if (
      role === "character" &&
      characterReferences.length <= 1 &&
      Boolean(environmentReference || productReference)
    ) {
      setRealCharacterCount(0);
    }
    resetReferenceConsent();
  };

  const prepareReferenceFile = async (
    file: File,
    role: MediaGenerationReferenceRole,
    characterIndex?: 1 | 2 | 3,
    insertion: "replace" | "append" = "replace",
    options: { manageBusy?: boolean; clearError?: boolean } = {}
  ): Promise<void> => {
    const manageBusy = options.manageBusy !== false;
    if (manageBusy) setInspirationBusy(true);
    if (options.clearError !== false) setActionError("");
    try {
      assertStudioInspirationImageMetadata(file, t("ai_generator_inspiration_images_only"));
      const prepared = await prepareMediaGenerationImageReference(file);
      const proposedRole = insertion === "append" ? "character" : role;
      if (insertion === "replace") inspirationImages.filter((image) => image.role === role && (role !== "character" || image.characterIndex === characterIndex)).forEach((image) => { releaseUnusedVoiceSample(image.voiceSample); });
      const next: StudioReferenceImage = {
        ...prepared,
        clientReferenceId: createIdentityReferenceSetId(),
        role: proposedRole,
        ...(proposedRole === "character" ? { characterIndex } : {}),
        usage: insertion === "append"
          ? "required"
          : role === "inspiration"
          ? "inspiration"
          : "required",
      };
      setInspirationImages((current) =>
        insertStudioReference(current, next, role, characterIndex, insertion)
      );
      if (proposedRole !== "character" && characterReferences.length === 0) {
        // Une référence de décor/produit suffit : elle bascule explicitement
        // la scène en mode « aucun personnage » et débloque la génération.
        setRealCharacterCount(0);
      }
      resetReferenceConsent();
    } catch (caught) {
      setActionError(
        caught instanceof StudioInspirationImageOnlyError ? t("ai_generator_inspiration_images_only") : getSafeClientErrorMessage(caught, t("ai_generator_error"))
      );
    } finally {
      if (manageBusy) setInspirationBusy(false);
    }
  };

  const prepareLibraryInspiration = async (
    item: MediaLibraryPickerItem,
    insertion: "replace" | "append" = "replace",
    options?: { manageBusy?: boolean; clearError?: boolean }
  ) => {
    const file = await prepareMediaGenerationLibraryReferenceFile(
      item, t("ai_generator_inspiration_library_unavailable"),
      { imagesOnly: true, imagesOnlyMessage: t("ai_generator_inspiration_images_only") },
    );
    await prepareReferenceFile(
      file,
      "inspiration",
      undefined,
      insertion,
      options
    );
  };

  const handleLibraryInspirationConfirm = async (
    items: MediaLibraryPickerItem[]
  ) => {
    const selected = items.slice(
      0,
      transformMode
        ? 1
        : Math.max(0, MAX_INSPIRATION_IMAGES - inspirationImages.length)
    );
    setInspirationBusy(true);
    setActionError("");
    try {
      for (const item of selected) assertStudioInspirationImageMetadata(item, t("ai_generator_inspiration_images_only"));
      for (const item of selected) {
        await prepareLibraryInspiration(
          item,
          transformMode ? "replace" : "append",
          { manageBusy: false, clearError: false }
        );
      }
    } catch (caught) {
      setActionError(
        getSafeClientErrorMessage(caught, t("ai_generator_error"))
      );
    } finally {
      setInspirationBusy(false);
    }
  };

  const handleReferenceFiles = async (files: FileList | File[]) => {
    const selected = Array.from(files).slice(
      0,
      Math.max(0, MAX_INSPIRATION_IMAGES - inspirationImages.length)
    );
    setInspirationBusy(true);
    setActionError("");
    try {
      for (const file of selected) assertStudioInspirationImageMetadata(file, t("ai_generator_inspiration_images_only"));
      for (const file of selected) {
        await prepareReferenceFile(
          file,
          "inspiration",
          undefined,
          "append",
          { manageBusy: false, clearError: false }
        );
      }
    } catch (caught) {
      setActionError(caught instanceof StudioInspirationImageOnlyError ? t("ai_generator_inspiration_images_only") : getSafeClientErrorMessage(caught, t("ai_generator_error")));
    } finally {
      setInspirationBusy(false);
    }
  };

  const removeReferenceAt = (index: number) => {
    releaseUnusedVoiceSample(inspirationImages[index]?.voiceSample);
    setInspirationImages((current) =>
      normalizeCharacterReferenceIndexes(
        current.filter((_, currentIndex) => currentIndex !== index)
      )
    );
    resetReferenceConsent();
  };

  const setReferenceUsage = (
    index: number,
    usage: "required" | "inspiration"
  ) => {
    setInspirationImages((current) => {
      const currentReference = current[index];
      if (!currentReference) return current;
      const next = current.map((reference, currentIndex) => {
        if (currentIndex !== index) return reference;
        if (usage === "inspiration") {
          return { ...reference, usage: "inspiration" as const };
        }
        return {
          ...reference,
          usage: "required" as const,
          role:
            reference.role === "inspiration" || !reference.role
              ? "character" as const
              : reference.role,
        };
      });
      return normalizeCharacterReferenceIndexes(next);
    });
    resetReferenceConsent();
  };

  const setReferenceRole = (
    index: number,
    role: StudioRequiredReferenceRole
  ) => {
    if (role !== "character") releaseUnusedVoiceSample(inspirationImages[index]?.voiceSample);
    setInspirationImages((current) => {
      const next = current.map((reference, currentIndex) => {
        if (currentIndex === index) return {
          ...reference,
          role,
        };
        return reference;
      });
      return normalizeCharacterReferenceIndexes(next);
    });
    resetReferenceConsent();
  };

  const setCharacterVoiceMode = (index: number, mode: "ai" | "provided") => {
    if (mode === "ai") releaseUnusedVoiceSample(inspirationImages[index]?.voiceSample);
    setInspirationImages((current) => current.map((reference, currentIndex) => currentIndex === index && reference.role === "character"
      ? { ...reference, voiceMode: mode, voiceSample: mode === "provided" ? reference.voiceSample : undefined }
      : reference));
    if (mode === "provided") setTeamVideoSpeechMode("characters");
    resetReferenceConsent();
  };

  const setCharacterVoiceSample = (index: number, sample: AiMediaCharacterVoiceSample | undefined) => {
    const previous = inspirationImages[index]?.voiceSample;
    if (previous?.path !== sample?.path) releaseUnusedVoiceSample(previous);
    setInspirationImages((current) => current.map((reference, currentIndex) => currentIndex === index && reference.role === "character"
      ? { ...reference, voiceSample: sample }
      : reference));
    resetReferenceConsent();
  };

  const addTextKeywords = (rawValue: string) => {
    setTextKeywords((current) =>
      normalizeTextKeywordValues([...current, rawValue])
    );
    setTextKeywordDraft("");
    if (actionError || error) clearTransientState();
  };

  const removeTextKeyword = (keyword: string) => {
    setTextKeywords((current) => current.filter((value) => value !== keyword));
    if (actionError || error) clearTransientState();
  };

  const handleRememberPreferenceGroup = (
    groupId: 1 | 2 | 3 | 4,
    checked: boolean
  ) => {
    if (groupId === 1) {
      const block1: AiMediaGeneratorBlockDefaults[1] = {
        kind,
        // Les consignes et le sujet libre restent volontairement ponctuels.
        subjectSource:
          subjectSource === "publication" ? "publication" : "profile",
      };
      const block2: AiMediaGeneratorBlockDefaults[2] = {
        typology: savedPreferences.blocks[2].defaults.typology,
        format,
      };
      const block3: AiMediaGeneratorBlockDefaults[3] = {
        visualStyle: savedPreferences.blocks[3].defaults.visualStyle,
        creativity: savedPreferences.blocks[3].defaults.creativity,
        imagePurpose,
        visualDirection,
        sceneMode: videoSceneMode,
        useBrandColors,
        logoMode,
      };
      const block4: AiMediaGeneratorBlockDefaults[4] = {
        imageStyle,
        shotType: savedPreferences.blocks[4].defaults.shotType,
      };
      void Promise.all([
        savePreferenceBlock(1, checked, block1),
        savePreferenceBlock(2, checked, block2),
        savePreferenceBlock(3, checked, block3),
        savePreferenceBlock(4, checked, block4),
      ]);
      return;
    }

    if (groupId === 2) {
      const block5: AiMediaGeneratorBlockDefaults[5] = {
        peopleMode: effectivePeopleMode,
        sourceMode: mediaSourceMode,
        aiPeopleCriterion,
        aiSettingCriterion,
        aiFocusCriterion,
        identityMode: effectiveIdentityMode,
        teamVideoMode: "cinematic",
        teamVideoSpeechMode,
      };
      void savePreferenceBlock(5, checked, block5);
      return;
    }

    if (groupId === 3) {
      const block3: AiMediaGeneratorBlockDefaults[3] = {
        visualStyle: savedPreferences.blocks[3].defaults.visualStyle,
        creativity: savedPreferences.blocks[3].defaults.creativity,
        imagePurpose,
        visualDirection,
        sceneMode: videoSceneMode,
        useBrandColors,
        logoMode,
      };
      void savePreferenceBlock(3, checked, block3);
      return;
    }

    const block6: AiMediaGeneratorBlockDefaults[6] = {
      durationSeconds,
      connectScenes: videoSceneMode === "single",
      withText: effectiveWithText,
      withMusic,
      withNarration: teamVideoSpeechMode === "voiceover",
      narrationVoice,
      narrationVoiceVariant,
    };
    void savePreferenceBlock(6, checked, block6);
  };

  const performGeneration = async (veoConsentForAttempt: boolean) => {
    if (disabled) return;
    const sequence = generationSequenceRef.current + 1;
    generationSequenceRef.current = sequence;
    setCreationScreen(true);
    setActiveAttempt({ kind, format, durationSeconds });
    setCancelConfirmationOpen(false);
    setActionError("");

    if (generationResult?.draft) {
      setDiscarding(true);
      try {
        await discardDraft(generationResult);
        if (sequence !== generationSequenceRef.current) return;
        onResultChange?.(null);
      } catch (caught) {
        if (sequence !== generationSequenceRef.current) {
          setTeamVideoVeoConsent(false);
          setTeamVideoConsentOpen(false);
          return;
        }
        setActionError(
          getSafeClientErrorMessage(caught, t("ai_generator_error"))
        );
        setTeamVideoVeoConsent(false);
        setTeamVideoConsentOpen(false);
        return;
      } finally {
        setDiscarding(false);
      }
    }

    let recoveryPaused = false;
    try {
      for (const reference of mediaSourceMode === "real" ? inspirationImages : []) if (reference.voiceSample?.path) submittedVoicePaths.current.add(reference.voiceSample.path);
      await generate({
        ...creditQuote.authorization,
        imageEngine: enginePreference.imageEngine,
        videoEngine: selectedVideoEngine,
        videoResolution,
        inputMode: "essential",
        source,
        kind,
        subjectSource,
        idea: resolvedIdea,
        aiInstruction: generationAiInstruction,
        generationMode:
          mediaSourceMode === "ai"
            ? "ai_free"
            : mediaSourceMode === "criteria"
            ? "ai_criteria"
            : "inspiration",
        peopleCriterion:
          mediaSourceMode === "criteria" ? aiPeopleCriterion : "auto",
        settingCriterion:
          mediaSourceMode === "criteria" ? aiSettingCriterion : "auto",
        focusCriterion:
          mediaSourceMode === "criteria" ? aiFocusCriterion : "auto",
        textMode: textMode,
        exactText: exactText,
        withText: effectiveWithText,
        textKeywords: resolvedTextKeywords,
        withMusic: kind === "video" ? withMusic : undefined,
        withNarration: kind === "video" ? effectiveWithNarration : undefined,
        narrationVoice:
          kind === "video" && effectiveWithNarration
            ? narrationVoice
            : undefined,
        narrationVoiceVariant:
          kind === "video" && effectiveWithNarration
            ? narrationVoiceVariant
            : undefined,
        format,
        typology: structuredTypology,
        visualStyle: structuredVisualStyle,
        visualDirection,
        imagePurpose: kind === "image" ? imagePurpose : "auto",
        imageStyle,
        peopleMode: effectivePeopleMode,
        identityMode: effectiveIdentityMode,
        videoCharacterMode: effectiveIdentityMode,
        identityConsent: identityConsentRequired ? identityConsent : false,
        identityReferenceSetId: inspirationImages.length
          ? identityReferenceSetIdRef.current
          : undefined,
        useBrandColors,
        logoMode,
        teamVideoMode: kind === "video" ? "cinematic" : undefined,
        ...(heygenVideoMode ? {heygenVideoMode} : {}),
        teamVideoSpeechMode: kind === "video" ? teamVideoSpeechMode : undefined,
        teamVideoVeoConsent: teamCinematicConsentRequired
          ? videoModel.provider === "google" && veoConsentForAttempt
          : false,
        teamVideoProviderConsent: teamCinematicConsentRequired && veoConsentForAttempt ? selectedVideoEngine : undefined,
        durationSeconds: kind === "video" ? durationSeconds : undefined,
        sceneMode: kind === "video" ? videoSceneMode : undefined,
        connectScenes:
          kind === "video" && durationSeconds > 8
            ? videoSceneMode === "single"
            : false,
        inspirationImages: mediaSourceMode === "real" ? inspirationImages : [],
      });
    } catch (caught) {
      if (sequence !== generationSequenceRef.current) return;
      if (caught instanceof Error && caught.name === "MediaGenerationRecoveryPausedError") {
        recoveryPaused = true;
        setActionError("");
        return;
      }
      if (caught instanceof MediaGenerationAccountChangedError) {
        setActionError("");
        return;
      }
      if (caught instanceof MediaGenerationCancelledError) {
        setActionError("");
        return;
      }
      setActionError(
        getClientAiMediaGenerationErrorMessage(caught, getSafeClientErrorMessage(caught, t("ai_generator_error")))
      );
    } finally {
      // L'accord porte sur un essai de génération précis. Une nouvelle
      // tentative, réussie ou non, exige donc une confirmation fraîche.
      if (!recoveryPaused) {
        if (identityConsentRequired) setIdentityConsent(false);
        setTeamVideoVeoConsent(false);
        setTeamVideoConsentOpen(false);
      }
    }
  };

  const handleGenerate = async () => {
    if (paidActionsLocked) { openSubscription(); return; }
    if (disabled) return;
    if (teamCinematicConsentRequired) {
      setTeamVideoVeoConsent(false);
      setTeamVideoConsentOpen(true);
      return;
    }
    await performGeneration(false);
  };

  const handleConfirmTeamVideoConsent = async () => {
    if (!teamVideoVeoConsent) return;
    setTeamVideoConsentOpen(false);
    await performGeneration(true);
  };

  const handleCancelTeamVideoConsent = () => {
    setTeamVideoVeoConsent(false);
    setTeamVideoConsentOpen(false);
  };

  const handleRequestGenerationStop = () => {
    if (generationCancellable) setCancelConfirmationOpen(true);
  };

  const handleConfirmGenerationStop = () => {
    setCancelConfirmationOpen(false);
    if (canRecover && !generationBusy) {
      void handleAbandonRecovery();
      return;
    }
    if (!cancelGeneration()) return;
    setActionError("");
    setCreationScreen(false);
  };

  const handleEditCriteria = () => {
    if (operationLocked) return;
    setActiveSettingsTab("subject");
    window.requestAnimationFrame(() => document.getElementById(`${instanceId}-tab-subject`)?.focus());
  };

  const handleRecoverResult = async () => {
    if (!canRecover || operationLocked || recoveryInFlightRef.current) return;
    recoveryInFlightRef.current = true;
    const sequence = generationSequenceRef.current;
    setActionError("");
    try {
      await retryRecovery();
    } catch (caught) {
      if (sequence === generationSequenceRef.current && !(caught instanceof MediaGenerationAccountChangedError) && !(caught instanceof Error && caught.name === "MediaGenerationRecoveryPausedError")) {
        setActionError(getClientAiMediaGenerationErrorMessage(caught, getSafeClientErrorMessage(caught, t("ai_generator_error"))));
      }
    } finally {
      if (sequence === generationSequenceRef.current) recoveryInFlightRef.current = false;
    }
  };

  const handleAbandonRecovery = async () => {
    if (!canRecover || operationLocked || recoveryInFlightRef.current) return;
    recoveryInFlightRef.current = true;
    const sequence = generationSequenceRef.current;
    setActionError("");
    try {
      const recovered = await cancelRecovery();
      if (sequence === generationSequenceRef.current && !recovered) setCreationScreen(false);
    } catch (caught) {
      if (sequence === generationSequenceRef.current && !(caught instanceof MediaGenerationAccountChangedError) && !(caught instanceof Error && caught.name === "MediaGenerationRecoveryPausedError")) {
        setActionError(getClientAiMediaGenerationErrorMessage(caught, getSafeClientErrorMessage(caught, t("ai_generator_error"))));
      }
    } finally {
      if (sequence === generationSequenceRef.current) recoveryInFlightRef.current = false;
    }
  };

  const handleConfirm = async () => {
    if (!generationResult || operationLocked || acceptInFlightRef.current)
      return;
    acceptInFlightRef.current = true;
    setActionError("");
    setFinishing(true);
    try {
      const result = await acceptDraft(generationResult);
      onResultChange?.(result);
      await onAccepted(result);
    } catch (caught) {
      if (caught instanceof MediaGenerationAccountChangedError) {
        setActionError("");
        return;
      }
      setActionError(
        getSafeClientErrorMessage(caught, t("ai_generator_error"))
      );
    } finally {
      acceptInFlightRef.current = false;
      setFinishing(false);
    }
  };

  const handleSaveToLibrary = async () => {
    if (
      !generationResult ||
      !generationResult.draft ||
      operationLocked ||
      acceptInFlightRef.current
    ) {
      return;
    }
    acceptInFlightRef.current = true;
    setActionError("");
    setFinishing(true);
    setSavingToLibrary(true);
    try {
      const accepted = await acceptDraft(generationResult);
      onResultChange?.(accepted);
    } catch (caught) {
      if (caught instanceof MediaGenerationAccountChangedError) {
        setActionError("");
        return;
      }
      setActionError(
        getSafeClientErrorMessage(caught, t("ai_generator_error"))
      );
    } finally {
      acceptInFlightRef.current = false;
      setSavingToLibrary(false);
      setFinishing(false);
    }
  };

  const subjectChoices: Array<{
    id: MediaGenerationSubjectSource;
    title: string;
    description: string;
    disabled?: boolean;
  }> = [
    {
      id: "publication",
      title: t("ai_generator_subject_publication"),
      description: t(
        publicationAvailable
          ? "ai_generator_subject_publication_hint"
          : "ai_generator_subject_publication_unavailable"
      ),
      disabled: !publicationAvailable,
    },
    {
      id: "custom",
      title: t("ai_generator_subject_custom"),
      description: t("ai_generator_subject_custom_hint"),
    },
    {
      id: "profile",
      title: t("ai_generator_subject_profile"),
      description: t("ai_generator_subject_profile_hint"),
    },
  ];

  const renderReferenceSlot = (args: {
    role: MediaGenerationReferenceRole;
    characterIndex?: 1 | 2 | 3;
    title: string;
    hint: string;
    optional?: boolean;
  }) => {
    const reference = inspirationImages.find(
      (image) =>
        image.role === args.role &&
        (args.role !== "character" ||
          image.characterIndex === args.characterIndex)
    );
    const inputId = `ai-media-reference-${args.role}-${
      args.characterIndex || 0
    }`;
    return (
      <div
        key={inputId}
        className={styles.referenceSlot}
        data-ready={reference ? "true" : "false"}
      >
        {reference ? (
          <img
            src={`data:${reference.mimeType};base64,${reference.data}`}
            alt=""
          />
        ) : (
          <span className={styles.referenceSlotIcon} aria-hidden="true">
            {args.role === "character"
              ? "◉"
              : args.role === "environment"
              ? "▧"
              : args.role === "inspiration"
              ? "✦"
              : "◇"}
          </span>
        )}
        <span className={styles.referenceSlotCopy}>
          <strong>{args.title}</strong>
          <small>
            {reference
              ? t("ai_generator_essential_reference_ready")
              : args.optional
              ? `${args.hint} · ${t("ai_generator_essential_optional")}`
              : args.hint}
          </small>
        </span>
        <span className={styles.referenceSlotActions}>
          <label htmlFor={inputId}>
            {reference
              ? t("ai_generator_essential_replace")
              : t("ai_generator_essential_add")}
          </label>
          <input
            id={inputId}
            type="file"
            accept={INSPIRATION_IMAGE_ACCEPT}
            disabled={operationLocked}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) {
                void prepareReferenceFile(file, args.role, args.characterIndex);
              }
            }}
          />
          {args.role === "inspiration" ? (
            <button
              type="button"
              disabled={operationLocked}
              onClick={() => setLibraryPickerOpen(true)}
            >
              {t("ai_generator_inspiration_from_library")}
            </button>
          ) : null}
          {reference ? (
            <button
              type="button"
              aria-label={t("ai_generator_inspiration_remove")}
              disabled={operationLocked}
              onClick={() =>
                removeReferenceImage(args.role, args.characterIndex)
              }
            >
              ×
            </button>
          ) : null}
        </span>
      </div>
    );
  };

  const assistantFormSnapshot: InrAssistantStudioFormSnapshot = {
    mode: "guided", kind, locked: operationLocked, editorVisible: !teamVideoConsentOpen,
    transformMode, publicationAvailable, activeTab: activeSettingsTab, subjectSource, creativeBrief,
    sourceMode: mediaSourceMode, people: aiPeopleCriterion, setting: aiSettingCriterion, focus: aiFocusCriterion,
    imagePurpose, format, imageStyle, visualDirection, useBrandColors, logoMode, textMode, exactText, textKeywords, textKeywordDraft,
    speechMode: teamVideoSpeechMode, narrationVoice, narrationVoiceVariant, withMusic,
    durationScene: { seconds: durationSeconds, sceneMode: videoSceneMode },
  };
  useInrAssistantLocalInterface("studio_recovery_guided", { confirmationOpen: cancelConfirmationOpen, canRecover, recovering, canPauseRecovery, resultId: generationResult?.item.id ?? null, recoveryContext }, { retry: {
    invoke: () => { if (!canRecover || recovering || operationLocked) throw new Error("studio_recovery_unavailable"); void handleRecoverResult(); },
    matches: state => !!state && typeof state === "object" && ((state as { recovering?: boolean }).recovering === true || Boolean((state as { resultId?: string | null }).resultId)),
  }, stop: {
    invoke: () => { if (!canPauseRecovery || operationLocked || !pauseRecovery()) throw new Error("studio_recovery_pause_unavailable"); },
    matches: state => !!state && typeof state === "object" && (state as { recovering?: boolean; canRecover?: boolean }).recovering === false && (state as { canRecover?: boolean }).canRecover === true,
  }, review: {
    invoke: () => { if (!canRecover || generationBusy || operationLocked) throw new Error("studio_recovery_unavailable"); setCancelConfirmationOpen(true); },
    matches: state => !!state && typeof state === "object" && (state as { confirmationOpen?: boolean; canRecover?: boolean }).confirmationOpen === true && (state as { canRecover?: boolean }).canRecover === true,
  } }, canRecover || recovering, operationLocked);
  useInrAssistantLocalInterface("studio_guided_form", { ...assistantFormSnapshot, quotaRefreshId, quotaAccountId: quota?.accountId ?? null }, {
    ...(!quotaLoading ? { retry: {
      invoke: async (_value: string | null, stillCurrent: () => boolean) => {
        if (operationLocked) throw new Error("quota_refresh_unavailable");
        const refreshed = await loadQuota({ force: true, canApply: stillCurrent, expectedAccountId: quota?.accountId ?? undefined });
        if (!refreshed?.accountId || !stillCurrent()) throw new Error("quota_refresh_unconfirmed");
        setQuotaRefreshId(current => current + 1);
      },
      matches: (state: unknown) => !!state && typeof state === "object" && (state as { quotaRefreshId?: number }).quotaRefreshId === quotaRefreshId + 1 && typeof (state as { quotaAccountId?: unknown }).quotaAccountId === "string",
    } } : {}),
    select: {
      invoke: encoded => {
        const change = parseInrAssistantStudioFormSelection(encoded, assistantFormSnapshot, (seconds, mode) => durations.includes(seconds) && canGenerateAiMediaVideoDuration(selectedVideoEngine, seconds, videoResolution, mode));
        if (!change) throw new Error("studio_form_unavailable");
        switch (change.field) {
          case "activeTab": setActiveSettingsTab(change.value); break;
          case "subjectSource": setSubjectSource(change.value); break;
          case "creativeBrief": if (subjectSource === "custom") setCustomIdea(change.value); else setAiInstruction(change.value); break;
          case "sourceMode": selectMediaSourceMode(change.value); break;
          case "people": setAiPeopleCriterion(change.value); if (change.value === "none" && aiFocusCriterion === "people") setAiFocusCriterion("auto"); break;
          case "setting": setAiSettingCriterion(change.value); break;
          case "focus": setAiFocusCriterion(change.value); break;
          case "imagePurpose": setImagePurpose(change.value); break;
          case "format": setFormat(change.value); break;
          case "imageStyle": setImageStyle(change.value); break;
          case "visualDirection": setVisualDirection(change.value); break;
          case "useBrandColors": setUseBrandColors(change.value); break;
          case "logoMode": setLogoMode(change.value); break;
          case "textMode": setTextMode(change.value); setWithText(change.value !== "none"); break;
          case "exactText": setExactText(change.value); break;
          case "textKeywords": setTextKeywords(normalizeTextKeywordValues(change.value)); setTextKeywordDraft(""); break;
          case "textKeywordDraft": setTextKeywordDraft(change.value); break;
          case "speechMode": if (change.value === "silent") throw new Error("studio_form_unavailable"); setTeamVideoSpeechMode(change.value); setTeamVideoVeoConsent(false); setTeamVideoConsentOpen(false); break;
          case "narrationVoice": setNarrationVoice(change.value); setNarrationVoiceVariant(current => isAiMediaNarrationVoiceVariantForGender(current, change.value) ? current : defaultAiMediaNarrationVoiceVariant(change.value)); break;
          case "narrationVoiceVariant": setNarrationVoiceVariant(change.value); break;
          case "withMusic": setWithMusic(change.value); break;
          case "durationScene": setDurationSeconds(change.value.seconds); setVideoSceneMode(change.value.sceneMode); break;
          default: throw new Error("studio_form_unavailable");
        }
      },
      matches: isInrAssistantStudioFormSelectionApplied,
    },
  }, !teamVideoConsentOpen, operationLocked);

  const teamVideoConsentDialog = teamVideoConsentOpen ? (
    <div className={styles.teamVideoConsentBackdrop}>
      <div
        className={styles.teamVideoConsentDialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ai-media-team-video-consent-title"
        aria-describedby="ai-media-team-video-consent-description"
      >
        <span className={styles.teamVideoConsentIcon} aria-hidden="true">
          ▶
        </span>
        <div className={styles.teamVideoConsentHeading}>
          <small>{t("ai_generator_team_video_consent_eyebrow")}</small>
          <h3 id="ai-media-team-video-consent-title">
            {t("ai_generator_team_video_consent_title")}
          </h3>
          <p id="ai-media-team-video-consent-description">
            {t(characterVoiceSelection.hasProvidedVoice
              ? "ai_generator_character_voice_provider_consent_label"
              : "ai_generator_team_video_provider_description", { provider: videoModel.providerLabel })}
          </p>
        </div>
        <label className={styles.teamVideoConsentCheck}>
          <input
            type="checkbox"
            autoFocus
            checked={teamVideoVeoConsent}
            onChange={(event) => setTeamVideoVeoConsent(event.target.checked)}
          />
          <span>
            {t(characterVoiceSelection.hasProvidedVoice
              ? "ai_generator_character_voice_provider_consent_label"
              : "ai_generator_team_video_provider_consent", { provider: videoModel.providerLabel })}
          </span>
        </label>
        {!teamVideoVeoConsent ? (
          <p className={styles.teamVideoConsentRequired} role="status">
            {t("ai_generator_team_video_consent_required")}
          </p>
        ) : null}
        <div className={styles.teamVideoConsentActions}>
          <button
            type="button"
            className={styles.teamVideoConsentCancel}
            onClick={handleCancelTeamVideoConsent}
          >
            {t("ai_generator_team_video_consent_cancel")}
          </button>
          <button
            type="button"
            className={styles.teamVideoConsentConfirm}
            disabled={!teamVideoVeoConsent}
            onClick={() => void handleConfirmTeamVideoConsent()}
          >
            {t("ai_generator_team_video_consent_confirm")}
          </button>
        </div>
      </div>
    </div>
  ) : null;

  const engineControls = (
    <MediaEngineCreditControls kind={kind} format={format} videoEngine={selectedVideoEngine}
              heygenVideoMode={heygenVideoMode} includeHeygenCinematic={source === "studio"}
              imageEngine={enginePreference.imageEngine} resolution={videoResolution}
              durationSeconds={durationSeconds} sceneMode={videoSceneMode} onDurationSceneChange={(seconds, mode) => { setDurationSeconds(seconds); setVideoSceneMode(mode); }} videoMaxDurationSeconds={videoMaxDurationSeconds}
              recommendation={modelRecommendation}
              brief={modelBrief}
              referenceCount={referenceCount} officialLogoIncluded={officialLogoIncluded} disabled={operationLocked}
              allowedVideoEngines={characterVoiceSelection.hasProvidedVoice ? AI_MEDIA_CHARACTER_VOICE_VIDEO_ENGINES : undefined}
              allowedVideoEnginesReason={characterVoiceSelection.hasProvidedVoice ? t("ai_generator_character_voice_engine_required") : undefined}
              unavailableVideoEngineReasons={{ ...(wan3VoiceDurationExceeded ? { wan3: t("ai_generator_character_voice_wan3_duration_limit") } : {}) }}
              unavailableVideoVariantReasons={{ "heygen-avatar:cinematic": heygenCinematicCandidateReason }}
              hasProvidedCharacterVoice={characterVoiceSelection.hasProvidedVoice}
            providedCharacterVoicesCount={providedCharacterVoicesCount}
            hasCharacterReferences={hasCharacterReferences}
            videoAudioChoice={{ creationMode: "guided", heygenVideoMode, teamVideoSpeechMode, withNarration: effectiveWithNarration }}
              onVideoEngineChange={(videoEngine, resolution, mode) => { setIdentityConsent(false); setTeamVideoVeoConsent(false); setTeamVideoConsentOpen(false); if (videoEngine === "heygen-avatar") setHeygenModeSelection(mode ?? "presenter"); enginePreference.update({ videoEngine, videoResolution: resolution ?? getAiMediaVideoModel(videoEngine).defaultResolution }); }}
              onImageEngineChange={(imageEngine) => enginePreference.update({ imageEngine })}
              onResolutionChange={(resolution) => enginePreference.update({ videoResolution: resolution })} />
  );

  const generationAction = <button
    type="button" className={styles.generateButton} data-media-primary-action
    disabled={paidActionsLocked && !recoveryPending && !generationBusy ? false : recoveryPending ? recovering || operationLocked : generationBusy ? !generationCancellable : disabled}
    style={paidActionsLocked && !recoveryPending && !generationBusy ? { filter: "grayscale(1)", opacity: 0.55 } : undefined}
    aria-label={paidActionsLocked && !recoveryPending && !generationBusy ? `${t(kind === "video" ? "ai_generator_generate_video" : "ai_generator_generate_image")} — ${subscriptionLabel}` : undefined}
    title={paidActionsLocked && !recoveryPending && !generationBusy ? subscriptionLabel : recoveryPending ? t("ai_generator_recovery_generation_blocked") : generationBusy && !generationCancellable ? t("ai_generator_editor_stop_locked") : undefined}
    onClick={() => { if (recoveryPending) void handleRecoverResult(); else if (generationBusy) handleRequestGenerationStop(); else if (paidActionsLocked) openSubscription(); else void handleGenerate(); }}
  >
    <span aria-hidden="true">{generationBusy && !recoveryPending ? "■" : generationResult ? "↻" : "✦"}</span>
    <strong>{t(recoveryPending ? recovering ? "ai_generator_recovery_checking" : "ai_generator_recovery_check" : generationBusy ? "ai_generator_editor_stop" : generationResult ? "ai_generator_regenerate" : kind === "image" ? "ai_generator_generate_image" : "ai_generator_generate_video")}</strong>
  </button>;

  const preview = (
      <MediaGenerationCreationWorkspace
        accountId={quota?.accountId}
        variant="embedded"
        creationStarted={creationScreen}
        generationInProgress={generationBusy}
        recoveryPending={recoveryPending}
        recoveryChecking={recovering}
        canPauseRecovery={canPauseRecovery}
        handleRetryRecovery={handleRecoverResult}
        handlePauseRecovery={() => { pauseRecovery?.(); }}
        cancellationPending={cancellationPending}
        kind={generationBusy && activeAttempt ? activeAttempt.kind : kind}
        format={generationBusy && activeAttempt ? activeAttempt.format : format}
        durationSeconds={generationBusy && activeAttempt ? activeAttempt.durationSeconds : durationSeconds}
        origin={origin}
        progress={progress}
        operationLocked={operationLocked}
        finishing={finishing}
        generationResult={generationResult}
        generationCancellable={generationCancellable || (canRecover && !operationLocked)}
        cancelConfirmationOpen={cancelConfirmationOpen}
        setCancelConfirmationOpen={setCancelConfirmationOpen}
        handleRequestGenerationStop={handleRequestGenerationStop}
        handleConfirmGenerationStop={handleConfirmGenerationStop}
        handleConfirm={handleConfirm}
        handleSaveToLibrary={handleSaveToLibrary}
        handleGenerate={handleGenerate}
        handleEditCriteria={handleEditCriteria}
        criteriaEditorState={{ activeTab: activeSettingsTab, targetTab: "subject", ready: !operationLocked && !teamVideoConsentOpen }}
        disabled={disabled}
        creditSummary={paidActionsLocked ? null : <MediaCreditQuoteSummary status={creditQuote} quota={quota} />}
        engineControls={engineControls}
        acceptMode={acceptMode}
        savingToLibrary={savingToLibrary}
        actionError={actionError}
        error={paidActionsLocked && !recoveryPending ? "" : error}
        originChangedNotice={originChangedNotice}
        identityTeam={effectiveIdentityMode === "reference_team"}
        referenceCinematicRequested={referenceCinematicRequested}
        regenerationConsents={
          identityConsentRequired
            ? [{
                id: "identity",
                label: t(
                  characterVoiceSelection.hasProvidedVoice
                    ? "ai_generator_character_voice_consent_label"
                    : effectiveIdentityMode === "reference_team"
                    ? "ai_generator_reference_team_consent_label"
                    : "ai_generator_video_character_consent_label"
                ),
                checked: identityConsent,
                onChange: (checked) => {
                  setIdentityConsent(checked);
                  setTeamVideoVeoConsent(false);
                  setTeamVideoConsentOpen(false);
                },
              }]
            : undefined
        }
      />
  );
  return (
    <div className={styles.generator} data-origin={origin} data-layout="editor">
      {teamVideoConsentDialog}
      <div className={editorStyles.editorBody} data-recovery-pending={recoveryPending}>
        <div className={editorStyles.settingsPane}>
          <MediaGenerationSettingsTabs idPrefix={instanceId} activeTab={activeSettingsTab} onChange={setActiveSettingsTab} tabs={[{ id: "subject", label: t("ai_generator_redesign_subject_title") }, { id: "selection", label: t("ai_generator_redesign_selection_title") }, { id: "direction", label: t("ai_generator_editor_tab_style") }, { id: "finish", label: t(kind === "video" ? "ai_generator_editor_tab_text_voice" : "ai_generator_redesign_image_finish_title") }]} />
          <div className={`${styles.essentialGrid} ${editorStyles.settingsPanels}`} data-testid="inr-studio-essential-grid">
        <section
          className={`${styles.essentialCard} ${styles.creationCard}`}
          data-media-kind={kind}
          data-subject-source={subjectSource}
          data-generator-block="subject"
          role="tabpanel" id={`${instanceId}-panel-subject`} aria-labelledby={`${instanceId}-tab-subject`} hidden={activeSettingsTab !== "subject"}
        >
          <header className={styles.essentialCardHeader}>
            <span>1</span>
            <div>
              <h3>{t("ai_generator_redesign_subject_title")}</h3>
              <p>
                {i18nT("parlez_a_l_ia_comme_a_8bb63bb9")}{" "}</p>
            </div>
          </header>

          <div className={styles.subjectSourceChoices} role="radiogroup">
            {subjectChoices.map((choice) => (
              <button
                key={choice.id}
                type="button"
                role="radio"
                aria-checked={subjectSource === choice.id}
                data-active={subjectSource === choice.id ? "true" : "false"}
                disabled={operationLocked || choice.disabled}
                title={choice.description}
                onClick={() => {
                  setSubjectSource(choice.id);
                  if (actionError || error) clearTransientState();
                }}
              >
                <span aria-hidden="true">
                  {choice.id === "publication"
                    ? "▤"
                    : choice.id === "custom"
                    ? "✦"
                    : "◆"}
                </span>
                <span>
                  <strong>{choice.title}</strong>
                  <small>{choice.description}</small>
                </span>
              </button>
            ))}
          </div>

          <label
            className={`${styles.essentialTextareaField} ${styles.creativeBriefField}`}
          >
            <span>
              {kind === "video" ? t("ai_generator_video_visual_brief_title") : i18nT("votre_consigne_a_l_ia_40fff219")}
              <small>
                {subjectSource === "custom"
                  ? i18nT("obligatoire_389b678a")
                  : i18nT("facultative_mais_fortement_recommandee_38ca6748")}
              </small>
              {kind === "video" ? <small id={`${instanceId}-visual-brief-count`} aria-live="polite">{creativeBrief.length} / {creativeBriefMaximum}</small> : null}
            </span>
            <div className={styles.customTextareaWrap}>
              <textarea
                value={creativeBrief}
                aria-invalid={
                  creativeBriefTooLong || subjectSource === "custom" && creativeBrief.trim().length < 3
                }
                aria-describedby={
                  creativeBriefTooLong ? `${instanceId}-visual-brief-error` : subjectSource === "custom" && creativeBrief.trim().length < 3
                    ? "ai-media-creative-brief-alert"
                    : undefined
                }
                onChange={(event) => {
                  if (subjectSource === "custom") {
                    setCustomIdea(event.target.value);
                  } else {
                    setAiInstruction(event.target.value);
                  }
                  if (actionError || error) clearTransientState();
                }}
                placeholder={
                  kind === "image"
                    ? i18nT("media_ui_5d6382ea93")
                    : i18nT("media_ui_5354ed161e")
                }
                maxLength={kind === "video" ? undefined : creativeBriefMaximum}
                disabled={busy || finishing}
                readOnly={voiceBusy}
                rows={6}
              />
              <MediaSubjectVoiceButton
                purpose="instruction"
                disabled={busy || finishing}
                value={creativeBrief}
                maxLength={creativeBriefMaximum}
                onBusyChange={setVoiceBusy}
                onChange={(nextValue) => {
                  if (subjectSource === "custom") {
                    setCustomIdea(nextValue);
                  } else {
                    setAiInstruction(nextValue);
                  }
                  if (actionError || error) clearTransientState();
                }}
              />
            </div>
            {kind === "video" ? <small>{t("ai_generator_video_visual_brief_hint")}</small> : null}
            {creativeBriefTooLong ? <small id={`${instanceId}-visual-brief-error`} className={styles.fieldAlert} role="alert">{t("ai_generator_video_brief_too_long", { max: creativeBriefMaximum })}</small> : null}
            {subjectSource === "custom" && creativeBrief.trim().length < 3 ? (
              <small
                id="ai-media-creative-brief-alert"
                className={styles.fieldAlert}
                role="alert"
              >
                {i18nT("decrivez_ce_que_vous_souhaitez_creer_8ba4b5c4")}{" "}</small>
            ) : (
              <small>
                {i18nT("decrivez_le_sujet_l_action_l_090a3b54")}{" "}</small>
            )}
          </label>
        </section>

        <section
          className={`${styles.essentialCard} ${styles.mediaCard}`}
          data-source-mode={mediaSourceMode}
          data-character-count={effectiveCharacterCount}
          data-generator-block="selection"
          role="tabpanel" id={`${instanceId}-panel-selection`} aria-labelledby={`${instanceId}-tab-selection`} hidden={activeSettingsTab !== "selection"}
        >
          <header className={styles.essentialCardHeader}>
            <span>2</span>
            <div>
              <h3>{t("ai_generator_redesign_selection_title")}</h3>
              <p>{t("ai_generator_redesign_selection_hint")}</p>
            </div>
            <RememberPreferenceControl
              checked={savedPreferences.blocks[5].saved}
              disabled={
                operationLocked || preferencesLoading || savingBlockIds.has(5)
              }
              saving={savingBlockIds.has(5)}
              label={t("ai_generator_remember_settings")}
              savingLabel={t("ai_generator_preferences_saving")}
              blockTitle={t("ai_generator_redesign_selection_title")}
              onChange={(checked) => handleRememberPreferenceGroup(2, checked)}
            />
          </header>

          {!transformMode ? (
            <div
              className={`${styles.essentialSegmented} ${styles.mediaModeField}`}
              role="radiogroup"
            >
              {(["ai", "criteria", "real"] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  role="radio"
                  aria-checked={mediaSourceMode === mode}
                  data-active={mediaSourceMode === mode ? "true" : "false"}
                  disabled={operationLocked}
                  onClick={() => selectMediaSourceMode(mode)}
                >
                  <span aria-hidden="true">
                    {mode === "ai" ? "✦" : mode === "criteria" ? "◎" : "◉"}
                  </span>
                  {t(
                    mode === "ai"
                      ? "ai_generator_redesign_selection_ai"
                      : mode === "criteria"
                      ? "ai_generator_redesign_selection_criteria"
                      : "ai_generator_redesign_selection_inspiration"
                  )}
                </button>
              ))}
            </div>
          ) : null}

          {mediaSourceMode === "ai" ? (
            <div className={styles.aiMediaNotice} role="note">
              <span aria-hidden="true">✦</span>
              <div>
                <strong>{t("ai_generator_essential_ai_notice_title")}</strong>
                <small>{t("ai_generator_essential_ai_notice_hint")}</small>
              </div>
              </div>
          ) : mediaSourceMode === "criteria" ? (
            <div
              className={styles.aiCriteriaPanel}
              role="group"
              aria-label={t("ai_generator_redesign_criteria_panel_label")}
              data-testid="ai-media-criteria-panel"
            >
              <div className={styles.aiCriteriaIntro}>
                <span aria-hidden="true">◎</span>
                <div>
                  <strong>
                    {t("ai_generator_redesign_criteria_intro_title")}
                  </strong>
                  <small>{t("ai_generator_redesign_criteria_intro_hint")}</small>
                </div>
              </div>
              <div className={styles.aiCriteriaGrid}>
                <label className={styles.essentialSelectField}>
                  <span>{t("ai_generator_redesign_criteria_people_label")}</span>
                  <select
                    className={styles.studioSelect}
                    value={aiPeopleCriterion}
                    disabled={operationLocked}
                    onChange={(event) => {
                      const next = event.target
                        .value as StudioAiPeopleCriterion;
                      setAiPeopleCriterion(next);
                      if (next === "none" && aiFocusCriterion === "people") {
                        setAiFocusCriterion("auto");
                      }
                    }}
                  >
                    {AI_PEOPLE_CRITERIA.map((option) => (
                      <option key={option} value={option}>
                        {t(`ai_generator_redesign_criteria_people_${option}`)}
                      </option>
                    ))}
                  </select>
                </label>

                <label className={styles.essentialSelectField}>
                  <span>{t("ai_generator_redesign_criteria_setting_label")}</span>
                  <select
                    className={styles.studioSelect}
                    value={aiSettingCriterion}
                    disabled={operationLocked}
                    onChange={(event) =>
                      setAiSettingCriterion(
                        event.target.value as StudioAiSettingCriterion
                      )
                    }
                  >
                    {AI_SETTING_CRITERIA.map((option) => (
                      <option key={option} value={option}>
                        {t(`ai_generator_redesign_criteria_setting_${option}`)}
                      </option>
                    ))}
                  </select>
                </label>

                <label className={styles.essentialSelectField}>
                  <span>{t("ai_generator_redesign_criteria_focus_label")}</span>
                  <select
                    className={styles.studioSelect}
                    value={aiFocusCriterion}
                    disabled={operationLocked}
                    onChange={(event) =>
                      setAiFocusCriterion(
                        event.target.value as StudioAiFocusCriterion
                      )
                    }
                  >
                    {AI_FOCUS_CRITERIA.map((option) => (
                      <option
                        key={option}
                        value={option}
                        disabled={
                          option === "people" && aiPeopleCriterion === "none"
                        }
                      >
                        {t(`ai_generator_redesign_criteria_focus_${option}`)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </div>
          ) : transformMode ? (
            <>
              <div className={styles.aiMediaNotice} role="note">
                <span aria-hidden="true">
                  {studioMode === "retouch" ? "✎" : "↻"}
                </span>
                <div>
                  <strong>
                    {t(
                      studioMode === "retouch"
                        ? "ai_generator_retouch_tab_title"
                        : "ai_generator_studio_tab_modify"
                    )}
                  </strong>
                  <small>
                    {t("ai_generator_essential_inspiration_slot_hint")}
                  </small>
                </div>
              </div>
              <div className={styles.referenceSlots}>
                {renderReferenceSlot({
                  role: "inspiration",
                  title: t("ai_generator_essential_inspiration_slot"),
                  hint: t("ai_generator_essential_inspiration_slot_hint"),
                })}
              </div>
            </>
          ) : (
            <>
              <div
                className={styles.referenceDropzone}
                data-has-files={inspirationImages.length ? "true" : "false"}
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => {
                  event.preventDefault();
                  if (!operationLocked) {
                    void handleReferenceFiles(event.dataTransfer.files);
                  }
                }}
              >
                <label
                  className={styles.referenceDropzoneIcon}
                  htmlFor="ai-media-reference-multiple"
                  aria-label={i18nT("ajouter_une_reference_ccaa720f")}
                >
                  +
                </label>
                <div className={styles.referenceDropzoneCopy}>
                  <div className={styles.referenceDropzoneHeading}>
                    <strong>{i18nT("deposez_vos_references_ici_189a62d7")}</strong>
                    <details className={styles.referenceInfo} open={referenceInformationOpen} onToggle={event => setReferenceInformationOpen(event.currentTarget.open)}>
                      <summary aria-label={i18nT("information_sur_les_references_e3afbda1")}>i</summary>
                      <p>
                        {t(
                          kind === "video"
                            ? "ai_generator_essential_new_scene_video"
                            : "ai_generator_essential_new_scene_image"
                        )}
                      </p>
                    </details>
                  </div>
                  <small>
                    {i18nT("personnages_produits_lieux_ou_inspirations_2f3d7fe4")}{" "}
                    {inspirationImages.length}/{MAX_INSPIRATION_IMAGES}
                  </small>
                </div>
                <span className={styles.referenceDropzoneActions}>
                  <label htmlFor="ai-media-reference-multiple">
                    {i18nT("choisir_sur_mon_appareil_b5f2c497")}{" "}</label>
                  <input
                    id="ai-media-reference-multiple"
                    type="file"
                    accept={INSPIRATION_IMAGE_ACCEPT}
                    multiple
                    disabled={
                      operationLocked ||
                      inspirationImages.length >= MAX_INSPIRATION_IMAGES
                    }
                    onChange={(event) => {
                      const files = Array.from(
                        event.currentTarget.files || []
                      );
                      event.currentTarget.value = "";
                      if (files.length) void handleReferenceFiles(files);
                    }}
                  />
                  <button
                    type="button"
                    disabled={
                      operationLocked ||
                      inspirationImages.length >= MAX_INSPIRATION_IMAGES
                    }
                    onClick={() => setLibraryPickerOpen(true)}
                  >
                    {i18nT("choisir_dans_ma_mediatheque_dc58b0e0")}{" "}</button>
                </span>
              </div>

              {inspirationImages.length ? (
                <div
                  className={styles.referenceCollection}
                  aria-label={i18nT("references_ajoutees_5578a199")}
                  data-character-voices={kind === "video" ? "true" : undefined}
                >
                  {inspirationImages.map((reference, index) => {
                    const required = reference.usage === "required";
                    return (
                      <div
                        key={reference.clientReferenceId || `${reference.name}-${index}`}
                        className={styles.referenceTile}
                        data-required={required ? "true" : "false"}
                        data-reference-role={reference.role || "inspiration"}
                      >
                        <div className={styles.referenceTileHeader}>
                          <img
                            src={`data:${reference.mimeType};base64,${reference.data}`}
                            alt=""
                          />
                          <span className={styles.referenceTileCopy}>
                            <strong>{i18nT("reference_f8130bb0")}{" "}{index + 1}</strong>
                            <small>
                              {reference.name || i18nT("reference_value_f75cdfb7", { value0: index + 1 })}
                            </small>
                          </span>
                        </div>
                        <button
                          type="button"
                          className={styles.referenceTileRemove}
                          aria-label={i18nT("retirer_la_reference_value_c5e6ba04", { value0: index + 1 })}
                          title={i18nT("retirer_cette_reference_11c8c343")}
                          disabled={operationLocked}
                          onClick={() => removeReferenceAt(index)}
                        >
                          ×
                        </button>
                        <div className={styles.referenceTileControls}>
                          <select
                            className={styles.studioSelect}
                            aria-label={i18nT("type_de_la_reference_value_eae7d30a", { value0: index + 1 })}
                            value={reference.role === "inspiration" || !reference.role ? "character" : reference.role}
                            disabled={operationLocked}
                            onChange={(event) =>
                              setReferenceRole(index, event.target.value as StudioRequiredReferenceRole)
                            }
                          >
                            {REFERENCE_ROLE_OPTIONS.map((role) => (
                              <option key={role.id} value={role.id}>
                                {i18nT(role.labelKey)}
                              </option>
                            ))}
                          </select>
                          <select
                            className={styles.studioSelect}
                            aria-label={i18nT("utilisation_de_la_reference_value_41ca8a07", { value0: index + 1 })}
                            value={reference.usage}
                            disabled={operationLocked}
                            onChange={(event) =>
                              setReferenceUsage(index, event.target.value as "required" | "inspiration")
                            }
                          >
                            <option value="required">{i18nT("obligatoire_389b678a")}</option>
                            <option value="inspiration">{i18nT("inspiration_2868202f")}</option>
                          </select>
                        </div>
                        {kind === "video" && reference.role === "character" ? <MediaCharacterVoiceInput
                          mode={reference.voiceMode} sample={reference.voiceSample} disabled={operationLocked}
                          onModeChange={(mode) => setCharacterVoiceMode(index, mode)}
                          onSampleChange={(sample) => setCharacterVoiceSample(index, sample)}
                          onBusyChange={setCharacterVoiceBusy}
                        /> : null}
                      </div>
                    );
                  })}
                </div>
              ) : null}

              {referenceRoleLimitError ? (
                <p className={styles.referenceLimitError} role="alert">
                  {referenceRoleLimitError}
                </p>
              ) : null}
              {characterVoiceSelection.missingSample ? <p className={styles.referenceLimitError} role="status">{t("ai_generator_character_voice_sample_missing")}</p> : null}
              {characterVoiceTooShort ? <p className={styles.referenceLimitError} role="alert">{t("ai_generator_character_voice_kling_reference_limits")}</p> : null}
              {characterVoiceDurationExceeded ? <p className={styles.referenceLimitError} role="alert">{t("ai_generator_character_voice_wan3_duration_limit")}</p> : null}
              {characterVoiceSpeechConflict ? <div className={styles.characterVoiceConflict} role="alert">
                <p>{t("ai_generator_character_voice_speech_required")}</p>
                <button type="button" disabled={operationLocked} onClick={() => setTeamVideoSpeechMode("characters")}>{t("ai_generator_character_voice_switch_characters")}</button>
              </div> : null}

              {kind === "video" && characterReferences.length ? (
                <div className={styles.identityContinuityNotice} role="note">
                  <span aria-hidden="true">✓</span>
                  <p>
                    {i18nT("identite_conservee_entre_les_scenes_pour_4512c3b8")}{" "}</p>
                </div>
              ) : null}
            </>
          )}

          {mediaSourceMode !== "real" ? (
            <div className={styles.newSceneNotice} role="note">
              <span aria-hidden="true">✓</span>
              <p>
                {mediaSourceMode === "ai"
                  ? i18nT(kind === "video" ? "media_ui_f1e44cd0d9" : "media_ui_bfbe8f9e28")
                  : t(
                      kind === "video"
                        ? "ai_generator_redesign_criteria_result_video"
                        : "ai_generator_redesign_criteria_result_image"
                    )}
              </p>
            </div>
          ) : null}

          {characterReferenceMissing ? (
            <p className={styles.identityRequirement} role="alert">
              {t("ai_generator_essential_character_missing")}
            </p>
          ) : null}
        </section>

        <section
          className={`${styles.essentialCard} ${styles.messageCard} ${styles.directionCard}`}
          data-generator-block="direction"
          role="tabpanel" id={`${instanceId}-panel-direction`} aria-labelledby={`${instanceId}-tab-direction`} hidden={activeSettingsTab !== "direction"}
          data-direction-layout="compact"
          data-media-kind={kind}
        >
          <header className={styles.essentialCardHeader}>
            <span>3</span>
            <div>
              <h3>
                {t(
                  kind === "image"
                    ? "ai_generator_redesign_image_direction_title"
                    : "ai_generator_redesign_video_direction_title"
                )}
              </h3>
              <p>
                {kind === "image"
                  ? i18nT("cadrez_la_creation_son_format_et_0ca92bf3")
                  : i18nT("cadrez_le_film_son_rythme_et_4c411421")}
              </p>
            </div>
            <RememberPreferenceControl
              checked={savedPreferences.blocks[3].saved}
              disabled={
                operationLocked || preferencesLoading || savingBlockIds.has(3)
              }
              saving={savingBlockIds.has(3)}
              label={t("ai_generator_remember_settings")}
              savingLabel={t("ai_generator_preferences_saving")}
              blockTitle={t(
                kind === "image"
                  ? "ai_generator_redesign_image_direction_title"
                  : "ai_generator_redesign_video_direction_title"
              )}
              onChange={(checked) => handleRememberPreferenceGroup(3, checked)}
            />
          </header>

          <div className={styles.directionSettings}>
            {kind === "image" ? (
              <label className={styles.essentialSelectField} data-direction-control="duration">
                <span>{i18nT("type_de_creation_0e332577")}</span>
                <select
                  className={styles.studioSelect}
                  value={imagePurpose}
                  disabled={operationLocked}
                  onChange={(event) =>
                    setImagePurpose(event.target.value as StudioImagePurpose)
                  }
                >
                  {IMAGE_PURPOSES.map((option) => (
                    <option key={option.id} value={option.id}>
                      {i18nT(option.labelKey)}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}

            <label className={styles.essentialSelectField} data-direction-control="format">
              <span>{t("ai_generator_format_title")}</span>
              <select
                className={styles.studioSelect}
                value={format}
                disabled={operationLocked}
                onChange={(event) =>
                  setFormat(event.target.value as MediaGenerationFormat)
                }
              >
                {FORMATS.map((option) => (
                  <option key={option.id} value={option.id}>
                    {t(`ai_generator_format_${option.id}`)} · {option.ratio}
                  </option>
                ))}
              </select>
            </label>

            <label className={styles.essentialSelectField} data-direction-control="render">
              <span>{kind === "video" ? i18nT("realisation_3c113b14") : i18nT("rendu_visuel_f9490b0f")}</span>
              <select
                className={styles.studioSelect}
                value={imageStyle}
                disabled={operationLocked}
                onChange={(event) =>
                  setImageStyle(event.target.value as MediaGenerationImageStyle)
                }
              >
                {IMAGE_STYLES.map((option) => (
                  <option key={option} value={option}>
                    {t(
                      kind === "video"
                        ? `ai_generator_video_render_${option}`
                        : `ai_generator_render_${option}`
                    )}
                  </option>
                ))}
              </select>
            </label>

            <label className={styles.essentialSelectField} data-direction-control="visual-direction">
              <span>{i18nT("direction_visuelle_66315741")}</span>
              <select
                className={styles.studioSelect}
                value={visualDirection}
                disabled={operationLocked}
                onChange={(event) =>
                  setVisualDirection(
                    event.target.value as StudioVisualDirection
                  )
                }
              >
                {VISUAL_DIRECTIONS.map((option) => (
                  <option key={option.id} value={option.id}>
                    {i18nT(option.labelKey)}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className={styles.identitySettings}>
            <label className={styles.essentialSwitchRow} data-direction-control="brand-colors">
              <span>
                <strong>{t("ai_generator_brand_colors")}</strong>
                <small>{t("ai_generator_brand_colors_hint")}</small>
              </span>
              <input
                type="checkbox"
                checked={useBrandColors}
                disabled={operationLocked}
                onChange={(event) => setUseBrandColors(event.target.checked)}
              />
              <i aria-hidden="true" />
            </label>

            <div className={styles.essentialField} data-direction-control="logo">
              <span>{t("ai_generator_logo_label")}</span>
              <div className={styles.essentialSegmented} role="radiogroup">
                {LOGO_MODES.map((option) => (
                  <button
                    key={option}
                    type="button"
                    role="radio"
                    aria-checked={logoMode === option}
                    data-active={logoMode === option ? "true" : "false"}
                    disabled={operationLocked}
                    onClick={() => setLogoMode(option)}
                  >
                    {t(`ai_generator_logo_${option}`)}
                  </button>
                ))}
              </div>
            </div>
          </div>

        </section>

        <section
          className={`${styles.essentialCard} ${styles.soundCard} ${styles.finishCard}`}
          data-media-kind={kind}
          data-generator-block="finish"
          role="tabpanel" id={`${instanceId}-panel-finish`} aria-labelledby={`${instanceId}-tab-finish`} hidden={activeSettingsTab !== "finish"}
        >
          <header className={styles.essentialCardHeader}>
            <span>4</span>
            <div>
              <h3>
                {t(
                  kind === "image"
                    ? "ai_generator_redesign_image_finish_title"
                    : "ai_generator_redesign_video_finish_title"
                )}
              </h3>
              <p>
                {kind === "image"
                  ? i18nT("decidez_exactement_ce_qui_doit_etre_295177df")
                  : i18nT("pilotez_le_texte_les_voix_et_88f80869")}
              </p>
            </div>
            <RememberPreferenceControl
              checked={savedPreferences.blocks[6].saved}
              disabled={
                operationLocked || preferencesLoading || savingBlockIds.has(6)
              }
              saving={savingBlockIds.has(6)}
              label={t("ai_generator_remember_settings")}
              savingLabel={t("ai_generator_preferences_saving")}
              blockTitle={t(
                kind === "image"
                  ? "ai_generator_redesign_image_finish_title"
                  : "ai_generator_redesign_video_finish_title"
              )}
              onChange={(checked) => handleRememberPreferenceGroup(4, checked)}
            />
          </header>

          <div className={styles.textModePanel}>
            <div className={styles.textModeHeading}>
              <span>{i18nT("texte_visible_ab4defe6")}</span>
              <small>
                {i18nT("aucun_slogan_automatique_n_est_ajoute_1c048f89")}{" "}</small>
            </div>
            <div className={styles.textModeChoices} role="radiogroup">
              {(
                [
                  ["none", "ai_generator_redesign_text_none"],
                  ["ai", "ai_generator_redesign_text_ai"],
                  ["exact", "ai_generator_redesign_text_exact"],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  role="radio"
                  aria-checked={textMode === mode}
                  data-active={textMode === mode ? "true" : "false"}
                  disabled={operationLocked}
                  onClick={() => {
                    setTextMode(mode);
                    setWithText(mode !== "none");
                  }}
                >
                  {t(label)}
                </button>
              ))}
            </div>

            {visibleTextModeConflict ? (
              <small className={styles.fieldAlert} role="alert">
                {i18nT("votre_brief_demande_du_texte_visible_077ac35b")}{" "}</small>
            ) : null}

            {textMode === "exact" ? (
              <label
                className={`${styles.essentialTextareaField} ${styles.exactTextField}`}
              >
                <span>
                  {i18nT("texte_a_reproduire_fidelement_3b38eb09")}{" "}<small>{exactText.length}/600</small>
                </span>
                <textarea
                  value={exactText}
                  maxLength={600}
                  rows={5}
                  disabled={operationLocked}
                  aria-invalid={exactText.trim().length < 2}
                  onChange={(event) => setExactText(event.target.value)}
                  placeholder={
                    i18nT("titre_sous_titre_prix_date_ou_f8cd3cd5")
                  }
                />
                {exactText.trim().length < 2 ? (
                  <small className={styles.fieldAlert} role="alert">
                    {i18nT("ajoutez_le_texte_qui_doit_apparaitre_74661beb")}{" "}</small>
                ) : null}
              </label>
            ) : null}

            {textMode === "ai" ? (
              <div className={styles.textKeywordsGroup}>
                <div className={styles.textKeywordsHeader}>
                  <span>{i18nT("mots_ou_informations_a_evoquer_7c18216e")}</span>
                  <small>
                    {t("ai_generator_text_keywords_counter", {
                      count: resolvedTextKeywords.length,
                      max: MAX_TEXT_KEYWORDS,
                    })}
                  </small>
                </div>
                {textKeywords.length ? (
                  <div className={styles.textKeywordTags}>
                    {textKeywords.map((keyword) => (
                      <span
                        key={keyword}
                        className={styles.textKeywordTag}
                        title={keyword}
                      >
                        <span>{keyword}</span>
                        <button
                          type="button"
                          onClick={() => removeTextKeyword(keyword)}
                          disabled={operationLocked}
                          aria-label={t("ai_generator_text_keyword_remove", {
                            keyword,
                          })}
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                ) : null}
                <div className={styles.textKeywordInputRow}>
                  <input
                    type="text"
                    value={textKeywordDraft}
                    onChange={(event) =>
                      setTextKeywordDraft(event.target.value.slice(0, 160))
                    }
                    onKeyDown={(event) => {
                      if (["Enter", ",", ";"].includes(event.key)) {
                        event.preventDefault();
                        if (textKeywordDraft.trim()) {
                          addTextKeywords(textKeywordDraft);
                        }
                      }
                    }}
                    onBlur={() => {
                      if (textKeywordDraft.trim()) {
                        addTextKeywords(textKeywordDraft);
                      }
                    }}
                    placeholder={i18nT("ex_nouveaute_fabrication_locale_20_septembre_ba9bc1a2")}
                    disabled={
                      operationLocked ||
                      textKeywords.length >= MAX_TEXT_KEYWORDS
                    }
                  />
                  <button
                    type="button"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => addTextKeywords(textKeywordDraft)}
                    disabled={
                      operationLocked ||
                      !textKeywordDraft.trim() ||
                      textKeywords.length >= MAX_TEXT_KEYWORDS
                    }
                  >
                    {i18nT("ajouter_87c57ed1")}{" "}</button>
                </div>
              </div>
            ) : null}
          </div>

          {kind === "video" ? (
            <div className={styles.videoAudioSettings}>
              <div className={styles.soundChoices} role="radiogroup">
                {(["voiceover", "characters"] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    role="radio"
                    aria-checked={teamVideoSpeechMode === mode}
                    data-active={
                      teamVideoSpeechMode === mode ? "true" : "false"
                    }
                    disabled={operationLocked}
                    onClick={() => {
                      setTeamVideoSpeechMode(mode);
                      setTeamVideoVeoConsent(false);
                      setTeamVideoConsentOpen(false);
                    }}
                  >
                    <span aria-hidden="true">
                      {mode === "voiceover" ? "◉" : "◖"}
                    </span>
                    <span>
                      <strong>
                        {t(`ai_generator_essential_sound_${mode}`)}
                      </strong>
                      <small>
                        {t(`ai_generator_team_speech_${mode}_hint`)}
                      </small>
                    </span>
                  </button>
                ))}
              </div>

              {teamVideoSpeechMode === "voiceover" ? (
                <div className={styles.voiceSettings}>
                  <div className={styles.essentialField}>
                    <span>{t("ai_generator_narration_voice_label")}</span>
                    <div
                      className={styles.essentialSegmented}
                      role="radiogroup"
                    >
                      {(["female", "male"] as const).map((voice) => (
                        <button
                          key={voice}
                          type="button"
                          role="radio"
                          aria-checked={narrationVoice === voice}
                          data-active={
                            narrationVoice === voice ? "true" : "false"
                          }
                          disabled={operationLocked}
                          onClick={() => {
                            setNarrationVoice(voice);
                            setNarrationVoiceVariant((current) =>
                              isAiMediaNarrationVoiceVariantForGender(
                                current,
                                voice
                              )
                                ? current
                                : defaultAiMediaNarrationVoiceVariant(voice)
                            );
                          }}
                        >
                          {t(`ai_generator_narration_voice_${voice}`)}
                        </button>
                      ))}
                    </div>
                  </div>
                  <label className={styles.essentialSelectField}>
                    <span>
                      {t("ai_generator_narration_voice_variant_label")}
                    </span>
                    <select
                      className={styles.studioSelect}
                      value={narrationVoiceVariant}
                      disabled={operationLocked}
                      onChange={(event) =>
                        setNarrationVoiceVariant(
                          event.target
                            .value as MediaGenerationNarrationVoiceVariant
                        )
                      }
                    >
                      {AI_MEDIA_NARRATION_VOICE_VARIANTS[narrationVoice].map(
                        (variant) => (
                          <option key={variant} value={variant}>
                            {t(
                              `ai_generator_narration_voice_variant_${variant.toLowerCase()}`
                            )}
                          </option>
                        )
                      )}
                    </select>
                  </label>
                </div>
              ) : (
                <div className={styles.characterSpeechNotice} role="note">
                  {t("ai_generator_essential_character_speech_notice")}
                </div>
              )}

              <label className={styles.essentialSwitchRow}>
                <span>
                  <strong>{t("ai_generator_with_music")}</strong>
                  <small>{t("ai_generator_music_inrcy_hint")}</small>
                </span>
                <input
                  type="checkbox"
                  checked={withMusic}
                  disabled={operationLocked}
                  onChange={(event) => setWithMusic(event.target.checked)}
                />
                <i aria-hidden="true" />
              </label>
            </div>
          ) : null}

        </section>
          </div>
        </div>
        <div className={editorStyles.previewPane}>{preview}</div>
      </div>

      <div className={styles.generatorAlerts} aria-live="polite">
        {preferencesError ? (
          <div className={styles.preferencesError} role="alert">
            {t(
              preferencesError === "load"
                ? "ai_generator_preferences_load_error"
                : "ai_generator_preferences_save_error"
            )}
          </div>
        ) : null}

        {!canRecover && !generationBusy && videoDurationUnavailable ? (
          <div className={styles.warning} role="status">
            {t("ai_generator_model_duration_unavailable", { seconds: durationSeconds })}
          </div>
        ) : null}
        {actionError || (!paidActionsLocked && error) ? (
          <div className={styles.error} role="alert">
            {actionError || error}
          </div>
        ) : null}
      </div>

      <div
        className={styles.footerBar}
        data-media-footer
        data-kind={kind}
        data-consent-required={identityConsentRequired ? "true" : "false"}
      >
        {paidActionsLocked ? <p role="status">{subscriptionMessage}</p> : <MediaQuotaSummary kind={kind} counter={counter} unlimited={quota?.unlimited} creditsReady={quota?.creditsReady}
          resetDate={resetDate} locked={operationLocked} onRefresh={() => { void loadQuota({ force: true }); }} />}
        {identityConsentRequired ? (
          <label
            className={styles.footerConsent}
            data-checked={identityConsent ? "true" : "false"}
            htmlFor="ai-media-footer-identity-consent"
          >
            <input
              id="ai-media-footer-identity-consent"
              type="checkbox"
              checked={identityConsent}
              disabled={operationLocked}
              aria-describedby="ai-media-footer-consent-hint"
              onChange={(event) => {
                setIdentityConsent(event.target.checked);
                setTeamVideoVeoConsent(false);
                setTeamVideoConsentOpen(false);
                if (actionError || error) clearTransientState();
              }}
            />
            <span className={styles.footerConsentCopy}>
              <span className={styles.footerConsentHeading}>
                <strong>{t("ai_generator_footer_consent_title")}</strong>
              </span>
              <span className={styles.footerConsentStatement}>
                {t(
                  characterVoiceSelection.hasProvidedVoice
                    ? "ai_generator_character_voice_consent_label"
                    : effectiveIdentityMode === "reference_team"
                    ? "ai_generator_reference_team_consent_label"
                    : "ai_generator_video_character_consent_label"
                )}
              </span>
              <small id="ai-media-footer-consent-hint">
                {t(
                  heygenScenePreparation || brandScenePreparation
                    ? "ai_generator_heygen_scene_hint"
                    : effectiveIdentityMode === "reference_team" && kind === "video"
                    ? "ai_generator_identity_consent_hint_team_video_cinematic"
                    : kind === "image"
                    ? "ai_generator_identity_consent_hint_image"
                    : "ai_generator_identity_consent_hint_video",
                  { provider: videoModel.providerLabel,
                    preparationProvider: heygenScenePreparation ? "FLUX.2 Pro" : "OpenAI" }
                )}
              </small>
            </span>
          </label>
        ) : null}
        <MediaGenerationActions>
          {engineControls}
          {!paidActionsLocked ? <MediaCreditQuoteSummary status={creditQuote} quota={quota} /> : null}
          {canRecover && !generationBusy ? <div className={styles.recoveryActions} data-media-recovery-actions>
            {generationAction}
            <button type="button" className={styles.recoveryStop} disabled={operationLocked}
              aria-label={t("ai_generator_recovery_cancel")} title={t("ai_generator_editor_abandon")}
              onClick={() => setCancelConfirmationOpen(true)}>{t("ai_generator_recovery_cancel")}</button>
          </div> : generationAction}
        </MediaGenerationActions>
      </div>

      <MediaLibraryPickerModal
        open={libraryPickerOpen}
        title={t("ai_generator_inspiration_library_title")}
        subtitle={t("ai_generator_inspiration_library_subtitle")}
        accept="image"
        multiple={!transformMode}
        maxSelection={
          transformMode
            ? 1
            : Math.max(1, MAX_INSPIRATION_IMAGES - inspirationImages.length)
        }
        confirmLabel={t("ai_generator_inspiration_library_confirm")}
        onClose={() => setLibraryPickerOpen(false)}
        onConfirm={handleLibraryInspirationConfirm}
      />
    </div>
  );
}
