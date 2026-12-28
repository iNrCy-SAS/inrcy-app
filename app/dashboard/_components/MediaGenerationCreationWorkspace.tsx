"use client";
import usePaidMediaAction from "../_hooks/usePaidMediaAction";
import MediaLibraryVideo from "../mediatheque/MediaLibraryVideo";

import Image from "next/image";
import { useTranslations } from "next-intl";
import { useCallback, useId, useState, type ReactNode } from "react";
import type {
  MediaGenerationFormat,
  MediaGenerationKind,
  MediaGenerationResult,
} from "@/app/dashboard/_hooks/useMediaGeneration";
import { resolveAiMediaPreviewFormat } from "@/lib/aiMediaGenerationContracts";
import { AI_MEDIA_VIDEO_MODELS, AI_MEDIA_HEYGEN_CINEMATIC_AVATAR_MODEL } from "@/lib/aiMediaModelCatalog";
import { useMediaResultReveal } from "@/app/dashboard/_hooks/useMediaResultReveal";
import { useInrAssistantLocalInterface } from "../_hooks/useInrAssistantLocalInterface";
import { getActiveBrowserUserId } from "@/lib/browserAccountCache";
import { MediaGenerationActions } from "./MediaEngineCreditControls";
import DashboardMobileSelect from "./DashboardMobileSelect";
import MediaResultViewer from "./MediaResultViewer";
import styles from "./MediaGenerator.module.css";
import editorStyles from "./MediaGenerationCreationWorkspace.module.css";

type RegenerationConsent = {
  id: string;
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
};

type Props = {
  accountId?: string | null;
  variant?: "full" | "embedded";
  creationStarted?: boolean;
  generationInProgress?: boolean;
  cancellationPending?: boolean;
  recoveryPending?: boolean;
  recoveryChecking?: boolean;
  canPauseRecovery?: boolean;
  handleRetryRecovery?: () => void | Promise<void>;
  handlePauseRecovery?: () => void;
  kind: MediaGenerationKind;
  format: MediaGenerationFormat;
  durationSeconds: number;
  origin?: string;
  creationMode?: "guided" | "free";
  progress: number;
  operationLocked: boolean;
  finishing: boolean;
  generationResult: MediaGenerationResult | null;
  generationCancellable: boolean;
  cancelConfirmationOpen: boolean;
  setCancelConfirmationOpen: (open: boolean) => void;
  handleRequestGenerationStop: () => void;
  handleConfirmGenerationStop: () => void;
  handleConfirm: () => void | Promise<void>;
  handleSaveToLibrary?: () => void | Promise<void>;
  handleGenerate: () => void | Promise<void>;
  handleEditCriteria: () => void | Promise<void>;
  criteriaEditorState?: { activeTab: string; targetTab: string; ready: boolean };
  handleReset?: () => void;
  disabled: boolean;
  acceptMode: "library" | "insert";
  savingToLibrary?: boolean;
  actionError?: string;
  error?: string;
  originChangedNotice?: boolean;
  identityTeam?: boolean;
  referenceCinematicRequested?: boolean;
  editLabel?: string;
  overlay?: ReactNode;
  regenerationConsents?: RegenerationConsent[];
  creditSummary?: ReactNode;
  engineControls?: ReactNode;
};

