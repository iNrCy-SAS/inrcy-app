import { publicationScheduleIso, publicationScheduleParts, publicationScheduleTimezone } from "@/lib/publicationScheduleTime";
import { getClientUserFacingErrorMessage as getSafeClientErrorMessage } from "@/lib/userFacingErrors";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import styles from "./CampaignScheduleModal.module.css";
import { useUnsavedExitGuard } from "../_hooks/useUnsavedExitGuard";

export type CampaignScheduleModalProps = {
  open: boolean;
  timezone?: string;
  title?: string;
  kicker?: string;
  description: string;
  recipientCount: number;
  subject: string;
  saving: boolean;
  error?: string | null;
  confirmLabel?: string;
  savingLabel?: string;
  successMessage?: string;
  initialScheduledAt?: string | null;
  showSummary?: boolean;
  onClose: () => void;
  onConfirm: (scheduledAt: string) => void | Promise<void | false>;
  onSuccess?: () => void | Promise<void>;
};

function dateTimeFromIso(value?: string | null, timezone = "Europe/Paris") {
  const local = publicationScheduleParts(value && Number.isFinite(Date.parse(value)) ? value : Date.now() + 3_600_000, timezone);
  return { date: local.date, time: local.time };
}

function defaultDateTime(timezone = "Europe/Paris") { return dateTimeFromIso(null, timezone); }

function localInputsToIso(date: string, time: string, timezone = "Europe/Paris") {
  return publicationScheduleIso(date, time, timezone);
}

function openNativeDateTimePicker(input: HTMLInputElement | null) {
  if (!input || input.disabled) return;
  try {
    input.focus({ preventScroll: true });
  } catch {
    input.focus();
  }
  const pickerInput = input as HTMLInputElement & { showPicker?: () => void };
  if (typeof pickerInput.showPicker === "function") {
    try {
      pickerInput.showPicker();
      return;
    } catch {
      // Safari peut refuser showPicker hors interaction directe.
    }
  }
  input.click();
}

function CalendarMiniIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M7 3v3M17 3v3M4.5 9.5h15M6.5 5h11A2.5 2.5 0 0 1 20 7.5v10A2.5 2.5 0 0 1 17.5 20h-11A2.5 2.5 0 0 1 4 17.5v-10A2.5 2.5 0 0 1 6.5 5Z" />
      <path d="M8 13h.01M12 13h.01M16 13h.01M8 16.5h.01M12 16.5h.01" />
    </svg>
  );
}

function ClockMiniIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z" />
      <path d="M12 7.5V12l3 2" />
    </svg>
  );
}

