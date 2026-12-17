"use client";

import { useTranslations } from "next-intl";
import { INR_AGENT_MEDIA_UNREADABLE, INR_AGENT_MEDIA_UNDERSTANDING_UNAVAILABLE } from "@/lib/inrAgentMediaUnderstandingError";
import { getActiveBrowserUserId } from "@/lib/browserAccountCache";


import {
  useState,
  useRef,
  type Dispatch,
  type SetStateAction,
} from "react";
import {
  sanitizeInrAgentSettings,
  type InrAgentSettings,
} from "@/lib/inrAgentSettings";
import {
  inrAgentMonthlyDateCount,
  normalizeInrAgentMonthDays,
  normalizeInrAgentMonthScheduleSlots,
} from "@/lib/inrAgentMonthSchedule";
import type {
  AutomationConfig,
  AutomationKey,
  ConnectedChannelMap,
  PrepareActionState,
  PrepareNowConfirmState,
  PrepareProgressState,
  SaveState,
  StatsProgressState,
  AgentPreparedAction,
  EditorialPlanApplyMode,
  EditorialPlanQuotaImpact,
  LoadState,
} from "../_lib/agent.types";
import {
  automations,
  pendingActionStatuses,
  weekDays,
} from "../_lib/agent.config";
import {
  configsToSettings,
  connectedChannelsForAutomation,
  normalizeConfigMonthScheduleSlots,
  normalizeConfigScheduleSlots,
  normalizeConfigsForConnectedChannels,
  settingsToConfigs,
} from "../_lib/agent.settings";
import {
  agentAutomationTitle,
  agentConnectedChannelMessage,
  type AgentTranslator,
} from "../_lib/agent.i18n";
import {
  prepareProgressLabel,
  statsProgressLabel,
} from "../_lib/agent.reports";
import { writeCachedAgentViewSnapshot } from "./useAgentRuntimeData";

import { INSTANT_PUBLICATION_PREPARATION_ID } from "../_lib/agent.publication-carousel";

type Setter<T> = Dispatch<SetStateAction<T>>;

type UseAgentAutomationControllerParams = {
  agentSettings: InrAgentSettings;
  setAgentSettings: Setter<InrAgentSettings>;
  configs: Record<AutomationKey, AutomationConfig>;
  setConfigs: Setter<Record<AutomationKey, AutomationConfig>>;
  settingsRevisionRef?: { current: number };
  loadState?: LoadState;
  agentConnectedChannels: ConnectedChannelMap | null;
  connectedChannelsLoadState: LoadState;
  saveState: SaveState;
  setSaveState: Setter<SaveState>;
  setTableMissing: Setter<boolean>;
  setNotice: Setter<string | null>;
  setSettingsKey: Setter<AutomationKey | null>;
  pendingActionsByAutomation: Record<AutomationKey, number>;
  setActions: Setter<AgentPreparedAction[]>;
  refreshActions: (silent?: boolean) => Promise<void>;
  setSelectedKey: Setter<AutomationKey>;
  selectedPreparedActionId: string | null;
  setSelectedPreparedActionId: Setter<string | null>;
  showNotice: (message: string) => void;
  checkManualPublishCredits?: () => Promise<boolean>;
};

