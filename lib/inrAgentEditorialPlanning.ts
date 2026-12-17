import { publicationScheduleIso } from "./publicationScheduleTime.ts";
import {
  INR_AGENT_FREQUENCIES,
  normalizeInrAgentPublicationsPerDay,
  normalizeInrAgentPublicationMediaTypes,
  type InrAgentAutomationSettings,
  type InrAgentChannel,
  type InrAgentFrequency,
  type InrAgentTheme,
  type InrAgentTone,
} from "./inrAgentSettings.ts";
import {
  effectiveInrAgentMonthDays,
  inrAgentMonthlyDateCount,
  inrAgentMonthlyOccurrenceIndex,
  inrAgentMonthlyScheduleTimesForDate,
  isInrAgentScheduledMonthDay,
  normalizeInrAgentMonthScheduleSlots,
  normalizeInrAgentMonthDays,
} from "./inrAgentMonthSchedule.ts";
import {
  inrAgentPublicationMediaAt,
  normalizeInrAgentPublicationMediaRotation,
} from "./inrAgentEditorialMediaPolicy.ts";
import type { InrAgentEditorialFocus } from "@/lib/inrAgentEditorialVariation";
import { normalizeInrAgentWeeklyScheduleSlots } from "./inrAgentDailySchedule.ts";
import { inrAgentPublicationMediaMixSignature, isInrAgentExistingMediaChoice, type InrAgentPublicationMediaChoice } from "./inrAgentPublicationMediaMix.ts";

export const INR_AGENT_EDITORIAL_HORIZON_DAYS = 15;
export const INR_AGENT_EDITORIAL_PLAN_VERSION = 1;
export const INR_AGENT_IMAGES_PER_PUBLICATION = 1 as const;

export type InrAgentEditorialMediaKind = "image" | "video" | "existing";

export type InrAgentEditorialSlot = {
  slotKey: string;
  scheduledFor: string;
  sequence: number;
  totalSlots: number;
  theme: InrAgentTheme;
  tone: InrAgentTone;
  mediaKind: InrAgentEditorialMediaKind;
  imageCount: 0 | 1 | 3 | 5;
  mediaChoice?: InrAgentPublicationMediaChoice;
  videoDurationSeconds?: 8;
  channels: InrAgentChannel[];
  scheduleSignature: string;
  criteriaSignature: string;
  /** Ajouté côté serveur après lecture de l'iNr'ADN. */
  focus?: InrAgentEditorialFocus;
};

type ScheduleSlot = { dayOfWeek: number; time: string };

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function normalizeTime(value: unknown) {
  const text = String(value || "09:00").trim();
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(text) ? text : "09:00";
}

function normalizeDay(value: unknown) {
  const day = Math.round(Number(value));
  return Number.isFinite(day) && day >= 0 && day <= 6 ? day : 1;
}

function getLocalParts(date: Date, timeZone: string) {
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
  const weekdayMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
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

function zonedTimeToUtc(
  parts: { year: number; month: number; day: number; hour: number; minute: number },
  timeZone: string,
) {
  const pad = (value: number) => String(value).padStart(2, "0");
  const date = parts.year + "-" + pad(parts.month) + "-" + pad(parts.day);
  const time = pad(parts.hour) + ":" + pad(parts.minute);
  // Recurrence and its client preview share the manual selector's DST rule:
  // do not silently move a nonexistent time or choose an ambiguous instant.
  const iso = publicationScheduleIso(date, time, timeZone);
  return iso ? new Date(iso) : null;
}

function addLocalDays(base: ReturnType<typeof getLocalParts>, days: number) {
  const date = new Date(
    Date.UTC(base.year, base.month - 1, base.day + days, 12, 0, 0),
  );
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  };
}

function frequencyValue(value: unknown): InrAgentFrequency {
  const normalized = String(value || "weekly") as InrAgentFrequency;
  return INR_AGENT_FREQUENCIES.includes(normalized) ? normalized : "weekly";
}

function toneValue(value: unknown): InrAgentTone {
  const normalized = String(value || "professional") as InrAgentTone;
  return ["professional", "friendly", "premium", "local", "dynamic"].includes(
    normalized,
  )
    ? normalized
    : "professional";
}

