import type { InrAgentFrequency } from "@/lib/inrAgentSettings";
import { normalizeInrAgentDailyTimes } from "./inrAgentDailySchedule.ts";

export type InrAgentMonthlyFrequency = Extract<
  InrAgentFrequency,
  "monthly" | "biweekly" | "three_times_monthly"
>;

const DEFAULT_MONTH_DAYS: Record<1 | 2 | 3, number[]> = {
  1: [10],
  2: [10, 20],
  3: [10, 20, 30],
};

export function inrAgentMonthlyDateCount(frequency: unknown): 0 | 1 | 2 | 3 {
  const value = String(frequency || "")
    .trim()
    .toLowerCase();
  if (value === "three_times_monthly" || value === "3 fois par mois") return 3;
  if (
    value === "biweekly" ||
    value === "2 fois par mois" ||
    value === "tous les 15 jours"
  )
    return 2;
  if (
    value === "monthly" ||
    value === "1 fois par mois" ||
    value === "chaque mois"
  )
    return 1;
  return 0;
}

export function normalizeInrAgentMonthDays(
  value: unknown,
  frequency: unknown,
): number[] {
  const count = inrAgentMonthlyDateCount(frequency);
  if (!count) return [];

  const raw = Array.isArray(value) ? value : [];
  const normalized = raw
    .map((day) => Math.min(31, Math.max(1, Math.floor(Number(day)) || 0)))
    .filter(
      (day, index, list) =>
        day >= 1 && list.findIndex((candidate) => candidate === day) === index,
    )
    .slice(0, count);

  for (const fallback of DEFAULT_MONTH_DAYS[count]) {
    if (normalized.length >= count) break;
    if (!normalized.includes(fallback)) normalized.push(fallback);
  }
  for (let day = 1; normalized.length < count && day <= 31; day += 1) {
    if (!normalized.includes(day)) normalized.push(day);
  }

  return normalized.slice(0, count).sort((a, b) => a - b);
}

export function effectiveInrAgentMonthDays(
  year: number,
  month: number,
  monthDays: readonly number[],
) {
  const lastDay = new Date(Date.UTC(year, month, 0, 12)).getUTCDate();
  const requested = Array.from(new Set(monthDays)).sort((a, b) => a - b);
  const effective = requested.map(day => Math.min(lastDay, Math.max(1, day)));
  for (let index = effective.length - 2; index >= 0; index -= 1) {
    effective[index] = Math.min(effective[index], effective[index + 1] - 1);
  }
  return effective;
}

export function isInrAgentScheduledMonthDay(
  local: { year: number; month: number; day: number },
  monthDays: readonly number[],
) {
  return effectiveInrAgentMonthDays(local.year, local.month, monthDays).includes(
    local.day,
  );
}

export function inrAgentMonthlyOccurrenceIndex(
  local: { year: number; month: number; day: number },
  monthDays: readonly number[],
) {
  const effectiveDays = effectiveInrAgentMonthDays(
    local.year,
    local.month,
    monthDays,
  );
  const exact = effectiveDays.indexOf(local.day);
  if (exact >= 0) return exact;
  const next = effectiveDays.findIndex((day) => day > local.day);
  return next < 0 ? Math.max(0, effectiveDays.length - 1) : Math.max(0, next - 1);
}


export type InrAgentMonthScheduleSlot = { day: number; time: string };

export function normalizeInrAgentMonthScheduleSlots(
  value: unknown,
  frequency: unknown,
  fallbackTime: string,
  publicationsPerDay: unknown = 1,
): InrAgentMonthScheduleSlot[] {
  const days = normalizeInrAgentMonthDays(
    Array.isArray(value) ? value.map((slot) => {
      const source = slot && typeof slot === "object" && !Array.isArray(slot)
        ? slot as Record<string, unknown>
        : {};
      return typeof slot === "number" ? slot : source.day;
    }) : [],
    frequency,
  );
  const fallback = /^([01]\d|2[0-3]):[0-5]\d$/.test(fallbackTime)
    ? fallbackTime
    : "09:00";
  const raw = Array.isArray(value) ? value : [];
  const timeByDay = new Map<number, string>();
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const source = item as Record<string, unknown>;
    const day = Math.min(31, Math.max(1, Math.floor(Number(source.day)) || 0));
    const time = String(source.time || "").trim();
    if (day >= 1 && !timeByDay.has(day) && /^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
      timeByDay.set(day, time);
    }
  }
  if (publicationsPerDay !== 2 && publicationsPerDay !== 3) return days.map((day) => ({ day, time: timeByDay.get(day) || fallback }));
  return days.flatMap((day) => normalizeInrAgentDailyTimes(
    raw.filter(item => item && typeof item === "object" && !Array.isArray(item)
      && Math.min(31, Math.max(1, Math.floor(Number((item as Record<string, unknown>).day)) || 0)) === day)
      .map(item => (item as Record<string, unknown>).time),
    timeByDay.get(day) || fallback,
    publicationsPerDay,
  ).map(time => ({ day, time })));
}

export function inrAgentMonthlyScheduleTimesForDate(
  local: { year: number; month: number; day: number },
  slots: readonly InrAgentMonthScheduleSlot[],
): string[] {
  const requestedDays = [...new Set(slots.map(slot => slot.day))].sort((a, b) => a - b);
  const effectiveDays = effectiveInrAgentMonthDays(local.year, local.month, requestedDays);
  const index = effectiveDays.indexOf(local.day);
  return index < 0 ? [] : [...new Set(slots.filter(slot => slot.day === requestedDays[index]).map(slot => slot.time))].sort();
}

export function inrAgentMonthlyScheduleTimeForDate(
  local: { year: number; month: number; day: number },
  slots: readonly InrAgentMonthScheduleSlot[],
): string | null {
  return inrAgentMonthlyScheduleTimesForDate(local, slots)[0] ?? null;
}
