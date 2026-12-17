import assert from "node:assert/strict";
import test from "node:test";
import { INR_AGENT_DAILY_OPTION_CENTS, INR_AGENT_DAILY_OPTION_LOOKUP, INR_AGENT_DAILY_OPTION_PRODUCT, isInrAgentDailyOptionItem, isInrAgentDailyOptionPrice } from "../../lib/inrAgentDailyOptionPrices.ts";
import { commercialSubscriptionItems, subscriptionOptionItemKind, subscriptionOptionItems } from "../../lib/subscriptionOptionItems.ts";
import { singleCommercialItem, downgradeScheduleParams } from "../../lib/subscriptionPlanChange.ts";
import { stripeSubscriptionPeriodEndUnix } from "../../lib/stripeSubscription.ts";
import { stripeSubscriptionMonthlyTerms, stripeAdminSubscriberSnapshot } from "../../lib/adminSubscriberStripe.ts";

const daily = () => ({ id: "si_daily", quantity: 1, current_period_end: 2_000_000_000,
  price: { id: "price_daily", product: INR_AGENT_DAILY_OPTION_PRODUCT, lookup_key: INR_AGENT_DAILY_OPTION_LOOKUP,
    active: true, unit_amount: INR_AGENT_DAILY_OPTION_CENTS, currency: "eur", tax_behavior: "exclusive", recurring: { interval: "month", interval_count: 1 } } });
const site = () => ({ id: "si_site", quantity: 1, current_period_end: 2_000_000_000,
  price: { id: "price_site", product: "inrcy_site_pages_premium_v1", lookup_key: "inrcy_site_6_monthly_eur_v1",
    unit_amount: 2000, currency: "eur", tax_behavior: "exclusive", recurring: { interval: "month", interval_count: 1 } } });
const base = () => ({ id: "si_base", quantity: 1, current_period_end: 2_020_000_000,
  price: { id: "price_premium_year", unit_amount: 120000, currency: "eur", tax_behavior: "exclusive", recurring: { interval: "year", interval_count: 1 } } });
const subscription = (data: unknown[]) => ({ id: "sub_owner", customer: "cus_owner", livemode: true, status: "active", items: { data, has_more: false } });

test("the daily option is exactly ten EUR excluding tax per month, quantity one, with a separate product", () => {
  assert.equal(isInrAgentDailyOptionPrice(daily().price, { requireActiveLookup: true }), true);
  assert.equal(isInrAgentDailyOptionItem(daily()), true);
  assert.equal(isInrAgentDailyOptionPrice({ ...daily().price, lookup_key: null, active: false }), true, "transferring a lookup does not erase a paid older Price");
  assert.equal(isInrAgentDailyOptionPrice({ ...daily().price, lookup_key: null }, { requireActiveLookup: true }), false);
  for (const patch of [{ unit_amount: 999 }, { currency: "usd" }, { tax_behavior: "inclusive" }, { product: "premium" },
    { lookup_key: "another_option" }, { recurring: { interval: "year", interval_count: 1 } }, { recurring: { interval: "month", interval_count: 2 } },
    { recurring: { interval: "month", interval_count: 1, usage_type: "metered" } }, { billing_scheme: "tiered" }, { transform_quantity: {} }, { unit_amount_decimal: "999" }])
    assert.equal(isInrAgentDailyOptionPrice({ ...daily().price, ...patch }), false, JSON.stringify(patch));
  for (const quantity of [undefined, null, "1", 0, 2]) assert.equal(isInrAgentDailyOptionItem({ ...daily(), quantity }), false);
});