function normalizeScheduleSlots(
  automation: InrAgentAutomationSettings,
): ScheduleSlot[] {
  const frequency = frequencyValue(automation.frequency);
  const baseDay = normalizeDay(automation.dayOfWeek);
  const baseTime = normalizeTime(automation.time);
  const metadata = asRecord(automation.metadata);
  return normalizeInrAgentWeeklyScheduleSlots(metadata.scheduleSlots, frequency, baseDay, baseTime,
    automation.publicationsPerDay ?? metadata.publicationsPerDay);
}

function normalizeMonthlyScheduleSlots(
  automation: InrAgentAutomationSettings,
  frequency: InrAgentFrequency,
  monthDays: number[],
) {
  const metadata = asRecord(automation.metadata);
  return normalizeInrAgentMonthScheduleSlots(
    metadata.monthlyScheduleSlots ?? monthDays,
    frequency,
    normalizeTime(automation.time),
    automation.publicationsPerDay ?? metadata.publicationsPerDay,
  );
}

function scheduledOnLocalDate(args: {
  frequency: InrAgentFrequency;
  local: ReturnType<typeof getLocalParts>;
  slot: ScheduleSlot;
  monthDays: number[];
}) {
  if (args.frequency === "daily") return args.local.weekday === args.slot.dayOfWeek;
  if (inrAgentMonthlyDateCount(args.frequency)) {
    return isInrAgentScheduledMonthDay(args.local, args.monthDays);
  }
  if (args.frequency === "quarterly") {
    return (
      [1, 4, 7, 10].includes(args.local.month) &&
      args.local.weekday === args.slot.dayOfWeek &&
      args.local.day <= 7
    );
  }
  return args.local.weekday === args.slot.dayOfWeek;
}

