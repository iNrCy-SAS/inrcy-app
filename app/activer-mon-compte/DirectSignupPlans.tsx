"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { currentSubscriptionOffer } from "@/lib/subscriptionOffers";
import { SubscriptionPlanFeatures } from "@/app/dashboard/settings/_components/SubscriptionComparison";
import { BASIC_NAVIGATION_LINKS, withBasicNavigation } from "@/lib/basicNavigation";
import styles from "./activation.module.css";

type Phase = "checking" | "choosing" | "waiting" | "error";
type Props = { email: string; checkout: "success" | "cancel" | null; onClose?: () => void; mode?: "dialog" | "panel" };

/** Basic is the only activation offer. A browser return never grants product rights. */
export default function DirectSignupPlans({ email, checkout, onClose, mode = "dialog" }: Props) {
  const t = useTranslations("auth.directSignup");
  const s = useTranslations("settings");
  const locale = useLocale();
  const identity = useId();
  const titleId = `${identity}-basic-title`;
  const descriptionId = `${identity}-basic-description`;
  const amount = new Intl.NumberFormat(locale, { style: "currency", currency: "EUR", maximumFractionDigits: 0 })
    .format(currentSubscriptionOffer("Basic").monthlyPriceEur);
  const [phase, setPhase] = useState<Phase>("checking");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [checkVersion, setCheckVersion] = useState(0);
  const [recoveredPayment, setRecoveredPayment] = useState(false);
  const awaitingPayment = checkout === "success" || recoveredPayment;
  const dialog = useRef<HTMLDialogElement>(null);
  const submitting = useRef(false);
  const mounted = useRef(true);
  const request = useRef<AbortController | null>(null);

  useEffect(() => {
    const element = dialog.current;
    if (!element || mode === "panel") return;
    if (!element.open) element.showModal();
    return () => { if (element.open) element.close(); };
  }, [mode]);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; request.current?.abort(); };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    const deadline = Date.now() + 60_000;
    async function check() {
      const timeout = window.setTimeout(() => controller.abort(), 15_000);
      try {
        const response = await fetch("/api/auth/direct-signup/status", {
          credentials: "same-origin", cache: "no-store", signal: controller.signal,
        });
        const body = await response.json();
        if (cancelled) return;
        if (!response.ok || body?.directSignup !== true || typeof body.paid !== "boolean") throw new Error("status_unavailable");
        if (body.paid === true) { window.location.replace("/dashboard"); return; }
        if (awaitingPayment && Date.now() < deadline) {
          setPhase("waiting");
          timer = setTimeout(() => { void check(); }, 2000);
        } else setPhase("choosing");
      } catch {
        if (!cancelled) { setError(t("checkFailed")); setPhase("error"); }
      } finally { window.clearTimeout(timeout); }
    }
    setError("");
    setPhase(awaitingPayment ? "waiting" : "checking");
    void check();
    return () => { cancelled = true; controller.abort(); clearTimeout(timer); };
  }, [awaitingPayment, checkVersion, t]);

  async function subscribe() {
    if (submitting.current || phase !== "choosing" || awaitingPayment) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    const controller = new AbortController();
    request.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 20_000);
    try {
      const response = await fetch("/api/billing/checkout", {
        method: "POST", credentials: "same-origin", cache: "no-store", signal: controller.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan: "Basic", billingCycle: "monthly" }),
      });
      const body = await response.json();
      if (!mounted.current) return;
      if (!response.ok || body?.trialExtended) throw new Error("checkout_unavailable");
      if (body?.recoveredSubscription === true) {
        setRecoveredPayment(true);
        setCheckVersion(version => version + 1);
        return;
      }
      const url = new URL(body?.url);
      if (url.protocol !== "https:" || !["checkout.stripe.com", "billing.stripe.com"].includes(url.hostname)
          || url.username || url.password || url.port) throw new Error("checkout_invalid");
      window.location.assign(url.toString());
    } catch {
      if (mounted.current) setError(t("paymentFailed"));
    } finally {
      clearTimeout(timeout);
      if (request.current === controller) request.current = null;
      submitting.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  const content = <div className={styles.body}>
      {onClose ? <button type="button" className={styles.close} aria-label={t("basicClose")} onClick={onClose}>×</button> : null}
      <header className={styles.header}>
        <p className={styles.brand}>iNrCy {s("subscription_basic_name")}</p>
        <h1 id={titleId}>{t("basicTitle")}</h1>
        <p id={descriptionId}>{t("basicBody")}</p>
        {email ? <p className={styles.email}>{email}</p> : null}
      </header>
      <section className={styles.card} aria-label={`iNrCy ${s("subscription_basic_name")}`}>
        <p className={styles.price}>{amount} <small>{t("priceUnit")}</small></p>
        <p className={styles.commitment}>{t("basicCommitment")}</p>
        <p className={styles.benefit}>{s("subscription_basic_benefit")}</p>
        <details className={styles.features}><summary>{t("details")}</summary><SubscriptionPlanFeatures edition="basic" /></details>
      </section>
      {phase === "checking" || phase === "waiting" ? <p className={styles.status} role="status">{t(phase === "waiting" ? "waiting" : "checking")}</p> : null}
      {checkout === "cancel" && phase === "choosing" ? <p className={styles.notice} role="status">{t("cancelled")}</p> : null}
      {awaitingPayment && phase === "choosing" ? <p className={styles.notice} role="status">{t("pending")}</p> : null}
      <footer className={styles.footer}>
        {!awaitingPayment && phase !== "error" ? <button type="button" className={styles.primary}
          onClick={() => { void subscribe(); }} disabled={busy || phase !== "choosing"}>
          {busy ? t("opening") : t("continue", { amount })}
        </button> : null}
        {phase === "error" || awaitingPayment && phase === "choosing" ? <button type="button" className={styles.primary}
          disabled={busy} onClick={() => setCheckVersion(version => version + 1)}>{t("retry")}</button> : null}
        {error ? <p role="alert" className={styles.error}>{error}</p> : null}
        <details className={styles.paymentTerms}><summary>{t("paymentTerms")}</summary>
          <div><p>{t("basicPaymentNotice")}</p><p>{t("cancellationNotice")}</p><p>{s("standard_taxes_checkout")}</p>
            <a href={BASIC_NAVIGATION_LINKS.terms} target="_blank" rel="noopener noreferrer">{t("terms")}</a></div>
        </details>
      </footer>
      <div className={styles.links}>
        <a href={BASIC_NAVIGATION_LINKS.contact} target="_blank" rel="noopener noreferrer">{t("help")}</a>
        <form action={withBasicNavigation("/api/auth/sign-out", true)} method="post"><button type="submit">{t("signOut")}</button></form>
      </div>
    </div>;
  if (mode === "panel") return <section className={styles.panel} data-basic-subscription="true"
    aria-labelledby={titleId}>{content}</section>;
  return <dialog ref={dialog} className={styles.dialog} data-basic-subscription="true"
    aria-labelledby={titleId} aria-describedby={descriptionId}
    onCancel={event => { event.preventDefault(); onClose?.(); }}>{content}</dialog>;
}
