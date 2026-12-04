"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { useTranslations } from "next-intl";
import { getInrcyTooltipPosition } from "@/lib/inrcyTooltip";
import { isBrowserPopoverOpen } from "@/lib/browserPopover";
import CompatiblePopover from "./CompatiblePopover";
import styles from "./MediaGenerationWarning.module.css";

type Props = { id?: string; target: string; label: string; message: string };

export default function MediaGenerationWarning({ id, target, label, message }: Props) {
  const generatedId = useId();
  const popoverId = id ?? `${generatedId}-generation-warning-${target}`;
  const t = useTranslations("media");
  const trigger = useRef<HTMLButtonElement>(null);
  const popover = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<CSSProperties>({});
  const place = useCallback(() => {
    if (!trigger.current || !popover.current) return;
    const viewport = window.visualViewport;
    const width = viewport?.width ?? window.innerWidth, height = viewport?.height ?? window.innerHeight;
    const maxWidth = Math.max(1, width - 24), maxHeight = Math.max(1, height - 24);
    const bounds = popover.current.getBoundingClientRect();
    const next = getInrcyTooltipPosition(trigger.current.getBoundingClientRect(),
      { width: Math.min(bounds.width || 340, maxWidth), height: Math.min(bounds.height, maxHeight) },
      { width, height, left: viewport?.offsetLeft ?? 0, top: viewport?.offsetTop ?? 0 });
    setPosition(current => current.left === next.left && current.top === next.top && current.maxWidth === maxWidth && current.maxHeight === maxHeight
      ? current : { left: next.left, top: next.top, maxWidth, maxHeight });
  }, []);
  const close = useCallback(() => {
    popover.current?.hidePopover();
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }, []);
  useLayoutEffect(() => { if (open) place(); }, [open, label, message, place]);
  useEffect(() => {
    if (!open) return;
    const options = { passive: true };
    window.addEventListener("resize", place, options);
    window.addEventListener("scroll", place, { ...options, capture: true });
    window.visualViewport?.addEventListener("resize", place, options);
    window.visualViewport?.addEventListener("scroll", place, options);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      window.visualViewport?.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("scroll", place);
    };
  }, [open, place]);
  useEffect(() => {
    if (!open) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !isBrowserPopoverOpen(popover.current)) return;
      event.preventDefault(); event.stopPropagation(); close();
    };
    document.addEventListener("keydown", escape, true);
    return () => document.removeEventListener("keydown", escape, true);
  }, [open, close]);
  return <div className={styles.warning} data-inrcy-tooltip="off" onKeyDown={event => {
    if (event.key === "Escape" && isBrowserPopoverOpen(popover.current)) { event.preventDefault(); event.stopPropagation(); close(); }
  }}>
    <button ref={trigger} type="button" className={styles.trigger} data-generation-warning-trigger={target}
      aria-label={label} aria-haspopup="dialog" aria-expanded={open} aria-controls={popoverId}
      popoverTarget={popoverId} popoverTargetAction="toggle" onClick={event => {
        event.preventDefault(); event.stopPropagation(); popover.current?.togglePopover();
      }}>
      <svg className={styles.icon} data-generation-warning-icon aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <path d="M10.3 4.7 2.4 18.4A2 2 0 0 0 4.1 21h15.8a2 2 0 0 0 1.7-2.6L13.7 4.7a2 2 0 0 0-3.4 0Z" />
        <path d="M12 9v4m0 4h.01" strokeLinecap="round" />
      </svg>
    </button>
    <CompatiblePopover ref={popover} id={popoverId} popover="auto" role="dialog" className={styles.popover} style={position}
      data-generation-warning-popover={target} aria-labelledby={`${popoverId}-label`} aria-describedby={`${popoverId}-message`}
      onBeforeToggle={event => { if (event.newState === "open") place(); }}
      onToggle={event => {
        const next = event.newState === "open"; setOpen(next);
        if (next) { place(); closeButton.current?.focus({ preventScroll: true }); }
        else if (popover.current?.contains(document.activeElement)) trigger.current?.focus({ preventScroll: true });
      }}
      onCancel={close} onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); } }}>
      <header className={styles.header}><strong id={`${popoverId}-label`}>{label}</strong>
        <button ref={closeButton} type="button" className={styles.close} aria-label={t("ai_generator_video_settings_close")}
          onClick={event => { event.preventDefault(); event.stopPropagation(); close(); }}>×</button>
      </header>
      <p id={`${popoverId}-message`} className={styles.message} data-generation-warning-target={target}>{message}</p>
    </CompatiblePopover>
  </div>;
}
