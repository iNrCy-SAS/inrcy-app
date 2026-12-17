import { SITE_PAGE_PRICE_PRODUCT, sitePageOptions, sitePagePriceTier } from "./sitePagePrices.ts";
import { INR_AGENT_DAILY_OPTION_LOOKUP, INR_AGENT_DAILY_OPTION_PRODUCT, isInrAgentDailyOptionItem } from "./inrAgentDailyOptionPrices.ts";

type Row = Record<string, unknown>;
export type SubscriptionOptionKind = "site_pages" | "agent_daily3";
const record = (value: unknown): Row => value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};
const productId = (value: unknown) => typeof value === "string" ? value : record(value).id;

function siteItem(value: unknown) {
  const item = record(value), price = record(item.price), recurring = record(price.recurring);
  return item.quantity === 1 && sitePagePriceTier({ ...price, product: productId(price.product) }) !== null
    && (price.unit_amount_decimal == null || Number(price.unit_amount_decimal) === price.unit_amount)
    && (recurring.usage_type == null || recurring.usage_type === "licensed")
    && (price.billing_scheme == null || price.billing_scheme === "per_unit") && !price.transform_quantity && !price.custom_unit_amount;
}

export function subscriptionOptionItemKind(value: unknown): SubscriptionOptionKind | null {
  return isInrAgentDailyOptionItem(value) ? "agent_daily3" : siteItem(value) ? "site_pages" : null;
}

export function isSubscriptionOptionItem(value: unknown): boolean { return subscriptionOptionItemKind(value) !== null; }

/** Identify malformed known options too; never mistake them for a base plan. */
function knownCandidate(value: unknown) {
  const price = record(record(value).price), product = productId(price.product);
  return product === SITE_PAGE_PRICE_PRODUCT || product === INR_AGENT_DAILY_OPTION_PRODUCT
    || price.lookup_key === INR_AGENT_DAILY_OPTION_LOOKUP
    || Object.values(sitePageOptions).some(option => option.lookup === price.lookup_key);
}

function partition(value: unknown): { options: unknown[]; commercial: unknown[] } | null {
  const items = record(record(value).items);
  if (items.has_more === true || (items.data !== undefined && !Array.isArray(items.data))) return null;
  const data = Array.isArray(items.data) ? items.data : [], options: unknown[] = [], commercial: unknown[] = [];
  const seen = new Set<SubscriptionOptionKind>();
  for (const item of data) {
    const kind = subscriptionOptionItemKind(item);
    if (!kind) { if (knownCandidate(item)) return null; commercial.push(item); continue; }
    if (seen.has(kind)) return null;
    seen.add(kind); options.push(item);
  }
  return { options, commercial };
}

export function subscriptionOptionItems(value: unknown): unknown[] | null { return partition(value)?.options ?? null; }
export function commercialSubscriptionItems(value: unknown): unknown[] | null { return partition(value)?.commercial ?? null; }
