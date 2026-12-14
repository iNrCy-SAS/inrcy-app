"use client";

import { useDashboardViewerAccess } from "../../_components/DashboardViewerAccessProvider";
import { filterMetaPilotPayload, filterMetaPilotItems, isMetaPilotChannelVisible } from "@/lib/metaChannelUiAccess";
import { useTranslations } from "next-intl";
import { useEffect, useEffectEvent, useMemo, useRef, useState, type SetStateAction } from "react";
import {
  getActiveBrowserUserId,
  readAccountCacheValue,
  writeAccountCacheValue,
} from "@/lib/browserAccountCache";
import { subscribeToChannelConnectionUpdates } from "@/lib/channelConnectionUpdates";
import type { InrAgentPublicationOptionAccess } from "@/lib/inrAgentAdminPublishPolicy";
import {
  INR_AGENT_DEFAULT_SETTINGS,
  sanitizeInrAgentSettings,
  type InrAgentSettings,
} from "@/lib/inrAgentSettings";
import type {
  AgentActionsResponse,
  AgentPreparedAction,
  AgentScheduledAction,
  CachedAgentViewSnapshot,
  ConnectedChannelMap,
  LoadState,
  ActionsLoadState,
  SaveState,
  ScheduledActionsResponse,
} from "../_lib/agent.types";
import {
  DASHBOARD_CHANNEL_STATE_CACHE_KEY,
  INR_AGENT_VIEW_CACHE_KEY,
  INR_AGENT_VIEW_CACHE_MAX_AGE_MS,
} from "../_lib/agent.config";
import {
  isCachedPreparedAction,
  isCachedScheduledAction,
  sanitizeCachedConnectedChannels,
  settingsToConfigs,
} from "../_lib/agent.settings";
import { asRecord } from "../_lib/agent.utils";
import {
  agentPublicationHistoryWindow,
  type AgentPublicationHistoryItem,
} from "@/lib/inrAgentPublicationHistory";
import type { AutomationConfig, AutomationKey } from "../_lib/agent.types";
import {
  filterStandardAgentItems,
  restrictInrAgentSettingsForStandard,
  filterManualBoosterPublicationSchedules,
} from "@/lib/standardAgentPolicy";

function channelMapFromConnectionStates(payload: unknown): ConnectedChannelMap {
  const states = asRecord(payload) || {};
  const isUsable = (key: string) => {
    const state = asRecord(states[key]) || {};
    return Boolean(state.connected) && state.requiresUpdate !== true;
  };

  return {

    siteWeb: isUsable("site_web"),
    gmb: isUsable("gmb"),
    inrSearch: isUsable("inr_search"),
    facebook: isUsable("facebook"),
    instagram: isUsable("instagram"),
    threads: isUsable("threads"),
    snapchat: isUsable("snapchat"),
    bluesky: isUsable("bluesky"),
    dailymotion: isUsable("dailymotion"),
    linkedin: isUsable("linkedin"),
    x: isUsable("x"),
    tiktok: isUsable("tiktok"),
    youtube: isUsable("youtube_shorts"),
    pinterest:
      isUsable("pinterest") &&
      Boolean((asRecord(states.pinterest) || {}).default_board_id),
    mails: isUsable("mails"),
  };
}

function visibleConnectedChannels(
  channels: ConnectedChannelMap, metaPilotEnabled: boolean, premiumSocialAccess: boolean, xChannelAccess: boolean, snapchatAccess: boolean,
): ConnectedChannelMap {
  const visible = (key: keyof ConnectedChannelMap) => Boolean(channels[key])
    && isMetaPilotChannelVisible(key, metaPilotEnabled, premiumSocialAccess, xChannelAccess, snapchatAccess);
  return {
    ...channels, x: visible("x"), threads: visible("threads"), snapchat: visible("snapchat"),
    bluesky: visible("bluesky"), dailymotion: visible("dailymotion"),
  };
}

