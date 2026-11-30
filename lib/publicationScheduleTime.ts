/** Scheduling uses the account's wall clock, independently of the browser. */
export const DEFAULT_PUBLICATION_TIMEZONE = "Europe/Paris";

function scheduleClock(timezone: string) {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });
  return { timezone, formatter };
}

const defaultClock = scheduleClock(DEFAULT_PUBLICATION_TIMEZONE);
let lastClock = defaultClock;

function publicationClock(value?: string | null) {
  const zone = value?.trim() || DEFAULT_PUBLICATION_TIMEZONE;
  if (zone === defaultClock.timezone) return defaultClock;
  if (zone === lastClock.timezone) return lastClock;
  try {
    lastClock = scheduleClock(zone);
    return lastClock;
  } catch {
    return defaultClock;
  }
}

export function publicationScheduleTimezone(value?: string | null): string {
  return publicationClock(value).timezone;
}

export function publicationScheduleParts(value: string | number | Date, timezone?: string | null) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return { date: "", time: "", year: 0, month: 0, day: 0, weekday: 0 };
  const parts = publicationClock(timezone).formatter.formatToParts(date);
  const get = (key: string) => parts.find(part => part.type === key)?.value || "00";
  const year = Number(get("year")), month = Number(get("month")), day = Number(get("day"));
  return { date: get("year") + "-" + get("month") + "-" + get("day"), time: get("hour") + ":" + get("minute"), year, month, day, weekday: new Date(Date.UTC(year, month - 1, day, 12)).getUTCDay() };
}

/** Empty means invalid, nonexistent, or ambiguous local time (DST transition).
 * Never silently move a customer's selected time to a different wall clock. */
export function publicationScheduleIso(date: string, time: string, timezone?: string | null): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return "";
  const [year, month, day] = date.split("-").map(Number), [hour, minute] = time.split(":").map(Number);
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  const valid = new Date(wall);
  if (valid.getUTCFullYear() !== year || valid.getUTCMonth() !== month - 1 || valid.getUTCDate() !== day) return "";
  const zone = publicationScheduleTimezone(timezone), offsets = new Set<number>();
  for (const delta of [-36, -12, 0, 12, 36]) {
    const instant = wall + delta * 3_600_000, local = publicationScheduleParts(instant, zone);
    const [localHour, localMinute] = local.time.split(":").map(Number);
    offsets.add(Date.UTC(local.year, local.month - 1, local.day, localHour, localMinute) - instant);
  }
  const candidates = [...offsets].map(offset => wall - offset).filter(instant => {
    const local = publicationScheduleParts(instant, zone); return local.date === date && local.time === time;
  });
  return candidates.length === 1 ? new Date(candidates[0]).toISOString() : "";
}
