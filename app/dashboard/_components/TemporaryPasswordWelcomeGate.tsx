"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { evaluatePassword } from "@/lib/passwordPolicy";
import styles from "./TemporaryPasswordWelcomeGate.module.css";
import { isBasicNavigation, withBasicNavigation } from "@/lib/basicNavigation";

type Props = {
  actorUserId: string;
  temporaryPasswordWelcomeId: string | null;
  email: string;
  navigationEntry?: "basique";
  children: ReactNode;
};

/** The assistant's durable first-arrival claim starts only after this welcome. */
export default function TemporaryPasswordWelcomeGate(props: Props) {
  if (!props.temporaryPasswordWelcomeId) return <>{props.children}</>;
  return <TemporaryPasswordWelcomeScope key={`${props.actorUserId}:${props.temporaryPasswordWelcomeId}`} welcomeId={props.temporaryPasswordWelcomeId} email={props.email} navigationEntry={props.navigationEntry}>{props.children}</TemporaryPasswordWelcomeScope>;
}

function TemporaryPasswordWelcomeScope({ email, children, navigationEntry, welcomeId }: Pick<Props, "email" | "children" | "navigationEntry"> & { welcomeId: string }) {
  const t = useTranslations("auth.password");
  const locale = useLocale();
  const [phase, setPhase] = useState<"checking" | "open" | "done">("checking");
  const [step, setStep] = useState<"form" | "email" | "sent" | "mfa">("form");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dialogRef = useRef<HTMLDialogElement>(null);
  const activeRef = useRef(true);
  const submittingRef = useRef(false);
  const requestRef = useRef<AbortController | null>(null);
  const checkRequestRef = useRef<Promise<unknown> | null>(null);
  const strength = evaluatePassword(password);

  useEffect(() => {
    activeRef.current = true;
    let cancelled = false;
    // Share the read-only status check across Strict Mode subscribers.
    if (!checkRequestRef.current) {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 15_000);
      checkRequestRef.current = fetch("/api/auth/signup-access/password", {
        method: "GET", credentials: "same-origin", cache: "no-store", signal: controller.signal,
      }).then(async response => {
        if (!response.ok) throw new Error("password_welcome_unavailable");
        return await response.json() as unknown;
      }).catch(() => null).finally(() => window.clearTimeout(timeout));
    }
    void checkRequestRef.current.then(value => {
      if (cancelled) return;
      checkRequestRef.current = null;
      if (!value || typeof value !== "object" || !("required" in value) || typeof value.required !== "boolean") throw new Error("password_welcome_invalid");
      if (!value.required) { checkRequestRef.current = null; setPhase("done"); return; }
      if ("code" in value && value.code === "mfa_required") setStep("mfa");
      else if (!("canChange" in value) || value.canChange !== true) setStep("email");
      setPhase("open");
    }).catch(() => {
      if (!cancelled) { checkRequestRef.current = null; setStep("email"); setPhase("open"); }
    });
    return () => {
      cancelled = true;
      activeRef.current = false;
      requestRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (phase !== "open" || !dialog) return;
    if (!dialog.open) dialog.showModal();
    return () => { if (dialog.open) dialog.close(); };
  }, [phase]);

  function finish() {
    if (submittingRef.current) return;
    setPassword("");
    setConfirmation("");
    setError("");
    checkRequestRef.current = null;
    setPhase("done");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submittingRef.current || (step !== "form" && step !== "email")) return;
    setError("");
    const sendingLink = step === "email";
    if (!sendingLink && !strength.isAcceptable) { setError(t("tooWeak")); return; }
    if (!sendingLink && password !== confirmation) { setError(t("mismatch")); return; }
    submittingRef.current = true;
    setBusy(true);
    const controller = new AbortController();
    requestRef.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 20_000);
    try {
      const response = await fetch(sendingLink ? "/api/auth/resend-link" : "/api/auth/signup-access/password", {
        method: "POST", credentials: "same-origin", cache: "no-store", signal: controller.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(sendingLink ? { email, mode: "reset", locale, entry: navigationEntry } : { welcomeId, password }),
      });
      const result = await response.json();
      if (!activeRef.current) return;
      if (sendingLink) {
        if (response.ok && result?.ok === true) setStep("sent");
        else setError(t(response.status === 429 ? "resendRateLimited" : "sendFailed"));
        return;
      }
      if (!response.ok || result?.ok !== true) {
        if (result?.code === "not_temporary") {
          setPassword(""); setConfirmation(""); setPhase("done");
          return;
        }
        if (response.status === 401 || result?.code === "reauth_required" || result?.code === "mfa_required") {
          setPassword(""); setConfirmation(""); setShowPassword(false);
          setStep(result?.code === "mfa_required" ? "mfa" : "email");
          return;
        }
        switch (result?.code) {
          case "account_mismatch": setError(t("accountMismatch")); break;
          case "same_password": setError(t("welcomeDifferent")); break;
          case "password_compromised": setError(t("passwordCompromised")); break;
          case "password_rejected": setError(t("passwordNotAccepted")); break;
          default: setError(t("updateFailed"));
        }
        return;
      }
      // Clear the credential before either navigation or mounting normal onboarding.
      setPassword(""); setConfirmation("");
      checkRequestRef.current = null;
      if (result.requires_login === true) {
        window.location.assign(withBasicNavigation(`/login?email=${encodeURIComponent(email)}`, isBasicNavigation(navigationEntry)));
        return;
      }
      // The successful POST already restores the authenticated session cookies.
      // Another Auth request could stall the completed welcome and its assistant.
      if (activeRef.current) setPhase("done");
    } catch {
      if (activeRef.current) setError(t(sendingLink ? "sendFailed" : "updateFailed"));
    } finally {
      window.clearTimeout(timeout);
      if (requestRef.current === controller) requestRef.current = null;
      submittingRef.current = false;
      if (activeRef.current) setBusy(false);
    }
  }

  if (phase === "done") return <>{children}</>;
  return <main className={styles.welcome}>
    {phase === "checking" ? <p className={styles.checking} role="status">{t("welcomeChecking")}</p> : null}
    <dialog ref={dialogRef} className={styles.dialog} aria-labelledby="temporary-password-welcome-title" aria-describedby="temporary-password-welcome-description" onCancel={event => { event.preventDefault(); finish(); }}>
      <form className={styles.form} onSubmit={submit} aria-busy={busy}>
        <p className={styles.eyebrow}>iNrCy</p>
        <h1 id="temporary-password-welcome-title">{t("welcomeTitle")}</h1>
        <p id="temporary-password-welcome-description" className={styles.description} role="status">
          {step === "sent" ? t("resendResetSuccess", { email }) : step === "email" ? t("welcomeReauth") : step === "mfa" ? t("welcomeMfa") : t("welcomeBody")}
        </p>
        {step !== "sent" ? <p className={styles.email}>{email}</p> : null}
        {step === "form" ? <>
        <label className={styles.field}>
          <span>{t("newPassword")}</span>
          <input name="new-password" type={showPassword ? "text" : "password"} autoComplete="new-password" maxLength={128} value={password} onChange={event => setPassword(event.target.value)} disabled={busy} required />
        </label>
        <label className={styles.field}>
          <span>{t("confirmPassword")}</span>
          <input name="confirm-password" type={showPassword ? "text" : "password"} autoComplete="new-password" maxLength={128} value={confirmation} onChange={event => setConfirmation(event.target.value)} disabled={busy} required />
        </label>
        <label className={styles.show}><input type="checkbox" checked={showPassword} onChange={event => setShowPassword(event.target.checked)} disabled={busy} />{t("showPassword")}</label>
        <ul className={styles.rules}>
          {([ ["minLen", "minLength"], ["hasLetter", "letter"], ["hasNumber", "number"], ["hasUpper", "uppercase"], ["hasSymbol", "symbol"] ] as const).map(([rule, label]) => <li key={rule} data-satisfied={strength.rules[rule]}><span aria-hidden="true">{strength.rules[rule] ? "✓" : "○"}</span>{t(label)}</li>)}
        </ul>
        </> : null}
        {error ? <p className={styles.error} role="alert">{error}</p> : null}
        <div className={styles.actions}>
          {step === "form" ? <button className={styles.primary} type="submit" disabled={busy}>{t(busy ? "saving" : "welcomeSave")}</button> : null}
          {step === "email" ? <button className={styles.primary} type="submit" disabled={busy}>{t(busy ? "sending" : "welcomeSendLink")}</button> : null}
          <button className={styles.secondary} type="button" onClick={finish} disabled={busy}>{t("welcomeLater")}</button>
        </div>
      </form>
    </dialog>
  </main>;
}
