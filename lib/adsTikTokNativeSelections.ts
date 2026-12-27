import { TIKTOK_ADS_IDENTITY_TYPES, TIKTOK_TRAFFIC_GEOGRAPHY_CONTEXT, type TikTokAdsIdentity } from "./adsTikTokResources.ts";

/** Durable requested choices only. None of these fields is a capability or a native write grant. */
export type TikTokAdsNativeSelections = {
  schemaVersion: 1;
  advertiserId: string;
  context: typeof TIKTOK_TRAFFIC_GEOGRAPHY_CONTEXT;
  identity: Pick<TikTokAdsIdentity, "id" | "type" | "authorizedBusinessCenterId"> | null;
  locationIds: string[];
  callToAction: string | null;
  thumbnailMediaId: string | null;
  isAiGenerated: boolean | null;
};
export type TikTokAdsCompleteNativeSelections = TikTokAdsNativeSelections & {
  identity: NonNullable<TikTokAdsNativeSelections["identity"]>;
  callToAction: string; thumbnailMediaId: string; isAiGenerated: boolean;
};
const object = (value: unknown): Record<string, unknown> | null => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const exactKeys = (row: Record<string, unknown>, allowed: readonly string[], required: readonly string[] = allowed) => Object.keys(row).every((key) => allowed.includes(key)) && required.every((key) => Object.hasOwn(row, key));
const uuid = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const identityId = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value);

export function normalizeTikTokAdsNativeSelections(value: unknown): { selections: TikTokAdsNativeSelections | null; error: string | null } {
  if (value == null) return { selections: null, error: null };
  const row = object(value);
  const invalid = { selections: null, error: "Vérifiez les choix natifs TikTok Ads du compte, de l’identité, des zones et du média." };
  if (!row || !exactKeys(row, ["schemaVersion", "advertiserId", "context", "identity", "locationIds", "callToAction", "thumbnailMediaId", "isAiGenerated"])
    || row.schemaVersion !== 1 || typeof row.advertiserId !== "string" || !/^\d{5,30}$/.test(row.advertiserId)) return invalid;
  const context = object(row.context);
  if (!context || !exactKeys(context, ["objectiveType", "placements", "language", "levelRange"])
    || context.objectiveType !== "TRAFFIC" || context.language !== "fr" || context.levelRange !== "TO_CITY"
    || !Array.isArray(context.placements) || context.placements.length !== 1 || context.placements[0] !== "PLACEMENT_TIKTOK") return invalid;
  let identity: TikTokAdsNativeSelections["identity"] = null;
  if (row.identity !== null) {
    const selected = object(row.identity);
    if (!selected || !exactKeys(selected, ["id", "type", "authorizedBusinessCenterId"], ["id", "type"])
      || !identityId(selected.id) || typeof selected.type !== "string" || !TIKTOK_ADS_IDENTITY_TYPES.some((type) => type === selected.type)
      || (Object.hasOwn(selected, "authorizedBusinessCenterId") && (typeof selected.authorizedBusinessCenterId !== "string" || !/^\d{5,30}$/.test(selected.authorizedBusinessCenterId)))
      || (selected.type === "BC_AUTH_TT" && !selected.authorizedBusinessCenterId)
      || (selected.type !== "BC_AUTH_TT" && Object.hasOwn(selected, "authorizedBusinessCenterId"))) return invalid;
    identity = { id: selected.id, type: selected.type as TikTokAdsIdentity["type"], ...(selected.authorizedBusinessCenterId ? { authorizedBusinessCenterId: selected.authorizedBusinessCenterId as string } : {}) };
  }
  if (!Array.isArray(row.locationIds) || row.locationIds.length > 20 || row.locationIds.some((id) => typeof id !== "string" || !/^\d{1,30}$/.test(id) || /^0+$/.test(id))
    || new Set(row.locationIds).size !== row.locationIds.length
    || (row.callToAction !== null && (typeof row.callToAction !== "string" || !/^[A-Z][A-Z_]{1,50}$/.test(row.callToAction)))
    || (row.thumbnailMediaId !== null && !uuid(row.thumbnailMediaId))
    || (row.isAiGenerated !== null && typeof row.isAiGenerated !== "boolean")) return invalid;
  return { selections: { schemaVersion: 1, advertiserId: row.advertiserId, context: structuredClone(TIKTOK_TRAFFIC_GEOGRAPHY_CONTEXT), identity,
    locationIds: [...row.locationIds] as string[], callToAction: row.callToAction as string | null, thumbnailMediaId: row.thumbnailMediaId as string | null, isAiGenerated: row.isAiGenerated as boolean | null }, error: null };
}

export function tikTokAdsNativeSelectionsComplete(selections: TikTokAdsNativeSelections | null): selections is TikTokAdsCompleteNativeSelections {
  return Boolean(selections?.identity && selections.locationIds.length && selections.callToAction && selections.thumbnailMediaId && typeof selections.isAiGenerated === "boolean");
}
/** A stable public semantic key; list order and provider display labels are not grants. */
export function tikTokAdsNativeSelectionsKey(value: TikTokAdsNativeSelections | null): string | null {
  const parsed = normalizeTikTokAdsNativeSelections(value);
  if (!parsed.selections || parsed.error) return null;
  const selected = parsed.selections;
  return JSON.stringify({ ...selected, identity: selected.identity ? { id: selected.identity.id, type: selected.identity.type, authorizedBusinessCenterId: selected.identity.authorizedBusinessCenterId || null } : null,
    locationIds: [...selected.locationIds].sort() });
}