function stableScore(value: string) {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function signature(parts: unknown[]) {
  return parts.map((part) => JSON.stringify(part)).join("|");
}

function plannedTheme(
  themes: InrAgentTheme[],
  planSeed: string,
  sequence: number,
) {
  const usable = themes.length
    ? themes
    : (["conseils", "realisations", "offres", "actualites"] as InrAgentTheme[]);
  const startingIndex = stableScore(`${planSeed}:themes`) % usable.length;
  // Rotation équilibrée : tous les thèmes choisis passent une fois avant qu'un
  // thème ne soit réutilisé, tout en gardant un point de départ stable par plan.
  return usable[(startingIndex + sequence) % usable.length];
}

function publicationOrdinal(args: {
  scheduledFor: string;
  timezone: string;
  frequency: InrAgentFrequency;
  scheduleSlots: ScheduleSlot[];
  monthDays: number[];
  monthlyScheduleSlots: Array<{ day: number; time: string }>;
  publicationsPerDay: number;
}) {
  const local = getLocalParts(new Date(args.scheduledFor), args.timezone);
  const localTime = `${String(local.hour).padStart(2, "0")}:${String(local.minute).padStart(2, "0")}`;
  const dailyRank = (times: string[]) => Math.max(0, times.indexOf(localTime));
  if (args.frequency === "daily") {
    const dayIndex = Math.floor((Date.UTC(local.year, local.month - 1, local.day) - Date.UTC(2020, 0, 1)) / 86_400_000);
    return dayIndex * args.publicationsPerDay + dailyRank(args.scheduleSlots.filter(slot => slot.dayOfWeek === local.weekday).map(slot => slot.time).sort()) + 1;
  }
  if (args.frequency === "one_off") return 1;
  if (inrAgentMonthlyDateCount(args.frequency)) {
    const monthIndex = (local.year - 2020) * 12 + local.month - 1;
    // Count real occurrences: the 30th and 31st can merge in a short month.
    // A rolling horizon therefore cannot skip a position in the ten-slot mix.
    let previousOccurrences = 0;
    for (let index = 0; index < monthIndex; index += 1) {
      previousOccurrences += effectiveInrAgentMonthDays(
        2020 + Math.floor(index / 12), (index % 12) + 1, args.monthDays,
      ).length;
    }
    return (previousOccurrences + inrAgentMonthlyOccurrenceIndex(local, args.monthDays)) * args.publicationsPerDay
      + dailyRank(inrAgentMonthlyScheduleTimesForDate(local, args.monthlyScheduleSlots)) + 1;
  }
  if (args.frequency === "quarterly") {
    return ((local.year - 2020) * 4 + Math.floor((local.month - 1) / 3)) * args.publicationsPerDay
      + dailyRank(args.scheduleSlots.filter(slot => slot.dayOfWeek === local.weekday).map(slot => slot.time).sort()) + 1;
  }
  // Monday of the week containing 1 January 2020. Use local calendar dates so
  // daylight-saving changes never move the publication's format.
  const weekIndex = Math.floor(
    (Date.UTC(local.year, local.month - 1, local.day) - Date.UTC(2019, 11, 30)) /
      (7 * 86_400_000),
  );
  const orderedSlots = [...args.scheduleSlots].sort((left, right) =>
    ((left.dayOfWeek + 6) % 7) - ((right.dayOfWeek + 6) % 7) || left.time.localeCompare(right.time),
  );
  const rank = orderedSlots.findIndex((slot) => slot.dayOfWeek === local.weekday && slot.time === localTime);
  return weekIndex * orderedSlots.length + Math.max(0, rank) + 1;
}

function editorialCriteriaSignature(automation: InrAgentAutomationSettings, tone?: InrAgentTone | string) {
  return signature([
    automation.allowedChannels,
    automation.allowedThemes,
    automation.preferredMediaSource,
    automation.useImageBank,
    automation.imageRequired,
    toneValue(tone),
  ]);
}

export function getInrAgentEditorialPlanSignatures(args: {
  automation: InrAgentAutomationSettings;
  timezone: string;
  tone?: InrAgentTone | string;
}) {
  const frequency = frequencyValue(args.automation.frequency);
  const timezone = args.timezone || "Europe/Paris";
  const scheduleSlots = normalizeScheduleSlots(args.automation);
  const monthDays = normalizeInrAgentMonthDays(
    asRecord(args.automation.metadata).monthDays,
    frequency,
  );
  const monthlyScheduleSlots = normalizeMonthlyScheduleSlots(
    args.automation,
    frequency,
    monthDays,
  );
  const mediaTypes = normalizeInrAgentPublicationMediaTypes(
    args.automation.publicationMediaTypes ?? asRecord(args.automation.metadata).publicationMediaTypes,
  );
  const baseCriteriaSignature = editorialCriteriaSignature(args.automation, args.tone);
  const mediaCriteriaSignature = mediaTypes.video || mediaTypes.carousel
    ? `${baseCriteriaSignature}|${JSON.stringify(mediaTypes)}`
    : baseCriteriaSignature;
  const mediaRotation = normalizeInrAgentPublicationMediaRotation(
    asRecord(args.automation.metadata).publicationMediaRotation,
  );
  // Only an explicit change stamps a revision. Reading the reference list itself
  // here would invalidate paid generations for existing accounts on deployment.
  const revision = asRecord(args.automation.metadata).editorialMediaReferencesRevision;
  return {
    ...(typeof revision === "string" && /^[a-f0-9]{12,64}$/.test(revision)
      ? { mediaReferencesRevision: revision }
      : {}),
    scheduleSignature: signature([
      args.automation.enabled,
      frequency,
      scheduleSlots,
      monthDays,
      monthlyScheduleSlots,
      timezone,
    ]),
    // Preserve existing draft signatures on rollout when both options are off.
    criteriaSignature: args.automation.publicationMediaMix ? `${baseCriteriaSignature}|media-mix:${inrAgentPublicationMediaMixSignature(args.automation.publicationMediaMix)}` : mediaRotation
      ? `${mediaCriteriaSignature}|${mediaRotation}`
      : mediaCriteriaSignature,
  };
}

export function buildInrAgentEditorialPlan(args: {
  automation: InrAgentAutomationSettings;
  timezone: string;
  tone?: InrAgentTone | string;
  now?: Date;
  horizonDays?: number;
}): InrAgentEditorialSlot[] {
  const now = args.now ?? new Date();
  const automation = args.automation;
  if (!automation.enabled) return [];

  const frequency = frequencyValue(automation.frequency);
  if (frequency === "one_off" && automation.lastPreparedAt) return [];

  const timezone = args.timezone || "Europe/Paris";
  const horizonDays = Math.min(
    30,
    Math.max(
      7,
      Math.round(
        args.horizonDays ??
          automation.planningHorizonDays ??
          INR_AGENT_EDITORIAL_HORIZON_DAYS,
      ),
    ),
  );
  const horizonEnd = now.getTime() + horizonDays * 86_400_000;
  const localStart = getLocalParts(now, timezone);
  const scheduleSlots = normalizeScheduleSlots(automation);
  const monthDays = normalizeInrAgentMonthDays(
    asRecord(automation.metadata).monthDays,
    frequency,
  );
  const monthlyScheduleSlots = normalizeMonthlyScheduleSlots(
    automation,
    frequency,
    monthDays,
  );
  const occurrences: string[] = [];

  for (let offset = 0; offset <= horizonDays + 2; offset += 1) {
    const localDate = addLocalDays(localStart, offset);
    const monthlyTimes = inrAgentMonthlyDateCount(frequency)
      ? inrAgentMonthlyScheduleTimesForDate(localDate, monthlyScheduleSlots)
      : [];
    const dayScheduleSlots = inrAgentMonthlyDateCount(frequency)
      ? monthlyTimes.map(time => ({ dayOfWeek: 0, time }))
      : scheduleSlots;
    for (const slot of dayScheduleSlots) {
      const [hour, minute] = slot.time.split(":").map(Number);
      const candidate = zonedTimeToUtc(
        { ...localDate, hour, minute },
        timezone,
      );
      if (!candidate) continue;
      const local = getLocalParts(candidate, timezone);
      if (
        candidate.getTime() <= now.getTime() ||
        candidate.getTime() > horizonEnd ||
        !scheduledOnLocalDate({ frequency, local, slot, monthDays })
      ) {
        continue;
      }
      occurrences.push(candidate.toISOString());
      if (frequency === "one_off") break;
    }
    if (frequency === "one_off" && occurrences.length) break;
  }

  const uniqueOccurrences = Array.from(new Set(occurrences)).sort();
  const { scheduleSignature, criteriaSignature, mediaReferencesRevision } =
    getInrAgentEditorialPlanSignatures({
      automation,
      timezone,
      tone: args.tone,
    });
  const slotKeys = uniqueOccurrences.map(
    (scheduledFor) => `publish:${scheduledFor}`,
  );
  const mediaTypes = normalizeInrAgentPublicationMediaTypes(
    automation.publicationMediaTypes ?? asRecord(automation.metadata).publicationMediaTypes,
  );
  const baseChannels = Array.from(new Set(automation.allowedChannels));
  const tone = toneValue(args.tone);
  const planSeed = `${scheduleSignature}:${editorialCriteriaSignature(automation, args.tone)}`;

  return uniqueOccurrences.map((scheduledFor, index) => {
    const slotKey = slotKeys[index];
    const theme = plannedTheme(automation.allowedThemes, planSeed, index);
    const media = inrAgentPublicationMediaAt(publicationOrdinal({
      scheduledFor, timezone, frequency, scheduleSlots, monthDays, monthlyScheduleSlots,
      publicationsPerDay: normalizeInrAgentPublicationsPerDay(automation.publicationsPerDay ?? asRecord(automation.metadata).publicationsPerDay),
    }), mediaTypes, asRecord(automation.metadata).publicationMediaRotation, automation.publicationMediaMix);
    let channels = [...baseChannels];

    if (media.mediaKind === "image") {
      channels = channels.filter((channel) => channel !== "youtube" && channel !== "dailymotion");
    }

    return {
      slotKey,
      scheduledFor,
      sequence: index + 1,
      totalSlots: uniqueOccurrences.length,
      theme,
      tone,
      ...media,
      channels,
      scheduleSignature,
      criteriaSignature: mediaReferencesRevision && !isInrAgentExistingMediaChoice(media.mediaChoice)
        ? `${criteriaSignature}|references:${mediaReferencesRevision}`
        : criteriaSignature,
    };
  });
}
