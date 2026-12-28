"use client";
import { getLocalizedErrorMessage } from "@/lib/userFacingErrors";
import { useLocale, useTranslations } from "next-intl";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { confirmInrcy } from "@/lib/inrcyDialog";
import {
  visioAppointmentManualTransitions,
  type VisioAppointmentOrigin,
  type VisioAppointmentStatus,
} from "@/lib/visioAppointmentLifecycle";
import { shouldApplyVisioTeamAppointmentsResponse } from "@/lib/visioTeamAgendaRequestPolicy";

import styles from "./teamAgenda.module.css";

type TeamMember = { id: string; name: string };
type TeamAppointment = {
  id: string;
  identity: string;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  meetUrl: string;
  calendarUrl: string;
  currentMemberId: string;
  currentMemberName: string;
  sourceType: "booking" | "calendar";
  status: VisioAppointmentStatus;
  statusLabel: string;
  colorId: string;
  origin: VisioAppointmentOrigin;
  managedLifecycle: boolean;
  legacyLifecycle: boolean;
};
type TeamViewer = { userId: string; email: string; name: string };

type AppointmentsPayload = {
  ok?: boolean;
  error?: string;
  appointments?: TeamAppointment[];
  members?: TeamMember[];
  viewer?: { email: string; name: string };
};

const PARIS_TIME_ZONE = "Europe/Paris";

function useTeamAgendaCopy() {
  const t = useTranslations("agenda");
  const locale = useLocale();
  return useMemo(() => ({
    locale,
    t,
    statuses: {
      signup_pending: t("team_signup_pending"),
      appointment_scheduled_from_signup: t("team_appointment_scheduled_from_signup"),
      appointment_scheduled_direct: t("team_appointment_scheduled_direct"),
      signup_cancelled: t("team_signup_cancelled"),
      appointment_cancelled: t("team_appointment_cancelled"),
      appointment_signed: t("team_appointment_signed"),
    } satisfies Record<VisioAppointmentStatus, string>,
    internal: t("team_internal"),
    title: t("team_title"),
    period: t("team_period"),
    privacy: t("team_privacy"),
    privateAssignment: t("team_private_assignment"),
    connected: t("team_connected"),
    refresh: t("team_refresh"),
    refreshing: t("team_refreshing"),
    close: t("team_close"),
    loading: t("team_loading"),
    empty: t("team_empty"),
    allDay: t("team_all_day"),
    currentDuration: t("team_current_duration"),
    duration: t("team_duration"),
    sourceBooking: t("team_source_booking"),
    sourceCalendar: t("team_source_calendar"),
    changeStatus: t("team_change_status"),
    updating: t("team_updating"),
    legacyHint: t("team_legacy_hint"),
    pendingHint: t("team_pending_hint"),
    restoring: t("team_restoring"),
    confirmBooking: t("team_confirm_booking"),
    openMeet: t("team_open_meet"),
    showCalendar: t("team_show_calendar"),
    sending: t("team_sending"),
    resend: t("team_resend"),
    changeDate: t("team_change_date"),
    newDate: t("team_new_date"),
    dateNote: t("team_date_note"),
    cancel: t("team_cancel"),
    saving: t("team_saving"),
    save: t("team_save"),
    assignee: t("team_assignee"),
    unassigned: t("team_unassigned"),
    external: t("team_external"),
    resendTitle: t("team_resend_title"),
    resendPrompt: t("team_resend_prompt"),
    resendSuccess: t("team_resend_success"),
    restore: t("team_restore"),
    restoreTitle: t("team_restore_title"),
    restorePrompt: t("team_restore_prompt"),
    restoreConfirm: t("team_restore_confirm"),
    loadError: t("team_load_error"),
    assignError: t("team_assign_error"),
    assignUnconfirmed: t("team_assign_unconfirmed"),
    dateError: t("team_date_error"),
    resendError: t("team_resend_error"),
    statusError: t("team_status_error"),
    assign: (title: string) => t("team_assign", { title }),
    assigned: (title: string, name: string) => t("team_assigned", { title, name }),
    moved: (title: string, day: string, time: string) => t("team_moved", { title, day, time }),
    restored: (title: string) => t("team_restored", { title }),
    statusChanged: (title: string, status: string) => t("team_status_changed", {
      title, status: locale === "fr-FR" || locale === "tr-TR" ? status.toLocaleLowerCase(locale) : status,
    }),
    minutes: (minutes: number) => t("team_minutes", { minutes }),
    hours: (hours: number) => t("team_hours", { hours }),
    hoursMinutes: (hours: number, minutes: number) => t("team_hours_minutes", { hours, minutes }),
  }), [locale, t]);
}

