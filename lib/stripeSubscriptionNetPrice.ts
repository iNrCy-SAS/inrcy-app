type Row = Record<string, unknown>;
type PriceSnapshot = {
  subscription_id: string | null;
  price_id: string | null;
  billing_cycle: string | null;
  amount_eur: number | null;
  tax_behavior: "inclusive" | "exclusive" | null;
  net_amount_eur?: number | null;
  net_charge_amount_eur?: number | null;
};

const row = (value: unknown) => value && typeof value === "object" ? value as Row : undefined;
const list = (value: unknown) => Array.isArray(value) ? value.map(row).filter((v): v is Row => !!v) : [];
const id = (value: unknown) => typeof value === "string" ? value : String(row(value)?.id ?? "");
const rateOf = (tax: Row) => row(tax.tax_rate_details)?.tax_rate ?? tax.tax_rate;
const noPrice = { net_amount_eur: null, net_charge_amount_eur: null };
const exempt = new Set(["customer_exempt", "not_collecting", "not_subject_to_tax", "product_exempt",
  "product_exempt_holiday", "reverse_charge", "zero_rated"]);

function invoiceRate(sub: Row, item: Row, price: Row, rates: ReadonlyMap<string, unknown>): number | null {
  const invoice = row(sub.latest_invoice);
  const lines = row(invoice?.lines);
  if (!invoice || !lines || lines.has_more || ["draft", "void"].includes(String(invoice.status))) return null;
  const subscription = id(row(row(invoice.parent)?.subscription_details)?.subscription ?? invoice.subscription);
  if ((subscription && subscription !== id(sub)) || (invoice.currency && invoice.currency !== "eur") ||
      (invoice.customer && id(invoice.customer) !== id(sub.customer))) return null;

  const matches = list(lines.data).filter(line => {
    const details = row(row(line.parent)?.subscription_item_details);
    const linePrice = row(row(line.pricing)?.price_details)?.price ?? line.price ?? line.plan;
    const lineItem = id(details?.subscription_item ?? line.subscription_item);
    return id(price) && id(linePrice) === id(price) && (!lineItem || lineItem === id(item)) &&
      !details?.proration && !line.proration && (!line.currency || line.currency === "eur") &&
      (line.quantity == null || line.quantity === (item.quantity ?? 1));
  });
  if (matches.length !== 1) return null;
  const taxes = list(matches[0].taxes ?? matches[0].tax_amounts);
  // Don't infer how multiple, compounded or partially taxable rates should combine.
  if (taxes.length !== 1) return null;
  const tax = taxes[0];
  if (tax.tax_behavior !== "inclusive" && tax.inclusive !== true) return null;
  if (typeof tax.amount !== "number" || tax.amount < 0) return null;
  const reason = String(tax.taxability_reason ?? "");
  if (exempt.has(reason)) return tax.amount === 0 ? 0 : null;
  if (reason && reason !== "standard_rated" && reason !== "reduced_rated") return null;
  const ref = rateOf(tax);
  const rate = row(ref) ?? row(rates.get(id(ref)));
  if (!rate || rate.inclusive === false || id(rate) !== id(ref)) return null;
  const pct = rate.effective_percentage ?? rate.percentage;
  if (typeof pct !== "number" || !Number.isFinite(pct) || pct < 0 || (pct === 0 && tax.amount > 0)) return null;
  return pct;
}

/** Contractual list amounts. Discounts, credits, prorations and invoice totals never set the price. */
export function stripeSubscriptionNetPrice(value: unknown, rates: ReadonlyMap<string, unknown> = new Map()) {
  const sub = row(value);
  const items = row(sub?.items);
  if (!sub || !items || items.has_more || !Array.isArray(items.data) || !items.data.length) return noPrice;
  let monthlyCents = 0;
  let chargeCents = 0;
  const cycles = new Set<number>();
  for (const raw of items.data) {
    const item = row(raw);
    const price = row(item?.price);
    const recurring = row(price?.recurring);
    const months = recurring?.interval === "month" ? 1 : recurring?.interval === "year" ? 12 : 0;
    const quantity = Number(item?.quantity ?? 1);
    const cents = price?.unit_amount_decimal ?? price?.unit_amount;
    if (!item || !price || !recurring || !months || (recurring.interval_count ?? 1) !== 1 ||
        recurring.usage_type === "metered" || price.currency !== "eur" || price.billing_scheme === "tiered" ||
        price.transform_quantity || cents == null || cents === "" || !Number.isSafeInteger(quantity) || quantity <= 0) return noPrice;
    const gross = Math.round(Number(cents) * quantity);
    if (!Number.isSafeInteger(gross) || gross < 0) return noPrice;
    const rate = price.tax_behavior === "exclusive" ? 0 :
      price.tax_behavior === "inclusive" ? invoiceRate(sub, item, price, rates) : null;
    if (rate == null) return noPrice;
    const net = Math.round((gross * 100) / (100 + rate));
    monthlyCents += net / months;
    chargeCents += net;
    cycles.add(months);
  }
  return {
    net_amount_eur: Math.round(monthlyCents) / 100,
    // A yearly plan with a monthly add-on has no single contractual charge.
    net_charge_amount_eur: cycles.size === 1 ? chargeCents / 100 : null,
  };
}

