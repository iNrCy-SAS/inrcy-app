import type { BillingCycle, CommercialPlan } from "./subscriptionOffers.ts";
import { commercialSubscriptionItems } from "./subscriptionOptionItems.ts";

type LooseObject = Record<string, unknown>;

function record(value: unknown): LooseObject {
  return value && typeof value === "object" ? value as LooseObject : {};
}

export function stripeObjectId(value: unknown): string | null {
  const id = typeof value === "string" ? value : record(value).id;
  return typeof id === "string" && id.trim() ? id.trim() : null;
}

export type LiveCommercialItem = {
  id: string;
  priceId: string;
  quantity: number;
  billingCycle: BillingCycle;
};

export function singleCommercialItem(subscription: unknown): LiveCommercialItem | null {
  const items = record(record(subscription).items);
  const data = commercialSubscriptionItems(subscription);
  if (items.has_more === true || !data || data.length !== 1) return null;
  const item = record(data[0]);
  const price = record(item.price);
  const recurring = record(price.recurring);
  const id = stripeObjectId(item);
  const priceId = stripeObjectId(item.price);
  const intervalCount = Number(recurring.interval_count ?? 1);
  const billingCycle = recurring.interval === "month" && intervalCount === 1
    ? "monthly"
    : recurring.interval === "year" && intervalCount === 1
      ? "yearly"
      : null;
  const quantity = Number(item.quantity ?? 1);
  if (!id || !priceId || !billingCycle || quantity !== 1) return null;
  return { id, priceId, quantity, billingCycle };
}

export type PlanChangeQuote = {
  amountDue: number;
  currency: string;
  prorationDate: number;
};

export function parsePlanChangeQuote(invoice: unknown, prorationDate: number): PlanChangeQuote | null {
  const row = record(invoice);
  const amountDue = row.amount_due;
  const currency = String(row.currency ?? "").toLowerCase();
  if (typeof amountDue !== "number" || !Number.isSafeInteger(amountDue) ||
      amountDue < 0 || !/^[a-z]{3}$/.test(currency)) return null;
  return { amountDue, currency, prorationDate };
}

/** Read the new recurring period from Stripe, never estimate it with local date arithmetic. */
export function previewRecurringPeriodEnd(invoice: unknown, targetPriceId: string, prorationDate: number): number | null {
  const lines = record(record(invoice).lines);
  if (!Array.isArray(lines.data) || lines.has_more === true) return null;
  const ends = new Set<number>();
  for (const value of lines.data) {
    const line = record(value);
    const details = record(record(line.parent).subscription_item_details);
    if (line.proration === true || details.proration === true) continue;
    const priceId = stripeObjectId(line.price) || stripeObjectId(record(record(line.pricing).price_details).price);
    const end = record(line.period).end;
    if (priceId === targetPriceId && typeof end === "number" && Number.isSafeInteger(end) && end > prorationDate) ends.add(end);
  }
  return ends.size === 1 ? [...ends][0] : null;
}

export const INRcy_DOWNGRADE_SCHEDULE_TAG = "premium_to_standard_at_period_end";

export function isInrcyDowngradeSchedule(schedule: unknown, userId: string): boolean {
  const row = record(schedule);
  const metadata = record(row.metadata);
  return [INRcy_DOWNGRADE_SCHEDULE_TAG, "commercial_to_basic_at_period_end"].includes(String(metadata.inrcy_plan_change)) &&
    metadata.inrcy_user_id === userId &&
    row.status === "active";
}

export function scheduledStandardPriceId(schedule: unknown): string | null {
  const phases = record(schedule).phases;
  if (!Array.isArray(phases) || phases.length < 2) return null;
  const items = record(phases[1]).items;
  if (!Array.isArray(items) || items.length !== 1) return null;
  return stripeObjectId(record(items[0]).price);
}

/** Preserve the current paid period exactly; the next phase begins at renewal. */
export function downgradeScheduleParams({
  schedule,
  currentPriceId,
  nextPriceId,
  periodEndUnix,
  userId,
  nextPlan = "Standard",
  siteOptionPriceId,
  currentOptionPriceIds,
}: {
  schedule: unknown;
  currentPriceId: string;
  nextPriceId: string;
  periodEndUnix: number;
  userId: string;
  nextPlan?: CommercialPlan;
  siteOptionPriceId?: string;
  currentOptionPriceIds?: readonly string[];
}): URLSearchParams | null {
  const row = record(schedule);
  const phases = row.phases;
  if (!Array.isArray(phases) || phases.length !== 1) return null;
  const phase = record(phases[0]);
  const items = phase.items;
  const optionIds = currentOptionPriceIds ?? (siteOptionPriceId ? [siteOptionPriceId] : []);
  if (optionIds.length > 2 || new Set(optionIds).size !== optionIds.length || optionIds.some(id => !id || id === currentPriceId)) return null;
  if (!Array.isArray(items) || items.length !== 1 + optionIds.length) return null;
  const item = record(items.find(value => stripeObjectId(record(value).price) === currentPriceId));
  for (const optionId of optionIds) {
    const option = record(items.find(value => stripeObjectId(record(value).price) === optionId));
    if (!option.price || Number(option.quantity ?? 1) !== 1 || [option.discounts,option.tax_rates].some(v=>Array.isArray(v)&&v.length)) return null;
  }
  if (stripeObjectId(item.price) !== currentPriceId || Number(item.quantity ?? 1) !== 1) return null;
  const start = Number(phase.start_date);
  const end = Number(phase.end_date);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
      start >= end || end !== periodEndUnix || end <= Math.floor(Date.now() / 1000)) return null;
  // Complex commercial agreements need a dedicated review so their discounts
  // or tax settings are never silently removed by a schedule update.
  if ([phase.discounts, phase.default_tax_rates, item.discounts, item.tax_rates, phase.add_invoice_items]
      .some((value) => Array.isArray(value) && value.length > 0) || phase.trial_end) return null;

  const params = new URLSearchParams();
  params.set("end_behavior", "release");
  params.set("proration_behavior", "none");
  params.set("metadata[inrcy_plan_change]", nextPlan === "Basic" ? "commercial_to_basic_at_period_end" : INRcy_DOWNGRADE_SCHEDULE_TAG);
  params.set("metadata[inrcy_user_id]", userId);
  params.set("phases[0][start_date]", String(start));
  params.set("phases[0][end_date]", String(end));
  params.set("phases[0][items][0][price]", currentPriceId);
  params.set("phases[0][items][0][quantity]", "1");
  optionIds.forEach((id, index) => {
    params.set(`phases[0][items][${index + 1}][price]`, id); params.set(`phases[0][items][${index + 1}][quantity]`, "1");
  });
  for (const [key, value] of Object.entries(record(phase.metadata))) {
    if (typeof value === "string") params.set(`phases[0][metadata][${key}]`, value);
  }
  params.set("phases[1][items][0][price]", nextPriceId);
  params.set("phases[1][items][0][quantity]", "1");
  if (nextPlan === "Premium") optionIds.forEach((id, index) => {
    params.set(`phases[1][items][${index + 1}][price]`, id); params.set(`phases[1][items][${index + 1}][quantity]`, "1");
  });
  params.set("phases[1][iterations]", "1");
  params.set("phases[1][proration_behavior]", "none");
  params.set("phases[1][metadata][user_id]", userId);
  params.set("phases[1][metadata][plan]", nextPlan);
  params.set("phases[1][metadata][app_edition]", nextPlan.toLowerCase());
  return params;
}