export function MediaGenerationSettingsTabs({ idPrefix, tabs, activeTab, onChange }: { idPrefix: string; tabs: readonly { id: string; label: string; warning?: boolean | string }[]; activeTab: string; onChange: (id: string) => void }) {
  const t = useTranslations("media");
  const activeWarning = tabs.find((tab) => tab.id === activeTab)?.warning;
  return <>
    <div className={editorStyles.mobileSettingsNavigation}>
      <DashboardMobileSelect
        value={activeTab}
        options={tabs.map((tab) => ({ value: tab.id, label: `${tab.warning ? "⚠︎ " : ""}${tab.label}` }))}
        onChange={onChange}
        ariaLabel={t("ai_generator_editor_settings_label")}
        controls={`${idPrefix}-panel-${activeTab}`}
        describedBy={activeWarning ? `${idPrefix}-mobile-warning` : undefined}
      />
      {activeWarning ? <p id={`${idPrefix}-mobile-warning`} className={editorStyles.mobileWarning} role="status">
        {typeof activeWarning === "string" ? activeWarning : t("ai_generator_editor_criteria_incomplete")}
      </p> : null}
    </div>
    <div className={editorStyles.tabs} role="tablist" aria-label={t("ai_generator_editor_settings_label")}>
    {tabs.map((tab, index) => <button key={tab.id} type="button" role="tab" id={`${idPrefix}-tab-${tab.id}`} aria-controls={`${idPrefix}-panel-${tab.id}`} aria-label={tab.label} aria-describedby={tab.warning ? `${idPrefix}-warning-${tab.id}` : undefined} title={tab.warning ? (typeof tab.warning === "string" ? tab.warning : t("ai_generator_editor_criteria_incomplete")) : undefined} aria-selected={activeTab === tab.id} tabIndex={activeTab === tab.id ? 0 : -1} onClick={() => onChange(tab.id)} onKeyDown={(event) => {
      const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : event.key === "ArrowRight" ? (index + 1) % tabs.length : event.key === "ArrowLeft" ? (index - 1 + tabs.length) % tabs.length : null;
      if (next === null) return;
      event.preventDefault(); onChange(tabs[next].id);
      document.getElementById(`${idPrefix}-tab-${tabs[next].id}`)?.focus();
    }}><span>{tab.label}</span>{tab.warning && <>
      <span className={editorStyles.tabWarning} aria-hidden="true">⚠︎</span>
      <span id={`${idPrefix}-warning-${tab.id}`} className={editorStyles.warningDescription}>{(typeof tab.warning === "string" ? tab.warning : t("ai_generator_editor_criteria_incomplete"))}</span>
    </>}</button>)}
  </div></>;
}

const FORMATS: Array<{ id: MediaGenerationFormat; ratio: string }> = [
  { id: "square", ratio: "1:1" },
  { id: "portrait", ratio: "4:5" },
  { id: "story", ratio: "9:16" },
  { id: "landscape", ratio: "16:9" },
];

function RegenerationAuthorization({
  consents,
  disabled,
}: {
  consents?: RegenerationConsent[];
  disabled: boolean;
}) {
  const t = useTranslations("media");
  if (!consents?.length) return null;
  return (
    <fieldset className={styles.regenerationConsent} disabled={disabled}>
      <legend>{t("ai_generator_footer_consent_title")}</legend>
      {consents.map((consent) => (
        <label className={styles.regenerationConsentOption} key={consent.id}>
          <input
            type="checkbox"
            checked={consent.checked}
            onChange={(event) => consent.onChange(event.target.checked)}
          />
          <span>{consent.label}</span>
        </label>
      ))}
    </fieldset>
  );
}

/** Retry only the authenticated preview endpoint, never an expired provider URL. */
function GeneratedMediaPreview({ item, alt }: { item: MediaGenerationResult["item"]; alt: string }) {
  const t = useTranslations("media");
  const [reload, setReload] = useState(0);
  const source = item.signed_url || "";
  if (item.media_type === "video") {
    return <MediaLibraryVideo src={source} controls playsInline preload="metadata"
      unavailableLabel={t("apercu_indisponible_d0ce704a")}
      style={{ position: "absolute", inset: 0, width: "100%", height: "100%", minWidth: 0, minHeight: 0,
        objectFit: "contain", objectPosition: "center", background: "#000" }} />;
  }
  const renewable = source.startsWith("/api/media-generation/drafts/");
  const src = reload && renewable ? `${source}${source.includes("?") ? "&" : "?"}previewRetry=${reload}` : source;
  const retry = () => { if (renewable && reload < 1) setReload(reload + 1); };
  return <Image src={src} fill unoptimized sizes="(max-width: 760px) 100vw, 70vw" onError={retry}
      style={{ objectFit: "contain", objectPosition: "center" }} alt={alt} />;
}

