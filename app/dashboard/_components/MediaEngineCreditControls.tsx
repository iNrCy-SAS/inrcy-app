"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { AI_MEDIA_IMAGE_MODELS, getAiMediaImageBaseCredits, getAiMediaImageModel, getAiMediaVideoDurations, getAiMediaVideoModel, getAiMediaVideoModelForCharacterVoice, getAiMediaVideoCreditRate, getAiMediaVideoCreditRateLimitIssue, isAiMediaImageModelCompatible, getAiMediaImageReferenceLimit, normalizeAiMediaImageEngine, type AiMediaImageEngine, type AiMediaVideoAudioChoice, type AiMediaVideoEngine, type AiMediaVideoResolution, type AiMediaVideoSceneMode } from "@/lib/aiMediaModelCatalog";
import { getAiMediaVideoDurationSceneOptions, type AiMediaVideoDurationSceneOption } from "@/lib/aiMediaVideoTimeline";
import { getAutomaticMediaVideoDurationOptions, getMediaVideoEngineQualityChoices, getMediaVideoShortlist, getMediaVideoContextResolution, getMediaVideoChoiceValue, getMediaVideoVariantKey, parseMediaVideoChoice, getAiMediaVideoReferenceCompatibilityIssue, isMediaVideoBriefCompatible, type AiMediaVideoReferenceChoice } from "@/lib/aiMediaVideoClientOptions";
import type { AiMediaModelRecommendation } from "@/lib/aiMediaModelRecommendation";
import type { MediaGenerationFormat, MediaGenerationQuota } from "../_hooks/useMediaGeneration";
import type useMediaCreditQuote from "../_hooks/useMediaCreditQuote";
import MediaGenerationWarning from "./MediaGenerationWarning";
import styles from "./MediaEngineCreditControls.module.css";

type Props = {
  kind: "image" | "video";
  videoEngine: AiMediaVideoEngine;
  heygenVideoMode?: "cinematic";
  includeHeygenCinematic?: boolean;
  unavailableVideoVariantReasons?: Partial<Record<string, string>>;
  imageEngine: AiMediaImageEngine;
  format?: MediaGenerationFormat;
  operation?: "generate" | "modify";
  resolution: AiMediaVideoResolution;
  referenceCount: number;
  officialLogoIncluded?: boolean;
  durationSeconds?: number;
  durationLabel?: string;
  engineWarning?: string;
  durationWarning?: string;
  engineWarningId?: string;
  durationWarningId?: string;
  sceneMode?: AiMediaVideoSceneMode;
  automaticSceneMode?: boolean;
  videoMaxDurationSeconds?: number;
  onDurationSceneChange?: (seconds: number, mode: AiMediaVideoSceneMode) => void;
  recommendation?: AiMediaModelRecommendation | null;
  brief?: string;
  requiredVideoEngine?: AiMediaVideoEngine;
  requiredVideoEngineReason?: string;
  allowedVideoEngines?: readonly AiMediaVideoEngine[];
  allowedVideoEnginesReason?: string;
  unavailableVideoEngineReasons?: Partial<Record<AiMediaVideoEngine, string>>;
  hasProvidedCharacterVoice?: boolean;
  providedCharacterVoicesCount?: number;
  hasCharacterReferences?: boolean;
  videoAudioChoice?: AiMediaVideoAudioChoice;
  disabled: boolean;
  onVideoEngineChange: (engine: AiMediaVideoEngine, resolution?: AiMediaVideoResolution, heygenVideoMode?: "cinematic") => void;
  onImageEngineChange: (engine: AiMediaImageEngine) => void;
  onResolutionChange: (resolution: AiMediaVideoResolution) => void;
};

const warningMessages = (messages: Array<string | undefined | false>) => [...new Set(messages.map(message => typeof message === "string" ? message.trim() : "").filter(Boolean))].join("\n");

function closestDurationSceneOption(options: readonly AiMediaVideoDurationSceneOption[], duration: number, mode: AiMediaVideoSceneMode) {
  return [...options].sort((first, second) => Math.abs(first.durationSeconds - duration) - Math.abs(second.durationSeconds - duration)
    || Number(first.sceneMode !== mode) - Number(second.sceneMode !== mode)
    || first.durationSeconds - second.durationSeconds || first.sceneCount - second.sceneCount)[0];
}

function availableDurationOptions(engine: AiMediaVideoEngine, resolution: AiMediaVideoResolution, maximumDuration: number, automatic = false, referenceCount = 0, heygenVideoMode?: "cinematic") {
  return (automatic ? getAutomaticMediaVideoDurationOptions(engine, resolution) : getAiMediaVideoDurationSceneOptions(engine, resolution))
    .filter((option) => option.durationSeconds <= maximumDuration && (engine !== "heygen-avatar" || heygenVideoMode !== "cinematic" || option.durationSeconds <= 15) && (getAiMediaVideoModel(engine).transport !== "heygen-direct" || option.durationSeconds >= 5) &&
      getAiMediaVideoReferenceCompatibilityIssue(engine, { inspirationImagesCount: referenceCount, durationSeconds: option.durationSeconds,
        videoResolution: resolution, sceneMode: option.sceneMode })?.code !== "AI_MEDIA_VIDEO_REFERENCE_DURATION_UNSUPPORTED");
}