test("known options contribute revenue without replacing the main yearly price or renewal date", () => {
  const sub = subscription([daily(), site(), base()]);
  assert.deepEqual(singleCommercialItem(sub), { id: "si_base", priceId: "price_premium_year", quantity: 1, billingCycle: "yearly" });
  assert.equal(subscriptionOptionItemKind(daily()), "agent_daily3");
  assert.equal(subscriptionOptionItemKind(site()), "site_pages");
  assert.equal(subscriptionOptionItems(sub)?.length, 2);
  assert.equal(commercialSubscriptionItems(sub)?.length, 1);
  assert.deepEqual(stripeSubscriptionMonthlyTerms(sub), { amountEur: 130, billingCycle: "yearly", priceId: "price_premium_year" });
  assert.equal(stripeSubscriptionPeriodEndUnix(sub), base().current_period_end);
  const snapshot = stripeAdminSubscriberSnapshot(sub)!;
  assert.equal(snapshot.amount_eur, 130);
  assert.equal(snapshot.net_amount_eur, 130);
  assert.equal(snapshot.net_charge_amount_eur, null, "mixed annual and monthly charges have no invented single charge");
  assert.equal(snapshot.next_renewal_date, new Date(base().current_period_end * 1000).toISOString().slice(0, 10));
});

test("duplicates, altered known options, truncated items and unrelated extra products fail closed", () => {
  const malformed = [{ ...daily(), quantity: 2 }, { ...daily(), price: { ...daily().price, unit_amount: 100 } },
    { ...site(), quantity: 2 }, { ...site(), price: { ...site().price, currency: "usd" } }];
  for (const item of malformed) {
    const sub = subscription([base(), item]);
    assert.equal(subscriptionOptionItems(sub), null);
    assert.equal(singleCommercialItem(sub), null);
    assert.equal(stripeSubscriptionMonthlyTerms(sub).amountEur, null);
    assert.equal(stripeSubscriptionPeriodEndUnix(sub), null);
  }
  assert.equal(singleCommercialItem(subscription([base(), daily(), daily()])), null);
  assert.equal(singleCommercialItem(subscription([base(), site(), site()])), null);
  assert.equal(singleCommercialItem({ items: { data: [base(), daily()], has_more: true } }), null);
  assert.equal(singleCommercialItem(subscription([base(), { ...daily(), price: { ...daily().price, product: "unrelated", lookup_key: "unknown" } }])), null);
});

test("downgrade retains both paid options in the current phase only and rejects unsupported phase items", () => {
  const end = Math.floor(Date.now() / 1000) + 10 * 86_400;
  const phaseItems = [{ price: "price_premium_year", quantity: 1 }, { price: "price_site", quantity: 1 }, { price: "price_daily", quantity: 1 }];
  const args = { schedule: { phases: [{ start_date: end - 20 * 86_400, end_date: end, items: phaseItems }] },
    currentPriceId: "price_premium_year", nextPriceId: "price_standard", periodEndUnix: end, userId: "owner", currentOptionPriceIds: ["price_site", "price_daily"] };
  for (const nextPlan of ["Basic", "Standard"] as const) {
    const params = downgradeScheduleParams({ ...args, nextPlan })!;
    assert.equal(params.get("phases[0][items][1][price]"), "price_site");
    assert.equal(params.get("phases[0][items][2][price]"), "price_daily");
    assert.equal(params.get("phases[0][end_date]"), String(end));
    assert.equal(params.get("phases[1][items][0][price]"), "price_standard");
    assert.equal(params.get("phases[1][items][1][price]"), null);
    assert.equal(params.get("proration_behavior"), "none");
  }
  assert.equal(downgradeScheduleParams({ ...args, currentOptionPriceIds: ["price_site", "price_site"] }), null);
  assert.equal(downgradeScheduleParams({ ...args, schedule: { phases: [{ start_date: end - 20 * 86_400, end_date: end,
    items: [...phaseItems.slice(0, 2), { price: "unknown_option", quantity: 1 }] }] } }), null);
  assert.equal(downgradeScheduleParams({ ...args, schedule: { phases: [{ start_date: end - 20 * 86_400, end_date: end,
    items: [...phaseItems.slice(0, 2), { price: "price_daily", quantity: 1, discounts: ["discount"] }] }] } }), null);
});
