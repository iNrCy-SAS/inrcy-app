type Row = Record<string, unknown>;
const object = (value: unknown): Row => value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};

/** Missing, malformed and empty values are unknown, never measured zeroes. */
export function readLinkedInMetricNumber(value: unknown): number | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (typeof value === "string" && !value.trim()) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

/** Only the server parser's versioned evidence can make a zero-valued cache
 * usable. Legacy caches keep their existing positive-signal fallback rules. */
export function hasMeasuredLinkedInMetric(metrics: unknown, keys: readonly string[]): boolean {
  const value = object(metrics), totals = object(value.totals);
  const evidence = object(object(value.raw).inrcyMeasurements);
  if (evidence.version !== 1 || !Array.isArray(evidence.fields)) return false;
  const fields = evidence.fields;
  return keys.some(key => fields.includes(key) && readLinkedInMetricNumber(totals[key]) !== null);
}
