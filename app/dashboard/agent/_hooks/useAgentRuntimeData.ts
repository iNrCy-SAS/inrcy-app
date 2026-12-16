"use client";

import { useDashboardViewerAccess } from "../../_components/DashboardViewerAccessProvider";
import { filterMetaPilotPayload, filterMetaPilotItems, isMetaPilotChannelVisible } from "@/lib/metaChannelUiAccess";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, type SetStateAction } from "react";
import {
  getActiveBrowserUserId,
  readAccountCacheValue,
  writeAccountCacheValue,
} from "@/lib/browserAccountCache";
import { subscribeToChannelConnectionUpdates } from "@/lib/channelConnectionUpdates";
import type { InrAgentPublicationOptionAccess } from "@/lib/inrAgentAdminPublishPolicy";
import type { InrAgentManualCreditAvailability } from "@/lib/inrAgentManualCreditPolicy";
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

type AgentSettingsPayload = {
  settings?: Partial<InrAgentSettings>;
  publicationOptionAccess?: InrAgentPublicationOptionAccess;
  manualPublishCredits?: InrAgentManualCreditAvailability;
  tableMissing?: boolean;
};

function settingsAccess(accountId: string, payload: AgentSettingsPayload) {
  const access = payload.publicationOptionAccess;
  const credits = payload.manualPublishCredits;
  return {
    accountId,
    access: typeof access?.highFrequency === "boolean" && typeof access.automaticPublish === "boolean" ? access : null,
    credits: typeof credits?.ready === "boolean" && typeof credits.allowed === "boolean"
      ? credits : { ready: false, allowed: false, unlimited: false, remaining: null, required: 0 },
  };
}

// Share only concurrent reads for the same account. A mutation, reconnect or
// explicit refresh supersedes the older request, including any pending warmup.
const pendingAgentReads = new Map<string, {
  accountId: string | null;
  request: Promise<unknown>;
  warmOnly: boolean;
}>();

function readAgentResource<T>(url: string, share: boolean, warmup?: (payload: T) => void): Promise<T | null> {
  const accountId = getActiveBrowserUserId();
  const pending = pendingAgentReads.get(url);
  if (share && accountId && pending?.accountId === accountId) {
    if (!warmup) pending.warmOnly = false;
    return pending.request as Promise<T | null>;
  }
  const current = () => pendingAgentReads.get(url)?.request === request && accountId === getActiveBrowserUserId();
  const request: Promise<T | null> = fetch(url, { method: "GET", cache: "no-store" })
    .then(async response => {
      if (!response.ok) throw new Error("Agent data unavailable");
      const payload = await response.json() as T;
      if (!payload) throw new Error("Empty agent response");
      if (!current()) return null;
      // When the workspace takes over, only its own filtered snapshot is saved.
      if (pendingAgentReads.get(url)?.warmOnly) warmup?.(payload);
      return payload;
    }).catch(error => {
      if (!current()) return null;
      throw error;
    }).finally(() => {
      if (pendingAgentReads.get(url)?.request === request) pendingAgentReads.delete(url);
    });
  pendingAgentReads.set(url, { accountId, request, warmOnly: Boolean(warmup) });
  return request;
}

function supersedeAgentRead(url: string) {
  if (pendingAgentReads.get(url)?.accountId === getActiveBrowserUserId()) pendingAgentReads.delete(url);
}

