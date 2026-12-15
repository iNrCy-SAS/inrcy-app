import "server-only";

import {
  collectStripeListPages,
} from "@/lib/adminSubscriberPagination";
import {
  stripeAdminSubscriberSnapshot,
  isCurrentStripeSubscriber,
  resolveStripeNetPrice,
  type StripeAdminSubscriberSnapshot,
} from "@/lib/adminSubscriberStripe";
import { stripeGet } from "@/lib/stripeRest";

type StripeListResponse = {
  data?: unknown;
  has_more?: unknown;
};

export type StripeAdminSubscriberSnapshotResult = {
  snapshots: StripeAdminSubscriberSnapshot[];
  pages: number;
  subscriptions_scanned: number;
};

export async function listStripeAdminSubscriberSnapshots(): Promise<StripeAdminSubscriberSnapshotResult> {
  const { rows, pages } = await collectStripeListPages<unknown>({
    pageSize: 100,
    getId: (row) => {
      if (!row || typeof row !== "object") return null;
      const id = (row as Record<string, unknown>).id;
      return typeof id === "string" && id.trim() ? id.trim() : null;
    },
    fetchPage: async (startingAfter, limit) => {
      const params = new URLSearchParams({
        status: "all",
        limit: String(limit),
      });
      params.append("expand[]", "data.customer");
      if (startingAfter) params.set("starting_after", startingAfter);

      const response = (await stripeGet(`/subscriptions?${params.toString()}`)) as StripeListResponse;
      if (!Array.isArray(response?.data) || typeof response?.has_more !== "boolean") {
        throw new Error("stripe_subscription_list_malformed");
      }
      return {
        data: response.data,
        hasMore: response.has_more,
      };
    },
  });

  const bySubscriptionId = new Map<string, StripeAdminSubscriberSnapshot>();
  const rates = new Map<string, Promise<unknown>>();
  const pending: Array<Promise<void>> = [];
  for (const row of rows) {
    const snapshot = stripeAdminSubscriberSnapshot(row);
    if (!snapshot) continue;
    if (isCurrentStripeSubscriber(snapshot) && snapshot.amount_eur != null && snapshot.net_amount_eur == null) {
      pending.push(resolveStripeNetPrice(row, stripeGet, rates).then(terms => {
        Object.assign(snapshot, terms);
      }));
      // Bound Stripe reads and share rate lookups only within this reconciliation.
      if (pending.length === 4) await Promise.all(pending.splice(0));
    }
    bySubscriptionId.set(snapshot.subscription_id, snapshot);
  }
  await Promise.all(pending);

  return {
    snapshots: Array.from(bySubscriptionId.values()),
    pages,
    subscriptions_scanned: rows.length,
  };
}
