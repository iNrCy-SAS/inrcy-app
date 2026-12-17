import { after, NextResponse } from "next/server";
import { createHash, randomUUID } from "node:crypto";
import { resolveInrAgentPublicationOptionAccess, type InrAgentPublicationOptionClient } from "@/lib/inrAgentPublicationOptionAccessServer";
import { INR_AGENT_ADMIN_PUBLISH_MODE, inrAgentMaximumPublicationsPerDay, isInrAgentHighPublicationFrequency, isInrAgentPublicationSettingAllowed, readInrAgentAdminPublishOptIn, requestedInrAgentAdminOptions, type InrAgentPublicationOptionAccess } from "@/lib/inrAgentAdminPublishPolicy";
import { parkInrAgentAdminAutomaticPublications } from "@/lib/inrAgentAdminPublishServer";
import { requireUser } from "@/lib/requireUser";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import {
  INR_AGENT_PINTEREST_PUBLISH_MIGRATION_FLAG,
  INR_AGENT_X_PUBLISH_MIGRATION_FLAG,
  INR_AGENT_AUTOMATION_KEYS,
  INR_AGENT_FREQUENCIES,
  automationSettingsToDbRow,
  sanitizeInrAgentAutomationSettings,
  sanitizeInrAgentSettings,
  type InrAgentAutomationKey,
  type InrAgentAutomationSettings,
  type InrAgentChannel,
  type InrAgentFrequency,
  type InrAgentSettings,
} from "@/lib/inrAgentSettings";
import { getChannelConnectionStates } from "@/lib/channelConnectionState";
import { ensureSystemManagedInrSearch } from "@/lib/inrSearchProvisioning";
import { getInrSearchPublicStatus } from "@/lib/inrSearchPublic";
import { withApi } from "@/lib/observability/withApi";
import { getDashboardEditionForAuthUser } from "@/lib/dashboardEditionServer";
import { getAiMediaQuotaSnapshot } from "@/lib/aiMediaGenerationQuota";
import { getInrAgentManualPublishCreditAvailability } from "@/lib/inrAgentManualCreditAvailabilityServer";
import { isAdminUserForAi } from "@/lib/aiUsageQuota";
import {
  inrAgentMonthlyDateCount,
  inrAgentMonthlyScheduleTimesForDate,
  isInrAgentScheduledMonthDay,
  normalizeInrAgentMonthDays,
  normalizeInrAgentMonthScheduleSlots,
} from "@/lib/inrAgentMonthSchedule";
import { normalizeInrAgentWeeklyScheduleSlots } from "@/lib/inrAgentDailySchedule";
import {
  restrictInrAgentSettingsForStandard,
  standardAgentAutomationKeysForPersistence,
} from "@/lib/standardAgentPolicy";
import { getAppOriginFromRequest } from "@/lib/cronAuth";
import { INR_AGENT_MEDIA_REFERENCES_KEY, inrAgentReferencesSignature, isInrAgentAnimationProviderConsent, parseInrAgentMediaReferences } from "@/lib/inrAgentMediaReferences";
import { automaticInrAgentPublicationMediaMix, initialInrAgentPublicationMediaMix, parseInrAgentPublicationMediaMix } from "@/lib/inrAgentPublicationMediaMix";
import { downloadInrAgentReferences } from "@/lib/inrAgentMediaReferencesServer";
import {
  analyzeInrAgentEditorialPlanChange,
  notifyReadyInrAgentEditorialBatch,
  prepareNextInrAgentEditorialSlot,
  scheduleReadyInrAgentAdminPublications,
  reconcileInrAgentEditorialPlan,
} from "@/lib/inrAgentEditorialPlanServer";
import {
  nextEditorialPlanEpoch,
} from "@/lib/inrAgentEditorialRecoveryPolicy";

export const runtime = "nodejs";
export const maxDuration = 800;

type DbAgentGlobalSettingsRow = {
  global_enabled?: boolean | null;
  tone?: string | null;
  timezone?: string | null;
  metadata?: Record<string, unknown> | null;
};

type DbAgentAutomationSettingsRow = {
  automation_key?: string | null;
  enabled?: boolean | null;
  frequency?: string | null;
  day_of_week?: number | null;
  time?: string | null;
  validation_mode?: string | null;
  allowed_channels?: string[] | null;
  allowed_themes?: string[] | null;
  use_image_bank?: boolean | null;
  image_required?: boolean | null;
  recipient_scope?: string | null;
  source_strategy?: string | null;
  last_prepared_at?: string | null;
  last_executed_at?: string | null;
  next_run_at?: string | null;
  metadata?: Record<string, unknown> | null;
};

type AutomationScheduleSlot = { dayOfWeek: number; time: string };

const GLOBAL_SELECT = "global_enabled, tone, timezone, metadata";
const AUTOMATION_SELECT = "automation_key, enabled, frequency, day_of_week, time, validation_mode, allowed_channels, allowed_themes, use_image_bank, image_required, recipient_scope, source_strategy, last_prepared_at, last_executed_at, next_run_at, metadata";
const SETTINGS_SCHEDULE_GRACE_MS = 20 * 60 * 1000;
type EditorialPlanApplyMode = "now" | "next_cycle";

function settingsForOptionAccess(settings: InrAgentSettings, access: InrAgentPublicationOptionAccess): InrAgentSettings {
  const publish = settings.automations.publish;
  if (isInrAgentPublicationSettingAllowed(publish, access)) return settings;
  const metadata = { ...publish.metadata };
  if (!access.automaticPublish) delete metadata.adminPublishOptIn;
  return sanitizeInrAgentSettings({ ...settings, automations: { ...settings.automations,
    publish: { ...publish, publicationsPerDay: Math.min(publish.publicationsPerDay ?? 1, inrAgentMaximumPublicationsPerDay(access)) as 1 | 2 | 3,
      frequency: !access.highFrequency && isInrAgentHighPublicationFrequency(publish.frequency) ? "weekly" : publish.frequency,
      validationMode: !access.automaticPublish && publish.validationMode === INR_AGENT_ADMIN_PUBLISH_MODE ? "notify_before_validation" : publish.validationMode, metadata },
  } });
}

function editorialPlanApplyMode(value: unknown): EditorialPlanApplyMode | null {
  return value === "now" || value === "next_cycle" ? value : null;
}