export function isMediaVideoReferenceCompatible(engine: AiMediaVideoEngine, referenceCount: number, hasProvidedCharacterVoice = false, providedCharacterVoicesCount?: number, context: Pick<AiMediaVideoReferenceChoice, "durationSeconds" | "videoResolution" | "sceneMode"> = {}) {
  return !getAiMediaVideoReferenceCompatibilityIssue(engine, { inspirationImagesCount: referenceCount, hasProvidedCharacterVoice, providedCharacterVoicesCount, ...context });
}

export function MediaVideoDurationSelect({ value, durations, disabled, onChange, hideLabel }: { value: number; durations: readonly number[]; disabled: boolean; onChange: (value: number) => void; hideLabel?: boolean }) {
  const t = useTranslations("media");
  const id = useId();
  return <div className={styles.duration}>
    <label htmlFor={id} className={hideLabel ? styles.visuallyHidden : undefined}>{t("ai_generator_free_duration_label")}</label>
    <select id={id} value={value} disabled={disabled} onChange={(event) => onChange(Number(event.target.value))}>
      {durations.map((duration) => <option key={duration} value={duration}>{t("ai_generator_duration_seconds", { seconds: duration })}</option>)}
    </select>
  </div>;
}

function MediaEngineInfoModal({ kind, activeEngine, heygenVideoMode, includeHeygenCinematic, format, videoMaxDurationSeconds, hasProvidedCharacterVoice = false, hasCharacterReferences, videoAudioChoice, onClose }: { kind: "image" | "video"; activeEngine: string; heygenVideoMode?: "cinematic"; includeHeygenCinematic?: boolean; format?: MediaGenerationFormat; videoMaxDurationSeconds: number; hasProvidedCharacterVoice?: boolean; hasCharacterReferences?: boolean; videoAudioChoice?: AiMediaVideoAudioChoice; onClose: () => void }) {
  const t = useTranslations("media");
  const locale = useLocale();
  const titleId = useId();
  const descriptionId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const activeVariant = kind === "video" ? getMediaVideoVariantKey(activeEngine as AiMediaVideoEngine, heygenVideoMode) : activeEngine;
  const [viewedEngine, setViewedEngine] = useState(activeVariant);
  const number = (value: number) => new Intl.NumberFormat(locale).format(value);
  const videoChoices = getMediaVideoEngineQualityChoices(hasProvidedCharacterVoice, videoAudioChoice, { format, hasCharacterReferences, includeHeygenCinematic });
  const videoModels = [...new Set(videoChoices.map(choice => choice.variantKey))].flatMap(variantKey => {
    const choice = videoChoices.find(option => option.variantKey === variantKey);
    if (!choice) return [];
    const model = getAiMediaVideoModelForCharacterVoice(choice.engine, hasProvidedCharacterVoice, {...videoAudioChoice, heygenVideoMode: choice.heygenVideoMode});
    const resolutions = videoChoices.filter(option => option.variantKey === variantKey).map(option => option.resolution);
    return [{ ...model, resolutions, variantKey, heygenVideoMode: choice.heygenVideoMode }];
  });
  const variantKeyOf = (model: {id: string; variantKey?: string}) => model.variantKey ?? model.id;
  const models = kind === "video" ? videoModels : AI_MEDIA_IMAGE_MODELS;
  const viewedModel = models.find((model) => variantKeyOf(model) === viewedEngine) ?? models[0];

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog.showModal();
    closeRef.current?.focus({ preventScroll: true });
    return () => {
      dialog.close();
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  return <dialog ref={dialogRef} className={styles.engineInfoDialog} aria-modal="true" aria-labelledby={titleId} aria-describedby={descriptionId}
    onKeyDown={(event) => {
      event.stopPropagation();
      if (event.key !== "Tab") return;
      const focusable = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not([disabled]), [tabindex="0"]')]
        .filter((element) => element.getClientRects().length > 0);
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && (document.activeElement === first || !event.currentTarget.contains(document.activeElement))) {
        event.preventDefault(); last?.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !event.currentTarget.contains(document.activeElement))) {
        event.preventDefault(); first?.focus();
      }
    }}
    onCancel={(event) => { event.preventDefault(); event.stopPropagation(); onClose(); }}
    onClick={(event) => {
      event.stopPropagation();
      if (event.target !== event.currentTarget) return;
      const bounds = event.currentTarget.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) onClose();
    }}>
    <header className={styles.engineInfoHeader}>
      <h2 id={titleId}>{t(kind === "video" ? "ai_generator_engine_info_video_title" : "ai_generator_engine_info_image_title")}</h2>
      <button ref={closeRef} type="button" className={styles.engineInfoClose} onClick={onClose} aria-label={t("ai_generator_engine_info_close")}>×</button>
    </header>
    <div className={styles.engineInfoBody}>
      <p id={descriptionId} className={styles.engineInfoIntro}>{t("ai_generator_engine_info_intro")}</p>
      <div className={styles.engineInfoLayout}>
        <div className={styles.engineInfoNavigation} role="group" aria-label={t(kind === "video" ? "ai_generator_engine_info_video_title" : "ai_generator_engine_info_image_title")}>
          {models.map((option) => <button key={variantKeyOf(option)} type="button" className={styles.engineInfoChoice}
            aria-label={option.label} aria-pressed={variantKeyOf(option) === variantKeyOf(viewedModel)} data-media-engine-info-choice={variantKeyOf(option)}
            onClick={() => setViewedEngine(variantKeyOf(option))}>
            <span>{option.label}</span>
            {variantKeyOf(option) === activeVariant ? <small>{t("ai_generator_engine_info_selected")}</small> : null}
          </button>)}
        </div>
        <div key={variantKeyOf(viewedModel)} className={styles.engineInfoPanel} role="region" aria-label={viewedModel.label} tabIndex={0}>
        {kind === "video" ? videoModels.filter((option) => option.variantKey === variantKeyOf(viewedModel)).map((option) => {
          const cinematicAvatar = option.heygenVideoMode === "cinematic";
          const heygenAvatar = option.id === "heygen-avatar";
          const assembledDuration = Math.max(0, ...option.resolutions.flatMap((resolution) => getAiMediaVideoDurationSceneOptions(option.id, resolution)
            .filter((duration) => duration.sceneCount === 2 && duration.durationSeconds <= videoMaxDurationSeconds)
            .map((duration) => duration.durationSeconds)));
          return <section key={option.variantKey} className={styles.engineInfoCard} data-media-engine-info-variant={option.variantKey} data-active={option.variantKey === activeVariant}>
          <div className={styles.engineInfoCardHeading}><h3>{option.label}</h3>{option.variantKey === activeVariant ? <span>{t("ai_generator_engine_info_selected")}</span> : null}</div>
          <p>{t(heygenAvatar ? cinematicAvatar ? "ai_generator_heygen_cinematic_hint" : "ai_generator_heygen_presenter_hint" : `ai_generator_model_description_${option.id}`)}</p>
          {cinematicAvatar ? <p>{t("ai_generator_heygen_cinematic_voice_hint")}</p> : null}
          <div className={styles.engineInfoDetails}>
            <p><strong>{t("ai_generator_engine_info_use_label")}</strong>{t(cinematicAvatar ? "ai_generator_heygen_mode_cinematic" : `ai_generator_engine_info_video_use_${option.id}`)}</p>
            <p><strong>{t("ai_generator_engine_info_limits_label")}</strong>{t(cinematicAvatar ? "ai_generator_heygen_cinematic_settings" : `ai_generator_engine_info_video_limits_${option.id}`)}</p>
          </div>
          {option.id === "heygen" ? <p>{t("ai_generator_engine_info_heygen_framing")}</p> : null}
          {option.id === "heygen" && assembledDuration > 15 ? <p>{t("ai_generator_engine_info_assembled_duration", { seconds: number(assembledDuration) })}</p> : null}
          <ul className={styles.engineInfoRates}>{option.resolutions.map((resolution) => {
            const durations = cinematicAvatar ? option.durationsSeconds : getAiMediaVideoDurations(option.id, resolution);
            return <li key={resolution}><strong>{resolution}</strong><span>{t("ai_generator_model_credit_rate_short", { credits: number(getAiMediaVideoCreditRate(option.id, resolution, { ...videoAudioChoice, heygenVideoMode: option.heygenVideoMode, hasProvidedCharacterVoice })) })}</span><span>{t("ai_generator_engine_info_max_duration", { seconds: number(Math.max(...durations)) })}</span></li>;
          })}</ul>
          <div className={styles.engineInfoCapabilities}>
            <span>{t(option.supportsTextToVideo ? "ai_generator_engine_info_text_photo" : "ai_generator_engine_info_photo_required")}</span>
            {option.nativeAudio ? <span>{t("ai_generator_engine_info_audio")}</span> : null}
          </div>
        </section>; }) : AI_MEDIA_IMAGE_MODELS.filter((option) => option.id === viewedModel.id).map((option) => <section key={option.id} className={styles.engineInfoCard} data-active={option.id === activeEngine}>
          <div className={styles.engineInfoCardHeading}><h3>{option.label}</h3>{option.id === activeEngine ? <span>{t("ai_generator_engine_info_selected")}</span> : null}</div>
          <p>{t(`ai_generator_engine_info_image_${option.id}`)}</p>
          <div className={styles.engineInfoDetails}>
            <p><strong>{t("ai_generator_engine_info_use_label")}</strong>{t(`ai_generator_engine_info_image_use_${option.id}`)}</p>
            <p><strong>{t("ai_generator_engine_info_limits_label")}</strong>{t(`ai_generator_engine_info_image_limits_${option.id}`)}</p>
          </div>
          <strong className={styles.engineInfoImageRate}>{t("ai_generator_model_image_credits", { credits: number(getAiMediaImageBaseCredits(option.id, format)) })}</strong>
          <div className={styles.engineInfoCapabilities}>
            <span>{t(option.supportsModify ? "ai_generator_image_creation_editing" : "ai_generator_image_generation_only")}</span>
            <span>{option.supportsReferences ? t("ai_generator_model_reference_limit", { count: option.maxReferenceImages }) : t("ai_generator_image_references_unavailable")}</span>
          </div>
          <p>{t(option.supportsReferences ? "ai_generator_engine_info_logo_overlay" : "ai_generator_image_logo_unavailable")}</p>
        </section>)}
      <p className={styles.engineInfoNote}>{t(kind === "video" ? "ai_generator_engine_info_cost_note" : "ai_generator_image_model_hint")}</p>
      {kind === "video" ? <p className={styles.engineInfoNote}>{t("ai_generator_engine_info_settings_note")}</p> : null}
        </div>
      </div>
    </div>
  </dialog>;
}