function wait(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

export function useAgentAutomationController({
  agentSettings,
  setAgentSettings,
  configs,
  setConfigs,
  settingsRevisionRef: sharedSettingsRevisionRef,
  loadState = "ready",
  agentConnectedChannels,
  connectedChannelsLoadState,
  saveState,
  setSaveState,
  setTableMissing,
  setNotice,
  setSettingsKey,
  pendingActionsByAutomation,
  setActions,
  refreshActions,
  setSelectedKey,
  selectedPreparedActionId,
  setSelectedPreparedActionId,
  showNotice,
  checkManualPublishCredits,
}: UseAgentAutomationControllerParams) {
  const i18nT = useTranslations("agent");
  const runtimeT = i18nT as unknown as AgentTranslator;
  const runningNow = useRef(false);
  const automationTogglePendingRef = useRef(false);
  const settingsSavePendingRef = useRef(false);
  const localSettingsRevisionRef = useRef(0);
  const settingsRevisionRef = sharedSettingsRevisionRef ?? localSettingsRevisionRef;
  const pendingPlanConfigsRef = useRef<Record<AutomationKey, AutomationConfig> | null>(null);
  const [prepareActionState, setPrepareActionState] =
    useState<PrepareActionState>("idle");
  const [prepareProgress, setPrepareProgress] =
    useState<PrepareProgressState>(null);
  const [testNowKey, setTestNowKey] = useState<AutomationKey | null>(null);
  const [prepareNowConfirm, setPrepareNowConfirm] =
    useState<PrepareNowConfirmState>(null);
  const [statsProgress, setStatsProgress] = useState<StatsProgressState>(null);
  const [settingsPlanImpact, setSettingsPlanImpact] =
    useState<EditorialPlanQuotaImpact | null>(null);
  const [instantPublicationPreparing, setInstantPublicationPreparing] = useState(false);

  function updateConfig(key: AutomationKey, patch: Partial<AutomationConfig>) {
    if (settingsSavePendingRef.current) return;
    setConfigs((current) => ({
      ...current,
      [key]: { ...current[key], ...patch },
    }));
    setSaveState("idle");
    setNotice(null);
  }

  function updateConfigFrequency(key: AutomationKey, frequency: string) {
    if (settingsSavePendingRef.current) return;
    setConfigs((current) => {
      const currentConfig = current[key];
      const normalizedSlots = normalizeConfigScheduleSlots({
        ...currentConfig,
        frequency,
        scheduleSlots: frequency === "5 fois par semaine" && currentConfig.frequency !== frequency
          ? weekDays.slice(0, 5).flatMap((day) => {
              const existing = currentConfig.scheduleSlots.filter((slot) => slot.day === day);
              return existing.length ? existing : [{ day, time: currentConfig.time }];
            })
          : currentConfig.scheduleSlots,
      });
      const monthlyScheduleSlots = normalizeInrAgentMonthScheduleSlots(
        currentConfig.monthlyScheduleSlots?.length
          ? currentConfig.monthlyScheduleSlots
          : currentConfig.monthDays,
        frequency,
        currentConfig.time,
        key === "publish" ? currentConfig.publicationsPerDay : 1,
      );
      const monthDays = normalizeInrAgentMonthDays(
        monthlyScheduleSlots.map((slot) => slot.day),
        frequency,
      );
      return {
        ...current,
        [key]: {
          ...currentConfig,
          frequency,
          scheduleSlots: normalizedSlots,
          monthDays,
          monthlyScheduleSlots,
          day: normalizedSlots[0].day,
          time: normalizedSlots[0].time,
        },
      };
    });
    setSaveState("idle");
    setNotice(null);
  }

  function updateConfigScheduleSlot(
    key: AutomationKey,
    index: number,
    patch: Partial<{ day: string; time: string }>,
  ) {
    if (settingsSavePendingRef.current) return;
    setConfigs((current) => {
      const currentConfig = current[key];
      const slots = normalizeConfigScheduleSlots(currentConfig);
      if (!slots[index]) return current;
      const previousDay = slots[index].day;
      if (patch.day && slots.some((slot) => slot.day !== previousDay && slot.day === patch.day)) {
        return current;
      }
      if (patch.time && slots.some((slot, slotIndex) => slotIndex !== index && slot.day === previousDay && slot.time === patch.time)) return current;
      if (patch.day) slots.forEach((slot, slotIndex) => {
        if (slot.day === previousDay) slots[slotIndex] = { ...slot, day: patch.day! };
      });
      slots[index] = { ...slots[index], ...patch };
      return {
        ...current,
        [key]: {
          ...currentConfig,
          scheduleSlots: slots,
          ...(index === 0 ? { day: slots[0].day, time: slots[0].time } : {}),
        },
      };
    });
    setSaveState("idle");
    setNotice(null);
  }

  function updateConfigMonthScheduleSlot(
    key: AutomationKey,
    index: number,
    patch: Partial<{ day: number; time: string }>,
  ) {
    if (settingsSavePendingRef.current) return;
    setConfigs((current) => {
      const currentConfig = current[key];
      const count = inrAgentMonthlyDateCount(currentConfig.frequency);
      if (!count || index < 0) return current;
      const slots = normalizeConfigMonthScheduleSlots(currentConfig);
      if (!slots[index]) return current;
      const previousDay = slots[index].day;
      const day = patch.day === undefined
        ? slots[index].day
        : Math.min(31, Math.max(1, Math.floor(Number(patch.day)) || 1));
      if (patch.day !== undefined && slots.some((slot) => slot.day !== previousDay && slot.day === day)) {
        return current;
      }
      if (patch.time && slots.some((slot, slotIndex) => slotIndex !== index && slot.day === previousDay && slot.time === patch.time)) return current;
      if (patch.day !== undefined) slots.forEach((slot, slotIndex) => {
        if (slot.day === previousDay) slots[slotIndex] = { ...slot, day };
      });
      slots[index] = { ...slots[index], ...patch, day };
      slots.sort((left, right) => left.day - right.day);
      const monthDays = Array.from(new Set(slots.map((slot) => slot.day)));
      return {
        ...current,
        [key]: {
          ...currentConfig,
          monthDays,
          monthlyScheduleSlots: slots,
          ...(index === 0 && patch.time ? { time: patch.time } : {}),
        },
      };
    });
    setSaveState("idle");
    setNotice(null);
  }

  function updateConfigMonthDay(
    key: AutomationKey,
    index: number,
    value: number,
  ) {
    updateConfigMonthScheduleSlot(key, index, { day: value });
  }

  async function persistSettings(
    options: {
      showSuccess?: boolean;
      confirmPublicationSettings?: boolean;
      onConfirmationRequired?: () => void;
      editorialPlanApplyMode?: EditorialPlanApplyMode;
      configsOverride?: Record<AutomationKey, AutomationConfig>;
    } = {},
  ) {
    if (settingsSavePendingRef.current) return false;
    if (loadState !== "ready") {
      showNotice(i18nT("agent_settings_unavailable"));
      return false;
    }
    settingsSavePendingRef.current = true;
    settingsRevisionRef.current += 1;
    const accountScope = getActiveBrowserUserId();
    const {
      showSuccess = true,
      editorialPlanApplyMode,
      configsOverride,
    } = options;
    setSaveState("saving");
    setNotice(null);

    try {
      const requestedConfigs = configsOverride ?? configs;
      // Temporary connection failures cannot erase saved channel preferences.
      const nextSettings = configsToSettings(agentSettings, requestedConfigs);
      const response = await fetch("/api/agent/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          settings: nextSettings,
          ...(options.confirmPublicationSettings ? { confirmPublicationSettings: true } : {}),
          ...(editorialPlanApplyMode
            ? { editorialPlanApplyMode }
            : {}),
        }),
      });
      const payload = (await response.json().catch(() => null)) as {
        settings?: Partial<InrAgentSettings>;
        error?: string;
        code?: string;
        tableMissing?: boolean;
        impact?: EditorialPlanQuotaImpact;
      } | null;

      if (accountScope !== getActiveBrowserUserId()) {
        setSaveState("idle");
        return false;
      }

      if (!response.ok) {
        if (
          (payload?.code ===
            "EDITORIAL_PLAN_CHANGE_CONFIRMATION_REQUIRED" ||
            payload?.code === "EDITORIAL_PLAN_QUOTA_INSUFFICIENT") &&
          payload.impact
        ) {
          setSettingsPlanImpact(payload.impact);
          pendingPlanConfigsRef.current = requestedConfigs;
          options.onConfirmationRequired?.();
          setSaveState("idle");
          if (payload.code === "EDITORIAL_PLAN_QUOTA_INSUFFICIENT") {
            showNotice(
              "Quotas insuffisants : les publications actuelles ont été conservées.",
            );
          }
          return false;
        }
        throw new Error(payload?.error || i18nT("agent_settings_save_failed"));
      }

      const savedSettings = sanitizeInrAgentSettings(
        payload?.settings ?? nextSettings,
      );
      setAgentSettings(savedSettings);
      setConfigs(settingsToConfigs(savedSettings));
      setTableMissing((current) => current || Boolean(payload?.tableMissing));
      writeCachedAgentViewSnapshot({
        settings: savedSettings,
        tableMissing: Boolean(payload?.tableMissing),
      });
      await refreshActions(true);
      if (accountScope !== getActiveBrowserUserId()) return false;
      setSettingsPlanImpact(null);
      pendingPlanConfigsRef.current = null;
      setSaveState("saved");
      if (showSuccess) showNotice(i18nT("agent_settings_saved"));
      return true;
    } catch (error) {
      setSaveState("error");
      showNotice(error instanceof Error ? error.message : i18nT("agent_settings_save_failed"));
      return false;
    } finally {
      settingsSavePendingRef.current = false;
    }
  }

  async function saveSettings(publicationMediaMix?: AutomationConfig["publicationMediaMix"], confirmPublicationSettings = false) {
    // Adopt the displayed preset only for an explicit save of the publication form.
    const configsOverride = publicationMediaMix ? { ...configs, publish: { ...configs.publish, publicationMediaMix } } : undefined;
    if (await persistSettings({ configsOverride, confirmPublicationSettings })) setSettingsKey(null);
  }

  async function setAutomationEnabled(key: AutomationKey, enabled: boolean) {
    if (automationTogglePendingRef.current || saveState === "saving") return false;
    // Activation uses saved settings, never an unrelated unfinished modal draft.
    const savedConfigs = settingsToConfigs(agentSettings);
    const nextConfigs = { ...savedConfigs, [key]: { ...savedConfigs[key], enabled } };
    const available = agentConnectedChannels ? normalizeConfigsForConnectedChannels(nextConfigs, agentConnectedChannels) : nextConfigs;
    if (enabled && (key !== "stats" && connectedChannelsLoadState !== "ready" || !available[key].enabled)) {
      showNotice(i18nT("automation_enable_unavailable"));
      setSettingsKey(key);
      return false;
    }
    automationTogglePendingRef.current = true;
    try {
      const saved = await persistSettings({ configsOverride: nextConfigs, showSuccess: false });
      if (saved) showNotice(i18nT(enabled ? "automation_enabled_notice" : "automation_disabled_notice"));
      return saved;
    } finally {
      automationTogglePendingRef.current = false;
    }
  }

  async function confirmEditorialPlanSettings(
    mode: EditorialPlanApplyMode,
  ) {
    const saved = await persistSettings({
      editorialPlanApplyMode: mode,
      confirmPublicationSettings: true,
      showSuccess: false,
      configsOverride: pendingPlanConfigsRef.current ?? undefined,
    });
    if (!saved) return false;
    setSettingsKey(null);
    showNotice(
      mode === "next_cycle"
        ? "Réglages enregistrés pour le prochain cycle. Les contenus déjà préparés sont conservés."
        : "Réglages appliqués. Le planning est recalculé avec les quotas vérifiés.",
    );
    return true;
  }

  async function runAutomationNow(key: AutomationKey) {
    if (runningNow.current || testNowKey || prepareActionState === "saving" || saveState === "saving")
      return;

    runningNow.current = true;
    setTestNowKey(key);
    if (key === "publish" && checkManualPublishCredits) {
      const accountScope = getActiveBrowserUserId();
      let verified = false;
      try {
        verified = await checkManualPublishCredits() && accountScope === getActiveBrowserUserId();
      } catch {
        showNotice(i18nT("manual_credits_unavailable"));
      }
      if (!verified) {
        runningNow.current = false;
        setTestNowKey(null);
        return;
      }
    }

    const progressKey = key === "stats" ? null : key;
    let progressTimer: number | null = null;

    const previousPreparedActionId = selectedPreparedActionId;
    if (key === "publish") {
      setSelectedKey("publish");
      setSelectedPreparedActionId(INSTANT_PUBLICATION_PREPARATION_ID);
      setInstantPublicationPreparing(true);
    }

    if (progressKey) {
      setPrepareProgress({
        key: progressKey,
        label: prepareProgressLabel(progressKey, 6),
        percent: 6,
      });
      progressTimer = window.setInterval(() => {
        setPrepareProgress((current) => {
          if (!current || current.key !== progressKey || current.percent >= 99)
            return current;
          const increment =
            current.percent < 22
              ? 7
              : current.percent < 52
                ? 5
                : current.percent < 78
                  ? 3
                  : 1;
          const nextPercent = Math.min(99, current.percent + increment);
          return {
            key: progressKey,
            label: prepareProgressLabel(progressKey, nextPercent),
            percent: nextPercent,
          };
        });
      }, 520);
    }

    let completed = false;

    try {
      // Les éclairs Publier / Propulser / Fidéliser sont des actions
      // strictement ponctuelles : ils utilisent les réglages déjà enregistrés
      // sans modifier ni recalculer le planning éditorial. Stats reste lancé
      // depuis sa modale de réglages et doit donc sauvegarder avant l'envoi.
      if (key === "stats") {
        const saved = await persistSettings({
          showSuccess: false,
        });
        if (!saved) return;
      }

      if (key === "publish") {
        completed = await preparePublishAction();
      } else if (key === "grow" || key === "loyalty") {
        completed = await prepareCampaignAction(key);
      } else {
        await sendStatsReport();
        completed = true;
      }

      if (completed) setSettingsKey(null);
    } finally {
      if (progressTimer) window.clearInterval(progressTimer);
      if (progressKey) {
        setPrepareProgress((current) =>
          current?.key === progressKey
            ? {
                key: progressKey,
                label: completed
                  ? i18nT("automation_progress_finalising")
                  : i18nT("automation_progress_stopped"),
                percent: completed ? 100 : Math.min(99, current.percent),
              }
            : current,
        );
        await wait(completed ? 520 : 850);
        setPrepareProgress((current) =>
          current?.key === progressKey ? null : current,
        );
      }
      if (key === "publish" && !completed) {
        setSelectedPreparedActionId((current) =>
          current === INSTANT_PUBLICATION_PREPARATION_ID
            ? previousPreparedActionId
            : current,
        );
      }
      if (key === "publish") setInstantPublicationPreparing(false);
      setTestNowKey(null);
      runningNow.current = false;
    }
  }

  function testAutomationNow(key: AutomationKey) {
    if (testNowKey || prepareActionState === "saving" || saveState === "saving")
      return;

    const automation = automations.find((item) => item.key === key) ?? null;
    if (
      automation &&
      key !== "stats" &&
      connectedChannelsLoadState === "ready" &&
      connectedChannelsForAutomation(automation, agentConnectedChannels)
        .length === 0
    ) {
      showNotice(agentConnectedChannelMessage(automation.key, runtimeT));
      return;
    }

    if (
      (key === "grow" || key === "loyalty") &&
      pendingActionsByAutomation[key] > 0
    ) {
      setPrepareNowConfirm({
        key,
        label: agentAutomationTitle(key, runtimeT),
        pendingCount: pendingActionsByAutomation[key],
      });
      return;
    }

    void runAutomationNow(key);
  }

  async function confirmPrepareNowReplacement() {
    const confirm = prepareNowConfirm;
    if (!confirm) return;
    setPrepareNowConfirm(null);
    await runAutomationNow(confirm.key);
  }

  async function preparePublishAction() {
    if (prepareActionState === "saving") return false;

    setPrepareActionState("saving");
    setNotice(null);

    try {
      const response = await fetch("/api/agent/actions/prepare-publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
      const payload = (await response.json().catch(() => null)) as {
        action?: AgentPreparedAction;
        error?: string;
        detail?: string;
        code?: string;
      } | null;

      if (!response.ok || !payload?.action) {
        if (payload?.code === "inr_agent_library_unavailable" || payload?.code === "inr_agent_library_no_compatible_channel") {
          showNotice(payload.code === "inr_agent_library_unavailable" ? i18nT("publication_library_unavailable") : i18nT("publication_library_no_compatible_channel"));
          return false;
        }
        if (payload?.code === INR_AGENT_MEDIA_UNREADABLE || payload?.code === "inr_agent_library_media_unreadable") {
          showNotice(i18nT("agent_publication_media_unreadable"));
          return false;
        }
        if (payload?.code === INR_AGENT_MEDIA_UNDERSTANDING_UNAVAILABLE) {
          showNotice(i18nT("agent_publication_media_analysis_unavailable"));
          return false;
        }
        throw new Error(
            (payload?.code === "INR_AGENT_IDEA_UNAVAILABLE"
              ? i18nT("publication_idea_unavailable")
              : payload?.error) ||
              payload?.detail ||
              i18nT("agent_publication_prepare_failed"),
        );
      }

      const preparedAction = payload.action;
      setActions((current) => [
        preparedAction,
        ...current.filter((action) => action.id !== preparedAction.id),
      ]);
      setSelectedPreparedActionId((current) =>
        current === INSTANT_PUBLICATION_PREPARATION_ID
          ? preparedAction.id
          : current,
      );
      setInstantPublicationPreparing(false);
      showNotice(i18nT("agent_publication_prepared"));
      return true;
    } catch {
      showNotice(i18nT("agent_publication_prepare_failed"));
      return false;
    } finally {
      setPrepareActionState("idle");
    }
  }

  async function prepareCampaignAction(
    key: Extract<AutomationKey, "grow" | "loyalty">,
  ) {
    if (prepareActionState === "saving") return false;

    setPrepareActionState("saving");
    setNotice(null);

    try {
      const response = await fetch("/api/agent/actions/prepare-campaign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ automationKey: key }),
      });
      const payload = (await response.json().catch(() => null)) as {
        action?: AgentPreparedAction;
        movedDrafts?: Array<{
          actionId?: string | null;
          draftId?: string | null;
        }>;
        error?: string;
        detail?: string;
      } | null;

      if (!response.ok || !payload?.action) {
        throw new Error(
            payload?.error ||
              payload?.detail ||
              i18nT("agent_campaign_prepare_failed"),
        );
      }

      const preparedAction = payload.action;
      const movedActionIds = new Set(
        (payload.movedDrafts ?? [])
          .map((draft) => String(draft.actionId || "").trim())
          .filter(Boolean),
      );
      setActions((current) => [
        preparedAction,
        ...current.filter(
          (action) =>
            action.id !== preparedAction.id &&
            !movedActionIds.has(action.id) &&
            !(
              action.automationKey === key &&
              pendingActionStatuses.has(action.status)
            ),
        ),
      ]);
      void refreshActions(true);
      setSelectedKey(key);
      showNotice(i18nT(key === "grow" ? "agent_grow_campaign_prepared" : "agent_loyalty_campaign_prepared"));
      return true;
    } catch {
      showNotice(i18nT("agent_campaign_prepare_failed"));
      return false;
    } finally {
      setPrepareActionState("idle");
    }
  }

  async function sendStatsReport() {
    if (prepareActionState === "saving") return;

    setPrepareActionState("saving");
    setStatsProgress({ label: i18nT("stats_be763e9a"), percent: 3 });
    setNotice(null);

    let progressTimer: number | null = null;

    try {
      progressTimer = window.setInterval(() => {
        setStatsProgress((current) => {
          const currentPercent = current?.percent ?? 3;
          if (currentPercent >= 98) return current;

          const increment =
            currentPercent < 20
              ? 4
              : currentPercent < 45
                ? 3
                : currentPercent < 70
                  ? 2
                  : 1;
          const nextPercent = Math.min(98, currentPercent + increment);
          return {
            label: statsProgressLabel(nextPercent),
            percent: nextPercent,
          };
        });
      }, 420);

      const response = await fetch("/api/agent/actions/send-stats-report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
      const payload = (await response.json().catch(() => null)) as {
        action?: AgentPreparedAction | null;
        error?: string;
        detail?: string;
        sent?: boolean;
        recipientEmail?: string;
        filename?: string;
      } | null;

      if (!response.ok || !payload?.sent) {
        throw new Error(
            payload?.error ||
              payload?.detail ||
              i18nT("agent_stats_report_failed"),
        );
      }

      if (progressTimer) {
        window.clearInterval(progressTimer);
        progressTimer = null;
      }
      setStatsProgress({ label: i18nT("bilan_envoye_ad83545d"), percent: 100 });

      await refreshActions(true);
      setSelectedKey("stats");
      showNotice(
        payload.recipientEmail
          ? i18nT("agent_stats_report_sent_to", { email: payload.recipientEmail })
          : i18nT("agent_stats_report_sent"),
      );
      await wait(800);
    } catch {
      if (progressTimer) {
        window.clearInterval(progressTimer);
        progressTimer = null;
      }
      setStatsProgress({ label: i18nT("erreur_ab546c23"), percent: 100 });
      showNotice(i18nT("agent_stats_report_failed"));
      await wait(900);
    } finally {
      if (progressTimer) window.clearInterval(progressTimer);
      setPrepareActionState("idle");
      setStatsProgress(null);
    }
  }

  return {
    prepareActionState,
    prepareProgress,
    testNowKey,
    instantPublicationPreparing,
    prepareNowConfirm,
    setPrepareNowConfirm,
    statsProgress,
    settingsPlanImpact,
    setSettingsPlanImpact,
    updateConfig,
    updateConfigFrequency,
    updateConfigScheduleSlot,
    updateConfigMonthDay,
    updateConfigMonthScheduleSlot,
    persistSettings,
    saveSettings,
    setAutomationEnabled,
    confirmEditorialPlanSettings,
    testAutomationNow,
    confirmPrepareNowReplacement,
  };
}