/** Presentation only: both creation paths retain their own requests and lifecycle. */
export default function MediaGenerationCreationWorkspace({
  accountId,
  variant = "full",
  creationStarted = true,
  generationInProgress,
  cancellationPending = false,
  recoveryPending = false,
  recoveryChecking = false,
  canPauseRecovery = false,
  handleRetryRecovery,
  handlePauseRecovery,
  kind,
  format,
  durationSeconds,
  origin,
  creationMode = "guided",
  progress,
  operationLocked,
  finishing,
  generationResult,
  generationCancellable,
  cancelConfirmationOpen,
  setCancelConfirmationOpen,
  handleRequestGenerationStop,
  handleConfirmGenerationStop,
  handleConfirm,
  handleSaveToLibrary,
  handleGenerate,
  creditSummary,
  engineControls,
  handleEditCriteria,
  criteriaEditorState,
  handleReset,
  disabled,
  acceptMode,
  savingToLibrary = false,
  actionError,
  error,
  originChangedNotice,
  identityTeam = false,
  referenceCinematicRequested = false,
  editLabel,
  overlay,
  regenerationConsents,
}: Props) {
  const { paidActionsLocked, subscriptionLabel, openSubscription } = usePaidMediaAction();
  const t = useTranslations("media");
  const instanceId = useId();
  const [expandedResult, setExpandedResult] = useState<string | null>(null);
  const closeExpandedResult = useCallback(() => setExpandedResult(null), []);
  const resultKey = generationResult ? `${accountId}:${generationResult.item.id}` : null;
  const embedded = variant === "embedded";
  const rendering = generationInProgress ?? operationLocked;
  const recoveryActive = recoveryPending || recoveryChecking;
  const { reviewRef, headingRef } = useMediaResultReveal({
    accountId,
    running: rendering,
    resultId: generationResult?.item.id,
    resultAccountId: generationResult?.quota?.accountId,
  });
  const creationError = actionError || error;
  const showCreationError = !recoveryActive && !rendering && !generationResult &&
    (embedded ? Boolean(creationError) : creationStarted);
  const previewKind = generationResult?.item.media_type ?? kind;
  const cinematicAvatarResult = previewKind === "video" && generationResult?.item.heygen_video_mode === "cinematic";
  const resultVideoEngine = cinematicAvatarResult ? "heygen-avatar" : generationResult?.videoEngineResult ?? null;
  const resultVideoModel = cinematicAvatarResult ? AI_MEDIA_HEYGEN_CINEMATIC_AVATAR_MODEL
    : AI_MEDIA_VIDEO_MODELS.find(model => model.id === resultVideoEngine);
  const resultPreviewFormat = generationResult
    ? resolveAiMediaPreviewFormat({
        width: generationResult.item.width,
        height: generationResult.item.height,
        fallback: generationResult.format,
      })
    : format;
  const resultSavedToLibrary = Boolean(generationResult && !generationResult.draft);
  const actualDuration = generationResult?.item.duration_seconds;
  const showAvatarDuration = previewKind === "video" && generationResult?.videoEngineResult === "heygen-avatar" &&
    typeof actualDuration === "number" && Number.isFinite(actualDuration) && actualDuration > 0;
  const estimatedDuration = generationResult?.estimatedDurationSeconds;
  const actualDurationLabel = showAvatarDuration
    ? t("ai_generator_duration_actual", { seconds: Math.round(actualDuration * 100) / 100 }) : "";
  const estimatedDurationLabel = showAvatarDuration && typeof estimatedDuration === "number" && Number.isSafeInteger(estimatedDuration) && estimatedDuration > 0
    ? t("ai_generator_duration_estimated_at_launch", { seconds: estimatedDuration }) : "";
  const previewTitle = generationResult?.item.title || t("ai_generator_preview_alt");
  const expandedPreviewTitle = [previewTitle, actualDurationLabel, estimatedDurationLabel].filter(Boolean).join(" · ");
  useInrAssistantLocalInterface("studio_workspace", { expandedResult, resultKey, cancelConfirmationOpen, criteriaEditorState }, {
    ...(!operationLocked && resultKey && generationResult?.item.signed_url ? { open: {
      invoke: () => { reviewRef.current?.querySelector("video")?.pause(); setExpandedResult(resultKey); },
      matches: (snapshot: unknown) => !!snapshot && typeof snapshot === "object" && (snapshot as { expandedResult?: string }).expandedResult === resultKey,
    } } : {}),
    ...(cancelConfirmationOpen && generationCancellable ? { close: {
      invoke: () => setCancelConfirmationOpen(false),
      matches: (snapshot: unknown) => !!snapshot && typeof snapshot === "object" && (snapshot as { cancelConfirmationOpen?: boolean }).cancelConfirmationOpen === false,
    } } : {}),
    ...(!operationLocked && criteriaEditorState ? { select: {
      invoke: async (value: string | null) => { if (value !== "edit_criteria") throw new Error("studio_workspace_unavailable"); await handleEditCriteria(); },
      matches: (snapshot: unknown, value: string | null) => {
        if (value !== "edit_criteria" || !snapshot || typeof snapshot !== "object") return false;
        const current = (snapshot as { criteriaEditorState?: { activeTab: string; targetTab: string; ready: boolean } }).criteriaEditorState;
        return current?.ready === true && current.activeTab === current.targetTab;
      },
    } } : {}),
  }, (!accountId || accountId === getActiveBrowserUserId()) && ((!operationLocked && (!!criteriaEditorState || !!resultKey && !!generationResult?.item.signed_url)) || (cancelConfirmationOpen && generationCancellable)));
  const progressLabel =
    progress >= 99
      ? t("ai_generator_stage_patience")
      : progress < 18
      ? t(
          creationMode === "free"
            ? "ai_generator_stage_brief"
            : "ai_generator_stage_profile"
        )
      : progress < 42
      ? t(
          creationMode === "free"
            ? "ai_generator_stage_brief"
            : "ai_generator_stage_brand"
        )
      : progress < 72
      ? t(
          kind === "video"
            ? identityTeam
              ? "ai_generator_stage_team_composition"
              : "ai_generator_stage_storyboard"
            : "ai_generator_stage_image"
        )
      : t(
          kind === "video"
            ? referenceCinematicRequested
              ? "ai_generator_stage_team_animation"
              : "ai_generator_stage_render"
            : "ai_generator_stage_finish"
        );

  return (
    <div
      className={embedded ? `${styles.creationWorkspace} ${editorStyles.embedded}` : styles.creationWorkspace}
      data-origin={origin}
      data-media-kind={previewKind}
      data-creation-mode={creationMode}
      data-media-creation-stage={
        generationResult ? "result" : recoveryActive ? "recovery" : rendering ? "progress" : showCreationError ? "error" : "idle"
      }
    >
      <div className={styles.creationBackdrop} aria-hidden="true">
        <span />
        <span />
        <span />
      </div>

      {overlay}

      {recoveryActive && !generationResult ? <section className={editorStyles.recoveryPanel} data-media-recovery-panel aria-labelledby={`${instanceId}-recovery-title`}>
        <h3 id={`${instanceId}-recovery-title`}>{t(cancellationPending ? "ai_generator_editor_stop_pending" : recoveryChecking ? "ai_generator_recovery_checking" : "ai_generator_recovery_title")}</h3>
        {!cancellationPending ? <p role="status" aria-live="polite">{t("ai_generator_recovery_continue")}</p> : null}
        <div className={editorStyles.recoveryPanelActions}>
          <button type="button" onClick={() => { void handleRetryRecovery?.(); }} disabled={recoveryChecking || operationLocked || !handleRetryRecovery} data-media-recovery-check>
            {t("ai_generator_recovery_check")}
          </button>
          <button type="button" onClick={handlePauseRecovery} disabled={cancellationPending || !canPauseRecovery || !handlePauseRecovery} data-media-recovery-pause>
            {t("ai_generator_recovery_pause")}
          </button>
        </div>
        <p className={editorStyles.recoveryExplanation}>{t("ai_generator_recovery_generation_blocked")}</p>
        {creationError ? <p className={editorStyles.recoveryError} role="status">{creationError}</p> : null}
      </section> : null}

      {!recoveryActive && !generationResult && !rendering && !showCreationError ? <div className={editorStyles.idle}>
        <span className={editorStyles.idleIcon} aria-hidden="true">✦</span>
        <p className={styles.creationEyebrow}>iNr’Studio</p>
        <h3>{t("ai_generator_editor_preview_title")}</h3>
        <p>{t("ai_generator_editor_preview_hint")}</p>
      </div> : null}

      {rendering && !recoveryActive && !generationResult ? (
        <div
          className={styles.creationProgress}
          role="status"
          aria-live="polite"
        >
          <div className={styles.orbit} aria-hidden="true">
            <span>✦</span>
          </div>
          <p className={styles.creationEyebrow}>
            {t("ai_generator_creation_eyebrow")}
          </p>
          <h3>{cancellationPending ? t("ai_generator_editor_stop_pending") : kind === "video" ? t("ai_generator_generating") : progressLabel}</h3>
          <p>
            {t(
              kind === "video" || creationMode === "free"
                ? "ai_generator_free_progress_hint"
                : "ai_generator_image_creation_detail",
              { duration: durationSeconds }
            )}
          </p>
          <div className={styles.largeProgressTrack} aria-hidden="true">
            <span style={{ width: `${Math.max(4, progress)}%` }} />
          </div>
          <strong>{kind === "video" ? "≈ " : ""}{progress} %</strong>
          <small>{t("ai_generator_keep_open")}</small>
          <div className={styles.stopGenerationSlot}>
            {generationCancellable && !embedded ? (
              <button
                type="button"
                className={styles.stopGenerationButton}
                onClick={handleRequestGenerationStop}
              >
                {t("ai_generator_stop_generation")}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {cancelConfirmationOpen && generationCancellable ? (
        <div className={styles.cancelGenerationBackdrop}>
          <div
            className={styles.cancelGenerationDialog}
            role="alertdialog"
            aria-modal="true"
            aria-labelledby={`${instanceId}-cancel-title`}
            aria-describedby={`${instanceId}-cancel-description`}
          >
            <span aria-hidden="true">!</span>
            <h3 id={`${instanceId}-cancel-title`}>
              {t("ai_generator_stop_confirm_title")}
            </h3>
            <p id={`${instanceId}-cancel-description`}>
              {t("ai_generator_stop_confirm_description")}
            </p>
            <p className={styles.cancelGenerationWarning}>
              {t("ai_generator_stop_confirm_cost_warning")}
            </p>
            <div>
              <button
                type="button"
                className={styles.keepGeneratingButton}
                onClick={() => setCancelConfirmationOpen(false)}
              >
                {t("ai_generator_stop_confirm_continue")}
              </button>
              <button
                type="button"
                className={styles.confirmStopButton}
                onClick={handleConfirmGenerationStop}
              >
                {t("ai_generator_stop_confirm_action")}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {generationResult ? (
        <div ref={reviewRef} className={styles.reviewWorkspace} data-media-review>
          <div className={styles.reviewHeading} data-media-review-heading>
            <div>
              <p>{t("ai_generator_ready")}</p>
              <h3 ref={headingRef} tabIndex={-1} className={editorStyles.resultHeading}>
                {t(
                  previewKind === "video"
                    ? "ai_generator_video_ready_title"
                    : "ai_generator_image_ready_title"
                )}
              </h3>
              {showAvatarDuration ? <div className={editorStyles.resultDuration} data-media-result-duration>
                <span data-media-actual-duration={actualDuration}>{actualDurationLabel}</span>
                {estimatedDurationLabel ? <span data-media-estimated-duration={estimatedDuration}>{estimatedDurationLabel}</span> : null}
              </div> : null}
              {previewKind === "video" && generationResult.item.finishing_unavailable === true ? (
                <p className={styles.finishingNotice} role="status" data-media-finishing-warning>
                  {t("ai_generator_finishing_unavailable")}
                </p>
              ) : null}
              {previewKind === "video" && generationResult.item.speech_review_recommended === true ? (
                <p className={styles.speechReviewNotice} role="status" data-media-speech-review-warning>
                  <span aria-hidden="true">⚠ </span>{t("ai_generator_speech_review_warning")}
                </p>
              ) : null}
            </div>
            <div className={styles.reviewBadges}>
              {generationResult.item.signed_url ? <button type="button" className={editorStyles.expandButton}
                aria-label={t("agrandir_le_media_55f536e4")} title={t("agrandir_le_media_55f536e4")} aria-haspopup="dialog"
                onClick={() => { reviewRef.current?.querySelector("video")?.pause(); setExpandedResult(resultKey); }}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>
              </button> : null}
              <span>
                {
                  FORMATS.find((item) => item.id === resultPreviewFormat)
                    ?.ratio
                }
              </span>
              {previewKind === "video" && resultVideoEngine ? (
                <span
                  className={styles.engineResultBadge}
                  data-fallback={resultVideoEngine.includes(
                    "fallback"
                  )}
                >
                  {resultVideoModel
                    ? t("ai_generator_generated_model", { model: resultVideoModel.label })
                    : t(`ai_generator_video_engine_result_${resultVideoEngine}`)}
                </span>
              ) : null}
            </div>
          </div>
          <div className={styles.previewViewport} data-media-preview>
            <div
              className={styles.previewFrame}
              data-format={resultPreviewFormat}
              style={{ position: "relative" }}
            >
              {generationResult.item.signed_url ? (
                <GeneratedMediaPreview key={`${generationResult.item.id}:${generationResult.item.signed_url}`}
                  item={generationResult.item} alt={generationResult.item.title || t("ai_generator_preview_alt")} />
              ) : (
                <span>{t("apercu_indisponible_d0ce704a")}</span>
              )}
            </div>
          </div>
          {expandedResult && expandedResult === resultKey && generationResult.item.signed_url ?
            <MediaResultViewer accountId={accountId} title={expandedPreviewTitle}
              video={previewKind === "video"} onClose={closeExpandedResult}>
              <GeneratedMediaPreview key={`${generationResult.item.id}:${generationResult.item.signed_url}`}
                item={generationResult.item} alt={generationResult.item.title || t("ai_generator_preview_alt")} />
            </MediaResultViewer> : null}
          <div className={styles.savedStatus} role="status" data-media-saved-status>
            <span aria-hidden="true">✓</span>
            {resultSavedToLibrary
              ? t("ai_generator_saved_to_library")
              : t("ai_generator_saved_automatically")}
          </div>
          <div className={styles.resultActions} data-media-result-actions>
            {!embedded ? <RegenerationAuthorization
              consents={regenerationConsents}
              disabled={operationLocked}
            /> : null}
            <button
              type="button"
              className={styles.confirmButton}
              onClick={() => void handleConfirm()}
              disabled={operationLocked}
            >
              {finishing
                ? t(
                    acceptMode === "insert"
                      ? "ai_generator_inserting"
                      : "ai_generator_finishing_library"
                  )
                : t(
                    acceptMode === "insert"
                      ? "ai_generator_confirm_insert"
                      : "ai_generator_open_library"
                  )}
            </button>
            {acceptMode === "insert" && handleSaveToLibrary ? (
              <button
                type="button"
                className={styles.saveToLibraryButton}
                onClick={() => void handleSaveToLibrary()}
                disabled={operationLocked || resultSavedToLibrary}
              >
                {savingToLibrary
                  ? t("ai_generator_finishing_library")
                  : resultSavedToLibrary
                  ? `✓ ${t("ai_generator_saved_to_library")}`
                  : t("ai_generator_open_library")}
              </button>
            ) : null}
            {!embedded ? <MediaGenerationActions>
            {engineControls}
            {creditSummary}
            </MediaGenerationActions> : null}
            <button
              type="button"
              className={styles.editButton}
              onClick={() => void handleEditCriteria()}
              disabled={operationLocked}
            >
              {editLabel || t("ai_generator_edit_criteria")}
            </button>
            <button
              type="button"
              className={styles.regenerateButton}
              onClick={() => { if (paidActionsLocked) openSubscription(); else void handleGenerate(); }}
              disabled={paidActionsLocked ? operationLocked : disabled || operationLocked}
              style={paidActionsLocked ? { filter: "grayscale(1)", opacity: 0.55 } : undefined}
              title={paidActionsLocked ? subscriptionLabel : undefined}
              data-media-regenerate
            >
              ↻ {t("ai_generator_regenerate")}
            </button>
            {handleReset ? <button type="button" className={styles.editButton}
              onClick={handleReset} disabled={operationLocked} data-media-reset>
              ↺ {t("ai_generator_workspace_reset_action")}
            </button> : null}
          </div>
        </div>
      ) : null}

      {showCreationError ? (
        <div className={styles.creationErrorPanel} role={recoveryPending ? "status" : "alert"}>
          <span aria-hidden="true">!</span>
          <h3>{t(recoveryPending ? "ai_generator_editor_recover" : "ai_generator_creation_failed_title")}</h3>
          <p>{creationError || t("ai_generator_error")}</p>
          {!embedded ? <RegenerationAuthorization
            consents={regenerationConsents}
            disabled={operationLocked}
          /> : null}
          <div>
            {!embedded ? <MediaGenerationActions>
            {engineControls}
            {creditSummary}
            <button
              type="button"
              onClick={() => { if (paidActionsLocked) openSubscription(); else void handleGenerate(); }}
              disabled={paidActionsLocked ? operationLocked : disabled}
              style={paidActionsLocked ? { filter: "grayscale(1)", opacity: 0.55 } : undefined}
              title={paidActionsLocked ? subscriptionLabel : undefined}
            >
              {t("ai_generator_retry")}
            </button>
            </MediaGenerationActions> : null}
            <button type="button" onClick={() => void handleEditCriteria()}>
              {editLabel || t("ai_generator_edit_criteria")}
            </button>
            {handleReset ? <button type="button" className={styles.editButton}
              onClick={handleReset} disabled={operationLocked} data-media-reset>
              ↺ {t("ai_generator_workspace_reset_action")}
            </button> : null}
          </div>
        </div>
      ) : null}

      {creationError && generationResult ? (
        <div className={styles.error} role="alert">
          {creationError}
        </div>
      ) : null}
      {originChangedNotice ? (
        <div className={styles.warning} role="status">
          {t("ai_generator_origin_changed")}
        </div>
      ) : null}
    </div>
  );
}