export default function MediaEngineCreditControls(props: Props) {
  const t = useTranslations("media");
  const [allVideoEngines, setAllVideoEngines] = useState(false);
  const locale = useLocale();
  const id = useId();
  const [infoOpen, setInfoOpen] = useState(false);
  const [durationNotice, setDurationNotice] = useState("");
  const imageSelectable = (engine: AiMediaImageEngine) => isAiMediaImageModelCompatible({ engine, operation: props.operation ?? "generate", inspirationImagesCount: props.referenceCount, officialLogoIncluded: props.officialLogoIncluded });
  const imageCompatibilityReason = (engine: AiMediaImageEngine) => {
    const option = getAiMediaImageModel(engine);
    if (props.operation === "modify" && !option.supportsModify) return t("ai_generator_image_generation_only");
    if (props.officialLogoIncluded && !option.supportsReferences) return t("ai_generator_image_logo_unavailable");
    if (props.officialLogoIncluded && props.referenceCount > getAiMediaImageReferenceLimit(engine, true)) return t("ai_generator_image_logo_reference_limit", { count: getAiMediaImageReferenceLimit(engine, true) });
    if (props.referenceCount && !option.supportsReferences) return t("ai_generator_image_references_unavailable");
    if (props.referenceCount > option.maxReferenceImages) return t("ai_generator_model_reference_limit", { count: option.maxReferenceImages });
    return "";
  };
  const referenceDurationReason = (engine: AiMediaVideoEngine, resolution: AiMediaVideoResolution) => {
    const durations = availableDurationOptions(engine, resolution, props.videoMaxDurationSeconds ?? 30, props.automaticSceneMode, props.referenceCount);
    return t("ai_generator_model_reference_duration_available", { durations: [...new Set(durations.map(option => option.durationSeconds))]
      .map(seconds => t("ai_generator_duration_seconds", { seconds })).join(" / ") || t("ai_generator_model_unavailable_short") });
  };
  const videoCompatibilityReason = (engine: AiMediaVideoEngine, resolution = getAiMediaVideoModel(engine).defaultResolution, heygenVideoMode?: "cinematic") => {
    if (props.requiredVideoEngine && engine !== props.requiredVideoEngine) return props.requiredVideoEngineReason || "";
    if (props.allowedVideoEngines && !props.allowedVideoEngines.includes(engine)) return props.allowedVideoEnginesReason || "";
    if (props.unavailableVideoEngineReasons?.[engine]) return props.unavailableVideoEngineReasons[engine] || "";
    const variantReason = props.unavailableVideoVariantReasons?.[getMediaVideoVariantKey(engine, heygenVideoMode)];
    if (variantReason) return variantReason;
    if (heygenVideoMode === "cinematic" && !props.hasCharacterReferences) return t("ai_generator_heygen_cinematic_references");
    if (heygenVideoMode === "cinematic" && props.format !== "story" && props.format !== "landscape") return t("ai_generator_heygen_cinematic_settings");
    const option = getAiMediaVideoModelForCharacterVoice(engine, props.hasProvidedCharacterVoice, {heygenVideoMode});
    const referenceIssue = getAiMediaVideoReferenceCompatibilityIssue(engine, { inspirationImagesCount: props.referenceCount,
      hasProvidedCharacterVoice: props.hasProvidedCharacterVoice, providedCharacterVoicesCount: props.providedCharacterVoicesCount,
      durationSeconds: props.durationSeconds ?? 8, videoResolution: resolution, sceneMode: props.sceneMode ?? "single" });
    if (referenceIssue?.code === "AI_MEDIA_VIDEO_REFERENCE_DURATION_UNSUPPORTED") return referenceDurationReason(engine, resolution);
    if (referenceIssue?.code === "AI_MEDIA_VIDEO_VOICE_ENGINE_UNSUPPORTED") return t("ai_generator_character_voice_engine_required");
    if (referenceIssue?.code === "AI_MEDIA_VIDEO_CHARACTER_VOICE_COUNT_INVALID") return t("ai_generator_free_role_limit");
    if (props.referenceCount === 0 && !option.supportsTextToVideo) return t("ai_generator_model_photo_required");
    if (props.referenceCount > 0 && !option.supportsImageToVideo) return t("ai_generator_model_text_only");
    if (!isMediaVideoReferenceCompatible(engine, props.referenceCount, props.hasProvidedCharacterVoice, props.providedCharacterVoicesCount)) return t("ai_generator_model_reference_limit", { count: option.maxReferenceImages });
    if (!isMediaVideoBriefCompatible(engine, props.brief ?? "")) return t("ai_generator_engine_brief_too_long");
    return "";
  };
  const model = getAiMediaVideoModelForCharacterVoice(props.videoEngine, props.hasProvidedCharacterVoice, {heygenVideoMode: props.heygenVideoMode});
  const legacyHeygenSelection = props.videoEngine === "heygen-avatar" && !props.heygenVideoMode;
  const selectedResolution = getMediaVideoContextResolution(props.videoEngine, props.resolution,
    { format: props.format, heygenVideoMode: props.heygenVideoMode, teamVideoSpeechMode: props.videoAudioChoice?.teamVideoSpeechMode, hasCharacterReferences: props.hasCharacterReferences });
  const compatible = props.kind !== "video" || isMediaVideoReferenceCompatible(props.videoEngine, props.referenceCount, props.hasProvidedCharacterVoice, props.providedCharacterVoicesCount);
  const duration = props.durationSeconds ?? 8;
  const sceneMode = props.sceneMode ?? "single";
  const maximumDuration = props.videoMaxDurationSeconds ?? 30;
  const durationSceneOptions = availableDurationOptions(props.videoEngine, selectedResolution, maximumDuration, props.automaticSceneMode, props.referenceCount, props.heygenVideoMode);
  const displayedSceneMode = props.automaticSceneMode
    ? durationSceneOptions.find((option) => option.durationSeconds === duration)?.sceneMode ?? sceneMode
    : sceneMode;
  const referenceDurationUnsupported = getAiMediaVideoReferenceCompatibilityIssue(props.videoEngine, { inspirationImagesCount: props.referenceCount,
    durationSeconds: duration, videoResolution: selectedResolution, sceneMode })?.code === "AI_MEDIA_VIDEO_REFERENCE_DURATION_UNSUPPORTED";
  const changeDurationScene = props.onDurationSceneChange;
  useEffect(() => {
    if (props.kind !== "video" || !changeDurationScene || props.disabled || referenceDurationUnsupported) return;
    const options = availableDurationOptions(props.videoEngine, selectedResolution, maximumDuration, props.automaticSceneMode, props.referenceCount, props.heygenVideoMode);
    if (options.some((option) => option.durationSeconds === duration && option.sceneMode === sceneMode)) return;
    const next = closestDurationSceneOption(options, duration, sceneMode);
    if (next) changeDurationScene(next.durationSeconds, next.sceneMode);
  }, [props.kind, props.videoEngine, props.heygenVideoMode, selectedResolution, maximumDuration, duration, sceneMode, changeDurationScene, props.automaticSceneMode, props.disabled, props.referenceCount, referenceDurationUnsupported]);
  const choices = getMediaVideoEngineQualityChoices(props.hasProvidedCharacterVoice, props.videoAudioChoice, { format: props.format, heygenVideoMode: props.heygenVideoMode, hasCharacterReferences: props.hasCharacterReferences, includeHeygenCinematic: props.includeHeygenCinematic })
    .filter(choice => !props.hasProvidedCharacterVoice || !props.allowedVideoEngines || props.allowedVideoEngines.includes(choice.engine));
  const videoEngineAllowed = (engine: AiMediaVideoEngine) =>
    (!props.requiredVideoEngine || engine === props.requiredVideoEngine) &&
    (!props.allowedVideoEngines || props.allowedVideoEngines.includes(engine)) &&
    !props.unavailableVideoEngineReasons?.[engine];
  const pairSelectable = (engine: AiMediaVideoEngine, resolution: AiMediaVideoResolution, heygenVideoMode?: "cinematic") =>
    videoEngineAllowed(engine) && !props.unavailableVideoVariantReasons?.[getMediaVideoVariantKey(engine, heygenVideoMode)] &&
    choices.some(choice => choice.value === getMediaVideoChoiceValue(engine, resolution, heygenVideoMode) && choice.qualityCompatible) &&
    isMediaVideoReferenceCompatible(engine, props.referenceCount, props.hasProvidedCharacterVoice, props.providedCharacterVoicesCount, { durationSeconds: duration, videoResolution: resolution, sceneMode }) && isMediaVideoBriefCompatible(engine, props.brief ?? "");
  const replacementChoices = choices.filter(choice => choice.engine !== "heygen-avatar" || choice.heygenVideoMode === props.heygenVideoMode);
  const budgetReplacement = props.videoEngine === "heygen-avatar" && props.heygenVideoMode === "cinematic" ? undefined : props.resolution !== selectedResolution || getAiMediaVideoCreditRateLimitIssue(props.videoEngine, selectedResolution,
    { ...props.videoAudioChoice, hasProvidedCharacterVoice: props.hasProvidedCharacterVoice })
    ? replacementChoices.find(choice => choice.engine === props.videoEngine && choice.resolution === selectedResolution && pairSelectable(choice.engine, choice.resolution, choice.heygenVideoMode))
      ?? replacementChoices.find(choice => choice.engine === props.videoEngine && pairSelectable(choice.engine, choice.resolution, choice.heygenVideoMode))
      ?? replacementChoices.find(choice => choice.engine === "omni" && pairSelectable(choice.engine, choice.resolution, choice.heygenVideoMode))
      ?? replacementChoices.find(choice => pairSelectable(choice.engine, choice.resolution, choice.heygenVideoMode))
    : undefined;
  const replacementEngine = budgetReplacement?.engine;
  const replacementResolution = budgetReplacement?.resolution;
  const replacementMode = budgetReplacement?.heygenVideoMode;
  const { kind, disabled, videoEngine, onResolutionChange, onVideoEngineChange } = props;
  useEffect(() => {
    if (kind !== "video" || disabled || !replacementEngine || !replacementResolution) return;
    if (replacementEngine === videoEngine) onResolutionChange(replacementResolution);
    else if (replacementMode) onVideoEngineChange(replacementEngine, replacementResolution, replacementMode);
    else onVideoEngineChange(replacementEngine, replacementResolution);
  }, [kind, disabled, videoEngine, replacementEngine, replacementResolution, replacementMode, onResolutionChange, onVideoEngineChange]);
  const currentValue = getMediaVideoChoiceValue(props.videoEngine, selectedResolution, props.heygenVideoMode);
  const { shortlist, suggestion } = getMediaVideoShortlist(props.kind === "video" ? choices : [], currentValue,
    choice => pairSelectable(choice.engine, choice.resolution, choice.heygenVideoMode) &&
      availableDurationOptions(choice.engine, choice.resolution, maximumDuration, props.automaticSceneMode,
        props.referenceCount, choice.heygenVideoMode).some(option => option.durationSeconds === duration &&
          (props.automaticSceneMode || option.sceneMode === sceneMode)),
    { characters: Boolean(props.hasCharacterReferences), references: props.referenceCount, brief: props.brief });
  const compact = Boolean(suggestion && choices.length > 4 && shortlist.length < choices.length);
  const extraChoices = compact ? choices.filter(choice => !shortlist.includes(choice)) : choices;
  const videoGroups = [
    ...(compact ? [{ label: t("ai_generator_video_shortlist"), items: shortlist, hidden: false }] : []),
    ...[...new Set(extraChoices.map(choice => choice.family))].map(family => ({
      label: family, items: extraChoices.filter(choice => choice.family === family), hidden: compact && !allVideoEngines,
    })),
  ];
  const imageSuggestion = props.kind === "image" ? AI_MEDIA_IMAGE_MODELS.find(item => item.id === props.recommendation?.engine) : undefined;
  const selectDescription = imageSuggestion && props.recommendation
    ? t("ai_generator_model_recommendation", { model: imageSuggestion.label, reason: t(`ai_generator_model_recommendation_${props.recommendation.reason}`) })
    : suggestion && !legacyHeygenSelection ? `${t("ai_generator_model_recommended_short")} · ${suggestion.label} · ${suggestion.resolution}` : "";
  const referenceIssue = props.kind === "video" ? getAiMediaVideoReferenceCompatibilityIssue(props.videoEngine,
    { inspirationImagesCount: props.referenceCount, hasProvidedCharacterVoice: props.hasProvidedCharacterVoice, providedCharacterVoicesCount: props.providedCharacterVoicesCount }) : null;
  const referenceWarning = referenceIssue?.code === "AI_MEDIA_VIDEO_VOICE_ENGINE_UNSUPPORTED" ? t("ai_generator_character_voice_engine_required")
    : referenceIssue?.code === "AI_MEDIA_VIDEO_CHARACTER_VOICE_COUNT_INVALID" ? t("ai_generator_free_role_limit")
    : !compatible ? t(props.referenceCount === 0 && !model.supportsTextToVideo ? "ai_generator_model_photo_required"
      : !model.supportsImageToVideo ? "ai_generator_model_text_only" : "ai_generator_model_reference_limit", { count: model.maxReferenceImages }) : "";
  const engineWarning = typeof props.engineWarning === "string" ? props.engineWarning.trim() : props.kind === "image"
    ? imageCompatibilityReason(props.imageEngine) : warningMessages([
      legacyHeygenSelection && t("ai_generator_choose_engine"),
      props.requiredVideoEngine && props.videoEngine !== props.requiredVideoEngine && props.requiredVideoEngineReason,
      props.allowedVideoEngines && !props.allowedVideoEngines.includes(props.videoEngine) && props.allowedVideoEnginesReason,
      props.unavailableVideoEngineReasons?.[props.videoEngine], props.unavailableVideoVariantReasons?.[getMediaVideoVariantKey(props.videoEngine, props.heygenVideoMode)], referenceWarning,
      !isMediaVideoBriefCompatible(props.videoEngine, props.brief ?? "") && t("ai_generator_engine_brief_too_long"),
      !choices.some(choice => choice.value === getMediaVideoChoiceValue(props.videoEngine, selectedResolution, props.heygenVideoMode)) && t("ai_generator_model_unavailable_short"),
    ]);
  const durationWarning = typeof props.durationWarning === "string" ? props.durationWarning.trim()
    : props.kind === "video" && referenceDurationUnsupported ? referenceDurationReason(props.videoEngine, selectedResolution) : "";
  const engineWarningId = props.engineWarningId ?? `${id}-engine-warning`;
  const durationWarningId = props.durationWarningId ?? `${id}-duration-warning`;
  const selectVideoPair = (engine: AiMediaVideoEngine, resolution: AiMediaVideoResolution, heygenVideoMode?: "cinematic") => {
    if (!pairSelectable(engine, resolution, heygenVideoMode)) return;
    const options = availableDurationOptions(engine, resolution, maximumDuration, props.automaticSceneMode, props.referenceCount, heygenVideoMode);
    const next = closestDurationSceneOption(options, duration, sceneMode);
    if (next && (next.durationSeconds !== duration || next.sceneMode !== sceneMode)) {
      changeDurationScene?.(next.durationSeconds, next.sceneMode);
      setDurationNotice(props.automaticSceneMode
        ? t("ai_generator_duration_seconds", { seconds: next.durationSeconds })
        : t("ai_generator_duration_adjusted", { model: getAiMediaVideoModel(engine).label, seconds: next.durationSeconds, scenes: t(`ai_generator_free_scene_${next.sceneMode}`) }));
    } else setDurationNotice("");
    // The preference update is atomic; a second update based on stale state would restore the old engine.
    if (engine === props.videoEngine && engine !== "heygen-avatar") props.onResolutionChange(resolution);
    else if (heygenVideoMode) props.onVideoEngineChange(engine, resolution, heygenVideoMode);
    else props.onVideoEngineChange(engine, resolution);
  };
  return <><fieldset className={styles.controls} data-media-engine-controls data-kind={props.kind}>
    <legend className={styles.visuallyHidden}>{t("ai_generator_media_engine")}</legend>
    <div className={styles.engineField}>
    <div className={styles.engineLabel}><label htmlFor={`${id}-engine`}>{t(props.kind === "video" ? "ai_generator_engine_quality_label" : "ai_generator_media_engine_choice")}</label>{engineWarning ? <MediaGenerationWarning id={engineWarningId} target="engine" label={t(props.kind === "video" ? "ai_generator_engine_quality_label" : "ai_generator_media_engine_choice")} message={engineWarning} /> : null}<button type="button" className={styles.engineInfoTrigger} aria-label={t("ai_generator_engine_info_open")} title={t("ai_generator_engine_info_open")} aria-haspopup="dialog" aria-expanded={infoOpen} onClick={() => setInfoOpen(true)}><span aria-hidden="true">i</span></button>
      {compact ? <button type="button" className={styles.engineListToggle} aria-expanded={allVideoEngines}
        aria-controls={`${id}-engine`} disabled={props.disabled}
        onClick={() => setAllVideoEngines(value => !value)}>
        {t(allVideoEngines ? "ai_generator_video_shortlist" : "ai_generator_video_show_all")}
      </button> : null}
    </div>
    {props.kind === "video" ? <select id={`${id}-engine`} value={legacyHeygenSelection ? "" : getMediaVideoChoiceValue(props.videoEngine, selectedResolution, props.heygenVideoMode)} disabled={props.disabled} aria-invalid={Boolean(engineWarning) || undefined} aria-describedby={engineWarning ? engineWarningId : undefined} title={selectDescription || undefined} onChange={(event) => {
      const choice = choices.find((option) => option.value === event.target.value);
      const parsed = parseMediaVideoChoice(event.target.value);
      if (choice && parsed) selectVideoPair(parsed.engine, parsed.resolution, parsed.heygenVideoMode);
    }}>
      {!choices.some(option => option.value === getMediaVideoChoiceValue(props.videoEngine, selectedResolution, props.heygenVideoMode)) ? <option value={legacyHeygenSelection ? "" : getMediaVideoChoiceValue(props.videoEngine, selectedResolution, props.heygenVideoMode)} disabled>
        {legacyHeygenSelection ? t("ai_generator_choose_engine") : <>{model.label} · {selectedResolution} · {t("ai_generator_model_unavailable_short")}</>}
      </option> : null}
      {videoGroups.map(group => <optgroup key={group.label} label={group.label} hidden={group.hidden}>
        {group.items.map((option) => <option key={option.value} value={option.value} disabled={!pairSelectable(option.engine, option.resolution, option.heygenVideoMode)}>
          {option.label} · {option.resolution} · {t("ai_generator_model_credit_rate_short", { credits: new Intl.NumberFormat(locale).format(option.creditsPerSecond) })}
          {!pairSelectable(option.engine, option.resolution, option.heygenVideoMode) ? ` · ${videoCompatibilityReason(option.engine, option.resolution, option.heygenVideoMode)}` : ""}
          {suggestion?.value === option.value ? ` · ${t("ai_generator_model_recommended_short")}` : ""}
        </option>)}
      </optgroup>)}
    </select> : <select id={`${id}-engine`} value={props.imageEngine} disabled={props.disabled} aria-invalid={Boolean(engineWarning) || undefined} aria-describedby={engineWarning ? engineWarningId : undefined} onChange={(event) => { const engine = normalizeAiMediaImageEngine(event.target.value); if (engine && imageSelectable(engine)) props.onImageEngineChange(engine); }}>
      {AI_MEDIA_IMAGE_MODELS.map((option) => <option key={option.id} value={option.id} disabled={!imageSelectable(option.id)}>{option.label} · {t("ai_generator_model_image_credits", { credits: new Intl.NumberFormat(locale).format(getAiMediaImageBaseCredits(option.id, props.format)) })}{!imageSelectable(option.id) ? ` · ${imageCompatibilityReason(option.id)}` : ""}{props.recommendation?.engine === option.id ? ` · ${t("ai_generator_model_recommended_short")}` : ""}</option>)}
    </select>}
    </div>
    {props.kind === "video" ? <div className={styles.durationField}>
      <div className={styles.warningLabel}><label htmlFor={`${id}-duration`}>{props.durationLabel ?? t("ai_generator_free_duration_label")}</label>{durationWarning ? <MediaGenerationWarning id={durationWarningId} target="duration" label={props.durationLabel ?? t("ai_generator_free_duration_label")} message={durationWarning} /> : null}</div>
      <select id={`${id}-duration`} value={`${duration}:${displayedSceneMode}`} disabled={props.disabled} aria-invalid={Boolean(durationWarning) || undefined} aria-describedby={durationWarning ? durationWarningId : undefined} onChange={(event) => {
        const option = durationSceneOptions.find((candidate) => `${candidate.durationSeconds}:${candidate.sceneMode}` === event.target.value);
        if (option) { changeDurationScene?.(option.durationSeconds, option.sceneMode); setDurationNotice(""); }
      }}>
        {referenceDurationUnsupported ? <option value={`${duration}:${displayedSceneMode}`} disabled>{t("ai_generator_duration_seconds", { seconds: duration })} · {t("ai_generator_model_unavailable_short")}</option> : null}
        {durationSceneOptions.map((option) => <option key={`${option.durationSeconds}:${option.sceneMode}`} value={`${option.durationSeconds}:${option.sceneMode}`}>{t(props.automaticSceneMode ? "ai_generator_duration_seconds" : option.sceneMode === "single" ? "ai_generator_duration_scene_single" : "ai_generator_duration_scene_multi", { seconds: option.durationSeconds })}</option>)}
      </select>
      <span className={styles.visuallyHidden} role="status" aria-live="polite">{durationNotice}</span>
    </div> : null}
    {selectDescription ? <small className={styles.recommendation} title={selectDescription}>{selectDescription}</small> : null}
  </fieldset>{infoOpen ? <MediaEngineInfoModal kind={props.kind} activeEngine={props.kind === "video" ? props.videoEngine : props.imageEngine} heygenVideoMode={props.heygenVideoMode} includeHeygenCinematic={props.includeHeygenCinematic} format={props.format} videoMaxDurationSeconds={maximumDuration} hasProvidedCharacterVoice={props.hasProvidedCharacterVoice} hasCharacterReferences={props.hasCharacterReferences} videoAudioChoice={props.videoAudioChoice} onClose={() => setInfoOpen(false)} /> : null}</>;
}

