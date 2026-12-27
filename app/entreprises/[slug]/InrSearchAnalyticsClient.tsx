"use client";

import { useEffect } from "react";
import { detectSource } from "./inrSearchSource";

const VISITOR_STORAGE_KEY = "inrcy.inrsearch.visitor";

type Props = {
  slug: string;
};

function getVisitorId() {
  try {
    const existing = window.sessionStorage.getItem(VISITOR_STORAGE_KEY);
    if (existing) return existing;
    const next = typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `v_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
    window.sessionStorage.setItem(VISITOR_STORAGE_KEY, next);
    return next;
  } catch {
    return `s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  }
}

function privacySafeUrl(value: string | null | undefined) {
  const raw = String(value || "").trim();
  if (!raw) return null;
  try {
    const url = new URL(raw, window.location.origin);
    if (!/^https?:$/.test(url.protocol)) return null;
    return `${url.origin}${url.pathname}`.slice(0, 700);
  } catch {
    return null;
  }
}

function sendEvent(slug: string, payload: Record<string, unknown>) {
  const body = JSON.stringify({
    slug,
    visitorId: getVisitorId(),
    source: detectSource(window.location.search, document.referrer),
    referrer: privacySafeUrl(document.referrer),
    pathname: window.location.pathname,
    ...payload,
  });

  if (navigator.sendBeacon) {
    const sent = navigator.sendBeacon("/api/inr-search/track", new Blob([body], { type: "application/json" }));
    if (sent) return;
  }

  void fetch("/api/inr-search/track", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    keepalive: true,
    credentials: "omit",
  }).catch(() => undefined);
}

export default function InrSearchAnalyticsClient({ slug }: Props) {
  useEffect(() => {
    sendEvent(slug, { eventType: "page_view" });

    const handleClick = (event: MouseEvent) => {
      const target = event.target instanceof Element
        ? event.target.closest<HTMLElement>("[data-inrsearch-action]")
        : null;
      if (!target) return;
      const rawTarget = target.dataset.inrsearchTarget || (target instanceof HTMLAnchorElement ? target.href : null);
      sendEvent(slug, {
        eventType: "action_click",
        actionKey: target.dataset.inrsearchAction || "other",
        targetUrl: privacySafeUrl(rawTarget),
      });
    };

    document.addEventListener("click", handleClick, { capture: true });
    return () => document.removeEventListener("click", handleClick, { capture: true });
  }, [slug]);

  return null;
}
