export type InrAgentDailyOptionStatus = 'inactive' | 'active' | 'canceling' | 'payment_pending' | 'unavailable';
export type InrAgentDailyOptionState = {
  ok: true; accountId: string; eligible: boolean; canManage: boolean; active: boolean;
  hasSubscriptionItem: boolean; willRenew: boolean; canStop: boolean;
  maxPublicationsPerDay: 1 | 2 | 3; status: InrAgentDailyOptionStatus;
  monthlyAmountExTaxCents: 1000; currency: 'eur'; taxBehavior: 'exclusive';
  paidUntil: string | null; renewalAt: string | null; pendingQuoteId: string | null;
  paymentUrl: string | null; billingUnavailable: boolean;
  unavailableReason?: 'contract_not_editable' | null;
};
export type InrAgentDailyOptionQuote = {
  ok: true; accountId: string; quoteId: string; enabled: boolean; amountDueCents: number;
  monthlyAmountExTaxCents: 1000; currency: 'eur'; taxBehavior: 'exclusive';
  renewalAt: string | null; paidUntil: string | null; expiresAt: string;
};
