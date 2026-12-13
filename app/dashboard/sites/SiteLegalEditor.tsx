"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { parseSiteLegalProfile, siteLegalFields, siteLegalFieldLimits, type SiteLegalProfile } from "@/lib/sites/siteLegalProfile";
import css from "./SiteLegalEditor.module.css";

type Props = { accountId: string; initial: SiteLegalProfile; busy: boolean; onSave: (profile: SiteLegalProfile) => Promise<boolean> };

export default function SiteLegalEditor({ accountId, initial, busy, onSave }: Props) {
  const t = useTranslations("dashboard.siteLegal"), dialog = useRef<HTMLDialogElement>(null);
  const [values, setValues] = useState(initial), [pending, setPending] = useState(false);
  const [error, setError] = useState<"loadError" | "saveError" | null>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  function open() {
    setValues(initial); setError(null); dialog.current?.showModal();
    if (!Object.keys(initial).length) void prefill();
  }
  async function prefill() {
    const controller = new AbortController();
    request.current?.abort(); request.current = controller; setPending(true); setError(null);
    try {
      const response = await fetch("/api/sites/legal-profile", { headers: { "X-Inrcy-Account-Id": accountId },
        cache: "no-store", credentials: "same-origin", signal: controller.signal });
      if (!response.ok) throw new Error();
      const data = await response.json();
      const profile = data.ok && data.accountId === accountId && parseSiteLegalProfile(data.profile);
      if (!profile) throw new Error();
      if (!controller.signal.aborted) setValues(current => ({ ...current, ...profile }));
    } catch { if (!controller.signal.aborted) setError("loadError"); }
    finally { if (!controller.signal.aborted) setPending(false); }
  }
  async function save() {
    setPending(true); setError(null);
    try {
      const profile = parseSiteLegalProfile(values);
      if (!profile || !(await onSave(profile))) throw new Error();
      dialog.current?.close();
    } catch { setError("saveError"); }
    finally { setPending(false); }
  }
  return <><button type="button" onClick={open} disabled={busy}>{t("title")}</button>
    <dialog ref={dialog} className={css.dialog} aria-labelledby="site-legal-title"
      onKeyDown={event => event.stopPropagation()} onCancel={event => { if (pending) event.preventDefault(); }}>
      <form onSubmit={event => { event.preventDefault(); if (!pending && !busy) void save(); }}>
        <header><h2 id="site-legal-title">{t("title")}</h2><button type="button" aria-label={t("close")} onClick={() => dialog.current?.close()} disabled={pending}>×</button></header>
        <p>{t("info")}</p>
        <button type="button" onClick={() => void prefill()} disabled={pending || busy}>{t("fromProfile")}</button>
        <fieldset disabled={pending || busy} className={css.fields}>{siteLegalFields.map(key =>
          <label key={key} className={key === "address" || key === "privacyDetails" ? css.wide : undefined}>{t(key)}
            {key === "privacyDetails" ? <textarea maxLength={siteLegalFieldLimits[key]} rows={3} value={values[key] ?? ""} onChange={event => setValues({...values, [key]:event.target.value})} /> :
            <input maxLength={siteLegalFieldLimits[key]} value={values[key] ?? ""} onChange={event => setValues({...values, [key]:event.target.value})} />}
          </label>)}</fieldset>
        {error && <p role="alert">{t(error)}</p>}
        <footer><button type="submit" disabled={busy || pending}>{t("save")}</button></footer>
      </form>
    </dialog></>;
}