export default function CampaignScheduleModal({
  open,
  timezone = "Europe/Paris",
  title = "Programmer l’envoi",
  kicker = "Programmation iNr’Agent",
  description,
  recipientCount,
  subject,
  saving,
  error,
  confirmLabel = "Confier à iNr’Agent",
  savingLabel = "Programmation en cours…",
  successMessage = "Programmation réussie.",
  initialScheduledAt,
  showSummary = true,
  onClose,
  onConfirm,
  onSuccess,
}: CampaignScheduleModalProps) {
  const i18nT = useTranslations("booster");
  const [date, setDate] = useState(() => defaultDateTime(timezone).date);
  const [time, setTime] = useState(() => defaultDateTime(timezone).time);
  const [localError, setLocalError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [doneMessage, setDoneMessage] = useState("");
  const dateInputRef = useRef<HTMLInputElement | null>(null);
  const timeInputRef = useRef<HTMLInputElement | null>(null);
  const [baseline, setBaseline] = useState("");

  useEffect(() => {
    if (!open) return;
    const next = dateTimeFromIso(initialScheduledAt, timezone);
    setDate(next.date);
    setTime(next.time);
    setBaseline(JSON.stringify(next));
    setLocalError("");
    setSubmitting(false);
    setDoneMessage("");
  }, [open, initialScheduledAt, timezone]);

  const hasUnsavedChanges = open && Boolean(baseline) && JSON.stringify({ date, time }) !== baseline;
  const { confirmExit } = useUnsavedExitGuard({
    active: open,
    shouldBlock: hasUnsavedChanges,
    onConfirmExit: onClose,
    eyebrow: i18nT("programmation_6255df3b"),
    title: i18nT("quitter_sans_enregistrer_6208bd94"),
    message: i18nT("cet_horaire_contient_des_modifications_non_1500fafb"),
    confirmLabel: i18nT("fermer_sans_enregistrer_15fdc373"),
    cancelLabel: i18nT("continuer_l_edition_0f0075bb"),
    variant: "warning",
  });

  if (!open) return null;

  const busy = saving || submitting;

  const submit = async () => {
    if (busy || doneMessage) return;
    const scheduledAt = localInputsToIso(date, time, timezone);
    if (!scheduledAt) {
      setLocalError(i18nT("schedule_invalid_local_time", { timezone: publicationScheduleTimezone(timezone) }));
      return;
    }
    if (new Date(scheduledAt).getTime() <= Date.now() + 30_000) {
      setLocalError(i18nT("choisissez_un_horaire_dans_le_futur_2393d0e3"));
      return;
    }
    setLocalError("");
    setSubmitting(true);
    try {
      // A schedule can require a second choice before anything has been saved.
      if (await onConfirm(scheduledAt) === false) return;
      setDoneMessage(successMessage);
      window.setTimeout(() => {
        void onSuccess?.();
      }, 850);
    } catch (error) {
      const message = getSafeClientErrorMessage(error, "");
      if (message) {
        setLocalError(message);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const displayedError = localError || error || "";

  return (
    <div data-inrcy-tool-overlay
      className={styles.overlay}
      role="dialog"
      aria-modal="true"
      aria-labelledby="campaign-schedule-title"
    >
      <div data-inrcy-tool-dialog
        className={styles.card}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className={styles.header}>
          <div>
            <div className={styles.kicker}>{kicker}</div>
            <h3 id="campaign-schedule-title" className={styles.title}>
              {title}
            </h3>
            <p className={styles.hint}>{description}</p>
            <p className={styles.hint}>{i18nT("schedule_timezone", { timezone: publicationScheduleTimezone(timezone) })}</p>
          </div>
          <button
            className={styles.closeBtn}
            type="button"
            onClick={() => void confirmExit()}
            disabled={busy}
            aria-label={i18nT("fermer_5ab4ec64")}
          >
            ×
          </button>
        </div>

        <div className={styles.fields}>
          <label className={styles.field}>
            <span>{i18nT("date_eb9a4bc1")}</span>
            <div
              className={styles.nativeField}
              data-disabled={busy ? "true" : "false"}
              onClick={() => openNativeDateTimePicker(dateInputRef.current)}
            >
              <input
                ref={dateInputRef}
                className={styles.nativeInput}
                type="date"
                value={date}
                disabled={busy}
                onChange={(event) => setDate(event.target.value)}
              />
              <button
                className={styles.pickerBtn}
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  openNativeDateTimePicker(dateInputRef.current);
                }}
                disabled={busy}
                aria-label={i18nT("ouvrir_le_calendrier_68d7da0b")}
              >
                <CalendarMiniIcon />
              </button>
            </div>
          </label>
          <label className={styles.field}>
            <span>{i18nT("heure_5073129f")}</span>
            <div
              className={styles.nativeField}
              data-disabled={busy ? "true" : "false"}
              onClick={() => openNativeDateTimePicker(timeInputRef.current)}
            >
              <input
                ref={timeInputRef}
                className={styles.nativeInput}
                type="time"
                value={time}
                disabled={busy}
                onChange={(event) => setTime(event.target.value)}
              />
              <button
                className={styles.pickerBtn}
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  openNativeDateTimePicker(timeInputRef.current);
                }}
                disabled={busy}
                aria-label={i18nT("ouvrir_le_choix_de_l_heure_47f474ac")}
              >
                <ClockMiniIcon />
              </button>
            </div>
          </label>
        </div>

        {displayedError ? (
          <div className={styles.error}>{displayedError}</div>
        ) : null}
        {doneMessage ? (
          <div className={styles.success}>{doneMessage}</div>
        ) : null}

        {showSummary ? (
          <div className={styles.summary}>
            <strong>
              {i18nT("schedule_recipient_count", { count: recipientCount })}
            </strong>
            <span>{i18nT("objet_89673541")}{" "}{subject.trim() || i18nT("sans_objet_e5ad6a39")}</span>
          </div>
        ) : null}

        <div className={styles.footer}>
          <button
            className={styles.secondaryBtn}
            type="button"
            onClick={() => void confirmExit()}
            disabled={busy}
          >
            {i18nT("annuler_49ba3292")}{" "}</button>
          <button
            className={styles.primaryBtn}
            type="button"
            onClick={submit}
            disabled={busy}
          >
            {busy ? savingLabel : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
