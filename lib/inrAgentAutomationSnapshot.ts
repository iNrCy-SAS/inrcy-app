type AutomationSnapshot = {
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
  next_run_at?: string | null;
  metadata?: Record<string, unknown> | null;
  updated_at?: string | null;
};

const SETTING_COLUMNS = [
  "enabled", "frequency", "day_of_week", "time", "validation_mode",
  "allowed_channels", "allowed_themes", "use_image_bank", "image_required",
  "recipient_scope", "source_strategy", "next_run_at", "metadata",
] as const;

function canonicalSnapshotValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalSnapshotValue);
  if (value && typeof value === "object") {
    const object = value as Record<string, unknown>;
    return Object.fromEntries(Object.keys(object).sort().map((key) => [key, canonicalSnapshotValue(object[key])]));
  }
  return value;
}

/** Execution timestamps may advance during generation, but settings must match. */
export function inrAgentAutomationSnapshotMatches(snapshot: AutomationSnapshot, current: AutomationSnapshot) {
  return SETTING_COLUMNS.every((column) => snapshot[column] === undefined ||
    JSON.stringify(canonicalSnapshotValue(snapshot[column])) === JSON.stringify(canonicalSnapshotValue(current[column])));
}

/** Keep the atomic UPDATE filter small even when metadata contains many ideas. */
export function inrAgentAutomationRevisionFilters(
  snapshot: AutomationSnapshot,
): Array<{ column: string; value: string | null }> {
  if (!snapshot.updated_at) throw new Error("INR_AGENT_AUTOMATION_REVISION_MISSING");
  const savedAt = snapshot.metadata?.lastSettingsSavedAt;
  return [
    { column: "updated_at", value: snapshot.updated_at },
    { column: "metadata->>lastSettingsSavedAt", value: typeof savedAt === "string" ? savedAt : null },
  ];
}
