"use client";

import { useLayoutEffect, useRef, useState, type ReactNode, type SyntheticEvent, type KeyboardEvent } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import DirectSignupPlans from "@/app/activer-mon-compte/DirectSignupPlans";
import { isBasicSignupAccountPanel } from "@/lib/directSignupPolicy";
import styles from "./BasicSignupDashboardGate.module.css";

type Props = { locked: boolean; email: string; children: ReactNode };
const ACCOUNT_ACCESS = '[data-dashboard-action="account"],[data-basic-account-access="true"]';
const CONTROLS = 'button,a[href],input,select,textarea,[role="button"],[role="tab"],[tabindex],[contenteditable="true"],video,audio';

function isAccountAccess(target: EventTarget | null) {
  return target instanceof Element && !target.closest("[data-dashboard-assistant-trigger]")
    && Boolean(target.closest(ACCOUNT_ACCESS));
}

/** Only account security and the Basic subscription are usable before activation. */
export default function BasicSignupDashboardGate({ locked, email, children }: Props) {
  const t = useTranslations("auth.directSignup");
  const accountT = useTranslations("dashboard.topbar");
  const params = useSearchParams();
  const [open, setOpen] = useState(() => !isBasicSignupAccountPanel(params.get("panel")));
  const background = useRef<HTMLDivElement>(null);
  const activation = useRef<HTMLButtonElement>(null);
  const checkout = params.get("checkout") === "success" ? "success" : params.get("checkout") === "cancel" ? "cancel" : null;

  useLayoutEffect(() => {
    if (!locked || !background.current) return;
    const root = background.current;
    const changed = new Set<HTMLElement>();
    const update = () => {
      for (const element of root.querySelectorAll<HTMLElement>(CONTROLS)) {
        if (element.closest(ACCOUNT_ACCESS) || element.querySelector(ACCOUNT_ACCESS)) {
          if (changed.delete(element)) element.inert = false;
        } else if (!element.inert) {
          element.inert = true;
          changed.add(element);
        }
      }
    };
    update();
    const observer = new MutationObserver(update);
    observer.observe(root, { childList: true, subtree: true });
    return () => { observer.disconnect(); for (const element of changed) element.inert = false; };
  }, [locked]);

  useLayoutEffect(() => {
    if (locked && !open) activation.current?.focus({ preventScroll: true });
  }, [locked, open]);

  if (!locked) return <>{children}</>;

  function reopen(event: SyntheticEvent) {
    if (isAccountAccess(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
    setOpen(true);
  }
  function blockKey(event: KeyboardEvent) {
    if (isAccountAccess(event.target)) return;
    if (event.key === "Tab" || ["ArrowDown", "ArrowUp", "PageDown", "PageUp", "Home", "End"].includes(event.key)) return;
    if (event.ctrlKey || event.metaKey) { event.stopPropagation(); return; }
    reopen(event);
  }

  return <>
    <div ref={background} className={styles.locked} data-basic-dashboard-locked="true"
      onClickCapture={reopen} onSubmitCapture={reopen} onKeyDownCapture={blockKey}
      onBeforeInputCapture={reopen} onChangeCapture={reopen} onDropCapture={reopen}>{children}</div>
    <button ref={activation} type="button" className={styles.activation}
      data-testid="basic-dashboard-activation" onClick={() => setOpen(true)} onKeyDown={blockKey}>{t("basicReopen")}</button>
    <a className={styles.mobileAccount} data-basic-account-access="true" href="/dashboard?panel=compte&panelSource=settings">{accountT("myAccount")}</a>
    {open ? <DirectSignupPlans email={email} checkout={checkout} onClose={() => setOpen(false)} /> : null}
  </>;
}