type TeamAgendaCopy = ReturnType<typeof useTeamAgendaCopy>;

function dayKey(value: string) {
  const date = new Date(value);
  return new Intl.DateTimeFormat("fr-CA", {
    timeZone: PARIS_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function formatDay(value: string, locale: string) {
  return new Intl.DateTimeFormat(locale, {
    timeZone: PARIS_TIME_ZONE,
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(value));
}

function formatTime(value: string, allDay: boolean, copy: TeamAgendaCopy) {
  if (allDay) return copy.allDay;
  const time = new Intl.DateTimeFormat(copy.locale, {
    timeZone: PARIS_TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(value));
  return copy.locale === "fr-FR" ? time.replace(":", "h") : time;
}

function toParisDateTimeLocal(value: string) {
  const parts = new Intl.DateTimeFormat("fr-CA", {
    timeZone: PARIS_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(value));
  const map = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${map.year}-${map.month}-${map.day}T${map.hour}:${map.minute}`;
}

function formatDuration(startValue: string, endValue: string, copy: TeamAgendaCopy) {
  const minutes = Math.round(
    (new Date(endValue).getTime() - new Date(startValue).getTime()) / 60_000,
  );
  if (!Number.isFinite(minutes) || minutes <= 0) return copy.currentDuration;
  if (minutes < 60) return copy.minutes(minutes);
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return remainder ? copy.hoursMinutes(hours, remainder) : copy.hours(hours);
}

export default function TeamAgendaClient({
  initialViewer,
}: {
  initialViewer: TeamViewer;
}) {
  const copy = useTeamAgendaCopy();
  const { t, locale } = copy;
  const [appointments, setAppointments] = useState<TeamAppointment[]>([]);
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [assigningId, setAssigningId] = useState("");
  const [reschedulingId, setReschedulingId] = useState("");
  const [resendingId, setResendingId] = useState("");
  const [statusUpdatingId, setStatusUpdatingId] = useState("");
  const [editingId, setEditingId] = useState("");
  const [newStartLocal, setNewStartLocal] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const resendDeliveryKeys = useRef(new Map<string, string>());
  const appointmentMutationInFlight = useRef(false);
  const appointmentMutationRevision = useRef(0);
  const appointmentLoadSequence = useRef(0);
  const lastAppliedAppointmentLoad = useRef(0);

  const beginAppointmentMutation = useCallback(() => {
    if (appointmentMutationInFlight.current) return false;
    appointmentMutationInFlight.current = true;
    // Any list request that started before this mutation is now stale. Its
    // response must never overwrite the authoritative mutation response.
    appointmentMutationRevision.current += 1;
    return true;
  }, []);

  const endAppointmentMutation = useCallback(() => {
    appointmentMutationInFlight.current = false;
  }, []);

  const loadAppointments = useCallback(async (manual = false, silent = false) => {
    // The 15-second refresh used to race a date/status update: an older GET
    // could finish after the PATCH and visually restore the former slot/color.
    if (appointmentMutationInFlight.current) return;
    const requestSequence = appointmentLoadSequence.current + 1;
    appointmentLoadSequence.current = requestSequence;
    const mutationRevision = appointmentMutationRevision.current;
    if (manual) setRefreshing(true);
    else if (!silent) setLoading(true);
    if (!silent) setError("");
    try {
      const endpoint = manual
        ? "/api/internal/visio-booking/appointments?refresh=1"
        : "/api/internal/visio-booking/appointments";
      const response = await fetch(endpoint, {
        cache: "no-store",
        credentials: "same-origin",
      });
      const payload = await response.json().catch(() => ({})) as AppointmentsPayload;
      if (!response.ok) throw new Error(getLocalizedErrorMessage(payload, locale, copy.loadError));
      if (!shouldApplyVisioTeamAppointmentsResponse({
        startedMutationRevision: mutationRevision,
        currentMutationRevision: appointmentMutationRevision.current,
        requestSequence,
        lastAppliedRequestSequence: lastAppliedAppointmentLoad.current,
        mutationInFlight: appointmentMutationInFlight.current,
      })) {
        return;
      }
      lastAppliedAppointmentLoad.current = requestSequence;
      setAppointments(Array.isArray(payload.appointments) ? payload.appointments : []);
      setMembers(Array.isArray(payload.members) ? payload.members : []);
    } catch (loadError) {
      if (
        !silent &&
        mutationRevision === appointmentMutationRevision.current &&
        !appointmentMutationInFlight.current
      ) {
        setError(getLocalizedErrorMessage(loadError, locale, copy.loadError));
      }
    } finally {
      if (!silent) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [copy, locale]);

  useEffect(() => {
    void loadAppointments();
  }, [loadAppointments]);

  useEffect(() => {
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void loadAppointments(false, true);
      }
    }, 15_000);
    return () => window.clearInterval(interval);
  }, [loadAppointments]);

  const groupedAppointments = useMemo(() => {
    const groups = new Map<string, TeamAppointment[]>();
    for (const appointment of appointments) {
      const key = dayKey(appointment.start);
      groups.set(key, [...(groups.get(key) || []), appointment]);
    }
    return [...groups.entries()];
  }, [appointments]);

  const reassign = useCallback(async (
    appointment: TeamAppointment,
    target: TeamMember,
  ) => {
    if (
      appointment.currentMemberId === target.id ||
      assigningId ||
      reschedulingId ||
      resendingId ||
      statusUpdatingId
    ) return;
    if (!beginAppointmentMutation()) return;
    setAssigningId(appointment.id);
    setError("");
    setSuccess("");
    try {
      const response = await fetch("/api/internal/visio-booking/appointments", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mirrorEventId: appointment.id,
          appointmentIdentity: appointment.identity,
          appointmentStart: appointment.start,
          targetMemberId: target.id,
        }),
      });
      const payload = await response.json().catch(() => ({})) as {
        error?: string;
        appointment?: TeamAppointment;
        inrCalendarSynced?: boolean;
      };
      if (!response.ok || !payload.appointment) {
        throw new Error(getLocalizedErrorMessage(payload, locale, copy.assignError));
      }
      if (payload.appointment.currentMemberId !== target.id) {
        setError(copy.assignUnconfirmed);
        return;
      }
      setAppointments((current) => current.map((item) =>
        item.id === appointment.id || item.id === payload.appointment?.id
          ? payload.appointment as TeamAppointment
          : item,
      ));
      setSuccess(
        copy.assigned(appointment.title, target.name),
      );
      if (payload.inrCalendarSynced === false) {
        setError(t("team_assignment_awaiting_confirmation"));
      }
    } catch (assignmentError) {
      setError(getLocalizedErrorMessage(assignmentError, locale, copy.assignError));
    } finally {
      setAssigningId("");
      endAppointmentMutation();
      // A Google move can be partially applied when the last API call fails.
      // Re-read the shared calendar instead of restoring an optimistic owner.
      void loadAppointments(false, true);
    }
  }, [
    assigningId,
    beginAppointmentMutation,
    endAppointmentMutation,
    loadAppointments,
    copy,
    locale,
    reschedulingId,
    resendingId,
    statusUpdatingId,
    t,
  ]);

  const beginReschedule = useCallback((appointment: TeamAppointment) => {
    if (
      appointment.allDay ||
      assigningId ||
      reschedulingId ||
      resendingId ||
      statusUpdatingId
    ) return;
    setEditingId(appointment.id);
    setNewStartLocal(toParisDateTimeLocal(appointment.start));
    setError("");
    setSuccess("");
  }, [assigningId, reschedulingId, resendingId, statusUpdatingId]);

  const reschedule = useCallback(async (appointment: TeamAppointment) => {
    if (
      !newStartLocal ||
      assigningId ||
      reschedulingId ||
      resendingId ||
      statusUpdatingId
    ) return;
    if (!beginAppointmentMutation()) return;
    setReschedulingId(appointment.id);
    setError("");
    setSuccess("");
    try {
      const response = await fetch("/api/internal/visio-booking/appointments", {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mirrorEventId: appointment.id,
          appointmentIdentity: appointment.identity,
          appointmentStart: appointment.start,
          newStartLocal,
        }),
      });
      const payload = await response.json().catch(() => ({})) as {
        error?: string;
        appointment?: TeamAppointment;
        inrCalendarSynced?: boolean;
      };
      if (!response.ok || !payload.appointment) {
        throw new Error(getLocalizedErrorMessage(payload, locale, copy.dateError));
      }
      const updatedAppointment = payload.appointment;
      setAppointments((current) => current
        .map((item) =>
          item.id === appointment.id || item.id === updatedAppointment.id
            ? updatedAppointment
            : item,
        )
        .sort((left, right) => left.start.localeCompare(right.start)));
      setEditingId("");
      setSuccess(
        copy.moved(appointment.title, formatDay(updatedAppointment.start, copy.locale), formatTime(updatedAppointment.start, false, copy)),
      );
      if (payload.inrCalendarSynced === false) {
        setError(t("team_change_awaiting_confirmation"));
      }
    } catch (scheduleError) {
      setError(getLocalizedErrorMessage(scheduleError, locale, copy.dateError));
    } finally {
      setReschedulingId("");
      endAppointmentMutation();
    }
  }, [
    assigningId,
    beginAppointmentMutation,
    endAppointmentMutation,
    newStartLocal,
    copy,
    locale,
    reschedulingId,
    resendingId,
    statusUpdatingId,
    t,
  ]);

  const resendBookingLink = useCallback(async (appointment: TeamAppointment) => {
    if (
      appointment.sourceType !== "booking" ||
      !appointment.meetUrl ||
      assigningId ||
      reschedulingId ||
      resendingId ||
      statusUpdatingId
    ) {
      return;
    }

    const confirmed = await confirmInrcy({
      eyebrow: copy.external,
      title: copy.resendTitle,
      message: copy.resendPrompt,
      confirmLabel: copy.resend,
      cancelLabel: copy.cancel,
      variant: "warning",
    });
    if (!confirmed) return;

    const existingDeliveryKey = resendDeliveryKeys.current.get(appointment.id);
    const deliveryKey = existingDeliveryKey || window.crypto.randomUUID();
    resendDeliveryKeys.current.set(appointment.id, deliveryKey);
    setResendingId(appointment.id);
    setError("");
    setSuccess("");
    try {
      const response = await fetch(
        "/api/internal/visio-booking/appointments/resend-link",
        {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            mirrorEventId: appointment.id,
            appointmentIdentity: appointment.identity,
            appointmentStart: appointment.start,
            deliveryKey,
          }),
        },
      );
      const payload = await response.json().catch(() => ({})) as {
        error?: string;
        sent?: boolean;
      };
      if (!response.ok || payload.sent !== true) {
        throw new Error(getLocalizedErrorMessage(payload, locale, copy.resendError));
      }
      resendDeliveryKeys.current.delete(appointment.id);
      setSuccess(copy.resendSuccess);
    } catch (resendError) {
      setError(
        getLocalizedErrorMessage(resendError, locale, copy.resendError),
      );
    } finally {
      setResendingId("");
    }
  }, [assigningId, copy, locale, reschedulingId, resendingId, statusUpdatingId]);

  const updateStatus = useCallback(async (
    appointment: TeamAppointment,
    status: VisioAppointmentStatus,
    options?: { confirmPendingAtCurrentSchedule?: boolean },
  ) => {
    if (
      status === appointment.status ||
      assigningId ||
      reschedulingId ||
      resendingId ||
      statusUpdatingId
    ) {
      return;
    }
    if (!beginAppointmentMutation()) return;
    setStatusUpdatingId(appointment.id);
    setError("");
    setSuccess("");
    try {
      const response = await fetch("/api/internal/visio-booking/appointments", {
        method: "PUT",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mirrorEventId: appointment.id,
          appointmentIdentity: appointment.identity,
          appointmentStart: appointment.start,
          status,
          confirmPendingAtCurrentSchedule:
            options?.confirmPendingAtCurrentSchedule === true,
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        appointment?: TeamAppointment;
        inrCalendarSynced?: boolean;
      };
      if (!response.ok || !payload.appointment) {
        throw new Error(getLocalizedErrorMessage(payload, locale, copy.statusError));
      }
      const updatedAppointment = payload.appointment;
      setAppointments((current) =>
        current.map((item) =>
          item.id === appointment.id || item.id === updatedAppointment.id
            ? updatedAppointment
            : item,
        ),
      );
      setSuccess(
        options?.confirmPendingAtCurrentSchedule
          ? copy.restored(appointment.title)
          : copy.statusChanged(appointment.title, copy.statuses[updatedAppointment.status]),
      );
      if (payload.inrCalendarSynced === false) {
        setError(t("team_change_awaiting_confirmation"));
      }
    } catch (statusError) {
      setError(
        getLocalizedErrorMessage(statusError, locale, copy.statusError),
      );
    } finally {
      setStatusUpdatingId("");
      endAppointmentMutation();
    }
  }, [
    assigningId,
    beginAppointmentMutation,
    endAppointmentMutation,
    copy,
    locale,
    reschedulingId,
    resendingId,
    statusUpdatingId,
    t,
  ]);

  const confirmPendingAppointment = useCallback(async (
    appointment: TeamAppointment,
  ) => {
    if (
      appointment.status !== "signup_pending" ||
      assigningId ||
      reschedulingId ||
      resendingId ||
      statusUpdatingId
    ) {
      return;
    }
    const confirmed = await confirmInrcy({
      eyebrow: copy.restore,
      title: copy.restoreTitle,
      message:
        copy.restorePrompt,
      confirmLabel: copy.restoreConfirm,
      cancelLabel: copy.cancel,
      variant: "warning",
    });
    if (!confirmed) return;
    await updateStatus(appointment, "appointment_scheduled_from_signup", {
      confirmPendingAtCurrentSchedule: true,
    });
  }, [
    assigningId,
    reschedulingId,
    resendingId,
    statusUpdatingId,
    copy,
    updateStatus,
  ]);

  return (
    <main className={styles.page} lang={copy.locale}>
      <div className={styles.glowOne} />
      <div className={styles.glowTwo} />
      <section className={styles.shell}>
        <header className={styles.header}>
          <div className={styles.brandBlock}>
            <Image
              src="/logo-inrcy.png"
              alt="iNrCy"
              width={92}
              height={36}
              className={styles.logo}
              priority
            />
            <div className={styles.headerCopy}>
              <p className={styles.eyebrow}>{copy.internal}</p>
              <h1>{copy.title}</h1>
              <div className={styles.headerMeta}>
                <span className={styles.period}>{copy.period}</span>
                <span
                  className={styles.safetyChip}
                  title={copy.privacy}
                >
                  {copy.privateAssignment}
                </span>
              </div>
            </div>
          </div>
          <div className={styles.headerActions}>
            <div className={styles.viewer}>
              <span>{copy.connected}</span>
              <strong>{initialViewer.name}</strong>
            </div>
            <button
              type="button"
              className={styles.refreshButton}
              onClick={() => void loadAppointments(true)}
              disabled={refreshing || Boolean(assigningId) || Boolean(reschedulingId) || Boolean(resendingId) || Boolean(statusUpdatingId)}
            >
              {refreshing ? copy.refreshing : copy.refresh}
            </button>
            <Link href="/dashboard/agenda" className={styles.backLink}>iNrCalendar</Link>
            <Link href="/dashboard/admin" className={styles.closeButton}>{copy.close}</Link>
          </div>
        </header>

        <div className={styles.toastStack} aria-live="polite">
          {error ? <div className={styles.error} role="alert">{error}</div> : null}
          {success ? <div className={styles.success} role="status">{success}</div> : null}
        </div>

        {loading ? (
          <div className={styles.stateCard}>{copy.loading}</div>
        ) : groupedAppointments.length === 0 ? (
          <div className={styles.stateCard}>{copy.empty}</div>
        ) : (
          <div className={styles.days}>
            {groupedAppointments.map(([key, items]) => (
              <section className={styles.day} key={key}>
                <h2>{formatDay(items[0].start, copy.locale)}</h2>
                <div className={styles.appointments}>
                  {items.map((appointment) => (
                    <article className={styles.appointment} key={appointment.id}>
                      <div className={styles.timeBlock}>
                        <strong>{formatTime(appointment.start, appointment.allDay, copy)}</strong>
                        {!appointment.allDay ? <span>→ {formatTime(appointment.end, false, copy)}</span> : null}
                      </div>
                      <div className={styles.appointmentDetails}>
                        <div className={styles.titleRow}>
                          <h3>{appointment.title}</h3>
                          <span className={`${styles.kind} ${appointment.sourceType === "booking" ? styles.kindBooking : ""}`}>
                            {appointment.sourceType === "booking" ? copy.sourceBooking : copy.sourceCalendar}
                          </span>
                        </div>
                        {appointment.managedLifecycle ? (
                          <div className={styles.statusRow}>
                            <span
                              className={styles.statusBadge}
                              data-status={appointment.status}
                            >
                              {copy.statuses[appointment.status]}
                            </span>
                            <label className={styles.statusSelectLabel}>
                              <span>{copy.changeStatus}</span>
                              <select
                                value={appointment.status}
                                disabled={
                                  Boolean(assigningId) ||
                                  Boolean(reschedulingId) ||
                                  Boolean(resendingId) ||
                                  Boolean(statusUpdatingId) ||
                                  refreshing
                                }
                                onChange={(event) =>
                                  void updateStatus(
                                    appointment,
                                    event.target.value as VisioAppointmentStatus,
                                  )
                                }
                              >
                                <option value={appointment.status}>
                                  {statusUpdatingId === appointment.id
                                    ? copy.updating
                                    : copy.statuses[appointment.status]}
                                </option>
                                {visioAppointmentManualTransitions(
                                  appointment.status,
                                  appointment.origin,
                                ).map((status) => (
                                  <option value={status} key={status}>
                                    {copy.statuses[status]}
                                  </option>
                                ))}
                              </select>
                            </label>
                            {appointment.status === "signup_pending" ? (
                              <>
                                <span className={styles.statusHint}>
                                  {appointment.legacyLifecycle
                                    ? copy.legacyHint
                                    : copy.pendingHint}
                                </span>
                                {appointment.legacyLifecycle ? (
                                  <button
                                    type="button"
                                    className={styles.confirmScheduledButton}
                                    disabled={Boolean(assigningId) || Boolean(reschedulingId) || Boolean(resendingId) || Boolean(statusUpdatingId) || refreshing}
                                    onClick={() => void confirmPendingAppointment(appointment)}
                                  >
                                    {statusUpdatingId === appointment.id
                                      ? copy.restoring
                                      : copy.confirmBooking}
                                  </button>
                                ) : null}
                              </>
                            ) : null}
                          </div>
                        ) : null}
                        <div className={styles.links}>
                          {appointment.meetUrl ? (
                            <a href={appointment.meetUrl} target="_blank" rel="noreferrer">{copy.openMeet}</a>
                          ) : null}
                          {appointment.calendarUrl ? (
                            <a href={appointment.calendarUrl} target="_blank" rel="noreferrer">{copy.showCalendar}</a>
                          ) : null}
                          {appointment.sourceType === "booking" &&
                          appointment.meetUrl &&
                          new Date(appointment.end).getTime() > Date.now() ? (
                            <button
                              type="button"
                              className={styles.resendLinkButton}
                              disabled={Boolean(assigningId) || Boolean(reschedulingId) || Boolean(resendingId) || Boolean(statusUpdatingId) || refreshing}
                              onClick={() => void resendBookingLink(appointment)}
                            >
                              {resendingId === appointment.id ? copy.sending : copy.resend}
                            </button>
                          ) : null}
                          {!appointment.allDay ? (
                            <button
                              type="button"
                              className={styles.scheduleToggle}
                              disabled={Boolean(assigningId) || Boolean(reschedulingId) || Boolean(resendingId) || Boolean(statusUpdatingId) || refreshing}
                              onClick={() => beginReschedule(appointment)}
                            >
                              {copy.changeDate}
                            </button>
                          ) : null}
                        </div>
                        {editingId === appointment.id ? (
                          <form
                            className={styles.scheduleEditor}
                            onSubmit={(event) => {
                              event.preventDefault();
                              void reschedule(appointment);
                            }}
                          >
                            <label>
                              <span>{copy.newDate}</span>
                              <input
                                type="datetime-local"
                                step="60"
                                value={newStartLocal}
                                onChange={(event) => setNewStartLocal(event.target.value)}
                                disabled={reschedulingId === appointment.id}
                                required
                              />
                            </label>
                            <div className={styles.scheduleEditorCopy}>
                              <strong>{copy.duration} {formatDuration(appointment.start, appointment.end, copy)}</strong>
                              <span>{copy.dateNote}</span>
                            </div>
                            <div className={styles.scheduleEditorActions}>
                              <button
                                type="button"
                                onClick={() => setEditingId("")}
                                disabled={reschedulingId === appointment.id}
                              >
                                {copy.cancel}
                              </button>
                              <button
                                type="submit"
                                className={styles.saveScheduleButton}
                                disabled={reschedulingId === appointment.id || !newStartLocal}
                              >
                                {reschedulingId === appointment.id ? copy.saving : copy.save}
                              </button>
                            </div>
                          </form>
                        ) : null}
                      </div>
                      <div className={styles.assignment}>
                        <p>{copy.assignee} <strong>{appointment.currentMemberId ? appointment.currentMemberName : copy.unassigned}</strong></p>
                        <div className={styles.memberButtons} aria-label={copy.assign(appointment.title)}>
                          {members.map((member) => {
                            const active = appointment.currentMemberId === member.id;
                            const pending = assigningId === appointment.id;
                            return (
                              <button
                                key={member.id}
                                type="button"
                                className={active ? styles.memberButtonActive : styles.memberButton}
                                disabled={active || Boolean(assigningId) || Boolean(reschedulingId) || Boolean(resendingId) || Boolean(statusUpdatingId) || refreshing}
                                onClick={() => void reassign(appointment, member)}
                              >
                                {pending && active ? copy.updating : active ? `✓ ${member.name}` : member.name}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
