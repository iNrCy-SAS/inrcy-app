"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { siteRequestErrorCode } from "./siteConnectionClient";
import { captureSiteDrafts, deleteSite, deletionErrorKey, planDeletion, readDeletionAttempt, rememberDeletionAttempt, type DeletionPlan, type DeletionRequest } from "./siteDeleteClient";
import css from "./SiteDeleteDialog.module.css";

type Props = {
  accountId: string; storageKey: string; projectId: string; title: string; unlimited: boolean; enabled: boolean;
  assertCurrentDraft: () => void; onClose: () => void; onDeleted: () => void;
};

export default function SiteDeleteDialog({ accountId, storageKey, projectId, title, unlimited, enabled, assertCurrentDraft, onClose, onDeleted }: Props) {
  const t = useTranslations("dashboard.siteWorkspace"), locale = useLocale(), heading = useId();
  const attemptKey = storageKey + ":delete-attempt:v1:" + projectId;
  const dialog = useRef<HTMLDialogElement>(null), sending = useRef<AbortController | null>(null);
  const previous = useRef<DeletionRequest | null>(null), cleanup = useRef<(() => void) | null>(null);
  const [attempt, setAttempt] = useState(0), [plan, setPlan] = useState<DeletionPlan | null>(null);
  const [error, setError] = useState<string | null>(null), [confirmed, setConfirmed] = useState(false), [posting, setPosting] = useState(false);
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => { sending.current?.abort(); node?.close(); };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort("timeout"), 20_000);
    let active = true;
    // Strict Mode can unmount immediately. Only check the active dialog.
    void Promise.resolve().then(async () => {
      if (!active) return;
      try {
        const next = await planDeletion(accountId, projectId, previous.current ?? readDeletionAttempt(attemptKey, projectId), controller.signal);
        if (active) setPlan(next);
      } catch (reason) {
        if (active) setError(deletionErrorKey(siteRequestErrorCode(reason)));
      } finally { window.clearTimeout(timer); }
    });
    return () => { active = false; window.clearTimeout(timer); controller.abort(); };
  }, [accountId, projectId, attempt, attemptKey]);

  const finish = () => {
    try { cleanup.current?.(); }
    catch { setError("siteDeleteCleanup"); return; }
    rememberDeletionAttempt(attemptKey, null);
    onDeleted();
  };
  const submit = async () => {
    if (!plan || !enabled || sending.current || !confirmed || error) return;
    const controller = new AbortController();
    sending.current = controller;
    setPosting(true);
    const timer = window.setTimeout(() => controller.abort("timeout"), 120_000);
    try {
      assertCurrentDraft();
      const clearDrafts = captureSiteDrafts(storageKey, accountId, projectId);
      previous.current = plan.request;
      rememberDeletionAttempt(attemptKey, plan.request);
      await deleteSite(accountId, plan.request, controller.signal);
      cleanup.current = clearDrafts;
    } catch (reason) {
      if (controller.signal.reason !== "timeout" && controller.signal.aborted) return;
      setError(deletionErrorKey(siteRequestErrorCode(reason)));
    } finally {
      window.clearTimeout(timer);
      sending.current = null;
      if (!controller.signal.aborted || controller.signal.reason === "timeout") setPosting(false);
    }
    if (!controller.signal.aborted && cleanup.current) finish();
  };
  const retry = () => {
    if (cleanup.current) return finish();
    setConfirmed(false); setPlan(null); setError(null); setAttempt(value => value + 1);
  };

  return <dialog ref={dialog} className={css.deleteDialog} aria-labelledby={heading}
    onCancel={event => { event.preventDefault(); if (!sending.current) onClose(); }}>
    <h2 id={heading}>{t("siteDeleteOpen")}</h2>
    <div className={css.project}><strong><bdi>{title}</bdi></strong>
      {plan?.siteUrl && <bdi dir="ltr">{plan.siteUrl}</bdi>}</div>
    {error ? <p role="alert">{t(error)}</p> : !plan ? <p role="status">{t("creationAccessChecking")}</p> : <>
      {!plan.receiptOnly && <>
        <p>{t(plan.published ? "siteDeleteLive" : "siteDeleteDraft")}</p>
        <p>{t("siteDeleteKeep")} {!unlimited && t("siteDeleteWindow")}</p>
        {!unlimited && plan.nextEligibleAt && Date.parse(plan.nextEligibleAt) > Date.now() &&
          <p>{t("siteGlobalGenerationNext", { date: new Intl.DateTimeFormat(locale, {dateStyle:"long", timeStyle:"short"}).format(new Date(plan.nextEligibleAt)) })}</p>}
      </>}
      <label><input type="checkbox" checked={confirmed} disabled={posting || !enabled}
        onChange={event => setConfirmed(event.currentTarget.checked)} />{t(plan.receiptOnly ? "siteDeleteReceipt" : "siteDeleteAcknowledge")}</label>
    </>}
    <div className={css.actions}>
      <button type="button" disabled={posting} onClick={onClose}>{t(error === "siteDeleteCleanup" ? "close" : "creationCancel")}</button>
      {error ? <button type="button" onClick={retry}>{t("connectionRetry")}</button>
        : plan && <button type="button" className={css.confirm} disabled={!enabled || !confirmed || posting} aria-live="polite" onClick={() => void submit()}>
          {t(posting ? "siteDeletePending" : plan.receiptOnly ? "connectionRetry" : "siteDeleteConfirm")}</button>}
    </div>
  </dialog>;
}