type StripeRead = (path: string) => Promise<unknown>;

export async function resolveStripeNetPrice(value: unknown, get: StripeRead, cache = new Map<string, Promise<unknown>>()) {
  const direct = stripeSubscriptionNetPrice(value);
  const sub = row(value);
  const invoiceId = id(sub?.latest_invoice);
  if (!sub || direct.net_amount_eur != null || !/^in_[a-zA-Z0-9_]+$/.test(invoiceId) ||
      !list(row(sub.items)?.data).some(item => row(item.price)?.tax_behavior === "inclusive")) return direct;

  // Automatic Tax can issue transient rates available only via the expanded invoice.
  const path = "/invoices/" + encodeURIComponent(invoiceId);
  let invoice = row(sub.latest_invoice);
  if (!invoice || !list(invoice.total_taxes).some(tax => row(rateOf(tax)))) {
    try {
      invoice = row(await get(path + "?expand[]=total_taxes.tax_rate_details.tax_rate"));
    } catch {
      // Older API versions expose tax_amounts rather than total_taxes.
      invoice ??= row(await get(path).catch(() => null));
    }
  }
  if (!invoice || id(invoice) !== invoiceId) return direct;
  const rates = new Map<string, unknown>();
  for (const tax of list(invoice.total_taxes ?? invoice.total_tax_amounts)) {
    const rate = rateOf(tax);
    if (row(rate) && id(rate)) rates.set(id(rate), rate);
  }
  const expanded = { ...sub, latest_invoice: invoice };
  const result = stripeSubscriptionNetPrice(expanded, rates);
  if (result.net_amount_eur != null) return result;
  for (const line of list(row(invoice.lines)?.data)) {
    for (const tax of list(line.taxes ?? line.tax_amounts)) {
      const rateId = id(rateOf(tax));
      if (!/^txr_[a-zA-Z0-9_]+$/.test(rateId) || rates.has(rateId)) continue;
      if (!cache.has(rateId)) cache.set(rateId, get("/tax_rates/" + encodeURIComponent(rateId)).catch(() => null));
      rates.set(rateId, await cache.get(rateId));
    }
  }
  return stripeSubscriptionNetPrice(expanded, rates);
}

function sameContract(snapshot: PriceSnapshot, stored?: Row | null) {
  return !!snapshot.subscription_id && snapshot.subscription_id === stored?.stripe_subscription_id &&
    snapshot.price_id === stored.stripe_price_id && snapshot.billing_cycle === stored.billing_cycle;
}

export function stripeNetPricePatch(snapshot: PriceSnapshot, stored?: Row | null) {
  const amount = snapshot.net_amount_eur === undefined && snapshot.tax_behavior === "exclusive"
    ? snapshot.amount_eur : snapshot.net_amount_eur;
  if (snapshot.amount_eur != null && amount != null && Number.isFinite(amount) && amount >= 0) {
    return {
      monthly_price_eur: amount,
      monthly_price_tax_behavior: "exclusive" as const,
      billing_charge_net_eur: snapshot.net_charge_amount_eur ?? (snapshot.billing_cycle === "monthly" ? amount : null),
    };
  }
  // Missing invoice evidence must not overwrite previously verified HT on the same contract.
  if (sameContract(snapshot, stored)) return {};
  if (snapshot.tax_behavior === "inclusive" && snapshot.amount_eur != null &&
      Number.isFinite(snapshot.amount_eur) && snapshot.amount_eur >= 0) {
    return { monthly_price_eur: snapshot.amount_eur, monthly_price_tax_behavior: "inclusive" as const, billing_charge_net_eur: null };
  }
  return {};
}

export function stripeDisplayTerms(snapshot: PriceSnapshot, stored?: Row | null) {
  const patch = stripeNetPricePatch(snapshot, stored);
  if (patch.monthly_price_eur != null) return { amount_eur: patch.monthly_price_eur, tax_behavior: patch.monthly_price_tax_behavior };
  if (snapshot.amount_eur != null && sameContract(snapshot, stored) &&
      stored?.monthly_price_tax_behavior === "exclusive" && typeof stored.monthly_price_eur === "number") {
    return { amount_eur: stored.monthly_price_eur, tax_behavior: "exclusive" as const };
  }
  return { amount_eur: snapshot.amount_eur, tax_behavior: snapshot.tax_behavior };
}