export function writeCachedAgentViewSnapshot(
  patch: Partial<Omit<CachedAgentViewSnapshot, "version" | "savedAt">>,
) {
  if (typeof window === "undefined") return;

  if (patch.settings) supersedeAgentRead("/api/agent/settings");
  if (patch.actions) supersedeAgentRead("/api/agent/actions");
  if (patch.scheduledActions) supersedeAgentRead("/api/agent/scheduled-actions");
  try {
    const current = readCachedAgentViewSnapshot();
    const next: CachedAgentViewSnapshot = {
      version: 1,
      savedAt: Date.now(),
      settings: patch.settings ?? current?.settings,
      connectedChannels:
        patch.connectedChannels ?? current?.connectedChannels,
      // An absent list is still loading. Only an actual empty response means
      // that the account has no actions or no scheduled publications.
      actions: (patch.actions ?? current?.actions)?.slice(0, 120),
      scheduledActions: (patch.scheduledActions ?? current?.scheduledActions)?.slice(0, 80),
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
  if (typeof window === "undefined" || !getActiveBrowserUserId()) return;
  const cached = readCachedAgentViewSnapshot();

  await Promise.allSettled([
    manualPlanningOnly || cached?.settings ? null : readAgentResource<AgentSettingsPayload>("/api/agent/settings", true, payload => {
      if (payload.settings?.automations) writeCachedAgentViewSnapshot({
        settings: sanitizeInrAgentSettings(payload.settings),
        tableMissing: Boolean(payload.tableMissing),
      });
    }),
    cached?.connectedChannels ? null : readAgentResource("/api/integrations/channel-states", true, payload => {
      writeCachedAgentViewSnapshot({ connectedChannels: channelMapFromConnectionStates(payload) });
    }),
    manualPlanningOnly || Array.isArray(cached?.actions) ? null : readAgentResource<AgentActionsResponse>("/api/agent/actions", true, payload => {
      if (Array.isArray(payload.actions)) writeCachedAgentViewSnapshot({
        actions: payload.actions, tableMissing: Boolean(payload.tableMissing),
      });
    }),
    Array.isArray(cached?.scheduledActions) ? null : readAgentResource<ScheduledActionsResponse>("/api/agent/scheduled-actions", true, payload => {
      if (Array.isArray(payload.scheduledActions)) writeCachedAgentViewSnapshot({
        scheduledActions: payload.scheduledActions, scheduledActionsTableMissing: Boolean(payload.tableMissing),
      });
    }),
  ]);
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
  const deterministicInitialSettings = useMemo(() => filterMetaPilotPayload(standardMode
    ? restrictInrAgentSettingsForStandard(INR_AGENT_DEFAULT_SETTINGS)
    : INR_AGENT_DEFAULT_SETTINGS, metaPilotEnabled, premiumSocialAccess, xChannelAccess, snapchatAccess),
  [standardMode, metaPilotEnabled, premiumSocialAccess, xChannelAccess, snapchatAccess]);
  const cachedAgentSnapshotRef = useRef<CachedAgentViewSnapshot | null>(null);
  const [cachedSettingsAccount, setCachedSettingsAccount] = useState<string | null>(null);
  const [settingsRetry, setSettingsRetry] = useState(0);
  const [loadedSettings, setLoadedSettings] = useState<ReturnType<typeof settingsAccess> | null>(null);
  const openingCredits = useRef<{
    accountId: string;
    revision: number;
    request: Promise<InrAgentManualCreditAvailability | null>;
  } | null>(null);
  const [snapshotAccountId, setSnapshotAccountId] = useState(activeAccountId);

  const [agentSettings, setAgentSettings] = useState<InrAgentSettings>(
    deterministicInitialSettings,
  );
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
    if (snapshotAccountId !== activeAccountId) {
      setSnapshotAccountId(activeAccountId);
      settingsRevisionRef.current = 0;
      setActions([]);
      setHistoryPublications([]);
      setScheduledActions([]);
      setActionsLoadState("loading");
      setAgentConnectedChannels(null);
      setConnectedChannelsAccountId(null);
      setConnectedChannelsLoadState("loading");
      setAgentSettings(deterministicInitialSettings);
      setConfigs(settingsToConfigs(deterministicInitialSettings));
    }
    const cachedConnectedChannels =
      cachedSnapshot?.connectedChannels ?? readCachedAgentConnectedChannels();
    cachedAgentSnapshotRef.current = cachedSnapshot;

    const accountId = getActiveBrowserUserId();
    if (!manualPlanningOnly && cachedSnapshot?.settings && settingsRevisionRef.current === 0 &&
      accountId && accountId === activeAccountId) {
      const nextSettings = standardMode
        ? restrictInrAgentSettingsForStandard(cachedSnapshot.settings)
        : cachedSnapshot.settings;
      setAgentSettings(nextSettings);
      setConfigs(settingsToConfigs(nextSettings));
      setCachedSettingsAccount(accountId);
    } else {
      setCachedSettingsAccount(null);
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
  }, [standardMode, metaPilotEnabled, premiumSocialAccess, xChannelAccess, snapchatAccess, manualPlanningOnly, activeAccountId, snapshotAccountId, deterministicInitialSettings]);

  // Responses use the current view policy and locale without restarting the
  // account-scoped background read when the surrounding form rerenders.
  const onSettingsLoaded = useEffectEvent((payload: AgentSettingsPayload, accountId: string, revision: number) => {
    if (revision !== settingsRevisionRef.current || accountId !== activeAccountId) return null;
    const sanitizedSettings = sanitizeInrAgentSettings(filterMetaPilotPayload(payload.settings, metaPilotEnabled, premiumSocialAccess, xChannelAccess, snapchatAccess));
    const nextSettings = standardMode
      ? restrictInrAgentSettingsForStandard(sanitizedSettings)
      : sanitizedSettings;
    setAgentSettings(nextSettings);
    setConfigs(settingsToConfigs(nextSettings));
    const snapshot = settingsAccess(accountId, payload);
    setLoadedSettings(snapshot);
    setTableMissing((current) => current || Boolean(payload?.tableMissing));
    setLoadState("ready");
    writeCachedAgentViewSnapshot({
      settings: nextSettings,
      tableMissing: Boolean(payload?.tableMissing),
    });
    return snapshot.credits;
  });
  const onSettingsLoadFailed = useEffectEvent(() => {
    setLoadState("error");
    if (!cachedAgentSnapshotRef.current?.settings) {
      setNotice(i18nT("agent_settings_unavailable"));
      window.setTimeout(() => setNotice(null), 2600);
    }
  });

  function retrySettings() {
    if (loadState === "error" && !manualPlanningOnly) setSettingsRetry(current => current + 1);
  }

  async function checkOpeningCredits() {
    const pending = openingCredits.current;
    const accountId = getActiveBrowserUserId();
    if (!pending || manualPlanningOnly || loadState !== "loading" || pending.accountId !== activeAccountId ||
      (accountId && pending.accountId !== accountId)) return null;
    const credits = await pending.request;
    return openingCredits.current === pending && accountId === getActiveBrowserUserId() &&
      pending.revision === settingsRevisionRef.current ? credits : null;
  }

  useEffect(() => {
    if (manualPlanningOnly) { setLoadState("ready"); return; }
    let alive = true;

    async function loadSettings() {
      const revision = settingsRevisionRef.current;
      const accountScope = getActiveBrowserUserId();
      setLoadedSettings(null);
      setLoadState("loading");

      try {
        if (accountScope && activeAccountId && accountScope !== activeAccountId) {
          onSettingsLoadFailed();
          return null;
        }
        const payload = await readAgentResource<AgentSettingsPayload>("/api/agent/settings", true);
        if (!alive || revision !== settingsRevisionRef.current) return null;
        if (!payload?.settings?.automations || accountScope !== getActiveBrowserUserId()) {
          onSettingsLoadFailed();
          return null;
        }
        return onSettingsLoaded(payload, activeAccountId, revision);
      } catch {
        if (alive && revision === settingsRevisionRef.current) onSettingsLoadFailed();
        return null;
      }
    }

    openingCredits.current = { accountId: activeAccountId, revision: settingsRevisionRef.current, request: loadSettings() };

    return () => {
      alive = false;
      openingCredits.current = null;
    };
  }, [manualPlanningOnly, activeAccountId, settingsRetry]);

  const onConnectedChannelsLoaded = useEffectEvent((payload: unknown, accountScope: string | null) => {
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
        // A reconnect or focus event must always check the latest connection.
        const payload = await readAgentResource("/api/integrations/channel-states", requestSeq === 1);
        if (!payload || !isCurrent()) return;
        onConnectedChannelsLoaded(payload, accountScope);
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
  }, [activeAccountId]);

  // Connection availability controls execution and selectable destinations. It
  // must never rewrite the user's saved selections, including from stale caches.

  const workspaceRevision = useRef(0);
  const updateActions = useCallback((value: SetStateAction<AgentPreparedAction[]>) => {
    supersedeAgentRead("/api/agent/actions");
    setActions(value);
  }, []);
  const updateScheduledActions = useCallback((value: SetStateAction<AgentScheduledAction[]>) => {
    supersedeAgentRead("/api/agent/scheduled-actions");
    setScheduledActions(value);
  }, []);

  async function refreshPublicationHistory(silent = false, share = false) {
    if (manualPlanningOnly) { setHistoryPublications([]); return; }
    const revision = workspaceRevision.current;
    const { from, to } = agentPublicationHistoryWindow();
    try {
      const params = new URLSearchParams({ from, to });
      const payload = await readAgentResource<{ historyPublications?: AgentPublicationHistoryItem[] }>(
        `/api/agent/publication-history?${params}`, share,
      );
      if (!payload || revision !== workspaceRevision.current) return;
      if (!Array.isArray(payload.historyPublications)) {
        throw new Error("Lecture de l’historique iNr’Agent impossible.");
      }
      setHistoryPublications(filterMetaPilotItems(payload.historyPublications, metaPilotEnabled, premiumSocialAccess, xChannelAccess, snapchatAccess));
    } catch {
      if (!silent && revision === workspaceRevision.current) showNotice(i18nT("agent_actions_unavailable"));
    }
  }

  async function refreshActions(silent = false, refreshHistory = true, share = false) {
    if (manualPlanningOnly) { setActions([]); return; }
    const revision = workspaceRevision.current;
    if (refreshHistory) void refreshPublicationHistory(silent, share);
    if (!silent) {
      setActionsLoadState((current) =>
        current === "ready" ? current : "loading",
      );
    }

    try {
      const payload = await readAgentResource<AgentActionsResponse>("/api/agent/actions", share);
      if (!payload || revision !== workspaceRevision.current) return;
      if (!Array.isArray(payload.actions)) throw new Error(i18nT("agent_actions_unavailable"));
      const loadedActions = payload.actions;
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
      if (revision !== workspaceRevision.current) return;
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

  async function refreshScheduledActions(silent = false, share = false) {
    const accountScope = getActiveBrowserUserId();
    const revision = workspaceRevision.current;
    try {
      const payload = await readAgentResource<ScheduledActionsResponse>("/api/agent/scheduled-actions", share);
      if (!payload || revision !== workspaceRevision.current || accountScope !== getActiveBrowserUserId()) return false;
      if (!Array.isArray(payload.scheduledActions)) throw new Error(i18nT("scheduled_actions_unavailable"));
      const loadedScheduledActions = payload.scheduledActions;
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
      if (revision !== workspaceRevision.current || accountScope !== getActiveBrowserUserId()) return false;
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
      if (!settingsPayload?.settings?.automations || !Array.isArray(actionsPayload?.actions) || !Array.isArray(scheduledPayload?.scheduledActions) || !Array.isArray(historyPayload?.historyPublications)) return false;
      const sanitized = sanitizeInrAgentSettings(filterMetaPilotPayload(settingsPayload.settings, metaPilotEnabled, premiumSocialAccess, xChannelAccess, snapchatAccess));
      const settings = standardMode ? restrictInrAgentSettingsForStandard(sanitized) : sanitized;
      const nextActions = standardMode ? filterStandardAgentItems(actionsPayload.actions) : actionsPayload.actions;
      const nextScheduled = standardMode ? filterStandardAgentItems(scheduledPayload.scheduledActions) : scheduledPayload.scheduledActions;
      settingsRevisionRef.current += 1;
      setLoadedSettings(settingsAccess(activeAccountId, settingsPayload));
      setAgentSettings(settings); setConfigs(settingsToConfigs(settings));
      setActions(filterMetaPilotItems(nextActions, metaPilotEnabled, premiumSocialAccess, xChannelAccess, snapchatAccess));
      setScheduledActions(filterMetaPilotItems(nextScheduled, metaPilotEnabled, premiumSocialAccess, xChannelAccess, snapchatAccess));
      setHistoryPublications(filterMetaPilotItems(historyPayload.historyPublications, metaPilotEnabled, premiumSocialAccess, xChannelAccess, snapchatAccess));
      setLoadState("ready"); setActionsLoadState("ready");
      writeCachedAgentViewSnapshot({ settings, actions: nextActions, scheduledActions: nextScheduled });
      return true;
    } catch { return false; }
  }

  function refreshPlanning() {
    void refreshActions(true, true, true);
    void refreshScheduledActions(true, true);
  }
  const onInitialRuntimeLoad = useEffectEvent(() => {
    void refreshActions(false, true, true);
    void refreshScheduledActions(true, true);
  });
  const onEditorialPreparationPoll = useEffectEvent(() => {
    void refreshActions(true, false, true);
  });
  useEffect(() => {
    onInitialRuntimeLoad();
    return () => { workspaceRevision.current += 1; };
  }, [activeAccountId, manualPlanningOnly]);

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

  const browserAccountId = getActiveBrowserUserId();
  const currentAccount = snapshotAccountId === activeAccountId && (!activeAccountId || !browserAccountId || browserAccountId === activeAccountId);
  const settingsReady = currentAccount && loadedSettings && loadedSettings.accountId === activeAccountId;
  return {
    agentSettings: currentAccount ? visibleSettings : deterministicInitialSettings,
    hasCachedSettings: Boolean(browserAccountId && currentAccount && cachedSettingsAccount === activeAccountId && !manualPlanningOnly),
    retrySettings,
    checkOpeningCredits,
    initialManualCredits: settingsReady && loadState === "ready" ? loadedSettings.credits : null,
    snapchatAccess,
    serverPublicationOptionAccess: settingsReady ? loadedSettings.access : null,
    setAgentSettings,
    configs: currentAccount ? visibleConfigs : settingsToConfigs(deterministicInitialSettings),
    setConfigs: updateConfigs,
    settingsRevisionRef,
    agentConnectedChannels: currentAccount ? agentConnectedChannels : null,
    connectedChannelsAccountId: currentAccount ? connectedChannelsAccountId : null,
    setAgentConnectedChannels,
    connectedChannelsLoadState,
    setConnectedChannelsLoadState,
    loadState: !manualPlanningOnly && loadState === "ready" && !settingsReady ? "loading" : loadState,
    setLoadState,
    saveState,
    setSaveState,
    tableMissing,
    setTableMissing,
    notice,
    setNotice,
    actions: currentAccount ? visibleActions : [],
    setActions: updateActions,
    historyPublications: currentAccount ? visibleHistory : [],
    refreshPublicationHistory,
    scheduledActions: currentAccount ? visibleScheduledActions : [],
    setScheduledActions: updateScheduledActions,
    scheduledActionsTableMissing,
    setScheduledActionsTableMissing,
    actionsLoadState,
    setActionsLoadState,
    refreshActions,
    refreshPlanning,
    refreshScheduledActions,
    refreshAssistantData,
    showNotice,
  };
}
