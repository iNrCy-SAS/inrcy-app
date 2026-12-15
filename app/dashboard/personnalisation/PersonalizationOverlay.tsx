"use client";

import { useTranslations } from "next-intl";
import React from "react";
import { createPortal } from "react-dom";
import PersonalizationWorkspace from "./PersonalizationWorkspace";

type PersonalizationOverlayProps = {
  onClose: () => void;
  portalTarget?: Element;
  startSection?: "company" | "communication";
  returnLabel?: string;
};

function getFocusableElements(container: HTMLElement | null) {
  if (!container) return [];
  const selector =
    'button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';
  const controlledPortals = Array.from(
    container.querySelectorAll<HTMLElement>("[aria-controls]"),
  ).flatMap((control) => {
    const controlledId = control.getAttribute("aria-controls");
    const controlled = controlledId ? document.getElementById(controlledId) : null;
    return controlled ? Array.from(controlled.querySelectorAll<HTMLElement>(selector)) : [];
  });
  return Array.from(new Set([
    ...Array.from(container.querySelectorAll<HTMLElement>(selector)),
    ...controlledPortals,
  ])).filter(
    (element) =>
      !element.hasAttribute("aria-hidden") &&
      !element.closest("[inert]") &&
      element.getClientRects().length > 0,
  );
}

export default function PersonalizationOverlay({ onClose, portalTarget, startSection = "communication", returnLabel }: PersonalizationOverlayProps) {
  const t = useTranslations("dashboard.personalization");
  const [viewportHeight, setViewportHeight] = React.useState("100dvh");
  const [viewportOffsetTop, setViewportOffsetTop] = React.useState(0);
  const workspaceRef = React.useRef<HTMLDivElement | null>(null);
  const previousFocusRef = React.useRef<HTMLElement | null>(null);

  React.useLayoutEffect(() => {
    const workspace = workspaceRef.current;
    if (!workspace) return;

    previousFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const previousOverflow = document.body.style.overflow;
    const previousPageOverflow = document.documentElement.style.overflow;

    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";
    workspace.focus({ preventScroll: true });

    return () => {
      document.body.style.overflow = previousOverflow;
      document.documentElement.style.overflow = previousPageOverflow;
      previousFocusRef.current?.focus({ preventScroll: true });
    };
  }, []);

  React.useEffect(() => {
    const updateViewport = () => {
      setViewportHeight(`${Math.round(window.visualViewport?.height || window.innerHeight)}px`);
      setViewportOffsetTop(
        Math.max(0, Math.round(window.visualViewport?.offsetTop || 0)),
      );
    };
    updateViewport();
    window.addEventListener("resize", updateViewport);
    window.addEventListener("orientationchange", updateViewport);
    window.visualViewport?.addEventListener("resize", updateViewport);
    window.visualViewport?.addEventListener("scroll", updateViewport);
    return () => {
      window.removeEventListener("resize", updateViewport);
      window.removeEventListener("orientationchange", updateViewport);
      window.visualViewport?.removeEventListener("resize", updateViewport);
      window.visualViewport?.removeEventListener("scroll", updateViewport);
    };
  }, []);

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const workspace = workspaceRef.current;
      if (!workspace) return;
      if (event.key !== "Tab" || document.querySelector("#inrcy-dialog-title, #business-dna-schedule-title")) return;

      const focusable = getFocusableElements(workspace);
      if (!focusable.length) {
        event.preventDefault();
        workspace.focus();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const activeElement =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      if (
        !workspace.contains(activeElement) &&
        (!activeElement || !focusable.includes(activeElement))
      ) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      ref={workspaceRef}
      role="dialog"
      aria-modal="true"
      aria-label={t("title")}
      tabIndex={-1}
      data-personalization-overlay
      style={{
        position: "fixed",
        inset: `${viewportOffsetTop}px 0 auto`,
        height: viewportHeight,
        zIndex: 9999,
        boxSizing: "border-box",
        background: "var(--inrcy-theme-page-background, #0b1428)",
        overflowY: "auto",
        overscrollBehavior: "contain",
        isolation: "isolate",
      }}
    >
      <PersonalizationWorkspace onClose={onClose} startSection={startSection} returnLabel={returnLabel} />
    </div>,
    portalTarget ?? document.body,
  );
}
