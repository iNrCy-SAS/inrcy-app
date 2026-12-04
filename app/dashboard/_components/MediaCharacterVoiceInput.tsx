"use client";
import { getClientUserFacingErrorMessage as getSafeClientErrorMessage } from "@/lib/userFacingErrors";

import { useEffect, useId, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import usePaidMediaAction from "../_hooks/usePaidMediaAction";
import { AI_MEDIA_CHARACTER_VOICE_MIN_SECONDS, AI_MEDIA_CHARACTER_VOICE_MAX_SECONDS, type AiMediaCharacterVoiceSample } from "@/lib/aiMediaCharacterVoices";
import { deleteCharacterVoiceSample, getCharacterVoicePreviewUrl, isCharacterVoiceUploadFileAllowed } from "@/lib/aiMediaCharacterVoiceClient";
import { ACTIVE_INRCY_ACCOUNT_EVENT } from "@/lib/multicompte/constants";
import { beginCharacterVoiceRecording, CharacterVoiceRecorderUnavailableError, type CharacterVoiceRecording, type CharacterVoiceRecorderSession } from "@/lib/aiMediaCharacterVoiceRecorderClient";
import styles from "./MediaCharacterVoiceInput.module.css";
import MediaCharacterVoiceLibraryPicker from "./MediaCharacterVoiceLibraryPicker";

type Props = {
  context?: "character" | "narration";
  active?: boolean;
  hideModeControl?: boolean;
  compact?: boolean;
  mode?: "ai" | "provided";
  sample?: AiMediaCharacterVoiceSample;
  disabled: boolean;
  onModeChange: (mode: "ai" | "provided") => void;
  onSampleChange: (sample: AiMediaCharacterVoiceSample | undefined) => void;
  onBusyChange: (busy: boolean) => void;
};
type RecordingState = "closed" | "idle" | "starting" | "recording" | "preview";

export default function MediaCharacterVoiceInput({ context = "character", active = true, hideModeControl = false, compact = false, mode = "ai", sample, disabled, onModeChange, onSampleChange, onBusyChange }: Props) {
  const t = useTranslations("media");
  const { paidActionsLocked, subscriptionLabel, openSubscription } = usePaidMediaAction();
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const sampleAudioRef = useRef<HTMLAudioElement>(null);
  const infoRef = useRef<HTMLDivElement>(null);
  const infoFocusDismissedRef = useRef(false);
  const uploadRef = useRef<AbortController | null>(null);
  const recorderRef = useRef<CharacterVoiceRecorderSession | null>(null);
  const previewUrlRef = useRef("");
  const ownsBusyRef = useRef(false);
  const [uploading, setUploading] = useState(false);
  const [recordingState, setRecordingState] = useState<RecordingState>("closed");
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [recording, setRecording] = useState<CharacterVoiceRecording | null>(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [error, setError] = useState("");
  const [libraryOpen, setLibraryOpen] = useState(false);
  const locallyBusy = libraryOpen || uploading || recordingState === "starting" || recordingState === "recording" || recordingState === "preview";
  const externallyLocked = disabled && !locallyBusy;
  const recordingOpen = recordingState !== "closed";
  useEffect(() => {
    const audio = sampleAudioRef.current;
    if (!active) audio?.pause();
    return () => audio?.pause();
  }, [active, sample?.path, recordingOpen]);

  const setBusy = (busy: boolean) => {
    if (!busy && !ownsBusyRef.current) return;
    ownsBusyRef.current = busy;
    onBusyChange(busy);
  };
  const clearPreview = () => {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    previewUrlRef.current = ""; setPreviewUrl(""); setRecording(null);
  };
  const cancelRecording = () => {
    recorderRef.current?.cancel(); recorderRef.current = null;
    clearPreview(); setRecordingState("closed"); setElapsedSeconds(0); setBusy(false);
  };

  useEffect(() => {
    const cancel = () => {
      uploadRef.current?.abort(); uploadRef.current = null;
      recorderRef.current?.cancel(); recorderRef.current = null;
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = "";
      if (ownsBusyRef.current) onBusyChange(false);
      ownsBusyRef.current = false;
    };
    const onAccountChange = () => {
      cancel(); setLibraryOpen(false); setRecordingState("closed"); setPreviewUrl(""); setRecording(null); setUploading(false); setError("");
    };
    window.addEventListener(ACTIVE_INRCY_ACCOUNT_EVENT, onAccountChange);
    return () => { window.removeEventListener(ACTIVE_INRCY_ACCOUNT_EVENT, onAccountChange); cancel(); };
  }, [onBusyChange]);

  const uploadSample = async (file: File, source: "import" | "recording" = "import") => {
    if (paidActionsLocked) { openSubscription(); return; }
    if (uploadRef.current || externallyLocked) return;
    if (source === "import" && !isCharacterVoiceUploadFileAllowed(file)) { setError(t("ai_generator_character_voice_file_error")); return; }
    const controller = new AbortController(); uploadRef.current = controller;
    setError(""); setUploading(true); setBusy(true);
    try {
      const form = new FormData(); form.append("file", file);
      if (source === "recording") form.append("source", "recording");
      const response = await fetch("/api/media-generation/voice-reference", {
        method: "POST", credentials: "include", cache: "no-store", body: form, signal: controller.signal,
      });
      const body = await response.json().catch(() => null);
      if (controller.signal.aborted) {
        if (body?.ok && body.sample?.path) void deleteCharacterVoiceSample(body.sample);
        return;
      }
      if (!response.ok || body?.ok !== true || !body.sample?.path) throw new Error(getSafeClientErrorMessage(body, t("ai_generator_character_voice_upload_error")));
      onSampleChange(body.sample as AiMediaCharacterVoiceSample);
      clearPreview(); setRecordingState("closed");
    } catch (caught) {
      if (!controller.signal.aborted) setError(getSafeClientErrorMessage(caught, t("ai_generator_character_voice_upload_error")));
    } finally {
      if (uploadRef.current === controller) {
        uploadRef.current = null; setUploading(false);
        // Keep an unsaved recording open after an upload failure for a retry.
        setBusy(source === "recording" && Boolean(previewUrlRef.current));
      }
    }
  };

  const selectLibrarySample = async (mediaLibraryId: string) => {
    if (paidActionsLocked) { setLibraryOpen(false); setBusy(false); openSubscription(); return; }
    if (uploadRef.current) return;
    const controller = new AbortController(); uploadRef.current = controller;
    setLibraryOpen(false); setUploading(true); setBusy(true); setError("");
    try {
      const response = await fetch("/api/media-generation/voice-reference", {
        method: "POST", credentials: "include", cache: "no-store", signal: controller.signal,
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mediaLibraryId }),
      });
      const body = await response.json().catch(() => null);
      if (controller.signal.aborted) { if (body?.ok && body.sample?.path) void deleteCharacterVoiceSample(body.sample); return; }
      if (!response.ok || body?.ok !== true || !body.sample?.path) throw new Error(getSafeClientErrorMessage(body, t("ai_generator_character_voice_library_unavailable")));
      onSampleChange(body.sample as AiMediaCharacterVoiceSample);
    } catch (caught) {
      if (!controller.signal.aborted) setError(getSafeClientErrorMessage(caught, t("ai_generator_character_voice_library_unavailable")));
    } finally {
      if (uploadRef.current === controller) { uploadRef.current = null; setUploading(false); setBusy(false); }
    }
  };

  const startRecording = async () => {
    if (paidActionsLocked) { openSubscription(); return; }
    if (externallyLocked || recorderRef.current || uploading) return;
    clearPreview(); setError(""); setElapsedSeconds(0); setRecordingState("starting"); setBusy(true);
    try {
      const started = beginCharacterVoiceRecording({
        onElapsed: setElapsedSeconds,
        onComplete: (candidate) => {
          recorderRef.current = null;
          if (candidate.durationSeconds < AI_MEDIA_CHARACTER_VOICE_MIN_SECONDS || candidate.durationSeconds > AI_MEDIA_CHARACTER_VOICE_MAX_SECONDS || candidate.blob.size === 0) {
            setError(t("ai_generator_character_voice_duration_error")); setRecordingState("idle"); setBusy(false); return;
          }
          const url = URL.createObjectURL(candidate.blob); previewUrlRef.current = url;
          setPreviewUrl(url); setRecording(candidate); setRecordingState("preview");
        },
        onError: () => { recorderRef.current = null; setError(t("ai_generator_character_voice_record_error")); setRecordingState("idle"); setBusy(false); },
      });
      recorderRef.current = started.session;
      await started.ready;
      if (recorderRef.current === started.session) setRecordingState("recording");
    } catch (caught) {
      if (!ownsBusyRef.current) return;
      recorderRef.current = null;
      const denied = caught instanceof DOMException && ["NotAllowedError", "PermissionDeniedError", "SecurityError"].includes(caught.name);
      setError(t(caught instanceof CharacterVoiceRecorderUnavailableError ? "ai_generator_character_voice_record_unavailable" : denied ? "ai_generator_character_voice_record_denied" : "ai_generator_character_voice_record_error"));
      setRecordingState("idle"); setBusy(false);
    }
  };

  return <div className={`${styles.voice}${compact ? ` ${styles.compact}` : ""}`} data-character-voice-mode={mode} data-voice-context={context} data-character-voice-compact={compact || undefined}>
    {!hideModeControl ? <>
    <label className={styles.srOnly} htmlFor={`${id}-mode`}>{t("ai_generator_character_voice_label")}</label>
    <select id={`${id}-mode`} aria-label={t("ai_generator_character_voice_label")} value={mode} disabled={!paidActionsLocked && (disabled || uploading || recordingOpen)} onChange={(event) => {
      setError(""); onModeChange(event.target.value === "provided" ? "provided" : "ai");
    }}>
      <option value="ai">{t("ai_generator_character_voice_ai")}</option>
      <option value="provided">{t("ai_generator_character_voice_provided")}</option>
    </select>
    </> : null}
    {mode === "provided" ? <div className={styles.sample}>
      <input ref={inputRef} id={`${id}-file`} className={styles.fileInput} type="file" accept="audio/mpeg,audio/mp3,audio/wav,audio/x-wav,.mp3,.wav" disabled={disabled || uploading || recordingOpen} aria-label={t("ai_generator_character_voice_import")} aria-describedby={`${id}-limits`} onChange={(event) => {
        const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; if (file) void uploadSample(file);
      }} />
      {!sample && !recordingOpen ? <div className={styles.sourceActions}>
        <button type="button" disabled={!paidActionsLocked && (disabled || uploading)} onClick={() => paidActionsLocked ? openSubscription() : inputRef.current?.click()} title={paidActionsLocked ? subscriptionLabel : undefined} style={paidActionsLocked ? { filter: "grayscale(1)", opacity: 0.65 } : undefined}>{t("ai_generator_character_voice_import")}</button>
        <button type="button" disabled={!paidActionsLocked && (disabled || uploading)} onClick={() => { if (paidActionsLocked) { openSubscription(); return; } setError(""); setRecordingState("idle"); }} title={paidActionsLocked ? subscriptionLabel : undefined} style={paidActionsLocked ? { filter: "grayscale(1)", opacity: 0.65 } : undefined}>{t("ai_generator_character_voice_record")}</button>
        <button type="button" disabled={!paidActionsLocked && (disabled || uploading)} onClick={() => { if (paidActionsLocked) { openSubscription(); return; } setLibraryOpen(true); setBusy(true); }} title={paidActionsLocked ? subscriptionLabel : undefined} style={paidActionsLocked ? { filter: "grayscale(1)", opacity: 0.65 } : undefined}>{t("ai_generator_character_voice_library")}</button>
        <button type="button" className={styles.infoButton} popoverTarget={`${id}-info`} popoverTargetAction="show" aria-haspopup="dialog" aria-label={t("ai_generator_character_voice_info_label")} title={t("ai_generator_character_voice_info_label")}
          onFocus={() => { if (!infoFocusDismissedRef.current) infoRef.current?.showPopover(); }}
          onBlur={() => { infoFocusDismissedRef.current = false; }}
          onClick={() => { infoFocusDismissedRef.current = false; }}
        ><span aria-hidden="true">i</span></button>
      </div> : null}
      <div ref={infoRef} id={`${id}-info`} className={styles.info} popover="auto" role="dialog" aria-labelledby={`${id}-info-title`} onBeforeToggle={(event) => {
        // Closing a popover can return focus to its trigger. Keep that focus return from reopening it.
        if (event.newState === "closed") infoFocusDismissedRef.current = true;
      }}>
        <header className={styles.infoHeader}>
          <h3 id={`${id}-info-title`}>{t("ai_generator_character_voice_info_label")}</h3>
          <button type="button" className={styles.infoClose} popoverTarget={`${id}-info`} popoverTargetAction="hide" aria-label={t("ai_generator_character_voice_info_close")}>×</button>
        </header>
        <p id={`${id}-limits`}>{t("ai_generator_character_voice_limits")}</p>
        <p role={sample?.libraryMediaId ? "status" : undefined}>{t(sample?.libraryMediaId ? "ai_generator_character_voice_saved" : "ai_generator_character_voice_storage_help")}</p>
      </div>
      {sample && !recordingOpen ? <div className={styles.loadedSample} data-character-voice-loaded>
        <small className={styles.fileName} data-character-voice-name title={sample.name}>{sample.name}</small>
        <audio ref={sampleAudioRef} key={sample.path} controls preload="metadata" src={getCharacterVoicePreviewUrl(sample)} aria-label={t(context === "narration" ? "ai_generator_narration_voice_label" : "ai_generator_character_voice_preview")} />
        <button type="button" className={styles.removeButton} data-character-voice-remove disabled={disabled || uploading} aria-label={t("ai_generator_character_voice_remove")} title={t("ai_generator_character_voice_remove")} onClick={() => { setError(""); onSampleChange(undefined); }}>×</button>
      </div> : null}
      {libraryOpen ? <MediaCharacterVoiceLibraryPicker onClose={() => { setLibraryOpen(false); setBusy(false); }} onSelect={(mediaId) => void selectLibrarySample(mediaId)} /> : null}
      {recordingOpen ? <div className={styles.recorder}>
        {recordingState === "starting" ? <small role="status">{t("ai_generator_character_voice_record_starting")}</small> : null}
        {recordingState === "recording" ? <small role="timer" aria-live="off">{t("ai_generator_character_voice_record_elapsed", { seconds: elapsedSeconds })}</small> : null}
        {previewUrl ? <audio controls preload="metadata" src={previewUrl} aria-label={t("ai_generator_character_voice_preview")} /> : null}
        <div className={styles.actions}>
          {recordingState === "idle" ? <button type="button" disabled={!paidActionsLocked && externallyLocked} onClick={() => void startRecording()} title={paidActionsLocked ? subscriptionLabel : undefined} style={paidActionsLocked ? { filter: "grayscale(1)", opacity: 0.65 } : undefined}>{t("ai_generator_character_voice_record_start")}</button> : null}
          {recordingState === "recording" ? <button type="button" onClick={() => recorderRef.current?.stop()}>{t("ai_generator_character_voice_record_stop")}</button> : null}
          {recordingState === "preview" ? <>
            <button type="button" disabled={!paidActionsLocked && (externallyLocked || uploading)} onClick={() => void startRecording()} title={paidActionsLocked ? subscriptionLabel : undefined} style={paidActionsLocked ? { filter: "grayscale(1)", opacity: 0.65 } : undefined}>{t("ai_generator_character_voice_record_retry")}</button>
            <button type="button" disabled={!paidActionsLocked && (externallyLocked || uploading || !recording)} title={paidActionsLocked ? subscriptionLabel : undefined} style={paidActionsLocked ? { filter: "grayscale(1)", opacity: 0.65 } : undefined} onClick={() => {
              if (paidActionsLocked) { openSubscription(); return; }
              if (!recording) return;
              const extension = recording.mimeType.includes("mp4") ? "m4a" : recording.mimeType.includes("ogg") ? "ogg" : "webm";
              void uploadSample(new File([recording.blob], `vocal.${extension}`, { type: recording.mimeType }), "recording");
            }}>{t("ai_generator_character_voice_record_use")}</button>
          </> : null}
          <button type="button" disabled={uploading} onClick={cancelRecording}>{t("ai_generator_character_voice_record_cancel")}</button>
        </div>
      </div> : null}
      {uploading ? <small role="status" aria-live="polite">{t("ai_generator_character_voice_uploading")}</small> : null}
      {error ? <small className={styles.error} role="alert">{error}</small> : null}
    </div> : null}
  </div>;
}