/** Model, confirmed price and action stay together in every Studio path. */
export function MediaGenerationActions({ children }: { children: ReactNode }) {
  return <div className={styles.actions} data-media-generation-actions>{children}</div>;
}

export function MediaCreditQuoteSummary({ status, quota, warning, warningId }: { status: ReturnType<typeof useMediaCreditQuote>; quota: MediaGenerationQuota | null; warning?: string; warningId?: string }) {
  const t = useTranslations("media");
  const locale = useLocale();
  const id = useId();
  const credits = status.quote?.totalCredits ?? status.estimate?.totalCredits;
  const number = (value: number) => new Intl.NumberFormat(locale).format(value);
  const price = typeof credits === "number" ? t("ai_generator_credit_quantity", { credits: number(credits) }) : "—";
  const label = t(status.ready ? "ai_generator_credit_cost" : "ai_generator_credit_estimate");
  const message = typeof warning === "string" ? warning.trim() : warningMessages([
    status.error,
    status.insufficient && t("ai_generator_credit_insufficient"),
    quota?.creditsReady === false && t("ai_generator_credits_unavailable"),
  ]);
  return <div className={styles.quoteField}>
    <div className={styles.quoteLabel}><span className={styles.priceLabel}>{label}</span>{message ? <MediaGenerationWarning id={warningId ?? `${id}-credits-warning`} target="credits" label={label} message={message} /> : null}</div>
    <details className={styles.quote} data-media-credit-details data-confirmed={status.ready}>
    <summary aria-label={`${label} : ${price}`}>
      <span className={styles.priceValue} role="status" aria-live="polite" aria-busy={status.loading}>
        {price} <span aria-hidden="true">ⓘ</span>
      </span>
    </summary>
    <div className={styles.quoteDetails}>
    <h3 className={styles.quoteTitle}>{t("ai_generator_credit_info_title")}</h3>
    {(status.quote?.breakdown ?? status.estimate?.breakdown)?.map((line) => <div key={line.key} className={styles.breakdown}>
      <small>{t(`ai_generator_credit_line_${line.key}`)}</small><small>{t("ai_generator_credit_quantity", { credits: number(line.credits) })}</small>
    </div>)}
    {quota?.creditsReady === false ? <small>{t("ai_generator_credits_unavailable")}</small> : status.loading ? <small>{t("ai_generator_credit_quote_loading")}</small> : !status.ready ? <div><small>{status.error || t("ai_generator_credit_quote_error")}</small><button type="button" onClick={status.retry}>{t("ai_generator_credit_quote_retry")}</button></div> : <>
      {typeof status.remainingAfter === "number" ? <small className={styles.quoteBalance}>{t("ai_generator_credit_after", { credits: number(status.remainingAfter) })}</small> : null}
    </>}
    <section className={styles.quoteExplanation}>
      <h4>{t("ai_generator_credit_generation_title")}</h4>
      <p>{t("ai_generator_credit_result_variability")}</p>
      <p><strong>{t("ai_generator_credit_result_consumption")}</strong></p>
      <p className={styles.quoteProviderCost}>{t("ai_generator_credit_provider_cost")}</p>
    </section>
    <section className={`${styles.quoteExplanation} ${styles.quoteFailure}`}>
      <h4>{t("ai_generator_credit_failure_title")}</h4>
      <p>{t("ai_generator_credit_charge_hint")}</p>
    </section>
    </div>
  </details></div>;
}

/** Read-only historical cost: no new estimate, remaining-balance forecast or retry action. */
export function MediaRecoveredCreditSummary({ creditsUsed }: { creditsUsed?: number | null }) {
  const t = useTranslations("media");
  const locale = useLocale();
  if (typeof creditsUsed !== "number" || !Number.isSafeInteger(creditsUsed) || creditsUsed < 0) return null;
  return <div className={styles.quote} data-media-recovered-credit-cost role="status">
    <span className={styles.priceLabel}>{t("ai_generator_credit_cost")}</span>{" "}
    <span className={styles.priceValue}>{t("ai_generator_credit_quantity", { credits: new Intl.NumberFormat(locale).format(creditsUsed) })}</span>
  </div>;
}
