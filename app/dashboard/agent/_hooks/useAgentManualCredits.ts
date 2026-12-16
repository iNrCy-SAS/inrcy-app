"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { InrAgentManualCreditAvailability } from "@/lib/inrAgentManualCreditPolicy";
import { getActiveBrowserUserId } from "@/lib/browserAccountCache";

/** Refresh on return, after an action/settings change, and while the tab is visible. */
export function useAgentManualCredits(
  refreshKey: string,
  enabled = true,
  initialManualCredits?: InrAgentManualCreditAvailability | null,
) {
  const [availability,setAvailability] = useState<InrAgentManualCreditAvailability | null>(null);
  const requestVersion = useRef(0);
  const consumed = useRef<InrAgentManualCreditAvailability | null>(null);
  const invalidatePendingRequests = useCallback(() => ++requestVersion.current, []);
  const refresh = useCallback(async () => {
    if (!enabled) return {ready:false,allowed:false,unlimited:false,remaining:null,required:0} satisfies InrAgentManualCreditAvailability;
    const accountId = getActiveBrowserUserId();
    const version = invalidatePendingRequests();
    let value: InrAgentManualCreditAvailability = {ready:false,allowed:false,unlimited:false,remaining:null,required:0};
    try {
      const response = await fetch("/api/agent/settings",{cache:"no-store"});
      const payload = await response.json();
      const candidate = payload?.manualPublishCredits;
      if (response.ok && typeof candidate?.allowed === "boolean" && typeof candidate?.ready === "boolean") value = candidate;
    } catch { /* Keep the manual button unavailable until the balance is verified. */ }
    if (version !== requestVersion.current || accountId !== getActiveBrowserUserId()) {
      return {ready:false,allowed:false,unlimited:false,remaining:null,required:0};
    }
    setAvailability(value);
    return value;
  },[enabled,invalidatePendingRequests]);
  useEffect(() => {
    setAvailability(null);
    // null means the workspace is still reading the account's settings.
    // Consume its balance once; later edits and explicit checks need a fresh GET.
    if (!enabled || initialManualCredits === null) { invalidatePendingRequests(); return; }
    if (initialManualCredits && consumed.current !== initialManualCredits) {
      consumed.current = initialManualCredits;
      setAvailability(initialManualCredits);
    } else {
      void refresh();
    }
    const onFocus = () => { if (document.visibilityState === "visible") void refresh(); };
    window.addEventListener("focus",onFocus);
    document.addEventListener("visibilitychange",onFocus);
    const interval = window.setInterval(onFocus,60_000);
    return () => {
      invalidatePendingRequests();
      window.removeEventListener("focus",onFocus);
      document.removeEventListener("visibilitychange",onFocus);
      window.clearInterval(interval);
    };
  },[enabled,initialManualCredits,invalidatePendingRequests,refresh,refreshKey]);
  return {availability: enabled && initialManualCredits !== null ? availability : null,refresh};
}
