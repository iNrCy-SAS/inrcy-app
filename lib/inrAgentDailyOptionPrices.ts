export const INR_AGENT_DAILY_OPTION_PRODUCT = "inrcy_inr_agent_daily3_v1";
export const INR_AGENT_DAILY_OPTION_LOOKUP = "inrcy_inr_agent_daily3_monthly_eur_v1";
export const INR_AGENT_DAILY_OPTION_CENTS = 1000;

const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const productId = (value: unknown) => typeof value === "string" ? value : record(value).id;

/** A transferred lookup may be absent on a Price still used by a paid contract. */
export function isInrAgentDailyOptionPrice(value: unknown, { requireActiveLookup = false } = {}): boolean {
  const price = record(value), recurring = record(price.recurring);
  return productId(price.product) === INR_AGENT_DAILY_OPTION_PRODUCT && price.currency === "eur"
    && price.tax_behavior === "exclusive" && price.unit_amount === INR_AGENT_DAILY_OPTION_CENTS
    && (price.unit_amount_decimal == null || price.unit_amount_decimal === "1000" || price.unit_amount_decimal === 1000)
    && recurring.interval === "month" && recurring.interval_count === 1
    && (recurring.usage_type == null || recurring.usage_type === "licensed")
    && (price.billing_scheme == null || price.billing_scheme === "per_unit") && !price.transform_quantity && !price.custom_unit_amount
    && (requireActiveLookup ? price.active === true && price.lookup_key === INR_AGENT_DAILY_OPTION_LOOKUP
      : price.lookup_key == null || price.lookup_key === INR_AGENT_DAILY_OPTION_LOOKUP);
}

export function isInrAgentDailyOptionItem(value: unknown): boolean {
  const item = record(value);
  return item.quantity === 1 && isInrAgentDailyOptionPrice(item.price);
}
