import { isInrAgentDailyOptionItem } from './inrAgentDailyOptionPrices';
import { invoiceSubscriptionId, stripeObjectId } from './stripeWebhookPayload';

type Row = Record<string, unknown>;
export const dailyOptionRecord = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {};
export function dailyOptionItem(subscription: unknown) {
  const items = dailyOptionRecord(dailyOptionRecord(subscription).items);
  if (items.has_more || !Array.isArray(items.data)) return null;
  const matches = items.data.filter(isInrAgentDailyOptionItem);
  return matches.length === 1 ? dailyOptionRecord(matches[0]) : null;
}

/** A browser return, pending update or unrelated paid invoice is never a payment proof. */
export function paidInrAgentDailyOptionPeriod(subscription: unknown, invoice: unknown): { invoiceId: string; itemId: string; priceId: string; paidUntil: string } | null {
  const sub = dailyOptionRecord(subscription), bill = dailyOptionRecord(invoice), item = dailyOptionItem(sub);
  if (!item || sub.status !== 'active' || sub.pending_update || bill.status !== 'paid' || bill.currency !== 'eur'
    || invoiceSubscriptionId(bill) !== stripeObjectId(sub.id) || stripeObjectId(bill.customer) !== stripeObjectId(sub.customer)
    || Number(bill.post_payment_credit_notes_amount ?? 0) > 0) return null;
  const invoiceId = stripeObjectId(bill.id), itemId = stripeObjectId(item.id), priceId = stripeObjectId(item.price);
  const lines = dailyOptionRecord(bill.lines);
  if (!invoiceId || !itemId || !priceId || lines.has_more || !Array.isArray(lines.data)) return null;
  const ends = new Set<number>();
  for (const raw of lines.data) {
    const line = dailyOptionRecord(raw), parent = dailyOptionRecord(dailyOptionRecord(line.parent).subscription_item_details);
    const lineItem = stripeObjectId(parent.subscription_item ?? line.subscription_item);
    const linePrice = stripeObjectId(dailyOptionRecord(dailyOptionRecord(line.pricing).price_details).price ?? line.price);
    const period = dailyOptionRecord(line.period), end = period.end, start = period.start;
    if (lineItem !== itemId || linePrice !== priceId || line.quantity !== 1 || typeof line.amount !== 'number' || line.amount < 0
      || typeof start !== 'number' || typeof end !== 'number' || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= end) continue;
    if (item.current_period_end !== end) continue;
    ends.add(end);
  }
  return ends.size === 1 ? {invoiceId,itemId,priceId,paidUntil:new Date([...ends][0] * 1000).toISOString()} : null;
}