function readCachedAgentConnectedChannels(): ConnectedChannelMap | null {
  if (typeof window === "undefined") return null;

  try {
    const raw = readAccountCacheValue(DASHBOARD_CHANNEL_STATE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    const parsedRecord = asRecord(parsed);
    const nestedState = asRecord(parsedRecord?.state);
    const state = nestedState || parsedRecord;
    if (!state) return null;
    const hasConnectionHint = [
      "siteWebSavedUrl",
      "siteWebUrl",
      "gmbConnected",
      "inrSearchConnected",
      "facebookPageConnected",
      "instagramConnected",
      "linkedinConnected",
      "xConnected",
      "tiktokConnected",
      "youtubeShortsConnected",
      "pinterestConnected",
      "mailAccountsConnectedCount",
    ].some((key) => Object.prototype.hasOwnProperty.call(state, key));
    if (!hasConnectionHint) return null;

    return {

      siteWeb: Boolean(state.siteWebSavedUrl || state.siteWebUrl),
      gmb: Boolean(
        state.gmbConnected && state.gmbConnectionStatus !== "needs_update",
      ),
      inrSearch: Boolean(state.inrSearchConnected),
      facebook: Boolean(
        state.facebookPageConnected &&
          state.facebookConnectionStatus !== "needs_update",
      ),
      instagram: Boolean(
        state.instagramConnected &&
          state.instagramConnectionStatus !== "needs_update",
      ),
      linkedin: Boolean(
        state.linkedinConnected &&
          state.linkedinConnectionStatus !== "needs_update",
      ),
      x: Boolean(
        state.xConnected &&
          state.xConnectionStatus !== "needs_update" &&
          state.xRequiresUpdate !== true,
      ),
      tiktok: Boolean(state.tiktokConnected),
      youtube: Boolean(state.youtubeShortsConnected),
      // Never trust a dashboard cache for a destination-sensitive channel.
      // The live /channel-states response below will turn Pinterest back on
      // only when a valid default board is present.
      threads: false,
      snapchat: false,
      bluesky: false,
      dailymotion: false,
      pinterest: false,
      mails:
        Math.max(0, Math.round(Number(state.mailAccountsConnectedCount) || 0)) >
        0,
    };
  } catch {
    return null;
  }
}

function readCachedAgentViewSnapshot(): CachedAgentViewSnapshot | null {
  if (typeof window === "undefined") return null;

  try {
    const raw = readAccountCacheValue(INR_AGENT_VIEW_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedAgentViewSnapshot>;
    const savedAt = Number(parsed?.savedAt || 0);
    if (
      parsed?.version !== 1 ||
      !Number.isFinite(savedAt) ||
      Date.now() - savedAt > INR_AGENT_VIEW_CACHE_MAX_AGE_MS
    ) {
      return null;
    }

    const settings = parsed.settings
      ? sanitizeInrAgentSettings(parsed.settings)
      : undefined;
    const connectedChannels = sanitizeCachedConnectedChannels(
      parsed.connectedChannels,
    );
    if (connectedChannels) connectedChannels.pinterest = false;
    const actions = Array.isArray(parsed.actions)
      ? parsed.actions.filter(isCachedPreparedAction).slice(0, 120)
      : undefined;
    const scheduledActions = Array.isArray(parsed.scheduledActions)
      ? parsed.scheduledActions.filter(isCachedScheduledAction).slice(0, 80)
      : undefined;

    if (
      !settings &&
      !connectedChannels &&
      !actions?.length &&
      !scheduledActions?.length
    ) {
      return null;
    }

    return {
      version: 1,
      savedAt,
      settings,
      connectedChannels: connectedChannels || undefined,
      actions,
      scheduledActions,
      tableMissing: Boolean(parsed.tableMissing),
      scheduledActionsTableMissing: Boolean(
        parsed.scheduledActionsTableMissing,
      ),
    };
  } catch {
    return null;
  }
}

export function writeCachedAgentViewSnapshot(
  patch: Partial<Omit<CachedAgentViewSnapshot, "version" | "savedAt">>,
) {
  if (typeof window === "undefined") return;

  try {
    const current = readCachedAgentViewSnapshot();
    const next: CachedAgentViewSnapshot = {
      version: 1,
      savedAt: Date.now(),
      settings: patch.settings ?? current?.settings,
      connectedChannels:
        patch.connectedChannels ?? current?.connectedChannels,
      actions: (patch.actions ?? current?.actions ?? []).slice(0, 120),
      scheduledActions: (
        patch.scheduledActions ??
        current?.scheduledActions ??
        []
      ).slice(0, 80),
      tableMissing: patch.tableMissing ?? current?.tableMissing ?? false,
      scheduledActionsTableMissing:
        patch.scheduledActionsTableMissing ??
        current?.scheduledActionsTableMissing ??
        false,
    };

    writeAccountCacheValue(INR_AGENT_VIEW_CACHE_KEY, JSON.stringify(next));
  } catch {
    // Le cache ne doit jamais bloquer l'interface iNrAgent.
  }
}

export async function warmAgentRuntimeSnapshot({ manualPlanningOnly = false }: { manualPlanningOnly?: boolean } = {}) {
  if (typeof window === "undefined") return;
  const cached = readCachedAgentViewSnapshot();

  const readJson = async (url: string) => {
    const response = await fetch(url, { method: "GET", cache: "no-store" });
    if (!response.ok) return null;
    return response.json().catch(() => null);
  };

  const [settingsResult, channelsResult, actionsResult, scheduledResult] = await Promise.allSettled([
    manualPlanningOnly || cached?.settings ? Promise.resolve(null) : readJson("/api/agent/settings"),
    cached?.connectedChannels ? Promise.resolve(null) : readJson("/api/integrations/channel-states"),
    manualPlanningOnly || Array.isArray(cached?.actions) ? Promise.resolve(null) : readJson("/api/agent/actions"),
    Array.isArray(cached?.scheduledActions) ? Promise.resolve(null) : readJson("/api/agent/scheduled-actions"),
  ]);

  const settingsPayload = settingsResult.status === "fulfilled" ? settingsResult.value : null;
  if (settingsPayload?.settings) {
    writeCachedAgentViewSnapshot({
      settings: sanitizeInrAgentSettings(settingsPayload.settings),
      tableMissing: Boolean(settingsPayload.tableMissing),
    });
  }

  const channelsPayload = channelsResult.status === "fulfilled" ? channelsResult.value : null;
  if (channelsPayload) {
    writeCachedAgentViewSnapshot({ connectedChannels: channelMapFromConnectionStates(channelsPayload) });
  }

  const actionsPayload = actionsResult.status === "fulfilled" ? actionsResult.value : null;
  if (Array.isArray(actionsPayload?.actions)) {
    writeCachedAgentViewSnapshot({
      actions: actionsPayload.actions,
      tableMissing: Boolean(actionsPayload.tableMissing),
    });
  }

  const scheduledPayload = scheduledResult.status === "fulfilled" ? scheduledResult.value : null;
  if (Array.isArray(scheduledPayload?.scheduledActions)) {
    writeCachedAgentViewSnapshot({
      scheduledActions: scheduledPayload.scheduledActions,
      scheduledActionsTableMissing: Boolean(scheduledPayload.tableMissing),
    });
  }
}

export function useAgentRuntimeData({
  standardMode = false,
  manualPlanningOnly = false,
}: {
  standardMode?: boolean;
  manualPlanningOnly?: boolean;
} = {}) {
  const { metaPilotEnabled, premiumSocialAccess, xChannelAccess, snapchatAccess, activeAccountId } = useDashboardViewerAccess();
  const i18nT = useTranslations("agent");
  // The server and the browser must produce the same first render. Browser
  // caches are restored immediately after hydration, then refreshed from the
  // authoritative APIs in the background.
  const deterministicInitialSettings = filterMetaPilotPayload(standardMode
    ? restrictInrAgentSettingsForStandard(INR_AGENT_DEFAULT_SETTINGS)
    : INR_AGENT_DEFAULT_SETTINGS, metaPilotEnabled, premiumSocialAccess, xChannelAccess, snapchatAccess);
  const cachedAgentSnapshotRef = useRef<CachedAgentViewSnapshot | null>(null);

  const [agentSettings, setAgentSettings] = useState<InrAgentSettings>(
    deterministicInitialSettings,
  );
  const [publicationAccess, setPublicationAccess] = useState<{ accountId: string; access: InrAgentPublicationOptionAccess } | null>(null);
  const [configs, setConfigs] = useState<
    Record<AutomationKey, AutomationConfig>
  >(() => settingsToConfigs(deterministicInitialSettings));
  // API reads that started before a local edit or save cannot replace it.
  const settingsRevisionRef = useRef(0);
  function updateConfigs(value: SetStateAction<Record<AutomationKey, AutomationConfig>>) {
    settingsRevisionRef.current += 1;
    setConfigs(value);
  }
  const [agentConnectedChannels, setAgentConnectedChannels] =
    useState<ConnectedChannelMap | null>(null);
  const [connectedChannelsAccountId, setConnectedChannelsAccountId] = useState<string | null>(null);
  const [connectedChannelsLoadState, setConnectedChannelsLoadState] =
    useState<LoadState>("loading");
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [tableMissing, setTableMissing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [actions, setActions] = useState<AgentPreparedAction[]>([]);
  const [historyPublications, setHistoryPublications] = useState<AgentPublicationHistoryItem[]>([]);
  const [scheduledActions, setScheduledActions] = useState<
    AgentScheduledAction[]
  >([]);
  const [scheduledActionsTableMissing, setScheduledActionsTableMissing] =
    useState(false);
  const [actionsLoadState, setActionsLoadState] =
    useState<ActionsLoadState>("loading");

  function showNotice(message: string) {
    setNotice(message);
    window.setTimeout(() => setNotice(null), 2600);
  }

  useEffect(() => {
    const cachedSnapshot = filterMetaPilotPayload(readCachedAgentViewSnapshot(), metaPilotEnabled, premiumSocialAccess, xChannelAccess, snapchatAccess);
    const cachedConnectedChannels =
      cachedSnapshot?.connectedChannels ?? readCachedAgentConnectedChannels();
    cachedAgentSnapshotRef.current = cachedSnapshot;

    if (!manualPlanningOnly && cachedSnapshot?.settings && settingsRevisionRef.current === 0) {
      const nextSettings = standardMode
        ? restrictInrAgentSettingsForStandard(cachedSnapshot.settings)
        : cachedSnapshot.settings;
      setAgentSettings(nextSettings);
      setConfigs(settingsToConfigs(nextSettings));
    }

    if (cachedConnectedChannels) {
      setAgentConnectedChannels(visibleConnectedChannels(cachedConnectedChannels, metaPilotEnabled, premiumSocialAccess, xChannelAccess, snapchatAccess));
      setConnectedChannelsAccountId(getActiveBrowserUserId());
      setConnectedChannelsLoadState("ready");
    }

    if (!manualPlanningOnly && Array.isArray(cachedSnapshot?.actions)) {
      setActions(
        standardMode
          ? filterStandardAgentItems(cachedSnapshot.actions)
          : cachedSnapshot.actions,
      );
      setActionsLoadState("ready");
    }

    if (Array.isArray(cachedSnapshot?.scheduledActions)) {
      setScheduledActions(
        manualPlanningOnly ? filterManualBoosterPublicationSchedules(cachedSnapshot.scheduledActions) : standardMode
          ? filterStandardAgentItems(cachedSnapshot.scheduledActions)
          : cachedSnapshot.scheduledActions,
      );
    }

    setTableMissing(Boolean(cachedSnapshot?.tableMissing));
    setScheduledActionsTableMissing(
      Boolean(cachedSnapshot?.scheduledActionsTableMissing),
    );
  }, [standardMode, metaPilotEnabled, premiumSocialAccess, xChannelAccess, snapchatAccess, manualPlanningOnly]);

  // Responses use the current view policy and locale without restarting the
  // account-scoped background read when the surrounding form rerenders.
  const onSettingsLoaded = useEffectEvent((ok: boolean, payload: { settings?: Partial<InrAgentSettings>; error?: string; tableMissing?: boolean; publicationOptionAccess?: InrAgentPublicationOptionAccess } | null, accountId: string, revision: number) => {
    if (!ok) {
      throw new Error(
        payload?.error || i18nT("agent_settings_unavailable"),
      );
    }

    const access = payload?.publicationOptionAccess;
    setPublicationAccess(typeof access?.highFrequency === "boolean" && typeof access.automaticPublish === "boolean"
      ? { accountId, access } : null);
    if (revision !== settingsRevisionRef.current) return;
    const sanitizedSettings = sanitizeInrAgentSettings(filterMetaPilotPayload(payload?.settings, metaPilotEnabled, premiumSocialAccess, xChannelAccess, snapchatAccess));
    const nextSettings = standardMode
      ? restrictInrAgentSettingsForStandard(sanitizedSettings)
      : sanitizedSettings;
    setAgentSettings(nextSettings);
    setConfigs(settingsToConfigs(nextSettings));
    setTableMissing((current) => current || Boolean(payload?.tableMissing));
    setLoadState("ready");
    writeCachedAgentViewSnapshot({
      settings: nextSettings,
      tableMissing: Boolean(payload?.tableMissing),
    });
  });
  const onSettingsLoadFailed = useEffectEvent(() => {
    setLoadState((current) => (current === "ready" ? current : "error"));
    if (!cachedAgentSnapshotRef.current?.settings) {
      setNotice(i18nT("agent_settings_unavailable"));
      window.setTimeout(() => setNotice(null), 2600);
    }
  });

  useEffect(() => {
    if (manualPlanningOnly) { setLoadState("ready"); return; }
    let alive = true;

    async function loadSettings() {
      const revision = settingsRevisionRef.current;
      setLoadState("loading");

      try {
        const response = await fetch("/api/agent/settings", {
          method: "GET",
          cache: "no-store",
        });
        const payload = (await response.json().catch(() => null)) as {
          settings?: Partial<InrAgentSettings>;
          publicationOptionAccess?: InrAgentPublicationOptionAccess;
          error?: string;
          tableMissing?: boolean;
        } | null;

        if (!alive) return;

        onSettingsLoaded(response.ok, payload, activeAccountId, revision);
      } catch {
        if (!alive) return;
        onSettingsLoadFailed();
      }
    }

    loadSettings();

    return () => {
      alive = false;
    };
  }, [manualPlanningOnly, activeAccountId]);

  const onConnectedChannelsLoaded = useEffectEvent((ok: boolean, payload: unknown, accountScope: string | null) => {
    if (!ok) {
      throw new Error(i18nT("agent_channels_unavailable"));
    }

    const nextConnectedChannels = visibleConnectedChannels(
      channelMapFromConnectionStates(payload), metaPilotEnabled, premiumSocialAccess, xChannelAccess, snapchatAccess,
    );
    setAgentConnectedChannels(nextConnectedChannels);
    setConnectedChannelsAccountId(accountScope);
    setConnectedChannelsLoadState("ready");
    writeCachedAgentViewSnapshot({
      connectedChannels: nextConnectedChannels,
    });
  });

  useEffect(() => {
    let alive = true;

    async function loadConnectedChannels() {
      const requestSeq = ++connectedChannelsRequestSeq;
      const accountScope = getActiveBrowserUserId();
      const isCurrent = () => alive && requestSeq === connectedChannelsRequestSeq && accountScope === getActiveBrowserUserId();
      setConnectedChannelsLoadState((current) =>
        current === "ready" ? current : "loading",
      );
      try {
        const response = await fetch("/api/integrations/channel-states", {
          cache: "no-store",
        });
        const payload = await response.json().catch(() => null);
        if (!isCurrent()) return;
        onConnectedChannelsLoaded(response.ok, payload, accountScope);
      } catch {
        if (!isCurrent()) return;
        setAgentConnectedChannels((current) => current ?? null);
        setConnectedChannelsLoadState((current) =>
          current === "ready" ? current : "error",
        );
      }
    }

    let connectedChannelsRequestSeq = 0;
    loadConnectedChannels();
    let lastConnectionRefresh = Date.now();
    const refreshWhenVisible = () => {
      if (document.visibilityState !== "visible" || Date.now() - lastConnectionRefresh < 10_000) return;
      lastConnectionRefresh = Date.now();
      void loadConnectedChannels();
    };
    const unsubscribeConnectionUpdates = subscribeToChannelConnectionUpdates(() => {
      lastConnectionRefresh = Date.now();
      void loadConnectedChannels();
    });
    window.addEventListener("focus", refreshWhenVisible);
    document.addEventListener("visibilitychange", refreshWhenVisible);

    return () => {
      alive = false;
      connectedChannelsRequestSeq += 1;
      window.removeEventListener("focus", refreshWhenVisible);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
      unsubscribeConnectionUpdates();
    };
  }, []);

  // Connection availability controls execution and selectable destinations. It
  // must never rewrite the user's saved selections, including from stale caches.

  async function refreshPublicationHistory(silent = false) {
    if (manualPlanningOnly) { setHistoryPublications([]); return; }
    const { from, to } = agentPublicationHistoryWindow();
    try {
      const params = new URLSearchParams({ from, to });
      const response = await fetch(`/api/agent/publication-history?${params}`, {
        method: "GET",
        cache: "no-store",
      });
      const payload = await response.json().catch(() => null) as {
        historyPublications?: AgentPublicationHistoryItem[];
      } | null;
      if (!response.ok || !Array.isArray(payload?.historyPublications)) {
        throw new Error("Lecture de l’historique iNr’Agent impossible.");
      }
      setHistoryPublications(filterMetaPilotItems(payload.historyPublications, metaPilotEnabled, premiumSocialAccess, xChannelAccess, snapchatAccess));
    } catch {
      if (!silent) showNotice(i18nT("agent_actions_unavailable"));
    }
  }

  async function refreshActions(silent = false, refreshHistory = true) {
    if (manualPlanningOnly) { setActions([]); return; }
    if (refreshHistory) void refreshPublicationHistory(silent);
    if (!silent) {
      setActionsLoadState((current) =>
        current === "ready" ? current : "loading",
      );
    }

    try {
      const response = await fetch("/api/agent/actions", {
        method: "GET",
        cache: "no-store",
      });
      const payload = (await response
        .json()
        .catch(() => null)) as AgentActionsResponse | null;

      if (!response.ok) {
        throw new Error(payload?.error || i18nT("agent_actions_unavailable"));
      }

      const loadedActions = Array.isArray(payload?.actions)
        ? payload.actions
        : [];
      const nextActions = standardMode
        ? filterStandardAgentItems(loadedActions)
        : loadedActions;
      const nextTableMissing = Boolean(payload?.tableMissing);
      setActions(filterMetaPilotItems(nextActions, metaPilotEnabled, premiumSocialAccess, xChannelAccess, snapchatAccess));
      if (payload?.tableMissing) setTableMissing(true);
      setActionsLoadState("ready");
      writeCachedAgentViewSnapshot({
        actions: nextActions,
        tableMissing: nextTableMissing,
      });
    } catch {
      setActionsLoadState((current) =>
        current === "ready" ? current : "error",
      );
      if (
        !silent &&
        actionsLoadState !== "ready" &&
        !Array.isArray(cachedAgentSnapshotRef.current?.actions)
      ) {
        showNotice(i18nT("agent_actions_unavailable"));
      }
    }
  }

  async function refreshScheduledActions(silent = false) {
    const accountScope = getActiveBrowserUserId();
    try {
      const response = await fetch("/api/agent/scheduled-actions", {
        method: "GET",
        cache: "no-store",
      });
      const payload = (await response
        .json()
        .catch(() => null)) as ScheduledActionsResponse | null;

      if (!response.ok) {
        throw new Error(
          payload?.error || i18nT("scheduled_actions_unavailable"),
        );
      }

      const loadedScheduledActions = Array.isArray(payload?.scheduledActions)
        ? payload.scheduledActions
        : [];
      if (accountScope !== getActiveBrowserUserId()) return false;
      const nextScheduledActions = manualPlanningOnly ? filterManualBoosterPublicationSchedules(loadedScheduledActions) : standardMode
        ? filterStandardAgentItems(loadedScheduledActions)
        : loadedScheduledActions;
      const nextScheduledTableMissing = Boolean(payload?.tableMissing);
      setScheduledActions(filterMetaPilotItems(nextScheduledActions, metaPilotEnabled, premiumSocialAccess, xChannelAccess, snapchatAccess));
      setScheduledActionsTableMissing(nextScheduledTableMissing);
      if (manualPlanningOnly) setActionsLoadState("ready");
      writeCachedAgentViewSnapshot({
        scheduledActions: nextScheduledActions,
        scheduledActionsTableMissing: nextScheduledTableMissing,
      });
      return true;
    } catch {
      if (manualPlanningOnly) setActionsLoadState("error");
      if (!silent) {
        showNotice(i18nT("scheduled_actions_unavailable"));
      }
      return false;
    }
  }

  async function refreshAssistantData(canApply: () => boolean): Promise<boolean> {
    if (manualPlanningOnly) return canApply() ? refreshScheduledActions(true) : false;
    const accountId = getActiveBrowserUserId();
    const revision = settingsRevisionRef.current;
    const { from, to } = agentPublicationHistoryWindow();
    try {
      const payloads = await Promise.all([
        "/api/agent/settings", "/api/agent/actions", "/api/agent/scheduled-actions",
        `/api/agent/publication-history?${new URLSearchParams({ from, to })}`,
      ].map(async path => { const response = await fetch(path, { cache: "no-store" }); if (!response.ok) throw new Error("Assistant refresh unavailable"); return response.json(); }));
      if (!canApply() || accountId !== getActiveBrowserUserId() || revision !== settingsRevisionRef.current) return false;
      const [settingsPayload, actionsPayload, scheduledPayload, historyPayload] = payloads;
      if (!settingsPayload?.settings || !Array.isArray(actionsPayload?.actions) || !Array.isArray(scheduledPayload?.scheduledActions) || !Array.isArray(historyPayload?.historyPublications)) return false;
      const sanitized = sanitizeInrAgentSettings(filterMetaPilotPayload(settingsPayload.settings, metaPilotEnabled, premiumSocialAccess, xChannelAccess, snapchatAccess));
      const settings = standardMode ? restrictInrAgentSettingsForStandard(sanitized) : sanitized;
      const nextActions = standardMode ? filterStandardAgentItems(actionsPayload.actions) : actionsPayload.actions;
      const nextScheduled = standardMode ? filterStandardAgentItems(scheduledPayload.scheduledActions) : scheduledPayload.scheduledActions;
      setAgentSettings(settings); setConfigs(settingsToConfigs(settings));
      setActions(filterMetaPilotItems(nextActions, metaPilotEnabled, premiumSocialAccess, xChannelAccess, snapchatAccess));
      setScheduledActions(filterMetaPilotItems(nextScheduled, metaPilotEnabled, premiumSocialAccess, xChannelAccess, snapchatAccess));
      setHistoryPublications(filterMetaPilotItems(historyPayload.historyPublications, metaPilotEnabled, premiumSocialAccess, xChannelAccess, snapchatAccess));
      setLoadState("ready"); setActionsLoadState("ready");
      writeCachedAgentViewSnapshot({ settings, actions: nextActions, scheduledActions: nextScheduled });
      return true;
    } catch { return false; }
  }

  const onInitialRuntimeLoad = useEffectEvent(() => {
    void refreshActions();
    void refreshScheduledActions(true);
  });
  const onEditorialPreparationPoll = useEffectEvent(() => {
    void refreshActions(true, false);
  });
  useEffect(() => {
    onInitialRuntimeLoad();
  }, []);

  useEffect(() => {
    const hasEditorialPreparation = actions.some((action) => {
      const editorialPlan = asRecord(action.payload?.editorialPlan);
      return (
        action.automationKey === "publish" &&
        Boolean(editorialPlan) &&
        ["draft", "executing"].includes(action.status)
      );
    });
    if (!hasEditorialPreparation) return;
    const interval = window.setInterval(() => {
      onEditorialPreparationPoll();
    }, 12_000);
    return () => window.clearInterval(interval);
  }, [actions]);

  const visibleActions = useMemo(() => manualPlanningOnly ? [] : filterMetaPilotItems(actions, metaPilotEnabled, premiumSocialAccess, xChannelAccess, snapchatAccess), [actions, metaPilotEnabled, premiumSocialAccess, xChannelAccess, snapchatAccess, manualPlanningOnly]);
  const visibleScheduledActions = useMemo(() => filterMetaPilotItems(manualPlanningOnly ? filterManualBoosterPublicationSchedules(scheduledActions) : scheduledActions, metaPilotEnabled, premiumSocialAccess, xChannelAccess, snapchatAccess), [scheduledActions, metaPilotEnabled, premiumSocialAccess, xChannelAccess, snapchatAccess, manualPlanningOnly]);
  const visibleHistory = useMemo(() => manualPlanningOnly ? [] : filterMetaPilotItems(historyPublications, metaPilotEnabled, premiumSocialAccess, xChannelAccess, snapchatAccess), [historyPublications, metaPilotEnabled, premiumSocialAccess, xChannelAccess, snapchatAccess, manualPlanningOnly]);
  const visibleSettings = useMemo(() => filterMetaPilotPayload(agentSettings, metaPilotEnabled, premiumSocialAccess, xChannelAccess, snapchatAccess), [agentSettings, metaPilotEnabled, premiumSocialAccess, xChannelAccess, snapchatAccess]);
  const visibleConfigs = useMemo(() => filterMetaPilotPayload(configs, metaPilotEnabled, premiumSocialAccess, xChannelAccess, snapchatAccess), [configs, metaPilotEnabled, premiumSocialAccess, xChannelAccess, snapchatAccess]);

  return {
    agentSettings: visibleSettings,
    snapchatAccess,
    serverPublicationOptionAccess: publicationAccess && publicationAccess.accountId === activeAccountId
      && (getActiveBrowserUserId() || activeAccountId) === activeAccountId ? publicationAccess.access : null,
    setAgentSettings,
    configs: visibleConfigs,
    setConfigs: updateConfigs,
    settingsRevisionRef,
    agentConnectedChannels,
    connectedChannelsAccountId,
    setAgentConnectedChannels,
    connectedChannelsLoadState,
    setConnectedChannelsLoadState,
    loadState,
    setLoadState,
    saveState,
    setSaveState,
    tableMissing,
    setTableMissing,
    notice,
    setNotice,
    actions: visibleActions,
    setActions,
    historyPublications: visibleHistory,
    refreshPublicationHistory,
    scheduledActions: visibleScheduledActions,
    setScheduledActions,
    scheduledActionsTableMissing,
    setScheduledActionsTableMissing,
    actionsLoadState,
    setActionsLoadState,
    refreshActions,
    refreshScheduledActions,
    refreshAssistantData,
    showNotice,
  };
}
