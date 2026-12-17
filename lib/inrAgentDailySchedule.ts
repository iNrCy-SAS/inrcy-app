import { getInrAgentDefaultScheduleDays, normalizeInrAgentPublicationsPerDay, type InrAgentFrequency } from "./inrAgentSettings.ts";
export { normalizeInrAgentPublicationsPerDay } from "./inrAgentSettings.ts";

const validTime = (value: unknown): value is string => typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};

/** Preserve existing hours, then complete each publishing day with distinct local hours. */
export function normalizeInrAgentDailyTimes(value: unknown, fallbackTime: string, publicationsPerDay: unknown = 1): string[] {
  const count = normalizeInrAgentPublicationsPerDay(publicationsPerDay);
  const fallback = validTime(fallbackTime) ? fallbackTime : "09:00";
  const times = Array.isArray(value) ? [...new Set(value.filter(validTime))].slice(0, count) : [];
  const [hour, minute] = fallback.split(":").map(Number);
  for (let offset = 0; times.length < count && offset < 24; offset++) {
    const time = `${String((hour + offset * 4) % 24).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
    if (!times.includes(time)) times.push(time);
  }
  // The four-hour suggestions have six positions; the count is capped at three.
  return times.slice(0, count).sort();
}

export function normalizeInrAgentWeeklyScheduleSlots(value: unknown, frequency: InrAgentFrequency, dayOfWeek: number, fallbackTime: string, publicationsPerDay: unknown = 1): Array<{ dayOfWeek: number; time: string }> {
  const days = getInrAgentDefaultScheduleDays(frequency, dayOfWeek);
  const raw = Array.isArray(value) ? value.slice(0, 63).map(record) : [];
  if (normalizeInrAgentPublicationsPerDay(publicationsPerDay) === 1) {
    // Keep the historical signature and fallback behavior for existing plans.
    const configured = raw.map(slot => {
      const day = Number(slot.dayOfWeek);
      const time = String(slot.time || "09:00").trim();
      return { dayOfWeek: Number.isFinite(day) && day >= 0 && day <= 6 ? Math.round(day) : 1,
        time: validTime(time) ? time : "09:00" };
    }).filter((slot, index, slots) => slots.findIndex(other => other.dayOfWeek === slot.dayOfWeek) === index).slice(0, days.length);
    return configured.length === days.length ? configured : days.map(day => ({ dayOfWeek: day, time: fallbackTime }));
  }
  const configuredDays = [...new Set(raw.map(slot => Number(slot.dayOfWeek)).filter(day => Number.isInteger(day) && day >= 0 && day <= 6))].slice(0, days.length);
  const selectedDays = configuredDays.length === days.length ? configuredDays : days;
  return selectedDays.flatMap(day => normalizeInrAgentDailyTimes(raw.filter(slot => Number(slot.dayOfWeek) === day).map(slot => slot.time), fallbackTime, publicationsPerDay).map(time => ({ dayOfWeek: day, time })));
}