function clearDeferredEditorialMetadata(
  automation: InrAgentAutomationSettings,
) {
  const metadata = { ...(automation.metadata || {}) };
  delete metadata.pendingEditorialSettings;
  delete metadata.editorialSettingsEffectiveAt;
  delete metadata.editorialSettingsDeferredAt;
  delete metadata.editorialSettingsActiveTone;
  delete metadata.editorialSettingsActiveTimezone;
  return sanitizeInrAgentAutomationSettings("publish", {
    ...automation,
    metadata,
  });
}

function isMissingSchemaError(error: { code?: string; message?: string } | null | undefined) {
  const message = String(error?.message || "").toLowerCase();
  return error?.code === "42P01" || error?.code === "42703" || error?.code === "PGRST205" || message.includes("inr_agent_settings") || message.includes("inr_agent_automation_settings");
}

function isMissingSettingsTransactionRpc(
  error: { code?: string; message?: string } | null | undefined,
) {
  const message = String(error?.message || "").toLowerCase();
  return (
    error?.code === "PGRST202" ||
    error?.code === "42883" ||
    message.includes("inrcy_save_inr_agent_settings")
  );
}

function normalizeTime(value: unknown) {
  const text = String(value || "09:00").trim();
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(text) ? text : "09:00";
}

function normalizeDay(value: unknown) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 && n <= 6 ? Math.round(n) : 1;
}

function normalizeFrequency(value: unknown): InrAgentFrequency {
  const text = String(value || "weekly") as InrAgentFrequency;
  return INR_AGENT_FREQUENCIES.includes(text) ? text : "weekly";
}

function getLocalParts(date: Date, timeZone = "Europe/Paris") {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    weekday: "short",
    hourCycle: "h23",
  }).formatToParts(date);
  const map = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const weekdayMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour: Number(map.hour),
    minute: Number(map.minute),
    second: Number(map.second),
    weekday: weekdayMap[map.weekday] ?? 1,
  };
}

function getTimeZoneOffsetMs(date: Date, timeZone: string) {
  const parts = getLocalParts(date, timeZone);
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return asUtc - date.getTime();
}

function zonedTimeToUtc(parts: { year: number; month: number; day: number; hour: number; minute: number }, timeZone: string) {
  let utc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, 0);
  for (let index = 0; index < 3; index += 1) {
    const offset = getTimeZoneOffsetMs(new Date(utc), timeZone);
    utc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, 0) - offset;
  }
  return new Date(utc);
}

