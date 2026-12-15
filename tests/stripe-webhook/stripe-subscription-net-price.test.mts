import test from "node:test";
import assert from "node:assert/strict";
import {
  overlaySubscriptionWithStripe, resolveStripeNetPrice, stripeAdminSubscriberSnapshot,
  stripeDisplayTerms, stripeNetPricePatch, stripeSubscriptionNetPrice,
} from "../../lib/adminSubscriberStripe.ts";
import { SITE_PAGE_PRICE_PRODUCT } from "../../lib/sitePagePrices.ts";

const price = { id: "price_A", currency: "eur", unit_amount: 6960, tax_behavior: "inclusive",
  recurring: { interval: "month", interval_count: 1 } };
const item = { id: "si_A", price, quantity: 1 };
const subscription = { id: "sub_A", customer: "cus_A", status: "active", livemode: true, automatic_tax: { enabled: true },
  default_tax_rates: [], items: { data: [item] }, latest_invoice: "in_A" };
const tax = { amount: 580, tax_behavior: "inclusive", taxability_reason: "standard_rated",
  tax_rate_details: { tax_rate: "txr_A" }, taxable_amount: 2900 };
const rate = { id: "txr_A", inclusive: true, effective_percentage: 20, percentage: 20 };
const line = { parent: { subscription_item_details: { subscription_item: "si_A", proration: false } },
  pricing: { price_details: { price: "price_A" } }, amount: 6960, quantity: 1, taxes: [tax], discount_amounts: [{ amount: 3480 }] };
const invoice = { id: "in_A", customer: "cus_A", status: "paid", currency: "eur", amount_paid: 3480,
  parent: { subscription_details: { subscription: "sub_A" } }, lines: { data: [line] },
  total_taxes: [{ tax_rate_details: { tax_rate: rate } }] };

test("automatic tax via expanded invoice uses contractual price, never discounts or amount paid", async () => {
  const calls: string[] = [];
  const terms = await resolveStripeNetPrice(subscription, async path => { calls.push(path); return invoice; });
  assert.deepEqual(calls, ["/invoices/in_A?expand[]=total_taxes.tax_rate_details.tax_rate"]);
  assert.deepEqual(terms, { net_amount_eur: 58, net_charge_amount_eur: 58 });
  const snapshot = stripeAdminSubscriberSnapshot(subscription)!;
  assert.equal(snapshot.amount_eur, 69.6);
  assert.equal(snapshot.tax_behavior, "inclusive");
  assert.deepEqual(stripeNetPricePatch({ ...snapshot, ...terms }), {
    monthly_price_eur: 58, monthly_price_tax_behavior: "exclusive", billing_charge_net_eur: 58,
  });
  const differentRate = { ...rate, effective_percentage: 16 };
  const lower = await resolveStripeNetPrice(subscription, async () => ({
    ...invoice, total_taxes: [{ tax_rate_details: { tax_rate: differentRate } }],
  }));
  assert.equal(lower.net_amount_eur, 60);
});

test("old invoice tax_amounts and tax-rate lookup are supported, exemptions take precedence", async () => {
  const legacy = { ...invoice, total_taxes: undefined, lines: { data: [{ subscription_item: "si_A", price, quantity: 1,
    tax_amounts: [{ amount: 1160, inclusive: true, tax_rate: "txr_A" }] }] } };
  const terms = await resolveStripeNetPrice(subscription, async path => path === "/tax_rates/txr_A" ? rate : legacy);
  assert.equal(terms.net_amount_eur, 58);
  const exempt = { ...invoice, lines: { data: [{ ...line, taxes: [{ ...tax, amount: 0, taxability_reason: "reverse_charge" }] }] } };
  assert.equal((await resolveStripeNetPrice(subscription, async () => exempt)).net_amount_eur, 69.6);
});

test("annual charges preserve cents before monthly rounding and include licensed quantities", () => {
  const annual = { ...item, quantity: 2, price: { ...price, unit_amount: 50001, tax_behavior: "exclusive", recurring: { interval: "year" } } };
  const sub = { ...subscription, items: { data: [annual] } };
  const snapshot = stripeAdminSubscriberSnapshot(sub)!;
  assert.equal(snapshot.net_amount_eur, 83.34);
  assert.equal(snapshot.net_charge_amount_eur, 1000.02);
  assert.equal(stripeNetPricePatch(snapshot).billing_charge_net_eur, 1000.02);
  const option = { ...item, id: "si_B", price: { ...price, id: "price_B",
    product: SITE_PAGE_PRICE_PRODUCT, unit_amount: 2000, tax_behavior: "exclusive" } };
  const withOption = stripeAdminSubscriberSnapshot({ ...sub, items: { data: [option, annual] } })!;
  assert.equal(withOption.price_id, "price_A");
  assert.equal(withOption.net_amount_eur, 103.34);
  assert.equal(withOption.net_charge_amount_eur, null);
  const monthly = stripeSubscriptionNetPrice({ ...subscription, items: { data: [option, item] }, latest_invoice: invoice },
    new Map([["txr_A", rate]]));
  assert.deepEqual(monthly, { net_amount_eur: 78, net_charge_amount_eur: 78 });
});

test("missing, conflicting or prorated evidence never relabels raw amounts or erases a verified contract", async () => {
  const snapshot = stripeAdminSubscriberSnapshot(subscription)!;
  for (const bad of [null, { ...invoice, customer: "cus_wrong" }, { ...invoice, lines: { has_more: true, data: [line] } },
    ...[{ ...line, proration: true }, { ...line, parent: { subscription_item_details: { proration: true } } },
      { ...line, quantity: 2 }, { ...line, pricing: { price_details: { price: "price_wrong" } } },
      { ...line, taxes: [tax, tax] }, { ...line, taxes: [] }].map(badLine => ({ ...invoice, lines: { data: [badLine] } }))]) {
    const terms = await resolveStripeNetPrice(subscription, async () => bad);
    assert.deepEqual(terms, { net_amount_eur: null, net_charge_amount_eur: null });
  }
  const unavailable = await resolveStripeNetPrice(subscription, async () => { throw Error("unavailable"); });
  assert.equal(unavailable.net_amount_eur, null);
  const stored = { user_id: "user", contact_email: null, plan: "Premium", status: "active", billing_provider: "stripe",
    billing_cycle: "monthly", stripe_price_id: "price_A", stripe_subscription_id: "sub_A", stripe_customer_id: "cus_A",
    last_reminder_at: null, next_renewal_date: null, monthly_price_eur: 58, monthly_price_tax_behavior: "exclusive" as const,
    billing_charge_net_eur: 58 };
  assert.deepEqual(stripeNetPricePatch(snapshot, stored), {});
  assert.equal(overlaySubscriptionWithStripe(stored, snapshot).monthly_price_eur, 58);
  assert.deepEqual(stripeDisplayTerms(snapshot), { amount_eur: 69.6, tax_behavior: "inclusive" });
  assert.deepEqual(stripeDisplayTerms({ ...snapshot, tax_behavior: null }), { amount_eur: 69.6, tax_behavior: null });
});
