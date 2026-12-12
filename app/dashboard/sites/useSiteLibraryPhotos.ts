"use client";

import { useEffect, useState } from "react";
import type { SiteMediaLibraryItem } from "@/lib/sites/mediaContracts";
import { fetchSiteCreateMediaLibrary } from "./siteCreateMediaClient";

export function useSiteLibraryPhotos(accountId: string, active: boolean, pageCount: number) {
  const [result, setResult] = useState<{ accountId: string; items: SiteMediaLibraryItem[]; failed: boolean } | null>(null);
  useEffect(() => {
    if (!active) { setResult(null); return; }
    let current = true;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 10000);
    void fetchSiteCreateMediaLibrary(accountId, 0, controller.signal, true).then(library => {
      if (current) setResult({ accountId, items: library.items.filter(item => item.kind === "image"), failed: false });
    }).catch(() => {
      if (current) setResult({ accountId, items: [], failed: true });
    }).finally(() => window.clearTimeout(timeout));
    return () => { current = false; window.clearTimeout(timeout); controller.abort(); };
  }, [accountId, active]);
  const scoped = active && result?.accountId === accountId ? result : null;
  return { items: scoped?.items.slice(0, pageCount) ?? [], loading: active && !scoped, failed: scoped?.failed ?? false };
}