function addLocalDays(base: ReturnType<typeof getLocalParts>, days: number) {
  const d = new Date(Date.UTC(base.year, base.month - 1, base.day + days, 12, 0, 0));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

function normalizeScheduleSlots(
  metadata: Record<string, unknown> | null | undefined,
  frequency: InrAgentFrequency,
  dayOfWeek: number,
  time: string,
): AutomationScheduleSlot[] {
  return normalizeInrAgentWeeklyScheduleSlots(metadata?.scheduleSlots, frequency, dayOfWeek, time, metadata?.publicationsPerDay);
}

function normalizeMonthlyScheduleSlots(
  metadata: Record<string, unknown> | null | undefined,
  frequency: InrAgentFrequency,
  monthDays: number[],
  fallbackTime: string,
) {
  return normalizeInrAgentMonthScheduleSlots(
    metadata?.monthlyScheduleSlots ?? monthDays,
    frequency,
    fallbackTime,
    metadata?.publicationsPerDay,
  );
}

function isFirstScheduledWeekdayOfMonth(local: ReturnType<typeof getLocalParts>, dayOfWeek: number) {
  return local.weekday === dayOfWeek && local.day <= 7;
}

function isScheduledDate(
  local: ReturnType<typeof getLocalParts>,
  frequency: InrAgentFrequency,
  dayOfWeek: number,
  monthDays: number[],
) {
  if (frequency === "daily") return local.weekday === dayOfWeek;
  if (inrAgentMonthlyDateCount(frequency)) {
    return isInrAgentScheduledMonthDay(local, monthDays);
  }
  if (frequency === "twice_weekly" || frequency === "three_times_weekly") return local.weekday === dayOfWeek;
  if (frequency === "quarterly") return [1, 4, 7, 10].includes(local.month) && isFirstScheduledWeekdayOfMonth(local, dayOfWeek);
  return local.weekday === dayOfWeek;
}

function timeParts(time: string) {
  const [hourRaw, minuteRaw] = normalizeTime(time).split(":");
  return { hour: Number(hourRaw), minute: Number(minuteRaw) };
}

function computeNextRunAt(automation: InrAgentAutomationSettings, after: Date, timeZone: string) {
  const frequency = normalizeFrequency(automation.frequency);
  if (!automation.enabled || frequency === "one_off") return null;

  const start = getLocalParts(new Date(after.getTime() + 60 * 1000), timeZone);
  const dayOfWeek = normalizeDay(automation.dayOfWeek);
  const slots = normalizeScheduleSlots(automation.metadata, frequency, dayOfWeek, normalizeTime(automation.time || "09:00"));
  const monthDays = normalizeInrAgentMonthDays(
    automation.metadata?.monthDays,
    frequency,
  );
  const monthlySlots = normalizeMonthlyScheduleSlots(
    automation.metadata,
    frequency,
    monthDays,
    normalizeTime(automation.time || "09:00"),
  );

  for (let offset = 0; offset <= 110; offset += 1) {
    const localDate = addLocalDays(start, offset);
    const monthlyTimes = inrAgentMonthlyDateCount(frequency)
      ? inrAgentMonthlyScheduleTimesForDate(localDate, monthlySlots)
      : [];
    const daySlots = inrAgentMonthlyDateCount(frequency)
      ? monthlyTimes.map(time => ({ dayOfWeek: 0, time }))
      : slots;
    const candidates = daySlots
      .map((slot) => {
        const schedule = timeParts(slot.time);
        const candidateUtc = zonedTimeToUtc({ ...localDate, ...schedule }, timeZone);
        const candidateLocal = getLocalParts(candidateUtc, timeZone);
        if (!isScheduledDate(candidateLocal, frequency, slot.dayOfWeek, monthDays)) return null;
        return candidateUtc;
      })
      .filter((candidate): candidate is Date => Boolean(candidate))
      .sort((a, b) => a.getTime() - b.getTime());

    for (const candidateUtc of candidates) {
      if (candidateUtc.getTime() <= after.getTime()) {
        const delay = after.getTime() - candidateUtc.getTime();
        if (offset === 0 && delay <= SETTINGS_SCHEDULE_GRACE_MS) {
          return new Date(after.getTime() - 60 * 1000).toISOString();
        }
        continue;
      }
      return candidateUtc.toISOString();
    }
  }

  return null;
}

function scheduleSignature(row: Pick<DbAgentAutomationSettingsRow, "enabled" | "frequency" | "day_of_week" | "time" | "metadata"> | null | undefined) {
  const frequency = normalizeFrequency(row?.frequency);
  const day = normalizeDay(row?.day_of_week);
  const time = normalizeTime(row?.time);
  return [
    row?.enabled ? "1" : "0",
    frequency,
    String(day),
    time,
    JSON.stringify(normalizeScheduleSlots(row?.metadata, frequency, day, time)),
    JSON.stringify(normalizeInrAgentMonthDays(row?.metadata?.monthDays, frequency)),
    JSON.stringify(normalizeMonthlyScheduleSlots(row?.metadata, frequency, normalizeInrAgentMonthDays(row?.metadata?.monthDays, frequency), time)),
  ].join("|");
}

function automationSignature(automation: InrAgentAutomationSettings) {
  const frequency = normalizeFrequency(automation.frequency);
  const day = normalizeDay(automation.dayOfWeek);
  const time = normalizeTime(automation.time);
  return [
    automation.enabled ? "1" : "0",
    frequency,
    String(day),
    time,
    JSON.stringify(normalizeScheduleSlots(automation.metadata, frequency, day, time)),
    JSON.stringify(normalizeInrAgentMonthDays(automation.metadata?.monthDays, frequency)),
    JSON.stringify(normalizeMonthlyScheduleSlots(automation.metadata, frequency, normalizeInrAgentMonthDays(automation.metadata?.monthDays, frequency), time)),
  ].join("|");
}


function shouldRecomputeNextRunAt(args: {
  existing: DbAgentAutomationSettingsRow | undefined;
  automation: InrAgentAutomationSettings;
  scheduleChanged: boolean;
}) {
  if (!args.automation.enabled) return false;
  if (args.scheduleChanged || !args.automation.nextRunAt) return true;

  const metadata = args.existing?.metadata && typeof args.existing.metadata === "object" && !Array.isArray(args.existing.metadata)
    ? args.existing.metadata
    : {};
  const lastStatus = typeof metadata.lastCronStatus === "string" ? metadata.lastCronStatus : "";
  const nextRetry = typeof metadata.lastCronNextRetryAt === "string" ? metadata.lastCronNextRetryAt : "";

  return lastStatus === "failed" && !nextRetry && !args.existing?.last_prepared_at;
}

function rowToAutomation(
  row: DbAgentAutomationSettingsRow | null | undefined,
  preferPendingEditorialSettings = false,
): Partial<InrAgentAutomationSettings> {
  const active: Partial<InrAgentAutomationSettings> = {
    enabled: row?.enabled ?? undefined,
    frequency: row?.frequency as InrAgentAutomationSettings["frequency"],
    dayOfWeek: row?.day_of_week ?? undefined,
    time: row?.time ?? undefined,
    validationMode: row?.validation_mode as InrAgentAutomationSettings["validationMode"],
    allowedChannels: row?.allowed_channels as InrAgentAutomationSettings["allowedChannels"],
    allowedThemes: row?.allowed_themes as InrAgentAutomationSettings["allowedThemes"],
    useImageBank: row?.use_image_bank ?? undefined,
    imageRequired: row?.image_required ?? undefined,
    recipientScope: row?.recipient_scope as InrAgentAutomationSettings["recipientScope"],
    sourceStrategy: row?.source_strategy as InrAgentAutomationSettings["sourceStrategy"],
    lastPreparedAt: row?.last_prepared_at ?? null,
    lastExecutedAt: row?.last_executed_at ?? null,
    nextRunAt: row?.next_run_at ?? null,
    metadata: row?.metadata ?? {},
  };
  const pending = row?.metadata?.pendingEditorialSettings;
  if (
    !preferPendingEditorialSettings ||
    !pending ||
    typeof pending !== "object" ||
    Array.isArray(pending)
  ) {
    return active;
  }
  return {
    ...active,
    ...(pending as Partial<InrAgentAutomationSettings>),
    // The form edits the requested next cycle, including its nested preferences.
    // Keep the active row's cutover metadata for the deferred-settings notice.
    metadata: {
      ...row?.metadata,
      ...(pending as Partial<InrAgentAutomationSettings>).metadata,
    },
  };
}

function connectedInrAgentChannels(states: Awaited<ReturnType<typeof getChannelConnectionStates>>, inrSearchPublished = false): Set<InrAgentChannel> {
  const channels = new Set<InrAgentChannel>();
  if (states.site_web.connected) channels.add("site_web");
  if (inrSearchPublished) channels.add("inr_search");
  if (states.gmb.connected && !states.gmb.requiresUpdate) channels.add("gmb");
  if (states.facebook.connected && !states.facebook.requiresUpdate) channels.add("facebook");
  if (states.instagram.connected && !states.instagram.requiresUpdate) channels.add("instagram");
  if (states.dailymotion?.connected && !states.dailymotion.requiresUpdate) channels.add("dailymotion");
  if (states.snapchat?.connected && !states.snapchat.requiresUpdate) channels.add("snapchat");
  if (states.bluesky?.connected && !states.bluesky.requiresUpdate) channels.add("bluesky");
  if (states.threads?.connected && !states.threads.requiresUpdate) channels.add("threads");
  if (states.linkedin.connected && !states.linkedin.requiresUpdate) channels.add("linkedin");
  if (states.x.connected && !states.x.requiresUpdate) channels.add("x");
  if (states.tiktok.connected && !states.tiktok.requiresUpdate) channels.add("tiktok");
  if (states.youtube_shorts.connected && !states.youtube_shorts.requiresUpdate) channels.add("youtube");
  if (states.pinterest.connected && !states.pinterest.requiresUpdate) channels.add("pinterest");
  if (states.mails.connected && !states.mails.requiresUpdate) channels.add("mails");
  return channels;
}

function filterSettingsByConnectedChannels(
  settings: InrAgentSettings,
  connectedChannels: Set<InrAgentChannel>,
  options: { hydrateMissingPublishDefaults?: boolean } = {},
): InrAgentSettings {
  const { hydrateMissingPublishDefaults = true } = options;
  const automations = { ...settings.automations };

  for (const key of ["publish", "grow", "loyalty"] as const) {
    const automation = automations[key];
    // Connection availability is checked again when preparing/publishing.
    // A temporary disconnection must never delete the professional's selection.
    let allowedChannels = [...automation.allowedChannels];
    let metadata = automation.metadata || {};

    if (
      key === "publish" &&
      connectedChannels.has("pinterest") &&
      !allowedChannels.includes("pinterest")
    ) {
      const pinterestAlreadyCustomized =
        metadata[INR_AGENT_PINTEREST_PUBLISH_MIGRATION_FLAG] === true;
      if (hydrateMissingPublishDefaults && !pinterestAlreadyCustomized) {
        allowedChannels = [...allowedChannels, "pinterest"];
        metadata = {
          ...metadata,
          [INR_AGENT_PINTEREST_PUBLISH_MIGRATION_FLAG]: true,
        };
      } else if (!hydrateMissingPublishDefaults) {
        metadata = {
          ...metadata,
          [INR_AGENT_PINTEREST_PUBLISH_MIGRATION_FLAG]: true,
        };
      }
    }

    if (
      key === "publish" &&
      connectedChannels.has("x") &&
      !allowedChannels.includes("x")
    ) {
      const xAlreadyCustomized =
        metadata[INR_AGENT_X_PUBLISH_MIGRATION_FLAG] === true;
      if (hydrateMissingPublishDefaults && !xAlreadyCustomized) {
        allowedChannels = [...allowedChannels, "x"];
        metadata = {
          ...metadata,
          [INR_AGENT_X_PUBLISH_MIGRATION_FLAG]: true,
        };
      } else if (!hydrateMissingPublishDefaults) {
        metadata = {
          ...metadata,
          [INR_AGENT_X_PUBLISH_MIGRATION_FLAG]: true,
        };
      }
    }

    automations[key] = {
      ...automation,
      allowedChannels,
      metadata,
      enabled: automation.enabled,
      nextRunAt: automation.nextRunAt,
    };
  }

  const globalEnabled = settings.globalEnabled && Object.values(automations).some(
    (automation) => automation.enabled,
  );

  return sanitizeInrAgentSettings({
    ...settings,
    globalEnabled,
    enabled: globalEnabled,
    automations,
    allowedChannels: automations.publish.allowedChannels,
  });
}

async function applyConnectedChannelFilter(
  settings: InrAgentSettings,
  userId: string,
  options: { hydrateMissingPublishDefaults?: boolean } = {},
) {
  try {
    const [states, inrSearchStatus] = await Promise.all([
      getChannelConnectionStates(supabaseAdmin, userId),
      ensureSystemManagedInrSearch(supabaseAdmin as any, userId).then(provisioned =>
        getInrSearchPublicStatus(provisioned.inrSearch.slug)),
    ]);
    return filterSettingsByConnectedChannels(
      settings,
      connectedInrAgentChannels(states, inrSearchStatus.published),
      options,
    );
  } catch (error) {
    // This lookup only hydrates historical channel defaults. Execution checks
    // live connections separately; its outage must not prevent saving a choice.
    console.warn("[inr-agent-settings] connection defaults unavailable", error);
    return settings;
  }
}

function rowsToSettings(
  globalRow: DbAgentGlobalSettingsRow | null | undefined,
  automationRows: DbAgentAutomationSettingsRow[],
  preferPendingEditorialSettings = false,
): InrAgentSettings {
  const automations = Object.fromEntries(
    INR_AGENT_AUTOMATION_KEYS.map((key) => {
      const row = automationRows.find((item) => item.automation_key === key);
      return [
        key,
        sanitizeInrAgentAutomationSettings(
          key,
          key === "publish" && !globalRow && !automationRows.length ? { publicationMediaMix: initialInrAgentPublicationMediaMix({}) } : rowToAutomation(
            row,
            preferPendingEditorialSettings && key === "publish",
          ),
        ),
      ];
    }),
  ) as InrAgentSettings["automations"];

  return sanitizeInrAgentSettings({
    globalEnabled: globalRow?.global_enabled ?? undefined,
    tone: globalRow?.tone as InrAgentSettings["tone"],
    timezone: globalRow?.timezone ?? undefined,
    automations,
  });
}

async function getAgentSettingsHandler() {
  const { errorResponse, authUserId, activeUserId } = await requireUser();
  if (errorResponse) return errorResponse;
  const [access, edition, globalResult, automationResult] = await Promise.all([
    resolveInrAgentPublicationOptionAccess(supabaseAdmin as unknown as InrAgentPublicationOptionClient,
      { accountId: activeUserId, actorAuthUserId: authUserId }),
    getDashboardEditionForAuthUser(authUserId),
    supabaseAdmin.from("inr_agent_settings").select(GLOBAL_SELECT).eq("user_id", activeUserId).maybeSingle(),
    supabaseAdmin.from("inr_agent_automation_settings").select(AUTOMATION_SELECT).eq("user_id", activeUserId),
  ]);
  const standardMode = edition === "standard";
  const { data: globalData, error: globalError } = globalResult;

  if (globalError) {
    if (isMissingSchemaError(globalError)) {
      const fallback = sanitizeInrAgentSettings(null);
      return NextResponse.json({
        settings: standardMode
          ? restrictInrAgentSettingsForStandard(fallback)
          : fallback,
        tableMissing: true,
      });
    }
    console.warn("[inr-agent-settings] global read failed", globalError);
    return NextResponse.json({ error: "Lecture de la configuration globale iNr'Agent impossible" }, { status: 500 });
  }

  const { data: automationData, error: automationError } = automationResult;

  if (automationError) {
    if (isMissingSchemaError(automationError)) {
      const fallback = sanitizeInrAgentSettings(null);
      return NextResponse.json({
        settings: standardMode
          ? restrictInrAgentSettingsForStandard(fallback)
          : fallback,
        tableMissing: true,
      });
    }
    console.warn("[inr-agent-settings] automations read failed", automationError);
    return NextResponse.json({ error: "Lecture des automatisations iNr'Agent impossible" }, { status: 500 });
  }

  const settings = rowsToSettings(
    globalData as DbAgentGlobalSettingsRow | null,
    Array.isArray(automationData)
      ? (automationData as DbAgentAutomationSettingsRow[])
      : [],
    true,
  );

  const connectedSettings = settingsForOptionAccess(await applyConnectedChannelFilter(
    settings,
    activeUserId,
  ), access);
  const manualPublishCredits = await getInrAgentManualPublishCreditAvailability({
    accountId: activeUserId, actorAuthUserId: authUserId,
    automation: connectedSettings.automations.publish,
  }).catch(() => ({ready:false,allowed:false,unlimited:false,remaining:null,required:0}));
  return NextResponse.json({
    settings: standardMode
      ? restrictInrAgentSettingsForStandard(connectedSettings)
      : connectedSettings,
    tableMissing: false,
    adminOptionsAllowed: access.adminOverride,
    publicationOptionAccess: { highFrequency: access.highFrequency, automaticPublish: access.automaticPublish, maxPublicationsPerDay: inrAgentMaximumPublicationsPerDay(access) },
    manualPublishCredits,
  });
}

async function saveAgentSettingsHandler(request: Request) {
  const { errorResponse, authUserId, activeUserId } = await requireUser();
  if (errorResponse) return errorResponse;
  const dashboardEdition = await getDashboardEditionForAuthUser(authUserId);
  const standardMode = dashboardEdition === "standard";

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Requête invalide" }, { status: 400 });
  }

  const requestBody = body as {
    settings?: Partial<InrAgentSettings>;
    editorialPlanApplyMode?: EditorialPlanApplyMode;
    confirmPublicationSettings?: boolean;
  } | null;
  const confirmPublicationSettings = requestBody?.confirmPublicationSettings === true;
  const publishInput = requestBody?.settings?.automations?.publish;
  const dailyCounts = [publishInput?.publicationsPerDay, publishInput?.metadata?.publicationsPerDay].filter(value => value !== undefined);
  if (dailyCounts.some(value => value !== 1 && value !== 2 && value !== 3)
    || dailyCounts.some(value => value !== dailyCounts[0])) {
    return NextResponse.json({ code: "inr_agent_publications_per_day_invalid", error: "Choisissez une, deux ou trois publications par jour." }, { status: 400 });
  }
  const mixValues = [publishInput?.publicationMediaMix, publishInput?.metadata?.publicationMediaMix].filter(value => value !== undefined);
  const submittedMix = parseInrAgentPublicationMediaMix(mixValues[0]);
  if (mixValues.length && (!submittedMix || mixValues.some(value => JSON.stringify(parseInrAgentPublicationMediaMix(value)) !== JSON.stringify(submittedMix)))) {
    return NextResponse.json({ code: "inr_agent_publication_media_mix_invalid", error: "Sélectionnez au moins un format de publication et réessayez." }, { status: 400 });
  }
  const requestedAdminOptions = requestedInrAgentAdminOptions(requestBody?.settings);
  const access = await resolveInrAgentPublicationOptionAccess(supabaseAdmin as unknown as InrAgentPublicationOptionClient, { accountId: activeUserId, actorAuthUserId: authUserId });
  if ((dailyCounts[0] ?? 1) as number > inrAgentMaximumPublicationsPerDay(access)) {
    return NextResponse.json({ error: "Ce nombre de publications par jour nécessite une option active sur ce compte.", code: "INR_AGENT_ADMIN_OPTIONS_FORBIDDEN" }, { status: 403 });
  }
  if (requestedAdminOptions.highFrequency && !access.highFrequency) {
    return NextResponse.json({ error: "Cette fréquence de publication est disponible avec l’offre Premium.", code: "INR_AGENT_ADMIN_OPTIONS_FORBIDDEN" }, { status: 403 });
  }
  if (requestedAdminOptions.automaticPublish && !access.automaticPublish) {
    return NextResponse.json({ error: "La publication sans validation préalable est disponible à partir de l’offre Standard.", code: "INR_AGENT_ADMIN_OPTIONS_FORBIDDEN" }, { status: 403 });
  }
  if (requestedAdminOptions.invalidModule) {
    return NextResponse.json({ error: "Ces options sont disponibles uniquement pour Publier.", code: "INR_AGENT_ADMIN_OPTIONS_PUBLISH_ONLY" }, { status: 400 });
  }
  const applyMode = editorialPlanApplyMode(
    requestBody?.editorialPlanApplyMode,
  );
  let settings = await applyConnectedChannelFilter(
    sanitizeInrAgentSettings(
      requestBody?.settings,
    ),
    activeUserId,
    { hydrateMissingPublishDefaults: false },
  );
  if (standardMode) {
    settings = restrictInrAgentSettingsForStandard(settings);
  }
  settings = sanitizeInrAgentSettings({
    ...settings,
    automations: {
      ...settings.automations,
      publish: clearDeferredEditorialMetadata(settings.automations.publish),
    },
  });
  const nowDate = new Date();
  const now = nowDate.toISOString();

  const [existingGlobalResult, existingAutomationResult] = await Promise.all([
    supabaseAdmin
      .from("inr_agent_settings")
      .select(GLOBAL_SELECT)
      .eq("user_id", activeUserId)
      .maybeSingle(),
    supabaseAdmin
      .from("inr_agent_automation_settings")
      .select(AUTOMATION_SELECT)
      .eq("user_id", activeUserId),
  ]);

  if (existingGlobalResult.error && !isMissingSchemaError(existingGlobalResult.error)) {
    console.warn("[inr-agent-settings] current global settings read failed", existingGlobalResult.error);
    return NextResponse.json(
      { error: "Lecture des réglages iNr'Agent actuels impossible" },
      { status: 500 },
    );
  }
  if (existingAutomationResult.error && !isMissingSchemaError(existingAutomationResult.error)) {
    console.warn("[inr-agent-settings] current automations read failed", existingAutomationResult.error);
    return NextResponse.json(
      { error: "Lecture des automatisations iNr'Agent actuelles impossible" },
      { status: 500 },
    );
  }

  const existingRows = Array.isArray(existingAutomationResult.data)
    ? (existingAutomationResult.data as DbAgentAutomationSettingsRow[])
    : [];
  const existingByKey = new Map(existingRows.map((row) => [row.automation_key, row]));
  const currentSettings = rowsToSettings(
    existingGlobalResult.data as DbAgentGlobalSettingsRow | null,
    existingRows,
  );
  // The settings endpoint also receives unrelated edits and older clients.
  // Never rewrite an unchanged or deferred schedule. For a new selection
  // treat positive fields as checkboxes, not as client-authorised weights.
  const savedMix = sanitizeInrAgentAutomationSettings("publish", rowToAutomation(existingByKey.get("publish"), true)).publicationMediaMix
    ?? currentSettings.automations.publish.publicationMediaMix;
  // A tab opened before library formats existed cannot explicitly uncheck
  // them. Preserve the current selection on saves from that five-key client.
  const legacyClientWithLibrary = savedMix && (savedMix.librarySingle > 0 || savedMix.libraryVideo > 0)
    && mixValues.every(value => value && typeof value === "object" && !Object.hasOwn(value, "librarySingle"));
  const selectedMix = submittedMix && !legacyClientWithLibrary && JSON.stringify(submittedMix) !== JSON.stringify(savedMix)
    ? automaticInrAgentPublicationMediaMix(submittedMix)
    : savedMix;
  if (selectedMix) settings.automations.publish = sanitizeInrAgentAutomationSettings("publish", {
    ...settings.automations.publish, publicationMediaMix: selectedMix,
  });
  const requestedPublish = settings.automations.publish;
  const adminMetadata = { ...requestedPublish.metadata };
  delete adminMetadata.adminPublishOptIn;
  if (settings.globalEnabled && requestedPublish.enabled && requestedPublish.validationMode === INR_AGENT_ADMIN_PUBLISH_MODE) {
    const currentPublish = currentSettings.automations.publish;
    const existingOptIn = currentSettings.globalEnabled && currentPublish.enabled && currentPublish.validationMode === INR_AGENT_ADMIN_PUBLISH_MODE
      ? readInrAgentAdminPublishOptIn(currentPublish.metadata.adminPublishOptIn) : null;
    adminMetadata.adminPublishOptIn = existingOptIn ?? { version: 1, id: randomUUID(), enabledAt: now };
  }
  settings.automations.publish.metadata = adminMetadata;
  // Older clients omit this field. Preserve saved references in that case;
  // only the dedicated control can replace the list or clear it explicitly.
  const referenceValue = requestBody?.settings?.automations?.publish?.metadata?.[INR_AGENT_MEDIA_REFERENCES_KEY];
  try {
    const references = parseInrAgentMediaReferences(referenceValue === undefined
      ? currentSettings.automations.publish.metadata[INR_AGENT_MEDIA_REFERENCES_KEY] : referenceValue);
    if (references.items.length && !references.authorized) {
      return NextResponse.json({ error: "Confirmez l’utilisation de ces médias pour les générations automatiques d’iNrAgent.", code: "inr_agent_reference_authorization_required" }, { status: 400 });
    }
    const videoEnabled = requestedPublish.publicationMediaMix ? requestedPublish.publicationMediaMix.video8s > 0 : requestedPublish.publicationMediaTypes?.video;
    if (videoEnabled &&
      references.items.filter((item) => item.role === "character" && item.usage === "required").length > 1 &&
      !isInrAgentAnimationProviderConsent(references.animationProviderConsent)) {
      return NextResponse.json({ error: "Confirmez l’animation de ces personnages pour les vidéos automatiques d’iNrAgent.", code: "inr_agent_reference_animation_consent_required" }, { status: 400 });
    }
    if (referenceValue !== undefined && references.items.length) {
      await downloadInrAgentReferences({ supabase: supabaseAdmin, accountId: activeUserId, references });
    }
    // Keep old generated slots valid on rollout. Only an actual change to the
    // references can revise the generation criteria, never a client-supplied key.
    const activeMetadata = currentSettings.automations.publish.metadata;
    const referenceSignature = inrAgentReferencesSignature(references);
    const previousSignature = inrAgentReferencesSignature(parseInrAgentMediaReferences(activeMetadata[INR_AGENT_MEDIA_REFERENCES_KEY]));
    const revision = referenceSignature === previousSignature
      ? activeMetadata.editorialMediaReferencesRevision
      : createHash("sha256").update(referenceSignature).digest("hex");
    delete settings.automations.publish.metadata.editorialMediaReferencesRevision;
    settings.automations.publish.metadata = { ...settings.automations.publish.metadata,
      ...(typeof revision === "string" ? { editorialMediaReferencesRevision: revision } : {}),
      [INR_AGENT_MEDIA_REFERENCES_KEY]: { ...references,
        ...(references.authorized ? { authorizedBy: authUserId, authorizedAt: now } : {}) } };
  } catch {
    return NextResponse.json({ error: "Une référence iNrAgent est invalide ou indisponible. Retirez-la puis ajoutez-la de nouveau.", code: "inr_agent_reference_invalid" }, { status: 400 });
  }
  const currentPublishMetadata =
    currentSettings.automations.publish.metadata || {};
  const activeEditorialTone = String(
    currentPublishMetadata.editorialSettingsActiveTone ||
      currentSettings.tone ||
      "professional",
  );
  const activeEditorialTimezone = String(
    currentPublishMetadata.editorialSettingsActiveTimezone ||
      currentSettings.timezone ||
      "Europe/Paris",
  );

  let editorialImpact;
  try {
    editorialImpact = await analyzeInrAgentEditorialPlanChange({
      supabase: supabaseAdmin,
      userId: activeUserId,
      currentAutomation: currentSettings.automations.publish,
      nextAutomation: settings.automations.publish,
      currentTimezone: activeEditorialTimezone,
      nextTimezone: settings.timezone || "Europe/Paris",
      currentTone: activeEditorialTone,
      nextTone: settings.tone,
      confirmPublicationSettings,
      now: nowDate,
    });
  } catch (error) {
    console.warn("[inr-agent-settings] editorial impact analysis failed", error);
    return NextResponse.json(
      {
        error:
          "Impossible de vérifier sans risque les publications déjà préparées. Aucun réglage n'a été modifié.",
        code: "EDITORIAL_PLAN_IMPACT_UNAVAILABLE",
      },
      { status: 503 },
    );
  }

  let availableImages: number | null = null;
  let availableVideoSeconds: number | null = null;
  let quotaAvailable =
    editorialImpact.requiredImages === 0 &&
    editorialImpact.requiredVideos === 0;
  let quotaSufficient = quotaAvailable;
  if (
    editorialImpact.requiresConfirmation &&
    (editorialImpact.requiredImages > 0 || editorialImpact.requiredVideos > 0)
  ) {
    try {
      const [quota, unlimited] = await Promise.all([
        getAiMediaQuotaSnapshot({
          accountId: activeUserId,
          actorAuthUserId: authUserId,
          edition: dashboardEdition,
        }),
        isAdminUserForAi(supabaseAdmin, authUserId),
      ]);
      availableImages = unlimited ? null : quota.image.remaining;
      availableVideoSeconds = unlimited ? null : quota.video.remaining;
      quotaAvailable = true;
      quotaSufficient =
        unlimited ||
        (editorialImpact.requiredImages <= quota.image.remaining &&
          editorialImpact.requiredVideoSeconds <= quota.video.remaining);
    } catch (error) {
      console.warn("[inr-agent-settings] editorial quota preview failed", error);
      quotaAvailable = false;
      quotaSufficient = false;
    }
  }
  const impact = {
    ...editorialImpact,
    canDefer: !editorialImpact.protectedUntil || isInrAgentPublicationSettingAllowed(currentSettings.automations.publish, access),
    availableImages,
    availableVideoSeconds,
    quotaAvailable,
    quotaSufficient,
  };

  if (impact.requiresConfirmation && (!applyMode || (applyMode === "next_cycle" && !impact.canDefer))) {
    return NextResponse.json(
      {
        error: "Ces réglages modifieraient des publications déjà planifiées.",
        code: "EDITORIAL_PLAN_CHANGE_CONFIRMATION_REQUIRED",
        impact,
      },
      { status: 409 },
    );
  }
  if (
    impact.requiresConfirmation &&
    applyMode === "now" &&
    (!impact.quotaAvailable || !impact.quotaSufficient)
  ) {
    return NextResponse.json(
      {
        error:
          "Les quotas disponibles ne permettent pas de régénérer sans risque tout le planning choisi.",
        code: "EDITORIAL_PLAN_QUOTA_INSUFFICIENT",
        impact,
      },
      { status: 409 },
    );
  }

  // With no current cycle there is no cutover date. Save the settings, but
  // leave the first generation to the normal scheduler when requested.
  const waitForFirstCycle = confirmPublicationSettings && applyMode === "next_cycle" && !impact.protectedUntil;
  const deferEditorialSettings =
    impact.requiresConfirmation &&
    applyMode === "next_cycle" &&
    Boolean(impact.protectedUntil) &&
    impact.canDefer;
  const requestedPublishAutomation = clearDeferredEditorialMetadata(
    settings.automations.publish,
  );
  const activePublishAutomation = clearDeferredEditorialMetadata(
    currentSettings.automations.publish,
  );
  // Calendar changes may wait for the next cycle; revoking automatic approval never waits.
  if (activePublishAutomation.validationMode === INR_AGENT_ADMIN_PUBLISH_MODE
    && (!settings.globalEnabled || !requestedPublishAutomation.enabled || requestedPublishAutomation.validationMode !== INR_AGENT_ADMIN_PUBLISH_MODE)) {
    activePublishAutomation.validationMode = "notify_before_validation";
    delete activePublishAutomation.metadata.adminPublishOptIn;
    if (!settings.globalEnabled || !requestedPublishAutomation.enabled) activePublishAutomation.enabled = false;
  }
  const previousPublishEpoch = nextEditorialPlanEpoch({
    previousMetadata: existingByKey.get("publish")?.metadata,
    calendarChanged: false,
    nowIso: now,
  });
  const publishCalendarChanged =
    scheduleSignature(existingByKey.get("publish")) !==
      automationSignature(requestedPublishAutomation) ||
    activePublishAutomation.planningHorizonDays !==
      requestedPublishAutomation.planningHorizonDays ||
    activeEditorialTimezone !== (settings.timezone || "Europe/Paris");
  // This epoch only changes when the calendar itself changes. Editing an idea,
  // copy or tone must not reopen a publication explicitly refused by the pro.
  const nextPublishEpoch = nextEditorialPlanEpoch({
    previousMetadata: existingByKey.get("publish")?.metadata,
    calendarChanged: publishCalendarChanged,
    nowIso: now,
    deferredUntil: deferEditorialSettings ? impact.protectedUntil : null,
  });
  const requestedPublishWithEpoch = sanitizeInrAgentAutomationSettings("publish", {
    ...requestedPublishAutomation,
    metadata: {
      ...requestedPublishAutomation.metadata,
      editorialPlanEpoch: nextPublishEpoch,
    },
  });
  const persistedPublishAutomation = deferEditorialSettings
    ? sanitizeInrAgentAutomationSettings("publish", {
        ...activePublishAutomation,
        metadata: {
          ...activePublishAutomation.metadata,
          editorialPlanEpoch: previousPublishEpoch,
          pendingEditorialSettings: requestedPublishWithEpoch,
          editorialSettingsEffectiveAt: impact.protectedUntil,
          editorialSettingsDeferredAt: now,
          editorialSettingsActiveTone: activeEditorialTone,
          editorialSettingsActiveTimezone: activeEditorialTimezone,
        },
      })
    : requestedPublishWithEpoch;

  const persistedGlobalEnabled = settings.globalEnabled && (deferEditorialSettings
    ? Object.entries(settings.automations).some(([key, automation]) =>
        key === "publish"
          ? persistedPublishAutomation.enabled ||
            requestedPublishAutomation.enabled
          : automation.enabled,
      )
    : settings.globalEnabled);

  const globalPayload = {
    user_id: activeUserId,
    global_enabled: persistedGlobalEnabled,
    tone: settings.tone,
    timezone: settings.timezone,
    metadata: {
      version: 2,
      legacy: {
        goal: settings.goal,
        allowedActions: settings.allowedActions,
        allowAiImages: settings.allowAiImages,
      },
    },
    updated_at: now,
  };

  const persistedAutomationKeys = standardAgentAutomationKeysForPersistence(
    standardMode,
  );
  const automationPayloads = persistedAutomationKeys.map((key: InrAgentAutomationKey) => {
    const automation =
      key === "publish"
        ? persistedPublishAutomation
        : settings.automations[key];
    const existing = existingByKey.get(key);
    const row = automationSettingsToDbRow(activeUserId, key, automation);
    const scheduleChanged = scheduleSignature(existing) !== automationSignature(automation);
    const recomputeNextRun = shouldRecomputeNextRunAt({ existing, automation, scheduleChanged });
    const scheduleTimezone =
      key === "publish" && deferEditorialSettings
        ? activeEditorialTimezone
        : settings.timezone || "Europe/Paris";
    const nextRunAt = recomputeNextRun
      ? computeNextRunAt(automation, nowDate, scheduleTimezone)
      : automation.nextRunAt;

    return {
      ...row,
      next_run_at: automation.enabled ? nextRunAt : null,
      metadata: {
        ...row.metadata,
        lastSettingsSavedAt: now,
        lastSettingsRecomputedNextRunAt: recomputeNextRun,
      },
    };
  });

  const savedSettings = sanitizeInrAgentSettings({
    ...settings,
    automations: {
      ...settings.automations,
      ...Object.fromEntries(
        automationPayloads.map((payload) => [
          payload.automation_key,
          {
            ...settings.automations[payload.automation_key],
            nextRunAt: payload.next_run_at,
            metadata: payload.automation_key === "publish" && deferEditorialSettings
              ? { ...payload.metadata, ...requestedPublishWithEpoch.metadata }
              : payload.metadata,
          },
        ]),
      ),
    } as InrAgentSettings["automations"],
  });

  const { error: saveError } = await supabaseAdmin.rpc(
    "inrcy_save_inr_agent_settings",
    {
      p_global: globalPayload,
      p_automations: automationPayloads,
    },
  );

  if (saveError) {
    if (isMissingSettingsTransactionRpc(saveError)) {
      return NextResponse.json(
        {
          error:
            "La mise à jour de sécurité iNr’Agent doit être appliquée dans Supabase avant d’enregistrer ces réglages. Aucun réglage n’a été modifié.",
          code: "INR_AGENT_SETTINGS_MIGRATION_REQUIRED",
          tableMissing: true,
        },
        { status: 503 },
      );
    }
    if (isMissingSchemaError(saveError)) {
      return NextResponse.json(
        {
          error:
            "Les tables iNr’Agent V2 doivent être créées dans Supabase avant d’enregistrer.",
          tableMissing: true,
        },
        { status: 500 },
      );
    }
    console.warn("[inr-agent-settings] atomic save failed", saveError);
    return NextResponse.json(
      {
        error:
          "Enregistrement atomique des réglages iNr’Agent impossible. Aucun réglage n’a été modifié.",
      },
      { status: 500 },
    );
  }

  const previousOptIn = readInrAgentAdminPublishOptIn(currentSettings.automations.publish.metadata.adminPublishOptIn);
  const nextOptIn = readInrAgentAdminPublishOptIn(persistedPublishAutomation.metadata.adminPublishOptIn);
  if (previousOptIn && (!persistedGlobalEnabled || !persistedPublishAutomation.enabled
    || persistedPublishAutomation.validationMode !== INR_AGENT_ADMIN_PUBLISH_MODE || nextOptIn?.id !== previousOptIn.id)) {
    try {
      await parkInrAgentAdminAutomaticPublications({ supabase: supabaseAdmin, accountId: activeUserId, optInId: previousOptIn.id });
    } catch (error) {
      // Dispatch rechecks the fresh opt-in even if parking needs a cron retry.
      console.warn("[inr-agent-settings] automatic publication parking failed", error);
    }
  }
  let editorialPlan: Awaited<
    ReturnType<typeof reconcileInrAgentEditorialPlan>
  > | null = null;
  try {
    if (!waitForFirstCycle) {
      editorialPlan = await reconcileInrAgentEditorialPlan({
        supabase: supabaseAdmin,
        userId: activeUserId,
        automation: persistedPublishAutomation,
        timezone: deferEditorialSettings
          ? activeEditorialTimezone
          : savedSettings.timezone || "Europe/Paris",
        tone: deferEditorialSettings ? activeEditorialTone : savedSettings.tone,
        now: nowDate,
      });
    }
  } catch (error) {
    // Les réglages restent bien enregistrés même si la préparation éditoriale
    // doit être reprise par le cron cinq minutes plus tard.
    console.warn("[inr-agent-settings] editorial plan reconcile failed", error);
  }

  if (
    persistedGlobalEnabled &&
    persistedPublishAutomation.enabled &&
    editorialPlan?.planned
  ) {
    const origin = getAppOriginFromRequest(request);
    after(async () => {
      try {
        await prepareNextInrAgentEditorialSlot({
          supabase: supabaseAdmin,
          userId: activeUserId,
          origin,
        });
        if (persistedPublishAutomation.validationMode === "admin_automatic_publish") {
          await scheduleReadyInrAgentAdminPublications({ supabase: supabaseAdmin, userId: activeUserId, origin });
        }
        await notifyReadyInrAgentEditorialBatch({
          supabase: supabaseAdmin,
          userId: activeUserId,
          horizonDays: persistedPublishAutomation.planningHorizonDays,
        });
      } catch (error) {
        console.warn(
          "[inr-agent-settings] first editorial preparation failed",
          error,
        );
      }
    });
  }

  return NextResponse.json({
    settings: standardMode
      ? restrictInrAgentSettingsForStandard(savedSettings)
      : savedSettings,
    saved: true,
    tableMissing: false,
    editorialPlan,
    editorialPlanApplyMode: deferEditorialSettings || waitForFirstCycle ? "next_cycle" : "now",
    editorialImpact: impact,
  });
}

export const GET = withApi(async (_req: Request) => getAgentSettingsHandler(), { route: "/api/agent/settings" });
export const POST = withApi(saveAgentSettingsHandler, { route: "/api/agent/settings" });
