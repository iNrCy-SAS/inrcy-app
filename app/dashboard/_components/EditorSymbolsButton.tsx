"use client";

import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useTranslations } from "next-intl";
import styles from "./EditorLinkDialog.module.css";

type Props = {
  onBeforeOpen: () => void;
  onPick: (symbol: string, asList: boolean) => void;
  disabled?: boolean;
  buttonStyle?: CSSProperties;
};

const markers = ["•", "–", "-", "1.", "✓", "☐"];
const arrows = ["→", "←", "↑", "↓", "↗", "⇒"];
const typography = ["«", "»", "…", "—", "–", "•"];
const signs = ["€", "©", "®", "™", "°", "±", "✓", "★", "×", "÷", "≠", "∞"];

export default function EditorSymbolsButton({ onBeforeOpen, onPick, disabled, buttonStyle }: Props) {
  const t = useTranslations("mails");
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const keyboard = useRef(false);
  const [target, setTarget] = useState<Element | null>(null);
  const label = t("editor_symbols_button");

  useLayoutEffect(() => {
    if (disabled) { setTarget(null); return; }
    const anchor = trigger.current;
    const popup = panel.current;
    if (!target || !anchor || !popup) return;
    const viewport = window.visualViewport;
    const position = () => {
      const rect = anchor.getBoundingClientRect();
      const left = (viewport?.offsetLeft ?? 0) + 10;
      const top = (viewport?.offsetTop ?? 0) + 10;
      const width = (viewport?.width ?? window.innerWidth) - 20;
      const height = (viewport?.height ?? window.innerHeight) - 20;
      popup.style.maxWidth = width + "px";
      const rightmost = left + width - popup.offsetWidth;
      const below = top + height - rect.bottom - 8;
      const above = rect.top - top - 8;
      const up = below < popup.scrollHeight + 2 && above > below;
      // On a short screen the panel scrolls on the roomier side of the button.
      popup.style.maxHeight = Math.min(height, Math.max(140, up ? above : below)) + "px";
      const y = up ? rect.top - popup.offsetHeight - 8 : rect.bottom + 8;
      popup.style.left = Math.max(left, Math.min(rect.right - popup.offsetWidth, rightmost)) + "px";
      popup.style.top = Math.max(top, Math.min(y, top + height - popup.offsetHeight)) + "px";
    };
    const outside = (event: Event) => {
      const node = event.target as Node;
      if (!anchor.contains(node) && !popup.contains(node)) setTarget(null);
    };
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      setTarget(null);
      anchor.focus({ preventScroll: true });
    };
    position();
    if (keyboard.current) popup.querySelector<HTMLButtonElement>("[data-symbol]")?.focus({ preventScroll: true });
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    viewport?.addEventListener("resize", position);
    viewport?.addEventListener("scroll", position);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape, true);
    return () => {
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
      viewport?.removeEventListener("resize", position);
      viewport?.removeEventListener("scroll", position);
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape, true);
    };
  }, [target, disabled]);

  const navigate = (event: KeyboardEvent<HTMLDivElement>) => {
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("[data-symbol]"));
    const index = buttons.indexOf(event.target as HTMLButtonElement);
    if (index < 0) return;
    const step: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, ArrowUp: -6, ArrowDown: 6, Home: -index, End: buttons.length - 1 - index };
    if (!Object.hasOwn(step, event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    buttons[(index + step[event.key] + buttons.length) % buttons.length].focus();
  };

  const group = (title: string, symbols: string[], listLabels?: string[]) => (
    <div role="group" aria-label={title} className={styles.symbolsGroup}>
      <div className={styles.symbolsCaption}>{title}</div>
      {symbols.map((symbol, index) => {
        const name = listLabels?.[index] ?? t("editor_symbols_insert", { symbol });
        return (
          <button type="button" key={symbol} title={name} aria-label={name} data-symbol={symbol} data-list={!!listLabels}
            onMouseDown={event => event.preventDefault()} onClick={() => { setTarget(null); onPick(symbol, !!listLabels); }}>
            {symbol}
          </button>
        );
      })}
    </div>
  );

  return <>
    <button ref={trigger} type="button" disabled={disabled} title={label} aria-label={label} aria-haspopup="dialog"
      aria-controls={target ? id : undefined} aria-expanded={!!target}
      style={{ ...buttonStyle, display: "inline-flex", alignItems: "center", justifyContent: "center", paddingInline: 0 }}
      onPointerDown={() => { if (!target) onBeforeOpen(); }} onMouseDown={event => event.preventDefault()}
      onClick={event => {
        if (target) { setTarget(null); return; }
        keyboard.current = event.detail === 0;
        if (keyboard.current) onBeforeOpen();
        setTarget(event.currentTarget.closest("dialog[open]") || document.body);
      }}>
      <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <circle cx="4" cy="5" r="1.7" /><circle cx="4" cy="12" r="1.7" /><circle cx="4" cy="19" r="1.7" />
        <path d="M9 5h12M9 12h12M9 19h12" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      </svg>
    </button>
    {target && !disabled && createPortal(
      <div ref={panel} id={id} role="dialog" aria-label={label} data-editor-symbols className={styles.symbolsPanel} onKeyDown={navigate}>
        <div className={styles.symbolsHeading}>
          {label}
          <button type="button" aria-label={t("fermer_5ab4ec64")} onClick={() => { setTarget(null); trigger.current?.focus({ preventScroll: true }); }}>×</button>
        </div>
        {group(t("editor_symbols_lists"), markers, [
          t("editor_symbols_bullets"), t("editor_symbols_dashes"), t("editor_symbols_hyphens"),
          t("editor_symbols_numbers"), t("editor_symbols_ticks"), t("editor_symbols_boxes"),
        ])}
        {group(t("editor_symbols_arrows"), arrows)}
        {group(t("editor_symbols_typography"), typography)}
        {group(t("editor_symbols_signs"), signs)}
      </div>, target,
    )}
  </>;
}
