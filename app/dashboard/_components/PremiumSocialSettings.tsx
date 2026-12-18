"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { isChannelReleased } from "@/lib/socialChannelRelease";
import { getActiveBrowserUserId } from "@/lib/browserAccountCache";
import type { ChannelBubbleRenderer } from "./channel-bubble.types";
import { useDashboardViewerAccess } from "./DashboardViewerAccessProvider";

type Channel = "snapchat" | "bluesky" | "dailymotion";
export type PremiumSocialState = { connected: boolean; requiresUpdate: boolean; label: string; url: string };
export type PremiumSocialChange = (channel: Channel, next: PremiumSocialState) => void;

type Profile = { id: string; label: string };
type ResponseData = {
  ok?: boolean; connected?: boolean; configured?: boolean; needsReconnect?: boolean; requiresUpdate?: boolean;
  label?: string | null; url?: string | null; profiles?: Profile[];
};

export default function PremiumSocialSettings({ channel, connection, renderBubble, onChange }: {
  channel: Channel;
  connection: PremiumSocialState;
  renderBubble: ChannelBubbleRenderer;
  onChange: PremiumSocialChange;
}) {
  const { activeAccountId, premiumSocialAccess, snapchatAccess } = useDashboardViewerAccess();
  const available = (channel === "bluesky" || premiumSocialAccess) && isChannelReleased(channel, snapchatAccess);
  const t = useTranslations("dashboard.channelBubble");
  const social = useTranslations("dashboard.premiumSocial");
  const callback = useSearchParams().get(channel);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState<"failed" | "unavailable" | null>(callback === "error" ? "failed" : null);
  const inflight = useRef<AbortController | null>(null);
  const base = "/api/integrations/" + channel;
  const isCurrent = useCallback(() => available && Boolean(activeAccountId) && (getActiveBrowserUserId() || activeAccountId) === activeAccountId, [activeAccountId, available]);

  // The dashboard already knows the account and its status. Recheck on an explicit
  // action or OAuth return, never just because a bubble moved into the centre.
  const sync = useCallback(async (action: "connect" | "status" | "disconnect" | "select-profile", profileId?: string) => {
    if (!isCurrent()) return;
    inflight.current?.abort();
    const ctrl = new AbortController();
    inflight.current = ctrl;
    setBusy(true);
    setIssue(null);
    const headers = { "X-Inrcy-Account-Id": activeAccountId };
    try {
      if (action === "disconnect" || action === "select-profile") {
        const response = await fetch(base + "/" + action, {
          method: "POST", cache: "no-store", signal: ctrl.signal, credentials: "same-origin",
          headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(profileId ? { profileId } : {}),
        });
        if (!response.ok || !(await response.json()).ok) throw new Error();
      }
      if (!isCurrent() || ctrl.signal.aborted) return;
      const response = await fetch(base + "/status", { cache: "no-store", signal: ctrl.signal, credentials: "same-origin", headers });
      const value: ResponseData = await response.json();
      if (!response.ok || value.ok === false) throw new Error();
      if (!isCurrent() || ctrl.signal.aborted) return;
      const requiresUpdate = Boolean(value.needsReconnect || value.requiresUpdate);
      const connected = value.connected === true && !requiresUpdate;
      const choices = channel === "snapchat" ? value.profiles ?? [] : [];
      setProfiles(choices);
      if (action === "connect" && !connected && !choices.length) {
        if (value.configured !== true) {
          setIssue("unavailable");
          return;
        }
        const url = new URL(base + "/start", window.location.origin);
        url.searchParams.set("returnTo", "/dashboard?panel=" + channel);
        window.location.assign(url.href);
        return;
      }
      onChange(channel, { connected, requiresUpdate,
        label: connected ? value.label || "" : "", url: connected && value.url?.startsWith("https://") ? value.url : "" });
    } catch { if (!ctrl.signal.aborted && isCurrent()) setIssue("failed"); }
    finally { if (!ctrl.signal.aborted && isCurrent()) setBusy(false); }
  }, [activeAccountId, base, channel, isCurrent, onChange]);

  useEffect(() => {
    if (callback === "select_profile" || callback === "connected") void sync("status");
    return () => inflight.current?.abort();
  }, [callback, sync]);

  if (!available) return null;
  const choosing = profiles.length > 0;
  const connected = connection.connected && !connection.requiresUpdate && !choosing;
  const href = connected && connection.url.startsWith("https://") ? connection.url : "";
  return renderBubble({
    status: connected ? "connected" : connection.requiresUpdate && !choosing ? "reconnect" : "available",
    accountConnected: connected || choosing,
    resourceLabel: connected ? connection.label : "",
    publicView: { href, disabled: !href },
    busy,
    onDisconnect: connected || choosing ? () => sync("disconnect") : undefined,
    onConnect: !connected && !choosing ? () => sync("connect") : undefined,
    options: profiles.map(profile => ({ value: profile.id, label: profile.label })),
    onSelect: choosing ? value => sync("select-profile", value) : undefined,
    error: issue === "unavailable" ? social("unavailable") : issue === "failed" ? t("failed") : null,
    notice: choosing ? social("chooseProfile") : null,
  });
}
